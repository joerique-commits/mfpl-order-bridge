// Order Bridge shared store (APP_DATA namespace) — added 20 Oct 2026 for the online
// version of the LOCAL-DATA page. The page keeps writing its data through its own
// localStorage helpers; a small shim in the page turns each change into
// record-level saves against this store.
//
// KV keys (letters/digits/underscore only - EdgeOne KV rule):
//   b_<store>__<bucket>  -> {"recs":{ <recordKey>: { v, ver, c, by, at } }}
//                           shared records. <store> is the page's localStorage key
//                           (e.g. ob_order_ops); records are grouped into buckets so a
//                           page load reads tens of KV values, not thousands.
//   u_<uid>__<store>     -> { v, at }   per-user values (inbox read marks etc.)
//   cfg_linkkey          -> random secret used to sign customer form links
//
// Version check: every record carries ver. A save sends the ver it was based on;
// if the stored ver differs, that record is refused and returned as a conflict.
// KV has no compare-and-swap and is eventually consistent across edge nodes
// (up to ~60s), so this limits simultaneous edits rather than eliminating them.
import { getJSON, putJSON } from './kv.js';
import { gzipSync } from './fflate.js';

export const STORE_RE = /^ob_[A-Za-z0-9_]{1,60}$/;
export const BUCKET_RE = /^[A-Za-z0-9_]{1,80}$/;
export const ACT_STORE = 'ob_activity';
export const ACT_KEEP_DAYS = 31;

export const bucketKey = (store, bk) => `b_${store}__${bk}`;
export const userKey = (uid, store) => `u_${String(uid).replace(/[^A-Za-z0-9_]/g, '_')}__${store}`;

// Same hash the page uses to pick a bucket for keyed stores ('h' + djb2(key) % n).
export function djb2(s) { let h = 5381; s = String(s); for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0; return h; }
export const SITE_STORE = 'ob_site_details', SITE_BUCKETS = 16;
export const siteBucket = so => 'h' + (djb2(so) % SITE_BUCKETS);

export async function listKeys(kv, prefix) {
  const out = []; let cursor;
  for (let guard = 0; guard < 400; guard++) {
    const page = await kv.list(cursor ? { prefix, limit: 256, cursor } : { prefix, limit: 256 });
    (page.keys || []).forEach(e => out.push(e.key || e.name));
    if (page.complete || !page.cursor) break;
    cursor = page.cursor;
  }
  return out;
}

async function getTextMany(kv, keys) {
  const vals = new Array(keys.length);
  for (let i = 0; i < keys.length; i += 100) {
    const part = keys.slice(i, i + 100);
    const got = await Promise.all(part.map(k => kv.get(k, { type: 'text' })));
    got.forEach((v, j) => { vals[i + j] = v; });
  }
  return vals;
}

// Old activity buckets (bucket name starts with d<yyyymmdd>) are skipped and pruned.
function actBucketTooOld(key) {
  const m = key.match(/^b_ob_activity__d(\d{8})_/); if (!m) return false;
  const cut = new Date(Date.now() - ACT_KEEP_DAYS * 864e5).toISOString().slice(0, 10).replace(/-/g, '');
  return m[1] < cut;
}

// Returns the whole store as a JSON string without parsing the stored values.
export async function loadAllRaw(kv, uid) {
  const all = await listKeys(kv, 'b_');
  const old = all.filter(actBucketTooOld);
  const keys = all.filter(k => !actBucketTooOld(k));
  const uPrefix = userKey(uid, '');
  const ukeys = await listKeys(kv, uPrefix);
  const [vals, uvals] = await Promise.all([getTextMany(kv, keys), getTextMany(kv, ukeys)]);
  const parts = [];
  keys.forEach((k, i) => { if (vals[i]) parts.push(JSON.stringify(k) + ':' + vals[i]); });
  const uparts = [];
  ukeys.forEach((k, i) => { if (uvals[i]) uparts.push(JSON.stringify(k.slice(uPrefix.length)) + ':' + uvals[i]); });
  if (old.length) { try { await Promise.all(old.slice(0, 50).map(k => kv.delete(k))); } catch (e) {} }
  return '{"b":{' + parts.join(',') + '},"u":{' + uparts.join(',') + '}}';
}


// ---- Split loading (23 Oct): one invocation reading ~130 buckets ran past EdgeOne's 15 s limit
// when KV was slow (545). The page now asks for the bucket list, then fetches buckets in small
// groups in parallel, each group in its own invocation.
export async function loadIndexRaw(kv, uid, noList) {
  const listed = noList ? null : await listKeysTimed(kv, 'b_', 6000);
  let keys = null, act = [];
  if (listed) {
    const old = listed.filter(actBucketTooOld);
    keys = listed.filter(k => !actBucketTooOld(k));
    const actNow = keys.filter(k => /^b_ob_activity__d/.test(k));
    try { const cur = (await getJSON(kv, ACT_IDX)) || []; if (cur.length !== actNow.length || actNow.some(k => !cur.includes(k))) await putJSON(kv, ACT_IDX, actNow); } catch (e) {}
    if (old.length) { try { await Promise.all(old.slice(0, 50).map(k => kv.delete(k))); } catch (e) {} }
  } else {
    act = ((await getJSON(kv, ACT_IDX).catch(() => null)) || []).filter(k => !actBucketTooOld(k));
  }
  // per-person values: fixed names, read directly (no list)
  const names = userStoreNames(), ukeys = names.map(n => userKey(uid, n));
  const uvals = await getTextMany(kv, ukeys);
  const uparts = [];
  names.forEach((n, i) => { if (uvals[i]) uparts.push(JSON.stringify(n) + ':' + uvals[i]); });
  return { keys, act, uRaw: '{' + uparts.join(',') + '}' };
}
export const PART_MAX = 25;
// have (23 Dec 2026): { <bucket key>: SHA-256 of the copy the browser kept }. A bucket whose stored text still has that
// SHA-256 is only named in "same" instead of being sent (and gzipped) again: gzipping unchanged buckets was most of the
// site's EdgeOne processor time. The check is always against what KV holds now, so an outdated copy is never confirmed.
async function textSum(text) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(d), x => x.toString(16).padStart(2, '0')).join('');
}
export async function loadPartRaw(kv, keys, have) {
  const ok = (Array.isArray(keys) ? keys : []).filter(k => typeof k === 'string' && /^b_[A-Za-z0-9_]{1,150}$/.test(k)).slice(0, PART_MAX);
  const vals = await getTextMany(kv, ok);
  const known = have && typeof have === 'object' ? have : {};
  const sums = await Promise.all(ok.map((k, i) => (vals[i] && typeof known[k] === 'string' ? textSum(vals[i]).catch(() => null) : null)));
  const parts = [], same = [];
  ok.forEach((k, i) => { if (!vals[i]) return; if (sums[i] && sums[i] === known[k]) same.push(k); else parts.push(JSON.stringify(k) + ':' + vals[i]); });
  return '{"b":{' + parts.join(',') + '}' + (same.length ? ',"same":' + JSON.stringify(same) : '') + '}';
}

// changes: [{ s, bk, k, v (null = delete), ver, c }]
// ---- Change stamps (3 Nov): one small doc { <bucket key>: { t, u } } updated after every save, so open pages can
// ask "what changed since …" every 2 minutes and fetch only those buckets. Read-modify-write without CAS: two saves
// at the same instant on different edge nodes can lose one stamp; the record version check still catches any
// edit made on stale data, and the next change to that bucket stamps it again.
export const STAMP_KEY = 'cfg_bstamp';
export async function noteStamps(kv, keys, who) {
  if (!keys || !keys.length) return;
  const cur = (await getJSON(kv, STAMP_KEY)) || {};
  const t = new Date().toISOString();
  keys.forEach(k => { cur[k] = { t, u: String(who || '') }; });
  Object.keys(cur).forEach(k => { if (actBucketTooOld(k)) delete cur[k]; });
  await putJSON(kv, STAMP_KEY, cur);
}
export async function readStamps(kv) { return (await getJSON(kv, STAMP_KEY)) || {}; }

export async function applyChanges(kv, changes, actor, who) {
  const byBucket = new Map();
  const actWritten = [];
  for (const ch of changes) {
    if (!ch || !STORE_RE.test(ch.s || '') || !BUCKET_RE.test(ch.bk || '') || typeof ch.k !== 'string' || !ch.k || ch.k.length > 300) {
      throw new Error('Bad change: ' + JSON.stringify(ch).slice(0, 200));
    }
    const key = bucketKey(ch.s, ch.bk);
    if (!byBucket.has(key)) byBucket.set(key, []);
    byBucket.get(key).push(ch);
  }
  const ok = [], conflicts = [], dirtyKeys = [], deleted = [], hist = [];
  const now = new Date().toISOString();
  for (const [key, list] of byBucket) {
    const doc = (await getJSON(kv, key)) || { recs: {} };
    doc.recs = doc.recs || {};
    let dirty = false;
    for (const ch of list) {
      // 30 Dec 2026: a second copy of an activity event (key <id>_2, _3 …) is acknowledged but not stored. Pages opened before
      // the fix in index.html still send them; without this they would go on until everyone has reloaded.
      if (ch.s === ACT_STORE && ch.v && ch.v.id != null && ch.k !== String(ch.v.id)) { ok.push({ s: ch.s, bk: ch.bk, k: ch.k, ver: (ch.ver || 0) + 1 }); continue; }
      const cur = doc.recs[ch.k];
      const curVer = cur ? cur.ver : 0;
      if ((ch.ver || 0) !== curVer) { conflicts.push({ s: ch.s, bk: ch.bk, k: ch.k, cur: cur || null }); continue; }
      if (ch.v === null || ch.v === undefined) {
        if (cur) { delete doc.recs[ch.k]; dirty = true; if (!ACT_RE.test(ch.s)) deleted.push({ s: ch.s, bk: ch.bk, k: ch.k, ver: cur.ver, c: cur.c, v: cur.v, lastBy: cur.by, lastAt: cur.at });
          if (histWanted(ch.s)) hist.push(Object.assign({ s: ch.s, bk: ch.bk, k: ch.k, op: 'remove', ver: cur.ver, v: cur.v, c: cur.c }, histLabel(ch.s, ch.k, cur.v))); }
        ok.push({ s: ch.s, bk: ch.bk, k: ch.k, ver: 0 });
      } else {
        doc.recs[ch.k] = { v: ch.v, ver: curVer + 1, c: cur ? cur.c : (Number(ch.c) || Date.now()), by: actor, at: now };
        if (histWanted(ch.s)) { const d = histDiff(cur ? cur.v : undefined, ch.v); if (!cur || Object.keys(d).length) hist.push(Object.assign({ s: ch.s, bk: ch.bk, k: ch.k, op: ch.op === 'restore' ? 'restore' : cur ? 'edit' : 'add', ver: curVer + 1, d }, histLabel(ch.s, ch.k, ch.v))); }
        dirty = true;
        ok.push({ s: ch.s, bk: ch.bk, k: ch.k, ver: curVer + 1 });
      }
    }
    if (dirty) {
      if (Object.keys(doc.recs).length) await putJSON(kv, key, doc); else await kv.delete(key);
      dirtyKeys.push(key);
      if (/^b_ob_activity__d/.test(key)) actWritten.push(key);
    }
  }
  if (deleted.length) { try { await logDeleted(kv, { at: now, by: actor, uid: who, recs: deleted }); } catch (e) {} }
  if (hist.length) { try { await logHistory(kv, { at: now, by: actor, uid: who, recs: hist }); } catch (e) {} }
  if (actWritten.length) { try { await noteActKeys(kv, actWritten); } catch (e) {} }
  if (dirtyKeys.length) { try { await noteStamps(kv, dirtyKeys, who); } catch (e) {} }
  return { ok, conflicts };
}

// ---- Index of activity pieces (23 Oct): lets the page load the activity log when KV list() stalls.
export const ACT_IDX = 'idx_act';
export async function noteActKeys(kv, keys) {
  const cur = (await getJSON(kv, ACT_IDX)) || [];
  const next = [...new Set(cur.concat(keys))].filter(k => !actBucketTooOld(k));
  if (next.length !== cur.length || next.some(k => !cur.includes(k))) await putJSON(kv, ACT_IDX, next);
}
// Index of account records in AUTH (user:<uid>), for when list() stalls.
export async function userRecordNames(authKv, extra) {
  const listed = await listKeysTimed(authKv, 'user:', 6000);
  const cur = (await getJSON(authKv, 'idx_users').catch(() => null)) || [];
  if (listed) {
    if (listed.length !== cur.length || listed.some(k => !cur.includes(k))) { try { await putJSON(authKv, 'idx_users', listed); } catch (e) {} }
    return listed;
  }
  return [...new Set(cur.concat(extra || []))];
}
export async function noteUserRecord(authKv, name) {
  const cur = (await getJSON(authKv, 'idx_users').catch(() => null)) || [];
  if (!cur.includes(name)) await putJSON(authKv, 'idx_users', cur.concat([name]));
}
// list() with a time limit: returns null if it stalls (seen 23 Oct: list() hanging while get() was fine).
export async function listKeysTimed(kv, prefix, ms) {
  let t; const timeout = new Promise(r => { t = setTimeout(() => r(null), ms); });
  try { return await Promise.race([listKeys(kv, prefix), timeout]); } catch (e) { return null; } finally { clearTimeout(t); }
}
// Per-person values have fixed names: ob_profiles, ob_approver_me, and four lists × the views an admin can act as.
export function userStoreNames() {
  const out = ['ob_profiles', 'ob_approver_me'];
  ['inbox_read_', 'inbox_seen_', 'mute_', 'unfollow_'].forEach(p => ['self', 'sales', 'supply', 'production', 'accounts', 'admin', 'approver'].forEach(r => out.push('ob_' + p + r)));
  return out;
}

export async function getLinkKey(kv) {
  let k = await kv.get('cfg_linkkey', { type: 'text' });
  if (!k) {
    const b = crypto.getRandomValues(new Uint8Array(24));
    k = Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
    await kv.put('cfg_linkkey', k);
  }
  return k;
}

// Token in customer form links: first 20 hex chars of HMAC-SHA256(linkKey, kind|id).
// Plain-JS SHA-256 on purpose: EdgeOne's WebCrypto is picky about algorithm arguments
// (importKey needs bare strings, see crypto.js), and the page computes the same token
// synchronously with the same code.
const K = [0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
  0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
  0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
  0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2];
const rotr = (x, n) => (x >>> n) | (x << (32 - n));
export function sha256(m) {
  const H = [0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
  const l = m.length, n = ((l + 9 + 63) >> 6) << 6, b = new Uint8Array(n); b.set(m); b[l] = 0x80;
  const dv = new DataView(b.buffer), bits = l * 8; dv.setUint32(n - 4, bits >>> 0); dv.setUint32(n - 8, Math.floor(bits / 4294967296));
  const w = new Uint32Array(64);
  for (let o = 0; o < n; o += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(o + i * 4);
    for (let i = 16; i < 64; i++) { const x = w[i-15], y = w[i-2]; w[i] = (w[i-16] + (rotr(x,7) ^ rotr(x,18) ^ (x >>> 3)) + w[i-7] + (rotr(y,17) ^ rotr(y,19) ^ (y >>> 10))) >>> 0; }
    let [a, c1, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const t1 = (h + (rotr(e,6) ^ rotr(e,11) ^ rotr(e,25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) >>> 0;
      const t2 = ((rotr(a,2) ^ rotr(a,13) ^ rotr(a,22)) + ((a & c1) ^ (a & c) ^ (c1 & c))) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = c1; c1 = a; a = (t1 + t2) >>> 0;
    }
    H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + c1) >>> 0; H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0; H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
  }
  const out = new Uint8Array(32), odv = new DataView(out.buffer); H.forEach((v, j) => odv.setUint32(j * 4, v)); return out;
}
export function hmac(key, msg) {
  if (key.length > 64) key = sha256(key);
  const k = new Uint8Array(64); k.set(key);
  const ip = new Uint8Array(64 + msg.length), op = new Uint8Array(96);
  for (let i = 0; i < 64; i++) { ip[i] = k[i] ^ 0x36; op[i] = k[i] ^ 0x5c; }
  ip.set(msg, 64); op.set(sha256(ip), 64); return sha256(op);
}
export async function linkToken(linkKey, kind, id) {
  const enc = new TextEncoder();
  return Array.from(hmac(enc.encode(linkKey), enc.encode(kind + '|' + id)), x => x.toString(16).padStart(2, '0')).join('').slice(0, 20);
}

// Optional gzip for big responses: the page asks with ?gz=1 and falls back to a plain request if
// anything about the compressed reply fails. Plain response when CompressionStream is missing.
// Small replies go out plain (23 Dec 2026): gzipping them costs more processor time than the download saves.
const GZ_MIN = 64 * 1024;
export function maybeGzip(request, text, headers) {
  const want = text.length >= GZ_MIN && new URL(request.url).searchParams.get('gz') === '1';
  if (want && typeof CompressionStream === 'function') {
    try {
      const body = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
      return new Response(body, { status: 200, headers: Object.assign({}, headers, { 'content-encoding': 'gzip', 'x-ob-gz': '1' }) });
    } catch (e) {}
  }
  if (want) {   // EdgeOne has no CompressionStream: plain-JS gzip (about 50 ms for 3 MB)
    try {
      const gz = gzipSync(new TextEncoder().encode(text), { level: 1 });
      return new Response(gz, { status: 200, headers: Object.assign({}, headers, { 'content-encoding': 'gzip', 'x-ob-gz': '2' }) });
    } catch (e) {}
  }
  return new Response(text, { status: 200, headers });
}

// ---- Deletion log (24 Nov 2026): every record removed from a shared store is copied to del_<YYYYMMDD>_<id>
// (one key per save, never rewritten) with who removed it, so anything removed by mistake can be put back
// (GET/POST /api/store/deleted, admin). The page also reports deletions it held back (see the loader) as held:true.
// idx_del lists the keys (read-modify-write, best effort: the keys themselves are the record; listKeys('del_') finds
// them if the index misses one). Kept DEL_KEEP_DAYS.
const ACT_RE = /^ob_activity$/;
export const DEL_IDX = 'idx_del', DEL_KEEP_DAYS = 120;
export async function logDeleted(kv, entry) {
  const day = entry.at.slice(0, 10).replace(/-/g, '');
  const key = `del_${day}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
  await putJSON(kv, key, entry);
  const idx = (await getJSON(kv, DEL_IDX)) || [];
  const cut = new Date(Date.now() - DEL_KEEP_DAYS * 864e5).toISOString().slice(0, 10).replace(/-/g, '');
  const keep = idx.filter(x => x && x.day >= cut), drop = idx.filter(x => x && x.day < cut);
  keep.push({ key, day, at: entry.at, by: entry.by, n: entry.recs.length, held: !!entry.held, stores: [...new Set(entry.recs.map(r => r.s))] });
  await putJSON(kv, DEL_IDX, keep);
  for (const d of drop) { try { await kv.delete(d.key); } catch (e) {} }
}

// ---- Change history (25 Nov 2026, Admin › History) -------------------------------------------------------------------
// Every save to a shared store is recorded here, on the server, so no page can skip, fake or delete it:
//   hist_<YYYYMMDD>_<id>   one per save: { at, by, uid, recs:[{ s, bk, k, op, ver, d|v }] }
//                          op add|edit|restore: d = { field: [before, after] } for the top-level fields that changed
//                          (an array that only grew is { field: { app:[added items], n:<length before> } });
//                          op remove: v = the whole record as it was; op refused: what an old or runaway page tried.
//   hidx_<YYYYMMDD>        the day's list, one short line per record changed: { e, t, by, s, k, id, so, op, f, lb }
// Kept HIST_KEEP_DAYS; older days are deleted the first time history is written on a new day.
export const HIST_KEEP_DAYS = 90;
const HIST_SKIP = /^ob_(activity|act_parts|size_log|migrations|keep_sos)$/;
export const histWanted = s => !HIST_SKIP.test(s);
const jeq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
export function histDiff(a, b) {
  const d = {}, A = a && typeof a === 'object' && !Array.isArray(a) ? a : {}, B = b && typeof b === 'object' && !Array.isArray(b) ? b : {};
  if ((a !== undefined && typeof a !== 'object') || Array.isArray(a) || (typeof b !== 'object') || Array.isArray(b)) { if (!jeq(a, b)) d._ = [a === undefined ? null : a, b]; return d; }
  new Set([...Object.keys(A), ...Object.keys(B)]).forEach(f => {
    if (f === '_k') return;
    const x = A[f], y = B[f]; if (jeq(x, y)) return;
    if (Array.isArray(x) && Array.isArray(y) && y.length > x.length && jeq(x, y.slice(0, x.length))) d[f] = { app: y.slice(x.length), n: x.length };
    else d[f] = [x === undefined ? null : x, y === undefined ? null : y];
  });
  return d;
}
const histDay = iso => iso.slice(0, 10).replace(/-/g, '');
export const histLabel = (s, k, v) => {
  v = v && typeof v === 'object' ? v : {};
  const so = v.so || (/^\d{16}__/.test(k) ? k.slice(0, 16) : '');
  const what = v.jobCardNumber ? `Job card ${v.jobCardNumber}${v.clientName ? ' — ' + v.clientName : ''}`
    : v.sku || v.article ? [v.sku, v.article].filter(Boolean).join(' · ')
    : v.date && v.window ? `${v.type || 'Booking'} ${v.date} ${v.window}`
    : /__/.test(k) ? k.split('__').slice(1).join(' · ') : (v.id || v.title || v.name || k);
  return { id: String(v.id || ''), so: String(so || ''), lb: String(what).slice(0, 90) };
};
export async function logHistory(kv, entry) {
  const day = histDay(entry.at), key = `hist_${day}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
  await putJSON(kv, key, entry);
  const lines = entry.recs.map(r => ({ e: key, t: entry.at.slice(11, 19), by: entry.by, s: r.s, k: r.k, id: r.id || '', so: r.so || '', op: r.op, f: r.d ? Object.keys(r.d).slice(0, 12) : [], lb: r.lb || r.k, why: r.why || undefined }));
  const ik = 'hidx_' + day, idx = (await getJSON(kv, ik)) || [];
  await putJSON(kv, ik, idx.concat(lines));
  // once a day, drop days past the keep period
  const gc = (await getJSON(kv, 'hist_gc')) || {};
  if (gc.day !== day) {
    await putJSON(kv, 'hist_gc', { day });
    const cut = histDay(new Date(Date.now() - HIST_KEEP_DAYS * 864e5).toISOString());
    for (const d of (gc.days || [])) if (d < cut) { const old = (await getJSON(kv, 'hidx_' + d)) || []; for (const e of [...new Set(old.map(x => x.e))]) { try { await kv.delete(e); } catch (er) {} } try { await kv.delete('hidx_' + d); } catch (er) {} }
    await putJSON(kv, 'hist_gc', { day, days: [...new Set((gc.days || []).filter(d => d >= cut).concat([day]))] });
  }
}

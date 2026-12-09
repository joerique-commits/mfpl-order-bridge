// Tag scan helpers (8 Dec 2026): shared by the public tag page endpoints (api/public/tag, api/public/tag-receive)
// and the admin PIN endpoint (api/admin/party-pin).
//
// Outside parties (step 2): a vendor such as NB receives furnishings sent to one of its receiver locations by scanning
// the tag's QR code and entering the party's PIN. The party list (name, receiver locations, active) lives with the
// furnishings locations in the shared store (ob_fab_locations → parties[]), edited by admin on the page. The PINs
// never reach the page: they are kept in AUTH as PBKDF2 hashes (ppin_<partyId>), set by api/admin/party-pin.
import { getJSON } from './kv.js';
import { getLinkKey, linkToken, bucketKey } from './store.js';

export const TAG_KINDS = { WHT: { store: 'ob_wh_tags', n: 16, kind: 'warehouse' }, FTS: { store: 'ob_fabric_entries', n: 16, kind: 'furnishings' } };
export const TAG_RE = /^(WHT|FTS)-\d{1,8}$/;
export const pinKey = id => 'ppin_' + String(id).replace(/[^A-Za-z0-9_]/g, '_');
export const partyFailId = id => 'party_' + String(id).replace(/[^A-Za-z0-9_]/g, '_');

// Validates t and k from a tag link. Returns { t, K } or { err:[message, status] }.
export async function checkTagLink(t, k) {
  t = String(t || '').trim().toUpperCase(); k = String(k || '');
  const m = TAG_RE.exec(t);
  if (!m || !/^[0-9a-f]{20}$/.test(k)) return { err: ['This tag link is not valid.', 403] };
  if ((await linkToken(await getLinkKey(APP_DATA), 'tag', t)) !== k) return { err: ['This tag link is not valid.', 403] };
  return { t, K: TAG_KINDS[m[1]] };
}

// Finds a record in a list store by id (or tagNo). Duplicate copies: the one written last wins, as on the page.
export async function findInList(store, n, match) {
  const docs = await Promise.all(Array.from({ length: n }, (_, i) => getJSON(APP_DATA, bucketKey(store, 'h' + i)).catch(() => null)));
  let best = null;
  docs.forEach((doc, i) => Object.entries((doc && doc.recs) || {}).forEach(([k, r]) => {
    const v = r && r.v; if (!v || typeof v !== 'object' || !match(v)) return;
    if (!best || String(r.at || '') > String(best.r.at || '')) best = { bk: 'h' + i, k, r };
  }));
  return best;   // { bk, k, r:{ v, ver, c, by, at } } or null
}
export const findTag = (K, id) => findInList(K.store, K.n, v => v.id === id || v.tagNo === id);

export async function fabLocations() {
  const doc = await getJSON(APP_DATA, bucketKey('ob_fab_locations', 'v')).catch(() => null);
  const v = doc && doc.recs && doc.recs._ && doc.recs._.v;
  return v && typeof v === 'object' ? v : { receivers: [], parties: [] };
}

const last = a => (Array.isArray(a) && a.length ? a[a.length - 1] : null);

// For a furnishings tag on its way: where the challan sends it and which active outside parties may receive it there.
export async function receiveOptions(e) {
  if (!e || (e.receipts && e.receipts.length)) return null;
  const d = last(e.dispatches); if (!d) return null;
  const L = await fabLocations();
  let toId = '';
  if (d.challanNo) {
    const c = await findInList('ob_fabric_challans', 8, v => v.challanNo === d.challanNo || v.id === d.challanNo);
    toId = c && c.r.v.toId ? String(c.r.v.toId) : '';
  }
  const recv = Array.isArray(L.receivers) ? L.receivers : [];
  if (!toId && d.to) { const r = recv.find(x => x && x.name === d.to); toId = r ? r.id : ''; }
  if (!toId) return null;
  const parties = (Array.isArray(L.parties) ? L.parties : []).filter(p => p && p.active !== false && Array.isArray(p.locs) && p.locs.includes(toId));
  if (!parties.length) return null;
  const ids = new Set(); parties.forEach(p => p.locs.forEach(id => ids.add(id)));
  const locations = recv.filter(r => r && ids.has(r.id)).map(r => ({ id: r.id, name: String(r.name || '').slice(0, 80) }));
  const toName = (recv.find(r => r && r.id === toId) || {}).name || d.to || '';
  return { toId, toName: String(toName).slice(0, 80), parties, locations };
}

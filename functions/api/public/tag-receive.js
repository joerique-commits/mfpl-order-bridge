// Outside party receives a furnishings tag by scanning it (8 Dec 2026, JK; step 2 of the tag QR links). No sign-in.
// POST /api/public/tag-receive?t=<tag>&k=<token>  { pin, name, loc, gps:{ lat, lng, acc } | null, gpsWhy }
//   -> { ok:true, receiptNo, at, location }  or  { error }
// Rules: only a furnishings tag on its way (dispatched, not received) to a receiver location that an active outside
// party covers; the PIN must be that party's (PBKDF2 hash in AUTH, set by admin); 10 wrong PINs for a party within
// 15 minutes lock that party for 15 minutes (same guard as sign-in); the chosen location must be one of the party's.
// It can only add a receipt: the tag gets receipts[] + destReceived*, and a receipt record goes into ob_fabric_receipts,
// through applyChanges, so the version check, History and the live-update stamps work as for any save from the page.
import { json, errorJson } from '../../_lib/http.js';
import { getJSON } from '../../_lib/kv.js';
import { applyChanges, djb2 } from '../../_lib/store.js';
import { verifyPassword } from '../../_lib/crypto.js';
import { lockedMinutesLeft, recordFailure, clearFailures } from '../../_lib/login-guard.js';
import { checkTagLink, findTag, receiveOptions, findInList, pinKey, partyFailId } from '../../_lib/tag-scan.js';

const str = (v, n) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, n);
const num = (v, lo, hi) => { if (v == null || v === '' || typeof v === 'boolean') return null; const x = Number(v); return Number.isFinite(x) && x >= lo && x <= hi ? Math.round(x * 1e6) / 1e6 : null; };

export async function onRequestPost({ request }) {
  const url = new URL(request.url);
  const c = await checkTagLink(url.searchParams.get('t'), url.searchParams.get('k')); if (c.err) return errorJson(...c.err);
  if (c.K.kind !== 'furnishings') return errorJson('Only furnishings tags can be received this way.', 400);
  let b; try { b = await request.json(); } catch (e) { return errorJson('Something went wrong sending the form. Try again.', 400); }
  const pin = String((b && b.pin) || '').trim(), name = str(b && b.name, 60), loc = String((b && b.loc) || '');
  if (!/^\d{4,8}$/.test(pin)) return errorJson('Enter your PIN (the digits Magari gave you).', 400);
  if (name.split(' ').filter(Boolean).length < 1 || name.length < 2) return errorJson('Enter your name.', 400);

  const f = await findTag(c.K, c.t);
  if (!f) return errorJson('This tag is not in Order Bridge any more. Ask Magari to check it.', 404);
  const e = f.r.v;
  if (e.receipts && e.receipts.length) return errorJson('This item has already been received. Nothing was changed.', 409);
  if (!(e.dispatches && e.dispatches.length)) return errorJson('This item has not been sent yet, so it cannot be received. Ask Magari to check it.', 409);
  const o = await receiveOptions(e);
  if (!o) return errorJson('This item is not on its way to a place that can receive it by scanning. Ask Magari to check it.', 409);

  // which party: the PIN must match one of the parties that cover the challan's destination
  let party = null;
  for (const p of o.parties) {
    const fid = partyFailId(p.id);
    const left = await lockedMinutesLeft(AUTH, fid);
    if (left) return errorJson(`Too many wrong PINs. Try again in ${left} minute${left === 1 ? '' : 's'}, or ask Magari for help.`, 429);
    const stored = await getJSON(AUTH, pinKey(p.id)).catch(() => null);
    if (stored && await verifyPassword(pin, stored)) { party = p; break; }
  }
  if (!party) {
    let locked = 0; for (const p of o.parties) locked = Math.max(locked, await recordFailure(AUTH, partyFailId(p.id)));
    return errorJson(locked ? `Too many wrong PINs. Try again in ${locked} minutes, or ask Magari for help.` : 'That PIN is not right for this delivery.', locked ? 429 : 403);
  }
  await clearFailures(AUTH, partyFailId(party.id));
  const L = o.locations.filter(l => party.locs.includes(l.id));
  const place = L.find(l => l.id === loc) || (L.length === 1 ? L[0] : null);
  if (!place) return errorJson('Choose where you received it.', 400);

  const lat = num(b && b.gps && b.gps.lat, -90, 90), lng = num(b && b.gps && b.gps.lng, -180, 180), acc = num(b && b.gps && b.gps.acc, 0, 1e6);
  const gps = lat !== null && lng !== null ? { lat, lng, acc: acc === null ? null : Math.round(acc) } : null;
  const at = new Date().toISOString();
  const receiptNo = 'RCV-' + (10000 + Math.floor(Math.random() * 90000));
  const by = `${name} (${str(party.name, 60)})`;
  const receipt = { receivedAt: at, receivedBy: by, receivedPhone: '—', location: place.name, receiptNo, via: 'scan', party: str(party.name, 60), partyId: party.id,
    gps, gpsWhy: gps ? '' : str(b && b.gpsWhy, 80) || 'not shared', offTarget: place.id !== o.toId ? o.toName : '' };
  const v = Object.assign({}, e, { receipts: (e.receipts || []).concat([receipt]), destReceivedAt: at, destReceivedBy: by, destLocation: place.name });
  const rk = 'scan_' + receiptNo;
  const rv = { id: receiptNo, receiptNo, date: at.slice(0, 10), createdAt: at, createdBy: by, createdByPhone: '—', location: place.name, via: 'scan',
    items: [{ id: e.id, sku: e.sku, fabricName: e.fabricName, qty: e.qty, unit: e.unit }] };
  const res = await applyChanges(APP_DATA, [{ s: 'ob_fabric_entries', bk: f.bk, k: f.k, v, ver: f.r.ver, c: f.r.c }], by + ' — by scan', 'scan');
  if (res.conflicts.length) return errorJson('Someone changed this item just now. Scan it again in a minute.', 409);
  try { await applyChanges(APP_DATA, [{ s: 'ob_fabric_receipts', bk: 'h' + (djb2(rk) % 8), k: rk, v: rv, ver: 0, c: Date.now() * 1000 }], by + ' — by scan', 'scan'); } catch (er) {}
  return json({ ok: true, receiptNo, at, location: place.name, party: party.name });
}

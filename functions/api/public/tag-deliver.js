// Delivery staff scan a warehouse tag at the client's site (9 Dec 2026, JK; step 3 of the tag QR links). No sign-in.
// POST /api/public/tag-deliver?t=<tag>&k=<token>  { pin, name, gps:{ lat, lng, acc } | null, gpsWhy }
//   -> { ok:true, at }  or  { error }
// Rules: only a warehouse tag whose SO has a dispatch booking approved or dispatched, with a slot date today or earlier
// (India time); the PIN must belong to an active outside party that delivers for that booking's vendor (PBKDF2 hash in
// AUTH, set by admin); 10 wrong PINs within 15 minutes lock the party for 15 minutes (same guard as sign-in, shared with
// tag-receive); one scan per tag. It only adds deliveries[] to the tag, through applyChanges (version check, History,
// live updates). The booking itself is not changed: supply still marks it Delivered with the POD, and the page shows the
// scans against the booking ("scanned 4 of 6 pieces"), flagging pieces not scanned and scans more than 1 km from the
// site's map pin. The distance is worked out here, from the booking's map link (or the site details form's).
import { json, errorJson } from '../../_lib/http.js';
import { getJSON } from '../../_lib/kv.js';
import { applyChanges, bucketKey, siteBucket, SITE_STORE } from '../../_lib/store.js';
import { verifyPassword } from '../../_lib/crypto.js';
import { lockedMinutesLeft, recordFailure, clearFailures } from '../../_lib/login-guard.js';
import { checkTagLink, findTag, pinKey, partyFailId, deliveryOptions, deliveredScan, siteCoords, metresBetween, FAR_METRES } from '../../_lib/tag-scan.js';

const str = (v, n) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, n);
const num = (v, lo, hi) => { if (v == null || v === '' || typeof v === 'boolean') return null; const x = Number(v); return Number.isFinite(x) && x >= lo && x <= hi ? Math.round(x * 1e6) / 1e6 : null; };
const fmtDay = iso => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', timeZone: 'Asia/Kolkata' }); };

export async function onRequestPost({ request }) {
  const url = new URL(request.url);
  const c = await checkTagLink(url.searchParams.get('t'), url.searchParams.get('k')); if (c.err) return errorJson(...c.err);
  if (c.K.kind !== 'warehouse') return errorJson('Only warehouse tags can be scanned as delivered.', 400);
  let b; try { b = await request.json(); } catch (e) { return errorJson('Something went wrong sending the form. Try again.', 400); }
  const pin = String((b && b.pin) || '').trim(), name = str(b && b.name, 60);
  if (!/^\d{4,8}$/.test(pin)) return errorJson('Enter your PIN (the digits Magari gave you).', 400);
  if (name.length < 2) return errorJson('Enter your name.', 400);

  const f = await findTag(c.K, c.t);
  if (!f) return errorJson('This tag is not in Order Bridge any more. Ask Magari to check it.', 404);
  const t = f.r.v;
  const prev = deliveredScan(t);
  if (prev) return errorJson(`This piece was already scanned as delivered${prev.at ? ' on ' + fmtDay(prev.at) : ''}. Nothing was changed.`, 409);
  const opts = await deliveryOptions(t);
  if (!opts) return errorJson('This piece is not on a delivery booked for today. Ask Magari to check it.', 409);

  // which party: the PIN must match one of the parties delivering for these bookings
  const parties = []; opts.forEach(o => o.parties.forEach(p => { if (!parties.some(x => x.id === p.id)) parties.push(p); }));
  let party = null;
  for (const p of parties) {
    const left = await lockedMinutesLeft(AUTH, partyFailId(p.id));
    if (left) return errorJson(`Too many wrong PINs. Try again in ${left} minute${left === 1 ? '' : 's'}, or ask Magari for help.`, 429);
    const stored = await getJSON(AUTH, pinKey(p.id)).catch(() => null);
    if (stored && await verifyPassword(pin, stored)) { party = p; break; }
  }
  if (!party) {
    let locked = 0; for (const p of parties) locked = Math.max(locked, await recordFailure(AUTH, partyFailId(p.id)));
    return errorJson(locked ? `Too many wrong PINs. Try again in ${locked} minutes, or ask Magari for help.` : 'That PIN is not right for this delivery.', locked ? 429 : 403);
  }
  await clearFailures(AUTH, partyFailId(party.id));
  const bk = opts.find(o => o.parties.some(p => p.id === party.id)).b;

  const lat = num(b && b.gps && b.gps.lat, -90, 90), lng = num(b && b.gps && b.gps.lng, -180, 180), acc = num(b && b.gps && b.gps.acc, 0, 1e6);
  const gps = lat !== null && lng !== null ? { lat, lng, acc: acc === null ? null : Math.round(acc) } : null;
  let mapLink = str(bk.mapLink, 500);
  if (!mapLink) { try { const sd = await getJSON(APP_DATA, bucketKey(SITE_STORE, siteBucket(bk.so))); const sr = sd && sd.recs && sd.recs[bk.so]; mapLink = str(sr && sr.v && sr.v.fields && sr.v.fields.map, 500); } catch (e) {} }
  const site = mapLink ? await siteCoords(mapLink).catch(() => null) : null;
  const dist = gps && site ? metresBetween(gps, site) : null;
  const at = new Date().toISOString();
  const by = `${name} (${str(party.name, 60)})`;
  const scan = { at, by, name, party: str(party.name, 60), partyId: party.id, via: 'scan', bookingId: bk.id, slotDate: str(bk.date, 10),
    gps, gpsWhy: gps ? '' : str(b && b.gpsWhy, 80) || 'not shared', site, siteWhy: site ? '' : mapLink ? 'map link has no location' : 'no map pin',
    dist, far: dist !== null && dist > FAR_METRES, atWarehouse: !!(t.receipts && t.receipts.length) };
  const v = Object.assign({}, t, { deliveries: (Array.isArray(t.deliveries) ? t.deliveries : []).concat([scan]) });
  const res = await applyChanges(APP_DATA, [{ s: 'ob_wh_tags', bk: f.bk, k: f.k, v, ver: f.r.ver, c: f.r.c }], by + ' — delivery scan', 'scan');
  if (res.conflicts.length) return errorJson('Someone changed this piece just now. Scan it again in a minute.', 409);
  return json({ ok: true, at, party: party.name });
}

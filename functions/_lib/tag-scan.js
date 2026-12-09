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

// ---- Delivery scans (9 Dec 2026, JK; step 3 of the tag QR links)
// Third-party delivery staff scan each piece's warehouse tag at the client's site. A scan only counts when the piece's SO
// has a dispatch booking that supply approved (confirmed) or marked dispatched, with a slot date today or earlier (India
// time), and the party's PIN belongs to an active outside party that delivers for that booking's vendor (party.dvend[] +
// the comma-separated party.dother). The scan is evidence only: supply still marks the booking Delivered with the POD.
export const DELIVER_STATUSES = ['confirmed', 'dispatched'];
export const FAR_METRES = 1000;
export const istToday = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const norm = v => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().toLowerCase();
export const partyVendors = p => [].concat(Array.isArray(p.dvend) ? p.dvend : [], String(p.dother || '').split(',')).map(norm).filter(Boolean);

export async function listAll(store, n) {
  const docs = await Promise.all(Array.from({ length: n }, (_, i) => getJSON(APP_DATA, bucketKey(store, 'h' + i)).catch(() => null)));
  const byId = {};
  docs.forEach(doc => Object.values((doc && doc.recs) || {}).forEach(r => {
    const v = r && r.v; if (!v || typeof v !== 'object' || !v.id) return;
    if (!byId[v.id] || String(r.at || '') > String(byId[v.id].at || '')) byId[v.id] = { v, at: r.at };
  }));
  return Object.values(byId).map(x => x.v);
}

export const deliveredScan = t => (Array.isArray(t.deliveries) ? t.deliveries : []).find(d => d && d.via === 'scan') || null;

// For a warehouse tag: the bookings it could be delivered on now, each with the parties that may scan it, best first.
export async function deliveryOptions(t) {
  if (!t || !t.so || deliveredScan(t)) return null;
  const today = istToday();
  const bks = (await listAll('ob_slot_bookings', 16)).filter(b => b.type === 'dispatch' && b.so === t.so && DELIVER_STATUSES.includes(b.status) && String(b.date || '') <= today
    && (b.items || []).some(i => +i.qty > 0));
  if (!bks.length) return null;
  const parties = ((await fabLocations()).parties || []).filter(p => p && p.active !== false && p.id);
  const out = bks.map(b => ({ b, parties: parties.filter(p => partyVendors(p).includes(norm(b.vendor))) })).filter(x => x.parties.length);
  if (!out.length) return null;
  const skuHit = x => (x.b.items || []).some(i => i.sku === t.sku && +i.qty > 0) ? 0 : 1;
  out.sort((x, y) => skuHit(x) - skuHit(y) || String(x.b.date).localeCompare(String(y.b.date)) || String(x.b.id).localeCompare(String(y.b.id)));
  return out;
}

// Site location from a Google Maps link: the place pin (!3d…!4d…), a q= / ll= / query= pair, or the map centre (@lat,lng).
export function coordsFromText(s) {
  s = String(s || ''); try { s = decodeURIComponent(s); } catch (e) {}
  const ok = (a, b) => { const lat = +a, lng = +b; return Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && (lat || lng) ? { lat, lng } : null; };
  let m = /!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/.exec(s); if (m) return ok(m[1], m[2]);
  m = /[?&](?:q|query|ll|destination|center|daddr|sll)=(?:loc:)?\s*(-?\d+(?:\.\d+)?)\s*,\s*\+?(-?\d+(?:\.\d+)?)/.exec(s); if (m) return ok(m[1], m[2]);
  m = /@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/.exec(s); if (m) return ok(m[1], m[2]);
  m = /^\s*(-?\d{1,2}\.\d{3,})\s*,\s*(-?\d{1,3}\.\d{3,})\s*$/.exec(s); if (m) return ok(m[1], m[2]);
  return null;
}
// Short links (maps.app.goo.gl, goo.gl/maps) are followed for up to 4 redirects, best effort; no location → null.
export async function siteCoords(link) {
  let u = String(link || '').trim(); if (!/^https?:\/\//i.test(u)) return coordsFromText(u);
  for (let i = 0; i < 5; i++) {
    const c = coordsFromText(u); if (c) return c;
    if (!/^https:\/\/(maps\.app\.goo\.gl|goo\.gl|www\.google\.[a-z.]+|google\.[a-z.]+|maps\.google\.[a-z.]+)\//i.test(u)) return null;
    let r; try {
      const ac = typeof AbortController !== 'undefined' ? new AbortController() : null; const tm = ac ? setTimeout(() => ac.abort(), 4000) : null;
      r = await fetch(u, { redirect: 'manual', signal: ac ? ac.signal : undefined }); if (tm) clearTimeout(tm);
    } catch (e) { return null; }
    const loc = r.headers.get('location');
    if (!loc) { if (i === 0 || r.status !== 200) return null; try { return coordsFromText((await r.text()).slice(0, 200000)); } catch (e) { return null; } }
    u = new URL(loc, u).toString();
  }
  return coordsFromText(u);
}
export function metresBetween(a, b) {
  const R = 6371000, rad = x => x * Math.PI / 180, dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.min(1, Math.sqrt(h))));
}

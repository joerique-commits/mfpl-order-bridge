// Tag scan page (8 Dec 2026, JK): the QR code on a printed warehouse tag (WHT-…) or furnishings tag (FTS-…) is a link to
// /tag.html?t=<tag>&k=<token>. That page calls this endpoint, which needs no sign-in, so anyone holding the tag can see it.
// GET /api/public/tag?t=<tag>&k=<token>  -> { tag:{ kind, id, article, sku, piece, packets, qty, unit, note, status, events[] } }
// k must equal HMAC(linkKey, 'tag|' + tag) (first 20 hex), the same signing as the customer site-details link.
// Read-only, and only what someone handling the goods needs: no prices, PO/SO numbers, customer names or other records.
import { json, errorJson } from '../../_lib/http.js';
import { getJSON } from '../../_lib/kv.js';
import { getLinkKey, linkToken, bucketKey } from '../../_lib/store.js';

const KINDS = { WHT: { store: 'ob_wh_tags', n: 16, kind: 'warehouse' }, FTS: { store: 'ob_fabric_entries', n: 16, kind: 'furnishings' } };
const s = (v, n) => String(v == null ? '' : v).slice(0, n || 200);
const last = a => (Array.isArray(a) && a.length ? a[a.length - 1] : null);

async function findTag(store, n, id) {
  const docs = await Promise.all(Array.from({ length: n }, (_, i) => getJSON(APP_DATA, bucketKey(store, 'h' + i)).catch(() => null)));
  let best = null;
  docs.forEach(doc => Object.values((doc && doc.recs) || {}).forEach(r => {
    const v = r && r.v; if (!v || typeof v !== 'object') return;
    if (v.id === id || v.tagNo === id) { if (!best || String(r.at || '') > String(best.at || '')) best = r; }   // duplicate copies: the one written last wins (as on the page)
  }));
  return best ? best.v : null;
}

function warehouseView(t) {
  const d = last(t.dispatches), r = last(t.receipts);
  const status = r ? 'Received at the brand warehouse' : d ? 'On its way to the brand warehouse' : 'Packed at the factory, waiting to be sent';
  const events = [{ what: 'Tagged and packed at the factory', at: s(t.packedAt, 40) }];
  if (d) events.push({ what: 'Sent to the brand warehouse', at: s(d.dispatchedAt, 40) });
  if (r) events.push({ what: 'Received at the brand warehouse', at: s(r.receivedAt, 40) });
  return { kind: 'warehouse', id: s(t.tagNo || t.id, 40), article: s(t.article), sku: s(t.sku, 80),
    piece: t.seq ? `${t.seq} of ${t.seqTotal}` : '', packets: t.packets ? s(t.packets, 10) : '', qty: '', unit: '',
    note: s(t.note, 200), status, events };
}

function furnishingsView(e) {
  const d = last(e.dispatches), r = last(e.receipts);
  const to = d ? s(d.to || '', 80) : '';
  const status = r ? `Received${r.location ? ' at ' + s(r.location, 80) : ''}` : d ? `On its way${to ? ' to ' + to : ''}` : 'Logged, waiting to be sent';
  const events = [{ what: 'Logged at intake', at: s(e.addedAt || e.received, 40) }];
  if (d) events.push({ what: `Sent${to ? ' to ' + to : ''}${d.challanNo ? ' on challan ' + s(d.challanNo, 40) : ''}`, at: s(d.dispatchedAt, 40) });
  if (r) events.push({ what: `Received${r.location ? ' at ' + s(r.location, 80) : ''}`, at: s(r.receivedAt, 40) });
  return { kind: 'furnishings', id: s(e.id, 40), article: s(e.fabricName), sku: e.sku && e.sku !== 'NA' ? s(e.sku, 80) : '',
    piece: '', packets: '', qty: e.qty != null ? s(e.qty, 20) : '', unit: s(e.unit, 20), note: '', status, events };
}

export async function onRequestGet({ request }) {
  const url = new URL(request.url);
  const t = (url.searchParams.get('t') || '').trim().toUpperCase(), k = url.searchParams.get('k') || '';
  const m = /^(WHT|FTS)-\d{1,8}$/.exec(t);
  if (!m || !/^[0-9a-f]{20}$/.test(k)) return errorJson('This tag link is not valid.', 403);
  if ((await linkToken(await getLinkKey(APP_DATA), 'tag', t)) !== k) return errorJson('This tag link is not valid.', 403);
  const K = KINDS[m[1]];
  const rec = await findTag(K.store, K.n, t);
  if (!rec) return errorJson('This tag is not in Order Bridge any more. Ask Magari to check it.', 404);
  return json({ tag: K.kind === 'warehouse' ? warehouseView(rec) : furnishingsView(rec) });
}

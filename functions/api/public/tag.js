// Tag scan page (8 Dec 2026, JK): the QR code on a printed warehouse tag (WHT-…) or furnishings tag (FTS-…) is a link to
// /tag.html?t=<tag>&k=<token>. That page calls this endpoint, which needs no sign-in, so anyone holding the tag can see it.
// GET /api/public/tag?t=<tag>&k=<token>  -> { tag:{ kind, id, article, sku, piece, packets, qty, unit, note, status, events[] } }
// k must equal HMAC(linkKey, 'tag|' + tag) (first 20 hex), the same signing as the customer site-details link.
// Read-only, and only what someone handling the goods needs: no prices, PO/SO numbers, customer names or other records.
// Furnishings tags on their way to a location an outside party covers also get receive:{ to, locations } (step 2, see tag-receive.js).
// Warehouse tags on a dispatch booking due today or earlier, with an outside party delivering for its vendor, get
// deliver:{ date, window } (step 3, see tag-deliver.js). No customer name or address is sent.
import { json, errorJson } from '../../_lib/http.js';
import { checkTagLink, findTag, receiveOptions, deliveryOptions, deliveredScan } from '../../_lib/tag-scan.js';

const s = (v, n) => String(v == null ? '' : v).slice(0, n || 200);
const last = a => (Array.isArray(a) && a.length ? a[a.length - 1] : null);

function warehouseView(t) {
  const d = last(t.dispatches), r = last(t.receipts);
  const status = deliveredScan(t) ? "Scanned at the client's site" : r ? 'Received at the brand warehouse' : d ? 'On its way to the brand warehouse' : 'Packed at the factory, waiting to be sent';
  const events = [{ what: 'Tagged and packed at the factory', at: s(t.packedAt, 40) }];
  if (d) events.push({ what: 'Sent to the brand warehouse', at: s(d.dispatchedAt, 40) });
  if (r) events.push({ what: 'Received at the brand warehouse', at: s(r.receivedAt, 40) });
  const dl = deliveredScan(t);
  if (dl) events.push({ what: `Scanned at the client's site${dl.by ? ' by ' + s(dl.by, 120) : ''}`, at: s(dl.at, 40) });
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
  if (r) events.push({ what: `Received${r.location ? ' at ' + s(r.location, 80) : ''}${r.via === 'scan' && r.receivedBy ? ' by ' + s(r.receivedBy, 120) : ''}`, at: s(r.receivedAt, 40) });
  return { kind: 'furnishings', id: s(e.id, 40), article: s(e.fabricName), sku: e.sku && e.sku !== 'NA' ? s(e.sku, 80) : '',
    piece: '', packets: '', qty: e.qty != null ? s(e.qty, 20) : '', unit: s(e.unit, 20), note: '', status, events };
}

export async function onRequestGet({ request }) {
  const url = new URL(request.url);
  const c = await checkTagLink(url.searchParams.get('t'), url.searchParams.get('k')); if (c.err) return errorJson(...c.err);
  const f = await findTag(c.K, c.t);
  if (!f) return errorJson('This tag is not in Order Bridge any more. Ask Magari to check it.', 404);
  const rec = f.r.v;
  if (c.K.kind === 'warehouse') {
    const o = await deliveryOptions(rec).catch(() => null);
    return json({ tag: warehouseView(rec), deliver: o ? { date: s(o[0].b.date, 10), window: s(o[0].b.window, 40) } : null });
  }
  const o = await receiveOptions(rec).catch(() => null);
  return json({ tag: furnishingsView(rec), receive: o ? { to: o.toName, locations: o.locations } : null });
}

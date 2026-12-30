// =====================================================================================
// Order Bridge Assistant — phase 1: the order card; phase 2: team reports; phase 3: AI questions and email drafts (13 Nov 2026).
// Runs inside the side panel that Order Bridge opens (a same-origin frame). It reads the
// lists and rule functions Order Bridge already holds in memory (parent.__obAsst.get) and
// never saves anything. Every figure and date comes from those functions, so the card
// always agrees with the screens, including what each team is allowed to see.
// =====================================================================================
(function(){
'use strict';
var P = null;
try { P = window.parent && window.parent !== window ? window.parent.__obAsst : null; } catch(e){ P = null; }
var out = document.getElementById('out'), qEl = document.getElementById('q');
function esc(s){ return String(s == null ? '' : s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }

if (!P){
  out.innerHTML = '<div class="card"><h2>Open the Assistant from Order Bridge</h2><p class="note">Sign in to Order Bridge and choose <b>Assistant</b> in the menu. This page has no data of its own.</p></div>';
  document.getElementById('f').style.display = 'none'; document.getElementById('btnWide').style.display = 'none'; document.getElementById('btnClose').style.display = 'none';
  return;
}
try { var th = window.parent.document.documentElement.dataset.theme; if (th) document.documentElement.dataset.theme = th; } catch(e){}

var g = function(n){ return P.get(n); };
var W = window.parent;
var MON = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
function fmtD(s){ var m = String(s || '').match(/^(\d{4})-(\d\d)-(\d\d)/); return m ? (+m[3]) + ' ' + MON[+m[2] - 1] + ' ' + m[1] : ''; }
function day(s){ return String(s || '').slice(0, 10); }
function inr(n){ return '₹' + Math.round(+n || 0).toLocaleString('en-IN'); }
function num(n){ n = +n || 0; return Math.abs(n - Math.round(n)) < 1e-6 ? String(Math.round(n)) : n.toFixed(2); }
function call(name){ var f = g(name); if (typeof f !== 'function') return undefined; try { return f.apply(null, Array.prototype.slice.call(arguments, 1)); } catch(e){ return undefined; } }
function can(sec){ return !!call('canViewSection', sec, (g('state') || {}).role); }

var STAGE = { draft:['Draft with sales', ''], submitted:['Sent to supply, PO not raised', 'warn'], po_raised:['Marked raised, waiting for the ERP PO', 'warn'], po_confirmed:['PO raised', 'good'] };
var FAB_ST = { received:['Received at factory', 'good'], in_transit:['In transit', 'warn'], awaiting_dispatch:['Tagged, not sent', 'warn'], no_tag:['No tag yet', 'crit'] };
var PO_ST = { full:['All POs raised', 'good'], part:['Part of the order has POs', 'warn'], nopo:['No PO yet', 'crit'] };
var WHO = { factory:'Factory', supply:'Supply', sales:'Sales' };

// ------------------------------------------------------------------ one PO / SKU line
function lineOf(o, see){
  var L = { id:o.id, so:o.so, article:o.article || '', sku:o.sku || '', qty:+(o.poQty || o.qty) || 0, uom:o.uom || '', po:o.po || '', supplier:o.supplier || '',
    stageKey:o.lifecycle, stage:(STAGE[o.lifecycle] || [o.lifecycle || '', ''])[0], factory:!!call('isFactoryLine', o) };
  L.poDate = o.po ? (call('poDateOf', o) || '') : '';
  if (see.deadlines){
    L.clientDate = o.committedDeadline ? (call('viewC', o.committedDeadline) || '') : '';
    var f = call('effF', o); L.factoryDate = f ? (call('viewF', f) || '') : '';
    L.dateStatus = call('dlStatusOf', o) || '';
    if (o.deadlineNeg && o.deadlineNeg.status) L.negotiation = o.deadlineNeg.status === 'awaiting_sales' ? 'Date change proposed, waiting for sales' : o.deadlineNeg.status === 'awaiting_factory' ? 'Date change proposed, waiting for the factory' : 'Date change under discussion';
    L.risks = (call('lineRisks', o) || []).map(function(r){ return { sev:r.sev === 'critical' ? 'crit' : 'warn', text:r.text }; });
  }
  if (see.jobcards && L.factory && o.lifecycle === 'po_confirmed'){ var j = call('xJcInfo', o); L.jobCard = j ? { card:j.card, stage:j.lab, n:j.n } : { card:'', stage:'No job card yet', n:0 }; }
  if (see.readiness){
    var idx = call('xCatIndex'), r = idx && idx.byLine ? idx.byLine.get(o.id) : null;
    if (r){ var ow = call('xCatOwners', r) || {}, info = (g('XCAT_INFO') || {})[r.c] || {};
      L.cat = r.packed ? { packed:true } : { c:r.c, label:info.label || '', sev:info.sev === 'good' ? 'good' : info.sev === 'warn' ? 'warn' : 'crit', reason:call('xCatReason', r) || '', next:(ow.list || []).map(function(k){ return WHO[k] || k; }), why:ow.why || [] }; }
  }
  if (see.confirmations && o.detail){
    var d = o.detail, fd = g('fabricDisplayName');
    var fabs = (d.fabrics || []).map(function(x){ var n = ''; try { n = fd ? fd(x) : ''; } catch(e){} return n ? n + (x.placement ? ' (' + x.placement + ')' : '') : ''; }).filter(Boolean);
    var fins = (d.finishes || []).map(function(x){ return x.type === 'other' ? x.otherFinishName : x.polishName; }).filter(Boolean);
    if (fabs.length || fins.length) L.spec = { fabrics:fabs, finishes:fins };
  }
  return L;
}

// ------------------------------------------------------------------ sales order card
function buildSo(so){
  var h = (g('DPI_BY_SO') || {})[so]; var lines = ((g('LINES_BY_SO') || {})[so] || []).slice();
  if (!h && !lines.length) return null;
  var see = { confirmations:can('confirmations'), deadlines:can('deadlines'), jobcards:can('jobcards'), fabric:can('fabric'), warehousetag:can('warehousetag'),
    stockblock:can('stockblock'), slots:can('slots'), sorevision:can('sorevision'), flushout:can('flushout'), readiness:!!call('xCatOn') };
  var C = { kind:'so', so:so, see:see, tl:[] };
  h = h || {};
  C.head = { customer:h.customer || (lines[0] || {}).customer || '', city:h.city || '', date:h.date || '', rep:h.rep || '', vertical:h.vertical || '', cancelled:!!h.cancelled };
  if (h.date) C.tl.push({ at:h.date, text:'Sales order dated ' + fmtD(h.date) });
  if (see.confirmations && h.so){ var ps = call('poStatusOf', h); if (ps) C.head.po = { key:ps.key, label:(PO_ST[ps.key] || [ps.key])[0], cls:(PO_ST[ps.key] || ['', ''])[1], reason:ps.reason || '' }; }
  if (see.flushout && h.so) C.money = { value:+h.value || 0, collectedExTax:+h.collectedExTax || 0, total:+h.total || 0, collected:+h.collected || 0, balance:Math.max(0, (+h.total || 0) - (+h.collected || 0)) };

  if (see.confirmations){
    C.lines = lines.map(function(o){ return lineOf(o, see); });
    var seenPo = {};
    lines.forEach(function(o){ var d = o.po ? call('poDateOf', o) : ''; if (o.po && d && !seenPo[o.po]){ seenPo[o.po] = 1; C.tl.push({ at:d, text:'PO ' + o.po + ' raised' + (o.supplier ? ' with ' + o.supplier : '') }); }
      if (o.appNative && o.submittedAt) C.tl.push({ at:o.submittedAt, text:'PO request for ' + (o.article || o.sku) + ' sent to supply' + (o.submittedBy ? ' by ' + o.submittedBy : '') });
      if (see.deadlines && o.productionDeadlineSetAt && o.productionDeadline) C.tl.push({ at:o.productionDeadlineSetAt, text:'Factory date set for ' + (o.article || o.sku) + (o.productionDeadlineSetBy ? ' by ' + o.productionDeadlineSetBy : '') });
      if (see.deadlines) (o.deadlineNegHistory || []).concat(o.deadlineNeg ? [o.deadlineNeg] : []).forEach(function(n){ (n.rounds || []).forEach(function(r){ if (r.at) C.tl.push({ at:r.at, text:(r.side === 'factory' ? 'Factory' : 'Sales') + ' ' + (r.act === 'propose' ? 'proposed a date change' : r.act === 'accept' ? 'accepted the date' : r.act === 'counter' ? 'answered with another date' : (r.act || 'updated the date')) + ' for ' + (o.article || o.sku) + (r.by ? ' (' + r.by + ')' : '') }); }); });
    });
    var prod = call('productLines', so) || [], needs = g('needsPo');
    C.toRaise = prod.map(function(l){ var s = call('soLineState', l); return s && typeof needs === 'function' && needs(s) ? { code:l.code, name:l.name, qty:+l.qty || 0, open:+s.open || 0, uom:l.uom || '' } : null; }).filter(Boolean);
  }
  var pos = {}; lines.forEach(function(o){ if (o.po) pos[o.po] = 1; });

  if (see.jobcards) (g('JOB_CARDS') || []).forEach(function(j){ if (j.linkedPo && pos[j.linkedPo]) (j.scanHistory || []).forEach(function(s, i){ if (s.scannedAt) C.tl.push({ at:s.scannedAt, text:'Job card ' + j.jobCardNumber + (i ? ' scanned again' : ' captured') + (s.scannedBy ? ' by ' + s.scannedBy : '') }); }); });

  if (see.fabric){
    C.fabric = (g('FABRIC_ENTRIES') || []).filter(function(e){ return e.po && pos[e.po]; }).map(function(e){
      var st = call('entryStatus', e) || '';
      C.tl.push({ at:e.addedAt || e.received, text:'Fabric ' + (e.fabricName || e.sku) + ' logged (' + e.id + ')' });
      (e.dispatches || []).forEach(function(d){ if (d.dispatchedAt) C.tl.push({ at:d.dispatchedAt, text:'Fabric ' + (e.fabricName || e.sku) + ' sent to the factory' + (d.challanNo ? ', challan ' + d.challanNo : '') }); });
      (e.receipts || []).forEach(function(d){ if (d.receivedAt) C.tl.push({ at:d.receivedAt, text:'Fabric ' + (e.fabricName || e.sku) + ' received at the factory' }); });
      return { id:e.id, name:e.fabricName || e.sku || '', qty:num(e.qty) + ' ' + (e.unit || ''), product:e.product || '', po:e.po, status:(FAB_ST[st] || [st, ''])[0], cls:(FAB_ST[st] || ['', ''])[1] };
    });
  }
  if (see.warehousetag){
    var by = {};
    (g('WAREHOUSE_TAGS') || []).filter(function(t){ return t.so === so || (t.po && pos[t.po]); }).forEach(function(t){
      var k = t.sku + '|' + t.po, a = by[k] = by[k] || { sku:t.sku, article:t.article || '', po:t.po || '', of:+t.seqTotal || 0, tagged:0, sent:0, received:0, zones:[] };
      a.tagged++; if ((t.dispatches || []).length) a.sent++; if ((t.receipts || []).length) a.received++; if (t.zone && a.zones.indexOf(t.zone) < 0) a.zones.push(t.zone);
      if (t.packedAt) C.tl.push({ at:t.packedAt, text:'Package ' + t.tagNo + ' tagged at the factory (' + (t.article || t.sku) + ')' });
      (t.dispatches || []).forEach(function(d){ if (d.dispatchedAt) C.tl.push({ at:d.dispatchedAt, text:'Package ' + t.tagNo + ' left the factory' }); });
      (t.receipts || []).forEach(function(d){ if (d.receivedAt) C.tl.push({ at:d.receivedAt, text:'Package ' + t.tagNo + ' received at the warehouse' }); });
    });
    C.wh = Object.keys(by).map(function(k){ return by[k]; });
  }
  if (see.stockblock){
    C.blocks = (g('STOCK_BLOCK_REQUESTS') || []).filter(function(r){ return r.so === so; }).map(function(r){
      var d = call('xSbDisp', r), left = call('xSbLeft', r);
      if (r.requestedAt) C.tl.push({ at:r.requestedAt, text:'Stock block requested: ' + num(r.qtyRequested) + ' ' + (r.article || r.sku) + ' at ' + r.warehouse + (r.requestedBy ? ' by ' + r.requestedBy : '') });
      if (r.decidedAt) C.tl.push({ at:r.decidedAt, text:'Stock block ' + r.status + (r.decidedBy ? ' by ' + r.decidedBy : '') });
      return { id:r.id, article:r.article || r.sku, qty:num(r.qtyRequested) + ' ' + (r.uom || ''), wh:r.warehouse, status:r.status === 'approved' && d && !(left > 0) ? 'dispatched to the customer' : r.status, left:r.status === 'approved' ? left : null };
    });
  }
  if (see.slots){
    C.bookings = (g('SLOT_BOOKINGS') || []).filter(function(b){ return b.so === so; }).map(function(b){
      var B = { id:b.id, type:b.type === 'installation' ? 'Installation' : 'Dispatch', date:b.date, window:b.window || '', status:b.status || '', vendor:b.vendor || '', items:(b.items || []).map(function(i){ return num(i.qty) + ' × ' + (i.article || i.sku); }) };
      if (b.type !== 'installation'){ var r = call('ddFor', b.id); B.dd = r ? (call('ddComplete', r) ? { ok:true, text:r.override ? 'Dispatch Day check: cleared by admin' : 'Dispatch Day check: complete' } : { ok:false, text:'Dispatch Day check waiting on: ' + (call('ddMissing', r) || []).join('; ') }) : { ok:false, text:'Dispatch Day check not started' }; }
      if (b.bookedAt) C.tl.push({ at:b.bookedAt, text:B.type + ' booked for ' + fmtD(b.date) + (b.bookedBy ? ' by ' + b.bookedBy : '') });
      if (b.approvedAt) C.tl.push({ at:b.approvedAt, text:B.type + ' booking approved' + (b.approvedBy ? ' by ' + b.approvedBy : '') });
      if (b.dispatchedAt) C.tl.push({ at:b.dispatchedAt, text:'Dispatched' + (b.vendor ? ' with ' + b.vendor : '') });
      if (b.pod && (b.pod.at || b.pod.capturedAt)) C.tl.push({ at:b.pod.at || b.pod.capturedAt, text:'Delivery confirmed (proof of delivery recorded)' });
      return B;
    });
    var sd = W.__obLm && W.__obLm.sites ? (W.__obLm.sites() || {})[so] : null;
    C.site = sd ? { submitted:!!sd.submittedAt, at:sd.submittedAt || sd.createdAt || '' } : null;
    if (sd && sd.submittedAt) C.tl.push({ at:sd.submittedAt, text:'Customer site details submitted' });
  }
  if (see.sorevision){
    C.revisions = (g('SO_REVISION_REQUESTS') || []).filter(function(r){ return r.so === so || (r.newSos || []).some(function(n){ return n.so === so; }); }).map(function(r){
      if (r.requestedAt) C.tl.push({ at:r.requestedAt, text:'SO revision ' + r.id + ' requested' + (r.requestedBy ? ' by ' + r.requestedBy : '') });
      return { id:r.id, status:String(r.status || '').replace(/_/g, ' '), role:r.so === so ? 'This SO is being replaced by ' + ((r.newSos || []).map(function(n){ return n.so; }).join(', ') || 'a new SO') : 'This SO replaces ' + r.so };
    });
  }
  C.tl = C.tl.filter(function(e){ return e.at; }).sort(function(a, b){ return day(a.at) === day(b.at) ? String(a.at).localeCompare(String(b.at)) : day(a.at).localeCompare(day(b.at)); });
  return C;
}

// ------------------------------------------------------------------ purchase order card
function buildPo(po){
  var pl = (g('POL_BY_PO') || {})[po] || []; var lines = (g('ORDERS') || []).filter(function(o){ return o.po === po; });
  if (!pl.length && !lines.length) return null;
  var see = { confirmations:can('confirmations'), deadlines:can('deadlines'), jobcards:can('jobcards'), fabric:can('fabric'), readiness:!!call('xCatOn') };
  var f = pl[0] || {};
  var C = { kind:'po', po:po, see:see, head:{ supplier:f.supplier || (lines[0] || {}).supplier || '', date:f.poDate || '', customer:f.customer || (lines[0] || {}).customer || '' } };
  var sos = {}; lines.forEach(function(o){ if (o.so) sos[o.so] = 1; }); pl.forEach(function(l){ var s = l.linkSo || l.so; if (s && (g('DPI_BY_SO') || {})[s]) sos[s] = 1; });
  C.sos = Object.keys(sos);
  if (see.confirmations){
    C.lines = lines.map(function(o){ return lineOf(o, see); });
    var have = {}; lines.forEach(function(o){ have[o.sku] = 1; });
    C.other = pl.filter(function(l){ return !have[l.code]; }).map(function(l){ return { code:l.code, name:l.name, qty:num(l.qty) + ' ' + (l.uom || '') }; });
  }
  if (see.fabric) C.fabric = (g('FABRIC_ENTRIES') || []).filter(function(e){ return e.po === po || e.furnishingsPo === po; }).map(function(e){ var st = call('entryStatus', e) || '';
    return { id:e.id, name:e.fabricName || e.sku || '', qty:num(e.qty) + ' ' + (e.unit || ''), product:e.product || '', po:e.po, status:(FAB_ST[st] || [st, ''])[0], cls:(FAB_ST[st] || ['', ''])[1] }; });
  return C;
}

// ------------------------------------------------------------------ find
function find(q){
  q = String(q || '').trim(); if (!q) return { none:true };
  var D = g('DPI_BY_SO') || {}, PL = g('POL_BY_PO') || {}, digits = q.replace(/[\s-]/g, '');
  var hits = [];
  if (/^\d{4,}$/.test(digits)){
    if (D[digits] || (g('LINES_BY_SO') || {})[digits]) return { so:digits };
    if (PL[digits]) return { po:digits };
    Object.keys(D).forEach(function(so){ if (so.slice(-digits.length) === digits) hits.push({ so:so, label:'SO ' + so, sub:D[so].customer || '' }); });
    Object.keys(PL).forEach(function(po){ if (po.slice(-digits.length) === digits) hits.push({ po:po, label:'PO ' + po, sub:(PL[po][0] || {}).supplier || '' }); });
  }
  if (can('jobcards')) (g('JOB_CARDS') || []).forEach(function(j){ if (j.linkedPo && String(j.jobCardNumber || '').toLowerCase() === q.toLowerCase()) hits.push({ po:j.linkedPo, label:'PO ' + j.linkedPo, sub:'Job card ' + j.jobCardNumber }); });
  if (!hits.length && q.length >= 3){ var ql = q.toLowerCase();
    Object.keys(D).forEach(function(so){ var h = D[so]; if (!h.ic && String(h.customer || '').toLowerCase().indexOf(ql) >= 0) hits.push({ so:so, label:'SO ' + so, sub:(h.customer || '') + (h.date ? ' · ' + fmtD(h.date) : '') + (h.cancelled ? ' · cancelled' : ''), date:h.date || '' }); });
    hits.sort(function(a, b){ return (b.date || '').localeCompare(a.date || ''); });
  }
  if (hits.length === 1) return hits[0].so ? { so:hits[0].so } : { po:hits[0].po };
  return { hits:hits, q:q };
}

// ------------------------------------------------------------------ render
function pill(t, cls){ return '<span class="pill ' + (cls || '') + '">' + esc(t) + '</span>'; }
function linesTable(C){
  var see = C.see, L = C.lines || [];
  if (!L.length) return '<p class="note">No SKU lines yet.</p>';
  return L.map(function(l){
    var kv = [];
    if (C.kind === 'so') kv.push(['PO', l.po ? '<button class="link" type="button" data-po="' + esc(l.po) + '">' + esc(l.po) + '</button><div class="sub">' + esc(fmtD(l.poDate)) + (l.supplier ? ' · ' + esc(l.supplier) : '') + '</div>' : '<span class="sub">No PO yet</span>']);
    if (see.deadlines){
      kv.push(['Client date', l.clientDate ? esc(fmtD(l.clientDate)) : '<span class="sub">Not set</span>']);
      kv.push(['Factory date', (l.factoryDate ? esc(fmtD(l.factoryDate)) : '<span class="sub">' + (l.dateStatus === 'awaiting' ? 'Awaiting factory' : 'Not a factory line') + '</span>') + (l.negotiation ? '<div class="sub">' + esc(l.negotiation) + '</div>' : '')]);
    }
    if (see.jobcards && l.jobCard) kv.push(['Job card', esc(l.jobCard.stage) + (l.jobCard.card ? '<div class="sub">Card ' + esc(l.jobCard.card) + (l.jobCard.n > 1 ? ' · least advanced of ' + l.jobCard.n : '') + '</div>' : '')]);
    if (see.readiness && l.cat) kv.push(['Readiness', l.cat.packed ? pill('Packed', 'good') : pill(l.cat.c + ' · ' + l.cat.label, l.cat.sev) + '<div class="sub">' + esc(l.cat.reason) + '</div>' + (l.cat.next.length ? '<div class="sub">Next: ' + esc(l.cat.next.join(', ')) + '</div>' : '')]);
    if (l.spec && l.spec.fabrics.length) kv.push(['Fabric', esc(l.spec.fabrics.join('; '))]);
    if (l.spec && l.spec.finishes.length) kv.push(['Finish', esc(l.spec.finishes.join('; '))]);
    return '<div class="line"><div class="row"><div class="grow"><b>' + esc(l.article) + '</b> <span class="sub">' + esc(l.sku) + ' · ' + esc(num(l.qty)) + ' ' + esc(l.uom) + '</span></div>' + pill(l.stage, (STAGE[l.stageKey] || ['', ''])[1])
      + (see.confirmations ? '<button class="link" type="button" data-line="' + esc(l.id) + '">Open line</button>' : '') + '</div>'
      + '<div class="kv">' + kv.map(function(x){ return '<div><span>' + esc(x[0]) + '</span>' + x[1] + '</div>'; }).join('') + '</div>'
      + (l.risks || []).map(function(r){ return '<div class="sub ' + (r.sev === 'crit' ? 'err' : 'warnt') + '" style="margin-top:6px">Delay risk: ' + esc(r.text) + '</div>'; }).join('') + '</div>';
  }).join('');
}
function fabricTable(F){ return '<div class="scroll"><table><thead><tr><th>Tag</th><th>Fabric</th><th>Qty</th><th>For</th><th>Status</th></tr></thead><tbody>' + F.map(function(e){ return '<tr><td>' + esc(e.id) + '</td><td>' + esc(e.name) + '</td><td>' + esc(e.qty) + '</td><td>' + esc(e.product) + '<div class="sub">PO ' + esc(e.po) + '</div></td><td>' + pill(e.status, e.cls) + '</td></tr>'; }).join('') + '</tbody></table></div>'; }
function sec(title, body){ return '<section class="card"><h3>' + esc(title) + '</h3>' + body + '</section>'; }

function renderCard(C){
  var h = '';
  if (C.kind === 'so'){
    var H = C.head, kv = [['Customer', H.customer], ['Site', H.city], ['SO date', fmtD(H.date)], ['Sales rep', H.rep], ['Vertical', H.vertical]].filter(function(x){ return x[1]; });
    if (C.money) kv.push(['Order value (before GST)', inr(C.money.value)], ['Collected (before GST)', inr(C.money.collectedExTax)], ['Balance due (with GST)', inr(C.money.balance)]);
    h += '<section class="card"><div class="row"><div class="grow"><h2>SO ' + esc(C.so) + '</h2><div class="sub">' + esc(H.customer) + '</div></div>' + (H.cancelled ? pill('Cancelled', 'crit') : '') + (H.po ? pill(H.po.label, H.po.cls) : '') + '<button type="button" id="btnCopy">Copy as text</button></div>'
      + (H.po && H.po.reason ? '<div class="sub" style="margin-top:4px">' + esc(H.po.reason) + '</div>' : '') + '<div class="kv">' + kv.map(function(x){ return '<div><span>' + esc(x[0]) + '</span>' + esc(x[1]) + '</div>'; }).join('') + '</div></section>';
    if (C.lines) h += sec('SKU lines and POs', linesTable(C));
    if (C.toRaise && C.toRaise.length) h += sec('Still to raise a PO', '<table><thead><tr><th>Article</th><th class="num">SO qty</th><th class="num">Open qty</th></tr></thead><tbody>' + C.toRaise.map(function(l){ return '<tr><td><b>' + esc(l.name) + '</b><div class="sub">' + esc(l.code) + '</div></td><td class="num">' + esc(num(l.qty)) + ' ' + esc(l.uom) + '</td><td class="num">' + esc(num(l.open)) + '</td></tr>'; }).join('') + '</tbody></table>');
    if (C.fabric && C.fabric.length) h += sec('Fabric tags', fabricTable(C.fabric));
    if (C.wh && C.wh.length) h += sec('Finished goods packages', '<table><thead><tr><th>Article</th><th class="num">Tagged</th><th class="num">Left factory</th><th class="num">At warehouse</th><th>Zone</th></tr></thead><tbody>' + C.wh.map(function(a){ return '<tr><td><b>' + esc(a.article) + '</b><div class="sub">' + esc(a.sku) + (a.po ? ' · PO ' + esc(a.po) : '') + '</div></td><td class="num">' + a.tagged + (a.of ? ' of ' + a.of : '') + '</td><td class="num">' + a.sent + '</td><td class="num">' + a.received + '</td><td>' + esc(a.zones.join(', ')) + '</td></tr>'; }).join('') + '</tbody></table>');
    if (C.blocks && C.blocks.length) h += sec('Stock blocks', '<ul class="plain">' + C.blocks.map(function(b){ return '<li>' + esc(b.qty) + ' ' + esc(b.article) + ' at ' + esc(b.wh) + ' ' + pill(b.status, b.status === 'approved' || /dispatched/.test(b.status) ? 'good' : b.status === 'rejected' ? 'crit' : 'warn') + (b.left > 0 ? ' <span class="sub">' + esc(num(b.left)) + ' still blocked</span>' : '') + '</li>'; }).join('') + '</ul>');
    if (C.see.slots) h += sec('Dispatch and installation', (C.bookings.length ? '<ul class="plain">' + C.bookings.map(function(b){ return '<li><b>' + esc(b.type) + '</b> on ' + esc(fmtD(b.date)) + (b.window ? ', ' + esc(b.window) : '') + ' ' + pill(b.status, /dispatched|delivered|completed|installed/.test(b.status) ? 'good' : /rejected|cancelled|declined/.test(b.status) ? 'crit' : 'warn') + (b.vendor ? ' <span class="sub">' + esc(b.vendor) + '</span>' : '')
      + (b.items.length ? '<div class="sub">' + esc(b.items.join(', ')) + '</div>' : '') + (b.dd ? '<div class="sub ' + (b.dd.ok ? '' : 'err') + '">' + esc(b.dd.text) + '</div>' : '') + '</li>'; }).join('') + '</ul>' : '<p class="note">Nothing booked yet.</p>')
      + '<p class="sub" style="margin:8px 0 0">Customer site details: ' + (C.site && C.site.submitted ? 'submitted ' + esc(fmtD(C.site.at)) : C.site ? 'started, not submitted' : 'not filled in') + '</p>');
    if (C.revisions && C.revisions.length) h += sec('SO revisions', '<ul class="plain">' + C.revisions.map(function(r){ return '<li><b>' + esc(r.id) + '</b> ' + pill(r.status, /approved|completed/.test(r.status) ? 'good' : /rejected/.test(r.status) ? 'crit' : 'warn') + '<div class="sub">' + esc(r.role) + '</div></li>'; }).join('') + '</ul>');
    if (AI.ready && canEmail()) h += mailForm();
    if (C.tl.length) h += sec('History', '<table><tbody>' + C.tl.map(function(e){ return '<tr><td style="white-space:nowrap;width:1%">' + esc(fmtD(e.at)) + '</td><td>' + esc(e.text) + '</td></tr>'; }).join('') + '</tbody></table>');
  } else {
    h += '<section class="card"><div class="row"><div class="grow"><h2>PO ' + esc(C.po) + '</h2><div class="sub">' + esc(C.head.supplier) + '</div></div><button type="button" id="btnCopy">Copy as text</button></div><div class="kv">'
      + [['PO date', fmtD(C.head.date)], ['Customer', C.head.customer]].filter(function(x){ return x[1]; }).map(function(x){ return '<div><span>' + esc(x[0]) + '</span>' + esc(x[1]) + '</div>'; }).join('')
      + '<div><span>Sales order</span>' + (C.sos.length ? C.sos.map(function(s){ return '<button class="link" type="button" data-so="' + esc(s) + '">' + esc(s) + '</button>'; }).join(', ') : 'Not tied to a sales order') + '</div></div></section>';
    if (C.lines) h += sec('Lines on this PO', linesTable(C) + (C.other.length ? '<p class="sub" style="margin:8px 0 0">Also on this PO: ' + esc(C.other.map(function(l){ return l.qty + ' ' + l.name; }).join('; ')) + '</p>' : ''));
    if (C.fabric && C.fabric.length) h += sec('Fabric tags', fabricTable(C.fabric));
  }
  var hid = hiddenNote(C); if (hid) h += '<p class="note">' + esc(hid) + '</p>';
  return h;
}
function hiddenNote(C){
  var names = { confirmations:'PO Progress Tracker', deadlines:'Order Deadlines', jobcards:'Job Card Station', fabric:'Furnishings Tag Station', warehousetag:'Warehouse Tag Station', stockblock:'Stock Block Station', slots:'Last Mile Ops', sorevision:'SO Revision Request', flushout:'Flush Out Tracker' };
  var off = Object.keys(names).filter(function(k){ return k in C.see && !C.see[k]; }).map(function(k){ return names[k]; });
  return off.length ? 'Not shown, because your team does not have these sections: ' + off.join(', ') + '.' : '';
}

// ------------------------------------------------------------------ plain text (Copy as text)
function textOf(C){
  var T = [];
  function lineTxt(l){ var s = '- ' + num(l.qty) + ' ' + l.uom + ' ' + l.article + ' (' + l.sku + ')' + (C.kind === 'so' ? (l.po ? ', PO ' + l.po + (l.poDate ? ' of ' + fmtD(l.poDate) : '') : ', no PO yet') : '') + ': ' + l.stage;
    if (C.see.deadlines) s += (l.clientDate ? '; client date ' + fmtD(l.clientDate) : '') + (l.factoryDate ? '; factory date ' + fmtD(l.factoryDate) : '') + (l.negotiation ? '; ' + l.negotiation.toLowerCase() : '');
    if (l.jobCard) s += '; job card: ' + l.jobCard.stage; if (l.cat) s += '; readiness: ' + (l.cat.packed ? 'packed' : l.cat.c + ' (' + l.cat.label + ')'); return s; }
  if (C.kind === 'so'){
    T.push('SO ' + C.so + ' - ' + C.head.customer + (C.head.cancelled ? ' (CANCELLED)' : ''));
    T.push([C.head.city && 'Site: ' + C.head.city, C.head.date && 'SO date: ' + fmtD(C.head.date), C.head.rep && 'Sales rep: ' + C.head.rep].filter(Boolean).join(' | '));
    if (C.head.po) T.push('PO status: ' + C.head.po.label + (C.head.po.reason ? ' (' + C.head.po.reason + ')' : ''));
    if (C.money) T.push('Order value (before GST): ' + inr(C.money.value) + ' | Collected (before GST): ' + inr(C.money.collectedExTax) + ' | Balance due (with GST): ' + inr(C.money.balance));
    if (C.lines && C.lines.length){ T.push('', 'SKU lines:'); C.lines.forEach(function(l){ T.push(lineTxt(l)); }); }
    if (C.toRaise && C.toRaise.length){ T.push('', 'Still to raise a PO:'); C.toRaise.forEach(function(l){ T.push('- ' + num(l.open) + ' of ' + num(l.qty) + ' ' + l.name + ' (' + l.code + ')'); }); }
    if (C.fabric && C.fabric.length){ T.push('', 'Fabric:'); C.fabric.forEach(function(e){ T.push('- ' + e.name + ', ' + e.qty + ', for ' + e.product + ': ' + e.status); }); }
    if (C.wh && C.wh.length){ T.push('', 'Finished goods packages:'); C.wh.forEach(function(a){ T.push('- ' + a.article + ': ' + a.tagged + (a.of ? ' of ' + a.of : '') + ' tagged, ' + a.sent + ' left the factory, ' + a.received + ' at the warehouse'); }); }
    if (C.blocks && C.blocks.length){ T.push('', 'Stock blocks:'); C.blocks.forEach(function(b){ T.push('- ' + b.qty + ' ' + b.article + ' at ' + b.wh + ': ' + b.status); }); }
    if (C.bookings && C.bookings.length){ T.push('', 'Dispatch and installation:'); C.bookings.forEach(function(b){ T.push('- ' + b.type + ' on ' + fmtD(b.date) + (b.window ? ', ' + b.window : '') + ': ' + b.status + (b.dd ? ' (' + b.dd.text + ')' : '')); }); }
    if (C.revisions && C.revisions.length){ T.push('', 'SO revisions:'); C.revisions.forEach(function(r){ T.push('- ' + r.id + ': ' + r.status + '. ' + r.role); }); }
    if (C.tl.length){ T.push('', 'History:'); C.tl.forEach(function(e){ T.push('- ' + fmtD(e.at) + ': ' + e.text); }); }
  } else {
    T.push('PO ' + C.po + ' - ' + C.head.supplier); T.push([C.head.date && 'PO date: ' + fmtD(C.head.date), C.head.customer && 'Customer: ' + C.head.customer, C.sos.length && 'SO: ' + C.sos.join(', ')].filter(Boolean).join(' | '));
    if (C.lines && C.lines.length){ T.push('', 'Lines:'); C.lines.forEach(function(l){ T.push(lineTxt(l)); }); }
    if (C.fabric && C.fabric.length){ T.push('', 'Fabric:'); C.fabric.forEach(function(e){ T.push('- ' + e.name + ', ' + e.qty + ': ' + e.status); }); }
  }
  return T.join('\n');
}

// ------------------------------------------------------------------ reports (phase 2, 13 Nov 2026)
// Each report is worked out here from the lists and rules Order Bridge already holds. Nothing is estimated.
var CORD = ['C1', 'C2', 'C4', 'C3', 'C0'];   // weekly plan order inside a week (JK, 11 Nov)
function addD(d, n){ return call('addD', d, n) || ''; }
function today(){ return call('todayStr') || new Date().toISOString().slice(0, 10); }
function monday(d){ var x = new Date(d + 'T00:00:00Z'); return addD(d, -((x.getUTCDay() + 6) % 7)); }
function heads(){ var D = g('DPI_BY_SO') || {}; return Object.keys(D).map(function(k){ return D[k]; }).filter(function(h){ return !h.cancelled && !h.ic; }); }
function headOf(so){ return (g('DPI_BY_SO') || {})[so] || {}; }
function openRows(){ var idx = call('xCatIndex'), out = []; if (idx && idx.byLine) idx.byLine.forEach(function(r){ if (!r.packed) out.push(r); }); return out; }
function catLabel(c){ return c + ' · ' + (((g('XCAT_INFO') || {})[c] || {}).label || ''); }
function catCls(c){ var s = ((g('XCAT_INFO') || {})[c] || {}).sev; return s === 'good' ? 'good' : s === 'warn' ? 'warn' : 'crit'; }
function lineBase(r){ var o = r.o; return { so:o.so, customer:headOf(o.so).customer || o.customer || '', article:o.article || '', sku:o.sku || '', qty:+(o.poQty || o.qty) || 0, po:o.po, poDate:call('poDateOf', o) || '' }; }
function dispatchedSos(){ var m = {}; ((g('X') || {}).dispatches || []).forEach(function(d){ if (!/cancel|reject/i.test(d.status || '')) m[d.so] = (m[d.so] || 0) + (+d.grossPreGst || 0); }); return m; }
function soStage(h, ctx){
  var bs = ctx.book[h.so] || [];
  if (bs.some(function(b){ return /delivered|completed/.test(b.status); })) return 'Delivered';
  if (ctx.disp[h.so] || bs.some(function(b){ return b.status === 'dispatched'; })) return 'Dispatched';
  var ps = call('poStatusOf', h) || {};
  if (ps.key === 'nopo') return 'No PO yet';
  if (ps.key === 'part') return 'Part of the POs raised';
  if (ctx.cat){ var c = ctx.cat.soCat[h.so]; if (c) return 'In production · ' + catLabel(c); if (ctx.packed[h.so]) return 'Packed, not dispatched'; return 'POs raised · no open factory line'; }
  return 'POs raised';
}
var STAGE_SORT = ['No PO yet', 'Part of the POs raised', 'In production · C0', 'In production · C3', 'In production · C4', 'In production · C2', 'In production · C1', 'POs raised', 'Packed, not dispatched', 'Dispatched', 'Delivered'];
function stageRank(s){ for (var i = 0; i < STAGE_SORT.length; i++) if (s.indexOf(STAGE_SORT[i]) === 0) return i; return 50; }

function openFactory(){ return lineRows().filter(function(r){ return r.madeBy === 'MFPL factory' && r.readiness && r.readiness !== 'packed'; }); }
var REPORTS = [
  { id:'orders', team:'MIS', title:'Orders and values', sub:'Open sales orders by stage, vertical, site or sales rep, with value and collections before GST.',
    can:function(){ return can('flushout') && can('confirmations'); },
    controls:[{ id:'by', label:'Group by', options:[['stage', 'Stage'], ['vertical', 'Vertical'], ['city', 'Site'], ['rep', 'Sales rep']] }],
    build:function(o){
      var by = o.by || 'stage', idx = call('xCatOn') ? call('xCatIndex') : null, ctx = { cat:idx, disp:dispatchedSos(), book:{}, packed:{} };
      (g('SLOT_BOOKINGS') || []).forEach(function(b){ if (b.type === 'dispatch') (ctx.book[b.so] = ctx.book[b.so] || []).push(b); });
      if (idx) idx.byLine.forEach(function(r){ if (r.packed) ctx.packed[r.o.so] = 1; });
      var keyOf = function(h){ return by === 'stage' ? soStage(h, ctx) : (h[by] || '(blank)'); };
      var H = heads();
      if (o.drill != null){
        var rows = H.filter(function(h){ return keyOf(h) === o.drill; }).sort(function(a, b){ return (b.value || 0) - (a.value || 0); }).map(function(h){ return { so:h.so, customer:h.customer, date:h.date, city:h.city, rep:h.rep, value:+h.value || 0, coll:+h.collectedExTax || 0, bal:Math.max(0, (+h.value || 0) - (+h.collectedExTax || 0)) }; });
        return { crumb:o.drill, cols:[{ k:'so', label:'SO', kind:'so' }, { k:'customer', label:'Customer' }, { k:'date', label:'SO date', kind:'date' }, { k:'city', label:'Site' }, { k:'rep', label:'Sales rep' }, { k:'value', label:'Order value (before GST)', kind:'money' }, { k:'coll', label:'Collected (before GST)', kind:'money' }, { k:'bal', label:'Not yet collected', kind:'money' }], rows:rows, total:['value', 'coll', 'bal'] };
      }
      var G = {}; H.forEach(function(h){ var k = keyOf(h), a = G[k] = G[k] || { group:k, n:0, value:0, coll:0, bal:0, _drill:k }; a.n++; a.value += +h.value || 0; a.coll += +h.collectedExTax || 0; a.bal += Math.max(0, (+h.value || 0) - (+h.collectedExTax || 0)); });
      var rows2 = Object.keys(G).map(function(k){ return G[k]; }).sort(by === 'stage' ? function(a, b){ return stageRank(a.group) - stageRank(b.group) || a.group.localeCompare(b.group); } : function(a, b){ return b.value - a.value; });
      return { cols:[{ k:'group', label:(this.controls[0].options.filter(function(x){ return x[0] === by; })[0] || [])[1], kind:'drill' }, { k:'n', label:'Sales orders', kind:'num' }, { k:'value', label:'Order value (before GST)', kind:'money' }, { k:'coll', label:'Collected (before GST)', kind:'money' }, { k:'bal', label:'Not yet collected', kind:'money' }], rows:rows2, total:['n', 'value', 'coll', 'bal'],
        note:'Open sales orders only (cancelled and inter-company left out). Click a row for its sales orders.' + (by === 'stage' && !idx ? ' Production readiness is not shown to your team, so orders in production appear as "POs raised".' : '') };
    } },
  { id:'collections', team:'MIS', title:'Collected on SOs dated in a period', sub:'Collected so far, before GST, on sales orders dated in a period (not when the money came in).',
    can:function(){ return can('flushout'); },
    controls:[{ id:'range', label:'SO dated', options:[['week', 'This week'], ['month', 'This month'], ['lastmonth', 'Last month'], ['custom', 'Between two dates']] }, { id:'from', label:'From', type:'date', when:'custom' }, { id:'to', label:'To', type:'date', when:'custom' }],
    build:function(o){
      var t = today(), r = o.range || 'month', from, to = t;
      if (r === 'week') from = monday(t); else if (r === 'month') from = t.slice(0, 8) + '01';
      else if (r === 'lastmonth'){ var d = new Date(t.slice(0, 8) + '01T00:00:00Z'); d.setUTCMonth(d.getUTCMonth() - 1); from = d.toISOString().slice(0, 10); to = addD(t.slice(0, 8) + '01', -1); }
      else { from = o.from || t.slice(0, 8) + '01'; to = o.to || t; }
      var rows = heads().filter(function(h){ return h.date && h.date >= from && h.date <= to; }).sort(function(a, b){ return (b.collectedExTax || 0) - (a.collectedExTax || 0); }).map(function(h){ return { so:h.so, customer:h.customer, date:h.date, city:h.city, value:+h.value || 0, coll:+h.collectedExTax || 0, bal:Math.max(0, (+h.value || 0) - (+h.collectedExTax || 0)) }; });
      return { cols:[{ k:'so', label:'SO', kind:'so' }, { k:'customer', label:'Customer' }, { k:'date', label:'SO date', kind:'date' }, { k:'city', label:'Site' }, { k:'value', label:'Order value (before GST)', kind:'money' }, { k:'coll', label:'Collected (before GST)', kind:'money' }, { k:'bal', label:'Not yet collected', kind:'money' }], rows:rows, total:['value', 'coll', 'bal'],
        summary:'Sales orders dated ' + fmtD(from) + ' to ' + fmtD(to), note:'This is money collected so far on sales orders dated in the period. For money received in a period, use Collections received.' };
    } },
  { id:'received', team:'MIS', async:true, colsHint:'so (SO), customer (Customer), date (SO date), city (Site), recv (Received in the period before GST), recvGst (Received with GST)', title:'Collections received', sub:'Money received in a period, from the daily record of each sales order\'s collected total.',
    can:function(){ return can('flushout'); },
    controls:[{ id:'range', label:'Period', options:[['week', 'This week'], ['month', 'This month'], ['lastmonth', 'Last month'], ['custom', 'Between two dates']] }, { id:'from', label:'From', type:'date', when:'custom' }, { id:'to', label:'To', type:'date', when:'custom' }],
    build:function(o){
      var t = today(), r = o.range || 'week', from, to = t;
      if (r === 'week') from = monday(t); else if (r === 'month') from = t.slice(0, 8) + '01';
      else if (r === 'lastmonth'){ var d0 = new Date(t.slice(0, 8) + '01T00:00:00Z'); d0.setUTCMonth(d0.getUTCMonth() - 1); from = d0.toISOString().slice(0, 10); to = addD(t.slice(0, 8) + '01', -1); }
      else { from = o.from || monday(t); to = o.to || t; }
      var cols = [{ k:'so', label:'SO', kind:'so' }, { k:'customer', label:'Customer' }, { k:'date', label:'SO date', kind:'date' }, { k:'city', label:'Site' }, { k:'was', label:'Collected at the start (before GST)', kind:'money' }, { k:'now', label:'Collected at the end (before GST)', kind:'money' }, { k:'recv', label:'Received in the period (before GST)', kind:'money' }, { k:'recvGst', label:'Received (with GST)', kind:'money' }];
      var iso = function(d){ return d.slice(0, 4) + '-' + d.slice(4, 6) + '-' + d.slice(6, 8); }, key = function(d){ return d.replace(/-/g, ''); };
      return api('/api/assistant/coll').then(function(ix){
        var days = ((ix && ix.days) || []).map(function(x){ return x.day; }).sort();
        var b = days.filter(function(d){ return d <= key(to); }).pop(), a = days.filter(function(d){ return d < key(from); }).pop(), partial = false;
        if (!b) return { cols:cols, rows:[], summary:fmtD(from) + ' to ' + fmtD(to), note:'There is no daily record for this period. Recording started ' + (days.length ? 'on ' + fmtD(iso(days[0])) : 'today, with the next ERP data upload') + '; periods before that cannot be worked out.' };
        if (!a){ a = days[0]; partial = true; }
        if (a === b) return { cols:cols, rows:[], summary:fmtD(from) + ' to ' + fmtD(to), note:'Only one day is on record so far (' + fmtD(iso(b)) + '), so there is nothing to compare it with yet. The figure appears after the next ERP data upload on a later day.' };
        return api('/api/assistant/coll?a=' + a + '&b=' + b).then(function(sn){
          var A = (sn.a || {}).m || {}, B = (sn.b || {}).m || {}, rows = [], gone = 0, late = 0, D = g('DPI_BY_SO') || {};
          Object.keys(A).forEach(function(so){ if (!(so in B)) gone++; });
          Object.keys(B).forEach(function(so){ var h = D[so] || {}, x = A[so];
            if (!x && !(h.date && h.date > iso(a))){ late++; return; }
            x = x || [0, 0]; var dx = B[so][0] - x[0], dg = B[so][1] - x[1]; if (Math.abs(dx) < 0.5 && Math.abs(dg) < 0.5) return;
            rows.push({ so:so, customer:h.customer || '', date:h.date || '', city:h.city || '', was:x[0], now:B[so][0], recv:dx, recvGst:dg }); });
          rows.sort(function(p, q){ return q.recv - p.recv; });
          return { cols:cols, rows:rows, total:['recv', 'recvGst'], summary:'Received between the data of ' + fmtD(iso(a)) + ' and ' + fmtD(iso(b)),
            note:(partial ? 'Recording started on ' + fmtD(iso(a)) + ', so this covers only part of the period you chose. ' : '') + 'Worked out as each sales order\'s collected total at the end less its total at the start. A minus figure is a reversal or correction in the ERP.'
              + (gone ? ' ' + gone + ' sales orders left the data in between and are not counted.' : '') + (late ? ' ' + late + ' older sales orders first appeared in between and are not counted, because their earlier total is unknown.' : '') };
        });
      });
    } },
  { id:'plan', team:'Factory', title:'Weekly plan', sub:'Open factory lines by week, then by readiness C1, C2, C4, C3, C0.',
    can:function(){ return !!call('xCatOn') && can('deadlines'); },
    build:function(){
      var t = today(), w0 = monday(t), buf = +g('DL_BUF') || 5;
      var rows = openRows().map(function(r){ var o = r.o, b = lineBase(r), f = call('effF', o), d, basis;
        if (f){ d = f; basis = 'Factory date'; } else if (o.committedDeadline){ d = addD(o.committedDeadline, -buf); basis = 'Client date − ' + buf + ' days'; } else { d = b.poDate || ''; basis = b.poDate ? 'PO date' : 'No date'; }
        var wk = d ? monday(d) : '', agreed = basis !== 'PO date' && !!d; b.wk = !d ? 'No date' : !agreed ? 'No date agreed yet' : wk < w0 ? 'Before this week' : 'Week of ' + fmtD(wk); b._wk = !d ? '9999' : !agreed ? '9998' : wk < w0 ? '0000' : wk; b.d = d; b.basis = basis; b.c = r.c; b.cat = { t:r.c, cls:catCls(r.c) }; b.jc = (call('xJcInfo', o) || {}).lab || 'No job card'; b.why = call('xCatReason', r) || ''; return b; });
      rows.sort(function(a, b){ return a._wk.localeCompare(b._wk) || CORD.indexOf(a.c) - CORD.indexOf(b.c) || String(a.d).localeCompare(String(b.d)) || a.so.localeCompare(b.so); });
      var n = { f:0, c:0, p:0 }; rows.forEach(function(x){ if (x.basis === 'Factory date') n.f++; else if (/^Client/.test(x.basis)) n.c++; else n.p++; });
      return { cols:[{ k:'wk', label:'Week' }, { k:'d', label:'Date', kind:'date' }, { k:'basis', label:'Sorted by' }, { k:'cat', label:'Readiness', kind:'pill' }, { k:'so', label:'SO', kind:'so' }, { k:'customer', label:'Customer' }, { k:'article', label:'Article' }, { k:'qty', label:'Qty', kind:'num' }, { k:'po', label:'PO', kind:'po' }, { k:'jc', label:'Job card' }, { k:'why', label:'Why' }], rows:rows,
        summary:rows.length + ' open factory lines: ' + n.f + ' sorted by factory date, ' + n.c + ' by client date − ' + buf + ' days, ' + n.p + ' by PO date',
        note:'A line is placed in the week of its agreed factory date. Where there is none yet, the client date less ' + buf + ' days is used. Lines with neither are listed last under "No date agreed yet", by readiness and then oldest PO first. Packed lines are left out.' };
    } },
  { id:'rm', team:'Factory', title:'Raw material pending', sub:'Open factory lines whose job card does not confirm raw material (C3, C4).',
    can:function(){ return !!call('xCatOn') && can('jobcards'); },
    build:function(){
      var rows = openRows().filter(function(r){ return r.c === 'C3' || r.c === 'C4'; }).map(function(r){ var b = lineBase(r); b.cat = { t:r.c, cls:catCls(r.c) }; b.card = r.jc ? r.jc.jobCardNumber : ''; b.jc = (call('xJcInfo', r.o) || {}).lab || ''; b.fab = r.fab.ok ? 'Fabric in' : 'Fabric pending'; return b; })
        .sort(function(a, b){ return String(a.poDate).localeCompare(String(b.poDate)) || a.so.localeCompare(b.so); });
      return { cols:[{ k:'cat', label:'Readiness', kind:'pill' }, { k:'so', label:'SO', kind:'so' }, { k:'customer', label:'Customer' }, { k:'article', label:'Article' }, { k:'qty', label:'Qty', kind:'num' }, { k:'po', label:'PO', kind:'po' }, { k:'poDate', label:'PO date', kind:'date' }, { k:'card', label:'Job card' }, { k:'jc', label:'Stage' }, { k:'fab', label:'Fabric' }], rows:rows,
        note:'Oldest PO first. Lines with no job card at all (C0) are not listed here; see the weekly plan.' };
    } },
  { id:'fabric', team:'Factory and Supply', title:'Fabric pending', sub:'Fabric not yet received at the factory, and who has to act (C2, C3).',
    can:function(){ return !!call('xCatOn') && can('fabric'); },
    build:function(){
      var ST = { in_transit:['In transit', 'Factory to confirm receipt'], awaiting_dispatch:['Tagged, not sent', 'Supply to send'], no_tag:['No tag yet', 'Supply to log'] }, rows = [];
      openRows().filter(function(r){ return r.c === 'C2' || r.c === 'C3'; }).forEach(function(r){ var b = lineBase(r);
        if (r.fab.note) rows.push(Object.assign({}, b, { cat:{ t:r.c, cls:catCls(r.c) }, fabric:'(fabric details missing)', status:r.fab.note, next:'Sales to fill in the fabric', tag:'' }));
        (r.fab.items || []).forEach(function(i){ if (i.status === 'received') return; var s = ST[i.status] || [i.status, '']; rows.push(Object.assign({}, b, { cat:{ t:r.c, cls:catCls(r.c) }, fabric:i.name || i.sku, status:s[0], next:s[1], tag:i.tag || '' })); }); });
      rows.sort(function(a, b){ return a.next.localeCompare(b.next) || String(a.poDate).localeCompare(String(b.poDate)) || a.so.localeCompare(b.so); });
      var n = {}; rows.forEach(function(x){ var k = x.next.split(' ')[0]; n[k] = (n[k] || 0) + 1; });
      return { cols:[{ k:'next', label:'Next step' }, { k:'fabric', label:'Fabric' }, { k:'status', label:'Status' }, { k:'tag', label:'Tag' }, { k:'cat', label:'Readiness', kind:'pill' }, { k:'so', label:'SO', kind:'so' }, { k:'customer', label:'Customer' }, { k:'article', label:'For article' }, { k:'po', label:'PO', kind:'po' }, { k:'poDate', label:'PO date', kind:'date' }], rows:rows,
        summary:rows.length + ' fabric items pending' + (rows.length ? ': ' + Object.keys(n).map(function(k){ return n[k] + ' with ' + k; }).join(', ') : '') };
    } },
  { id:'flush', team:'Supply', title:'Easiest orders to flush out', sub:'Fully raised sales orders, fewest factory lines not ready first.',
    can:function(){ return !!call('xCatOn') && can('flushout'); },
    build:function(){
      var idx = call('xCatIndex'), disp = dispatchedSos(), per = {};
      idx.byLine.forEach(function(r){ var a = per[r.o.so] = per[r.o.so] || { lines:0, notReady:0, worst:'' }; a.lines++; if (!r.packed && r.c !== 'C1'){ a.notReady++; if (!a.worst || CORD.indexOf(r.c) > CORD.indexOf(a.worst)) a.worst = r.c; } });
      var rows = heads().filter(function(h){ return (call('poStatusOf', h) || {}).key === 'full' && (+h.value || 0) - (disp[h.so] || 0) > 0.5; }).map(function(h){ var a = per[h.so] || { lines:0, notReady:0, worst:'' };
        return { so:h.so, customer:h.customer, city:h.city, lines:a.lines, notReady:a.notReady, cat:a.lines ? (a.notReady ? { t:idx.soCat[h.so] || a.worst, cls:catCls(idx.soCat[h.so] || a.worst) } : { t:'Ready', cls:'good' }) : { t:'No factory line', cls:'' }, bal:Math.max(0, (+h.total || 0) - (+h.collected || 0)), val:+h.value || 0 }; })
        .sort(function(a, b){ return a.notReady - b.notReady || b.bal - a.bal || a.so.localeCompare(b.so); });
      rows.forEach(function(x, i){ x.rank = i + 1; });
      return { cols:[{ k:'rank', label:'#', kind:'num' }, { k:'so', label:'SO', kind:'so' }, { k:'customer', label:'Customer' }, { k:'city', label:'Site' }, { k:'lines', label:'Factory lines', kind:'num' }, { k:'notReady', label:'Not ready', kind:'num' }, { k:'cat', label:'Worst line', kind:'pill' }, { k:'bal', label:'Flush out amount (with GST)', kind:'money' }, { k:'val', label:'Order value (before GST)', kind:'money' }], rows:rows, total:['bal', 'val'],
        summary:rows.length + ' fully raised sales orders with something still to dispatch; ' + rows.filter(function(x){ return !x.notReady; }).length + ' have no factory line waiting',
        note:'Ready means the line is C1 or packed. Ties go to the larger flush out amount, which is what the client still has to pay. Sales orders with no factory line (bought-in items) count as nothing waiting; check their stock before promising a date.' };
    } },
  { id:'flushweek', team:'Supply', title:'Flush out amount by week', sub:'What clients still have to pay, by the week it should come in, from dispatch bookings and factory dates.',
    can:function(){ return (g('state') || {}).role === 'admin' && can('flushout'); },
    build:function(o){
      var pr = call('xProjCompute') || { items:[], today:today() }, w0 = monday(pr.today), it = pr.items.filter(function(i){ return i.kind === 'flush'; });
      var keyOf = function(i){ return !i.date ? 'No date yet' : i.overdue ? 'Overdue (due now)' : 'Week of ' + fmtD(monday(i.date)); }, ord = function(i){ return !i.date ? '9999' : i.overdue ? '0000' : monday(i.date); };
      if (o.drill != null){ var rs = it.filter(function(i){ return keyOf(i) === o.drill; }).sort(function(a, b){ return b.amount - a.amount; }).map(function(i){ return { so:i.so, customer:headOf(i.so).customer || '', po:i.po, date:i.date || '', amount:i.amount, basis:i.basis }; });
        return { crumb:o.drill, cols:[{ k:'so', label:'SO', kind:'so' }, { k:'customer', label:'Customer' }, { k:'po', label:'PO(s)' }, { k:'date', label:'Expected', kind:'date' }, { k:'amount', label:'Flush out amount (with GST)', kind:'money' }, { k:'basis', label:'Based on' }], rows:rs, total:['amount'] }; }
      var G = {}; it.forEach(function(i){ var k = keyOf(i), a = G[k] = G[k] || { group:k, _o:ord(i), _drill:k, sos:{}, amount:0 }; a.sos[i.so] = 1; a.amount += i.amount; });
      var rows = Object.keys(G).map(function(k){ G[k].n = Object.keys(G[k].sos).length; return G[k]; }).sort(function(a, b){ return a._o.localeCompare(b._o); });
      return { cols:[{ k:'group', label:'Week', kind:'drill' }, { k:'n', label:'Sales orders', kind:'num' }, { k:'amount', label:'Flush out amount (with GST)', kind:'money' }], rows:rows, total:['amount'],
        note:'Same figures as Flush Out Tracker › Projection Analysis: what clients still have to pay, as one amount per order: at its first dispatch booking, or its last factory date plus 5 working days once every item is on a PO and dated. Until then the whole order falls under "No date yet", as do orders with only part of the goods booked or with a date the 20-day rule set and the factory has not confirmed. One whose first dispatch has already left is overdue. Click a row for its sales orders.' };
    } },
  { id:'nodate', team:'Factory and Supply', title:'Waiting for a factory date', sub:'Open factory lines where no factory date has been agreed, oldest PO first.',
    colsHint:'po (PO), poDate (PO date), waiting (Days since the PO), so (SO), customer (Customer), article (Article), qty (Qty), site (Site), clientDate (Client date), readiness (Readiness)',
    can:function(){ return !!call('xCatOn') && can('deadlines'); },
    build:function(){
      var t = today(), rows = openFactory().filter(function(r){ return r.dateStatus === 'awaiting factory'; }).map(function(r){
        return { po:r.po, poDate:r.poDate, waiting:r.poDate ? Math.round((Date.parse(t) - Date.parse(r.poDate)) / 864e5) : 0, so:r.so, customer:r.customer, article:r.article, qty:r.qty, site:r.site,
          clientDate:r.clientDate, readiness:r.readiness ? { t:r.readiness, cls:catCls(r.readiness) } : null }; })
        .sort(function(a, b){ return String(a.poDate || '9').localeCompare(String(b.poDate || '9')) || a.so.localeCompare(b.so); });
      var po = {}; rows.forEach(function(r){ po[r.po] = 1; });
      return { cols:[{ k:'waiting', label:'Days since the PO', kind:'num' }, { k:'poDate', label:'PO date', kind:'date' }, { k:'po', label:'PO', kind:'po' }, { k:'so', label:'SO', kind:'so' }, { k:'customer', label:'Customer' }, { k:'article', label:'Article' }, { k:'qty', label:'Qty', kind:'num' }, { k:'site', label:'Site' }, { k:'clientDate', label:'Client date', kind:'date' }, { k:'readiness', label:'Readiness', kind:'pill' }], rows:rows,
        summary:rows.length + ' lines on ' + Object.keys(po).length + ' POs are waiting for the factory to agree a date',
        note:'Until a date is agreed here, the weekly plan, the delay risk and the flushout forecast have nothing to work from. Packed lines are left out.' };
    } },
  { id:'nojc', team:'Factory', title:'No job card yet', sub:'Open factory lines with no job card at all (C0), oldest PO first.',
    colsHint:'po (PO), poDate (PO date), waiting (Days since the PO), so (SO), customer (Customer), article (Article), qty (Qty), site (Site)',
    can:function(){ return !!call('xCatOn') && can('jobcards'); },
    build:function(){
      var t = today(), rows = openFactory().filter(function(r){ return r.readiness === 'C0'; }).map(function(r){
        return { po:r.po, poDate:r.poDate, waiting:r.poDate ? Math.round((Date.parse(t) - Date.parse(r.poDate)) / 864e5) : 0, so:r.so, customer:r.customer, article:r.article, qty:r.qty, site:r.site, vendor:r.vendor }; })
        .sort(function(a, b){ return String(a.poDate || '9').localeCompare(String(b.poDate || '9')); });
      var recent = rows.filter(function(r){ return r.waiting <= 90; }).length;
      return { cols:[{ k:'waiting', label:'Days since the PO', kind:'num' }, { k:'poDate', label:'PO date', kind:'date' }, { k:'po', label:'PO', kind:'po' }, { k:'so', label:'SO', kind:'so' }, { k:'customer', label:'Customer' }, { k:'article', label:'Article' }, { k:'qty', label:'Qty', kind:'num' }, { k:'site', label:'Site' }], rows:rows,
        summary:rows.length + ' lines have no job card; ' + recent + ' of them are on POs from the last 90 days',
        note:'A line with no job card cannot be planned or tracked on the floor. Older lines may be finished work that was never carded, so treat the top of this list as the real queue.' };
    } },
  { id:'jcstage', team:'Factory', title:'Job cards by stage', sub:'Where every job card sits, and how long it has been there.',
    colsHint:'stage (Stage reached), n (Cards), oldest (Oldest card), notLinked (Not tied to a PO line)',
    can:function(){ return can('jobcards'); },
    build:function(o){
      var ORD = ['Not started', 'Pre Frame done', 'Post Frame done', 'Fabrication - QC done', 'Polishing - QC done', 'Upholstery - QC done', 'Factory - QC done', 'Packing done'];
      var rank = function(s){ var i = ORD.indexOf(s); return i < 0 ? 50 : i; }, t = today();
      var all = cardRows().map(function(c){ return Object.assign({}, c, { age:c.cardDate ? Math.round((Date.parse(t) - Date.parse(c.cardDate)) / 864e5) : 0, quiet:c.lastScan ? Math.round((Date.parse(t) - Date.parse(c.lastScan)) / 864e5) : 0 }); });
      if (o.drill != null){
        var rows2 = all.filter(function(c){ return c.stage === o.drill; }).sort(function(a, b){ return b.age - a.age; });
        return { crumb:o.drill, cols:[{ k:'cardNo', label:'Job card' }, { k:'age', label:'Days since the card date', kind:'num' }, { k:'quiet', label:'Days since the last photo', kind:'num' }, { k:'po', label:'PO', kind:'po' }, { k:'so', label:'SO', kind:'so' }, { k:'customer', label:'Customer', mask:'C' }, { k:'article', label:'Article' }, { k:'qty', label:'Qty', kind:'num' }, { k:'linked', label:'Tied to a PO line' }], rows:rows2 };
      }
      var G = {}; all.forEach(function(c){ var a = G[c.stage] = G[c.stage] || { stage:c.stage, _drill:c.stage, n:0, notLinked:0, oldest:'', quiet:0 };
        a.n++; if (c.linked === 'no') a.notLinked++; if (!a.oldest || (c.cardDate && c.cardDate < a.oldest)) a.oldest = c.cardDate; a.quiet = Math.max(a.quiet, c.quiet); });
      var rows = Object.keys(G).map(function(k){ return G[k]; }).sort(function(a, b){ return rank(a.stage) - rank(b.stage); });
      var un = all.filter(function(c){ return c.linked === 'no'; }).length;
      return { cols:[{ k:'stage', label:'Stage reached', kind:'drill' }, { k:'n', label:'Cards', kind:'num' }, { k:'notLinked', label:'Not tied to a PO line', kind:'num' }, { k:'oldest', label:'Oldest card', kind:'date' }, { k:'quiet', label:'Longest since a photo (days)', kind:'num' }], rows:rows, total:['n', 'notLinked'],
        summary:all.length + ' job cards; ' + un + ' are not tied to any PO line, so they count for nothing in readiness',
        note:'The stage is the last one with an end date or a supervisor signature on the card. Click a stage for its cards, oldest first.' };
    } },
  { id:'backlog', team:'Supply', title:'Open factory backlog by vendor', sub:'How old the open factory work is, by vendor.',
    colsHint:'vendor (Vendor), n (Open lines), qty (Qty), oldest (Oldest PO), d90 (0-90 days), d180 (91-180 days), older (Over 180 days)',
    can:function(){ return !!call('xCatOn') && can('confirmations'); },
    build:function(o){
      var t = today(), rows = openFactory().map(function(r){ return Object.assign({}, r, { age:r.poDate ? Math.round((Date.parse(t) - Date.parse(r.poDate)) / 864e5) : 0 }); });
      if (o.drill != null){
        var rs = rows.filter(function(r){ return (r.vendor || '(none)') === o.drill; }).sort(function(a, b){ return b.age - a.age; });
        return { crumb:o.drill, cols:[{ k:'age', label:'Days since the PO', kind:'num' }, { k:'poDate', label:'PO date', kind:'date' }, { k:'po', label:'PO', kind:'po' }, { k:'so', label:'SO', kind:'so' }, { k:'customer', label:'Customer' }, { k:'article', label:'Article' }, { k:'qty', label:'Qty', kind:'num' }, { k:'readiness', label:'Readiness' }], rows:rs.map(function(r){ return Object.assign({}, r, { readiness:r.readiness }); }) };
      }
      var G = {}; rows.forEach(function(r){ var k = r.vendor || '(none)', a = G[k] = G[k] || { vendor:k, _drill:k, n:0, qty:0, oldest:'', d90:0, d180:0, older:0 };
        a.n++; a.qty += r.qty; if (!a.oldest || (r.poDate && r.poDate < a.oldest)) a.oldest = r.poDate;
        if (r.age <= 90) a.d90++; else if (r.age <= 180) a.d180++; else a.older++; });
      var out = Object.keys(G).map(function(k){ return G[k]; }).sort(function(a, b){ return b.older - a.older || b.n - a.n; });
      var tot = rows.filter(function(r){ return r.age > 180; }).length;
      return { cols:[{ k:'vendor', label:'Vendor', kind:'drill' }, { k:'n', label:'Open lines', kind:'num' }, { k:'qty', label:'Qty', kind:'num' }, { k:'oldest', label:'Oldest PO', kind:'date' }, { k:'d90', label:'0-90 days', kind:'num' }, { k:'d180', label:'91-180 days', kind:'num' }, { k:'older', label:'Over 180 days', kind:'num' }], rows:out, total:['n', 'qty', 'd90', 'd180', 'older'],
        summary:rows.length + ' open factory lines; ' + tot + ' sit on POs raised more than 180 days ago',
        note:'Open means the line has a confirmed PO and is not packed. A long tail usually means work that was finished or dropped without being closed here, so this is a list to clean up as much as to chase. Click a vendor for its lines.' };
    } },
  { id:'fabmissing', team:'Sales', title:'Fabric not filled in', sub:'Lines on POs raised since go-live where the fabric has not been entered.',
    colsHint:'po (PO), poDate (PO date), waiting (Days since the PO), so (SO), customer (Customer), rep (Sales rep), article (Article), qty (Qty)',
    can:function(){ return !!call('xCatOn') && can('fabric'); },
    build:function(){
      var t = today(), rows = openFactory().filter(function(r){ return r.fabric === 'details missing'; }).map(function(r){
        return { po:r.po, poDate:r.poDate, waiting:r.poDate ? Math.round((Date.parse(t) - Date.parse(r.poDate)) / 864e5) : 0, so:r.so, customer:r.customer, rep:r.rep, article:r.article, qty:r.qty, site:r.site, readiness:r.readiness ? { t:r.readiness, cls:catCls(r.readiness) } : null }; })
        .sort(function(a, b){ return String(a.poDate || '9').localeCompare(String(b.poDate || '9')); });
      return { cols:[{ k:'waiting', label:'Days since the PO', kind:'num' }, { k:'poDate', label:'PO date', kind:'date' }, { k:'po', label:'PO', kind:'po' }, { k:'so', label:'SO', kind:'so' }, { k:'customer', label:'Customer' }, { k:'rep', label:'Sales rep' }, { k:'article', label:'Article' }, { k:'qty', label:'Qty', kind:'num' }, { k:'readiness', label:'Readiness', kind:'pill' }], rows:rows,
        summary:rows.length + ' lines are waiting for sales to enter the fabric',
        note:'Only POs raised on or after 2 November 2026 count. A PO raised before go-live has its fabric in email, so Order Bridge treats it as needing none unless a fabric tag exists for it.' };
    } },
  { id:'stockcover', team:'Supply', title:'Open lines with stock in hand', sub:'Articles on open factory lines that already have stock somewhere.',
    colsHint:'article (Article), sku (SKU code), lineQty (Qty on the line), stock (Stock in hand), so (SO), customer (Customer), po (PO)',
    can:function(){ return !!call('xCatOn') && can('stockblock'); },
    build:function(){
      var byCode = {}; ((g('X') || {}).stock || []).forEach(function(s){ if (!(+s.qty > 0)) return; var a = byCode[s.code] = byCode[s.code] || { total:0, where:{} }; a.total += +s.qty || 0; a.where[s.wh] = (a.where[s.wh] || 0) + (+s.qty || 0); });
      var rows = openFactory().map(function(r){ var st = byCode[r.sku]; if (!st) return null;
        return { article:r.article, sku:r.sku, lineQty:r.qty, stock:st.total, where:Object.keys(st.where).map(function(w){ return w + ' ' + num(st.where[w]); }).join(', '), so:r.so, customer:r.customer, po:r.po, poDate:r.poDate, readiness:r.readiness }; }).filter(Boolean)
        .sort(function(a, b){ return b.stock - a.stock || String(a.poDate).localeCompare(String(b.poDate)); });
      var arts = {}; rows.forEach(function(r){ arts[r.sku] = 1; });
      return { cols:[{ k:'article', label:'Article' }, { k:'sku', label:'SKU code' }, { k:'lineQty', label:'Qty on the line', kind:'num' }, { k:'stock', label:'Stock in hand', kind:'num' }, { k:'where', label:'Where' }, { k:'so', label:'SO', kind:'so' }, { k:'customer', label:'Customer' }, { k:'po', label:'PO', kind:'po' }, { k:'poDate', label:'PO date', kind:'date' }, { k:'readiness', label:'Readiness' }], rows:rows,
        summary:rows.length + ' open lines cover ' + Object.keys(arts).length + ' articles that have stock somewhere',
        note:'Stock in hand is the whole warehouse figure for that article code, not an amount set aside for this line, and several lines here may be eyeing the same pieces. Check the Stock Block Station before promising any of it.' };
    } },
  { id:'today', team:'Everyone', title:'What moved', sub:'How much happened today, yesterday and over the last weeks.',
    colsHint:'what (What), d0 (Today), d1 (Yesterday), d7 (Last 7 days), d30 (Last 30 days)',
    can:function(){ return can('confirmations'); },
    build:function(){
      var t = today(), y = addD(t, -1), w = addD(t, -6), m = addD(t, -29), rows = [];
      var add = function(what, dates, note){ var d = dates.filter(Boolean).map(day);
        rows.push({ what:what, d0:d.filter(function(x){ return x === t; }).length, d1:d.filter(function(x){ return x === y; }).length, d7:d.filter(function(x){ return x >= w; }).length, d30:d.filter(function(x){ return x >= m; }).length, note:note || '' }); };
      var D = g('DPI_BY_SO') || {}, X = g('X') || {};
      add('Sales orders dated', Object.keys(D).filter(function(so){ return !D[so].ic; }).map(function(so){ return D[so].date; }), 'from the ERP');
      add('PO lines raised', (X.poLines || []).map(function(l){ return l.poDate; }), 'from the ERP');
      add('PO requests sent to supply', (g('ORDERS') || []).filter(function(o){ return o.appNative && o.submittedAt; }).map(function(o){ return o.submittedAt; }), 'typed here');
      if (can('jobcards')){ var J = g('JOB_CARDS') || [];
        add('Job cards photographed', J.reduce(function(a, j){ return a.concat((j.scanHistory || []).map(function(s){ return s.scannedAt; })); }, []), 'typed here');
        add('Job cards saved for the first time', J.map(function(j){ return j.createdAt; }), 'typed here'); }
      if (can('fabric')) add('Fabric tags logged', (g('FABRIC_ENTRIES') || []).map(function(e){ return e.addedAt || e.received; }), 'typed here');
      if (can('warehousetag')) add('Packages tagged', (g('WAREHOUSE_TAGS') || []).map(function(x){ return x.packedAt; }), 'typed here');
      if (can('slots')) add('Dispatch slots booked', (g('SLOT_BOOKINGS') || []).map(function(b){ return b.bookedAt; }), 'typed here');
      add('Dispatches in the ERP', (X.dispatches || []).map(function(d){ return d.date; }), 'from the ERP');
      return { cols:[{ k:'what', label:'What' }, { k:'d0', label:'Today', kind:'num' }, { k:'d1', label:'Yesterday', kind:'num' }, { k:'d7', label:'Last 7 days', kind:'num' }, { k:'d30', label:'Last 30 days', kind:'num' }, { k:'note', label:'Source' }], rows:rows,
        summary:'As of the ERP data built ' + (fmtD((g('X') || {}).builtAt) || 'at the last upload'),
        note:'Rows marked "from the ERP" only change when the day’s export is uploaded, so today’s figure for those stays at zero until that happens. Rows marked "typed here" are live.' };
    } },
  { id:'deviations', team:'Sales', title:'Deadline deviations', sub:'Lines where the factory date is later than the client date, or a date change is open.',
    can:function(){ return can('deadlines'); },
    build:function(){
      var rows = [], dl = g('PO_DL') || {};
      (g('ORDERS') || []).forEach(function(o){ if (!o.po || o.lifecycle !== 'po_confirmed' || !call('factoryLine', o) || headOf(o.so).cancelled) return;
        var f = call('effF', o), fv = f ? call('viewF', f) : '', cv = o.committedDeadline ? call('viewC', o.committedDeadline) : '';
        var neg = o.deadlineNeg || (dl[o.po] || {}).neg, hist = (o.deadlineNegHistory || []).length + (((dl[o.po] || {}).negHistory || []).length);
        var late = fv && cv && fv > cv ? Math.round((Date.parse(fv) - Date.parse(cv)) / 864e5) : 0;
        if (!late && !neg && !hist) return;
        rows.push({ so:o.so, customer:headOf(o.so).customer || o.customer || '', article:o.article || '', po:o.po, cv:cv, fv:fv, late:late, status:neg ? (neg.status === 'awaiting_sales' ? 'Waiting for sales to answer' : neg.status === 'awaiting_factory' ? 'Waiting for the factory to answer' : 'Under discussion') : late ? 'Agreed later than the client date' : 'Date change settled', rounds:hist + (neg ? 1 : 0) }); });
      rows.sort(function(a, b){ return (a.status.indexOf('Waiting') === 0 ? 0 : 1) - (b.status.indexOf('Waiting') === 0 ? 0 : 1) || b.late - a.late || a.so.localeCompare(b.so); });
      return { cols:[{ k:'status', label:'Status' }, { k:'so', label:'SO', kind:'so' }, { k:'customer', label:'Customer' }, { k:'article', label:'Article' }, { k:'po', label:'PO', kind:'po' }, { k:'cv', label:'Client date', kind:'date' }, { k:'fv', label:'Factory date', kind:'date' }, { k:'late', label:'Days late', kind:'num' }, { k:'rounds', label:'Date changes', kind:'num' }], rows:rows,
        summary:rows.length + ' lines: ' + rows.filter(function(x){ return x.status.indexOf('Waiting') === 0; }).length + ' with a date change open, ' + rows.filter(function(x){ return x.late > 0; }).length + ' later than the client date',
        note:'Dates are shown the way your team sees them in Order Deadlines.' };
    } },
];
function repById(id){ for (var i = 0; i < REPORTS.length; i++) if (REPORTS[i].id === id) return REPORTS[i]; return null; }
function cellHtml(c, row){
  var v = row[c.k];
  if (c.kind === 'so') return '<button class="link" type="button" data-so="' + esc(v) + '">' + esc(v) + '</button>';
  if (c.kind === 'po') return v ? '<button class="link" type="button" data-po="' + esc(v) + '">' + esc(v) + '</button>' : '';
  if (c.kind === 'drill') return '<button class="link" type="button" data-drill="' + esc(row._drill) + '">' + esc(v) + '</button>';
  if (c.kind === 'date') return esc(fmtD(v));
  if (c.kind === 'money') return esc(inr(v));
  if (c.kind === 'num') return esc(num(v));
  if (c.kind === 'pill') return v ? pill(v.t, v.cls) : '';
  return esc(v);
}
function cellCsv(c, row){ var v = row[c.k]; if (c.kind === 'pill') v = v ? v.t : ''; if (c.kind === 'money') v = Math.round(+v || 0); if (v == null) v = '';
  v = String(v); if (/^\d{11,}$/.test(v)) return '"=""' + v + '"""'; return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }
function csvOf(R){ var q = function(v){ return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }; return [R.cols.map(function(c){ return q(c.label); }).join(',')].concat(R.rows.map(function(r){ return R.cols.map(function(c){ return cellCsv(c, r); }).join(','); })).join('\r\n'); }
var LIMIT = 300, curRep = null, curData = null, seq = 0;
function api(path, opts){ return W.__OB.api(path, opts); }
function showReport(id, opts){
  var rp = repById(id); if (!rp || !rp.can()) return home({ err:true, text:'That report is not available to your team.' });
  opts = opts || {}; var R; try { R = rp.build(opts); } catch(e){ return home({ err:true, text:'Could not build the report: ' + e.message }); }
  if (R && typeof R.then === 'function'){ out.innerHTML = '<div class="card"><p class="note" style="margin:0">Working it out…</p></div>'; var tk = ++seq; return R.then(function(x){ if (tk === seq) paintReport(rp, id, opts, x); }, function(e){ if (tk === seq) home({ err:true, text:'Could not build the report: ' + e.message }); }); }
  paintReport(rp, id, opts, R);
}
function paintReport(rp, id, opts, R, lead){
  cur = null; curRep = { id:id, opts:opts }; curData = R;
  var ctl = (rp.controls || []).filter(function(c){ return !c.when || opts.range === c.when; }).map(function(c){
    return '<label class="ctl">' + esc(c.label) + ' ' + (c.type === 'date' ? '<input type="date" data-ctl="' + c.id + '" value="' + esc(opts[c.id] || '') + '">' : '<select data-ctl="' + c.id + '">' + c.options.map(function(x){ return '<option value="' + x[0] + '"' + ((opts[c.id] || c.options[0][0]) === x[0] ? ' selected' : '') + '>' + esc(x[1]) + '</option>'; }).join('') + '</select>') + '</label>'; }).join('');
  var tot = R.total && R.rows.length ? '<tr class="tot"><td>' + (R.cols[0].kind === 'num' ? '' : 'Total') + '</td>' + R.cols.slice(1).map(function(c){ return '<td class="' + (c.kind === 'money' || c.kind === 'num' ? 'num' : '') + '">' + (R.total.indexOf(c.k) >= 0 ? esc((c.kind === 'money' ? inr : num)(R.rows.reduce(function(s, r){ return s + (+r[c.k] || 0); }, 0))) : '') + '</td>'; }).join('') + '</tr>' : '';
  out.innerHTML = (lead || '') + '<section class="card"><div class="row"><div class="grow"><h2>' + esc(rp.title) + (R.crumb != null ? ' › ' + esc(R.crumb) : '') + '</h2><div class="sub">' + esc(R.summary || rp.sub) + '</div></div>'
    + (R.crumb != null ? '<button type="button" id="btnUp">Back to the groups</button>' : '') + '<button type="button" id="btnCsv">Download CSV</button><button type="button" id="btnHome">All reports</button></div>'
    + (ctl && R.crumb == null ? '<div class="row" style="margin-top:10px">' + ctl + '</div>' : '') + '</section>'
    + '<section class="card">' + (R.rows.length ? '<div class="scroll"><table><thead><tr>' + R.cols.map(function(c){ return '<th class="' + (c.kind === 'money' || c.kind === 'num' ? 'num' : '') + '">' + esc(c.label) + '</th>'; }).join('') + '</tr></thead><tbody>'
      + R.rows.slice(0, LIMIT).map(function(r){ return '<tr>' + R.cols.map(function(c){ return '<td class="' + (c.kind === 'money' || c.kind === 'num' ? 'num' : '') + '">' + cellHtml(c, r) + '</td>'; }).join('') + '</tr>'; }).join('') + tot + '</tbody></table></div>'
      + (R.rows.length > LIMIT ? '<p class="note">Showing the first ' + LIMIT + ' of ' + R.rows.length + ' rows. The total and the CSV cover all of them.</p>' : '') : '<p class="note" style="margin:0">Nothing to show.</p>') + '</section>'
    + (R.note ? '<p class="note">' + esc(R.note) + '</p>' : '');
  out.scrollTop = 0; P.wide(true); wide = true; var bw = document.getElementById('btnWide'); bw.textContent = 'Narrower'; bw.setAttribute('aria-pressed', 'true');
  footData();
}
function paintQuery(R, how, lead){
  cur = null; curRep = { id:R.table === 'find' ? 'search' : 'query', opts:{} }; curData = R;
  var tot = R.total && R.total.length && R.rows.length ? '<tr class="tot"><td>Total</td>' + R.cols.slice(1).map(function(c){ return '<td class="' + (c.kind === 'money' || c.kind === 'num' ? 'num' : '') + '">' + (R.total.indexOf(c.k) >= 0 ? esc((c.kind === 'money' ? inr : num)(R.rows.reduce(function(s2, r){ return s2 + (+r[c.k] || 0); }, 0))) : '') + '</td>'; }).join('') + '</tr>' : '';
  out.innerHTML = (lead || '') + '<section class="card"><div class="row"><div class="grow"><h2>' + esc(R.table === 'find' ? 'Search' : R.table === 'cards' ? 'Job cards' : 'Order lines') + '</h2><div class="sub">' + esc(R.summary || '') + '</div></div><button type="button" id="btnCsv">Download CSV</button><button type="button" id="btnHome">All reports</button></div>'
    + (R.extra ? '<p class="sub" style="margin:8px 0 0">' + esc(R.extra) + '</p>' : '') + '</section>'
    + '<section class="card">' + (R.rows.length ? '<div class="scroll"><table><thead><tr>' + R.cols.map(function(c){ return '<th class="' + (c.kind === 'money' || c.kind === 'num' ? 'num' : '') + '">' + esc(c.label) + '</th>'; }).join('') + '</tr></thead><tbody>'
      + R.rows.slice(0, LIMIT).map(function(r){ return '<tr>' + R.cols.map(function(c){ return '<td class="' + (c.kind === 'money' || c.kind === 'num' ? 'num' : '') + '">' + cellHtml(c, r) + '</td>'; }).join('') + '</tr>'; }).join('') + tot + '</tbody></table></div>'
      + (R.rows.length > LIMIT ? '<p class="note">Showing the first ' + LIMIT + ' of ' + R.rows.length + ' rows. The total and the CSV cover all of them.</p>' : '') : '<p class="note" style="margin:0">Nothing matched.</p>') + '</section>'
    + (R.note ? '<p class="note">' + esc(R.note) + '</p>' : '');
  out.scrollTop = 0; P.wide(true); wide = true; var bw = document.getElementById('btnWide'); bw.textContent = 'Narrower'; bw.setAttribute('aria-pressed', 'true'); footData();
}
function footData(){ var meta = (g('X') || {}).builtAt; document.getElementById('foot').textContent = 'Read-only. ERP data as of ' + (fmtD(meta) || 'the last upload') + '; work saved in Order Bridge is live.'; }
function download(name, text){ var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['﻿' + text], { type:'text/csv;charset=utf-8' })); a.download = name; document.body.appendChild(a); a.click(); setTimeout(function(){ URL.revokeObjectURL(a.href); a.remove(); }, 500); }

// ------------------------------------------------------------------ one flat table of order lines (phase 3b, 13 Nov 2026)
// Free-form questions are answered by querying this table, not by giving order data to the AI. The model writes a
// filter/grouping/total spec against the columns below; runQuery does the work here, so every figure is the app's own.
// A column the signed-in team cannot see is dropped from the table, from the spec the model is told about, and from
// any result, so a question can never reach around the menu permissions.
var QCOL = [
  { k:'so', label:'SO', kind:'so' },
  { k:'customer', label:'Customer', need:'confirmations', mask:'C' },
  { k:'site', label:'Site', enu:true },
  { k:'soDate', label:'SO date', kind:'date' },
  { k:'rep', label:'Sales rep', mask:'P' },
  { k:'vertical', label:'Vertical', enu:true },
  { k:'po', label:'PO', kind:'po' },
  { k:'poDate', label:'PO date', kind:'date' },
  { k:'vendor', label:'Vendor', need:'confirmations', mask:'V' },
  { k:'article', label:'Article' },
  { k:'sku', label:'SKU code' },
  { k:'qty', label:'Qty', kind:'num' },
  { k:'uom', label:'Unit', enu:true },
  { k:'stage', label:'Stage', vals:['draft', 'sent to supply', 'marked raised', 'PO raised'] },
  { k:'madeBy', label:'Made by', vals:['MFPL factory', 'bought in'] },
  { k:'clientDate', label:'Client date', kind:'date', need:'deadlines' },
  { k:'factoryDate', label:'Factory date', kind:'date', need:'deadlines' },
  { k:'dateStatus', label:'Factory date status', need:'deadlines', vals:['agreed', 'awaiting factory', 'not applicable'] },
  { k:'negotiation', label:'Date change', need:'deadlines', vals:['open', 'settled', 'none'] },
  { k:'daysLate', label:'Days later than the client date', kind:'num', need:'deadlines' },
  { k:'readiness', label:'Readiness', need:'cat', vals:['C0', 'C1', 'C2', 'C3', 'C4', 'packed'] },
  { k:'readinessWhy', label:'Readiness reason', need:'cat' },
  { k:'next', label:'Next to act', need:'cat', vals:['Factory', 'Supply', 'Sales', ''] },
  { k:'jobCard', label:'Job card', need:'jobcards' },
  { k:'jobCardStage', label:'Job card stage', need:'jobcards' },
  { k:'rawMaterial', label:'Raw material', need:'jobcards', vals:['confirmed', 'not confirmed', 'no job card'] },
  { k:'fabric', label:'Fabric', need:'fabric', vals:['received', 'in transit', 'tagged not sent', 'no tag', 'details missing', 'none needed'] },
  { k:'fabricNames', label:'Fabric names', need:'fabric', text:true },
  { k:'packagesTagged', label:'Packages tagged', kind:'num', need:'warehousetag' },
  { k:'packagesSent', label:'Packages left the factory', kind:'num', need:'warehousetag' },
  { k:'packagesAtWarehouse', label:'Packages at the warehouse', kind:'num', need:'warehousetag' },
  { k:'booking', label:'Dispatch booking', need:'slots', vals:['none', 'requested', 'approved', 'in transit', 'delivered', 'installed', 'cancelled'] },
  { k:'bookingDate', label:'Booking date', kind:'date', need:'slots' },
  { k:'stockBlock', label:'Stock block', need:'stockblock', vals:['none', 'requested', 'approved', 'rejected', 'released'] },
  { k:'revision', label:'SO revision', need:'sorevision', vals:['none', 'open', 'done'] },
  { k:'soValue', label:'SO value before GST', kind:'money', need:'flushout' },
  { k:'soCollected', label:'SO collected before GST', kind:'money', need:'flushout' },
  { k:'soBalance', label:'SO balance with GST (flush out amount)', kind:'money', need:'flushout' },
  { k:'notes', label:'Notes and remarks', text:true },
];
var CCOL = [
  { k:'cardNo', label:'Job card' }, { k:'cardDate', label:'Card date', kind:'date' }, { k:'deadline', label:'Deadline on the card', kind:'date' },
  { k:'po', label:'PO', kind:'po' }, { k:'so', label:'SO', kind:'so' }, { k:'customer', label:'Customer', mask:'C' }, { k:'article', label:'Article' }, { k:'qty', label:'Qty', kind:'num' },
  { k:'stage', label:'Stage reached' }, { k:'rawMaterial', label:'Raw material', vals:['confirmed', 'not confirmed'] }, { k:'linked', label:'Tied to a PO line', vals:['yes', 'no'] },
  { k:'scans', label:'Times photographed', kind:'num' }, { k:'lastScan', label:'Last photographed', kind:'date' }, { k:'scannedBy', label:'Photographed by', mask:'P' },
  { k:'remarks', label:'Remarks', text:true }, { k:'materials', label:'Materials used', text:true },
];
var TABLES = { lines:{ cols:QCOL, label:'one row per SKU line of an order', need:'confirmations' }, cards:{ cols:CCOL, label:'one row per job card', need:'jobcards' } };
function colsFor(t){ return (TABLES[t] || TABLES.lines).cols.filter(function(c){ return !c.need || (c.need === 'cat' ? !!call('xCatOn') : can(c.need)); }); }
function tableOk(t){ var T = TABLES[t]; return !!T && (!T.need || can(T.need)) && (t !== 'cards' || can('jobcards')); }

var QC = { at:'', lines:null, cards:null };
function fresh(){ var m = (g('X') || {}).builtAt || ''; if (QC.at !== m){ QC.at = m; QC.lines = null; QC.cards = null; } }
function cardsByLine(){
  var m = {}; (g('JOB_CARDS') || []).forEach(function(j){ if (!j.linkedPo) return; var k = j.linkedPo + '|' + (j.linkedArticleCode || ''); (m[k] = m[k] || []).push(j); (m[j.linkedPo] = m[j.linkedPo] || []).push(j); });
  return m;
}
function jcStageOf(j){ var st = j.stages || [], done = -1; st.forEach(function(s, i){ if (s.endDateISO || s.endDateRaw || s.supervisorSigned) done = i; }); return done < 0 ? 'Not started' : done === st.length - 1 ? 'Packing done' : (st[done].label || '') + ' done'; }
function rmOf(j){ return j && j.rmBlocked && j.rmBlocked.on ? 'confirmed' : 'not confirmed'; }
function lineRows(){
  fresh(); if (QC.lines) return QC.lines;
  var O = g('ORDERS') || [], D = g('DPI_BY_SO') || {}, idx = call('xCatOn') ? call('xCatIndex') : null, buf = +g('DL_BUF') || 5;
  var fabBy = {}, wtBy = {}, sbBy = {}, srBy = {}, bkBy = {}, jcBy = cardsByLine();
  (g('FABRIC_ENTRIES') || []).forEach(function(e){ if (e.po) (fabBy[e.po] = fabBy[e.po] || []).push(e); });
  (g('WAREHOUSE_TAGS') || []).forEach(function(t){ var k = t.so + '|' + t.sku; (wtBy[k] = wtBy[k] || []).push(t); });
  (g('STOCK_BLOCK_REQUESTS') || []).forEach(function(r){ var k = r.so + '|' + (r.article || r.sku); (sbBy[k] = sbBy[k] || []).push(r); });
  (g('SO_REVISION_REQUESTS') || []).forEach(function(r){ (srBy[r.so] = srBy[r.so] || []).push(r); (r.newSos || []).forEach(function(n){ (srBy[n.so] = srBy[n.so] || []).push(r); }); });
  (g('SLOT_BOOKINGS') || []).forEach(function(bk){ if (bk.type !== 'installation') (bkBy[bk.so] = bkBy[bk.so] || []).push(bk); });
  var ST = { draft:'draft', submitted:'sent to supply', po_raised:'marked raised', po_confirmed:'PO raised' };
  var FST = { received:'received', in_transit:'in transit', awaiting_dispatch:'tagged not sent', no_tag:'no tag' };
  var rows = O.map(function(o){
    var h = D[o.so] || {}, fac = !!call('factoryLine', o), r = idx && idx.byLine ? idx.byLine.get(o.id) : null;
    var f = call('effF', o), fv = f ? call('viewF', f) : '', cv = o.committedDeadline ? call('viewC', o.committedDeadline) : '';
    var row = { _id:o.id, so:o.so, customer:h.customer || o.customer || '', site:h.city || '', soDate:h.date || o.soDate || '', rep:h.rep || '', vertical:h.vertical || o.vertical || '',
      po:o.po || '', poDate:o.po ? (call('poDateOf', o) || '') : '', vendor:o.supplier || '', article:o.article || '', sku:o.sku || '', qty:+(o.poQty || o.qty) || 0, uom:o.uom || '',
      stage:ST[o.lifecycle] || o.lifecycle || '', madeBy:fac ? 'MFPL factory' : 'bought in',
      clientDate:cv, factoryDate:fv, dateStatus:!fac ? 'not applicable' : fv ? 'agreed' : 'awaiting factory',
      negotiation:(o.deadlineNeg && o.deadlineNeg.status) ? 'open' : ((o.deadlineNegHistory || []).length || (o.deadlineHistory || []).length) ? 'settled' : 'none',
      daysLate:fv && cv && fv > cv ? Math.round((Date.parse(fv) - Date.parse(cv)) / 864e5) : 0,
      soValue:+h.value || 0, soCollected:+h.collectedExTax || 0, soBalance:Math.max(0, (+h.total || 0) - (+h.collected || 0)) };
    if (r) { row.readiness = r.packed ? 'packed' : r.c; row.readinessWhy = r.packed ? 'packed' : (call('xCatReason', r) || ''); var ow = call('xCatOwners', r) || {}; row.next = r.packed ? '' : ((ow.list || [])[0] ? (({ factory:'Factory', supply:'Supply', sales:'Sales' })[(ow.list || [])[0]] || '') : ''); }
    else { row.readiness = ''; row.readinessWhy = ''; row.next = ''; }
    var cds = (o.po ? (jcBy[o.po + '|' + o.sku] || jcBy[o.po] || []) : []);
    if (cds.length){ var pick = cds.slice().sort(function(a, b){ return (a.stages || []).filter(function(s){ return s.endDateISO || s.endDateRaw; }).length - (b.stages || []).filter(function(s){ return s.endDateISO || s.endDateRaw; }).length; })[0];
      row.jobCard = pick.jobCardNumber || ''; row.jobCardStage = jcStageOf(pick); row.rawMaterial = rmOf(pick); }
    else { row.jobCard = ''; row.jobCardStage = ''; row.rawMaterial = fac ? 'no job card' : ''; }
    if (r && r.fab){
      // xFabState says ok with no items in two cases that are NOT a missing entry: the line is marked NA, and a PO
      // raised before go-live with no fabric tags (its details live in email). Only a line it reports as not ok with
      // no items is genuinely waiting on sales.
      var fit = r.fab.items || [];
      row.fabric = fit.length ? (fit.every(function(i){ return i.status === 'received'; }) ? 'received' : FST[(fit.filter(function(i){ return i.status !== 'received'; })[0] || {}).status] || '')
        : r.fab.ok ? 'none needed' : 'details missing';
      row.fabricNames = fit.map(function(i){ return i.name || i.sku; }).join(', '); row.fabricNote = r.fab.note || ''; }
    else { row.fabric = ''; row.fabricNames = ''; row.fabricNote = ''; }
    var wt = wtBy[o.so + '|' + o.sku] || []; row.packagesTagged = wt.length; row.packagesSent = wt.filter(function(t){ return (t.dispatches || []).length; }).length; row.packagesAtWarehouse = wt.filter(function(t){ return (t.receipts || []).length; }).length;
    var bk = (bkBy[o.so] || []).filter(function(x){ return (x.items || []).some(function(i){ return i.sku === o.sku; }) || !(x.items || []).length; });
    var last = bk.sort(function(a, b){ return String(a.date).localeCompare(String(b.date)); })[bk.length - 1];
    row.booking = last ? (/delivered|completed/.test(last.status) ? 'delivered' : /installed/.test(last.status) ? 'installed' : /cancel|declin|reject/.test(last.status) ? 'cancelled' : last.status === 'dispatched' ? 'in transit' : last.status === 'approved' ? 'approved' : 'requested') : 'none';
    row.bookingDate = last ? last.date || '' : '';
    var sb = (sbBy[o.so + '|' + (o.article || o.sku)] || [])[0]; row.stockBlock = sb ? sb.status : 'none';
    var sr = (srBy[o.so] || [])[0]; row.revision = sr ? (/completed|rejected|withdrawn/.test(sr.status) ? 'done' : 'open') : 'none';
    var notes = (o.clarifications || []).map(function(c){ return (c.text || '') + ' ' + (c.reply || ''); });
    if (o.detail && o.detail.remarks) notes.push(o.detail.remarks);
    (call('lineRisks', o) || []).forEach(function(x){ notes.push(x.text); });
    if (cds.length && cds[0].factoryRemarks) notes.push(cds[0].factoryRemarks);
    row.notes = notes.join(' · ').slice(0, 400);
    return row;
  });
  return QC.lines = rows;
}
function cardRows(){
  fresh(); if (QC.cards) return QC.cards;
  var D = g('DPI_BY_SO') || {}, O = g('ORDERS') || [], soOf = {};
  O.forEach(function(o){ if (o.po) soOf[o.po] = o.so; });
  return QC.cards = (g('JOB_CARDS') || []).map(function(j){
    var so = j.linkedPo ? soOf[j.linkedPo] || '' : '', sc = (j.scanHistory || []).slice().sort(function(a, b){ return String(a.scannedAt).localeCompare(String(b.scannedAt)); }), lastSc = sc[sc.length - 1] || {};
    return { _id:j.id, cardNo:j.jobCardNumber || '', cardDate:j.cardDateISO || '', deadline:j.deadlineDate || '', po:j.linkedPo || '', so:so, customer:j.linkedCustomerName || j.clientName || (D[so] || {}).customer || '',
      article:j.linkedArticleName || j.linkedArticleCode || j.productCode || '', qty:+j.qty || 0, stage:jcStageOf(j), rawMaterial:rmOf(j), linked:j.linkedPo ? 'yes' : 'no',
      scans:+j.scanCount || (j.scanHistory || []).length, lastScan:(lastSc.scannedAt || '').slice(0, 10), scannedBy:lastSc.scannedBy || '',
      remarks:[j.factoryRemarks, j.designTeamRemarks].filter(Boolean).join(' · ').slice(0, 400), materials:String(j.materials || '').slice(0, 400) };
  });
}
function qRows(t){ return t === 'cards' ? cardRows() : lineRows(); }

var OPS = { is:'is', not:'is not', contains:'contains', gt:'above', lt:'below', gte:'at least', lte:'at most', empty:'is blank', notempty:'is filled in' };
function matches(c, row, w){
  var v = row[c.k], val = String(w.value == null ? '' : w.value).trim(), op = w.op || 'contains';
  if (op === 'empty') return v == null || v === '' || v === 0 && c.kind === 'num';
  if (op === 'notempty') return !(v == null || v === '' || v === 0 && c.kind === 'num');
  if (c.kind === 'num' || c.kind === 'money'){ var n = parseFloat(String(val).replace(/[^\d.-]/g, '')), x = +v || 0;
    return op === 'is' ? x === n : op === 'not' ? x !== n : op === 'gt' ? x > n : op === 'lt' ? x < n : op === 'gte' ? x >= n : op === 'lte' ? x <= n : String(x).indexOf(val) >= 0; }
  if (c.kind === 'date'){ var d = day(v), t = day(dateVal(val));
    return op === 'is' ? d === t : op === 'not' ? d !== t : op === 'gt' ? d > t : op === 'lt' ? !!d && d < t : op === 'gte' ? d >= t : op === 'lte' ? !!d && d <= t : d.indexOf(t) >= 0; }
  var s = String(v == null ? '' : v).toLowerCase(), q = val.toLowerCase();
  if (op === 'is') return s === q; if (op === 'not') return s !== q;
  if (op === 'in') return String(w.value || '').toLowerCase().split(/\s*[,|]\s*/).indexOf(s) >= 0;
  return s.indexOf(q) >= 0;
}
function dateVal(v){
  var s = String(v || '').trim(); if (/^\d{4}-\d\d-\d\d/.test(s)) return s.slice(0, 10);
  var m = s.match(/^(\d{1,2}) ([A-Za-z]{3,})[a-z]* (\d{4})$/); if (m){ var mo = MON.indexOf(m[2].charAt(0).toUpperCase() + m[2].slice(1, 3).toLowerCase()); if (mo >= 0) return m[3] + '-' + ('0' + (mo + 1)).slice(-2) + '-' + ('0' + m[1]).slice(-2); }
  var t = Date.parse(s); return isNaN(t) ? s : new Date(t).toISOString().slice(0, 10);
}
function runQuery(spec){
  var t = spec.from === 'cards' ? 'cards' : 'lines';
  if (!tableOk(t)) throw new Error('That needs a section your team does not have.');
  var cols = colsFor(t), by = {}; cols.forEach(function(c){ by[c.k] = c; });
  var rows = qRows(t), said = [], dropped = [];
  (Array.isArray(spec.where) ? spec.where : []).slice(0, 8).forEach(function(w){
    var c = by[w && w.col]; if (!c){ if (w && w.col) dropped.push(w.col); return; }
    var val = unmask(String(w.value == null ? '' : w.value));
    rows = rows.filter(function(r){ return matches(c, r, { col:c.k, op:w.op, value:val }); });
    said.push(c.label + ' ' + (OPS[w.op] || 'contains') + (/^(empty|notempty)$/.test(w.op || '') ? '' : ' "' + val + '"'));
  });
  var gcols = (Array.isArray(spec.group) ? spec.group : spec.group ? [spec.group] : []).map(function(k){ return by[k]; }).filter(Boolean).slice(0, 3);
  var aggs = (Array.isArray(spec.agg) ? spec.agg : []).map(function(a){ var c = by[a && a.col]; var fn = String(a && a.fn || '').toLowerCase();
    return fn === 'count' ? { fn:'count', label:'Rows', k:'_n' } : c && /^(sum|avg|min|max)$/.test(fn) && (c.kind === 'num' || c.kind === 'money') ? { fn:fn, col:c, k:fn + '_' + c.k, label:({ sum:'Total ', avg:'Average ', min:'Lowest ', max:'Highest ' })[fn] + c.label } : null; }).filter(Boolean);
  var out;
  if (gcols.length){
    if (!aggs.length) aggs = [{ fn:'count', label:'Rows', k:'_n' }];
    var G = {};
    rows.forEach(function(r){ var key = gcols.map(function(c){ return c.kind === 'date' ? fmtD(r[c.k]) : String(r[c.k] == null || r[c.k] === '' ? '(blank)' : r[c.k]); }).join(' · ');
      var a = G[key] = G[key] || { _n:0, _vals:{} }; a._n++;
      gcols.forEach(function(c, i){ a[c.k] = key.split(' · ')[i]; });
      aggs.forEach(function(x){ if (x.col){ (a._vals[x.k] = a._vals[x.k] || []).push(+r[x.col.k] || 0); } }); });
    var grows = Object.keys(G).map(function(key){ var a = G[key];
      aggs.forEach(function(x){ if (!x.col) return; var v = a._vals[x.k] || [];
        a[x.k] = x.fn === 'sum' ? v.reduce(function(s, n){ return s + n; }, 0) : x.fn === 'avg' ? (v.length ? v.reduce(function(s, n){ return s + n; }, 0) / v.length : 0) : x.fn === 'min' ? Math.min.apply(null, v.concat([Infinity])) : Math.max.apply(null, v.concat([-Infinity])); });
      return a; });
    var gc = gcols.map(function(c){ return { k:c.k, label:c.label, mask:c.mask, kind:c.kind === 'date' ? '' : c.kind === 'money' || c.kind === 'num' ? '' : c.kind }; });
    out = { cols:gc.concat(aggs.map(function(x){ return { k:x.k, label:x.label, kind:x.col && x.col.kind === 'money' ? 'money' : 'num' }; })), rows:grows, total:aggs.filter(function(x){ return x.fn === 'count' || x.fn === 'sum'; }).map(function(x){ return x.k; }) };
    said.push('grouped by ' + gcols.map(function(c){ return c.label; }).join(' and '));
  } else {
    var sel = (Array.isArray(spec.select) ? spec.select : []).map(function(k){ return by[k]; }).filter(Boolean);
    if (!sel.length){ var want = ['so', 'customer', 'article', 'qty', 'po', 'stage', 'readiness', 'factoryDate', 'clientDate', 'fabric', 'jobCard', 'next', 'cardNo', 'cardDate', 'linked', 'rawMaterial', 'stage', 'scannedBy'];
      sel = cols.filter(function(c){ return want.indexOf(c.k) >= 0; }).slice(0, 9); if (!sel.length) sel = cols.slice(0, 8); }
    out = { cols:sel, rows:rows, total:sel.filter(function(c){ return c.kind === 'money'; }).map(function(c){ return c.k; }) };
    if (aggs.length){ var tot = {}; aggs.forEach(function(x){ tot[x.k] = x.col ? rows.reduce(function(s, r){ return s + (+r[x.col.k] || 0); }, 0) : rows.length; });
      out.extra = aggs.map(function(x){ return x.label + ': ' + (x.col && x.col.kind === 'money' ? inr(tot[x.k]) : num(tot[x.k])); }).join(' · '); }
  }
  var sc = by[spec.sort] || out.cols.filter(function(c){ return c.k === spec.sort; })[0];
  if (sc){ var dir = spec.desc ? -1 : 1, nm = sc.kind === 'money' || sc.kind === 'num';
    out.rows.sort(function(a, b){ var x = a[sc.k], y = b[sc.k]; return (nm ? (+x || 0) - (+y || 0) : String(x == null ? '' : x).localeCompare(String(y == null ? '' : y))) * dir; }); said.push('sorted by ' + sc.label + (spec.desc ? ', largest first' : '')); }
  else if (out.total.length && out.rows.length && gcols.length) out.rows.sort(function(a, b){ return (+b[out.total[0]] || 0) - (+a[out.total[0]] || 0); });
  var lim = Math.round(+spec.limit); if (lim > 0 && lim < out.rows.length){ out.rows = out.rows.slice(0, lim); said.push('first ' + lim); }
  out.summary = (t === 'cards' ? 'Job cards' : 'Order lines') + (said.length ? ' — ' + said.join('; ') : '');
  out.note = 'Worked out here from Order Bridge’s own records' + (dropped.length ? '. Ignored, because there is no such column: ' + dropped.join(', ') : '') + '.';
  out.said = said; out.table = t;
  return out;
}
function findText(q){
  var words = String(q || '').toLowerCase().split(/\s+/).filter(function(w){ return w.length > 2; }).slice(0, 6);
  if (!words.length) throw new Error('Type a word or two to search for.');
  var hits = [], seen = 0;
  [['lines', colsFor('lines')], ['cards', tableOk('cards') ? colsFor('cards') : []]].forEach(function(pair){
    var tcols = pair[1].filter(function(c){ return c.text; }); if (!tcols.length) return;
    qRows(pair[0]).forEach(function(r){ tcols.forEach(function(c){ var s = String(r[c.k] || ''); if (!s) return; var low = s.toLowerCase();
      if (!words.every(function(w){ return low.indexOf(w) >= 0; })) return; seen++;
      if (hits.length >= 200) return;
      var at = low.indexOf(words[0]), from = Math.max(0, at - 60);
      hits.push({ where:pair[0] === 'cards' ? 'Job card ' + r.cardNo : 'SO ' + r.so, so:r.so || '', po:r.po || '', article:r.article || '', field:c.label, snippet:(from ? '…' : '') + s.slice(from, from + 160) + (s.length > from + 160 ? '…' : '') }); }); });
  });
  return { cols:[{ k:'where', label:'Found in' }, { k:'so', label:'SO', kind:'so' }, { k:'po', label:'PO', kind:'po' }, { k:'article', label:'Article' }, { k:'field', label:'Field' }, { k:'snippet', label:'Text' }],
    rows:hits, summary:seen + ' place' + (seen === 1 ? '' : 's') + ' mention ' + words.map(function(w){ return '"' + w + '"'; }).join(' and ') + (seen > hits.length ? ' (first ' + hits.length + ' shown)' : ''),
    note:'Plain word search over remarks, clarifications, fabric names, materials used and delay reasons. No AI was used to find these.', table:'find' };
}
function schemaFor(){
  var out = [];
  ['lines', 'cards'].forEach(function(t){ if (!tableOk(t)) return;
    var cols = colsFor(t), rows = null;
    out.push('TABLE "' + t + '" (' + TABLES[t].label + '), columns:');
    out.push(cols.map(function(c){
      var kind = c.kind === 'money' ? 'amount' : c.kind === 'num' ? 'number' : c.kind === 'date' ? 'date YYYY-MM-DD' : 'text';
      var vals = c.vals ? c.vals.map(function(v){ return v || '(blank)'; }) : null;
      if (!vals && c.enu && !c.mask){ rows = rows || qRows(t); var s = {}; rows.forEach(function(r){ var v = r[c.k]; if (v) s[v] = 1; }); var ks = Object.keys(s); if (ks.length && ks.length <= 12) vals = ks; }   // never list the values of a column whose contents are hidden from the AI
      return '  ' + c.k + ' (' + kind + (vals ? '; one of: ' + vals.join(', ') : '') + ')';
    }).join('\n'));
  });
  return out.join('\n');
}

// ------------------------------------------------------------------ AI layer (phase 3, 13 Nov 2026)
// The model never sees a real name, amount or phone number and never does arithmetic. The page (a) swaps
// names, numbers, dates and amounts for placeholders like [[C1]], (b) asks the model which look-up to run,
// (c) runs that look-up itself with the functions above, and (d) asks the model to word the result.
// Placeholders are put back here, and anything in the wording that did not come from a placeholder is flagged.
var AI = { ready:false, checked:false, last:null };
var MK = { by:{}, back:{}, n:{} };
function tok(kind, value, show){ if (value == null || value === '') return ''; var k = kind + '|' + value; if (MK.by[k]) return MK.by[k]; MK.n[kind] = (MK.n[kind] || 0) + 1; var t = '[[' + kind + MK.n[kind] + ']]'; MK.by[k] = t; MK.back[t] = show == null ? String(value) : show; return t; }
function tC(v){ return tok('C', v); } function tV(v){ return tok('V', v); } function tP(v){ return tok('P', v); }
function tN(v){ return tok('N', v); } function tD(v){ return v ? tok('D', day(v), fmtD(v)) : ''; } function tA(v){ return tok('A', Math.round(+v || 0), inr(v)); }
function unmask(text, warn){ return String(text || '').replace(/\[\[\s*([A-Z]{1,2}\d+)\s*\]\]/g, function(m, id){ var t = '[[' + id + ']]'; if (t in MK.back) return MK.back[t]; if (warn) warn.push('The draft referred to something that is not in Order Bridge; it was removed.'); return ''; }); }
var NAMES = null;
function nameIndex(){ if (NAMES) return NAMES; var full = {}, words = {}, D = g('DPI_BY_SO') || {}, STOP = /^(THE|AND|PVT|LTD|LLP|PRIVATE|LIMITED|INDIA|HOME|HOMES|OFFICE|PARK|STUDIO|INTERIORS|INTERIOR|DESIGN|DESIGNS|VILLA|VILLAS|PROJECT|PROJECTS|GROUP|HOUSE|ENTERPRISES|ASSOCIATES)$/;
  Object.keys(D).forEach(function(so){ var c = String(D[so].customer || '').trim(); if (c.length < 3) return; full[c.toUpperCase()] = c; c.toUpperCase().split(/[^A-Z]+/).forEach(function(w){ if (w.length >= 4 && !STOP.test(w)) words[w] = 1; }); });
  ((g('X') || {}).poLines || []).forEach(function(l){ var v = String(l.supplier || '').trim(); if (v.length >= 3) full[v.toUpperCase()] = v; });
  return NAMES = { full:Object.keys(full).sort(function(a, b){ return b.length - a.length; }), words:words }; }
function maskText(sIn){   // free text on its way to the model: the user's question, history lines, reasons
  var t = String(sIn || ''), N = nameIndex();
  t = t.replace(/\s+by\s+[A-Z][A-Za-z.]*(\s+[A-Z][A-Za-z.]*){0,3}/g, '').replace(/\s*\((?:[A-Z][a-z.]+\s?){1,4}\)/g, '');
  N.full.forEach(function(nm){ var i; while ((i = t.toUpperCase().indexOf(nm)) >= 0) t = t.slice(0, i) + tC(t.slice(i, i + nm.length)) + t.slice(i + nm.length); });
  t = t.replace(/(?:\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}\b/g, function(m){ return /^\d{11,}$/.test(m.replace(/\D/g, '')) && !/^\+?91/.test(m) ? m : tok('T', m); });
  t = t.replace(/(?:₹|Rs\.?|INR)\s?[\d,]+(?:\.\d+)?/gi, function(m){ return tok('A', m, m); });
  t = t.replace(/\b[A-Z]{0,4}-?\d{4,}\b/g, function(m){ return tN(m); });
  t = t.replace(/[A-Za-z]{4,}/g, function(w){ return N.words[w.toUpperCase()] ? tok('W', w) : w; });
  return t;
}
function leak(masked){   // figures or dates in the model's wording that are not placeholders
  var bare = String(masked || '').replace(/\[\[[^\]]*\]\]/g, ' ');
  return /(?:₹|Rs\.?\s?\d|\b\d{1,2}(?:st|nd|rd|th)?\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\b|\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{1,2}\b|\b\d{1,2}[\/-]\d{1,2}[\/-]\d{2,4}\b|\b\d{4,}\b|\b\d{1,3}(?:,\d{2,3})+\b)/i.test(bare);
}
function askModel(sys, prompt, wantJson, logq, did, tries){
  return api('/api/assistant/ask', { body:{ sys:sys, prompt:prompt, json:!!wantJson, q:logq || '', did:did || '' } }).then(function(r){
    if (r && r.ok) return r;
    if (r && r.code === 'again' && (tries || 0) < 4) return askModel(sys, prompt, wantJson, logq, did, (tries || 0) + 1);
    var e = new Error((r && r.error) || 'The AI service did not answer.'); e.code = r && r.code; throw e; });
}
function parseJson(text){ var t = String(text || '').replace(/^```(?:json)?/i, '').replace(/```\s*$/, '').trim(), a = t.indexOf('{'), b = t.lastIndexOf('}'); if (a < 0 || b < a) throw new Error('The AI reply could not be read.'); return JSON.parse(t.slice(a, b + 1)); }
function colMask(c){ return c.kind === 'so' || c.kind === 'po' ? tN : c.kind === 'money' ? tA : c.kind === 'date' ? tD : c.mask === 'C' || c.k === 'customer' ? tC : c.mask === 'V' || c.k === 'vendor' ? tV : c.mask === 'P' || c.k === 'rep' || c.k === 'scannedBy' ? tP : null; }
function cellFact(c, row){ var v = row[c.k]; if (c.kind === 'pill') v = v ? v.t : ''; if (v == null || v === '') return '-'; var f = colMask(c); if (f) return f(v); if (c.kind === 'num') return num(v); return maskText(String(v)).slice(0, 140); }
function plainVal(c, row){ var v = row[c.k]; if (c.kind === 'pill') v = v ? v.t : ''; return v == null ? '' : v; }
function refine(R, act, title){   // filters, grouping and sorting asked for by the model, done here
  var by = {}; R.cols.forEach(function(c){ by[c.k] = c; }); var rows = R.rows.slice(), said = [];
  (Array.isArray(act.where) ? act.where : []).slice(0, 6).forEach(function(w){ var c = by[w && w.col]; if (!c) return; var val = unmask(String(w.value == null ? '' : w.value)).trim(), op = String(w.op || 'contains');
    var num2 = c.kind === 'money' || c.kind === 'num', cmp = num2 ? parseFloat(String(val).replace(/[^\d.-]/g, '')) : val.toLowerCase();
    if (c.kind === 'date'){ var m = val.match(/^(\d{1,2}) ([A-Za-z]{3})[a-z]* (\d{4})$/); if (m) cmp = m[3] + '-' + ('0' + (MON.indexOf(m[2].charAt(0).toUpperCase() + m[2].slice(1, 3).toLowerCase()) + 1)).slice(-2) + '-' + ('0' + m[1]).slice(-2); }
    rows = rows.filter(function(r){ var v = plainVal(c, r), x = num2 ? +v || 0 : String(v).toLowerCase();
      return op === 'is' ? x == cmp : op === 'gt' ? x > cmp : op === 'lt' ? x < cmp : op === 'gte' ? x >= cmp : op === 'lte' ? x <= cmp : String(x).indexOf(cmp) >= 0; });
    said.push(c.label + ' ' + ({ is:'is', gt:'above', lt:'below', gte:'at least', lte:'at most' }[op] || 'contains') + ' "' + val + '"'); });
  var cols = R.cols, total = R.total;
  if (act.group && by[act.group] && !by[act.group].kind || (act.group && by[act.group] && /^(pill|date)$/.test(by[act.group].kind || ''))){ var gc = by[act.group], G = {}, sums = R.cols.filter(function(c){ return c.kind === 'money' || (c.kind === 'num' && c.k !== 'rank'); });
    rows.forEach(function(r){ var k = String(gc.kind === 'date' ? fmtD(plainVal(gc, r)) : plainVal(gc, r)) || '(blank)', a = G[k] = G[k] || { group:k, n:0 }; a.n++; sums.forEach(function(c){ a[c.k] = (a[c.k] || 0) + (+r[c.k] || 0); }); });
    rows = Object.keys(G).map(function(k){ return G[k]; }).sort(function(a, b){ return b.n - a.n; });
    cols = [{ k:'group', label:gc.label, mask:gc.k === 'customer' ? 'C' : gc.k === 'rep' ? 'P' : '' }, { k:'n', label:'Rows', kind:'num' }].concat(sums); total = ['n'].concat(sums.map(function(c){ return c.k; })); by = {}; cols.forEach(function(c){ by[c.k] = c; });
    said.push('grouped by ' + gc.label); }
  if (act.sort && by[act.sort]){ var sc = by[act.sort], dir = act.desc ? -1 : 1; rows.sort(function(a, b){ var x = plainVal(sc, a), y = plainVal(sc, b); return (sc.kind === 'money' || sc.kind === 'num' ? (+x || 0) - (+y || 0) : String(x).localeCompare(String(y))) * dir; }); said.push('sorted by ' + sc.label + (act.desc ? ', largest first' : '')); }
  var lim = Math.round(+act.limit); if (lim > 0 && lim < rows.length){ rows = rows.slice(0, lim); said.push('first ' + lim); }
  return { cols:cols, rows:rows, total:total, note:R.note, summary:(R.summary ? R.summary + '. ' : '') + (said.length ? 'Narrowed: ' + said.join('; ') + '.' : ''), said:said, crumb:R.crumb };
}
function tableFacts(R, title){
  var L = ['Result: ' + title + (R.summary ? ' — ' + maskText(R.summary) : ''), 'Rows in the result: ' + R.rows.length];
  if (R.total) R.cols.forEach(function(c){ if (R.total.indexOf(c.k) >= 0) L.push('Total ' + c.label + ': ' + (c.kind === 'money' ? tA(R.rows.reduce(function(s2, r){ return s2 + (+r[c.k] || 0); }, 0)) : num(R.rows.reduce(function(s2, r){ return s2 + (+r[c.k] || 0); }, 0)))); });
  L.push('Columns: ' + R.cols.map(function(c){ return c.label; }).join(' | '));
  R.rows.slice(0, 25).forEach(function(r){ L.push('- ' + R.cols.map(function(c){ return cellFact(c, r); }).join(' | ')); });
  if (R.rows.length > 25) L.push('(' + (R.rows.length - 25) + ' more rows not listed here; the totals above cover all rows)');
  return L.join('\n');
}
function cardFacts(C, forClient){
  var L = [], see = C.see;
  if (C.kind === 'po'){ L.push('Purchase order ' + tN(C.po) + (forClient ? '' : ', vendor ' + tV(C.head.supplier)) + (C.head.date ? ', dated ' + tD(C.head.date) : '') + (C.sos.length ? ', for sales order ' + C.sos.map(tN).join(', ') : '')); }
  else { L.push('Sales order ' + tN(C.so) + ' for customer ' + tC(C.head.customer) + (C.head.city ? ', site ' + C.head.city : '') + (C.head.date ? ', order date ' + tD(C.head.date) : '') + (C.head.cancelled ? ' (CANCELLED)' : ''));
    if (C.head.po && !forClient) L.push('Purchase orders: ' + C.head.po.label);
    if (C.money) L.push((forClient ? '' : 'Order value before GST ' + tA(C.money.value) + '; collected before GST ' + tA(C.money.collectedExTax) + '; ') + 'balance due with GST ' + tA(C.money.balance)); }
  (C.lines || []).forEach(function(l){ var x = '- Item: ' + num(l.qty) + ' x ' + l.article + '; ' + (forClient ? (l.stageKey === 'po_confirmed' ? 'in production or on order' : 'order being processed') : 'stage: ' + l.stage + (l.po ? '; PO ' + tN(l.po) + (l.poDate ? ' of ' + tD(l.poDate) : '') + (l.supplier ? ' with vendor ' + tV(l.supplier) : '') : '; no PO yet'));
    if (see.deadlines){ if (l.clientDate) x += '; ' + (forClient ? 'date promised to the customer ' : 'client date ') + tD(l.clientDate); if (l.factoryDate) x += '; ' + (forClient ? 'expected ready date ' : 'factory date ') + tD(l.factoryDate); if (l.negotiation && !forClient) x += '; ' + l.negotiation; }
    if (!forClient){ if (l.jobCard) x += '; job card: ' + l.jobCard.stage; if (l.cat) x += '; readiness: ' + (l.cat.packed ? 'packed' : l.cat.c + ' (' + l.cat.label + '), next: ' + (l.cat.next.join(', ') || 'none')); (l.risks || []).forEach(function(r){ x += '; delay risk: ' + maskText(r.text); }); }
    else if (l.cat && l.cat.packed) x += '; packed and ready';
    if (l.spec && l.spec.fabrics.length) x += '; fabric: ' + l.spec.fabrics.join(', '); if (l.spec && l.spec.finishes.length) x += '; finish: ' + l.spec.finishes.join(', ');
    L.push(x); });
  if (!forClient){
    (C.toRaise || []).forEach(function(l){ L.push('- Still to raise a PO: ' + num(l.open) + ' of ' + num(l.qty) + ' ' + l.name); });
    (C.fabric || []).forEach(function(e){ L.push('- Fabric ' + e.name + ' (' + e.qty + ') for ' + e.product + ': ' + e.status); });
    (C.wh || []).forEach(function(a){ L.push('- Packages for ' + a.article + ': ' + a.tagged + ' tagged, ' + a.sent + ' left the factory, ' + a.received + ' at the warehouse'); });
    (C.blocks || []).forEach(function(b){ L.push('- Stock block: ' + b.qty + ' ' + b.article + ' at ' + b.wh + ': ' + b.status); });
    (C.revisions || []).forEach(function(r){ L.push('- SO revision ' + r.id + ': ' + r.status + '. ' + maskText(r.role)); });
  }
  (C.bookings || []).forEach(function(b){ L.push('- ' + b.type + ' booked for ' + tD(b.date) + (b.window ? ' (' + b.window + ')' : '') + ': ' + b.status + (!forClient && b.dd ? '. ' + b.dd.text : '')); });
  if (C.kind === 'so' && see.slots) L.push('Customer site details form: ' + (C.site && C.site.submitted ? 'submitted' : 'not submitted yet'));
  if (!forClient && C.tl) C.tl.slice(-14).forEach(function(e){ L.push('- History ' + tD(e.at) + ': ' + maskText(e.text)); });
  return L.join('\n');
}
function reportMenu(){
  return REPORTS.filter(function(r){ try { return r.can(); } catch(e){ return false; } }).map(function(r){ var cols = r.colsHint;
    if (!cols){ try { var R = r.async ? null : r.build({}); cols = R && R.cols && !R.then ? R.cols.map(function(c){ return c.k + ' (' + c.label + ')'; }).join(', ') : ''; } catch(e){ cols = ''; } r.colsHint = cols || ' '; }
    return '- ' + r.id + ': ' + r.title + '. ' + r.sub + (r.controls ? ' opts: ' + r.controls.filter(function(c){ return c.options; }).map(function(c){ return c.id + ' = ' + c.options.map(function(o){ return o[0]; }).join('|'); }).join('; ') + (r.controls.some(function(c){ return c.type === 'date'; }) ? '; from, to = YYYY-MM-DD with range=custom' : '') : '') + (r.colsHint.trim() ? ' Columns: ' + r.colsHint : ''); }).join('\n');
}
function canEmail(){ var role = (g('state') || {}).role; return can('confirmations') && role !== 'production'; }
function routeSys(){
  return 'You route questions for Order Bridge, a furniture maker\'s order-tracking tool. Reply with ONE JSON object and nothing else.\n'
    + 'Text like [[C1]], [[N2]], [[D3]], [[A4]], [[W5]] stands for a real name, number, date or amount. Copy such placeholders exactly where needed; never invent one and never guess what it stands for.\n'
    + 'Pick one action:\n'
    + '{"action":"order","ref":"<placeholder or words that identify one sales order, PO, job card or customer>"}  for anything about one order\n'
    + '{"action":"report","id":"<report id>","opts":{},"where":[{"col":"<column key>","op":"is|contains|gt|lt|gte|lte","value":"<text, number or placeholder>"}],"group":"<column key or empty>","sort":"<column key or empty>","desc":true,"limit":0}  for lists, counts, totals and planning\n'
    + (canEmail() ? '{"action":"email","ref":"<order placeholder>","about":"<what the email to the customer should say>","tone":"formal|friendly|firm"}  for an email or message draft\n' : '')
    + '{"action":"query","from":"lines|cards","where":[{"col":"<column>","op":"is|not|contains|gt|lt|gte|lte|in|empty|notempty","value":"<text, number, YYYY-MM-DD or placeholder>"}],"group":["<column>"],"agg":[{"fn":"count|sum|avg|min|max","col":"<number or amount column>"}],"select":["<column>"],"sort":"<column>","desc":true,"limit":50}\n'
    + '    for any other question about orders, lines or job cards: counts, lists, totals, "how many", "which", "by site", "pending". Leave out any part you do not need. Every figure is worked out here, not by you.\n'
    + '{"action":"find","text":"<one to three words>"}  to search wording written by people: remarks, clarifications, materials used, fabric names, delay reasons.\n'
    + '{"action":"say","text":"<one or two sentences>"}  only to explain what you can do, or when nothing fits. Never state order facts, numbers or dates in "say".\n'
    + 'Prefer a ready report when one matches the question; use "query" for everything else.\n'
    + 'Reports:\n' + reportMenu() + '\n'
    + schemaFor() + '\n'
    + 'Query examples. "how many job cards issued and how many pending": {"action":"query","from":"lines","where":[{"col":"madeBy","op":"is","value":"MFPL factory"}],"group":["jobCard"]} is wrong (one row per card number); use {"action":"query","from":"lines","where":[{"col":"madeBy","op":"is","value":"MFPL factory"}],"group":["rawMaterial"],"agg":[{"fn":"count"}]} when the question is about raw material, or group by "jobCardStage" for the stage reached, or two queries with where jobCard empty / notempty for issued against not issued.\n'
    + '"orders for a site with fabric pending": {"action":"query","from":"lines","where":[{"col":"site","op":"is","value":"BNG"},{"col":"fabric","op":"in","value":"in transit,tagged not sent,no tag,details missing"}]}\n'
    + '"value by site": {"action":"query","from":"lines","group":["site"],"agg":[{"fn":"count"},{"fn":"sum","col":"soValue"}]}\n'
    + '"lines whose factory date is end of November": {"action":"query","from":"lines","where":[{"col":"factoryDate","op":"gte","value":"2026-11-24"},{"col":"factoryDate","op":"lte","value":"2026-11-30"}]}. "Readiness date" means the factory date.\n'
    + 'A sales order can have several lines, so a count of lines is not a count of orders: to count orders, group by "so" and say in the wording how many groups there are.\n'
    + 'Readiness codes: C0 no job card; C1 raw material confirmed and fabric in; C2 raw material confirmed, fabric pending; C3 raw material not confirmed, fabric pending; C4 raw material not confirmed, fabric in.\n'
    + 'Today is ' + today() + '. The user is in the ' + ((g('ROLES') || {})[(g('state') || {}).role] || {}).label + ' team.';
}
var WRITE_SYS = 'You write short, plain answers for staff of a furniture company, using ONLY the facts given. Text like [[C1]], [[N2]], [[D3]], [[A4]] stands for a real name, number, date or amount: copy the placeholders you need exactly, and never write a date, amount or long number that is not a placeholder. Do no arithmetic; every total you may quote is given. If the facts do not answer the question, say so in one sentence. No greeting, no headings, at most 120 words.';
var EMAIL_SYS = 'You draft an email from a furniture company to its customer, using ONLY the facts given. Reply with ONE JSON object: {"subject":"...","body":"..."}. Text like [[C1]], [[N2]], [[D3]], [[A4]] stands for a real name, number, date or amount: copy the placeholders you need exactly, and never write a date, amount or long number that is not a placeholder. Never mention vendors, purchase orders, costs, job cards, readiness codes or staff names. Start the body with "Dear [[C1]]," using the customer placeholder from the facts, and end with "Regards," followed by the sender placeholder. Keep it under 160 words, plain text with blank lines between paragraphs.';
function answerCard(text, how, used, warns){
  return '<section class="card ans"><h3>Answer</h3>' + warns.map(function(w){ return '<p class="err" style="margin:0 0 6px">' + esc(w) + '</p>'; }).join('') + '<div class="anstext">' + esc(text) + '</div>'
    + '<p class="sub" style="margin:8px 0 0">' + esc(how) + (used ? ' · worded by ' + esc(used.label || used.provider) : '') + '. The table below is the source; the wording can be wrong, the table is not.</p></section>';
}
function fail(e){ var h = '<div class="card"><p class="err" style="margin:0">' + esc(e.message || String(e)) + '</p></div>'; out.innerHTML = h + (cur ? renderCard(cur) : reportList()); }
function askAI(question){
  var tk = ++seq, q = String(question || '').trim(); if (!q) return;
  out.innerHTML = '<div class="card"><p class="note" style="margin:0">Thinking… (the question goes to the AI with names, amounts and phone numbers replaced by placeholders)</p></div>';
  var ctx = AI.last ? '\nPrevious step, for follow-up questions: ' + JSON.stringify(AI.last) : '', open = cur ? '\nThe user is looking at ' + (cur.kind === 'so' ? 'sales order ' + tN(cur.so) : 'PO ' + tN(cur.po)) + '.' : curRep ? '\nThe user is looking at report "' + curRep.id + '".' : '';
  var mq = maskText(q);
  askModel(routeSys(), 'Question: ' + mq + open + ctx, true, q, '').then(function(r){ if (tk !== seq) return;
    var act = parseJson(r.text); AI.last = { action:act.action, id:act.id, ref:act.ref, opts:act.opts, where:act.where, group:act.group, sort:act.sort, desc:act.desc, limit:act.limit };
    if (act.action === 'say') { out.innerHTML = answerCard(unmask(act.text), 'No look-up was run', r, leak(act.text) ? ['This reply contains a figure or date that did not come from Order Bridge. Do not rely on it.'] : []) + reportList(); cur = null; curRep = null; return; }
    if (act.action === 'email'){ if (!canEmail()) throw new Error('Email drafts are not available to your team.'); var ref = find(unmask(String(act.ref || '')) || (cur ? cur.so || cur.po : '')); if (!ref.so && !ref.po) return pickFor(ref, q); if (ref.po){ var cp = buildPo(ref.po); if (!cp || !cp.sos.length) throw new Error('That PO is not tied to a sales order, so there is no customer to write to.'); ref = { so:cp.sos[0] }; } show(ref); return draftEmail(unmask(String(act.about || q)), act.tone || 'formal'); }
    if (act.action === 'order'){ var rf = find(unmask(String(act.ref || '')) || (cur ? cur.so || cur.po : '')); if (!rf.so && !rf.po) return pickFor(rf, q);
      show(rf); var C = cur, body = out.innerHTML; out.insertAdjacentHTML('afterbegin', '<div class="card" id="wait"><p class="note" style="margin:0">Wording the answer…</p></div>');
      return askModel(WRITE_SYS, 'Question: ' + mq + '\n\nFacts:\n' + cardFacts(C, false), false, '', '').then(function(w){ if (tk !== seq || cur !== C) return; var warns = []; var txt = unmask(w.text, warns); if (leak(w.text)) warns.push('This answer contains a figure or date that did not come from Order Bridge. Check it against the order page below.');
        out.innerHTML = answerCard(txt, 'Looked up ' + (C.kind === 'so' ? 'SO ' + C.so : 'PO ' + C.po), w, warns) + body; }); }
    if (act.action === 'query' || act.action === 'find'){
      var R = act.action === 'find' ? findText(unmask(String(act.text || q))) : runQuery(act);
      var how = act.action === 'find' ? 'Searched the wording people have written' : 'Queried ' + (R.table === 'cards' ? 'job cards' : 'order lines') + (R.said.length ? ', ' + R.said.join('; ') : '');
      paintQuery(R, how, '<div class="card" id="wait"><p class="note" style="margin:0">Wording the answer…</p></div>'); var mine0 = curData;
      return askModel(WRITE_SYS, 'Question: ' + mq + '\n\nFacts:\n' + tableFacts(R, how), false, '', how.slice(0, 110)).then(function(w){ if (tk !== seq || curData !== mine0) return; var warns = []; var txt = unmask(w.text, warns); if (leak(w.text)) warns.push('This answer contains a figure or date that did not come from Order Bridge. Check it against the table below.');
        var el = document.getElementById('wait'); if (el) el.outerHTML = answerCard(txt, how, w, warns); });
    }
    if (act.action === 'report'){ var rp = repById(act.id); if (!rp || !rp.can()) throw new Error('That needs a report your team does not have.');
      var o = {}; (rp.controls || []).forEach(function(c){ var v = act.opts && act.opts[c.id]; if (v == null) return; v = unmask(String(v)); if (c.options ? c.options.some(function(x){ return x[0] === v; }) : /^\d{4}-\d\d-\d\d$/.test(v)) o[c.id] = v; });
      return Promise.resolve(rp.build(o)).then(function(R){ if (tk !== seq) return; var R2 = refine(R, act, rp.title), how = 'Ran the report "' + rp.title + '"' + (R2.said.length ? ', ' + R2.said.join('; ') : '');
        paintReport(rp, rp.id, o, R2, '<div class="card" id="wait"><p class="note" style="margin:0">Wording the answer…</p></div>'); var mine = curData;
        return askModel(WRITE_SYS, 'Question: ' + mq + '\n\nFacts:\n' + tableFacts(R2, rp.title), false, '', '').then(function(w){ if (tk !== seq || curData !== mine) return; var warns = []; var txt = unmask(w.text, warns); if (leak(w.text)) warns.push('This answer contains a figure or date that did not come from Order Bridge. Check it against the table below.');
          var el = document.getElementById('wait'); if (el) el.outerHTML = answerCard(txt, how, w, warns); }); }); }
    throw new Error('The AI did not pick a look-up. Try wording the question differently, or open a report.');
  }).catch(function(e){ if (tk !== seq) return; var el = document.getElementById('wait'); if (el){ el.outerHTML = '<div class="card"><p class="err" style="margin:0">' + esc(e.message) + ' The page below is still correct.</p></div>'; return; } fail(e); });
}
function pickFor(r, q){ if (r.hits && r.hits.length){ cur = null; out.innerHTML = '<div class="card"><h3>Which order do you mean?</h3><ul class="plain">' + r.hits.slice(0, 30).map(function(x){ return '<li><button class="link" type="button" data-' + (x.so ? 'so' : 'po') + '="' + esc(x.so || x.po) + '">' + esc(x.label) + '</button> <span class="sub">' + esc(x.sub) + '</span></li>'; }).join('') + '</ul><p class="note">Open the order, then ask again from its page.</p></div>'; return; } throw new Error('I could not tell which order you mean. Type the SO or PO number, then ask.'); }
function draftEmail(about, tone){
  var C = cur; if (!C || C.kind !== 'so' || !canEmail()) return; var tk = ++seq, box = document.getElementById('mailbox'); if (!box) return;
  box.innerHTML = '<p class="note" style="margin:0">Writing the draft…</p>';
  var me = tok('P', 'me|' + P.user().name, P.user().name || 'Magari Furniture'), facts = cardFacts(C, true);
  askModel(EMAIL_SYS, 'What the email should say: ' + maskText(about) + '\nTone: ' + (/^(formal|friendly|firm)$/.test(tone) ? tone : 'formal') + '\nSender placeholder: ' + me + '\n\nFacts:\n' + facts, true, 'Email draft: ' + about, 'email SO ' + C.so).then(function(r){ if (tk !== seq || cur !== C) return;
    var j = parseJson(r.text), warns = [], sub = unmask(j.subject, warns), body = unmask(j.body, warns); if (leak(j.subject) || leak(j.body)) warns.push('The draft contains a figure or date that did not come from Order Bridge. Check every number and date before sending.');
    box.innerHTML = warns.filter(function(w, i){ return warns.indexOf(w) === i; }).map(function(w){ return '<p class="err" style="margin:0 0 6px">' + esc(w) + '</p>'; }).join('')
      + '<label class="ctl">Subject<input type="text" id="mailSub" value="' + esc(sub) + '" style="width:100%"></label><label class="ctl" style="display:block;margin-top:8px">Email<textarea id="mailBody" rows="12" style="width:100%">' + esc(body) + '</textarea></label>'
      + '<div class="row" style="margin-top:8px"><button type="button" id="mailCopy" class="primary">Copy email</button><button type="button" id="mailAgain">Write it again</button><span class="sub">Worded by ' + esc(r.label || r.provider) + '. Nothing is sent from here.</span></div>'
      + '<details style="margin-top:8px"><summary class="sub">Facts the draft was written from</summary><pre class="facts">' + esc(unmask(facts)) + '</pre></details>';
  }).catch(function(e){ if (tk !== seq) return; box.innerHTML = '<p class="err" style="margin:0">' + esc(e.message) + '</p>'; });
}
function mailForm(){ return '<section class="card"><h3>Email to the customer</h3><div id="mailbox"><label class="ctl" style="display:block">What should it say?<textarea id="mailAbout" rows="2" style="width:100%" placeholder="For example: update on the delivery date, and ask them to fill in the site details form"></textarea></label><div class="row" style="margin-top:8px"><label class="ctl">Tone <select id="mailTone"><option value="formal">Formal</option><option value="friendly">Friendly</option><option value="firm">Firm</option></select></label><button type="button" id="mailGo" class="primary">Draft the email</button><span class="sub">The customer\'s name and all amounts are hidden from the AI and filled in here.</span></div></div></section>'; }

// ------------------------------------------------------------------ settings (admins): keys, order, limits, question log
function settings(msg){
  cur = null; curRep = null; var tk = ++seq; out.innerHTML = '<div class="card"><p class="note" style="margin:0">Loading…</p></div>';
  api('/api/assistant/config').then(function(S){ if (tk === seq) paintSettings(S, msg); }).catch(function(e){ if (tk === seq) home({ err:true, text:e.message }); });
}
function paintSettings(S, msg){
  out.innerHTML = (msg ? '<div class="card"><p class="' + (msg.err ? 'err' : 'note') + '" style="margin:0">' + esc(msg.text) + '</p></div>' : '')
    + '<section class="card"><div class="row"><div class="grow"><h2>AI settings</h2><div class="sub">' + (S.ready ? 'AI questions are on. ' : 'No working key yet, so AI questions are off. Order pages and reports work without one. ') + S.usedToday + ' of ' + S.perDay + ' questions used today.</div></div><button type="button" id="btnHome">Back</button></div>'
    + '<p class="note" style="margin:8px 0 0">Models are tried from the top. A model that hits its free limit rests until the limit resets, and the next one takes over. Keys are stored on the server and never shown again; only the last four characters are.</p></section>'
    + S.providers.map(function(p, i){ return '<section class="card" data-prov="' + p.id + '"><div class="row"><div class="grow"><h3 style="margin:0">' + (i + 1) + '. ' + esc(p.label) + '</h3></div>' + (p.hasKey ? pill('Key ends ' + p.keyEnd, 'good') : pill('No key', 'warn')) + (i ? '<button type="button" data-set="first">Try first</button>' : '') + '</div>'
      + '<div class="kv"><label class="ctl">' + (p.hasKey ? 'Replace the key' : 'Paste the key') + '<input type="password" data-f="key" autocomplete="off" style="width:100%"></label>' + (p.needsUrl ? '<label class="ctl">Service address (https://…/v1)<input type="text" data-f="url" value="' + esc(p.url) + '" style="width:100%"></label>' : '')
      + '<label class="ctl">Models, in order (comma separated)<input type="text" data-f="models" value="' + esc(p.models.join(', ')) + '" style="width:100%"></label><label class="ctl"><input type="checkbox" data-f="on"' + (p.on ? ' checked' : '') + '> Use this service</label></div>'
      + '<div class="row" style="margin-top:8px"><button type="button" class="primary" data-set="save">Save</button><button type="button" data-set="test"' + (p.hasKey ? '' : ' disabled') + '>Test</button>' + (p.hasKey ? '<button type="button" data-set="remove">Forget the key</button>' : '') + '<span class="sub" data-msg></span></div>'
      + (p.rows.length ? '<table style="margin-top:8px"><thead><tr><th>Model</th><th class="num">Answered today</th><th class="num">Failed today</th><th>Resting</th></tr></thead><tbody>' + p.rows.map(function(r){ return '<tr><td>' + esc(r.model) + '</td><td class="num">' + r.ok + '</td><td class="num">' + r.fail + '</td><td>' + (r.resting ? esc(r.resting) + ' until ' + esc(new Date(r.until).toLocaleString('en-IN', { day:'numeric', month:'short', hour:'2-digit', minute:'2-digit' })) : '') + '</td></tr>'; }).join('') + '</tbody></table>' : '') + '</section>'; }).join('')
    + '<section class="card"><h3>Limits</h3><div class="row"><label class="ctl">AI calls per person per day <input type="number" id="limUser" min="1" value="' + S.perUser + '" style="width:90px"></label><label class="ctl">For the whole team per day <input type="number" id="limDay" min="1" value="' + S.perDay + '" style="width:100px"></label><button type="button" id="limSave">Save limits</button><button type="button" id="restClear">Stop resting all models now</button></div><p class="sub" style="margin:6px 0 0">One question usually takes two AI calls: one to choose the look-up, one to word the answer.</p></section>'
    + '<section class="card"><div class="row"><div class="grow"><h3 style="margin:0">Last ' + S.log.length + ' questions</h3></div>' + (S.log.length ? '<button type="button" id="logClear">Clear the list</button>' : '') + '</div>' + (S.log.length ? '<div class="scroll"><table><thead><tr><th>When</th><th>Who</th><th>Question</th><th>Model</th><th>Result</th></tr></thead><tbody>' + S.log.map(function(l){ return '<tr><td style="white-space:nowrap">' + esc(new Date(l.at).toLocaleString('en-IN', { day:'numeric', month:'short', hour:'2-digit', minute:'2-digit' })) + '</td><td>' + esc(l.by) + '<div class="sub">' + esc(l.role) + '</div></td><td>' + esc(l.q) + (l.did ? '<div class="sub">' + esc(l.did) + '</div>' : '') + '</td><td>' + esc(l.model) + '</td><td>' + (l.ok ? 'Answered' : '<span class="err">' + esc(l.err || 'Failed') + '</span>' + (l.detail ? '<div class="sub">' + esc(l.detail) + '</div>' : '')) + '</td></tr>'; }).join('') + '</tbody></table></div>' : '<p class="note" style="margin:6px 0 0">No questions yet.</p>') + '</section>';
  P.wide(true); wide = true; var bw = document.getElementById('btnWide'); bw.textContent = 'Narrower'; bw.setAttribute('aria-pressed', 'true');
}
function settingsClick(t){
  var post = function(body, okText){ return api('/api/assistant/config', { body:body }).then(function(S){ refreshAI(); paintSettings(S, okText ? { text:okText } : null); }, function(e){ settings({ err:true, text:e.message }); }); };
  if (t.id === 'limSave') return post({ action:'limits', perUser:document.getElementById('limUser').value, perDay:document.getElementById('limDay').value }, 'Limits saved.'), true;
  if (t.id === 'restClear') return post({ action:'clearRest' }, 'All models can be tried again now.'), true;
  if (t.id === 'logClear') return post({ action:'clearLog' }, 'Question list cleared.'), true;
  var sec = t.closest('[data-prov]'); if (!sec || !t.dataset.set) return false; var id = sec.dataset.prov, f = function(n){ return sec.querySelector('[data-f="' + n + '"]'); };
  if (t.dataset.set === 'save'){ var b = { action:'save', provider:id, key:f('key').value, models:f('models').value.split(',').map(function(x){ return x.trim(); }).filter(Boolean), on:f('on').checked }; if (f('url')) b.url = f('url').value; post(b, 'Saved.'); }
  else if (t.dataset.set === 'remove') post({ action:'remove', provider:id }, 'Key forgotten.');
  else if (t.dataset.set === 'first'){ var ord = [id]; [].forEach.call(out.querySelectorAll('[data-prov]'), function(x){ if (x.dataset.prov !== id) ord.push(x.dataset.prov); }); post({ action:'order', order:ord }, 'Order changed.'); }
  else if (t.dataset.set === 'test'){ var m = sec.querySelector('[data-msg]'); m.textContent = 'Testing…'; api('/api/assistant/config', { body:{ action:'test', provider:id } }).then(function(r){ m.textContent = r.error || (r.models || []).map(function(x){ return x.model + ': ' + x.msg; }).join(' · ') || 'No model to test'; m.className = 'sub' + (r.ok ? '' : ' err'); }, function(e){ m.textContent = e.message; m.className = 'sub err'; }); }
  return true;
}
function refreshAI(){ return api('/api/assistant/ask').then(function(r){ AI.ready = !!(r && r.ready); AI.checked = true; paintAsk(); }, function(){ AI.ready = false; AI.checked = true; paintAsk(); }); }
function paintAsk(){ qEl.placeholder = AI.ready ? 'Ask a question, or type an SO, PO, job card or customer' : 'SO number, PO number, job card or customer name'; var b = document.getElementById('btnSet'); if (b) b.style.display = P.user().ownRole === 'admin' ? '' : 'none'; }
function isQuestion(q){ return /\?/.test(q) || q.trim().split(/\s+/).length >= 4; }

// ------------------------------------------------------------------ page
var cur = null, recent = [], wide = false;
// Back: every view is remembered as it looked, so returning to a list of results never runs the question again.
var HIST = [];
function paintBack(){ var b = document.getElementById('btnBack'); if (b) b.style.display = HIST.length ? '' : 'none'; }
function pushHist(){
  var html = out.innerHTML; if (!html.trim()) return;
  var w = document.createElement('div'); w.innerHTML = html; var pend = w.querySelector('#wait'); if (pend) pend.remove();   // never bring back a half-finished answer
  HIST.push({ html:w.innerHTML, cur:cur, curRep:curRep, curData:curData, q:qEl.value, scroll:out.scrollTop });
  if (HIST.length > 12) HIST.shift();
  paintBack();
}
function back(){
  var h = HIST.pop(); if (!h) return;
  seq++;   // drop anything still being worded for the view we are leaving
  out.innerHTML = h.html; cur = h.cur; curRep = h.curRep; curData = h.curData; qEl.value = h.q; out.scrollTop = h.scroll;
  paintBack(); footData();
}
function home(msg){
  cur = null;
  out.innerHTML = (msg ? '<div class="card"><p class="' + (msg.err ? 'err' : 'note') + '" style="margin:0">' + esc(msg.text) + '</p></div>' : '')
    + '<div class="card"><h2>' + (AI.ready ? 'Ask, or find an order' : 'Find an order') + '</h2><p class="note" style="margin:6px 0 0">Type a sales order or PO number (the last few digits are enough), a job card number, or part of a customer name. You get the order on one page: POs, dates, job card stage, fabric, packages, dispatch and history.</p>' + (AI.ready ? '<p class="note" style="margin:6px 0 0">Or ask in your own words, for example "how many job cards are pending by site?", "which lines have fabric pending in BNG?" or "draft a delay email for SO 0128". Every figure is worked out from Order Bridge\u2019s own records; the AI only chooses what to look up and words the answer.</p>' : '') + '</div>'
    + reportList()
    + (recent.length ? '<div class="card"><h3>Looked at in this session</h3><ul class="plain">' + recent.map(function(r){ return '<li><button class="link" type="button" data-' + (r.so ? 'so' : 'po') + '="' + esc(r.so || r.po) + '">' + esc((r.so ? 'SO ' : 'PO ') + (r.so || r.po)) + '</button> <span class="sub">' + esc(r.sub) + '</span></li>'; }).join('') + '</ul></div>' : '');
}
function reportList(){
  var av = REPORTS.filter(function(r){ try { return r.can(); } catch(e){ return false; } }); if (!av.length) return '';
  return '<div class="card"><h3>Reports</h3><ul class="plain">' + av.map(function(r){ return '<li><button class="link" type="button" data-report="' + r.id + '">' + esc(r.title) + '</button> <span class="pill">' + esc(r.team) + '</span><div class="sub">' + esc(r.sub) + '</div></li>'; }).join('') + '</ul></div>';
}
function show(ref){
  var C = ref.so ? buildSo(ref.so) : buildPo(ref.po);
  if (!C) return home({ err:true, text:'Nothing found for ' + (ref.so || ref.po) + '.' });
  cur = C; curRep = null; curData = null; out.innerHTML = renderCard(C); out.scrollTop = 0;
  var key = ref.so || ref.po; recent = recent.filter(function(r){ return (r.so || r.po) !== key; });
  recent.unshift({ so:ref.so, po:ref.po, sub:ref.so ? C.head.customer : C.head.supplier }); recent = recent.slice(0, 8);
  footData();
}
function run(q){
  if (!P.can()) return home({ err:true, text:'The Assistant is not switched on for your team.' });
  if (AI.ready && isQuestion(String(q || ''))) return askAI(q);
  var r; try { r = find(q); } catch(e){ return home({ err:true, text:'Could not search: ' + e.message }); }
  if (r.none) return home();
  if (r.so || r.po){ try { return show(r); } catch(e){ return home({ err:true, text:'Could not build the order page: ' + e.message }); } }
  if (!r.hits.length && AI.ready) return askAI(q);
  if (!r.hits.length) return home({ err:true, text:'Nothing found for "' + r.q + '". Check the number, or try part of the customer name.' });
  cur = null;
  out.innerHTML = '<div class="card"><h3>' + r.hits.length + ' matches for "' + esc(r.q) + '"' + (r.hits.length > 40 ? ' (first 40 shown)' : '') + '</h3><ul class="plain">' + r.hits.slice(0, 40).map(function(x){ return '<li><button class="link" type="button" data-' + (x.so ? 'so' : 'po') + '="' + esc(x.so || x.po) + '">' + esc(x.label) + '</button> <span class="sub">' + esc(x.sub) + '</span></li>'; }).join('') + '</ul></div>';
}
document.getElementById('f').addEventListener('submit', function(e){ e.preventDefault(); pushHist(); run(qEl.value); });
out.addEventListener('click', function(e){
  var t = e.target.closest('button'); if (!t) return;
  if (t.dataset.so || t.dataset.po || t.dataset.report || t.dataset.drill != null || t.id === 'btnHome' || t.id === 'btnUp') pushHist();
  if (t.dataset.so){ qEl.value = t.dataset.so; return show({ so:t.dataset.so }); }
  if (t.dataset.po){ qEl.value = t.dataset.po; return show({ po:t.dataset.po }); }
  if (t.id === 'mailGo'){ var ab = document.getElementById('mailAbout').value.trim(); if (!ab){ document.getElementById('mailAbout').focus(); return; } return draftEmail(ab, document.getElementById('mailTone').value); }
  if (t.id === 'mailAgain' && cur){ var c0 = cur; show({ so:c0.so }); var mb = document.getElementById('mailbox'); if (mb) mb.scrollIntoView(); return; }
  if (t.id === 'mailCopy'){ var tx = 'Subject: ' + document.getElementById('mailSub').value + '\n\n' + document.getElementById('mailBody').value, dn = function(){ t.textContent = 'Copied'; setTimeout(function(){ t.textContent = 'Copy email'; }, 1500); }; if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(tx).then(dn, function(){ fallbackCopy(tx); dn(); }); else { fallbackCopy(tx); dn(); } return; }
  if (settingsClick(t)) return;
  if (t.dataset.report) return showReport(t.dataset.report, {});
  if (t.dataset.drill != null && curRep) return showReport(curRep.id, Object.assign({}, curRep.opts, { drill:t.dataset.drill }));
  if (t.id === 'btnUp' && curRep){ var o2 = Object.assign({}, curRep.opts); delete o2.drill; return showReport(curRep.id, o2); }
  if (t.id === 'btnHome') return home();
  if (t.id === 'btnCsv' && curRep && curData) return download('order-bridge-' + curRep.id + (curData.crumb != null ? '-' + String(curData.crumb).replace(/[^A-Za-z0-9]+/g, '-').slice(0, 30) : '') + '-' + today() + '.csv', csvOf(curData));
  if (t.dataset.line){ P.nav({ module:'confirmations', openOrderId:t.dataset.line }); return; }
  if (t.id === 'btnCopy' && cur){ var txt = textOf(cur), done = function(){ t.textContent = 'Copied'; setTimeout(function(){ t.textContent = 'Copy as text'; }, 1500); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(txt).then(done, function(){ fallbackCopy(txt); done(); }); else { fallbackCopy(txt); done(); } }
});
function fallbackCopy(txt){ var ta = document.createElement('textarea'); ta.value = txt; document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); } catch(e){} ta.remove(); }
out.addEventListener('change', function(e){ var c = e.target.dataset && e.target.dataset.ctl; if (!c || !curRep) return; var o = Object.assign({}, curRep.opts); o[c] = e.target.value; delete o.drill; showReport(curRep.id, o); });
document.getElementById('btnWide').addEventListener('click', function(){ wide = !wide; P.wide(wide); this.textContent = wide ? 'Narrower' : 'Wider'; this.setAttribute('aria-pressed', wide ? 'true' : 'false'); });
document.getElementById('btnBack').addEventListener('click', back);
document.getElementById('btnClose').addEventListener('click', function(){ P.close(); });
document.getElementById('btnSet').addEventListener('click', function(){ settings(); });
document.addEventListener('keydown', function(e){ if (e.key === 'Escape') P.close(); });
P.onOpen = function(q){ if (q){ pushHist(); qEl.value = q; run(q); } else qEl.focus(); };
window.__asst = { HIST:function(){ return HIST; }, back:back, runQuery:runQuery, findText:findText, lineRows:lineRows, cardRows:cardRows, colsFor:colsFor, schemaFor:schemaFor, find:find, buildSo:buildSo, buildPo:buildPo, textOf:textOf, REPORTS:REPORTS, csvOf:csvOf, maskText:maskText, unmask:unmask, leak:leak, cardFacts:cardFacts, tableFacts:tableFacts, refine:refine, MK:MK, AI:AI, routeSys:routeSys };   // for tests
paintAsk(); var hadQ = !!P.pending;
if (P.pending){ var q0 = P.pending; P.pending = null; qEl.value = q0; run(q0); } else { home(); qEl.focus(); }
refreshAI().then(function(){ if (!hadQ && !cur && !curRep && out.querySelector('h2') && /Find an order/.test(out.querySelector('h2').textContent)) home(); });
})();

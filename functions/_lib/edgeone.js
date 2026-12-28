// EdgeOne usage (28 Dec 2026, JK): how much of the month's processor time and requests the site has used, read from
// EdgeOne's own billing figures, so admins see the limit coming. On 23 Dec the free plan's processor time ran out and
// EdgeOne switched the site's functions off.
//
//   cfg_eo   (AUTH)     -> { id, key, zone, host, plan:'free'|'pro', start, ends, setBy, setAt }   the key never goes to the page
//   eo_usage (APP_DATA) -> { at, tried, err, gran, points:[[unix seconds, ms, requests], …] }      last good reading, 31 days
//
// The key only needs one read permission: teo:DescribeBillingData.
import { getJSON, putJSON } from './kv.js';
import { sha256, hmac } from './store.js';

export const PLANS = {
  free: { name: 'Free', cpu: 3e6, req: 3e6 },    // over the limit: EdgeOne switches the functions off until the next month
  pro: { name: 'Pro', cpu: 10e6, req: 10e6 },    // over the limit: extra use is billed
};
const DEFAULTS = { zone: '*', plan: 'pro', start: '2026-12-23T12:10:00.000Z', ends: '2027-01-23T12:09:59.000Z' };
const HOSTS = ['teo.intl.tencentcloudapi.com', 'teo.tencentcloudapi.com'];
const FRESH_MS = 60 * 60e3, RETRY_MS = 10 * 60e3, HOUR = 3600e3;
const enc = new TextEncoder();
const hex = b => Array.from(b, x => x.toString(16).padStart(2, '0')).join('');

export const loadEo = async () => Object.assign({}, DEFAULTS, (await getJSON(AUTH, 'cfg_eo')) || {});
export const saveEo = cfg => putJSON(AUTH, 'cfg_eo', cfg);

// Tencent Cloud API 3.0 signature (TC3-HMAC-SHA256)
export function sign(cfg, host, action, payload, ts) {
  const day = new Date(ts * 1000).toISOString().slice(0, 10), scope = `${day}/teo/tc3_request`, signed = 'content-type;host;x-tc-action';
  const canon = `POST\n/\n\ncontent-type:application/json; charset=utf-8\nhost:${host}\nx-tc-action:${action.toLowerCase()}\n\n${signed}\n${hex(sha256(enc.encode(payload)))}`;
  const text = `TC3-HMAC-SHA256\n${ts}\n${scope}\n${hex(sha256(enc.encode(canon)))}`;
  const k = ['teo', 'tc3_request'].reduce((a, s) => hmac(a, enc.encode(s)), hmac(enc.encode('TC3' + cfg.key), enc.encode(day)));
  return `TC3-HMAC-SHA256 Credential=${cfg.id}/${scope}, SignedHeaders=${signed}, Signature=${hex(hmac(k, enc.encode(text)))}`;
}
async function call(cfg, host, action, params) {
  const payload = JSON.stringify(params), ts = Math.floor(Date.now() / 1000);
  const r = await fetch('https://' + host, { method: 'POST', body: payload, headers: { 'content-type': 'application/json; charset=utf-8', Authorization: sign(cfg, host, action, payload, ts),
    'X-TC-Action': action, 'X-TC-Version': '2022-09-01', 'X-TC-Timestamp': String(ts) } });
  let j; try { j = JSON.parse(await r.text()); } catch (e) { throw new Error(`EdgeOne answered ${r.status} without figures`); }
  const res = (j && j.Response) || {};
  if (res.Error) { const e = new Error(res.Error.Message || res.Error.Code); e.code = String(res.Error.Code || ''); throw e; }
  return res;
}
const iso = ms => new Date(ms).toISOString().slice(0, 19) + 'Z';
async function metric(cfg, host, name, from, to, gran) {
  const r = await call(cfg, host, 'DescribeBillingData', { StartTime: iso(from), EndTime: iso(to), ZoneIds: [cfg.zone || '*'], MetricName: name, Interval: gran });
  return (r.Data || []).map(p => [Math.floor(Date.parse(p.Time) / 1000), +p.Value || 0]).filter(p => p[0] > 0);
}
// Hourly figures for the last 31 days (the most one call allows); some accounts only answer by day, so that is tried next.
async function read(cfg, host) {
  const to = Math.floor(Date.now() / HOUR) * HOUR, from = to - 31 * 864e5;   // a plan month can have 31 days
  let err = null;
  for (const gran of ['hour', 'day']) {
    try {
      const [cpu, req] = await Promise.all([metric(cfg, host, 'edgefunction_cpu_time', from, to, gran), metric(cfg, host, 'edgefunction_request', from, to, gran)]);
      const m = new Map(); cpu.forEach(([t, v]) => { const x = m.get(t) || [0, 0]; x[0] += v; m.set(t, x); }); req.forEach(([t, v]) => { const x = m.get(t) || [0, 0]; x[1] += v; m.set(t, x); });
      const points = [...m].filter(([, x]) => x[0] || x[1]).sort((a, b) => a[0] - b[0]).map(([t, x]) => [t, Math.round(x[0]), Math.round(x[1])]);
      if (points.some(p => p[1] > 0)) return { gran, points };   // nothing at all for a month can’t be right: this very call is counted
    } catch (e) { err = e; if (/^(AuthFailure|UnauthorizedOperation)/.test(e.code || '')) throw e; }
  }
  throw err || new Error('EdgeOne sent no usage figures for the last 31 days');
}
const plain = e => /SecretIdNotFound|InvalidSecretId/.test(e.code || '') ? 'EdgeOne does not recognise the SecretId. Check that it was copied in full and is switched on.'
  : /SignatureFailure/.test(e.code || '') ? 'EdgeOne rejected the SecretKey. Copy it again in full.'
  : /UnauthorizedOperation|AuthFailure/.test(e.code || '') ? 'The key is not allowed to read usage. Its policy needs teo:DescribeBillingData.'
  : 'Could not read the usage from EdgeOne: ' + String(e.message || e).slice(0, 200);

// The start and end of the plan month that `now` falls in, counted from the day the plan started.
export function cycleOf(start, now) {
  const s = new Date(start);
  const at = n => { const y = s.getUTCFullYear(), m = s.getUTCMonth() + n, last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate(); return Date.UTC(y, m, Math.min(s.getUTCDate(), last), s.getUTCHours(), s.getUTCMinutes(), s.getUTCSeconds()); };
  const d = new Date(now); let n = Math.max(0, (d.getUTCFullYear() - s.getUTCFullYear()) * 12 + d.getUTCMonth() - s.getUTCMonth() + 1);
  while (n > 0 && at(n) > now) n--;
  return { from: at(n), to: at(n + 1) };
}
// Figures for the page. Reads EdgeOne at most once an hour (force: once every 2 minutes).
export async function usageStatus(force) {
  const cfg = await loadEo(), now = Date.now();
  let u = (await getJSON(APP_DATA, 'eo_usage').catch(() => null)) || {};
  const age = now - Date.parse(u.at || 0), tried = now - Date.parse(u.tried || 0);
  if (cfg.id && cfg.key && (force ? tried > 120e3 : age > FRESH_MS && tried > RETRY_MS)) {
    u.tried = new Date(now).toISOString();
    try {
      let got = null, err = null;
      for (const h of cfg.host ? [cfg.host] : HOSTS) { try { got = await read(cfg, h); if (cfg.host !== h) { cfg.host = h; await saveEo(cfg); } break; } catch (e) { err = err || e; } }
      if (!got) throw err;
      u = Object.assign({ at: u.tried, tried: u.tried, err: '' }, got);
    } catch (e) { u.err = plain(e); }
    await putJSON(APP_DATA, 'eo_usage', u);
  }
  const P = PLANS[cfg.plan] || PLANS.free, cyc = cycleOf(cfg.start, now), pts = cfg.id && u.points ? u.points : [];
  const slot = u.gran === 'day' ? 864e5 : HOUR, inCyc = pts.filter(p => p[0] * 1000 + slot > cyc.from);
  const days = {}; pts.forEach(p => { const d = new Date(p[0] * 1000 + 5.5 * HOUR).toISOString().slice(0, 10), x = days[d] = days[d] || [0, 0]; x[0] += p[1]; x[1] += p[2]; });   // days in India time
  return { on: !!(cfg.id && cfg.key), idEnd: cfg.id ? cfg.id.slice(-4) : '', setBy: cfg.setBy || '', setAt: cfg.setAt || '', zone: cfg.zone, plan: cfg.plan, start: cfg.start, ends: cfg.ends || '',
    limit: { cpu: P.cpu, req: P.req }, from: new Date(cyc.from).toISOString(), to: new Date(cyc.to).toISOString(), at: u.at || '', err: cfg.id ? u.err || '' : '',
    used: { cpu: inCyc.reduce((a, p) => a + p[1], 0), req: inCyc.reduce((a, p) => a + p[2], 0) }, days };
}

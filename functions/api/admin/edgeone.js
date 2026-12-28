// GET  /api/admin/edgeone[?fresh=1]  (admin) -> EdgeOne usage this plan month (see functions/_lib/edgeone.js)
// POST /api/admin/edgeone            (admin)
//   { action:'key', id, key }             save the read-only key and read the figures
//   { action:'remove' }                   forget the key
//   { action:'plan', plan, start, ends }  which plan the site is on and when its month started
import { requireRole } from '../../_lib/session.js';
import { json, errorJson, bearerToken, readJsonBody } from '../../_lib/http.js';
import { putJSON } from '../../_lib/kv.js';
import { PLANS, loadEo, saveEo, usageStatus } from '../../_lib/edgeone.js';

export async function onRequestGet({ request }) {
  const auth = await requireRole(AUTH, bearerToken(request), ['admin']);
  if (!auth.ok) return errorJson(auth.error, auth.status);
  return json(await usageStatus(new URL(request.url).searchParams.get('fresh') === '1'));
}
export async function onRequestPost({ request }) {
  const auth = await requireRole(AUTH, bearerToken(request), ['admin']);
  if (!auth.ok) return errorJson(auth.error, auth.status);
  let b; try { b = await readJsonBody(request); } catch (e) { return errorJson(e.message, 400); }
  const cfg = await loadEo(), when = v => { const t = Date.parse(v); return Number.isFinite(t) ? new Date(t).toISOString() : ''; };
  if (b.action === 'key') {
    const id = String(b.id || '').trim(), key = String(b.key || '').trim();
    if (!/^(AKID|IKID)[A-Za-z0-9]{20,80}$/.test(id)) return errorJson('That doesn’t look like a SecretId. It starts with IKID or AKID.', 400);
    if (!/^[A-Za-z0-9]{16,80}$/.test(key)) return errorJson('That doesn’t look like a SecretKey.', 400);
    Object.assign(cfg, { id, key, host: '', setBy: auth.user.name || auth.user.email, setAt: new Date().toISOString() });
    await saveEo(cfg); await putJSON(APP_DATA, 'eo_usage', {});
  } else if (b.action === 'remove') {
    delete cfg.id; delete cfg.key; cfg.host = ''; await saveEo(cfg); await putJSON(APP_DATA, 'eo_usage', {});
  } else if (b.action === 'plan') {
    if (!PLANS[b.plan]) return errorJson('Choose the plan', 400);
    const start = when(b.start); if (!start || Date.parse(start) > Date.now()) return errorJson('Enter when the plan month started. It can’t be in the future.', 400);
    Object.assign(cfg, { plan: b.plan, start, ends: when(b.ends) }); await saveEo(cfg);
  } else return errorJson('Unknown action', 400);
  return json(await usageStatus(b.action === 'key'));
}

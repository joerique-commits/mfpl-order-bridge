// PINs for outside parties who receive furnishings by scanning a tag (8 Dec 2026; see _lib/tag-scan.js).
// GET  /api/admin/party-pin (admin)                          -> { pins:{ <partyId>:{ setAt, setBy } } }   (never a PIN)
// POST /api/admin/party-pin (admin) { id, action:'new' }    -> { id, pin, setAt, setBy }  a new random 6-digit PIN, shown once
//                                   { id, action:'remove' } -> { id, removed:true }       the party can no longer receive by scan
// Stored in AUTH as ppin_<id> = PBKDF2 hash; an index ppin_idx lists the parties that have one. A new PIN clears the lock.
import { requireRole } from '../../_lib/session.js';
import { getJSON, putJSON } from '../../_lib/kv.js';
import { json, errorJson, readJsonBody, bearerToken } from '../../_lib/http.js';
import { hashPassword } from '../../_lib/crypto.js';
import { clearFailures } from '../../_lib/login-guard.js';
import { pinKey, partyFailId } from '../../_lib/tag-scan.js';

const IDX = 'ppin_idx';

export async function onRequestGet({ request }) {
  const auth = await requireRole(AUTH, bearerToken(request), ['admin']);
  if (!auth.ok) return errorJson(auth.error, auth.status);
  return json({ pins: (await getJSON(AUTH, IDX)) || {} });
}

export async function onRequestPost({ request }) {
  const auth = await requireRole(AUTH, bearerToken(request), ['admin']);
  if (!auth.ok) return errorJson(auth.error, auth.status);
  let b; try { b = await readJsonBody(request); } catch (e) { return errorJson(e.message, 400); }
  const id = String((b && b.id) || '');
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(id)) return errorJson('Unknown party', 400);
  const idx = (await getJSON(AUTH, IDX)) || {};
  if (b.action === 'remove') { await AUTH.delete(pinKey(id)); delete idx[id]; await putJSON(AUTH, IDX, idx); return json({ id, removed: true }); }
  if (b.action !== 'new') return errorJson('Unknown action', 400);
  const a = new Uint32Array(1); crypto.getRandomValues(a);
  const pin = String(100000 + (a[0] % 900000));
  await putJSON(AUTH, pinKey(id), await hashPassword(pin));
  idx[id] = { setAt: new Date().toISOString(), setBy: auth.user.name || auth.user.email };
  await putJSON(AUTH, IDX, idx);
  await clearFailures(AUTH, partyFailId(id));
  return json(Object.assign({ id, pin }, idx[id]));
}

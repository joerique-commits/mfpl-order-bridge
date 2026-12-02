// Failed-login lockout (added 2 Dec 2026).
//
// After MAX_FAILS wrong passwords for one email within WINDOW_MS, that email is
// locked for LOCK_MS: login answers 429 without checking the password, so
// guessing stops working. The lock lifts by itself when LOCK_MS has passed.
// A successful login clears the counter. An admin password reset or
// re-activation (api/admin/user-update) also clears it at once.
//
// Key in ob_auth:  loginfail:{email} -> { count, since, lockedUntil }
// Unknown emails are counted the same way, so the response never tells a
// guesser whether an email is registered.
//
// Limits of this design, accepted on purpose:
// - Counted per email, not per network address, so someone who knows an email
//   can keep that person locked out by failing on purpose. The lock is short to
//   keep that cheap to ride out.
// - KV is eventually consistent across edge nodes (see kv.js), so attempts that
//   land on different nodes within ~60s can each see a stale count. The limit is
//   approximate, still far below unlimited guessing.

import { getJSON, putJSON, deleteKey, safeKeyPart } from './kv.js';

export const MAX_FAILS = 10;
export const WINDOW_MS = 15 * 60 * 1000;
export const LOCK_MS = 15 * 60 * 1000;

function failKey(email) {
  return `loginfail:${safeKeyPart(String(email).trim().toLowerCase().slice(0, 120))}`;
}

// Returns minutes left (>= 1) if the email is locked right now, else 0.
export async function lockedMinutesLeft(authKv, email, now = Date.now()) {
  const rec = await getJSON(authKv, failKey(email)).catch(() => null);
  if (!rec || !rec.lockedUntil) return 0;
  const left = rec.lockedUntil - now;
  return left > 0 ? Math.ceil(left / 60000) : 0;
}

// Records one failed attempt. Returns minutes locked if this attempt triggered the lock, else 0.
export async function recordFailure(authKv, email, now = Date.now()) {
  const key = failKey(email);
  let rec = await getJSON(authKv, key).catch(() => null);
  if (!rec || !rec.since || now - rec.since > WINDOW_MS || (rec.lockedUntil && rec.lockedUntil <= now)) {
    rec = { count: 0, since: now, lockedUntil: 0 };
  }
  rec.count += 1;
  if (rec.count >= MAX_FAILS) rec.lockedUntil = now + LOCK_MS;
  await putJSON(authKv, key, rec);
  return rec.lockedUntil > now ? Math.ceil(LOCK_MS / 60000) : 0;
}

export async function clearFailures(authKv, email) {
  try { await deleteKey(authKv, failKey(email)); } catch (e) {}
}

export function lockedMessage(minutes) {
  return `Too many wrong passwords for this account. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}, or ask an admin to reset your password.`;
}

import * as refreshTokenStore from './refreshTokenStore.js';

/**
 * Is this access token's family passkey-verified right now?
 * Checks all three things PASSKEY_GATE_SPEC §3.4 requires: the token's `amr`,
 * the family not revoked, the marker present. Redis errors propagate (the
 * caller answers 503); they are never read as "no".
 *
 * Lives on its own (not in authService) so middleware/auth.js can use it
 * without importing authService, which refuses to load without JWT secrets —
 * that would break every module that only needs the middleware (boot-smoke).
 */
export async function hasLiveSecondFactor(decoded) {
  if (!decoded || !decoded.family) return false;
  if (!Array.isArray(decoded.amr) || !decoded.amr.includes('passkey')) return false;
  if (await refreshTokenStore.isFamilyRevoked(decoded.family)) return false;
  return Boolean(await refreshTokenStore.getMfa(decoded.family));
}

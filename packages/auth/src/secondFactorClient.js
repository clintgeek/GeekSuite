/**
 * secondFactorClient.js — the browser side of basegeek's passkey gate
 * (apps/basegeek/DOCS/PASSKEY_GATE_SPEC.md §5–§7).
 *
 * Talks straight to basegeek (`/api/auth/second-factor/*`), not through the
 * app's own backend: the routes need the shared `.clintgeek.com` session
 * cookie, which a same-site fetch with `credentials: 'include'` carries, and
 * mail.clintgeek.com is on basegeek's CORS list. That keeps the gate reusable
 * — an app adopting it needs no proxy route of its own.
 *
 * The ceremony runs in the app's own page because the passkey's RP ID is
 * `clintgeek.com`, valid on every subdomain, so an installed PWA keeps its
 * window.
 *
 * Every call that comes back with a token stores it (storeAccessToken), so the
 * next request's Bearer header carries the verified session.
 */
import { startRegistration, startAuthentication } from '@simplewebauthn/browser';
import { csrfHeaders, getBaseGeekUrl, storeAccessToken } from './authClient.js';

const PREFIX = '/api/auth/second-factor';

let webauthn = { startRegistration, startAuthentication };

/** For tests: swap the WebAuthn calls (there is no authenticator in CI). */
export function setWebAuthnForTests(impl) {
  webauthn = impl || { startRegistration, startAuthentication };
}

/** An error with the server's code and status, for the sheet to word. */
function apiError(status, data, fallback) {
  const err = new Error(data?.message || fallback || 'Something went wrong');
  err.status = status;
  err.code = data?.error || data?.code || null;
  return err;
}

function readToken() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem('geek_token') : null;
  } catch {
    return null;
  }
}

/**
 * One call to basegeek's second-factor routes.
 * @param {string} path  e.g. '/status'
 * @param {object} [opts] { method, body, baseUrl }
 */
async function call(path, { method = 'GET', body, baseUrl } = {}) {
  const base = String(baseUrl || getBaseGeekUrl()).replace(/\/$/, '');
  const headers = { ...csrfHeaders(method) };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  // basegeek reads the cookie first; the header is for a browser that
  // blocks the cookie on a cross-origin call.
  const token = readToken();
  if (token) headers.Authorization = `Bearer ${ token }`;

  let res;
  try {
    res = await fetch(`${ base }${ PREFIX }${ path }`, {
      method,
      credentials: 'include',
      cache: 'no-store',
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (cause) {
    const err = new Error('Could not reach the sign-in service');
    err.status = 0;
    err.code = 'network';
    err.cause = cause;
    throw err;
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw apiError(res.status, data);
  if (data?.token) storeAccessToken(data.token);
  return data || {};
}

/** `{ passkeys, recoveryCodesLeft, verified }` */
export function getSecondFactorStatus(opts) {
  return call('/status', opts);
}

/** A short device label from the user agent, for the passkey name field. */
export function guessDeviceName(ua = typeof navigator !== 'undefined' ? navigator.userAgent : '') {
  const s = String(ua || '');
  const os = /iPhone/.test(s) ? 'iPhone'
    : /iPad/.test(s) ? 'iPad'
      : /Android/.test(s) ? (/Mobile/.test(s) ? 'Android phone' : 'Android tablet')
        : /Mac OS X|Macintosh/.test(s) ? 'Mac'
          : /Windows/.test(s) ? 'Windows'
            : /Linux/.test(s) ? 'Linux'
              : 'This device';
  const browser = /Edg\//.test(s) ? 'Edge'
    : /Firefox\//.test(s) ? 'Firefox'
      : /Chrome\//.test(s) ? 'Chrome'
        : /Safari\//.test(s) ? 'Safari'
          : '';
  return browser ? `${ os } · ${ browser }` : os;
}

/**
 * Register a passkey on this device. First passkey on the account: any
 * signed-in session. Later ones: a verified session.
 * Resolves `{ ok, token, recoveryCodes }` — `recoveryCodes` only on the first.
 */
export async function enrollPasskey({ deviceName, baseUrl } = {}) {
  const { challengeId, options } = await call('/register/options', { method: 'POST', body: {}, baseUrl });
  const response = await webauthn.startRegistration({ optionsJSON: options });
  return call('/register/verify', {
    method: 'POST',
    body: { challengeId, response, deviceName: deviceName || guessDeviceName() },
    baseUrl,
  });
}

/** Confirm it's you with an existing passkey. Resolves `{ ok, token }`. */
export async function verifyWithPasskey({ baseUrl } = {}) {
  const { challengeId, options } = await call('/verify/options', { method: 'POST', body: {}, baseUrl });
  const response = await webauthn.startAuthentication({ optionsJSON: options });
  return call('/verify/verify', { method: 'POST', body: { challengeId, response }, baseUrl });
}

/** Confirm it's you with a recovery code. Resolves `{ ok, token, recoveryCodesLeft }`. */
export function verifyWithRecoveryCode(code, { baseUrl } = {}) {
  return call('/recovery/verify', { method: 'POST', body: { code }, baseUrl });
}

/** New set of 10 codes; the old set stops working. Verified session only. */
export function regenerateRecoveryCodes({ baseUrl } = {}) {
  return call('/recovery/regenerate', { method: 'POST', body: {}, baseUrl });
}

export function listPasskeys({ baseUrl } = {}) {
  return call('/passkeys', { baseUrl });
}

export function renamePasskey(id, deviceName, { baseUrl } = {}) {
  return call(`/passkeys/${ encodeURIComponent(id) }`, { method: 'PATCH', body: { deviceName }, baseUrl });
}

/** Refused (409 last_passkey) for the last one. */
export function deletePasskey(id, { baseUrl } = {}) {
  return call(`/passkeys/${ encodeURIComponent(id) }`, { method: 'DELETE', baseUrl });
}

export function listDevices({ baseUrl } = {}) {
  return call('/devices', { baseUrl });
}

/** Sign another device out (its session and its passkey check end at once). */
export function signOutDevice(family, { baseUrl } = {}) {
  return call(`/devices/${ encodeURIComponent(family) }`, { method: 'DELETE', baseUrl });
}

/**
 * True when the person dismissed the browser's passkey prompt (or it timed
 * out). The sheet stays open and says nothing alarming.
 */
export function isCeremonyCancelled(err) {
  return err?.name === 'NotAllowedError' || err?.name === 'AbortError'
    || err?.code === 'ERROR_CEREMONY_ABORTED';
}

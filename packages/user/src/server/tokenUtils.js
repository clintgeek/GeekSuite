'use strict';

const crypto = require('node:crypto');
const axios = require('axios');

const SSO_COOKIE = 'geek_token';
const DEFAULT_BASEGEEK_URL = 'https://basegeek.clintgeek.com';

/**
 * Extract the auth token from a request.
 *
 * **Header first, then cookie** — the docstring here used to claim the
 * opposite, which is worth stating plainly because the SSO design elsewhere
 * (`DOCS/CONTEXT.md`, `/api/users/me`) is described as "cookie-first". A
 * caller that presents an explicit `Authorization: Bearer` has said which
 * identity it means, so that wins; the cookie is the fallback for a plain
 * browser call. A stale bearer beating a fresh cookie costs one 401 and the
 * client's own refresh, which is why the order has never been worth changing
 * across six backends — but it is the order, and this comment now says so.
 */
function getTokenFromRequest(req, cookieName = SSO_COOKIE) {
  const authHeader = req.headers?.authorization;
  if (authHeader?.startsWith('Bearer ')) {
    return authHeader.slice(7);
  }

  const cookieHeader = req.headers?.cookie;
  if (cookieHeader) {
    return parseCookieValue(cookieHeader, cookieName);
  }

  return null;
}

function parseCookieValue(cookieHeader, name) {
  if (!cookieHeader) return null;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const idx = trimmed.indexOf('=');
    const key = idx >= 0 ? trimmed.slice(0, idx) : trimmed;
    if (key !== name) continue;
    const value = idx >= 0 ? trimmed.slice(idx + 1) : '';
    try {
      return decodeURIComponent(value);
    } catch {
      return value;
    }
  }
  return null;
}

/**
 * Normalize upstream BaseGeek user object so id fields are consistent.
 * Handles the three response shapes BaseGeek may return.
 */
function normalizeSsoUser(responseData) {
  const user = responseData?.data?.user || responseData?.user || responseData;
  if (!user) return null;

  const id = user._id || user.id || user.userId;
  return {
    ...user,
    _id: id,
    id,
    userId: id,
  };
}

/**
 * How long to wait on basegeek before giving up, in milliseconds.
 *
 * This call sits in front of *every authenticated request* in the six consumer
 * backends (`attachUser()` runs it per request, with no cache), and axios's
 * default timeout is `0` — wait forever. A basegeek that is hung rather than
 * down therefore parks every inbound request in every app until the socket
 * dies of its own accord, which on Linux is minutes, and the app runs out of
 * handlers long before that. A bounded wait turns "the suite stops answering"
 * into `attachUser()`'s existing 502 branch (`ECONNABORTED` carries no
 * `error.response`, so it is not mistaken for a 401).
 *
 * 8s is comfortably above a healthy `/api/users/me` (single-digit ms in the
 * container network) and below any sane upstream proxy read timeout.
 * `BASEGEEK_TIMEOUT_MS` overrides it; a non-positive or unparseable value
 * falls back to the default rather than restoring "wait forever".
 */
const DEFAULT_TIMEOUT_MS = 8000;

function resolveTimeoutMs(env = process.env) {
  const raw = Number(env.BASEGEEK_TIMEOUT_MS);
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_TIMEOUT_MS;
}

/**
 * Validate a token against BaseGeek and return the normalized SSO user.
 *
 * @param {string} token
 * @param {string} [baseGeekUrl]
 * @param {object} [options]
 * @param {number} [options.timeoutMs] override the request timeout (tests).
 */
async function validateToken(token, baseGeekUrl, options = {}) {
  const url = (baseGeekUrl || process.env.BASEGEEK_URL || DEFAULT_BASEGEEK_URL).replace(/\/$/, '');
  const timeout = options.timeoutMs ?? resolveTimeoutMs();

  const response = await axios.get(`${url}/api/users/me`, {
    headers: { Authorization: `Bearer ${token}` },
    timeout,
  });

  return normalizeSsoUser(response.data);
}


// ───────────────────────────────────────────────────────────────────────────
// "Invalid token" vs "could not check the token"
//
// These are not the same answer and must never be collapsed into one.
//
//   invalid      – basegeek looked at the token and said no (401/403), or
//                  answered with no user at all. The session really is dead;
//                  logging the browser out is the correct, terminal response.
//   unavailable  – nobody looked. A timeout, a refused connection, a 5xx, a
//                  DNS failure, a local database that would not answer. The
//                  session may be perfectly good; the *checker* is down.
//
// Before this split, `attachUser()` mapped every non-401 failure onto a 502
// when `required`, and — far worse — onto an *anonymous request* when not.
// The anonymous branch is how a merely-slow basegeek logged the whole suite
// out: `optionalUser()` swallowed the timeout, the resolver then threw
// UNAUTHENTICATED for want of a user, and the shared Apollo error link turns
// UNAUTHENTICATED into `logout()` in every open tab (BURN_REVIEW_2 §3).
//
// So: unavailable is answered with a 503 + `Retry-After` at the middleware,
// before GraphQL ever runs. A 503 is not a 401, so no client logs anyone out;
// it is retryable, and it says the true thing.
//
// The classification fails *closed*: anything that is not a clear 401/403
// counts as unavailable. A 404 (wrong BASEGEEK_URL), a 429, a proxy's 502 —
// none of those are evidence that the user's token is bad, and treating them
// as such is exactly the mistake this split exists to prevent.
// ───────────────────────────────────────────────────────────────────────────

const AUTH_INVALID = 'invalid';
const AUTH_UNAVAILABLE = 'unavailable';

/** Seconds to put in `Retry-After` on the 503. Short: this is a blip, not an outage plan. */
const AUTH_RETRY_AFTER_SECONDS = 5;

/**
 * An error a session validator throws to say which of the two it is.
 * Injected validators (see `attachUser`'s `validateSession`) use the two
 * factories below rather than pretending to be axios.
 */
class AuthValidationError extends Error {
  constructor(message, kind, options = {}) {
    super(message, options);
    this.name = 'AuthValidationError';
    this.authFailure = kind;
  }
}

/** The token was examined and rejected. → 401 / anonymous. */
function invalidSession(message = 'Invalid or expired token', options = {}) {
  return new AuthValidationError(message, AUTH_INVALID, options);
}

/** The token could not be examined at all. → 503 + Retry-After. */
function sessionUnavailable(message = 'Authentication service unavailable', options = {}) {
  return new AuthValidationError(message, AUTH_UNAVAILABLE, options);
}

/**
 * The token is good but this app needs a passkey check this device has not
 * passed (PASSKEY_GATE_SPEC §5). → 403 `second_factor_required`, which the
 * client hands to <SecondFactorGate>; never a 401, which would log out.
 */
const AUTH_SECOND_FACTOR = 'second_factor';

function secondFactorRequired(message = 'Confirm it is you with your passkey', options = {}) {
  return new AuthValidationError(message, AUTH_SECOND_FACTOR, options);
}

/**
 * Which kind of failure is this?
 *
 * @param {*} error
 * @returns {'invalid'|'unavailable'|'second_factor'}
 */
function classifyValidationError(error) {
  if (
    error?.authFailure === AUTH_INVALID
    || error?.authFailure === AUTH_UNAVAILABLE
    || error?.authFailure === AUTH_SECOND_FACTOR
  ) {
    return error.authFailure;
  }

  const status = error?.response?.status;
  if (status === 401 || status === 403) return AUTH_INVALID;

  // No response at all (ECONNABORTED from the timeout, ECONNREFUSED, DNS,
  // socket hangup), a 5xx, or any other status: nobody vouched for or against
  // this token.
  return AUTH_UNAVAILABLE;
}

// ───────────────────────────────────────────────────────────────────────────
// Validate for a named app (PASSKEY_GATE_SPEC §5)
//
// A backend that does not share basegeek's JWT secret or Redis (the inbox is
// its own container) asks `POST /api/auth/validate` with `app` set. basegeek
// runs the full check: signature, password change, signed-out family, and the
// passkey marker when `app` is gated. The answers map one-to-one (Gemmy #3321
// contract 1):
//
//   200 → the user, plus `family` and `secondFactor`
//   401 → invalidSession()          the session is over
//   403 second_factor_required → secondFactorRequired()
//   anything else, or no answer → sessionUnavailable()   (deny, retry)
//
// Successes are cached up to 15 s, keyed by a hash of app + token (never the
// token itself), so a device signed out from the list stops within 15 s.
// Failures are never cached: a person who just passed the passkey check must
// not wait 15 s to be let in.
// ───────────────────────────────────────────────────────────────────────────

const VALIDATE_CACHE_MS = 15000;
const VALIDATE_CACHE_MAX = 500;
const validateCache = new Map();

function validateCacheKey(token, app) {
  return crypto.createHash('sha256').update(`${app}\0${token}`).digest('hex');
}

/** For tests. */
function clearValidateCache() {
  validateCache.clear();
}

/**
 * @param {string} token
 * @param {string} app             e.g. 'mailgeek'
 * @param {object} [options]
 * @param {string} [options.baseGeekUrl]
 * @param {number} [options.timeoutMs]
 * @param {number} [options.cacheMs]   0 turns the cache off; capped at 15 s.
 * @param {() => number} [options.now]
 * @returns {Promise<object>} the normalized user, with `family` and `secondFactor`
 */
async function validateTokenForApp(token, app, options = {}) {
  if (!token) throw invalidSession('Authentication token required');
  if (!app) throw new TypeError('validateTokenForApp: app is required');

  const now = options.now || Date.now;
  const cacheMs = Math.min(
    Number.isFinite(options.cacheMs) && options.cacheMs >= 0 ? options.cacheMs : VALIDATE_CACHE_MS,
    VALIDATE_CACHE_MS,
  );
  const key = cacheMs > 0 ? validateCacheKey(token, app) : null;
  if (key) {
    const hit = validateCache.get(key);
    if (hit && hit.expiresAt > now()) return hit.user;
    if (hit) validateCache.delete(key);
  }

  const url = (options.baseGeekUrl || process.env.BASEGEEK_URL || DEFAULT_BASEGEEK_URL).replace(/\/$/, '');
  const timeout = options.timeoutMs ?? resolveTimeoutMs();

  let response;
  try {
    response = await axios.post(`${url}/api/auth/validate`, { token, app }, {
      timeout,
      validateStatus: () => true,
    });
  } catch (cause) {
    throw sessionUnavailable('Authentication service unavailable', { cause });
  }

  const { status, data } = response;
  if (status === 200 && data?.valid === true && data.user) {
    const user = {
      ...normalizeSsoUser({ user: data.user }),
      family: data.family || null,
      secondFactor: data.secondFactor === true,
    };
    if (key) {
      if (validateCache.size >= VALIDATE_CACHE_MAX) {
        // Oldest first: Map iterates in insertion order.
        validateCache.delete(validateCache.keys().next().value);
      }
      validateCache.set(key, { user, expiresAt: now() + cacheMs });
    }
    return user;
  }
  if (status === 401) throw invalidSession();
  if (status === 403 && (data?.error === 'second_factor_required' || data?.code === 'SECOND_FACTOR_REQUIRED')) {
    throw secondFactorRequired();
  }
  // A 200 without a user, a 404 (wrong URL), a 429, a 5xx: nobody vouched
  // for this token. Deny, retryably.
  throw sessionUnavailable(`Authentication service answered ${status}`);
}

module.exports = {
  getTokenFromRequest,
  normalizeSsoUser,
  validateToken,
  resolveTimeoutMs,
  DEFAULT_TIMEOUT_MS,
  AuthValidationError,
  invalidSession,
  sessionUnavailable,
  classifyValidationError,
  AUTH_INVALID,
  AUTH_UNAVAILABLE,
  AUTH_RETRY_AFTER_SECONDS,
  AUTH_SECOND_FACTOR,
  secondFactorRequired,
  validateTokenForApp,
  clearValidateCache,
  VALIDATE_CACHE_MS,
};

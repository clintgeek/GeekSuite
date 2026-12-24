import jwt from 'jsonwebtoken';
import { randomUUID } from 'node:crypto';
import { User } from '../models/user.js';
import bcrypt from 'bcryptjs';
import { VALID_APPS } from '../config/validApps.js';
import logger from '../lib/logger.js';
import * as refreshTokenStore from './refreshTokenStore.js';
import { hasLiveSecondFactor } from './secondFactorState.js';

export { hasLiveSecondFactor };

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
  throw new Error('JWT_SECRET must be set and at least 32 characters long');
}
if (!process.env.JWT_REFRESH_SECRET || process.env.JWT_REFRESH_SECRET.length < 32) {
  throw new Error('JWT_REFRESH_SECRET must be set and at least 32 characters long');
}
const JWT_SECRET = process.env.JWT_SECRET;
const JWT_REFRESH_SECRET = process.env.JWT_REFRESH_SECRET;
const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '1h';
const REFRESH_TOKEN_EXPIRES_IN = process.env.REFRESH_TOKEN_EXPIRES_IN || '30d';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Parse a token expiry spec like '30d', '24h', '1h', or raw seconds string.
 * Returns the value in seconds.
 * @param {string} spec
 * @returns {number}
 */
export function parseTokenTtlSeconds(spec) {
  if (typeof spec !== 'string' || !spec) throw new Error(`Invalid token TTL spec: ${spec}`);
  const dMatch = spec.match(/^(\d+)d$/);
  if (dMatch) return parseInt(dMatch[1], 10) * 86400;
  const hMatch = spec.match(/^(\d+)h$/);
  if (hMatch) return parseInt(hMatch[1], 10) * 3600;
  const mMatch = spec.match(/^(\d+)m$/);
  if (mMatch) return parseInt(mMatch[1], 10) * 60;
  const sMatch = spec.match(/^(\d+)$/);
  if (sMatch) return parseInt(sMatch[1], 10);
  throw new Error(`Unsupported token TTL spec: ${spec}`);
}

// ---------------------------------------------------------------------------
// Token generation
// ---------------------------------------------------------------------------

/**
 * The `app` claim a token may carry: a VALID_APPS id, lowercased, or null.
 * @param {*} app
 * @returns {string|null}
 */
export function normalizeClaimApp(app) {
  if (typeof app !== 'string') return null;
  const id = app.trim().toLowerCase();
  return VALID_APPS.includes(id) ? id : null;
}

// Token generation with app context.
//
// `family` (PASSKEY_GATE_SPEC §3.1) names the signed-in device the token
// belongs to: the refresh-token family. `amr` lists how this session proved
// itself: ["pwd"] always, plus "passkey" once that family has passed a
// passkey or recovery-code check. Both are optional so older call sites (and
// tokens minted before this change) keep working; a token without `family`
// can never pass a second-factor gate.
export const generateToken = (user, app = null, { family = null, amr = null } = {}) => {
  if (!user || !user._id) {
    throw new Error('Invalid user object provided for token generation');
  }

  const payload = {
    id: user._id,
    username: user.username,
    email: user.email,
    app
  };
  if (family) payload.family = family;
  if (Array.isArray(amr) && amr.length) payload.amr = amr;
  return jwt.sign(payload, JWT_SECRET, { expiresIn: JWT_EXPIRES_IN });
};

/** The `amr` for a family: passkey only while its marker exists. */
export async function amrForFamily(family) {
  if (!family) return ['pwd'];
  const marker = await refreshTokenStore.getMfa(family);
  return marker ? ['pwd', 'passkey'] : ['pwd'];
}

/**
 * An access token for a family, with `amr` read from Redis. Used everywhere a
 * token is issued for an existing family (rotation, passkey verify).
 */
export async function issueAccessToken(user, app, family) {
  const amr = await amrForFamily(family);
  return generateToken(user, app, { family, amr });
}

/**
 * A new device session: a fresh family, its refresh token, and an access
 * token that names it. Login, register and reset-password all start here.
 * @returns {Promise<{ token: string, refreshToken: string, family: string }>}
 */
/**
 * What the device list shows for a session (PASSKEY_GATE_SPEC §3.5): the
 * browser's user agent, trimmed. Routes pass this into every call that mints
 * or rotates a refresh token.
 */
export function sessionInfo(req) {
  const ua = String((typeof req?.get === 'function' ? req.get('user-agent') : req?.headers?.['user-agent']) || '').slice(0, 160);
  return ua ? { userAgent: ua } : null;
}

export async function startSession(user, app = null, info = null) {
  const family = randomUUID();
  const refreshToken = await generateRefreshToken(user, app, family, info);
  const token = generateToken(user, app, { family, amr: ['pwd'] });
  return { token, refreshToken, family };
}

/**
 * Generate a refresh token with jti + family, and register it in Redis.
 * @param {object} user - Mongoose user document
 * @param {string} [app] - optional app context (not currently in refresh payload)
 * @param {string} [family] - family UUID; supply the same one when rotating, omit for new login
 * @returns {Promise<string>} signed JWT refresh token
 */
export const generateRefreshToken = async (user, app = null, family = null, info = null) => {
  if (!user || !user._id) {
    throw new Error('Invalid user object provided for refresh token generation');
  }

  const jti = randomUUID();
  const tokenFamily = family || randomUUID();
  const ttlSeconds = parseTokenTtlSeconds(REFRESH_TOKEN_EXPIRES_IN);

  const token = jwt.sign(
    { userId: user._id, jti, family: tokenFamily },
    JWT_REFRESH_SECRET,
    { expiresIn: REFRESH_TOKEN_EXPIRES_IN }
  );

  await refreshTokenStore.issue({
    jti,
    userId: String(user._id),
    family: tokenFamily,
    ttlSeconds,
  });

  // Device list (PASSKEY_GATE_SPEC §3.5): the family is live until this
  // refresh token would expire. Best-effort: a device-list write failing must
  // not fail a login that otherwise succeeded.
  try {
    await refreshTokenStore.trackFamily(String(user._id), tokenFamily, Date.now() + ttlSeconds * 1000, info);
  } catch (err) {
    logger.warn({ err, family: tokenFamily }, 'Could not record family in device list');
  }

  return token;
};

/**
 * End a device session: revoke the family, drop its passkey marker and its
 * device-list row. Used by logout, reuse detection, password-change refusal,
 * "sign out this device" and the reset script.
 */
export async function endFamily(family, userId = null) {
  if (!family) return;
  await refreshTokenStore.revokeFamily(family, FAMILY_REVOKE_TTL_SECONDS);
  await refreshTokenStore.deleteMfa(family);
  try {
    await refreshTokenStore.untrackFamily(userId ? String(userId) : null, family);
  } catch (err) {
    logger.warn({ err, family }, 'Could not remove family from device list');
  }
}

// ---------------------------------------------------------------------------
// Rotation + reuse detection
// ---------------------------------------------------------------------------

// TTL for family revocation keys: 35 days (slightly longer than 30d refresh life)
const FAMILY_REVOKE_TTL_SECONDS = 35 * 86400;

/**
 * Rotate a refresh token.
 * @param {string} oldRefreshToken
 * @returns {Promise<
 *   { token: string, refreshToken: string, user: object } |
 *   { reuse: true, family: string }
 * >}
 */
export const rotateRefreshToken = async (oldRefreshToken, app = null, info = null) => {
  // Validate JWT signature first
  let decoded;
  try {
    decoded = jwt.verify(oldRefreshToken, JWT_REFRESH_SECRET);
  } catch (err) {
    // Invalid signature or malformed token — let the caller surface a 401
    throw err;
  }

  const { jti, family, userId } = decoded;

  // Atomically consume the jti entry from Redis
  const stored = await refreshTokenStore.consume(jti);

  if (stored === null) {
    // Entry not found — expired OR already-rotated (possible reuse)
    const isRevoked = await refreshTokenStore.isFamilyRevoked(family);
    if (!isRevoked) {
      // Family was still active → this is a reuse event; revoke it
      logger.warn({ userId, family }, 'Refresh-token reuse detected — revoking family');
      await endFamily(family, userId);
    }
    // Either way, reject
    return { reuse: true, family };
  }

  // jti was found; defensive check that family is not already revoked
  const isRevoked = await refreshTokenStore.isFamilyRevoked(family);
  if (isRevoked) {
    return { reuse: true, family };
  }

  // Look up the user
  const user = await User.findById(stored.userId || userId);
  if (!user) {
    const err = new Error('User not found');
    err.code = 'USER_NOT_FOUND'; // the session is over; /refresh answers 401, not 503
    throw err;
  }

  // A password change ends every session, not just the one that made it.
  //
  // Refresh tokens live 30 days and are only ever revoked by family (logout,
  // or reuse detection). Nothing tied them to the credential they were minted
  // against, so `POST /auth/reset-password` left every other live session —
  // including an attacker's, which is exactly who a password change is aimed
  // at — refreshing happily for another month. `iat` is in whole seconds, so
  // the stamp is truncated the same way before comparing: a token minted in
  // the same second as the change is kept (that is the session that made it).
  const changedAt = user.passwordChangedAt;
  if (changedAt && typeof decoded.iat === 'number') {
    if (Math.floor(changedAt.getTime() / 1000) > decoded.iat) {
      logger.warn({ userId: String(user._id), family }, 'Refresh token predates a password change — revoking family');
      await endFamily(family, user._id);
      return { reuse: true, family, reason: 'password_changed' };
    }
  }

  // The `app` here is a request-body field, and /refresh never validated it:
  // a body naming an app outside VALID_APPS (a retired name from a cached
  // bundle, or a mixed-case spelling) minted an access token whose `app`
  // claim `verifyAccessToken` then refuses on every route — a refresh that
  // "succeeded" into a dead session. An unknown app becomes no app, which is
  // a valid, app-less token (see middleware/auth.js).
  const claimApp = normalizeClaimApp(app);

  // Issue new token pair (same family). The passkey marker slides with the
  // family (PASSKEY_GATE_SPEC §3.3, Chef #3311): a device in use stays
  // verified; 30 days unused and it asks again.
  const refreshToken = await generateRefreshToken(user, claimApp, family, info);
  await refreshTokenStore.touchMfa(family, parseTokenTtlSeconds(REFRESH_TOKEN_EXPIRES_IN));
  const token = await issueAccessToken(user, claimApp, family);

  return {
    token,
    refreshToken,
    user: {
      id: user._id,
      username: user.username,
      email: user.email,
      app: claimApp
    }
  };
};

// ---------------------------------------------------------------------------
// Logout helpers
// ---------------------------------------------------------------------------

/**
 * Revoke the family of a refresh token extracted from a cookie.
 * Best-effort: malformed or expired tokens are silently ignored.
 * @param {string} refreshToken
 */
export const revokeRefreshTokenFromCookie = async (refreshToken) => {
  if (!refreshToken) return;
  try {
    // Decode without verification (we just need the family claim)
    const decoded = jwt.decode(refreshToken);
    if (decoded && decoded.family) {
      await endFamily(decoded.family, decoded.userId);
    }
  } catch {
    // Tolerate malformed tokens — logout should always succeed
  }
};

// ---------------------------------------------------------------------------
// Existing service functions (unchanged signatures)
// ---------------------------------------------------------------------------

// Login user
export const login = async (identifier, password, app, info = null) => {
  try {
    // Validate app
    if (!app || !VALID_APPS.includes(app.toLowerCase())) {
      throw new Error('Invalid app');
    }

    // A non-string identifier (`{"identifier": {"$ne": null}}`) used to reach
    // `.toLowerCase()` and throw a TypeError, which the route reported as a
    // 500 — a type oracle, and a different answer from a wrong password.
    // Treat anything that is not a usable string as a failed login.
    if (typeof identifier !== 'string' || !identifier.trim()) {
      throw new Error('Invalid credentials');
    }
    const trimmedIdentifier = identifier.trim();
    const loweredIdentifier = trimmedIdentifier.toLowerCase();

    // Find user by email or username.
    //
    // `email` is declared `lowercase: true`, so the lowered form is the stored
    // form. `username` is NOT — it is only trimmed — so a user registered as
    // "Chef" could never log in by username at all, because the only username
    // clause searched for "chef". The exact-case clause is what fixes that;
    // the lowered clause stays so existing all-lowercase logins are unchanged.
    const user = await User.findOne({
      $or: [
        { email: loweredIdentifier },
        { username: loweredIdentifier },
        { username: trimmedIdentifier }
      ]
    }).select('+passwordHash');

    if (!user) {
      throw new Error('Invalid credentials');
    }

    // Check for missing passwordHash
    if (!user.passwordHash) {
      throw new Error('User does not have a password set');
    }

    // Verify password
    const isValidPassword = await bcrypt.compare(password, user.passwordHash);
    if (!isValidPassword) {
      throw new Error('Invalid credentials');
    }

    // Generate tokens — fresh family for each login
    const { token, refreshToken } = await startSession(user, app, info);

    return {
      token,
      refreshToken,
      user: {
        id: user._id,
        username: user.username,
        email: user.email,
        app
      }
    };
  } catch (error) {
    throw error;
  }
};

/**
 * Validate an access token for another backend (POST /api/auth/validate).
 *
 * Throws a plain Error for a token that is bad (caller → 401). Redis and
 * Mongo failures carry `code: 'AUTH_UNAVAILABLE'` (caller → 503, never 401:
 * a slow store must not log anyone out).
 */
export const validateToken = async (token) => {
  const decoded = jwt.verify(token, JWT_SECRET);

  let user;
  try {
    user = await User.findById(decoded.id);
  } catch (err) {
    const e = new Error('User store unavailable');
    e.code = 'AUTH_UNAVAILABLE';
    e.cause = err;
    throw e;
  }
  if (!user) {
    throw new Error('User not found');
  }

  // A password change ends every session (Gemmy #3321 contract 2), the same
  // rule localSessionValidator and rotateRefreshToken apply. `iat` is whole
  // seconds, so the stamp is truncated the same way.
  const changedAt = user.passwordChangedAt;
  if (changedAt && typeof decoded.iat === 'number') {
    if (Math.floor(changedAt.getTime() / 1000) > decoded.iat) {
      throw new Error('Token predates a password change');
    }
  }

  let familyRevoked = false;
  let secondFactor = false;
  try {
    if (decoded.family) familyRevoked = await refreshTokenStore.isFamilyRevoked(decoded.family);
    secondFactor = familyRevoked ? false : await hasLiveSecondFactor(decoded);
  } catch (err) {
    const e = new Error('Session store unavailable');
    e.code = 'AUTH_UNAVAILABLE';
    e.cause = err;
    throw e;
  }
  if (familyRevoked) {
    throw new Error('Session signed out');
  }

  return {
    id: user._id,
    username: user.username,
    email: user.email,
    app: decoded.app,
    family: decoded.family || null,
    secondFactor
  };
};

// Get user profile
export const getUserProfile = async (userId) => {
  try {
    const user = await User.findById(userId);
    if (!user) {
      throw new Error('User not found');
    }

    return {
      id: user._id,
      username: user.username,
      email: user.email,
      // Additive, and the same field `GET /api/users/me` already returns:
      // basegeek's AuthContext bootstraps from /auth/profile, so without this
      // the client had no way to know an admin from anyone else and had to
      // discover it by watching admin-only calls fail. Not a secret — the
      // role is not a credential, and every gate that matters is still
      // enforced server-side by requireAdmin / requireAdminUser.
      role: user.role || 'user',
      profile: user.profile,
      lastLogin: user.lastLogin
    };
  } catch (error) {
    throw error;
  }
};

export default {
  login,
  validateToken,
  generateToken,
  startSession,
  sessionInfo,
  issueAccessToken,
  amrForFamily,
  hasLiveSecondFactor,
  endFamily,
  generateRefreshToken,
  rotateRefreshToken,
  revokeRefreshTokenFromCookie,
  parseTokenTtlSeconds,
  getUserProfile
};

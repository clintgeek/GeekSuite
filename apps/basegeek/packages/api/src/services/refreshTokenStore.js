import { createClient } from 'redis';
import logger from '../lib/logger.js';

const REDIS_URL = process.env.REDIS_URL || 'redis://localhost:6379';

// Key prefixes
const REFRESH_KEY = (jti) => `refresh:${jti}`;
const FAMILY_KEY  = (family) => `family:${family}`;

let client = null;

// ---------------------------------------------------------------------------
// Lifecycle
// ---------------------------------------------------------------------------

export async function initRefreshTokenStore() {
  client = createClient({
    url: REDIS_URL,
    socket: {
      connectTimeout: 5000,
      // Disable automatic reconnects so that a boot-time failure throws
      // immediately rather than looping forever. Post-connect reconnects
      // are handled by the caller (server.js exits on init failure).
      reconnectStrategy: false,
    },
  });

  client.on('error', (err) => {
    logger.error({ err }, 'Redis client error');
  });

  try {
    await client.connect();
    logger.info('Refresh-token store (Redis) connected');
  } catch (err) {
    logger.error({ err }, 'Failed to connect to Redis for refresh-token store');
    throw err;
  }
}

export function isRefreshTokenStoreConnected() {
  return !!(client && client.isOpen);
}

export async function closeRefreshTokenStore() {
  if (client && client.isOpen) {
    try {
      await client.quit();
      logger.info('Refresh-token store (Redis) disconnected');
    } catch (err) {
      logger.error({ err }, 'Error closing refresh-token store');
    }
  }
}

// ---------------------------------------------------------------------------
// Store operations
// ---------------------------------------------------------------------------

/**
 * Register a new refresh token jti in Redis.
 * @param {{ jti: string, userId: string, family: string, ttlSeconds: number }} opts
 */
export async function issue({ jti, userId, family, ttlSeconds }) {
  const key = REFRESH_KEY(jti);
  const value = JSON.stringify({ userId: String(userId), family });
  await client.set(key, value, { EX: ttlSeconds });
}

/**
 * Atomically retrieve-and-delete a refresh jti entry.
 * Returns { userId, family } if found, null if not found.
 * @param {string} jti
 * @returns {Promise<{ userId: string, family: string } | null>}
 */
export async function consume(jti) {
  const key = REFRESH_KEY(jti);
  const results = await client.multi().get(key).del(key).exec();
  // results[0] is the GET value, results[1] is the DEL count
  const raw = results[0];
  if (raw === null) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/**
 * Mark an entire token family as revoked.
 * TTL should be slightly longer than the max refresh-token lifetime.
 * @param {string} family
 * @param {number} ttlSeconds
 */
export async function revokeFamily(family, ttlSeconds) {
  const key = FAMILY_KEY(family);
  await client.set(key, 'revoked', { EX: ttlSeconds });
}

/**
 * Check whether a token family has been revoked.
 * @param {string} family
 * @returns {Promise<boolean>}
 */
export async function isFamilyRevoked(family) {
  const key = FAMILY_KEY(family);
  return (await client.get(key)) === 'revoked';
}

// ---------------------------------------------------------------------------
// Second factor (PASSKEY_GATE_SPEC §3): per-family markers, the device list,
// single-use WebAuthn challenges. Same client, same fail-loud behaviour: a
// Redis error throws, and callers that gate access turn that into a 503.
// ---------------------------------------------------------------------------

const MFA_KEY        = (family) => `mfa:${family}`;
const FAMILIES_KEY   = (userId) => `families:${userId}`;
const FAMILYINFO_KEY = (family) => `familyinfo:${family}`;
const CHALLENGE_KEY  = (id) => `webauthn:chal:${id}`;
const LOCK_KEY       = (name) => `lock:${name}`;

function requireClient() {
  if (!client || !client.isOpen) {
    const err = new Error('Redis unavailable');
    err.code = 'REDIS_UNAVAILABLE';
    throw err;
  }
  return client;
}

/** Mark a family as passkey-verified. */
export async function setMfa(family, data, ttlSeconds) {
  await requireClient().set(MFA_KEY(family), JSON.stringify(data), { EX: ttlSeconds });
}

/** The marker for a family, or null. */
export async function getMfa(family) {
  if (!family) return null;
  const raw = await requireClient().get(MFA_KEY(family));
  if (raw === null || raw === undefined) return null;
  try { return JSON.parse(raw); } catch { return null; }
}

/** Slide the marker's expiry (rotation keeps a used device verified). */
export async function touchMfa(family, ttlSeconds) {
  if (!family) return false;
  return Boolean(await requireClient().expire(MFA_KEY(family), ttlSeconds));
}

export async function deleteMfa(family) {
  if (!family) return;
  await requireClient().del(MFA_KEY(family));
}

/**
 * Record a family in the user's device list, scored by its expiry (ms).
 * Expired members are pruned on every write.
 */
export async function trackFamily(userId, family, expiresAtMs, info = null) {
  const c = requireClient();
  const key = FAMILIES_KEY(userId);
  await c.zRemRangeByScore(key, 0, Date.now());
  await c.zAdd(key, [{ score: expiresAtMs, value: family }]);
  const ttlSeconds = Math.max(1, Math.ceil((expiresAtMs - Date.now()) / 1000));
  await c.expire(key, ttlSeconds);
  const infoKey = FAMILYINFO_KEY(family);
  const prev = await c.get(infoKey);
  let merged = {};
  try { merged = prev ? JSON.parse(prev) : {}; } catch { merged = {}; }
  const now = new Date().toISOString();
  merged = { firstSeen: merged.firstSeen || now, ...merged, ...(info || {}), lastSeen: now };
  await c.set(infoKey, JSON.stringify(merged), { EX: ttlSeconds });
}

/** Live families for a user, newest expiry first, with their labels. */
export async function listFamilies(userId) {
  const c = requireClient();
  const key = FAMILIES_KEY(userId);
  await c.zRemRangeByScore(key, 0, Date.now());
  const members = await c.zRangeWithScores(key, 0, -1);
  const out = [];
  for (const { value, score } of members) {
    let info = {};
    try { info = JSON.parse((await c.get(FAMILYINFO_KEY(value))) || '{}'); } catch { info = {}; }
    out.push({ family: value, expiresAt: new Date(score).toISOString(), ...info });
  }
  return out.sort((a, b) => (a.expiresAt < b.expiresAt ? 1 : -1));
}

export async function untrackFamily(userId, family) {
  const c = requireClient();
  if (userId) await c.zRem(FAMILIES_KEY(userId), family);
  await c.del(FAMILYINFO_KEY(family));
}

/** Store a single-use challenge record. */
export async function putChallenge(id, record, ttlSeconds) {
  await requireClient().set(CHALLENGE_KEY(id), JSON.stringify(record), { EX: ttlSeconds });
}

/** Take a challenge record: atomic get-and-delete, so it can be used once. */
export async function takeChallenge(id) {
  const c = requireClient();
  const key = CHALLENGE_KEY(id);
  const results = await c.multi().get(key).del(key).exec();
  const raw = results[0];
  if (raw === null || raw === undefined) return null;
  try { return JSON.parse(raw); } catch { return null; }
}

/** A short exclusive lock (SET NX EX). Returns true when acquired. */
export async function acquireLock(name, ttlSeconds) {
  const res = await requireClient().set(LOCK_KEY(name), '1', { NX: true, EX: ttlSeconds });
  return res === 'OK';
}

export async function releaseLock(name) {
  await requireClient().del(LOCK_KEY(name));
}

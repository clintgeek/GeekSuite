/**
 * googleHealthService — the ONLY file that talks to Google (OAuth + the Google
 * Health API, https://health.googleapis.com/v4). Everything else reads
 * HealthDaily. DOCS/GOOGLE_HEALTH_PLAN.md is the design; the rules below come
 * from the 2026-12-22 probe against real data:
 *
 *  - STEPS: sum only points whose device.formFactor is WATCH. Google stores
 *    phone and watch steps as separate sources and its own dailyRollUp merges
 *    them (3-20% above Garmin). A day with no watch points is a MISSING day,
 *    never a phone-substituted one.
 *  - CALORIES: `total-calories` (= Garmin BMR + active). Never use Google's
 *    `active-energy-burned`; it is a different definition.
 *  - dailyRollUp ranges are capped at 14 days; chunk. The range `end` date is
 *    exclusive.
 *  - A field with no data is left out, never written as 0.
 */
import crypto from 'node:crypto';
import GoogleHealthConnection from '../models/GoogleHealthConnection.js';
import HealthDaily from '../models/HealthDaily.js';
import logger from '../config/logger.js';

// crypto-vault throws at import time when KEY_VAULT_SECRET is unset. This module
// sits in app.js's import graph, so it is loaded lazily, on first use: importing
// the app (tests, boot-smoke) must not require the key. Same reasoning as
// config/keyVault.js.
let vaultPromise;
const vault = () => (vaultPromise ??= import('@geeksuite/crypto-vault').then((m) => m.default ?? m));

const API = 'https://health.googleapis.com/v4/users/me/dataTypes';
const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
const SCOPE_BASE = 'https://www.googleapis.com/auth/googlehealth';
export const SCOPES = [
  `${SCOPE_BASE}.activity_and_fitness.readonly`,
  `${SCOPE_BASE}.health_metrics_and_measurements.readonly`,
  `${SCOPE_BASE}.sleep.readonly`,
];
const ROLLUP_MAX_DAYS = 14;
const STATE_TTL_MS = 10 * 60 * 1000;

export class GoogleHealthError extends Error {
  constructor(message, { status, code } = {}) {
    super(message);
    this.name = 'GoogleHealthError';
    this.status = status;
    this.code = code;
  }
}

export const isConfigured = (env = process.env) =>
  !!(env.GOOGLE_HEALTH_CLIENT_ID && env.GOOGLE_HEALTH_CLIENT_SECRET);

const redirectUri = (env = process.env) =>
  env.GOOGLE_HEALTH_REDIRECT_URI || 'https://fitnessgeek.clintgeek.com/api/google-health/callback';

// ---------------------------------------------------------------------------
// OAuth state: signed, bound to the user, short-lived. The callback is a
// browser redirect from Google, so it is verified by the state alone rather
// than by a session cookie.
// ---------------------------------------------------------------------------
const stateKey = (env = process.env) => {
  const hex = env.KEY_VAULT_SECRET;
  if (!hex) throw new GoogleHealthError('KEY_VAULT_SECRET is not set');
  return Buffer.from(hex, 'hex');
};
const b64u = (buf) => Buffer.from(buf).toString('base64url');

export function signState(userId, { env = process.env, now = Date.now() } = {}) {
  const body = b64u(JSON.stringify({ u: userId, n: crypto.randomBytes(8).toString('hex'), e: now + STATE_TTL_MS }));
  const sig = b64u(crypto.createHmac('sha256', stateKey(env)).update(body).digest());
  return `${body}.${sig}`;
}

/** @returns {string|null} the user id, or null for anything forged/expired. */
export function verifyState(state, { env = process.env, now = Date.now() } = {}) {
  if (typeof state !== 'string') return null;
  const [body, sig] = state.split('.');
  if (!body || !sig) return null;
  const want = crypto.createHmac('sha256', stateKey(env)).update(body).digest();
  let got;
  try { got = Buffer.from(sig, 'base64url'); } catch { return null; }
  if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) return null;
  try {
    const { u, e } = JSON.parse(Buffer.from(body, 'base64url').toString());
    return u && e > now ? u : null;
  } catch { return null; }
}

export function buildAuthUrl(userId, { env = process.env } = {}) {
  const q = new URLSearchParams({
    client_id: env.GOOGLE_HEALTH_CLIENT_ID,
    redirect_uri: redirectUri(env),
    response_type: 'code',
    scope: SCOPES.join(' '),
    access_type: 'offline',
    prompt: 'consent', // without this Google omits the refresh token on a re-consent
    state: signState(userId, { env }),
  });
  return `${AUTH_URL}?${q}`;
}

// ---------------------------------------------------------------------------
// Token endpoint
// ---------------------------------------------------------------------------
async function tokenRequest(params, { fetchImpl = fetch, env = process.env } = {}) {
  const res = await fetchImpl(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: env.GOOGLE_HEALTH_CLIENT_ID,
      client_secret: env.GOOGLE_HEALTH_CLIENT_SECRET,
      ...params,
    }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new GoogleHealthError(json.error_description || json.error || `token endpoint ${res.status}`, {
      status: res.status, code: json.error,
    });
  }
  return json;
}

export const exchangeCode = (code, opts) =>
  tokenRequest({ grant_type: 'authorization_code', code, redirect_uri: redirectUri(opts?.env) }, opts);

const accessCache = new Map(); // userId -> { token, exp }

async function accessTokenFor(conn, { fetchImpl, env, now = Date.now(), force = false } = {}) {
  const hit = accessCache.get(conn.user_id);
  if (!force && hit && hit.exp - 60_000 > now) return hit.token;
  const refresh = (await vault()).safeDecrypt(conn.refresh_token_enc);
  if (!refresh) {
    throw new GoogleHealthError('stored refresh token could not be decrypted (KEY_VAULT_SECRET mismatch?)', { code: 'undecryptable' });
  }
  const t = await tokenRequest({ grant_type: 'refresh_token', refresh_token: refresh }, { fetchImpl, env });
  accessCache.set(conn.user_id, { token: t.access_token, exp: now + (t.expires_in || 3600) * 1000 });
  return t.access_token;
}

// ---------------------------------------------------------------------------
// Pure normalisers (tested against real-shaped fixtures)
// ---------------------------------------------------------------------------
const pad = (n) => String(n).padStart(2, '0');
export const civilDate = (d) => (d ? `${d.year}-${pad(d.month)}-${pad(d.day)}` : null);

export function addDays(ymd, n) {
  const [y, m, d] = ymd.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

const toCivil = (ymd) => { const [year, month, day] = ymd.split('-').map(Number); return { year, month, day }; };

/** rollupDataPoints -> Map<date, number> using `pick(point)` for the value. */
export function rollupByDay(res, pick) {
  const out = new Map();
  for (const p of res?.rollupDataPoints || []) {
    const date = civilDate(p.civilStartTime?.date);
    const v = pick(p);
    if (date && Number.isFinite(v)) out.set(date, v);
  }
  return out;
}

/** Sum step points per civil day, WATCH-sourced only. */
export function sumWatchSteps(points) {
  const out = new Map();
  for (const p of points || []) {
    if (p.dataSource?.device?.formFactor !== 'WATCH') continue;
    const date = civilDate(p.steps?.interval?.civilStartTime?.date);
    const n = Number(p.steps?.count);
    if (!date || !Number.isFinite(n)) continue;
    out.set(date, (out.get(date) || 0) + n);
  }
  return out;
}

export function restingHrByDay(points) {
  const out = new Map();
  for (const p of points || []) {
    const date = civilDate(p.dailyRestingHeartRate?.date);
    const bpm = Number(p.dailyRestingHeartRate?.beatsPerMinute);
    if (date && Number.isFinite(bpm)) out.set(date, bpm);
  }
  return out;
}

const offsetSeconds = (s) => Number.parseInt(String(s || '0s'), 10) || 0;

/**
 * Main sleeps per day. A night belongs to the local date it ENDS on (the wake
 * date, which is how Garmin dates it). Naps (mainSleep false) are ignored.
 */
export function sleepByDay(points) {
  const out = new Map();
  for (const p of points || []) {
    const s = p.sleep;
    if (!s || s.metadata?.mainSleep === false) continue;
    const end = Date.parse(s.interval?.endTime);
    if (!Number.isFinite(end)) continue;
    const date = new Date(end + offsetSeconds(s.interval?.endUtcOffset) * 1000).toISOString().slice(0, 10);
    const stages = Object.fromEntries((s.summary?.stagesSummary || []).map((x) => [x.type, Number(x.minutes)]));
    const rec = {
      asleepMin: Number(s.summary?.minutesAsleep),
      deepMin: stages.DEEP,
      lightMin: stages.LIGHT,
      remMin: stages.REM,
      awakeMin: Number(s.summary?.minutesAwake),
      start: new Date(s.interval.startTime),
      end: new Date(end),
    };
    const prev = out.get(date);
    if (!prev) { out.set(date, rec); continue; }
    // Two main sleeps ending the same local day: add the durations.
    for (const k of ['asleepMin', 'deepMin', 'lightMin', 'remMin', 'awakeMin']) {
      if (Number.isFinite(rec[k])) prev[k] = (prev[k] || 0) + rec[k];
    }
    if (rec.start < prev.start) prev.start = rec.start;
    if (rec.end > prev.end) prev.end = rec.end;
  }
  return out;
}

/** Fold the per-metric maps into one record per date; absent stays absent. */
export function mergeDays({ steps, distanceMm, kcal, rhr, sleep }) {
  const dates = new Set([...steps.keys(), ...distanceMm.keys(), ...kcal.keys(), ...rhr.keys(), ...sleep.keys()]);
  const rows = [];
  for (const date of [...dates].sort()) {
    const row = { date };
    if (steps.has(date)) row.steps = steps.get(date);
    if (distanceMm.has(date)) row.distanceM = Math.round(distanceMm.get(date) / 1000);
    if (kcal.has(date)) row.totalKcal = Math.round(kcal.get(date));
    if (rhr.has(date)) row.restingHr = rhr.get(date);
    if (sleep.has(date)) row.sleep = sleep.get(date);
    rows.push(row);
  }
  return rows;
}

// ---------------------------------------------------------------------------
// API calls
// ---------------------------------------------------------------------------
async function api(path, { token, body, fetchImpl = fetch }) {
  const res = await fetchImpl(`${API}/${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new GoogleHealthError(json?.error?.message || `Google Health API ${res.status}`, { status: res.status, code: json?.error?.status });
  }
  return json;
}

async function listAll(path, query, ctx) {
  const all = [];
  let pageToken;
  do {
    const q = new URLSearchParams({ ...query, ...(pageToken ? { pageToken } : {}) });
    const res = await api(`${path}?${q}`, ctx);
    all.push(...(res.dataPoints || []));
    pageToken = res.nextPageToken;
  } while (pageToken);
  return all;
}

async function rollup(type, start, endInclusive, ctx) {
  const merged = { rollupDataPoints: [] };
  for (let s = start; s <= endInclusive; s = addDays(s, ROLLUP_MAX_DAYS)) {
    const e = [addDays(s, ROLLUP_MAX_DAYS - 1), endInclusive].sort()[0];
    const res = await api(`${type}/dataPoints:dailyRollUp`, {
      ...ctx,
      body: { range: { start: { date: toCivil(s) }, end: { date: toCivil(addDays(e, 1)) } } },
    });
    merged.rollupDataPoints.push(...(res.rollupDataPoints || []));
  }
  return merged;
}

/** Fetch [start, end] (inclusive local dates) and return merged day rows. */
export async function fetchDays(token, start, end, { fetchImpl } = {}) {
  const ctx = { token, fetchImpl };
  const next = addDays(end, 1);
  const [stepPts, dist, kcal, rhrPts, sleepPts] = await Promise.all([
    listAll('steps/dataPoints', {
      pageSize: '10000',
      filter: `steps.interval.civil_start_time >= "${start}" AND steps.interval.civil_start_time < "${next}"`,
    }, ctx),
    rollup('distance', start, end, ctx),
    rollup('total-calories', start, end, ctx),
    listAll('daily-resting-heart-rate/dataPoints', {
      filter: `daily_resting_heart_rate.date >= "${start}"`,
    }, ctx),
    // reconcile merges overlapping sources into one sleep record per night
    listAll('sleep/dataPoints:reconcile', { filter: `sleep.interval.civil_end_time >= "${start}"` }, ctx),
  ]);
  const inRange = (m) => new Map([...m].filter(([d]) => d >= start && d <= end));
  return mergeDays({
    steps: sumWatchSteps(stepPts),
    distanceMm: rollupByDay(dist, (p) => Number(p.distance?.millimetersSum)),
    kcal: rollupByDay(kcal, (p) => Number(p.totalCalories?.kcalSum)),
    rhr: inRange(restingHrByDay(rhrPts)),
    sleep: inRange(sleepByDay(sleepPts)),
  });
}

// ---------------------------------------------------------------------------
// Connection lifecycle + sync
// ---------------------------------------------------------------------------
export async function saveConnection(userId, tokens) {
  if (!tokens.refresh_token) {
    throw new GoogleHealthError('Google returned no refresh token; reconnect and approve access', { code: 'no_refresh_token' });
  }
  const granted = String(tokens.scope || '').split(/\s+/).filter(Boolean);
  const missing = SCOPES.filter((s) => !granted.includes(s));
  const doc = {
    refresh_token_enc: (await vault()).encrypt(tokens.refresh_token),
    scopes: granted,
    status: missing.length ? 'needs_reconnect' : 'connected',
    status_reason: missing.length ? 'scopes' : null,
    connected_at: new Date(),
    last_sync_error: null,
  };
  await GoogleHealthConnection.findOneAndUpdate({ user_id: userId }, { $set: doc, $setOnInsert: { user_id: userId } }, { upsert: true });
  accessCache.delete(userId);
  return { missingScopes: missing };
}

export async function getStatus(userId, env = process.env) {
  const conn = await GoogleHealthConnection.findOne({ user_id: userId }).lean();
  return {
    configured: isConfigured(env),
    connected: !!conn && conn.status === 'connected',
    status: conn ? conn.status : 'not_connected',
    reason: conn?.status_reason || null,
    lastSyncAt: conn?.last_sync_at || null,
    lastSyncError: conn?.last_sync_error || null,
    connectedAt: conn?.connected_at || null,
    // Which source the daily screens read (healthSourceService). No row = garmin.
    source: conn?.health_source === 'google' ? 'google' : 'garmin',
  };
}

export async function disconnect(userId, { fetchImpl = fetch } = {}) {
  const conn = await GoogleHealthConnection.findOne({ user_id: userId });
  if (!conn) return { removed: false };
  const refresh = (await vault()).safeDecrypt(conn.refresh_token_enc);
  if (refresh) {
    // Best effort: a failed revoke must not leave the token stored here.
    try {
      await fetchImpl(REVOKE_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token: refresh }),
      });
    } catch (err) {
      logger.warn({ err: err.message }, 'google-health: revoke failed; token wiped locally anyway');
    }
  }
  await GoogleHealthConnection.deleteOne({ user_id: userId });
  accessCache.delete(userId);
  return { removed: true };
}

const today = (now = new Date()) => now.toISOString().slice(0, 10);

/**
 * Pull [today-days+1 .. today+0] for one user and upsert HealthDaily.
 * Idempotent. Marks the connection needs_reconnect on invalid_grant.
 */
export async function syncUser(userId, { days = 3, fetchImpl, env = process.env, now = new Date() } = {}) {
  const conn = await GoogleHealthConnection.findOne({ user_id: userId });
  if (!conn) throw new GoogleHealthError('not connected', { code: 'not_connected' });
  if (conn.status !== 'connected') throw new GoogleHealthError('needs reconnect', { code: 'needs_reconnect' });
  // Days are LOCAL dates; "today" in UTC can be tomorrow's date for the user
  // in the evening, so cover one extra day at the leading edge.
  const end = addDays(today(now), 1);
  const start = addDays(end, -(days));
  try {
    let token = await accessTokenFor(conn, { fetchImpl, env });
    let rows;
    try {
      rows = await fetchDays(token, start, end, { fetchImpl });
    } catch (err) {
      if (err.status !== 401) throw err;
      token = await accessTokenFor(conn, { fetchImpl, env, force: true });
      rows = await fetchDays(token, start, end, { fetchImpl });
    }
    const fetchedAt = new Date();
    if (rows.length) {
      await HealthDaily.bulkWrite(rows.map(({ date, ...fields }) => ({
        updateOne: {
          filter: { user_id: userId, date, source: 'google' },
          update: { $set: { ...fields, fetchedAt }, $setOnInsert: { user_id: userId, date, source: 'google' } },
          upsert: true,
        },
      })));
    }
    await GoogleHealthConnection.updateOne({ user_id: userId }, { $set: { last_sync_at: fetchedAt, last_sync_error: null } });
    return { days: rows.length, start, end };
  } catch (err) {
    if (err.code === 'invalid_grant') {
      await GoogleHealthConnection.updateOne({ user_id: userId }, { $set: { status: 'needs_reconnect', status_reason: 'invalid_grant', last_sync_error: 'Google revoked access' } });
      accessCache.delete(userId);
    } else {
      await GoogleHealthConnection.updateOne({ user_id: userId }, { $set: { last_sync_error: String(err.message).slice(0, 200) } });
    }
    throw err;
  }
}

export async function syncAll(opts) {
  const conns = await GoogleHealthConnection.find({ status: 'connected' }).select('user_id').lean();
  const results = [];
  for (const { user_id } of conns) {
    try { results.push({ user_id, ...(await syncUser(user_id, opts)) }); } catch (err) {
      logger.warn({ user: user_id, err: err.message, code: err.code }, 'google-health: sync failed');
      results.push({ user_id, error: err.code || err.message });
    }
  }
  return results;
}

/** Scheduler hook, same shape as startBodyCompFolderImport(): { stop }. */
export function startGoogleHealthSync({ intervalMs = 30 * 60 * 1000, env = process.env } = {}) {
  if (!isConfigured(env)) {
    logger.info('google-health: GOOGLE_HEALTH_CLIENT_ID/SECRET not set; sync disabled');
    return { stop: async () => {} };
  }
  let running = false;
  const tick = async () => {
    if (running) return; // never overlap a slow run
    running = true;
    try { await syncAll(); } catch (err) { logger.error({ err }, 'google-health: sync loop error'); } finally { running = false; }
  };
  const first = setTimeout(tick, 60_000);
  const timer = setInterval(tick, intervalMs);
  first.unref?.(); timer.unref?.();
  logger.info({ everyMin: intervalMs / 60000 }, 'google-health: sync enabled');
  return { stop: async () => { clearTimeout(first); clearInterval(timer); } };
}

export default {
  isConfigured, buildAuthUrl, verifyState, exchangeCode, saveConnection, getStatus, disconnect, syncUser, syncAll, startGoogleHealthSync,
};

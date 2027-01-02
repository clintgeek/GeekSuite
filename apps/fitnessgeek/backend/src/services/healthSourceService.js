// The seam between the daily screens and where their numbers come from.
//
// A user is on 'garmin' (the old garminConnectService path) unless their
// GoogleHealthConnection says health_source: 'google'. Then the daily and
// sleep answers are built from the stored HealthDaily rows, in the SAME shape
// the Garmin path returns, so no gateway field and no screen has to change.
//
// Rules (GOOGLE_HEALTH_PLAN.md):
// - A value Google does not give is null, never 0 and never a guess. Google
//   gives total calories (BMR + active), not "calories from activity", so
//   activeCalories is null on this path and totalCalories carries the total.
// - A day with no row answers nulls plus `missing: true`; it is not an error.
// - Today's row is a running total; it says `partial: true`.
// - needs_reconnect is passed through as `stale: true` with lastSyncAt, so a
//   screen can say the numbers stopped, instead of showing them as current.
import GoogleHealthConnection from '../models/GoogleHealthConnection.js';
import HealthDaily from '../models/HealthDaily.js';
import garmin from './garminConnectService.js';
import influxService, { InfluxUnavailableError } from './influxService.js';
import UserSettings from '../models/UserSettings.js';
import { mayReadInflux } from '../lib/influxOwner.js';

export const SOURCES = ['garmin', 'google'];

const YMD = /^\d{4}-\d{2}-\d{2}$/;
const isRealDay = (s) => {
  if (typeof s !== 'string' || !YMD.test(s)) return false;
  const t = Date.parse(`${s}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === s;
};

/** Today as YYYY-MM-DD in the app's time zone (HealthDaily dates are local days). */
export function localToday({ now = new Date(), timeZone = process.env.APP_TIMEZONE || process.env.TZ || 'America/Chicago' } = {}) {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

async function connectionFor(userId) {
  return GoogleHealthConnection.findOne({ user_id: userId }).lean();
}

/** 'garmin' | 'google' for this user. No connection means garmin. */
export async function getSource(userId) {
  const conn = await connectionFor(userId);
  return conn?.health_source === 'google' ? 'google' : 'garmin';
}

/**
 * Switch a user's source. Switching to google needs a connection; switching
 * to garmin always works (it is the way back).
 */
export async function setSource(userId, source) {
  if (!SOURCES.includes(source)) {
    const err = new Error(`source must be one of ${SOURCES.join(', ')}`);
    err.status = 400;
    throw err;
  }
  const conn = await connectionFor(userId);
  if (!conn) {
    if (source === 'garmin') return { source: 'garmin' };
    const err = new Error('Connect Google Health before switching to it');
    err.status = 409;
    throw err;
  }
  // A connection Google stopped honouring (lapsed token, a scope unticked)
  // has nothing fresh to read. Someone already on google who lapses stays
  // there and is shown stale; switching onto it is refused.
  if (source === 'google' && conn.status !== 'connected') {
    const err = new Error('Reconnect Google Health before switching to it');
    err.status = 409;
    throw err;
  }
  await GoogleHealthConnection.updateOne({ user_id: userId }, { $set: { health_source: source } });
  return { source };
}

async function googleRow(userId, date) {
  return HealthDaily.findOne({ user_id: userId, date, source: 'google' }).lean();
}

function meta(conn, row, date, today) {
  return {
    source: 'google',
    missing: !row,
    partial: date === today,
    stale: conn?.status === 'needs_reconnect',
    fetchedAt: row?.fetchedAt ? new Date(row.fetchedAt).toISOString() : null,
    lastSyncAt: conn?.last_sync_at || null,
  };
}

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** Garmin-shaped daily summary from a HealthDaily row. */
export function dailyFromRow(row, date) {
  return {
    date,
    steps: num(row?.steps),
    activeCalories: null, // Google has no "calories from activity"; see header
    totalCalories: num(row?.totalKcal),
    distanceM: num(row?.distanceM),
    restingHR: num(row?.restingHr),
    heartRate: null,
    weightLbs: null,
    sleepMinutes: num(row?.sleep?.asleepMin),
  };
}

/** Garmin-shaped sleep answer from a HealthDaily row. Fields Google lacks stay null. */
export function sleepFromRow(row, date) {
  const s = row?.sleep || {};
  const iso = (d) => (d ? new Date(d).toISOString() : null);
  return {
    date,
    totalSleepMinutes: num(s.asleepMin),
    deepSleepMinutes: num(s.deepMin),
    lightSleepMinutes: num(s.lightMin),
    remSleepMinutes: num(s.remMin),
    awakeSleepMinutes: num(s.awakeMin),
    sleepStartTime: iso(s.start),
    sleepEndTime: iso(s.end),
    sleepScore: null,
    sleepQuality: null,
    sleepFeedback: null,
    sleepInsight: null,
    restlessMoments: null,
    awakeCount: null,
    restingHeartRate: num(row?.restingHr),
    avgSleepHeartRate: null,
    avgOvernightHrv: null,
    hrvStatus: null,
    avgSpO2: null,
  };
}

function resolveDate(date, today) {
  if (date == null || date === '') return today;
  // The shape alone lets 2026-99-99 through (a RangeError later) and rolls
  // 2026-02-30 into March. The day has to survive a round trip.
  if (!isRealDay(date)) {
    const err = new Error('date must be a real YYYY-MM-DD day');
    err.status = 400;
    throw err;
  }
  return date;
}

export async function getDaily(userId, date, { garminImpl = garmin, today = localToday() } = {}) {
  const conn = await connectionFor(userId);
  if (conn?.health_source !== 'google') return garminImpl.getDaily(userId, date);
  const day = resolveDate(date, today);
  const row = await googleRow(userId, day);
  return { ...dailyFromRow(row, day), ...meta(conn, row, day, today) };
}

export async function getSleep(userId, date, { garminImpl = garmin, today = localToday() } = {}) {
  const conn = await connectionFor(userId);
  if (conn?.health_source !== 'google') return garminImpl.getSleepData(userId, date);
  const day = resolveDate(date, today);
  const row = await googleRow(userId, day);
  return { ...sleepFromRow(row, day), ...meta(conn, row, day, today) };
}

// ---------------------------------------------------------------------------
// Side-by-side: Google vs Garmin for the same days. This is the phase-2 gate
// (Chef looks at it before his account switches), so it shows both raw
// numbers and only judges "close" against stated tolerances. A side with no
// reading is null, and a metric with a null side has no verdict.
// ---------------------------------------------------------------------------
export const TOLERANCE = {
  steps: { pct: 0.02 },
  distanceM: { pct: 0.03 },
  totalKcal: { pct: 0.05 },
  restingHr: { abs: 2 },
  sleepMin: { abs: 15 },
};
export const COMPARE_MAX_DAYS = 31;

export function agrees(metric, a, b) {
  if (a == null || b == null) return null;
  const t = TOLERANCE[metric];
  if (t.abs != null) return Math.abs(a - b) <= t.abs;
  const base = Math.max(Math.abs(a), Math.abs(b));
  return base === 0 ? true : Math.abs(a - b) / base <= t.pct;
}

const googleSide = (row) => (row ? {
  steps: num(row.steps), distanceM: num(row.distanceM), totalKcal: num(row.totalKcal),
  restingHr: num(row.restingHr), sleepMin: num(row.sleep?.asleepMin),
} : null);

const garminSide = (p) => (p ? {
  steps: num(p.steps), distanceM: num(p.distanceM), totalKcal: num(p.totalKcal),
  restingHr: num(p.restingHR), sleepMin: num(p.sleepMin),
} : null);

function addDaysYmd(ymd, n) {
  return new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
}

export async function compare(userId, { end, days = 14, today = localToday(), influx = influxService } = {}) {
  const last = resolveDate(end, today);
  const n = Math.min(COMPARE_MAX_DAYS, Math.max(1, Number.isInteger(days) ? days : 14));
  const first = addDaysYmd(last, -(n - 1));

  const rows = await HealthDaily.find({ user_id: userId, source: 'google', date: { $gte: first, $lte: last } }).lean();
  const byDate = new Map((rows || []).map((r) => [r.date, r]));

  let garmin = { available: false, reason: 'not_enabled' };
  let points = new Map();
  const settings = await UserSettings.getOrCreate(userId);
  if (mayReadInflux(userId, settings)) {
    try {
      const t = await influx.getDailyTrends(last, n);
      garmin = t.available ? { available: true } : { available: false, reason: 'no_data' };
      points = new Map((t.days || []).map((p) => [p.date, p]));
    } catch (err) {
      if (!(err instanceof InfluxUnavailableError)) throw err;
      garmin = { available: false, reason: 'unavailable' };
    }
  }

  const out = [];
  for (let d = first; d <= last; d = addDaysYmd(d, 1)) {
    const g = googleSide(byDate.get(d));
    const m = garmin.available ? garminSide(points.get(d)) : null;
    const agree = {};
    for (const k of Object.keys(TOLERANCE)) agree[k] = agrees(k, g?.[k], m?.[k]);
    out.push({ date: d, partial: d === today, google: g, garmin: m, agree });
  }
  return { start: first, end: last, garmin, tolerance: TOLERANCE, days: out };
}

export default { SOURCES, localToday, getSource, setSource, getDaily, getSleep, dailyFromRow, sleepFromRow, compare, agrees, TOLERANCE };

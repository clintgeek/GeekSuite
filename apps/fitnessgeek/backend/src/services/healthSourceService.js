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

export const SOURCES = ['garmin', 'google'];

const YMD = /^\d{4}-\d{2}-\d{2}$/;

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
  if (!YMD.test(date)) {
    const err = new Error('date must be YYYY-MM-DD');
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

export default { SOURCES, localToday, getSource, setSource, getDaily, getSleep, dailyFromRow, sleepFromRow };

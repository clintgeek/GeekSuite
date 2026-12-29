/**
 * What a set of readings can honestly say: the one place the Blood pressure
 * page, its report and the doctor's summary get their averages, their trend
 * and the "that reading was very high" state from.
 *
 * AN AVERAGE NEEDS READINGS ON THREE DIFFERENT DAYS. Home-monitoring guidance
 * asks for repeated readings over several days; one reading (or four in one
 * bad evening) used to be drawn as "Average, last 7 days" with no count.
 */
import { localDateString, utcDateString } from '@geeksuite/utils';
import { BP_STAGES, categorizeBP } from '../../utils/bpUtils.js';
import { isDayResolutionInstant, newestReadingFirst } from './bpTimeUtils.js';

export const MIN_AVERAGE_DAYS = 3;
/** The trend compares two halves; each needs this many readings... */
export const MIN_TREND_HALF = 3;
/** ...and the first and last reading must be at least this many days apart. */
export const MIN_TREND_SPAN_DAYS = 5;
/** Closer than this (mmHg, top number) is "Steady". */
export const TREND_STEADY_POINTS = 3;
const CRISIS_HOURS = 24;

const DAY_MS = 86400000;
const usable = (l) => l && Number(l.systolic) > 0 && Number(l.diastolic) > 0;

/** The calendar day a reading belongs to, YYYY-MM-DD. */
export const readingDay = (log) => utcDateString(log?.log_date || log?.measured_at);

const daysBefore = (ymd, n) => new Date(Date.parse(`${ymd}T00:00:00Z`) - n * DAY_MS).toISOString().slice(0, 10);

/** Readings from the last `n` calendar days, today included, newest first. */
export function inLastDays(logs, n, today = localDateString()) {
  const first = daysBefore(today, n - 1);
  return (Array.isArray(logs) ? logs : []).filter((l) => usable(l) && readingDay(l) >= first).sort(newestReadingFirst);
}

/**
 * The average of `logs`, how many readings and days it is from, and whether
 * that is enough to be called one. Null with no readings.
 */
export function bpAverage(logs) {
  const rows = (Array.isArray(logs) ? logs : []).filter(usable);
  if (!rows.length) return null;
  const mean = (k) => Math.round(rows.reduce((sum, l) => sum + Number(l[k]), 0) / rows.length);
  const days = new Set(rows.map(readingDay)).size;
  return { systolic: mean('systolic'), diastolic: mean('diastolic'), count: rows.length, days, enough: days >= MIN_AVERAGE_DAYS };
}

export const readingsWord = (n) => `${n} ${n === 1 ? 'reading' : 'readings'}`;

/**
 * The newer half of the readings against the older half, by the top number.
 * Null when there is too little to say anything.
 *
 * @returns {{direction: 'up'|'down'|'steady', newer: {count, systolic}, older: {count, systolic}}|null}
 */
export function bpTrend(logs) {
  const rows = (Array.isArray(logs) ? logs : []).filter(usable).sort(newestReadingFirst);
  const mid = Math.floor(rows.length / 2);
  if (mid < MIN_TREND_HALF) return null;
  const days = rows.map(readingDay).sort();
  if ((Date.parse(days[days.length - 1]) - Date.parse(days[0])) / DAY_MS < MIN_TREND_SPAN_DAYS) return null;
  // NEWEST FIRST: the first slice is the newer one. This was once read the
  // other way round and a rising pressure said "Coming down".
  const half = (part) => ({ count: part.length, systolic: part.reduce((sum, l) => sum + Number(l.systolic), 0) / part.length });
  const newer = half(rows.slice(0, mid));
  const older = half(rows.slice(mid));
  const diff = newer.systolic - older.systolic;
  const direction = diff > TREND_STEADY_POINTS ? 'up' : diff < -TREND_STEADY_POINTS ? 'down' : 'steady';
  return { direction, newer, older };
}

const timed = (log) => Boolean(log.measured_at) && !isDayResolutionInstant(log.measured_at);

/** Was `a` certainly taken after `b`? A reading with no time only knows its day. */
const takenAfter = (a, b) => (timed(a) && timed(b)
  ? new Date(a.measured_at) > new Date(b.measured_at)
  : readingDay(a) > readingDay(b));

/**
 * The reading in the crisis band that still matters: taken in the last 24
 * hours, with no lower (non-crisis) reading after it. It does not look at any
 * average: a 190/125 inside a mild week is still a 190/125.
 */
export function activeCrisis(logs, now = new Date()) {
  const rows = (Array.isArray(logs) ? logs : []).filter(usable).sort(newestReadingFirst);
  const isCrisis = (l) => categorizeBP(l.systolic, l.diastolic).stage === BP_STAGES.CRISIS;
  const recent = (l) => (timed(l)
    ? now - new Date(l.measured_at) < CRISIS_HOURS * 3600000
    // Day known, time not: today or yesterday could be within 24 hours.
    : readingDay(l) >= daysBefore(localDateString(now), 1));
  return rows.find((l) => isCrisis(l) && recent(l) && !rows.some((other) => !isCrisis(other) && takenAfter(other, l))) || null;
}

/**
 * Shaping for the Garmin/InfluxDB intraday charts (`IntradayDashboard`).
 *
 * They used to be chart.js charts declaring `scales.x.type: 'time'` — which
 * never worked: nothing registered chart.js's `TimeScale`, so the
 * detailed charts threw "time is not a registered scale" the moment they
 * rendered. Q52a replaced them with @nivo/line, whose time scale needs the x
 * values to arrive as real `Date` objects. That is all this module does:
 * parse once, drop the rows that will not parse, and hand back a nivo series.
 */

import { shortDay, clockTime } from '../utils/dates.js';

/** A `Date` if the value parses, otherwise null. */
export const toDate = (value) => {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (value == null || value === '') return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

/**
 * `[{ time, value }]` → `[{ id, color, data: [{ x: Date, y: number }] }]`,
 * sorted by time. Returns `[]` — not a series with an empty `data` array —
 * when there is nothing to draw, so callers can render their empty state with
 * one length check.
 *
 * @param {Array<{time: *, value: *}>} rows
 * @param {string} id      series id (also the tooltip's label)
 * @param {string} color   stroke colour
 */
export const toTimeSeries = (rows, id, color) => {
  if (!Array.isArray(rows) || rows.length === 0) return [];

  const data = rows
    .map((row) => {
      const x = toDate(row?.time);
      // `Number(null)` is 0 and `Number('')` is 0, so a missing reading has to
      // be rejected BEFORE the numeric coercion — otherwise a gap in the
      // sensor feed draws as a genuine zero.
      const raw = row?.value;
      if (raw == null || raw === '') return null;
      const y = Number(raw);
      if (!x || !Number.isFinite(y)) return null;
      return { x, y };
    })
    .filter(Boolean)
    .sort((a, b) => a.x - b.x);

  if (data.length === 0) return [];
  return [{ id, color, data }];
};

/**
 * The value the chart's y axis starts at, which is also where its shaded
 * fill must stop.
 *
 * Nivo fills an area down to `areaBaselineValue`, which defaults to 0. On a
 * measure whose axis does not start at 0 (heart rate, 50 to 140) the fill
 * therefore ran far below the plot, straight over the time labels. The
 * charts pass this one number as the y scale's `min` AND as the baseline, so
 * the fill ends exactly on the axis.
 *
 * A fixed `range` (stress and Body Battery are 0 to 100) wins. Otherwise it
 * is the lowest reading rounded down to a ten, with a little air under the
 * line, and never below zero for readings that are not negative.
 *
 * @param {Array} series what `toTimeSeries` returned
 * @param {[number, number]|null} [range]
 */
export const chartFloor = (series, range) => {
  if (Array.isArray(range) && Number.isFinite(range[0])) return range[0];
  const ys = (series?.[0]?.data || []).map((p) => p?.y).filter(Number.isFinite);
  if (ys.length === 0) return 0;
  const lowest = Math.min(...ys);
  const floor = Math.floor((lowest - 1) / 10) * 10;
  return lowest >= 0 ? Math.max(0, floor) : floor;
};

/**
 * The tooltip's time text: "2:05 PM" by default, "Sep 6, 2:05 PM" for the
 * detailed charts. No zero-padded hours (review U-5).
 */
export const formatClockTime = (value, { withDate = false } = {}) => {
  const date = toDate(value);
  if (!date) return '';
  return withDate ? `${shortDay(date)}, ${clockTime(date)}` : clockTime(date);
};


/**
 * The InfluxDB intraday payload → `{ metric: [{ time, value }] }`.
 *
 * `GET /api/influx/intraday/:from/:to` returns the raw InfluxQL rows, so each
 * series carries the MEASUREMENT'S OWN column name — `HeartRate`,
 * `stressLevel`, `BodyBatteryLevel`, `BreathingRate` — not a uniform `value`
 * (backend/src/services/influxService.js). This maps
 * those names across.
 *
 * `point.value` is still accepted as a fallback: it is what a caller that has
 * already normalised (or a fixture) hands over.
 */
const METRIC_FIELDS = {
  heartRate: 'HeartRate',
  stress: 'stressLevel',
  bodyBattery: 'BodyBatteryLevel',
  breathing: 'BreathingRate',
};

/**
 * Readings that are codes, not measurements.
 *
 * Garmin writes stress as -1 ("not enough data") and -2 ("during activity")
 * alongside real 0-100 levels — 31 of 480 readings on 2026-09-21. Passed
 * through, they drew as dips to -2 on the sparkline and could become the
 * card's headline number. A code is dropped here, once, for every panel that
 * reads intraday stress.
 */
const isSentinel = (metric, value) => metric === 'stress' && typeof value === 'number' && value < 0;

export const normalizeIntraday = (response) => {
  const out = {};
  for (const [metric, field] of Object.entries(METRIC_FIELDS)) {
    const rows = Array.isArray(response?.[metric]) ? response[metric] : [];
    out[metric] = rows
      .map((point) => ({
        time: point?.time,
        value: point?.[field] ?? point?.value,
      }))
      .filter((point) => !isSentinel(metric, point.value));
  }
  return out;
};

export const EMPTY_INTRADAY = Object.freeze({
  heartRate: [], stress: [], bodyBattery: [], breathing: [],
});

export default { toDate, toTimeSeries, chartFloor, formatClockTime, normalizeIntraday, EMPTY_INTRADAY };

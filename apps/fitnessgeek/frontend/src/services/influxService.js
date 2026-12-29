/**
 * Influx Service — direct REST client for the fitnessgeek backend's
 * InfluxDB-powered health endpoints.
 *
 * These routes live under /api/influx/* on the fitnessgeek backend and are
 * NOT part of the GraphQL schema, so they bypass the apiService proxy entirely.
 * Same pattern as foodService and userService.
 *
 * All methods return the raw response payload (what axios calls `response.data`)
 * so callers can read fields like `response.heartRate` directly, matching the
 * existing consumer expectations.
 */

import { localDateString } from '@geeksuite/utils';
import { restClient as restApi } from './restClient.js';

const unwrap = (response) => response?.data ?? response;

export const influxService = {
  /**
   * Check InfluxDB connection / service status.
   * @returns { connected, database, measurementCount, ... }
   */
  async getStatus() {
    return unwrap(await restApi.get('/influx/status'));
  },

  /**
   * Daily Garmin trends — DOCS/FITNESSGEEK_TRENDS_PLAN.md §3. One point per
   * calendar day, oldest first, for the `days` ending at `end` (the caller's
   * local YYYY-MM-DD — the server never guesses "today"):
   *
   *   { available: boolean,
   *     days: [{ date, restingHR, overnightHRV, sleepScore, sleepHours, steps,
   *              moderateMin, vigorousMin, activeKcal, stressMean,
   *              bodyBatteryHigh, bodyBatteryLow, fitnessAge }],   // null = no reading
   *     fitnessAge: { current, chronological, achievable } | null,
   *     activeKcal30: { mean, days } | null }                      // for the wizard
   *
   * Raw daily values only; every average, change and sparkline is smoothed
   * client-side through @geeksuite/utils bodyComp.js (the smoothing rule).
   */
  async getTrends({ days = 90, end } = {}) {
    // The browser owns the calendar day. With no `end` the server falls back
    // to ITS today, which is UTC: from 6 or 7pm Central that is tomorrow, and
    // the window ends on a day that has not happened here yet.
    const qp = new URLSearchParams({ days: String(days), end: end || localDateString() });
    return unwrap(await restApi.get(`/influx/trends?${qp}`));
  },
};

export default influxService;

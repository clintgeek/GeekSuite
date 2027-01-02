// Phase 2 of DOCS/GOOGLE_HEALTH_PLAN.md: the garmin|google seam. Numbers are
// made up (public repo); shapes are the HealthDaily rows phase 1 writes.
import { describe, test, expect, jest, beforeEach, afterAll } from '@jest/globals';
const mod = (p) => new URL(p, import.meta.url).pathname;

const lean = (v) => ({ lean: async () => v });
const conn = { findOne: jest.fn(), updateOne: jest.fn() };
const daily = { findOne: jest.fn(), find: jest.fn() };
const settings = { getOrCreate: jest.fn(async () => ({ influxEnabled: true })) };
class InfluxUnavailableError extends Error {}
const influx = { getDailyTrends: jest.fn() };
const garmin = { getDaily: jest.fn(async () => ({ from: 'garmin-daily' })), getSleepData: jest.fn(async () => ({ from: 'garmin-sleep' })) };
jest.unstable_mockModule(mod('../../models/GoogleHealthConnection.js'), () => ({ __esModule: true, default: conn }));
jest.unstable_mockModule(mod('../../models/HealthDaily.js'), () => ({ __esModule: true, default: daily }));
jest.unstable_mockModule(mod('../../models/UserSettings.js'), () => ({ __esModule: true, default: settings }));
jest.unstable_mockModule(mod('../../services/influxService.js'), () => ({ __esModule: true, default: influx, InfluxUnavailableError }));
jest.unstable_mockModule(mod('../../services/garminConnectService.js'), () => ({ __esModule: true, default: garmin }));

const svc = await import('../../services/healthSourceService.js');

const ROW = {
  user_id: 'u1', date: '2026-12-20', source: 'google',
  steps: 8000, distanceM: 6000, totalKcal: 2500, restingHr: 55,
  sleep: { asleepMin: 400, deepMin: 60, lightMin: 250, remMin: 90, awakeMin: 20, start: new Date('2026-12-20T04:00:00Z'), end: new Date('2026-12-20T11:00:00Z') },
  fetchedAt: new Date('2026-12-21T03:00:00Z'),
};
const GOOGLE = { user_id: 'u1', health_source: 'google', status: 'connected', last_sync_at: new Date('2026-12-21T03:00:00Z') };

beforeEach(() => {
  jest.clearAllMocks();
  conn.findOne.mockReturnValue(lean(null));
  daily.findOne.mockReturnValue(lean(null));
});

describe('source selection', () => {
  test('no connection: the Garmin path answers, untouched', async () => {
    await expect(svc.getDaily('u1', '2026-12-20', { today: '2026-12-22' })).resolves.toEqual({ from: 'garmin-daily' });
    await expect(svc.getSleep('u1', '2026-12-20', { today: '2026-12-22' })).resolves.toEqual({ from: 'garmin-sleep' });
    expect(daily.findOne).not.toHaveBeenCalled();
  });

  test('connected but still on garmin: connecting alone does not switch', async () => {
    conn.findOne.mockReturnValue(lean({ ...GOOGLE, health_source: 'garmin' }));
    await expect(svc.getDaily('u1', '2026-12-20', { today: '2026-12-22' })).resolves.toEqual({ from: 'garmin-daily' });
    expect(daily.findOne).not.toHaveBeenCalled();
  });

  test('on google: reads the google HealthDaily row, never Garmin', async () => {
    conn.findOne.mockReturnValue(lean(GOOGLE));
    daily.findOne.mockReturnValue(lean(ROW));
    const d = await svc.getDaily('u1', '2026-12-20', { today: '2026-12-22' });
    expect(garmin.getDaily).not.toHaveBeenCalled();
    expect(daily.findOne).toHaveBeenCalledWith({ user_id: 'u1', date: '2026-12-20', source: 'google' });
    expect(d).toMatchObject({ date: '2026-12-20', steps: 8000, distanceM: 6000, totalCalories: 2500, restingHR: 55, sleepMinutes: 400, source: 'google', missing: false, partial: false, stale: false });
  });
});

describe('google answers never invent numbers', () => {
  beforeEach(() => conn.findOne.mockReturnValue(lean(GOOGLE)));

  test('activeCalories is null: Google gives a total, not calories from activity', async () => {
    daily.findOne.mockReturnValue(lean(ROW));
    const d = await svc.getDaily('u1', '2026-12-20', { today: '2026-12-22' });
    expect(d.activeCalories).toBeNull();
    expect(d.totalCalories).toBe(2500);
  });

  test('a day with no row is nulls and missing:true, not zeros', async () => {
    const d = await svc.getDaily('u1', '2026-12-19', { today: '2026-12-22' });
    expect(d).toMatchObject({ steps: null, totalCalories: null, restingHR: null, sleepMinutes: null, missing: true });
  });

  test('an absent field in the row stays null (watch off = no steps, not 0)', async () => {
    daily.findOne.mockReturnValue(lean({ ...ROW, steps: undefined, restingHr: undefined, sleep: undefined }));
    const d = await svc.getDaily('u1', '2026-12-20', { today: '2026-12-22' });
    expect(d.steps).toBeNull();
    expect(d.restingHR).toBeNull();
    expect(d.sleepMinutes).toBeNull();
    expect(d.totalCalories).toBe(2500);
  });

  test("today's row is marked partial", async () => {
    daily.findOne.mockReturnValue(lean({ ...ROW, date: '2026-12-22' }));
    const d = await svc.getDaily('u1', '2026-12-22', { today: '2026-12-22' });
    expect(d.partial).toBe(true);
  });

  test('no date means today in the app time zone', async () => {
    await svc.getDaily('u1', undefined, { today: '2026-12-22' });
    expect(daily.findOne).toHaveBeenCalledWith({ user_id: 'u1', date: '2026-12-22', source: 'google' });
  });

  test('needs_reconnect is passed on as stale with the last sync time', async () => {
    conn.findOne.mockReturnValue(lean({ ...GOOGLE, status: 'needs_reconnect' }));
    daily.findOne.mockReturnValue(lean(ROW));
    const d = await svc.getDaily('u1', '2026-12-20', { today: '2026-12-22' });
    expect(d.stale).toBe(true);
    expect(d.lastSyncAt).toEqual(GOOGLE.last_sync_at);
  });

  test('a malformed date is a 400, not a query', async () => {
    await expect(svc.getDaily('u1', '20-12-2026', { today: '2026-12-22' })).rejects.toMatchObject({ status: 400 });
    expect(daily.findOne).not.toHaveBeenCalled();
  });
  // Gemmy #3140 finding 3: the right shape is not enough; the day has to exist.
  test('an impossible calendar date is a 400, not a rollover or a 500', async () => {
    for (const bad of ['2026-99-99', '2026-02-30', '2026-13-01', '2026-04-31']) {
      await expect(svc.getDaily('u1', bad, { today: '2026-12-22' })).rejects.toMatchObject({ status: 400 });
    }
    expect(daily.findOne).not.toHaveBeenCalled();
  });

  test('sleep: stages and times map across; Garmin-only fields stay null', async () => {
    daily.findOne.mockReturnValue(lean(ROW));
    const s = await svc.getSleep('u1', '2026-12-20', { today: '2026-12-22' });
    expect(garmin.getSleepData).not.toHaveBeenCalled();
    expect(s).toMatchObject({
      totalSleepMinutes: 400, deepSleepMinutes: 60, lightSleepMinutes: 250, remSleepMinutes: 90, awakeSleepMinutes: 20,
      sleepStartTime: '2026-12-20T04:00:00.000Z', sleepEndTime: '2026-12-20T11:00:00.000Z', restingHeartRate: 55,
      sleepScore: null, avgOvernightHrv: null, hrvStatus: null, avgSpO2: null, source: 'google',
    });
  });
});

describe('setSource', () => {
  test('switching to google without a connection is refused (409)', async () => {
    await expect(svc.setSource('u1', 'google')).rejects.toMatchObject({ status: 409 });
    expect(conn.updateOne).not.toHaveBeenCalled();
  });
  test('switching back to garmin always works, even with no connection', async () => {
    await expect(svc.setSource('u1', 'garmin')).resolves.toEqual({ source: 'garmin' });
  });
  test('with a connection, the switch is one write', async () => {
    conn.findOne.mockReturnValue(lean({ ...GOOGLE, health_source: 'garmin' }));
    await svc.setSource('u1', 'google');
    expect(conn.updateOne).toHaveBeenCalledWith({ user_id: 'u1' }, { $set: { health_source: 'google' } });
  });
  test('an unknown source is a 400', async () => {
    await expect(svc.setSource('u1', 'fitbit')).rejects.toMatchObject({ status: 400 });
  });
  // Gemmy #3140 finding 2: a connection Google stopped honouring is not one to switch onto.
  test('switching to google on a needs_reconnect connection is refused (409)', async () => {
    conn.findOne.mockReturnValue(lean({ ...GOOGLE, health_source: 'garmin', status: 'needs_reconnect' }));
    await expect(svc.setSource('u1', 'google')).rejects.toMatchObject({ status: 409 });
    expect(conn.updateOne).not.toHaveBeenCalled();
  });
  test('switching back to garmin from a needs_reconnect connection still works', async () => {
    conn.findOne.mockReturnValue(lean({ ...GOOGLE, status: 'needs_reconnect' }));
    await expect(svc.setSource('u1', 'garmin')).resolves.toEqual({ source: 'garmin' });
    expect(conn.updateOne).toHaveBeenCalledWith({ user_id: 'u1' }, { $set: { health_source: 'garmin' } });
  });
});

describe('localToday', () => {
  test('uses the app time zone, not UTC', () => {
    // 03:00 UTC on the 23rd is still the 22nd in Chicago.
    expect(svc.localToday({ now: new Date('2026-12-23T03:00:00Z'), timeZone: 'America/Chicago' })).toBe('2026-12-22');
  });
});

describe('compare (the side-by-side)', () => {
  const g = (date, over = {}) => ({ ...ROW, date, ...over });
  const p = (date, over = {}) => ({ date, steps: 8000, distanceM: 6050, totalKcal: 2450, restingHR: 56, sleepMin: 410, ...over });
  beforeEach(() => {
    daily.find.mockReturnValue(lean([g('2026-12-20'), g('2026-12-21', { steps: 9000 })]));
    influx.getDailyTrends.mockResolvedValue({ available: true, days: [p('2026-12-19'), p('2026-12-20'), p('2026-12-21')] });
    settings.getOrCreate.mockResolvedValue({ influxEnabled: true });
    process.env.INFLUX_OWNER_USER_ID = 'u1';
  });
  afterAll(() => { delete process.env.INFLUX_OWNER_USER_ID; });

  test('one row per day, oldest first, both sides raw, verdicts against the tolerances', async () => {
    const r = await svc.compare('u1', { end: '2026-12-21', days: 3, today: '2026-12-22', influx });
    expect(influx.getDailyTrends).toHaveBeenCalledWith('2026-12-21', 3);
    expect(daily.find).toHaveBeenCalledWith({ user_id: 'u1', source: 'google', date: { $gte: '2026-12-19', $lte: '2026-12-21' } });
    expect(r.days.map((d) => d.date)).toEqual(['2026-12-19', '2026-12-20', '2026-12-21']);
    const [d19, d20, d21] = r.days;
    expect(d19.google).toBeNull();
    expect(d19.agree.steps).toBeNull(); // no Google row: no verdict, not a mismatch
    expect(d20.google).toMatchObject({ steps: 8000, distanceM: 6000, totalKcal: 2500, restingHr: 55, sleepMin: 400 });
    expect(d20.garmin).toMatchObject({ steps: 8000, distanceM: 6050, totalKcal: 2450, restingHr: 56, sleepMin: 410 });
    expect(d20.agree).toEqual({ steps: true, distanceM: true, totalKcal: true, restingHr: true, sleepMin: true });
    expect(d21.agree.steps).toBe(false); // 9000 vs 8000 is 11%, over 2%
  });

  test('Influx not switched on: Google side still shown, Garmin side null with the reason', async () => {
    settings.getOrCreate.mockResolvedValue({ influxEnabled: false });
    const r = await svc.compare('u1', { end: '2026-12-21', days: 2, today: '2026-12-22', influx });
    expect(influx.getDailyTrends).not.toHaveBeenCalled();
    expect(r.garmin).toEqual({ available: false, reason: 'not_enabled' });
    expect(r.days[1].google.steps).toBe(9000);
    expect(r.days[1].garmin).toBeNull();
  });

  test.each([['another account', 'owner'], ['no owner set', '']])('not the owner of the watch data (%s): not enabled, and Influx is never asked', async (_n, owner) => {
    process.env.INFLUX_OWNER_USER_ID = owner;
    const r = await svc.compare('u1', { end: '2026-12-21', days: 2, today: '2026-12-22', influx });
    expect(influx.getDailyTrends).not.toHaveBeenCalled();
    expect(r.garmin).toEqual({ available: false, reason: 'not_enabled' });
    expect(r.days[1].garmin).toBeNull();
  });

  test('Influx down is a reason, not a 500', async () => {
    influx.getDailyTrends.mockRejectedValue(new InfluxUnavailableError('down'));
    const r = await svc.compare('u1', { end: '2026-12-21', days: 2, today: '2026-12-22', influx });
    expect(r.garmin).toEqual({ available: false, reason: 'unavailable' });
  });

  test('compare with an impossible end date is a 400, not a RangeError', async () => {
    await expect(svc.compare('u1', { end: '2026-99-99', days: 2, today: '2026-12-22', influx })).rejects.toMatchObject({ status: 400 });
    await expect(svc.compare('u1', { end: '2026-02-30', days: 2, today: '2026-12-22', influx })).rejects.toMatchObject({ status: 400 });
    expect(daily.find).not.toHaveBeenCalled();
  });

  test('the window is capped at 31 days and today is marked partial', async () => {
    const r = await svc.compare('u1', { end: '2026-12-22', days: 400, today: '2026-12-22', influx });
    expect(r.days).toHaveLength(31);
    expect(r.days.at(-1)).toMatchObject({ date: '2026-12-22', partial: true });
  });

  test('tolerances: absolute for heart rate and sleep, relative for the rest', () => {
    expect(svc.agrees('restingHr', 55, 57)).toBe(true);
    expect(svc.agrees('restingHr', 55, 58)).toBe(false);
    expect(svc.agrees('sleepMin', 400, 415)).toBe(true);
    expect(svc.agrees('sleepMin', 400, 416)).toBe(false);
    expect(svc.agrees('totalKcal', 2500, 2380)).toBe(true);
    expect(svc.agrees('totalKcal', 2500, 2370)).toBe(false);
    expect(svc.agrees('steps', 0, null)).toBeNull();
  });
});

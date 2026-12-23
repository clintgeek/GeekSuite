// Phase 2 of DOCS/GOOGLE_HEALTH_PLAN.md: the garmin|google seam. Numbers are
// made up (public repo); shapes are the HealthDaily rows phase 1 writes.
import { describe, test, expect, jest, beforeEach } from '@jest/globals';
const mod = (p) => new URL(p, import.meta.url).pathname;

const lean = (v) => ({ lean: async () => v });
const conn = { findOne: jest.fn(), updateOne: jest.fn() };
const daily = { findOne: jest.fn() };
const garmin = { getDaily: jest.fn(async () => ({ from: 'garmin-daily' })), getSleepData: jest.fn(async () => ({ from: 'garmin-sleep' })) };
jest.unstable_mockModule(mod('../../models/GoogleHealthConnection.js'), () => ({ __esModule: true, default: conn }));
jest.unstable_mockModule(mod('../../models/HealthDaily.js'), () => ({ __esModule: true, default: daily }));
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
});

describe('localToday', () => {
  test('uses the app time zone, not UTC', () => {
    // 03:00 UTC on the 23rd is still the 22nd in Chicago.
    expect(svc.localToday({ now: new Date('2026-12-23T03:00:00Z'), timeZone: 'America/Chicago' })).toBe('2026-12-22');
  });
});

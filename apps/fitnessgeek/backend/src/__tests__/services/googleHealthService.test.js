// Phase 1 of DOCS/GOOGLE_HEALTH_PLAN.md. The response shapes below are the
// real Google Health API v4 shapes captured in the 2026-12-22 probe, with the
// numbers replaced (this repo is public; health data is not fixture material).
process.env.KEY_VAULT_SECRET = 'cd'.repeat(32); // throwaway, 64 hex
process.env.GOOGLE_HEALTH_CLIENT_ID = 'test-client.apps.googleusercontent.com';
process.env.GOOGLE_HEALTH_CLIENT_SECRET = 'test-secret';

import { describe, test, expect, jest, beforeEach } from '@jest/globals';
const mod = (p) => new URL(p, import.meta.url).pathname;

const conn = { findOne: jest.fn(), findOneAndUpdate: jest.fn(), updateOne: jest.fn(), deleteOne: jest.fn(), find: jest.fn() };
const daily = { bulkWrite: jest.fn() };
jest.unstable_mockModule(mod('../../models/GoogleHealthConnection.js'), () => ({ __esModule: true, default: conn }));
jest.unstable_mockModule(mod('../../models/HealthDaily.js'), () => ({ __esModule: true, default: daily }));

const svc = await import('../../services/googleHealthService.js');
const { encrypt } = await import('@geeksuite/crypto-vault');

const cd = (y, m, d) => ({ date: { year: y, month: m, day: d }, time: {} });
const stepPt = (formFactor, y, m, d, count) => ({
  dataSource: { device: { formFactor }, platform: 'HEALTH_CONNECT' },
  steps: { interval: { civilStartTime: { date: { year: y, month: m, day: d }, time: { hours: 9 } } }, count: String(count) },
});
const sleepPt = (endIso, off, asleep, { main = true } = {}) => ({
  sleep: {
    interval: { startTime: '2026-12-21T02:00:00Z', endTime: endIso, endUtcOffset: off },
    type: 'STAGES',
    metadata: { mainSleep: main },
    summary: {
      minutesAsleep: String(asleep), minutesAwake: '20',
      stagesSummary: [{ type: 'LIGHT', minutes: '300' }, { type: 'DEEP', minutes: '60' }, { type: 'REM', minutes: '90' }, { type: 'AWAKE', minutes: '20' }],
    },
  },
});

describe('normalisers', () => {
  test('steps: WATCH points only, summed per civil day; phone-only day is absent, not 0', () => {
    const m = svc.sumWatchSteps([
      stepPt('WATCH', 2026, 12, 21, 100), stepPt('WATCH', 2026, 12, 21, 50),
      stepPt('PHONE', 2026, 12, 21, 3000), stepPt('PHONE', 2026, 12, 20, 900),
    ]);
    expect(m.get('2026-12-21')).toBe(150);
    expect(m.has('2026-12-20')).toBe(false);
  });

  test('rollups keep only finite numbers and key on the civil start date', () => {
    const res = { rollupDataPoints: [
      { civilStartTime: cd(2026, 12, 21), steps: { countSum: '3184' } },
      { civilStartTime: cd(2026, 12, 20), steps: {} },
    ] };
    const m = svc.rollupByDay(res, (p) => Number(p.steps?.countSum));
    expect([...m]).toEqual([['2026-12-21', 3184]]);
  });

  test('sleep belongs to the local date it ENDS on, honouring the UTC offset', () => {
    // 03:30Z at -06:00 is 21:30 the previous evening local => date of the 21st
    const m = svc.sleepByDay([sleepPt('2026-12-22T03:30:00Z', '-21600s', 450)]);
    expect([...m.keys()]).toEqual(['2026-12-21']);
    expect(m.get('2026-12-21')).toMatchObject({ asleepMin: 450, deepMin: 60, lightMin: 300, remMin: 90, awakeMin: 20 });
  });

  test('naps are ignored and two main sleeps on one day add up', () => {
    const m = svc.sleepByDay([
      sleepPt('2026-12-22T14:00:00Z', '-21600s', 400),
      sleepPt('2026-12-22T18:00:00Z', '-21600s', 60, { main: false }),
      sleepPt('2026-12-22T16:00:00Z', '-21600s', 30),
    ]);
    expect(m.get('2026-12-22').asleepMin).toBe(430);
  });

  test('mergeDays leaves absent metrics absent (never 0) and converts mm to metres', () => {
    const rows = svc.mergeDays({
      steps: new Map([['2026-12-21', 150]]),
      distanceMm: new Map([['2026-12-21', 476000], ['2026-12-20', 2632000]]),
      kcal: new Map([['2026-12-20', 3641.4]]),
      rhr: new Map(), sleep: new Map(),
    });
    expect(rows).toEqual([
      { date: '2026-12-20', distanceM: 2632, totalKcal: 3641 },
      { date: '2026-12-21', steps: 150, distanceM: 476 },
    ]);
  });
});

describe('OAuth state', () => {
  test('round-trips for the user it was issued to', () => {
    expect(svc.verifyState(svc.signState('u1'))).toBe('u1');
  });
  test('a tampered body, a bad signature and an expired state are all refused', () => {
    const good = svc.signState('u1');
    const [body, sig] = good.split('.');
    const forged = Buffer.from(JSON.stringify({ u: 'u2', n: 'x', e: Date.now() + 60000 })).toString('base64url');
    expect(svc.verifyState(`${forged}.${sig}`)).toBeNull();
    expect(svc.verifyState(`${body}.AAAA`)).toBeNull();
    expect(svc.verifyState(svc.signState('u1', { now: Date.now() - 11 * 60 * 1000 }))).toBeNull();
    expect(svc.verifyState(undefined)).toBeNull();
    expect(svc.verifyState('garbage')).toBeNull();
  });
  test('the consent URL asks for offline access, forces consent, and requests only read-only scopes', () => {
    const u = new URL(svc.buildAuthUrl('u1'));
    expect(u.searchParams.get('access_type')).toBe('offline');
    expect(u.searchParams.get('prompt')).toBe('consent');
    const scopes = u.searchParams.get('scope').split(' ');
    expect(scopes).toHaveLength(3);
    expect(scopes.every((s) => s.endsWith('.readonly'))).toBe(true);
  });
});

describe('saveConnection', () => {
  beforeEach(() => conn.findOneAndUpdate.mockResolvedValue({}));
  test('stores the refresh token as ciphertext, never plaintext', async () => {
    await svc.saveConnection('u1', { refresh_token: 'plain-refresh-token', scope: svc.SCOPES.join(' ') });
    const set = conn.findOneAndUpdate.mock.calls[0][1].$set;
    expect(set.refresh_token_enc).toMatch(/^v1:/);
    expect(JSON.stringify(set)).not.toContain('plain-refresh-token');
    expect(set.status).toBe('connected');
  });
  test('an unticked scope is stored as needs_reconnect, not as working', async () => {
    const r = await svc.saveConnection('u1', { refresh_token: 'r', scope: svc.SCOPES.slice(0, 2).join(' ') });
    expect(r.missingScopes).toHaveLength(1);
    expect(conn.findOneAndUpdate.mock.calls[0][1].$set).toMatchObject({ status: 'needs_reconnect', status_reason: 'scopes' });
  });
  test('no refresh token is an error, not a silent half-connection', async () => {
    await expect(svc.saveConnection('u1', { scope: svc.SCOPES.join(' ') })).rejects.toMatchObject({ code: 'no_refresh_token' });
  });
});

// A fake Google: routes by URL, records calls.
function fakeGoogle({ tokenError } = {}) {
  const calls = [];
  const ok = (json) => ({ ok: true, status: 200, json: async () => json });
  const fetchImpl = jest.fn(async (url, init = {}) => {
    calls.push({ url: String(url), init });
    const u = String(url);
    if (u.startsWith('https://oauth2.googleapis.com/token')) {
      return tokenError ? { ok: false, status: 400, json: async () => ({ error: tokenError }) } : ok({ access_token: 'at', expires_in: 3600 });
    }
    if (u.includes('steps/dataPoints')) return ok({ dataPoints: [stepPt('WATCH', 2026, 12, 22, 1000), stepPt('PHONE', 2026, 12, 22, 5000)] });
    if (u.includes('distance/dataPoints:dailyRollUp')) return ok({ rollupDataPoints: [{ civilStartTime: cd(2026, 12, 22), distance: { millimetersSum: '4000000' } }] });
    if (u.includes('total-calories/dataPoints:dailyRollUp')) return ok({ rollupDataPoints: [{ civilStartTime: cd(2026, 12, 22), totalCalories: { kcalSum: 2500.4 } }] });
    if (u.includes('daily-resting-heart-rate')) return ok({ dataPoints: [{ dailyRestingHeartRate: { date: { year: 2026, month: 12, day: 22 }, beatsPerMinute: '61' } }] });
    if (u.includes('sleep/dataPoints:reconcile')) return ok({ dataPoints: [sleepPt('2026-12-22T14:00:00Z', '-21600s', 420)] });
    return { ok: false, status: 404, json: async () => ({}) };
  });
  return { fetchImpl, calls };
}

describe('syncUser', () => {
  const live = () => ({ user_id: 'u1', status: 'connected', refresh_token_enc: encrypt('refresh-1') });
  beforeEach(() => { conn.updateOne.mockResolvedValue({}); daily.bulkWrite.mockResolvedValue({}); });

  test('pulls every metric, upserts one HealthDaily row per day, and records the sync', async () => {
    conn.findOne.mockResolvedValue(live());
    const g = fakeGoogle();
    const out = await svc.syncUser('u1', { days: 3, fetchImpl: g.fetchImpl, now: new Date('2026-12-22T18:00:00Z') });
    expect(out.days).toBe(1);
    const ops = daily.bulkWrite.mock.calls[0][0];
    expect(ops).toHaveLength(1);
    expect(ops[0].updateOne.filter).toEqual({ user_id: 'u1', date: '2026-12-22', source: 'google' });
    expect(ops[0].updateOne.upsert).toBe(true);
    expect(ops[0].updateOne.update.$set).toMatchObject({ steps: 1000, distanceM: 4000, totalKcal: 2500, restingHr: 61 });
    expect(ops[0].updateOne.update.$set.sleep.asleepMin).toBe(420);
    expect(conn.updateOne.mock.calls.at(-1)[1].$set.last_sync_error).toBeNull();
  });

  test('never calls Google\'s active-energy-burned', async () => {
    conn.findOne.mockResolvedValue(live());
    const g = fakeGoogle();
    await svc.syncUser('u1', { fetchImpl: g.fetchImpl });
    expect(g.calls.some((c) => c.url.includes('active-energy'))).toBe(false);
  });

  test('a calorie range over 14 days is chunked', async () => {
    conn.findOne.mockResolvedValue(live());
    const g = fakeGoogle();
    await svc.syncUser('u1', { days: 20, fetchImpl: g.fetchImpl, now: new Date('2026-12-22T12:00:00Z') });
    expect(g.calls.filter((c) => c.url.includes('total-calories/dataPoints:dailyRollUp')).length).toBe(2);
  });

  test('invalid_grant flips the connection to needs_reconnect instead of retrying forever', async () => {
    conn.findOne.mockResolvedValue({ ...live(), user_id: 'u-revoked' });
    const g = fakeGoogle({ tokenError: 'invalid_grant' });
    await expect(svc.syncUser('u-revoked', { fetchImpl: g.fetchImpl })).rejects.toMatchObject({ code: 'invalid_grant' });
    expect(conn.updateOne).toHaveBeenCalledWith({ user_id: 'u-revoked' }, { $set: expect.objectContaining({ status: 'needs_reconnect', status_reason: 'invalid_grant' }) });
    expect(daily.bulkWrite).not.toHaveBeenCalled();
  });

  test('a connection already needing reconnect is not synced', async () => {
    conn.findOne.mockResolvedValue({ ...live(), status: 'needs_reconnect' });
    await expect(svc.syncUser('u1', {})).rejects.toMatchObject({ code: 'needs_reconnect' });
  });
});

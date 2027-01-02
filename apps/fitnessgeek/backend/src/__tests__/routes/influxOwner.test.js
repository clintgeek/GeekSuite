// InfluxDB holds one person's watch data with no user on any point, and
// `influxEnabled` is a switch each person flips for themselves. Only the account
// named by INFLUX_OWNER_USER_ID may read it; unset, nobody may.
const mod = (p) => new URL(p, import.meta.url).pathname;
import { describe, test, expect, beforeEach, afterAll, jest } from '@jest/globals';
import express from 'express';
import request from 'supertest';

class InfluxUnavailableError extends Error {}
let settings;
const influx = {
  InfluxUnavailableError,
  ping: jest.fn(async () => ({ connected: true })),
  getComprehensiveDaily: jest.fn(async () => ({ steps: 1 })),
  getDailyTrends: jest.fn(async () => ({ available: true, days: [] })),
  getHeartRateIntraday: jest.fn(async () => []),
  getStressIntraday: jest.fn(async () => []),
  getBodyBatteryIntraday: jest.fn(async () => []),
};
const spies = Object.values(influx).filter((f) => jest.isMockFunction(f));

jest.unstable_mockModule(mod('../../middleware/auth.js'), () => ({
  authenticateToken: (req, _res, next) => { req.user = { id: req.header('x-test-user') }; next(); },
  optionalAuth: (_req, _res, next) => next(),
}));
jest.unstable_mockModule(mod('../../models/UserSettings.js'), () => ({
  __esModule: true, default: { getOrCreate: async () => settings },
}));
jest.unstable_mockModule(mod('../../services/influxService.js'), () => ({ __esModule: true, default: influx, InfluxUnavailableError }));

const { default: influxRoutes } = await import('../../routes/influxRoutes.js');
const { warnIfInfluxHasNoOwner } = await import('../../lib/influxOwner.js');
const app = express();
app.use('/api/influx', influxRoutes);
const as = (user, path) => request(app).get(`/api/influx${path}`).set('x-test-user', user);

const GATED = ['/daily/2026-03-10', '/heart-rate/2026-03-10', '/stress/2026-03-10', '/body-battery/2026-03-10'];

beforeEach(() => {
  settings = { influxEnabled: true }; // the asker switched it on for themselves
  process.env.INFLUX_OWNER_USER_ID = 'owner';
  spies.forEach((f) => f.mockClear());
});
afterAll(() => { delete process.env.INFLUX_OWNER_USER_ID; });
const nothingRead = () => spies.forEach((f) => expect(f).not.toHaveBeenCalled());

describe.each([
  ['somebody else', () => 'stranger'],
  ['anybody, when no owner is set', () => { delete process.env.INFLUX_OWNER_USER_ID; return 'owner'; }],
  ['anybody, when the owner is blank', () => { process.env.INFLUX_OWNER_USER_ID = '  '; return ''; }],
])('%s', (_name, who) => {
  test.each(GATED)('%s answers "not enabled"', async (path) => {
    const res = await as(who(), path);
    expect(res.status).toBe(403);
    expect(res.body.error).toMatch(/not enabled/);
    nothingRead();
  });

  test('/trends says so in an ordinary 200', async () => {
    const res = await as(who(), '/trends');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ available: false, reason: 'not_enabled', days: [], fitnessAge: null, activeKcal30: null });
    nothingRead();
  });

  test('/status is off, and the server is not asked', async () => {
    const res = await as(who(), '/status');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ userEnabled: false, serverConnected: false, error: null });
    nothingRead();
  });
});

describe('the owner', () => {
  test.each([...GATED, '/trends'])('%s still answers', async (path) => {
    expect((await as('owner', path)).status).toBe(200);
  });

  test('/status reports the connection', async () => {
    expect((await as('owner', '/status')).body).toMatchObject({ userEnabled: true, serverConnected: true });
  });

  test('with the switch off, is off like anyone else', async () => {
    settings = { influxEnabled: false };
    expect((await as('owner', GATED[0])).status).toBe(403);
    nothingRead();
  });
});

test('boot warns once when no owner is set, and not when one is', () => {
  const logger = { warn: jest.fn() };
  warnIfInfluxHasNoOwner(logger);
  expect(logger.warn).not.toHaveBeenCalled();
  delete process.env.INFLUX_OWNER_USER_ID;
  warnIfInfluxHasNoOwner(logger);
  expect(logger.warn).toHaveBeenCalledTimes(1);
  expect(logger.warn.mock.calls[0][0]).toMatch(/INFLUX_OWNER_USER_ID/);
});

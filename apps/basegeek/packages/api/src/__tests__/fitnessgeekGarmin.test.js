/**
 * Garmin through the gateway: a session that has died is replaced, a call that
 * never answers is given up on, a Garmin that is down is an error and not a
 * day of blanks, and what Garmin said stays in our log.
 *
 * The library is the real one (patched, see fitnessgeekGarminRefresh.test.js)
 * with its network replaced by `garminSays`, and its login by a stub.
 */
import { jest } from '@jest/globals';
import mongoose from 'mongoose';
import real from 'garmin-connect';

let garminSays; // (config, token) => [status, data]
let login;
const NEW1 = { oauth_token: 'n1', oauth_token_secret: 'n1s' };
const NEW2 = { access_token: 'fresh' };
const OLD1 = { oauth_token: 'o1', oauth_token_secret: 'o1s' };
const OLD2 = { access_token: 'stale' };

class StubbedGarmin extends real.GarminConnect {
  constructor(credentials) {
    super(credentials);
    this.client.OAUTH_CONSUMER = { key: 'k', secret: 's' };
    this.client.client.defaults.adapter = async (config) => {
      const token = String(config.headers.Authorization || '').replace('Bearer ', '');
      const [status, data = {}] = await garminSays(config, token);
      const response = { status, statusText: 'Status', data, headers: {}, config };
      if (status < 400) return response;
      throw Object.assign(new Error(`status ${status}`), { isAxiosError: true, config, response });
    };
  }

  async login() {
    await login(this.credentials);
    this.loadToken(NEW1, NEW2);
    return this;
  }
}
jest.unstable_mockModule('garmin-connect', () => ({ default: { GarminConnect: StubbedGarmin } }));

const { default: UserSettings } = await import('../graphql/fitnessgeek/models/UserSettings.js');
const { resolvers } = await import('../graphql/fitnessgeek/resolvers.js');

const Q = resolvers.Query;
const M = resolvers.Mutation;
const ALICE = String(new mongoose.Types.ObjectId());
const ctx = { user: { id: ALICE } };
const stored = async () => (await UserSettings.findOne({ user_id: ALICE })).garmin;
const connect = (garmin = {}) => UserSettings.create({
  user_id: ALICE,
  garmin: { enabled: true, username: 'me@example.com', password: 'pw', oauth1_token: OLD1, oauth2_token: OLD2, ...garmin },
});
const DOWN = { message: expect.stringContaining('Garmin'), extensions: { code: 'GARMIN_UNAVAILABLE' } };
/** Every saved token is dead: reads and the refresh are both refused. */
const onlyFresh = (data) => (config, token) => (token === 'fresh' ? [200, data] : [401]);

beforeAll(async () => { await UserSettings.db.asPromise(); }, 60000);
beforeEach(() => {
  login = jest.fn();
  for (const m of ['log', 'error']) jest.spyOn(console, m).mockImplementation(() => {});
});
afterEach(async () => {
  jest.restoreAllMocks();
  await UserSettings.deleteMany({});
});
afterAll(async () => {
  await UserSettings.db.close();
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
});

describe('new credentials replace the session', () => {
  const save = (garmin) => M.updateFitnessUserSettings(null, { input: { garmin } }, ctx);

  test.each([
    ['a password', { enabled: true, username: 'me@example.com', password: 'next' }],
    ['another username', { enabled: true, username: 'other@example.com' }],
  ])('%s clears both tokens and keeps the rest', async (_, garmin) => {
    await connect();
    await save(garmin);
    const after = await stored();
    expect(after.oauth1_token).toBeUndefined();
    expect(after.oauth2_token).toBeUndefined();
    expect(after.username).toBe(garmin.username);
    expect(after.password).toBe(garmin.password || 'pw');
  });

  test('the same username keeps them', async () => {
    await connect();
    await save({ enabled: true, username: 'me@example.com' });
    expect((await stored()).oauth2_token).toEqual(OLD2);
  });
});

describe('a saved session Garmin no longer accepts', () => {
  test.each([['one read', () => Q.garminActivities(null, {}, ctx)], ['a day', () => Q.garminDaily(null, { date: '2026-12-28' }, ctx)]])(
    '%s signs in again, once, and keeps the new session', async (_, read) => {
      await connect();
      garminSays = onlyFresh([{ activityId: 7, startTimeLocal: '2026-12-28 07:00', calories: 100 }]);
      const result = await read();
      expect(Array.isArray(result) ? result[0].activityId : result.activeCalories).toBe(Array.isArray(result) ? 7 : 100);
      expect(login).toHaveBeenCalledTimes(1);
      expect((await stored()).oauth2_token).toEqual(NEW2);
    });

  test('a 403 signs in again too, and a second refusal is the end of it', async () => {
    await connect();
    garminSays = () => [403];
    await expect(Q.garminActivities(null, {}, ctx)).rejects.toMatchObject(DOWN);
    expect(login).toHaveBeenCalledTimes(1);
  });

  test('a Garmin that is merely down does not cost the saved session', async () => {
    await connect();
    // The read says the token is old, and the refresh fails for its own reasons.
    garminSays = (config) => (config.url.includes('/exchange/') ? [500] : [401]);
    await expect(Q.garminDaily(null, { date: '2026-12-28' }, ctx)).rejects.toMatchObject(DOWN);
    expect(login).not.toHaveBeenCalled();
    expect((await stored()).oauth1_token).toEqual(OLD1);
  });
});

describe('a Garmin that fails', () => {
  test('is an error for the day when nothing could be read, and its words stay here', async () => {
    await connect();
    garminSays = () => [503, { secret: 'inside' }];
    const err = await Q.garminDaily(null, { date: '2026-12-28' }, ctx).catch((e) => e);
    expect(err).toMatchObject(DOWN);
    expect(err.message).not.toMatch(/503|inside|ERROR/);
  });

  test('one reading that failed leaves the others', async () => {
    await connect();
    garminSays = (config) => (config.url.includes('dailyHeartRate') ? [200, { restingHeartRate: 55 }] : [500]);
    expect(await Q.garminDaily(null, { date: '2026-12-28' }, ctx)).toMatchObject({ restingHR: 55, steps: null });
  });

  test('a refused sign-in is the same plain sentence', async () => {
    await connect({ oauth1_token: undefined, oauth2_token: undefined });
    login.mockRejectedValue(new Error('login failed (Ticket not found or MFA), please check username and password'));
    await expect(Q.garminSleep(null, { date: '2026-12-28' }, ctx)).rejects.toMatchObject(DOWN);
  });

  test('turned off still says so', async () => {
    await connect({ enabled: false });
    await expect(Q.garminDaily(null, {}, ctx)).rejects.toThrow('Garmin integration disabled');
  });

  test.each([
    ['a read', {}, () => Q.garminActivities(null, {}, ctx)],
    ['a sign-in', { oauth1_token: undefined, oauth2_token: undefined }, () => Q.garminActivities(null, {}, ctx)],
    ['a weight sent', {}, () => M.updateGarminWeight(null, { weightLbs: 150 }, ctx)],
  ])('%s that never answers is given up on after 15 seconds', async (_, garmin, call) => {
    await connect(garmin);
    garminSays = () => new Promise(() => {});
    login.mockImplementation(() => new Promise(() => {}));
    const wait = globalThis.setTimeout;
    jest.spyOn(globalThis, 'setTimeout').mockImplementation((fn, ms, ...args) => wait(fn, ms === 15000 ? 1 : ms, ...args));
    await expect(call()).rejects.toMatchObject(DOWN);
  });
});

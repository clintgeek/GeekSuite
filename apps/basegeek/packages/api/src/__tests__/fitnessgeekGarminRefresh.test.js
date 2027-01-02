/**
 * The patch on garmin-connect (packages/patches/): the library keeps one
 * "a token refresh is running" flag for the whole process, and a refresh that
 * failed used to leave it set, so every later 401, anybody's, waited for ever.
 * This runs the installed library with the network replaced by a stub.
 */
import garmin from 'garmin-connect';

const { GarminConnect } = garmin;
const answer = (config, status, data = {}) => {
  const response = { status, statusText: String(status), data, headers: {}, config };
  if (status < 400) return response;
  throw Object.assign(new Error(`status ${status}`), { isAxiosError: true, config, response });
};

/** A client whose saved token is out of date; `exchange` answers the refresh. */
const staleClient = (exchange) => {
  const gc = new GarminConnect({ username: 'u', password: 'p' });
  gc.loadToken({ oauth_token: 't', oauth_token_secret: 's' }, { access_token: 'old' });
  gc.client.OAUTH_CONSUMER = { key: 'k', secret: 's' };
  gc.client.client.defaults.adapter = async (config) => {
    if (config.url.includes('/exchange/')) return exchange(config);
    return String(config.headers.Authorization) === 'Bearer new' ? answer(config, 200, [{ activityId: 1 }]) : answer(config, 401);
  };
  return gc;
};
const refused = (config) => answer(config, 500);
const renewed = (config) => answer(config, 200, { access_token: 'new', expires_in: 10, refresh_token_expires_in: 10 });
const within = (promise, ms = 1000) => {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => { timer = setTimeout(reject, ms, new Error('hung')); }),
  ]).finally(() => clearTimeout(timer));
};

test('a refresh that fails does not hang the next person', async () => {
  await expect(within(staleClient(refused).getActivities(0, 1))).rejects.toThrow('ERROR: (500)');
  await expect(within(staleClient(renewed).getActivities(0, 1))).resolves.toEqual([{ activityId: 1 }]);
});

test('a call already waiting on the refresh that fails is told so', async () => {
  let fail;
  const first = staleClient((config) => new Promise((resolve, reject) => {
    fail = () => { try { resolve(refused(config)); } catch (err) { reject(err); } };
  })).getActivities(0, 1);
  const firstFails = expect(within(first)).rejects.toThrow('ERROR: (500)');
  await new Promise((r) => { setTimeout(r, 20); });
  const waiting = expect(within(staleClient(renewed).getActivities(0, 1))).rejects.toThrow('refresh failed');
  await new Promise((r) => { setTimeout(r, 20); });
  fail();
  await Promise.all([firstFails, waiting]);
});

/**
 * secondFactor.test.js — the client half of the passkey gate
 * (apps/basegeek/DOCS/PASSKEY_GATE_SPEC.md §5, §10 "Client").
 *
 * What this pins:
 *   - a 403 `second_factor_required` never refreshes and never logs out;
 *   - with a gate mounted, it waits for the ceremony and replays once with
 *     the token the ceremony stored (header), and never loops;
 *   - concurrent gated requests share one ceremony;
 *   - the ceremony calls write the returned token to localStorage, so the
 *     next request's Bearer header is the verified one;
 *   - any other 403 still takes the refresh path (no regression).
 *
 * Run with: pnpm --filter @geeksuite/auth test
 */

import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

import {
  setupAxiosInterceptors,
  setSecondFactorHandler,
  requestSecondFactor,
  isSecondFactorRequired,
  resetRefreshStateForTests,
  resetSecondFactorStateForTests,
  stopRefreshTimer,
} from '../authClient.js';
import {
  verifyWithPasskey,
  enrollPasskey,
  verifyWithRecoveryCode,
  setWebAuthnForTests,
} from '../secondFactorClient.js';

function makeStorage(initial = {}) {
  const store = { ...initial };
  return {
    getItem: (key) => (Object.prototype.hasOwnProperty.call(store, key) ? store[key] : null),
    setItem: (key, value) => { store[key] = String(value); },
    removeItem: (key) => { delete store[key]; },
  };
}

const json = (status, body) => ({ status, ok: status >= 200 && status < 300, json: async () => body });

const GATE_403 = { status: 403, data: { error: 'second_factor_required', code: 'SECOND_FACTOR_REQUIRED' } };

function fakeAxios() {
  const instance = async function callAxios(config) {
    const finalConfig = instance.requestInterceptor ? await instance.requestInterceptor(config) : config;
    instance.calls.push({ ...finalConfig, headers: { ...finalConfig.headers } });
    const next = instance.responses.shift();
    if (!next) throw new Error('fakeAxios: no response queued for this call');
    const settled = next.error
      ? Promise.reject(Object.assign(new Error('Request failed'), { response: next.error, config: finalConfig }))
      : Promise.resolve({ ...next.response, config: finalConfig });
    return settled.then(
      (response) => (instance.responseFulfilled ? instance.responseFulfilled(response) : response),
      (error) => (instance.responseRejected ? instance.responseRejected(error) : Promise.reject(error)),
    );
  };
  instance.calls = [];
  instance.responses = [];
  instance.interceptors = {
    request: { use: (fn) => { instance.requestInterceptor = fn; } },
    response: { use: (ok, bad) => { instance.responseFulfilled = ok; instance.responseRejected = bad; } },
  };
  return instance;
}

let fetchCalls;
let broadcasts;
function mockFetch(handler = () => json(200, {})) {
  fetchCalls = [];
  globalThis.fetch = async (url, init = {}) => {
    fetchCalls.push({ url: String(url), init });
    return handler(String(url), init);
  };
}

beforeEach(() => {
  broadcasts = 0;
  globalThis.window = {
    location: { search: '', href: 'https://mail.clintgeek.com/' },
    addEventListener() {},
    removeEventListener() {},
    BroadcastChannel: class { postMessage() { broadcasts += 1; } close() {} },
  };
  globalThis.document = { cookie: 'geek_csrf=csrf1', addEventListener() {}, removeEventListener() {} };
  globalThis.localStorage = makeStorage({ geek_token: 'pwd.jwt' });
  resetRefreshStateForTests();
  resetSecondFactorStateForTests();
  mockFetch();
});

afterEach(() => {
  stopRefreshTimer();
  setWebAuthnForTests(null);
  delete globalThis.window;
  delete globalThis.document;
  delete globalThis.localStorage;
  delete globalThis.fetch;
});

const refreshCalls = () => fetchCalls.filter((c) => c.url.endsWith('/auth/refresh')).length;

describe('isSecondFactorRequired', () => {
  test('matches the gate 403 by error or code, nothing else', () => {
    assert.equal(isSecondFactorRequired(403, { error: 'second_factor_required' }), true);
    assert.equal(isSecondFactorRequired(403, { code: 'SECOND_FACTOR_REQUIRED' }), true);
    assert.equal(isSecondFactorRequired(401, { error: 'second_factor_required' }), false);
    assert.equal(isSecondFactorRequired(403, { error: 'csrf_token_missing' }), false);
    assert.equal(isSecondFactorRequired(403, null), false);
  });
});

describe('interceptor — the gate 403', () => {
  test('no gate mounted: rejects with no refresh, no logout, token kept', async () => {
    const ax = fakeAxios();
    let expired = 0;
    setupAxiosInterceptors(ax, () => { expired += 1; });
    ax.responses.push({ error: GATE_403 });

    const err = await ax({ url: '/mail', method: 'get', headers: {} }).catch((e) => e);
    assert.equal(err.response.status, 403);
    assert.equal(refreshCalls(), 0);
    assert.equal(expired, 0);
    assert.equal(broadcasts, 0);
    assert.equal(localStorage.getItem('geek_token'), 'pwd.jwt');
  });

  test('gate verifies: one replay carrying the new token, no refresh', async () => {
    const ax = fakeAxios();
    let expired = 0;
    let asked = 0;
    setupAxiosInterceptors(ax, () => { expired += 1; });
    setSecondFactorHandler(async () => {
      asked += 1;
      localStorage.setItem('geek_token', 'passkey.jwt');
      return true;
    });
    ax.responses.push({ error: GATE_403 }, { response: { status: 200, data: { ok: true } } });

    const res = await ax({ url: '/mail', method: 'get', headers: {} });
    assert.deepEqual(res.data, { ok: true });
    assert.equal(asked, 1);
    assert.equal(ax.calls.length, 2);
    assert.equal(ax.calls[0].headers.Authorization, 'Bearer pwd.jwt');
    assert.equal(ax.calls[1].headers.Authorization, 'Bearer passkey.jwt');
    assert.equal(refreshCalls(), 0);
    assert.equal(expired, 0);
  });

  test('person cancels: rejects, no replay, no refresh, no logout', async () => {
    const ax = fakeAxios();
    let expired = 0;
    setupAxiosInterceptors(ax, () => { expired += 1; });
    setSecondFactorHandler(async () => false);
    ax.responses.push({ error: GATE_403 });

    await assert.rejects(ax({ url: '/mail', method: 'get', headers: {} }));
    assert.equal(ax.calls.length, 1);
    assert.equal(refreshCalls(), 0);
    assert.equal(expired, 0);
  });

  test('still refused after the replay: rejects, never loops', async () => {
    const ax = fakeAxios();
    let asked = 0;
    setupAxiosInterceptors(ax, () => {});
    setSecondFactorHandler(async () => { asked += 1; return true; });
    ax.responses.push({ error: GATE_403 }, { error: GATE_403 });

    await assert.rejects(ax({ url: '/mail', method: 'get', headers: {} }));
    assert.equal(asked, 1);
    assert.equal(ax.calls.length, 2);
    assert.equal(refreshCalls(), 0);
  });

  test('a handler that throws counts as cancelled', async () => {
    const ax = fakeAxios();
    setupAxiosInterceptors(ax, () => {});
    setSecondFactorHandler(async () => { throw new Error('boom'); });
    ax.responses.push({ error: GATE_403 });
    await assert.rejects(ax({ url: '/mail', method: 'get', headers: {} }));
    assert.equal(refreshCalls(), 0);
  });

  test('concurrent gated requests share one ceremony', async () => {
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    let asked = 0;
    setSecondFactorHandler(async () => { asked += 1; await gate; return true; });
    const all = Promise.all([requestSecondFactor(), requestSecondFactor(), requestSecondFactor()]);
    release();
    assert.deepEqual(await all, [true, true, true]);
    assert.equal(asked, 1);
  });

  test('any other 403 still takes the refresh path', async () => {
    mockFetch((url) => (url.endsWith('/auth/refresh') ? json(200, { token: 'fresh.jwt' }) : json(200, {})));
    const ax = fakeAxios();
    setupAxiosInterceptors(ax, () => {});
    ax.responses.push({ error: { status: 403, data: { message: 'Token expired' } } }, { response: { status: 200, data: {} } });
    await ax({ url: '/notes', method: 'get', headers: {} });
    assert.equal(refreshCalls(), 1);
  });

  test('unregistering leaves a later handler alone', () => {
    const offA = setSecondFactorHandler(async () => true);
    setSecondFactorHandler(async () => true);
    offA();
    return requestSecondFactor().then((ok) => assert.equal(ok, true));
  });
});

describe('ceremony calls store the verified token', () => {
  function basegeek(routes) {
    mockFetch((url, init) => {
      const path = url.replace('https://basegeek.clintgeek.com/api/auth/second-factor', '');
      const fn = routes[`${ init.method || 'GET' } ${ path }`];
      return fn ? fn(init) : json(404, { error: 'not_found' });
    });
  }

  test('verifyWithPasskey: the next request carries the new token', async () => {
    setWebAuthnForTests({
      startAuthentication: async ({ optionsJSON }) => ({ id: 'cred1', challenge: optionsJSON.challenge }),
    });
    basegeek({
      'POST /verify/options': () => json(200, { challengeId: 'c1', options: { challenge: 'abc' } }),
      'POST /verify/verify': (init) => {
        const body = JSON.parse(init.body);
        assert.equal(body.challengeId, 'c1');
        assert.equal(body.response.id, 'cred1');
        return json(200, { ok: true, token: 'passkey.jwt' });
      },
    });

    await verifyWithPasskey();
    assert.equal(localStorage.getItem('geek_token'), 'passkey.jwt');
    for (const c of fetchCalls) {
      assert.equal(c.init.credentials, 'include');
      assert.equal(c.init.headers['X-CSRF-Token'], 'csrf1');
    }

    const ax = fakeAxios();
    setupAxiosInterceptors(ax, () => {});
    ax.responses.push({ response: { status: 200, data: {} } });
    await ax({ url: '/mail', method: 'get', headers: {} });
    assert.equal(ax.calls[0].headers.Authorization, 'Bearer passkey.jwt');
  });

  test('enrollPasskey sends the name and hands back the recovery codes', async () => {
    setWebAuthnForTests({ startRegistration: async () => ({ id: 'new-cred' }) });
    basegeek({
      'POST /register/options': () => json(200, { challengeId: 'c2', options: { challenge: 'xyz' } }),
      'POST /register/verify': (init) => {
        const body = JSON.parse(init.body);
        assert.equal(body.deviceName, 'Pixel');
        return json(200, { ok: true, token: 'passkey.jwt', recoveryCodes: ['AAAAA-BBBBB'] });
      },
    });
    const result = await enrollPasskey({ deviceName: 'Pixel' });
    assert.deepEqual(result.recoveryCodes, ['AAAAA-BBBBB']);
    assert.equal(localStorage.getItem('geek_token'), 'passkey.jwt');
  });

  test('a refused recovery code throws with the server code, token untouched', async () => {
    basegeek({ 'POST /recovery/verify': () => json(400, { error: 'bad_code', message: 'That code did not work' }) });
    const err = await verifyWithRecoveryCode('WRONG-CODE0').catch((e) => e);
    assert.equal(err.status, 400);
    assert.equal(err.code, 'bad_code');
    assert.equal(localStorage.getItem('geek_token'), 'pwd.jwt');
  });

  test('basegeek unreachable → a network error, not a sign-out', async () => {
    globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); };
    const err = await verifyWithRecoveryCode('AAAAA-BBBBB').catch((e) => e);
    assert.equal(err.code, 'network');
    assert.equal(localStorage.getItem('geek_token'), 'pwd.jwt');
  });
});

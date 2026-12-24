'use strict';

/**
 * validateForApp.test.js — the validate helper for gated apps
 * (basegeek PASSKEY_GATE_SPEC §5; Gemmy #3321 contract 1).
 *
 * basegeek's POST /api/auth/validate answers 200 / 401 / 403
 * second_factor_required / 503. Each must reach the app's client as itself:
 * a 403 that turned into a 401 logs the person out, and an outage that
 * turned into a 401 does the same to everyone.
 *
 * A real http server stands in for basegeek, as in tokenUtils.test.js.
 *
 * Run with: pnpm --filter @geeksuite/user test
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const {
  validateTokenForApp,
  clearValidateCache,
  classifyValidationError,
  AUTH_INVALID,
  AUTH_UNAVAILABLE,
  AUTH_SECOND_FACTOR,
} = require('../tokenUtils.js');
const { attachUser } = require('../attachUser.js');

function listen(handler) {
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      req.body = body ? JSON.parse(body) : {};
      handler(req, res);
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, url: `http://127.0.0.1:${server.address().port}` }));
  });
}
const close = (server) => new Promise((resolve) => server.close(resolve));
const send = (res, status, body) => {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
};

const OK = { valid: true, user: { id: 'u1', username: 'chef' }, family: 'fam1', secondFactor: true };

test.beforeEach(() => clearValidateCache());

test('200 → the user with family and secondFactor; sends token and app', async () => {
  let seen;
  const { server, url } = await listen((req, res) => { seen = { path: req.url, body: req.body }; send(res, 200, OK); });
  try {
    const user = await validateTokenForApp('tok', 'mailgeek', { baseGeekUrl: url, cacheMs: 0 });
    assert.equal(user.id, 'u1');
    assert.equal(user._id, 'u1');
    assert.equal(user.family, 'fam1');
    assert.equal(user.secondFactor, true);
    assert.equal(seen.path, '/api/auth/validate');
    assert.deepEqual(seen.body, { token: 'tok', app: 'mailgeek' });
  } finally {
    await close(server);
  }
});

test('401 → invalid; 403 second_factor_required → second_factor; 503 and others → unavailable', async () => {
  const answers = {
    a: [401, { valid: false }],
    b: [403, { error: 'second_factor_required', code: 'SECOND_FACTOR_REQUIRED' }],
    c: [503, { code: 'AUTH_UNAVAILABLE' }],
    d: [404, {}],
    e: [403, { message: 'something else' }],
    f: [200, { valid: true }],
  };
  const { server, url } = await listen((req, res) => send(res, ...answers[req.body.token]));
  const kind = (t) => validateTokenForApp(t, 'mailgeek', { baseGeekUrl: url, cacheMs: 0 })
    .then(() => 'ok', (e) => classifyValidationError(e));
  try {
    assert.equal(await kind('a'), AUTH_INVALID);
    assert.equal(await kind('b'), AUTH_SECOND_FACTOR);
    assert.equal(await kind('c'), AUTH_UNAVAILABLE);
    assert.equal(await kind('d'), AUTH_UNAVAILABLE);
    // A 403 that is not the gate's is not evidence either way: deny, retryably.
    assert.equal(await kind('e'), AUTH_UNAVAILABLE);
    assert.equal(await kind('f'), AUTH_UNAVAILABLE);
  } finally {
    await close(server);
  }
});

test('basegeek unreachable → unavailable (deny), never invalid', async () => {
  const { server, url } = await listen(() => {});
  await close(server);
  const err = await validateTokenForApp('tok', 'mailgeek', { baseGeekUrl: url, cacheMs: 0, timeoutMs: 500 }).catch((e) => e);
  assert.equal(classifyValidationError(err), AUTH_UNAVAILABLE);
});

test('successes cache for at most 15 s; failures are never cached', async () => {
  let calls = 0;
  let answer = [403, { error: 'second_factor_required' }];
  const { server, url } = await listen((req, res) => { calls += 1; send(res, ...answer); });
  let t = 1_000_000;
  const now = () => t;
  const opts = { baseGeekUrl: url, now, cacheMs: 60_000 }; // asks for 60 s, gets 15
  try {
    await assert.rejects(validateTokenForApp('tok', 'mailgeek', opts));
    answer = [200, OK];
    await validateTokenForApp('tok', 'mailgeek', opts); // the failure was not cached
    assert.equal(calls, 2);
    t += 14_000;
    await validateTokenForApp('tok', 'mailgeek', opts);
    assert.equal(calls, 2); // served from cache
    t += 2_000; // 16 s after the success: a signed-out device must be re-checked
    answer = [401, { valid: false }];
    await assert.rejects(validateTokenForApp('tok', 'mailgeek', opts));
    assert.equal(calls, 3);
  } finally {
    await close(server);
  }
});

test('the cache is per app: a token valid for one app is not a pass for another', async () => {
  const { server, url } = await listen((req, res) => (
    req.body.app === 'notegeek' ? send(res, 200, OK) : send(res, 403, { error: 'second_factor_required' })
  ));
  try {
    await validateTokenForApp('tok', 'notegeek', { baseGeekUrl: url });
    await assert.rejects(validateTokenForApp('tok', 'mailgeek', { baseGeekUrl: url }));
  } finally {
    await close(server);
  }
});

// ── attachUser({ app }) ─────────────────────────────────────────────────────

function runMiddleware(mw, req) {
  return new Promise((resolve) => {
    const res = {
      headers: {},
      statusCode: 200,
      set(k, v) { this.headers[k] = v; return this; },
      setHeader(k, v) { this.headers[k] = v; },
      status(c) { this.statusCode = c; return this; },
      json(body) { resolve({ status: this.statusCode, body, headers: this.headers }); return this; },
    };
    mw(req, res, () => resolve({ next: true, req }));
  });
}

test('attachUser({ app }): 403 second_factor_required, 401, 503 + Retry-After, user', async () => {
  const answers = {
    sf: [403, { error: 'second_factor_required' }],
    bad: [401, { valid: false }],
    down: [503, { code: 'AUTH_UNAVAILABLE' }],
    good: [200, OK],
  };
  const { server, url } = await listen((req, res) => send(res, ...answers[req.body.token]));
  const mw = attachUser({ app: 'mailgeek', baseGeekUrl: url });
  const call = (token) => runMiddleware(mw, { headers: { authorization: `Bearer ${token}` } });
  try {
    const sf = await call('sf');
    assert.equal(sf.status, 403);
    assert.equal(sf.body.error, 'second_factor_required');

    assert.equal((await call('bad')).status, 401);

    const down = await call('down');
    assert.equal(down.status, 503);
    assert.equal(down.headers['Retry-After'], '5');

    const good = await call('good');
    assert.equal(good.next, true);
    assert.equal(good.req.geek.user.family, 'fam1');
  } finally {
    await close(server);
  }
});

test('attachUser({ app, required: false }) still answers the gate 403, never anonymous', async () => {
  const { server, url } = await listen((req, res) => send(res, 403, { error: 'second_factor_required' }));
  try {
    const out = await runMiddleware(
      attachUser({ app: 'mailgeek', baseGeekUrl: url, required: false }),
      { headers: { authorization: 'Bearer t' } },
    );
    assert.equal(out.status, 403);
  } finally {
    await close(server);
  }
});

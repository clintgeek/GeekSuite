/**
 * secondFactor.test.js — the passkey gate (apps/basegeek/DOCS/PASSKEY_GATE_SPEC.md §10).
 *
 * Redis is the in-memory fake. @simplewebauthn/server is mocked: these tests
 * cover OUR rules around the ceremony (who may enroll, challenges, counters,
 * markers, revocation, policy), not the library's signature checks. The
 * WebAuthn cryptography itself is covered by the library's own suite and by
 * the real-device check that is part of done (§10, last bullet).
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach, jest } from '@jest/globals';
import request from 'supertest';
import jwt from 'jsonwebtoken';

process.env.SECOND_FACTOR_APPS = 'mailgeek';
delete process.env.SECOND_FACTOR_ALL_APPS;

import { makeFakeRedisClient } from './fakeRedis.js';
const fakeRedisClient = makeFakeRedisClient();
jest.unstable_mockModule('redis', () => ({ createClient: () => fakeRedisClient }));

// ── WebAuthn library double ──────────────────────────────────────────────────
let challengeSeq = 0;
const webauthn = {
  lastRegistrationArgs: null,
  lastAuthenticationArgs: null,
  registrationVerified: true,
  authenticationVerified: true,
};
jest.unstable_mockModule('@simplewebauthn/server', () => ({
  generateRegistrationOptions: async () => ({ challenge: `reg-${++challengeSeq}` }),
  generateAuthenticationOptions: async () => ({ challenge: `auth-${++challengeSeq}` }),
  verifyRegistrationResponse: async (args) => {
    webauthn.lastRegistrationArgs = args;
    if (args.response?.response?.clientChallenge !== args.expectedChallenge) {
      throw new Error('Unexpected registration response challenge');
    }
    return webauthn.registrationVerified
      ? { verified: true, registrationInfo: { credential: { id: args.response.id, publicKey: new Uint8Array([1, 2, 3]), counter: args.response.counter ?? 0, transports: ['internal'] } } }
      : { verified: false };
  },
  verifyAuthenticationResponse: async (args) => {
    webauthn.lastAuthenticationArgs = args;
    if (args.response?.response?.clientChallenge !== args.expectedChallenge) {
      throw new Error('Unexpected authentication response challenge');
    }
    return webauthn.authenticationVerified
      ? { verified: true, authenticationInfo: { newCounter: args.response.counter ?? 0 } }
      : { verified: false };
  },
}));

// ── MailGeek double ──────────────────────────────────────────────────────────
const mail = { sent: [], fail: false };
jest.unstable_mockModule('@geeksuite/mail', () => ({
  sendMail: async (msg) => {
    if (mail.fail) throw new Error('relay down');
    mail.sent.push(msg);
    return { sent: true };
  },
}));

const { default: mongoose } = await import('mongoose');
const { default: express } = await import('express');
const { User, userGeekConn } = await import('../models/user.js');
const { buildTestApp, createTestUser } = await import('./testHelpers.js');
const { initRefreshTokenStore, closeRefreshTokenStore } = await import('../services/refreshTokenStore.js');
const { default: secondFactorRoutes } = await import('../routes/secondFactor.js');
const { default: userRoutes } = await import('../routes/user.js');
const { default: appsRoutes } = await import('../routes/apps.js');
const { default: App } = await import('../models/App.js');
const { Passkey } = await import('../models/Passkey.js');
const { RecoveryCode } = await import('../models/RecoveryCode.js');
const authMw = await import('../middleware/auth.js');
const policy = await import('../config/secondFactorPolicy.js');
const sf = await import('../services/secondFactorService.js');
const { resetSecondFactor } = await import('../../scripts/resetSecondFactor.js');

function buildApp() {
  const app = buildTestApp();
  app.use('/api', authMw.secondFactorAllApps);
  app.use('/api/auth/second-factor', secondFactorRoutes);
  app.use('/api/users', userRoutes);
  app.use('/api/apps', appsRoutes);
  app.get('/api/mail/thing', authMw.requireSecondFactor('mailgeek'), (req, res) => res.json({ ok: true }));
  app.get('/api/notes/thing', authMw.requireSecondFactor('notegeek'), (req, res) => res.json({ ok: true }));
  return app;
}

let app;

beforeAll(async () => {
  if (userGeekConn.readyState === 0) await userGeekConn.asPromise();
  if (mongoose.connection.readyState === 0) await mongoose.connect(process.env.USERGEEK_MONGODB_URI);
  await initRefreshTokenStore();
  app = buildApp();
});

afterAll(async () => {
  await closeRefreshTokenStore();
  await userGeekConn.close();
  await mongoose.disconnect();
});

beforeEach(async () => {
  fakeRedisClient.flush();
  await Promise.all([User.deleteMany({}), Passkey.deleteMany({}), RecoveryCode.deleteMany({}), App.deleteMany({})]);
  mail.sent = [];
  mail.fail = false;
  webauthn.registrationVerified = true;
  webauthn.authenticationVerified = true;
  delete process.env.SECOND_FACTOR_ALL_APPS;
  process.env.SECOND_FACTOR_APPS = 'mailgeek';
  policy.resetSecondFactorPolicyForTests();
});

// ── Helpers ──────────────────────────────────────────────────────────────────

const PASSWORD = 'password123';

async function signIn(email = 'chef@example.com') {
  if (!(await User.findOne({ email }))) await createTestUser({ email, password: PASSWORD });
  const res = await request(app).post('/api/auth/login').send({ identifier: email, password: PASSWORD, app: 'basegeek' });
  expect(res.status).toBe(200);
  return { token: res.body.token, refreshToken: res.body.refreshToken };
}

const bearer = (token) => ({ Authorization: `Bearer ${token}` });

async function enroll(token, { credentialId = `cred-${Math.random()}`, deviceName = 'Pixel', counter = 0 } = {}) {
  const opts = await request(app).post('/api/auth/second-factor/register/options').set(bearer(token)).send({});
  if (opts.status !== 200) return opts;
  return request(app).post('/api/auth/second-factor/register/verify').set(bearer(token)).send({
    challengeId: opts.body.challengeId,
    deviceName,
    response: { id: credentialId, counter, response: { clientChallenge: opts.body.options.challenge } },
  });
}

async function verifyDevice(token, credentialId, counter = 0) {
  const opts = await request(app).post('/api/auth/second-factor/verify/options').set(bearer(token)).send({});
  expect(opts.status).toBe(200);
  return request(app).post('/api/auth/second-factor/verify/verify').set(bearer(token)).send({
    challengeId: opts.body.challengeId,
    response: { id: credentialId, counter, response: { clientChallenge: opts.body.options.challenge } },
  });
}

/** Make every Redis read throw until the returned function is called. */
function breakRedis() {
  const original = fakeRedisClient.get;
  fakeRedisClient.get = async () => { throw new Error('Redis socket closed'); };
  return () => { fakeRedisClient.get = original; };
}

// ── Policy ───────────────────────────────────────────────────────────────────

describe('policy from env (§4)', () => {
  it('parses the app list and the all-apps switch', () => {
    expect(policy.parseSecondFactorPolicy({ SECOND_FACTOR_APPS: 'mailgeek, notegeek' })).toEqual({ all: false, apps: ['mailgeek', 'notegeek'] });
    expect(policy.parseSecondFactorPolicy({ SECOND_FACTOR_ALL_APPS: 'true' }).all).toBe(true);
    expect(policy.parseSecondFactorPolicy({})).toEqual({ all: false, apps: [] });
  });

  it('refuses an unparsable value instead of turning the gate off', () => {
    expect(() => policy.parseSecondFactorPolicy({ SECOND_FACTOR_ALL_APPS: 'yes please' })).toThrow();
    expect(() => policy.parseSecondFactorPolicy({ SECOND_FACTOR_APPS: 'mailgek' })).toThrow(/unknown app/);
  });

  it('a gated app with a password-only token → 403 second_factor_required; an ungated app → 200', async () => {
    const { token } = await signIn();
    const gated = await request(app).get('/api/mail/thing').set(bearer(token));
    expect(gated.status).toBe(403);
    expect(gated.body.error).toBe('second_factor_required');
    const ungated = await request(app).get('/api/notes/thing').set(bearer(token));
    expect(ungated.status).toBe(200);
  });

  it('SECOND_FACTOR_ALL_APPS=true gates every app, but never the exempt routes', async () => {
    process.env.SECOND_FACTOR_ALL_APPS = 'true';
    policy.resetSecondFactorPolicyForTests();
    const { token } = await signIn();
    expect((await request(app).get('/api/notes/thing').set(bearer(token))).status).toBe(403);
    expect((await request(app).get('/api/users/me').set(bearer(token))).status).toBe(200);
    expect((await request(app).get('/api/apps').set(bearer(token))).status).toBe(200);
    expect((await request(app).get('/api/auth/second-factor/status').set(bearer(token))).status).toBe(200);
  });
});

describe('admin bypass is closed (§4, Gemmy #3279)', () => {
  it('PUT /api/apps/mailgeek with requireSecondFactor:false changes nothing about the gate, and writes only allowlisted fields', async () => {
    const admin = await createTestUser({ email: 'admin@example.com', password: PASSWORD });
    admin.role = 'admin';
    await admin.save();
    await App.create({ name: 'mailgeek', displayName: 'mailGeek', url: 'https://mail.clintgeek.com' });
    const { token } = await signIn('admin@example.com');

    const put = await request(app).put('/api/apps/mailgeek').set(bearer(token))
      .send({ requireSecondFactor: false, displayName: 'Mail', secret: 'x', name: 'renamed' });
    expect(put.status).toBe(200);
    const row = await App.findOne({ name: 'mailgeek' }).lean();
    expect(row).not.toBeNull(); // `name` is a schema field but not on the allowlist
    expect(row.displayName).toBe('Mail');
    expect(row).not.toHaveProperty('requireSecondFactor');
    expect(row).not.toHaveProperty('secret');

    await request(app).delete('/api/apps/mailgeek').set(bearer(token));
    expect((await request(app).get('/api/mail/thing').set(bearer(token))).status).toBe(403);
  });
});

// ── Tokens and the marker ────────────────────────────────────────────────────

describe('tokens carry the family; the marker slides (§3)', () => {
  it('a login token names its family and says amr ["pwd"]', async () => {
    const { token, refreshToken } = await signIn();
    const access = jwt.decode(token);
    const refresh = jwt.decode(refreshToken);
    expect(access.family).toBe(refresh.family);
    expect(access.amr).toEqual(['pwd']);
  });

  it('verify marks the family; refresh keeps amr passkey and slides the marker to 30 days; a new login lacks it; logout removes it', async () => {
    const { token, refreshToken } = await signIn();
    const res = await enroll(token);
    expect(res.status).toBe(200);
    const family = jwt.decode(token).family;
    expect(jwt.decode(res.body.token).amr).toEqual(['pwd', 'passkey']);

    const rotated = await request(app).post('/api/auth/refresh').send({ refreshToken, app: 'basegeek' });
    expect(rotated.status).toBe(200);
    expect(jwt.decode(rotated.body.token).amr).toEqual(['pwd', 'passkey']);
    expect(fakeRedisClient._ttl(`mfa:${family}`)).toBe(30 * 86400);

    const other = await signIn();
    expect(jwt.decode(other.token).amr).toEqual(['pwd']);

    await request(app).post('/api/auth/logout').send({ refreshToken: rotated.body.refreshToken });
    expect(await fakeRedisClient.get(`mfa:${family}`)).toBeNull();
  });

  it('reuse-detected revoke removes the marker', async () => {
    const { token, refreshToken } = await signIn();
    await enroll(token);
    const family = jwt.decode(token).family;
    await request(app).post('/api/auth/refresh').send({ refreshToken, app: 'basegeek' });
    const replay = await request(app).post('/api/auth/refresh').send({ refreshToken, app: 'basegeek' });
    expect(replay.body.code).toBe('REFRESH_REUSE');
    expect(await fakeRedisClient.get(`mfa:${family}`)).toBeNull();
  });
});

describe('gated requests check Redis, not just the token (§3.4)', () => {
  it('a signed-out device is refused at once, even with a still-valid passkey token', async () => {
    const phone = await signIn();
    const enrolled = await enroll(phone.token, { credentialId: 'phone-key' });
    const phoneToken = enrolled.body.token;
    expect((await request(app).get('/api/mail/thing').set(bearer(phoneToken))).status).toBe(200);

    const desk = await signIn();
    const deskVerified = await verifyDevice(desk.token, 'phone-key', 0);
    expect(deskVerified.status).toBe(200);
    const phoneFamily = jwt.decode(phoneToken).family;
    const out = await request(app).delete(`/api/auth/second-factor/devices/${phoneFamily}`).set(bearer(deskVerified.body.token));
    expect(out.status).toBe(200);

    const after = await request(app).get('/api/mail/thing').set(bearer(phoneToken));
    expect(after.status).toBe(403);
  });

  it('Redis down → gated request 503 with Retry-After; ungated request unchanged', async () => {
    const { token } = await signIn();
    const verifiedToken = (await enroll(token)).body.token;
    const restore = breakRedis();
    try {
      const gated = await request(app).get('/api/mail/thing').set(bearer(verifiedToken));
      expect(gated.status).toBe(503);
      expect(gated.headers['retry-after']).toBe('5');
      expect(gated.body.code).toBe('AUTH_UNAVAILABLE');
      expect((await request(app).get('/api/notes/thing').set(bearer(token))).status).toBe(200);
    } finally {
      restore();
    }
  });

  it('signing out another device needs a verified session', async () => {
    const a = await signIn();
    await enroll(a.token);
    const b = await signIn();
    const res = await request(app).delete(`/api/auth/second-factor/devices/${jwt.decode(a.token).family}`).set(bearer(b.token));
    expect(res.status).toBe(403);
  });

  it('the device list shows each signed-in device and marks this one', async () => {
    const a = await signIn();
    await signIn();
    const res = await request(app).get('/api/auth/second-factor/devices').set(bearer(a.token));
    expect(res.status).toBe(200);
    expect(res.body.devices).toHaveLength(2);
    expect(res.body.devices.filter((d) => d.thisDevice)).toHaveLength(1);
  });
});

// ── Enrollment ───────────────────────────────────────────────────────────────

describe('enrollment (§6.3, §6.4)', () => {
  it('first passkey: allowed from a password-only session, returns 10 recovery codes once, and sends the notice', async () => {
    const { token } = await signIn();
    const res = await enroll(token, { deviceName: 'Pixel 9' });
    expect(res.status).toBe(200);
    expect(res.body.recoveryCodes).toHaveLength(10);
    expect(new Set(res.body.recoveryCodes).size).toBe(10);
    for (const c of res.body.recoveryCodes) expect(c).toMatch(/^[A-Z2-9]{5}-[A-Z2-9]{5}$/);
    expect(await RecoveryCode.countDocuments({})).toBe(10);
    const stored = await RecoveryCode.findOne({}).lean();
    expect(stored.codeHash).not.toContain(res.body.recoveryCodes[0].replace('-', ''));
    await new Promise((r) => setImmediate(r));
    expect(mail.sent).toHaveLength(1);
    expect(mail.sent[0].text).toContain('Pixel 9');
    expect((await request(app).get('/api/mail/thing').set(bearer(res.body.token))).status).toBe(200);
  });

  it('the verify response hands back the new token in the body AND the cookie (§5, Bearer-first clients)', async () => {
    const { token } = await signIn();
    const res = await enroll(token);
    const cookie = (res.headers['set-cookie'] || []).find((c) => c.startsWith('geek_token='));
    expect(cookie).toBeTruthy();
    expect(cookie.split(';')[0].slice('geek_token='.length)).toBe(res.body.token);
  });

  it('a failing relay does not block enrollment', async () => {
    mail.fail = true;
    const { token } = await signIn();
    const res = await enroll(token);
    expect(res.status).toBe(200);
    expect(await Passkey.countDocuments({})).toBe(1);
  });

  it('second passkey: refused from a password-only session, allowed from a verified one', async () => {
    const first = await signIn();
    await enroll(first.token, { credentialId: 'k1' });
    const fresh = await signIn();
    const refused = await enroll(fresh.token, { credentialId: 'k2' });
    expect(refused.status).toBe(403);
    expect(refused.body.error).toBe('second_factor_required');

    const verified = await verifyDevice(fresh.token, 'k1');
    const allowed = await enroll(verified.body.token, { credentialId: 'k2' });
    expect(allowed.status).toBe(200);
    expect(allowed.body.recoveryCodes).toBeNull();
    expect(await Passkey.countDocuments({})).toBe(2);
  });

  it('two first-enrollments racing from two sessions create exactly one passkey (Gemmy #3321 contract 4)', async () => {
    const a = await signIn();
    const b = await signIn();
    const optsA = await request(app).post('/api/auth/second-factor/register/options').set(bearer(a.token)).send({});
    const optsB = await request(app).post('/api/auth/second-factor/register/options').set(bearer(b.token)).send({});
    const send = (t, o, id) => request(app).post('/api/auth/second-factor/register/verify').set(bearer(t)).send({
      challengeId: o.body.challengeId, response: { id, response: { clientChallenge: o.body.options.challenge } },
    });
    const [ra, rb] = await Promise.all([send(a.token, optsA, 'race-a'), send(b.token, optsB, 'race-b')]);
    expect([ra.status, rb.status].filter((s) => s === 200)).toHaveLength(1);
    expect(await Passkey.countDocuments({})).toBe(1);
  });

  it('the last passkey cannot be deleted', async () => {
    const { token } = await signIn();
    const res = await enroll(token);
    const list = await request(app).get('/api/auth/second-factor/passkeys').set(bearer(res.body.token));
    const del = await request(app).delete(`/api/auth/second-factor/passkeys/${list.body.passkeys[0].id}`).set(bearer(res.body.token));
    expect(del.status).toBe(409);
    expect(del.body.error).toBe('last_passkey');
  });

  it('passes only https *.clintgeek.com origins from the CORS list to the library', async () => {
    const { token } = await signIn();
    await enroll(token);
    const origins = webauthn.lastRegistrationArgs.expectedOrigin;
    expect(origins).toContain('https://mail.clintgeek.com');
    expect(origins.every((o) => /^https:\/\/([a-z0-9-]+\.)*clintgeek\.com$/.test(o))).toBe(true);
    expect(webauthn.lastRegistrationArgs.requireUserVerification).toBe(true);
  });
});

describe('challenges (§6.1)', () => {
  it('a challenge works once', async () => {
    const { token } = await signIn();
    const opts = await request(app).post('/api/auth/second-factor/register/options').set(bearer(token)).send({});
    const body = { challengeId: opts.body.challengeId, response: { id: 'x', response: { clientChallenge: opts.body.options.challenge } } };
    expect((await request(app).post('/api/auth/second-factor/register/verify').set(bearer(token)).send(body)).status).toBe(200);
    const again = await request(app).post('/api/auth/second-factor/register/verify').set(bearer(token)).send(body);
    expect(again.status).toBe(400);
    expect(again.body.error).toBe('bad_challenge');
  });

  it('a verify challenge is refused for enrollment, and another device\'s challenge is refused', async () => {
    const first = await signIn();
    await enroll(first.token, { credentialId: 'k1' });
    const vOpts = await request(app).post('/api/auth/second-factor/verify/options').set(bearer(first.token)).send({});
    const wrongPurpose = await request(app).post('/api/auth/second-factor/register/verify').set(bearer(first.token)).send({
      challengeId: vOpts.body.challengeId, response: { id: 'k9', response: { clientChallenge: vOpts.body.options.challenge } },
    });
    expect(wrongPurpose.status).toBe(400);

    const other = await signIn();
    const theirs = await request(app).post('/api/auth/second-factor/verify/options').set(bearer(other.token)).send({});
    const stolen = await request(app).post('/api/auth/second-factor/verify/verify').set(bearer(first.token)).send({
      challengeId: theirs.body.challengeId, response: { id: 'k1', response: { clientChallenge: theirs.body.options.challenge } },
    });
    expect(stolen.status).toBe(400);
  });
});

describe('sign counter (§6.1)', () => {
  it('accepts 0 → 0 (synced passkeys) and a counter that goes up; refuses one that goes backwards', () => {
    expect(sf.signCountRegressed(0, 0)).toBe(false);
    expect(sf.signCountRegressed(0, 3)).toBe(false);
    expect(sf.signCountRegressed(5, 6)).toBe(false);
    expect(sf.signCountRegressed(5, 5)).toBe(true);
    expect(sf.signCountRegressed(5, 2)).toBe(true);
    expect(sf.signCountRegressed(3, 0)).toBe(true);
  });

  it('a synced passkey verifies twice in a row; a cloned one (counter back) is refused', async () => {
    const { token } = await signIn();
    await enroll(token, { credentialId: 'synced' });
    const s1 = await signIn();
    expect((await verifyDevice(s1.token, 'synced', 0)).status).toBe(200);
    expect((await verifyDevice(s1.token, 'synced', 0)).status).toBe(200);

    const dev = await signIn('hw@example.com');
    await enroll(dev.token, { credentialId: 'hw', counter: 5 });
    const s2 = await signIn('hw@example.com');
    expect((await verifyDevice(s2.token, 'hw', 4)).status).toBe(400);
    expect((await verifyDevice(s2.token, 'hw', 6)).status).toBe(200);
  });
});

// ── Recovery codes ───────────────────────────────────────────────────────────

describe('recovery codes (§7)', () => {
  it('a code verifies a device once; a second use fails', async () => {
    const { token } = await signIn();
    const codes = (await enroll(token)).body.recoveryCodes;
    const fresh = await signIn();
    const ok = await request(app).post('/api/auth/second-factor/recovery/verify').set(bearer(fresh.token)).send({ code: codes[0].toLowerCase() });
    expect(ok.status).toBe(200);
    expect(ok.body.recoveryCodesLeft).toBe(9);
    expect((await request(app).get('/api/mail/thing').set(bearer(ok.body.token))).status).toBe(200);
    const again = await request(app).post('/api/auth/second-factor/recovery/verify').set(bearer((await signIn()).token)).send({ code: codes[0] });
    expect(again.status).toBe(400);
  });

  it('two parallel requests with the same code: exactly one succeeds', async () => {
    const { token } = await signIn();
    const codes = (await enroll(token)).body.recoveryCodes;
    const a = await signIn();
    const b = await signIn();
    const [ra, rb] = await Promise.all([
      request(app).post('/api/auth/second-factor/recovery/verify').set(bearer(a.token)).send({ code: codes[3] }),
      request(app).post('/api/auth/second-factor/recovery/verify').set(bearer(b.token)).send({ code: codes[3] }),
    ]);
    expect([ra.status, rb.status].sort()).toEqual([200, 400]);
  });

  it('regenerate needs a verified session and kills the old set', async () => {
    const { token } = await signIn();
    const res = await enroll(token);
    const old = res.body.recoveryCodes;
    expect((await request(app).post('/api/auth/second-factor/recovery/regenerate').set(bearer((await signIn()).token)).send({})).status).toBe(403);
    const regen = await request(app).post('/api/auth/second-factor/recovery/regenerate').set(bearer(res.body.token)).send({});
    expect(regen.status).toBe(200);
    expect(regen.body.recoveryCodes).toHaveLength(10);
    const tryOld = await request(app).post('/api/auth/second-factor/recovery/verify').set(bearer((await signIn()).token)).send({ code: old[0] });
    expect(tryOld.status).toBe(400);
  });

  it('the reset script deletes passkeys and codes and signs out every device', async () => {
    const a = await signIn();
    const enrolled = await enroll(a.token);
    await signIn();
    const r = await resetSecondFactor('chef@example.com');
    expect(r).toMatchObject({ passkeys: 1, codes: 10, devices: 2 });
    expect(await Passkey.countDocuments({})).toBe(0);
    expect(await fakeRedisClient.get(`family:${jwt.decode(a.token).family}`)).toBe('revoked');
    expect((await request(app).get('/api/mail/thing').set(bearer(enrolled.body.token))).status).toBe(403);
  });
});

// ── POST /api/auth/validate for other backends (§5, Gemmy #3321 contracts 1–2) ─

describe('POST /api/auth/validate', () => {
  it('unverified + gated app → 403 second_factor_required; verified → 200 secondFactor true; no app → 200', async () => {
    const { token } = await signIn();
    const unverified = await request(app).post('/api/auth/validate').send({ token, app: 'mailgeek' });
    expect(unverified.status).toBe(403);
    expect(unverified.body.error).toBe('second_factor_required');

    const noApp = await request(app).post('/api/auth/validate').send({ token });
    expect(noApp.status).toBe(200);
    expect(noApp.body.secondFactor).toBe(false);

    const enrolled = await enroll(token);
    const ok = await request(app).post('/api/auth/validate').send({ token: enrolled.body.token, app: 'mailgeek' });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ valid: true, secondFactor: true, family: jwt.decode(token).family });
  });

  it('bad token → 401; signed-out family → 401', async () => {
    expect((await request(app).post('/api/auth/validate').send({ token: 'nope', app: 'mailgeek' })).status).toBe(401);
    const { token, refreshToken } = await signIn();
    await request(app).post('/api/auth/logout').send({ refreshToken });
    expect((await request(app).post('/api/auth/validate').send({ token })).status).toBe(401);
  });

  it('a token minted before a password change → 401 (contract 2)', async () => {
    const { token } = await signIn();
    const user = await User.findOne({ email: 'chef@example.com' });
    await new Promise((r) => setTimeout(r, 1100));
    user.passwordHash = 'a-new-password-123';
    await user.save();
    expect((await request(app).post('/api/auth/validate').send({ token })).status).toBe(401);
  });

  it('Redis down → 503 AUTH_UNAVAILABLE with Retry-After: 5, never 401 (contract 1)', async () => {
    const { token } = await signIn();
    const restore = breakRedis();
    try {
      const res = await request(app).post('/api/auth/validate').send({ token, app: 'mailgeek' });
      expect(res.status).toBe(503);
      expect(res.headers['retry-after']).toBe('5');
      expect(res.body.code).toBe('AUTH_UNAVAILABLE');
    } finally {
      restore();
    }
  });
});

describe('GET /api/users/me reports secondFactor', () => {
  it('false before, true after a passkey check; null (not an error) when Redis is down', async () => {
    const { token } = await signIn();
    expect((await request(app).get('/api/users/me').set(bearer(token))).body.secondFactor).toBe(false);
    const enrolled = await enroll(token);
    expect((await request(app).get('/api/users/me').set(bearer(enrolled.body.token))).body.secondFactor).toBe(true);
    const restore = breakRedis();
    try {
      const res = await request(app).get('/api/users/me').set(bearer(enrolled.body.token));
      expect(res.status).toBe(200);
      expect(res.body.secondFactor).toBeNull();
    } finally {
      restore();
    }
  });
});

// ── Gemmy #3359 follow-ups ───────────────────────────────────────────────────

const { default: cookieParser } = await import('cookie-parser');
const { default: authRoutes } = await import('../routes/auth.js');
const { createCeremonyLimiters } = await import('../routes/secondFactor.js');

const quietLog = { info() {}, warn() {}, error() {}, debug() {}, child() { return quietLog; } };

/** Mounted the way server.js mounts it: the gate BEFORE /api/auth. */
function buildGateFirstApp() {
  const a = express();
  a.use(express.json());
  a.use(cookieParser());
  a.use((req, res, next) => { req.log = quietLog; next(); });
  a.use('/api', authMw.secondFactorAllApps);
  a.use('/api/auth', authRoutes);
  return a;
}

describe('the gate exempts named auth routes only (Gemmy #3359 bug 2)', () => {
  const exempt = (method, url) => authMw.isSecondFactorExempt({ method, originalUrl: url });

  it('login, logout, refresh, register, validate, profile and the passkey routes are exempt; reset-password and unknown auth routes are not', () => {
    for (const p of ['login', 'logout', 'refresh', 'register', 'validate', 'profile']) {
      expect(exempt('POST', `/api/auth/${p}`)).toBe(true);
    }
    expect(exempt('POST', '/api/auth/login/')).toBe(true);
    expect(exempt('GET', '/api/auth/second-factor/status')).toBe(true);
    expect(exempt('POST', '/api/auth/reset-password')).toBe(false);
    expect(exempt('POST', '/api/auth/something-new')).toBe(false);
    expect(exempt('POST', '/api/auth/second-factorX')).toBe(false);
  });

  it('SECOND_FACTOR_ALL_APPS=true: reset-password from a password-only session → 403; login still works', async () => {
    process.env.SECOND_FACTOR_ALL_APPS = 'true';
    policy.resetSecondFactorPolicyForTests();
    const gateFirst = buildGateFirstApp();
    await createTestUser({ email: 'chef@example.com', password: PASSWORD });
    const login = await request(gateFirst).post('/api/auth/login').send({ identifier: 'chef@example.com', password: PASSWORD, app: 'basegeek' });
    expect(login.status).toBe(200);
    const reset = await request(gateFirst).post('/api/auth/reset-password').set(bearer(login.body.token))
      .send({ currentPassword: PASSWORD, newPassword: 'another-password-1' });
    expect(reset.status).toBe(403);
    expect(reset.body.error).toBe('second_factor_required');
  });
});

describe('the device list names each device (Gemmy #3359 bug 3)', () => {
  it('login records the browser user agent; refresh keeps it current', async () => {
    await createTestUser({ email: 'chef@example.com', password: PASSWORD });
    const ua = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/120 Mobile Safari/537.36';
    const login = await request(app).post('/api/auth/login').set('User-Agent', ua)
      .send({ identifier: 'chef@example.com', password: PASSWORD, app: 'basegeek' });
    expect(login.status).toBe(200);
    let list = await request(app).get('/api/auth/second-factor/devices').set(bearer(login.body.token));
    expect(list.body.devices[0].userAgent).toBe(ua);

    const ua2 = `${ua} Updated/2`;
    const refreshed = await request(app).post('/api/auth/refresh').set('User-Agent', ua2).send({ refreshToken: login.body.refreshToken });
    expect(refreshed.status).toBe(200);
    list = await request(app).get('/api/auth/second-factor/devices').set(bearer(refreshed.body.token));
    expect(list.body.devices[0].userAgent).toBe(ua2);
  });
});

describe('rate limits: per user AND per IP (Gemmy #3359 bug 1)', () => {
  function limitedApp(limiters) {
    const a = express();
    a.set('trust proxy', 1);
    a.use((req, res, next) => { req.user = { id: req.get('x-user') }; next(); });
    a.post('/start', limiters.start, (req, res) => res.json({ ok: true }));
    a.post('/attempt', limiters.attempt, (req, res) => res.json({ ok: true }));
    return a;
  }
  const hit = (a, path, user, ip) => request(a).post(path).set('x-user', user).set('X-Forwarded-For', ip);

  it('one user rotating IPs is capped at 10 attempts', async () => {
    const a = limitedApp(createCeremonyLimiters({ skip: () => false }));
    for (let i = 0; i < 10; i++) expect((await hit(a, '/attempt', 'chef', `10.0.0.${i + 1}`)).status).toBe(200);
    expect((await hit(a, '/attempt', 'chef', '10.0.1.99')).status).toBe(429);
  });

  it('one IP sweeping many users is capped at 10 attempts', async () => {
    const a = limitedApp(createCeremonyLimiters({ skip: () => false }));
    for (let i = 0; i < 10; i++) expect((await hit(a, '/attempt', `user${i}`, '10.0.0.1')).status).toBe(200);
    expect((await hit(a, '/attempt', 'someone-else', '10.0.0.1')).status).toBe(429);
  });

  it('on the real routes, twelve ceremony starts leave the attempt budget untouched', async () => {
    const { token } = await signIn();
    process.env.SECOND_FACTOR_RATE_LIMITS_IN_TESTS = 'on';
    try {
      for (let i = 0; i < 12; i++) {
        expect((await request(app).post('/api/auth/second-factor/register/options').set(bearer(token)).send({})).status).toBe(200);
      }
      expect((await enroll(token)).status).toBe(200);
    } finally {
      delete process.env.SECOND_FACTOR_RATE_LIMITS_IN_TESTS;
    }
  });

  it('starting ceremonies does not spend the attempt budget', async () => {
    const a = limitedApp(createCeremonyLimiters({ skip: () => false }));
    for (let i = 0; i < 12; i++) expect((await hit(a, '/start', 'chef', '10.0.0.1')).status).toBe(200);
    expect((await hit(a, '/attempt', 'chef', '10.0.0.1')).status).toBe(200);
  });
});

describe('tidy-ups (Gemmy #3359)', () => {
  it('the notice points at Account → Security and the reset script', async () => {
    const sent = [];
    await sf.sendPasskeyAddedNotice({ email: 'chef@example.com' }, { deviceName: 'Pixel', userAgent: 'UA' }, async (m) => { sent.push(m); return { sent: true }; });
    expect(sent[0].text).toContain('Account → Security');
    expect(sent[0].text).toContain('resetSecondFactor.js');
    expect(sent[0].text).not.toContain('Profile');
  });

  it('a user deleted mid-session gets 401 from a ceremony, not 500', async () => {
    const { token } = await signIn();
    const first = await enroll(token);
    await User.deleteMany({});
    const res = await request(app).post('/api/auth/second-factor/recovery/verify').set(bearer(first.body.token))
      .send({ code: first.body.recoveryCodes[0] });
    expect(res.status).toBe(401);
  });

  it('two parallel deletes cannot remove the last passkey', async () => {
    const { token } = await signIn();
    const first = await enroll(token, { credentialId: 'c1' });
    const second = await enroll(first.body.token, { credentialId: 'c2' });
    expect(second.status).toBe(200);
    const list = await request(app).get('/api/auth/second-factor/passkeys').set(bearer(second.body.token));
    expect(list.body.passkeys).toHaveLength(2);
    const results = await Promise.all(list.body.passkeys.map((p) => (
      request(app).delete(`/api/auth/second-factor/passkeys/${p.id}`).set(bearer(second.body.token))
    )));
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(await Passkey.countDocuments({})).toBe(1);
  });
});

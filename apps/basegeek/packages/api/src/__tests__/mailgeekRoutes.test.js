/**
 * mailgeekRoutes.test.js — /api/mailgeek, the admin front for the relay.
 * Global fetch is mocked; the admin gate is the real one (in-memory Mongo).
 */
import { describe, it, expect, beforeAll, afterAll, afterEach, beforeEach, jest } from '@jest/globals';
import request from 'supertest';
import express from 'express';
import cookieParser from 'cookie-parser';

const { default: mongoose } = await import('mongoose');
const { default: jwt } = await import('jsonwebtoken');
const { User, userGeekConn } = await import('../models/user.js');
const { default: mailgeekRoutes } = await import('../routes/mailgeek.js');

const KEY = 'test-admin-key-not-real';
const realFetch = global.fetch;
let app;
let seq = 0;

async function tokenFor(overrides = {}) {
  const user = await User.create({
    username: `mg_user_${Date.now()}_${seq++}`,
    passwordHash: 'unhashed-placeholder',
    ...overrides,
  });
  return jwt.sign({ id: user._id.toString(), app: 'basegeek' }, process.env.JWT_SECRET);
}
const auth = (req, token) => req.set('Authorization', `Bearer ${token}`);
const jsonRes = (status, body) => ({ status, text: async () => JSON.stringify(body) });

beforeAll(async () => {
  if (userGeekConn.readyState === 0) await userGeekConn.asPromise();
  app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use('/api/mailgeek', mailgeekRoutes);
}, 60000);

beforeEach(() => {
  process.env.MAILGEEK_URL = 'http://mailgeek.test:1850';
  process.env.MAILGEEK_ADMIN_KEY = KEY;
  global.fetch = jest.fn();
});

afterEach(async () => {
  global.fetch = realFetch;
  delete process.env.MAILGEEK_URL;
  delete process.env.MAILGEEK_ADMIN_KEY;
  await User.deleteMany({});
});

afterAll(async () => {
  await userGeekConn.close();
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
});

describe('/api/mailgeek gate', () => {
  it('401 without a token, 403 for a plain user, and never calls MailGeek', async () => {
    const anon = await request(app).get('/api/mailgeek/status');
    expect(anon.status).toBe(401);
    const plain = await auth(request(app).get('/api/mailgeek/status'), await tokenFor());
    expect(plain.status).toBe(403);
    expect(global.fetch).not.toHaveBeenCalled();
  });
});

describe('/api/mailgeek as admin', () => {
  let token;
  beforeEach(async () => { token = await tokenFor({ role: 'admin' }); });

  it('503 MAILGEEK_NOT_CONFIGURED when env is unset', async () => {
    delete process.env.MAILGEEK_ADMIN_KEY;
    const res = await auth(request(app).get('/api/mailgeek/clients'), token);
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('MAILGEEK_NOT_CONFIGURED');
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('forwards with the Bearer key and passes status and body through', async () => {
    global.fetch.mockResolvedValue(jsonRes(201, { client: { name: 'todogeek' }, key: 'k-once' }));
    const res = await auth(request(app).post('/api/mailgeek/clients'), token)
      .send({ name: 'todogeek', note: 'n' });
    expect(res.status).toBe(201);
    expect(res.body.key).toBe('k-once');
    const [url, init] = global.fetch.mock.calls[0];
    expect(url).toBe('http://mailgeek.test:1850/api/admin/clients');
    expect(init.method).toBe('POST');
    expect(init.headers.Authorization).toBe(`Bearer ${KEY}`);
    expect(JSON.parse(init.body)).toEqual({ name: 'todogeek', note: 'n' });
    expect(init.signal).toBeDefined();
    expect(JSON.stringify(res.body)).not.toContain(KEY);
  });

  it('passes an upstream error status through', async () => {
    global.fetch.mockResolvedValue(jsonRes(502, { sent: false, error: 'nope' }));
    const res = await auth(request(app).post('/api/mailgeek/test'), token).send({ to: 'a@b.co' });
    expect(res.status).toBe(502);
    expect(res.body).toEqual({ sent: false, error: 'nope' });
  });

  it('builds the log query from a whitelist', async () => {
    global.fetch.mockResolvedValue(jsonRes(200, { entries: [] }));
    await auth(request(app).get('/api/mailgeek/log?limit=9999&status=failed&evil=1'), token);
    expect(global.fetch.mock.calls[0][0])
      .toBe('http://mailgeek.test:1850/api/admin/log?limit=200&status=failed');
    const bad = await auth(request(app).get('/api/mailgeek/log?status=x'), token);
    expect(bad.status).toBe(400);
  });

  it('400 for a bad :name and no fetch', async () => {
    for (const name of ['Bad', 'a', '..%2Fstatus', '-x']) {
      const res = await auth(request(app).delete(`/api/mailgeek/clients/${name}`), token);
      expect(res.status).toBe(400);
    }
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('forwards a valid :name on rotate / patch / delete', async () => {
    global.fetch.mockResolvedValue(jsonRes(200, { ok: true }));
    await auth(request(app).post('/api/mailgeek/clients/todo-geek/rotate'), token);
    await auth(request(app).patch('/api/mailgeek/clients/todo-geek'), token).send({ enabled: false });
    await auth(request(app).delete('/api/mailgeek/clients/todo-geek'), token);
    expect(global.fetch.mock.calls.map(([u, i]) => `${i.method} ${u}`)).toEqual([
      'POST http://mailgeek.test:1850/api/admin/clients/todo-geek/rotate',
      'PATCH http://mailgeek.test:1850/api/admin/clients/todo-geek',
      'DELETE http://mailgeek.test:1850/api/admin/clients/todo-geek',
    ]);
  });

  it('502 MAILGEEK_UNREACHABLE when fetch throws', async () => {
    global.fetch.mockRejectedValue(new Error('ECONNREFUSED'));
    const res = await auth(request(app).get('/api/mailgeek/status'), token);
    expect(res.status).toBe(502);
    expect(res.body.error.code).toBe('MAILGEEK_UNREACHABLE');
  });
});

// What the REAL app does before and around every route: operators refused, large
// bodies refused, a broken async handler answered, and an honest health check.
import { describe, test, expect, jest, afterEach } from '@jest/globals';
import express from 'express';
import request from 'supertest';
import mongoose from 'mongoose';

const axios = jest.fn();
axios.get = jest.fn();
axios.post = jest.fn();
axios.default = axios;
jest.unstable_mockModule('axios', () => axios);
jest.mock('axios', () => axios);

const { default: app } = await import('../../app.js');

describe('MongoDB operators in a request', () => {
  const MISSING = '/api/not-a-route'; // reached only by a request that got through

  test.each([
    ['in the body', { from_user_id: { $in: ['a', 'b'] } }],
    ['deep in the body', { a: [{ b: { c: [{ $gte: '' }] } }] }],
    ['at the top of the body', { $where: '1' }],
  ])('%s: 400', async (_name, body) => {
    const res = await request(app).post(MISSING).send(body);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  test('in the query string: 400', async () => {
    expect((await request(app).get(`${MISSING}?source[$ne]=x`)).status).toBe(400);
  });

  test('in a form body: 400', async () => {
    expect((await request(app).post(MISSING).type('form').send('a[$ne]=x')).status).toBe(400);
  });

  test('a dollar sign in a value, or inside a key, is fine', async () => {
    const res = await request(app).post(`${MISSING}?q=$5`).send({ notes: '$5 lunch', price$: 1, nothing: null, list: [1, '$in'] });
    expect(res.status).toBe(404);
  });

  test('an absurdly deep body does not exhaust the stack', async () => {
    const depth = 50000;
    const res = await request(app).post(MISSING).type('json').send(`${'['.repeat(depth)}${']'.repeat(depth)}`);
    expect(res.status).toBe(404);
  });
});

describe('body size', () => {
  test('over 1 MB of JSON is refused', async () => {
    expect((await request(app).post('/api/not-a-route').send({ a: 'x'.repeat(1.5 * 1024 * 1024) })).status).toBe(413);
  });
  test('a large ordinary one is not', async () => {
    expect((await request(app).post('/api/not-a-route').send({ a: 'x'.repeat(500 * 1024) })).status).toBe(404);
  });
});

describe('a route handler that rejects', () => {
  // A router of its own, mounted on a bare app: the patch is on express itself.
  const build = (handler) => {
    const router = express.Router();
    router.get('/', handler);
    const bare = express();
    bare.use('/x', router);
    bare.use((err, _req, res, next) => (res.headersSent ? next(err) : res.status(500).json({ caught: err.message })));
    return bare;
  };

  test('answers through the error handler', async () => {
    const res = await request(build(async () => { throw new Error('boom'); })).get('/x');
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ caught: 'boom' });
  });

  test('also when it rejects with nothing', async () => {
    const res = await request(build(() => Promise.reject())).get('/x');
    expect(res.status).toBe(500);
  });

  test('a handler that works is untouched', async () => {
    const res = await request(build(async (_req, r) => r.json({ ok: 1 }))).get('/x');
    expect(res.body).toEqual({ ok: 1 });
  });
});

describe.each(['/health', '/api/health'])('GET %s', (path) => {
  const database = (readyState) => Object.defineProperty(mongoose.connection, 'readyState', { value: readyState, configurable: true });
  afterEach(() => { delete mongoose.connection.readyState; });

  test('200 ok while MongoDB is connected', async () => {
    database(1);
    const res = await request(app).get(path);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
  });

  test.each([0, 2, 3])('503 degraded when it is not (state %i)', async (state) => {
    database(state);
    const res = await request(app).get(path);
    expect(res.status).toBe(503);
    expect(res.body.status).toBe('degraded');
  });
});

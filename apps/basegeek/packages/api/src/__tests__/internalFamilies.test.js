/**
 * internalFamilies.test.js — POST /api/internal/families/live, the MailGeek
 * inbox push worker's "is this device still signed in?" check.
 * The store is injected; no Redis or Mongo.
 */
import { describe, it, expect } from '@jest/globals';
import crypto from 'node:crypto';
import express from 'express';
import request from 'supertest';
import { createInternalFamiliesRouter } from '../routes/internalFamilies.js';

const KEY = 'inbox-service-key-not-real-0123456789';
const HASH = crypto.createHash('sha256').update(KEY).digest('hex');
const F_LIVE = '11111111-1111-4111-8111-111111111111';
const F_REVOKED = '22222222-2222-4222-8222-222222222222';
const F_OTHER_USER = '33333333-3333-4333-8333-333333333333';
const USER = '6accca4a0000000000000000';

function appWith({ env = { INBOX_SERVICE_KEY_SHA256: HASH }, store } = {}) {
  const calls = [];
  const s = store || {
    async listFamilies(userId) { calls.push(['list', userId]); return userId === USER ? [{ family: F_LIVE }, { family: F_REVOKED }] : [{ family: F_OTHER_USER }]; },
    async isFamilyRevoked(f) { calls.push(['revoked', f]); return f === F_REVOKED; },
  };
  const app = express();
  app.use('/api/internal/families', createInternalFamiliesRouter({ store: s, env }));
  return { app, calls };
}
const post = (app, body, key = KEY) => {
  const r = request(app).post('/api/internal/families/live').send(body);
  return key === null ? r : r.set('Authorization', `Bearer ${key}`);
};

describe('/api/internal/families/live', () => {
  it('answers only the given families that are tracked for the user and not revoked', async () => {
    const { app } = appWith();
    const r = await post(app, { userId: USER, families: [F_LIVE, F_REVOKED, F_OTHER_USER] });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ live: [F_LIVE] });
  });

  it('401 with no key or a wrong key, and the store is never asked', async () => {
    const { app, calls } = appWith();
    expect((await post(app, { userId: USER, families: [F_LIVE] }, null)).status).toBe(401);
    expect((await post(app, { userId: USER, families: [F_LIVE] }, 'wrong-key-wrong-key-wrong')).status).toBe(401);
    expect((await post(app, { userId: USER, families: [F_LIVE] }, HASH)).status).toBe(401);
    expect(calls).toEqual([]);
  });

  it('503 when the key hash is not configured, whatever the caller sends', async () => {
    for (const env of [{}, { INBOX_SERVICE_KEY_SHA256: 'short' }]) {
      const { app, calls } = appWith({ env });
      const r = await post(app, { userId: USER, families: [F_LIVE] });
      expect(r.status).toBe(503);
      expect(calls).toEqual([]);
    }
  });

  it('400 on a bad body', async () => {
    const { app, calls } = appWith();
    for (const body of [{}, { userId: USER }, { userId: 'a b', families: [] }, { userId: USER, families: ['x'] },
      { userId: USER, families: Array(21).fill(F_LIVE) }, { userId: { $ne: 1 }, families: [F_LIVE] }]) {
      expect((await post(app, body)).status).toBe(400);
    }
    expect(calls).toEqual([]);
  });

  it('503 (never "all live") when the store fails', async () => {
    const { app } = appWith({ store: { async listFamilies() { throw new Error('redis down'); }, async isFamilyRevoked() { return false; } } });
    const r = await post(app, { userId: USER, families: [F_LIVE] });
    expect(r.status).toBe(503);
    expect(r.body.live).toBeUndefined();
  });
});

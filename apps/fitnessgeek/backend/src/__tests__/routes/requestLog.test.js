// The per-request log line carried the whole URL, so a food search was written
// down word for word, and so was Google's sign-in code on the way back.
const mod = (p) => new URL(p, import.meta.url).pathname;
import { test, expect, jest } from '@jest/globals';
import { Writable } from 'node:stream';
import request from 'supertest';
import { createLogger } from '@geeksuite/logger';

let out = '';
const destination = new Writable({ write(chunk, _enc, done) { out += chunk; done(); } });
jest.unstable_mockModule(mod('../../config/logger.js'), () => ({
  __esModule: true, default: createLogger({ level: 'info', pretty: false, destination }),
}));
const { default: app } = await import('../../app.js');

test('the request log keeps the path and drops what was asked', async () => {
  out = '';
  await request(app).get('/api/not-a-route?search=pickled%20herring').set('Authorization', 'Bearer abc123');
  await new Promise((r) => setTimeout(r, 50));
  const line = out.split('\n').filter(Boolean).map((l) => JSON.parse(l)).find((l) => l.req);
  expect(line.req.url).toBe('/api/not-a-route');
  expect(line.req.method).toBe('GET');
  expect(out).not.toMatch(/herring/);
  expect(out).not.toMatch(/abc123/); // the shared redaction still applies
});

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { build, fakeTransport } from './helpers.js';
import { createStore } from '../src/store.js';

const ADMIN = { Authorization: 'Bearer admin-key-for-tests' };

test('health answers without a key', async () => {
  const { app } = build();
  const res = await request(app).get('/api/health');
  assert.equal(res.status, 200);
  assert.equal(res.body.status, 'ok');
});

test('send needs a client key', async () => {
  const { app, transport } = build();
  const none = await request(app).post('/api/send').send({ to: 'a@example.org', subject: 's', text: 't' });
  assert.equal(none.status, 401);
  const wrong = await request(app).post('/api/send').set('Authorization', 'Bearer mg_nope').send({ to: 'a@example.org', subject: 's', text: 't' });
  assert.equal(wrong.status, 401);
  // The admin key is not a client key.
  const admin = await request(app).post('/api/send').set(ADMIN).send({ to: 'a@example.org', subject: 's', text: 't' });
  assert.equal(admin.status, 401);
  assert.equal(transport.sent.length, 0);
});

test('a JSON send leaves as the one upstream address, whatever the caller says', async () => {
  const { app, clients, transport, store } = build({ MAIL_FROM_NAME: 'GeekSuite' });
  const { key } = clients.create({ name: 'bookgeek' });
  const res = await request(app)
    .post('/api/send')
    .set('Authorization', `Bearer ${key}`)
    .send({ to: 'reader@example.org', bcc: 'hidden@example.org', subject: 'Hello', text: 'Body', from: 'evil@elsewhere.test', fromName: 'BookGeek', tag: 'kindle' });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { sent: true, messageId: '<fake-1@upstream>' });
  const m = transport.sent[0];
  assert.deepEqual(m.from, { name: 'BookGeek', address: 'box@example.com' });
  assert.deepEqual(m.envelope, { from: 'box@example.com', to: ['reader@example.org', 'hidden@example.org'] });
  assert.equal(m.bcc, undefined, 'bcc is envelope-only');
  const [entry] = store.listLog();
  assert.equal(entry.status, 'sent');
  assert.equal(entry.client, 'bookgeek');
  assert.equal(entry.door, 'http');
  assert.equal(entry.tag, 'kindle');
  assert.equal(JSON.stringify(entry).includes('Body'), false, 'the log never holds a body');
});

test('a multipart send carries the file through untouched', async () => {
  const { app, clients, transport } = build();
  const { key } = clients.create({ name: 'bookgeek' });
  const file = Buffer.from([0, 1, 2, 3, 250, 251, 252]);
  const res = await request(app)
    .post('/api/send')
    .set('Authorization', `Bearer ${key}`)
    .field('message', JSON.stringify({ to: ['kindle@example.org'], subject: 'A book', text: 'Attached.', attachments: [{ filename: 'book.epub', contentType: 'application/epub+zip' }] }))
    .attach('attachments', file, { filename: 'upload.bin', contentType: 'application/octet-stream' });
  assert.equal(res.status, 200);
  const [a] = transport.sent[0].attachments;
  assert.equal(a.filename, 'book.epub');
  assert.equal(a.contentType, 'application/epub+zip');
  assert.deepEqual(a.content, file);
});

test('bad input is refused before the upstream is asked', async () => {
  const { app, clients, transport } = build();
  const { key } = clients.create({ name: 'bookgeek' });
  const post = (body) => request(app).post('/api/send').set('Authorization', `Bearer ${key}`).send(body);
  assert.equal((await post({ subject: 's', text: 't' })).status, 400);
  assert.equal((await post({ to: 'not-an-address', subject: 's', text: 't' })).status, 400);
  assert.equal((await post({ to: 'a@example.org', subject: 'two\r\nBcc: x@example.org', text: 't' })).status, 400);
  assert.equal((await post({ to: 'a@example.org', subject: 's' })).status, 400);
  assert.equal(transport.sent.length, 0);
});

test('an upstream refusal is a 502 that says so, and is logged as failed', async () => {
  const transport = fakeTransport({ fail: Object.assign(new Error('boom'), { response: '550 mailbox unavailable' }) });
  const { app, clients, store } = build({}, { transport });
  const { key } = clients.create({ name: 'bookgeek' });
  const res = await request(app).post('/api/send').set('Authorization', `Bearer ${key}`).send({ to: 'a@example.org', subject: 's', text: 't' });
  assert.equal(res.status, 502);
  assert.equal(res.body.sent, false);
  assert.equal(res.body.error.code, 'UPSTREAM_FAILED');
  assert.match(res.body.error.message, /550 mailbox unavailable/);
  assert.equal(store.listLog()[0].status, 'failed');
});

test('the hourly limit stops a runaway client and frees up with time', async () => {
  const { app, clients, transport, clock, store } = build({ DEFAULT_HOURLY_LIMIT: '2' });
  const { key } = clients.create({ name: 'looper' });
  const post = () => request(app).post('/api/send').set('Authorization', `Bearer ${key}`).send({ to: 'a@example.org', subject: 's', text: 't' });
  assert.equal((await post()).status, 200);
  assert.equal((await post()).status, 200);
  const third = await post();
  assert.equal(third.status, 429);
  assert.equal(third.body.error.code, 'RATE_LIMITED');
  assert.equal(transport.sent.length, 2);
  assert.equal(store.listLog()[0].status, 'rejected');
  clock.t += 61 * 60 * 1000;
  assert.equal((await post()).status, 200);
});

test('too many recipients is refused', async () => {
  const { app, clients } = build({ MAX_RECIPIENTS: '2' });
  const { key } = clients.create({ name: 'bookgeek' });
  const res = await request(app).post('/api/send').set('Authorization', `Bearer ${key}`).send({ to: ['a@example.org', 'b@example.org', 'c@example.org'], subject: 's', text: 't' });
  assert.equal(res.status, 400);
  assert.equal(res.body.error.code, 'TOO_MANY_RECIPIENTS');
});

test('with no upstream account every send says so', async () => {
  const { app, clients } = build({ UPSTREAM_SMTP_PASS: '' }, { transport: null });
  const { key } = clients.create({ name: 'bookgeek' });
  const res = await request(app).post('/api/send').set('Authorization', `Bearer ${key}`).send({ to: 'a@example.org', subject: 's', text: 't' });
  assert.equal(res.status, 503);
  assert.equal(res.body.error.code, 'UPSTREAM_NOT_CONFIGURED');
});

test('admin: needs the admin key; a client key is not enough', async () => {
  const { app, clients } = build();
  const { key } = clients.create({ name: 'bookgeek' });
  assert.equal((await request(app).get('/api/admin/clients')).status, 401);
  assert.equal((await request(app).get('/api/admin/clients').set('Authorization', `Bearer ${key}`)).status, 401);
  assert.equal((await request(app).get('/api/admin/clients').set(ADMIN)).status, 200);
});

test('admin: with no admin key set, the admin API is off', async () => {
  const { app } = build({ MAILGEEK_ADMIN_KEY: '' });
  const res = await request(app).get('/api/admin/clients').set('Authorization', 'Bearer ');
  assert.equal(res.status, 503);
});

test('admin: create shows the key once, rotate replaces it, disable and delete lock it out', async () => {
  const { app } = build();
  const created = await request(app).post('/api/admin/clients').set(ADMIN).send({ name: 'zulip', note: 'chat server' });
  assert.equal(created.status, 201);
  assert.match(created.body.key, /^mg_/);
  assert.equal(created.body.client.keyHash, undefined);
  const send = (key) => request(app).post('/api/send').set('Authorization', `Bearer ${key}`).send({ to: 'a@example.org', subject: 's', text: 't' });
  assert.equal((await send(created.body.key)).status, 200);

  const list = await request(app).get('/api/admin/clients').set(ADMIN);
  assert.equal(JSON.stringify(list.body).includes(created.body.key), false, 'a key is never listed');
  assert.equal(JSON.stringify(list.body).includes('keyHash'), false);
  assert.ok(list.body.clients[0].lastUsedAt);

  assert.equal((await request(app).post('/api/admin/clients').set(ADMIN).send({ name: 'zulip' })).status, 409);
  assert.equal((await request(app).post('/api/admin/clients').set(ADMIN).send({ name: 'Bad Name' })).status, 400);

  const rotated = await request(app).post('/api/admin/clients/zulip/rotate').set(ADMIN);
  assert.equal(rotated.status, 200);
  assert.notEqual(rotated.body.key, created.body.key);
  assert.equal((await send(created.body.key)).status, 401, 'the old key is dead');
  assert.equal((await send(rotated.body.key)).status, 200);

  const off = await request(app).patch('/api/admin/clients/zulip').set(ADMIN).send({ enabled: false });
  assert.equal(off.body.client.enabled, false);
  assert.equal((await send(rotated.body.key)).status, 401);
  await request(app).patch('/api/admin/clients/zulip').set(ADMIN).send({ enabled: true });
  assert.equal((await send(rotated.body.key)).status, 200);

  assert.equal((await request(app).delete('/api/admin/clients/zulip').set(ADMIN)).status, 200);
  assert.equal((await send(rotated.body.key)).status, 401);
  assert.equal((await request(app).delete('/api/admin/clients/zulip').set(ADMIN)).status, 404);
});

test('admin: status, log and test send', async () => {
  const { app, transport } = build();
  const test1 = await request(app).post('/api/admin/test').set(ADMIN).send({ to: 'me@example.org' });
  assert.equal(test1.status, 200);
  assert.equal(test1.body.sent, true);
  assert.equal(transport.sent[0].subject, 'MailGeek test message');
  assert.equal((await request(app).post('/api/admin/test').set(ADMIN).send({ to: 'nope' })).status, 400);

  const status = await request(app).get('/api/admin/status').set(ADMIN);
  assert.equal(status.body.upstream.ok, true);
  assert.equal(status.body.upstream.from, 'box@example.com');
  assert.equal(status.body.counts.sent24h, 1);
  assert.equal(JSON.stringify(status.body).includes('not-a-real-password'), false, 'status never shows the upstream password');

  const log = await request(app).get('/api/admin/log?limit=5').set(ADMIN);
  assert.equal(log.body.entries.length, 1);
  assert.equal(log.body.entries[0].client, 'mailgeek-test');

  transport.failWith(new Error('upstream is down'));
  const failed = await request(app).post('/api/admin/test').set(ADMIN).send({ to: 'me@example.org' });
  assert.equal(failed.status, 502);
  assert.equal(failed.body.sent, false);
});

test('store: clients and the log survive a restart; keys are stored only as hashes', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mailgeek-test-'));
  try {
    const first = build({}, { dir });
    const { key } = first.clients.create({ name: 'bookgeek' });
    first.store.appendLog({ id: '1', at: new Date().toISOString(), client: 'bookgeek', status: 'sent' });
    const onDisk = fs.readFileSync(path.join(dir, 'clients.json'), 'utf8');
    assert.equal(onDisk.includes(key), false);

    const second = build({}, { dir });
    assert.equal(second.clients.byKey(key).name, 'bookgeek');
    assert.equal(second.store.listLog().length, 1);

    // A torn last line after a power cut is skipped, not fatal.
    fs.appendFileSync(path.join(dir, 'sendlog.jsonl'), '{"id":"2","at":');
    assert.equal(createStore({ dir }).listLog().length, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

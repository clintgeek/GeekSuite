// Read-only inbox API (slice 2): auth, owner pin, routes, error hygiene.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../src/app.js';

const OWNER = 'owner-123';
const config = {
  ownerUserId: OWNER,
  baseGeekUrl: 'http://basegeek.test',
  publicOrigin: 'https://mail.clintgeek.com',
  allowedOrigins: ['https://mail.clintgeek.com'],
  staticDir: '',
};
const quiet = { error() {}, warn() {}, info() {} };

const RAW = Buffer.from([
  'From: Alice <alice@example.com>',
  'To: clint@clintgeek.com',
  'Subject: Hello there',
  'Date: Thu, 24 Dec 2026 10:00:00 +0000',
  'MIME-Version: 1.0',
  'Content-Type: multipart/alternative; boundary="b"',
  '',
  '--b',
  'Content-Type: text/plain; charset=utf-8',
  '',
  'Plain body',
  '--b',
  'Content-Type: text/html; charset=utf-8',
  '',
  '<p onclick="x()">Hi <img src="https://track.example/p.gif"><script>alert(1)</script></p>',
  '--b--',
  '',
].join('\r\n'));

function fakeMailbox(overrides = {}) {
  const calls = [];
  return {
    calls,
    async listFolders() { calls.push(['listFolders']); return [{ path: 'INBOX', name: 'INBOX', specialUse: '\\Inbox', messages: 2, unseen: 1 }]; },
    async listMessages(folder, opts) { calls.push(['listMessages', folder, opts]); return { total: 1, page: 1, pageSize: 50, messages: [{ uid: 7, subject: 'Hello there' }] }; },
    async fetchSource(folder, uid) { calls.push(['fetchSource', folder, uid]); return uid === 7 ? { source: RAW, seen: false, flagged: false } : null; },
    async setSeen(folder, uid, seen) { calls.push(['setSeen', folder, uid, seen]); },
    async searchMessages(folder, q) { calls.push(['searchMessages', folder, q]); return { query: q, total: 1, truncated: false, messages: [{ uid: 7, subject: 'Hello there' }] }; },
    ...overrides,
  };
}

/** Auth stand-ins: `who` is the user id the session resolves to, or a failure. */
const authAs = (who) => (req, res, next) => {
  if (who === 'none') return res.status(401).json({ message: 'Authentication token required' });
  if (who === 'second_factor') return res.status(403).json({ error: 'second_factor_required', code: 'SECOND_FACTOR_REQUIRED' });
  if (who === 'down') { res.set('Retry-After', '5'); return res.status(503).json({ code: 'AUTH_UNAVAILABLE' }); }
  req.user = { id: who, username: 'u', email: 'u@x', family: req.headers['x-test-family'] ?? 'fam-1' };
  req.geek = { user: req.user, localUser: null };
  return next();
};

function build({ gated = OWNER, session = OWNER, mailbox = fakeMailbox(), fetchImpl, push = null, checkEndpoint, mirror = null } = {}) {
  const app = createApp({ mailbox, config, logger: quiet, authGated: authAs(gated), authSession: authAs(session), fetchImpl, push, checkEndpoint, mirror });
  return { app, mailbox };
}

test('health is open', async () => {
  const { app } = build({ gated: 'none', session: 'none' });
  const r = await request(app).get('/api/health');
  assert.equal(r.status, 200);
});

test('no session → 401, nothing read from IMAP', async () => {
  const { app, mailbox } = build({ gated: 'none' });
  const r = await request(app).get('/api/folders');
  assert.equal(r.status, 401);
  assert.equal(mailbox.calls.length, 0);
});

test('device without passkey → 403 second_factor_required, nothing read', async () => {
  const { app, mailbox } = build({ gated: 'second_factor' });
  for (const path of ['/api/folders', '/api/folders/INBOX/messages', '/api/folders/INBOX/messages/7']) {
    const r = await request(app).get(path);
    assert.equal(r.status, 403, path);
    assert.equal(r.body.error, 'second_factor_required');
  }
  assert.equal(mailbox.calls.length, 0);
});

test('auth service down → 503, never anonymous', async () => {
  const { app, mailbox } = build({ gated: 'down' });
  const r = await request(app).get('/api/folders');
  assert.equal(r.status, 503);
  assert.equal(mailbox.calls.length, 0);
});

test('someone else, passkey and all → 403 not_owner, nothing read', async () => {
  const { app, mailbox } = build({ gated: 'someone-else', session: 'someone-else' });
  for (const path of ['/api/folders', '/api/folders/INBOX/messages/7', '/api/me']) {
    const r = await request(app).get(path);
    assert.equal(r.status, 403, path);
    assert.equal(r.body.error, 'not_owner');
  }
  const w = await request(app).post('/api/folders/INBOX/messages/7/seen').send({ seen: true });
  assert.equal(w.status, 403);
  assert.equal(mailbox.calls.length, 0);
});

test('owner lists folders and messages', async () => {
  const { app, mailbox } = build();
  const f = await request(app).get('/api/folders');
  assert.equal(f.status, 200);
  assert.equal(f.body.folders[0].path, 'INBOX');
  const m = await request(app).get('/api/folders/INBOX/messages?page=2&pageSize=20');
  assert.equal(m.status, 200);
  assert.deepEqual(mailbox.calls.at(-1), ['listMessages', 'INBOX', { page: '2', pageSize: '20' }]);
});

test('folder names with slashes and spaces arrive decoded', async () => {
  const { app, mailbox } = build();
  await request(app).get(`/api/folders/${encodeURIComponent('Archive/2026 old')}/messages`);
  assert.equal(mailbox.calls.at(-1)[1], 'Archive/2026 old');
});

test('reading a message returns sanitized HTML and the plain text', async () => {
  const { app } = build();
  const r = await request(app).get('/api/folders/INBOX/messages/7');
  assert.equal(r.status, 200);
  assert.equal(r.headers['cache-control'], 'no-store');
  assert.equal(r.body.subject, 'Hello there');
  assert.equal(r.body.from[0].address, 'alice@example.com');
  assert.equal(r.body.text.trim(), 'Plain body');
  assert.match(r.body.html, /^<!doctype html><html><head><meta http-equiv="Content-Security-Policy"/);
  assert.doesNotMatch(r.body.html, /<script|onclick|track\.example/);
  assert.equal(r.body.remoteImages, 1);
  assert.equal(r.body.blockedImages, 1);
});

test('missing message → 404; bad uid → 400', async () => {
  const { app } = build();
  assert.equal((await request(app).get('/api/folders/INBOX/messages/8')).status, 404);
  for (const bad of ['0', '-1', 'abc', '1.5', '99999999999']) {
    assert.equal((await request(app).get(`/api/folders/INBOX/messages/${bad}`)).status, 400, bad);
  }
});

test('a write from a foreign origin is refused by the CSRF guard', async () => {
  const { app, mailbox } = build();
  const r = await request(app)
    .post('/api/folders/INBOX/messages/7/seen')
    .set('Origin', 'https://evil.example')
    .set('Cookie', 'geek_token=abc')
    .send({ seen: true });
  assert.equal(r.status, 403);
  assert.equal(mailbox.calls.length, 0);
});

test('IMAP errors become 502 without leaking the server text', async () => {
  const mailbox = fakeMailbox({ async listFolders() { const e = new Error('AUTHENTICATIONFAILED for clint@clintgeek.com'); e.code = 'AUTH'; throw e; } });
  const { app } = build({ mailbox });
  const r = await request(app).get('/api/folders');
  assert.equal(r.status, 502);
  assert.doesNotMatch(JSON.stringify(r.body), /clint@|AUTHENTICATION/);
});

test('/api/me needs only a session, and only the owner gets an answer', async () => {
  const { app } = build({ gated: 'second_factor', session: OWNER });
  const r = await request(app).get('/api/me');
  assert.equal(r.status, 200);
});

test('refresh is proxied to basegeek with app=mailgeek and forwards cookies', async () => {
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push([url, JSON.parse(init.body)]);
    return new Response(JSON.stringify({ token: 't' }), { status: 200, headers: { 'set-cookie': 'geek_token=new; Path=/' } });
  };
  const { app } = build({ fetchImpl });
  const r = await request(app).post('/api/auth/refresh').send({ refreshToken: 'r', app: 'notegeek' });
  assert.equal(r.status, 200);
  assert.equal(seen[0][0], 'http://basegeek.test/api/auth/refresh');
  assert.equal(seen[0][1].app, 'mailgeek');
  assert.match(String(r.headers['set-cookie']), /geek_token=new/);
});

test('refresh with basegeek unreachable → 503, never 401', async () => {
  const { app } = build({ fetchImpl: async () => { throw new Error('ECONNREFUSED'); } });
  const r = await request(app).post('/api/auth/refresh').send({});
  assert.equal(r.status, 503);
});

test('unknown /api path → 404 JSON, after auth', async () => {
  const { app } = build({ gated: 'none' });
  assert.equal((await request(app).get('/api/nope')).status, 401);
  const { app: app2 } = build();
  const r = await request(app2).get('/api/nope');
  assert.equal(r.status, 404);
});

// Gemmy #3457: any .clintgeek.com cookie with a stray % threw URIError in the
// cookie parser and took every route down, health included.
test('a malformed cookie does not break the app', async () => {
  const { app } = build({ gated: 'none', session: 'none' });
  const r = await request(app).get('/api/health').set('Cookie', 'bad=%E0%A4%A; geek_token=x');
  assert.equal(r.status, 200);
});

test('search: no session 401, no passkey 403, not owner 403, and IMAP untouched', async () => {
  for (const [gated, status] of [['none', 401], ['second_factor', 403], ['intruder', 403]]) {
    const { app, mailbox } = build({ gated });
    const r = await request(app).get('/api/folders/INBOX/search?q=hello');
    assert.equal(r.status, status, gated);
    assert.equal(mailbox.calls.length, 0, gated);
  }
});

test('search: owner gets results, query cleaned, no-store', async () => {
  const { app, mailbox } = build();
  const r = await request(app).get('/api/folders/Sent%20Items/search').query({ q: '  hello\r\nthere ' });
  assert.equal(r.status, 200);
  assert.equal(r.body.messages[0].uid, 7);
  assert.equal(r.headers['cache-control'], 'no-store');
  assert.deepEqual(mailbox.calls, [['searchMessages', 'Sent Items', 'hello there']]);
});

test('search: empty, blank or repeated q → 400, nothing searched', async () => {
  const { app, mailbox } = build();
  for (const qs of ['', '?q=', '?q=%20%0d%0a', '?q=a&q=b']) {
    const r = await request(app).get(`/api/folders/INBOX/search${qs}`);
    assert.equal(r.status, 400, qs);
    assert.equal(r.body.error, 'empty_query');
  }
  assert.equal(mailbox.calls.length, 0);
});

// ── search on the local mirror (T5) ──
import { openMirrorStore } from '../src/mirrorStore.js';
import nodePath from 'node:path';

function mirrorWith(readyFolders) {
  const dir = fs.mkdtempSync(nodePath.join(os.tmpdir(), 'app-mirror-'));
  const store = openMirrorStore(nodePath.join(dir, 'data'));
  store.syncFolderState('INBOX', 1);
  store.upsert('INBOX', { uid: 41, subject: 'Mirror hit', from: [{ name: 'Ann', address: 'ann@x' }], date: '2026-12-01T00:00:00Z', bodyText: 'hello from the index AND more' });
  store.upsert('INBOX', { uid: 42, subject: 'Other', bodyText: 'unrelated' });
  const searched = [];
  const real = store.search.bind(store);
  store.search = (match, opts) => { searched.push(match); return real(match, opts); };
  return { mirror: { store, isReady: (f) => readyFolders.includes(f) }, searched, done: () => { store.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

test('search: a ready folder is answered from the mirror, IMAP untouched', async () => {
  const m = mirrorWith(['INBOX']);
  try {
    const { app, mailbox } = build({ mirror: m.mirror });
    const r = await request(app).get('/api/folders/INBOX/search').query({ q: 'hello index' });
    assert.equal(r.status, 200);
    assert.equal(r.body.source, 'mirror');
    assert.equal(r.body.query, 'hello index');
    assert.deepEqual(r.body.messages.map((x) => x.uid), [41]);
    assert.equal(r.headers['cache-control'], 'no-store');
    assert.deepEqual(mailbox.calls, []);
    assert.deepEqual(m.searched, ['"hello" "index"*']);
  } finally { m.done(); }
});

test('search: FTS5 operators typed in the box search as text on the mirror', async () => {
  const m = mirrorWith(['INBOX']);
  try {
    const { app } = build({ mirror: m.mirror });
    for (const q of ['AND', 'subject:x', '"(', 'NEAR(a b)', '*']) {
      const r = await request(app).get('/api/folders/INBOX/search').query({ q });
      assert.equal(r.status, 200, q);
      assert.equal(r.body.source, 'mirror', q);
    }
  } finally { m.done(); }
});

test('search: a folder not fully synced yet falls back to IMAP', async () => {
  const m = mirrorWith(['INBOX']);
  try {
    const { app, mailbox } = build({ mirror: m.mirror });
    const r = await request(app).get('/api/folders/Sent/search').query({ q: 'hello' });
    assert.equal(r.status, 200);
    assert.equal(r.body.source, 'imap');
    assert.deepEqual(mailbox.calls, [['searchMessages', 'Sent', 'hello']]);
    assert.deepEqual(m.searched, []);
  } finally { m.done(); }
});

test('search: a failing mirror falls back to IMAP instead of erroring', async () => {
  const m = mirrorWith(['INBOX']);
  try {
    m.mirror.store.search = () => { throw new Error('database disk image is malformed'); };
    const { app, mailbox } = build({ mirror: m.mirror });
    const r = await request(app).get('/api/folders/INBOX/search').query({ q: 'hello' });
    assert.equal(r.status, 200);
    assert.equal(r.body.source, 'imap');
    assert.equal(mailbox.calls.length, 1);
  } finally { m.done(); }
});

test('search with a mirror: 401 / 403 before the index is touched', async () => {
  const m = mirrorWith(['INBOX']);
  try {
    for (const [gated, status] of [['none', 401], ['second_factor', 403], ['intruder', 403]]) {
      const { app } = build({ gated, mirror: m.mirror });
      const r = await request(app).get('/api/folders/INBOX/search?q=hello');
      assert.equal(r.status, status, gated);
    }
    assert.deepEqual(m.searched, []);
  } finally { m.done(); }
});

// ── push routes (INBOX_SPEC §4.4) ──
import { createPushStore } from '../src/pushStore.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const SUB = { endpoint: 'https://push.example/abc', keys: { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) } };
function pushDeps() {
  const store = createPushStore(fs.mkdtempSync(path.join(os.tmpdir(), 'mg-app-')));
  const sends = [];
  const pusher = { async send(p, o) { sends.push([p, o]); return { sent: 1, dropped: 0, failed: 0 }; } };
  return { store, pusher, sends, publicKey: 'PUBKEY' };
}
const okEndpoint = async (u) => u;

test('push routes: 401 without a session, 403 without passkey or for a non-owner; store untouched', async () => {
  const routes = [['get', '/api/push/key'], ['get', '/api/push/subscriptions'], ['post', '/api/push/subscriptions'], ['delete', '/api/push/subscriptions/x'], ['post', '/api/push/test']];
  for (const [gated, status] of [['none', 401], ['second_factor', 403], ['intruder', 403]]) {
    const push = pushDeps();
    const { app } = build({ gated, push, checkEndpoint: okEndpoint });
    for (const [m, u] of routes) {
      const r = await request(app)[m](u).set('Origin', 'https://mail.clintgeek.com').send({ subscription: SUB });
      assert.equal(r.status, status, `${gated} ${m} ${u}`);
    }
    assert.equal(push.store.list().length, 0);
    assert.equal(push.sends.length, 0);
  }
});

test('push off → 503 push_not_configured', async () => {
  const { app } = build();
  const r = await request(app).get('/api/push/key');
  assert.equal(r.status, 503);
  assert.equal(r.body.error, 'push_not_configured');
});

test('subscribe binds to this device, lists it, deletes it', async () => {
  const push = pushDeps();
  const { app } = build({ push, checkEndpoint: okEndpoint });
  assert.equal((await request(app).get('/api/push/key')).body.publicKey, 'PUBKEY');
  const r = await request(app).post('/api/push/subscriptions').send({ subscription: SUB, label: 'Pixel\r\n 9' });
  assert.equal(r.status, 201);
  assert.equal(push.store.list()[0].family, 'fam-1');
  assert.equal(push.store.list()[0].label, 'Pixel   9');
  const mine = await request(app).get('/api/push/subscriptions');
  assert.equal(mine.body.subscriptions[0].thisDevice, true);
  assert.equal(mine.headers['cache-control'], 'no-store');
  assert.equal(mine.body.subscriptions[0].endpoint, undefined);
  const other = await request(app).get('/api/push/subscriptions').set('x-test-family', 'fam-2');
  assert.equal(other.body.subscriptions[0].thisDevice, false);
  assert.equal((await request(app).delete(`/api/push/subscriptions/${r.body.id}`)).status, 204);
  assert.equal((await request(app).delete(`/api/push/subscriptions/${r.body.id}`)).status, 404);
});

test('subscribe refuses bad shapes, a session with no device, and non-public endpoints', async () => {
  const push = pushDeps();
  const deny = async () => { const e = new Error('endpoint_not_public'); e.code = 'endpoint_not_public'; throw e; };
  const { app } = build({ push, checkEndpoint: deny });
  for (const body of [{}, { subscription: { endpoint: SUB.endpoint } }, { subscription: { ...SUB, keys: { p256dh: '<script>', auth: 'x' } } }]) {
    assert.equal((await request(app).post('/api/push/subscriptions').send(body)).status, 400);
  }
  const r = await request(app).post('/api/push/subscriptions').send({ subscription: SUB });
  assert.equal(r.status, 400);
  assert.equal(r.body.error, 'endpoint_not_public');
  const nofam = await request(app).post('/api/push/subscriptions').set('x-test-family', '').send({ subscription: SUB });
  assert.equal(nofam.body.error, 'no_device_session');
  assert.equal(push.store.list().length, 0);
});

test('push writes from a foreign origin are refused by the CSRF guard', async () => {
  const push = pushDeps();
  const { app } = build({ push, checkEndpoint: okEndpoint });
  for (const [m, u] of [['post', '/api/push/subscriptions'], ['delete', '/api/push/subscriptions/x'], ['post', '/api/push/test']]) {
    const r = await request(app)[m](u).set('Cookie', 'geek_token=t').set('Origin', 'https://evil.example').send({ subscription: SUB });
    assert.equal(r.status, 403, `${m} ${u}`);
  }
  assert.equal(push.store.list().length, 0);
  assert.equal(push.sends.length, 0);
});

test('test push goes only to the asking device, at most once per 10 s', async () => {
  const push = pushDeps();
  const { app } = build({ push, checkEndpoint: okEndpoint });
  const r = await request(app).post('/api/push/test');
  assert.equal(r.status, 200);
  assert.equal(push.sends[0][1].onlyFamily, 'fam-1');
  assert.equal((await request(app).post('/api/push/test')).status, 429);
});

// ── list previews from the mirror (UI/UX batch H) ──
import { snippetOf, SNIPPET_MAX } from '../src/mirrorStore.js';

const listOf = (messages) => fakeMailbox({ async listMessages() { return { total: messages.length, page: 1, pageSize: 50, messages }; } });

test('snippetOf: one line, invisible padding dropped, cut on a whole character', () => {
  assert.equal(snippetOf('  Hello​‌ \n\n  there­﻿  '), 'Hello there');
  assert.equal(snippetOf(null), '');
  assert.equal(Array.from(snippetOf('é'.repeat(500))).length, SNIPPET_MAX);
  assert.equal(snippetOf('😀'.repeat(200)), '😀'.repeat(SNIPPET_MAX));
});

test('list: rows of a ready folder carry the first words from the mirror; the mail server is asked once, for the list only', async () => {
  const m = mirrorWith(['INBOX']);
  try {
    const mailbox = fakeMailbox({ async listMessages(folder, opts) { mailbox.calls.push(['listMessages', folder, opts]); return { total: 3, page: 1, pageSize: 50, messages: [{ uid: 42, subject: 'Other' }, { uid: 41, subject: 'Mirror hit' }, { uid: 7, subject: 'Not mirrored yet' }] }; } });
    const { app } = build({ mirror: m.mirror, mailbox });
    const r = await request(app).get('/api/folders/INBOX/messages');
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.messages, [
      { uid: 42, subject: 'Other', snippet: 'unrelated' },
      { uid: 41, subject: 'Mirror hit', snippet: 'hello from the index AND more' },
      { uid: 7, subject: 'Not mirrored yet' },
    ]);
    assert.equal(r.body.total, 3);
    assert.deepEqual(mailbox.calls.map((c) => c[0]), ['listMessages']);
  } finally { m.done(); }
});

test('list: a UID whose mirror row is another letter (a different subject) lends no text', async () => {
  const m = mirrorWith(['INBOX']);
  try {
    const { app } = build({ mirror: m.mirror, mailbox: listOf([{ uid: 41, subject: 'A different letter now' }, { uid: 42, subject: 'Other' }]) });
    const r = await request(app).get('/api/folders/INBOX/messages');
    assert.deepEqual(r.body.messages, [{ uid: 41, subject: 'A different letter now' }, { uid: 42, subject: 'Other', snippet: 'unrelated' }]);
  } finally { m.done(); }
});

test('list: no snippets from a folder still syncing, without a mirror, or when the read fails', async () => {
  const rows = [{ uid: 41, subject: 'Mirror hit' }];
  const m = mirrorWith([]);
  try {
    let r = await request(build({ mirror: m.mirror, mailbox: listOf(rows) }).app).get('/api/folders/INBOX/messages');
    assert.deepEqual(r.body.messages, rows);
    r = await request(build({ mailbox: listOf(rows) }).app).get('/api/folders/INBOX/messages');
    assert.deepEqual(r.body.messages, rows);
  } finally { m.done(); }
  const broken = mirrorWith(['INBOX']);
  try {
    broken.mirror.store.snippets = () => { throw new Error('database disk image is malformed'); };
    const r = await request(build({ mirror: broken.mirror, mailbox: listOf(rows) }).app).get('/api/folders/INBOX/messages');
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.messages, rows);
  } finally { broken.done(); }
});

test('list: snippets stay inside the folder asked for, and odd UIDs are ignored', async () => {
  const m = mirrorWith(['INBOX', 'Archiv']);
  try {
    m.mirror.store.syncFolderState('Archiv', 1);
    m.mirror.store.upsert('Archiv', { uid: 41, subject: 'Mirror hit', bodyText: 'the archive copy' });
    const r = await request(build({ mirror: m.mirror, mailbox: listOf([{ uid: 41, subject: 'Mirror hit' }]) }).app).get('/api/folders/Archiv/messages');
    assert.deepEqual(r.body.messages, [{ uid: 41, subject: 'Mirror hit', snippet: 'the archive copy' }]);
    assert.equal(m.mirror.store.snippets('INBOX', ['x', -1, 0, 1.5, null, "41 OR 1=1"]).size, 0);
    assert.equal(m.mirror.store.snippets('INBOX', []).size, 0);
  } finally { m.done(); }
});

test('search on the mirror: results carry the same preview', async () => {
  const m = mirrorWith(['INBOX']);
  try {
    const r = await request(build({ mirror: m.mirror }).app).get('/api/folders/INBOX/search').query({ q: 'hello index' });
    assert.equal(r.body.messages[0].snippet, 'hello from the index AND more');
  } finally { m.done(); }
});

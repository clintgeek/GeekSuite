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
  req.user = { id: who, username: 'u', email: 'u@x' };
  req.geek = { user: req.user, localUser: null };
  return next();
};

function build({ gated = OWNER, session = OWNER, mailbox = fakeMailbox(), fetchImpl } = {}) {
  const app = createApp({ mailbox, config, logger: quiet, authGated: authAs(gated), authSession: authAs(session), fetchImpl });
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

test('mark read/unread takes a boolean only', async () => {
  const { app, mailbox } = build();
  const ok = await request(app).post('/api/folders/INBOX/messages/7/seen').send({ seen: false });
  assert.equal(ok.status, 200);
  assert.deepEqual(mailbox.calls.at(-1), ['setSeen', 'INBOX', 7, false]);
  const bad = await request(app).post('/api/folders/INBOX/messages/7/seen').send({ seen: 'yes' });
  assert.equal(bad.status, 400);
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

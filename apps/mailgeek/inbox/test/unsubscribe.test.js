// Unsubscribe (DAILY_USE_SPEC D3): the headers, the one-click request's guard
// and the route. No network: DNS is a function here, and the "list" is a local
// server reached by an injected plain-HTTP request.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { parseUnsubscribe, postOneClick, unsubscribeOf, UnsubscribeError } from '../src/unsubscribe.js';
import { renderMessage } from '../src/message.js';
import { captureLogger } from './sendFixtures.js';

const OWNER = 'owner-123';
const ONE = ['List-Unsubscribe=One-Click'];
const config = { ownerUserId: OWNER, baseGeekUrl: 'http://basegeek.test', publicOrigin: 'https://mail.clintgeek.com', allowedOrigins: ['https://mail.clintgeek.com'], staticDir: '' };

// ── the headers ──

test('unsubscribe headers: link, mailto and one-click', () => {
  assert.deepEqual(parseUnsubscribe(['<https://l.test/u?a=1&b=2>, <mailto:leave@l.test?subject=leave%20me>'], ONE), {
    oneClick: true, link: 'https://l.test/u?a=1&b=2', mailto: { address: 'leave@l.test', subject: 'leave me' },
  });
  assert.deepEqual(parseUnsubscribe(['<mailto:leave@l.test>']), { oneClick: false, link: null, mailto: { address: 'leave@l.test', subject: 'unsubscribe' } });
  assert.deepEqual(parseUnsubscribe(['(comment) <http://l.test/a>, <https://l.test/b>, <https://l.test/c>']), { oneClick: false, link: 'https://l.test/b', mailto: null });
  // One-click needs an https: address and the exact words.
  assert.equal(parseUnsubscribe(['<mailto:leave@l.test>'], ONE).oneClick, false);
  assert.equal(parseUnsubscribe(['<https://l.test/>'], ['List-Unsubscribe=Maybe']).oneClick, false);
  assert.equal(parseUnsubscribe(['<https://l.test/>'], [' list-unsubscribe=one-click ']).oneClick, true);
});

test('unsubscribe headers: nothing usable is null', () => {
  for (const h of [undefined, [], [''], ['https://l.test/no-brackets'], ['<http://l.test/>'], ['<javascript:alert(1)>'], ['<https://user:pw@l.test/>'], ['<https://>'],
    [`<https://l.test/${'x'.repeat(2000)}>`], ['<mailto:>'], ['<mailto:a@l.test,b@l.test>'], ['<mailto:%zz@l.test>'], ['<mailto:a%0Ab@l.test>']]) {
    assert.equal(parseUnsubscribe(h, ONE), null, String(h).slice(0, 60));
  }
});

test('unsubscribe headers: the subject is one clean line of at most 200 characters', () => {
  const subject = (s) => parseUnsubscribe([`<mailto:a@l.test?body=x&Subject=${s}>`]).mailto.subject;
  assert.equal(subject('a%0D%0ABcc:%20x@y.test'), 'aBcc: x@y.test');
  assert.equal(subject('a+b'), 'a+b');
  assert.equal(subject('x'.repeat(300)).length, 200);
  assert.equal(subject('%zz'), 'unsubscribe');
  assert.equal(subject(''), 'unsubscribe');
});

const letter = (...headers) => Buffer.from([...headers, 'From: News <news@l.test>', 'Subject: Issue 1', '', 'hello', ''].join('\r\n'));
const CLICK = letter('List-Unsubscribe: <https://l.test/leave', ' ?key=secret-key>', 'List-Unsubscribe-Post: List-Unsubscribe=One-Click');

test('unsubscribe headers: read from a folded header, never from the body; in the message answer', async () => {
  assert.equal(unsubscribeOf(CLICK).link, 'https://l.test/leave?key=secret-key');
  assert.equal(unsubscribeOf(Buffer.from('Subject: x\r\n\r\nList-Unsubscribe: <https://l.test/>\r\n')), null);
  assert.deepEqual((await renderMessage(CLICK)).unsubscribe, { oneClick: true, link: 'https://l.test/leave?key=secret-key', mailto: null });
});

// ── the request ──

async function withList(handler, fn) {
  const hits = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => { hits.push({ method: req.method, url: req.url, headers: req.headers, body }); handler(req, res); });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const asked = [];
  // https.request in the app; here the same options over plain HTTP, kept to look at.
  const deps = { lookup: async () => [{ address: '127.0.0.1' }], request: (options, cb) => { asked.push(options); return http.request(options, cb); }, isAllowedAddress: () => true };
  try { return await fn({ hits, asked, deps, link: `https://list.example.test:${server.address().port}/leave?k=1` }); } finally {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
  }
}
const code = (p, want) => assert.rejects(p, (err) => { assert.ok(err instanceof UnsubscribeError); assert.equal(err.code, want); return true; });

test('one click: the POST the list expects, to the address that was checked, with nothing about the person', async () => {
  await withList((req, res) => { res.writeHead(202); res.end('thanks'); }, async ({ hits, asked, deps, link }) => {
    let lookups = 0;
    const out = await postOneClick(link, { ...deps, lookup: async () => { lookups += 1; return [{ address: '127.0.0.1' }]; } });
    assert.deepEqual(out, { ok: true, status: 202 });
    assert.equal(lookups, 1);
    assert.equal(asked[0].host, '127.0.0.1');
    assert.equal(asked[0].servername, 'list.example.test');
    assert.notEqual(asked[0].rejectUnauthorized, false);
    const [hit] = hits;
    assert.deepEqual([hit.method, hit.url, hit.body], ['POST', '/leave?k=1', 'List-Unsubscribe=One-Click']);
    assert.equal(hit.headers['content-type'], 'application/x-www-form-urlencoded');
    assert.deepEqual(Object.keys(hit.headers).sort(), ['connection', 'content-length', 'content-type', 'host', 'user-agent']);
    assert.doesNotMatch(hit.headers['user-agent'], /mailgeek|clintgeek/i);
  });
});

test('one click: an address in the house, or any address that is not public, is never contacted', async () => {
  await withList((req, res) => res.end(), async ({ hits, deps, link }) => {
    const guarded = { ...deps, isAllowedAddress: undefined };
    await code(postOneClick(link, guarded), 'not_public');
    await code(postOneClick(link, { ...guarded, lookup: async () => [{ address: '93.184.216.34' }, { address: '127.0.0.1' }] }), 'not_public');
    const { port } = new URL(link);
    for (const host of ['127.0.0.1', '192.168.1.17', '[::1]', '[::ffff:127.0.0.1]', '2130706433']) await code(postOneClick(`https://${host}:${port}/`, guarded), 'not_public');
    await code(postOneClick(link.replace('https:', 'http:'), deps), 'bad_scheme');
    await code(postOneClick(link.replace('https://', 'https://u:p@'), deps), 'bad_url');
    await code(postOneClick(link, { ...guarded, lookup: async () => { throw new Error('ENOTFOUND'); } }), 'unresolvable');
    assert.equal(hits.length, 0);
  });
});

test('one click: a redirect is not followed and is not a yes; nor is an error page', async () => {
  await withList((req, res) => { res.writeHead(req.url === '/err' ? 500 : 302, { Location: '/final' }); res.end(); }, async ({ hits, deps, link }) => {
    assert.deepEqual(await postOneClick(link, deps), { ok: false, status: 302 });
    assert.deepEqual(await postOneClick(new URL('/err', link).href, deps), { ok: false, status: 500 });
    assert.deepEqual(hits.map((h) => h.url), ['/leave?k=1', '/err']);
  });
});

test('one click: an endless answer is not read, and a silent list or resolver times out', { timeout: 5000 }, async () => {
  await withList((req, res) => { res.writeHead(200); res.write('x'); }, async ({ deps, link }) => {
    assert.deepEqual(await postOneClick(link, deps), { ok: true, status: 200 });
  });
  await withList(() => {}, async ({ deps, link }) => {
    await code(postOneClick(link, { ...deps, timeoutMs: 100 }), 'timeout');
    await code(postOneClick(link, { ...deps, timeoutMs: 100, lookup: () => new Promise(() => {}) }), 'timeout');
  });
});

// ── the route ──

function build({ gated = OWNER, source = CLICK, uidValidity = '7', post = async () => ({ ok: true, status: 200 }) } = {}) {
  const posted = [];
  const read = [];
  const logger = captureLogger();
  const auth = (req, res, next) => { if (gated === 'none') return res.status(401).json({}); req.user = { id: gated }; return next(); };
  const mailbox = { fetchSource: async (...a) => { read.push(a); return source ? { source, seen: true, flagged: false, uidValidity } : null; } };
  const app = createApp({ mailbox, config, logger, authGated: auth, authSession: auth, postOneClick: async (link) => { posted.push(link); return post(link); } });
  return { app, posted, read, logger };
}
const leave = (app, body = {}, uid = 5) => request(app).post(`/api/folders/INBOX/messages/${uid}/unsubscribe`).send(body);

test('the route takes the address from the letter, never from the request', async () => {
  const s = build();
  const r = await request(s.app).post('/api/folders/INBOX/messages/5/unsubscribe?link=https://evil.test/')
    .send({ link: 'https://evil.test/', url: 'https://evil.test/', unsubscribe: { link: 'https://evil.test/' }, uidValidity: '7' });
  assert.deepEqual([r.status, r.body], [200, { ok: true }]);
  assert.deepEqual(s.posted, ['https://l.test/leave?key=secret-key']);
  assert.deepEqual(s.read, [['INBOX', 5, { uidValidity: '7' }]]);
});

test('the route refuses: no session, not the owner, foreign origin, bad uid, no letter', async () => {
  for (const [gated, status] of [['none', 401], ['someone-else', 403]]) {
    const s = build({ gated });
    assert.equal((await leave(s.app)).status, status);
    assert.equal(s.read.length, 0);
  }
  const s = build();
  assert.equal((await request(s.app).post('/api/folders/INBOX/messages/5/unsubscribe').set('Origin', 'https://evil.example').set('Cookie', 'geek_token=abc').send({})).status, 403);
  assert.deepEqual((await leave(s.app, {}, 'abc')).body, { error: 'bad_uid' });
  assert.deepEqual((await leave(s.app, { uidValidity: 7 })).body, { error: 'bad_uid_validity' });
  assert.equal(s.read.length, 0);
  assert.equal((await leave(build({ source: null }).app)).status, 404);
});

test('the route refuses a letter without one click, and a UID that may now be another letter', async () => {
  for (const source of [letter(), letter('List-Unsubscribe: <https://l.test/leave>'), letter('List-Unsubscribe: <mailto:a@l.test>', 'List-Unsubscribe-Post: List-Unsubscribe=One-Click')]) {
    const s = build({ source });
    const r = await leave(s.app);
    assert.deepEqual([r.status, r.body], [409, { error: 'no_one_click' }]);
    assert.equal(s.posted.length, 0);
  }
  for (const uidValidity of ['8', null]) {
    const s = build({ uidValidity });
    const r = await leave(s.app, { uidValidity: '7' });
    assert.deepEqual([r.status, r.body], [409, { error: 'uid_validity_changed' }]);
    assert.equal(s.posted.length, 0);
  }
});

test('the route says why it failed, and neither the answer nor the log has the address', async () => {
  const throws = (c) => async () => { throw new UnsubscribeError(c); };
  for (const [post, status, body] of [
    [async () => ({ ok: false, status: 404 }), 502, { error: 'unsubscribe_failed', status: 404 }],
    [throws('timeout'), 502, { error: 'unsubscribe_failed' }],
    [throws('unresolvable'), 502, { error: 'unsubscribe_failed' }],
    [throws('not_public'), 400, { error: 'bad_unsubscribe_address' }],
    [throws('bad_url'), 400, { error: 'bad_unsubscribe_address' }],
  ]) {
    const s = build({ post });
    const r = await leave(s.app);
    assert.deepEqual([r.status, r.body], [status, body]);
    assert.doesNotMatch(`${JSON.stringify(r.body)}${s.logger.text()}`, /l\.test|secret-key/);
  }
});

test('unwired, the route uses the real guard: a letter that names this machine is refused', async () => {
  const auth = (req, res, next) => { req.user = { id: OWNER }; next(); };
  const source = letter('List-Unsubscribe: <https://127.0.0.1:9/leave>', 'List-Unsubscribe-Post: List-Unsubscribe=One-Click');
  const app = createApp({ mailbox: { fetchSource: async () => ({ source, uidValidity: '7' }) }, config, logger: captureLogger(), authGated: auth, authSession: auth });
  const r = await leave(app);
  assert.deepEqual([r.status, r.body], [400, { error: 'bad_unsubscribe_address' }]);
});

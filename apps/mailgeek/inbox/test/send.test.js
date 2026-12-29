// Sending routes end to end (SENDING_SPEC §4, §5, §7, §8): the real app, the
// real send store in a temp dir, the real Sent copier on a fake IMAP client,
// and a fake SMTP transport that only records. No network, synthetic mail.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { createSender, RETRY } from '../src/send.js';
import { openSendStore } from '../src/sendStore.js';
import { createSentCopier, createTransportFactory, smtpOptions, smtpRefused } from '../src/sendTransport.js';
import { loadSendConfig } from '../src/sendConfig.js';
import { IDENTITIES, DIRECT, VIA_GMAIL, rawMail, captureLogger, makeIdentities, clint } from './sendFixtures.js';

process.umask(0o022); // mode checks must not pass just because the shell's umask is 077

const OWNER = 'owner-123';
const config = {
  ownerUserId: OWNER,
  baseGeekUrl: 'http://basegeek.test',
  publicOrigin: 'https://mail.clintgeek.com',
  allowedOrigins: ['https://mail.clintgeek.com'],
  staticDir: '',
};
const IMAP = { host: 'imap.test', port: 993, secure: true, user: 'clint@clintgeek.com', pass: 'not-a-real-password' };
const T0 = Date.parse('2026-12-25T12:00:00Z');
const LINE = '\u2014 Sent from clint@clintgeek.com. My Gmail address is being retired; please use this one.';

const authAs = (who) => (req, res, next) => {
  if (who === 'none') return res.status(401).json({ message: 'Authentication token required' });
  if (who === 'second_factor') return res.status(403).json({ error: 'second_factor_required', code: 'SECOND_FACTOR_REQUIRED' });
  req.user = { id: who, username: 'u', email: 'u@x', family: 'fam-1' };
  return next();
};

/** SMTP stand-in: records every call; `behave` decides each answer. */
function fakeSmtp(behave = async () => ({ response: '250 2.0.0 Ok: queued', messageId: 'x' })) {
  const calls = [];
  const made = [];
  const transport = { sendMail: async (opts) => { calls.push(opts); return behave(opts, calls.length); } };
  const transportFor = createTransportFactory({ createTransport: (opts) => { made.push(opts); return transport; } });
  return { calls, made, transportFor };
}

/** ImapFlow stand-in for the Sent copier. */
function fakeImap({ failAppend = 0, failFlags = false, appendGate = null } = {}) {
  const log = [];
  let appendFailures = failAppend;
  const client = () => ({
    on() {},
    async connect() { log.push(['connect']); },
    async logout() { log.push(['logout']); },
    async list() {
      return [
        { path: 'INBOX', specialUse: '\\Inbox', flags: new Set() },
        { path: 'Sent', specialUse: null, flags: new Set() }, // a decoy: named Sent, not \Sent
        { path: 'Sent Items', specialUse: '\\Sent', flags: new Set() },
      ];
    },
    async append(folder, raw, flags) {
      log.push(['append', folder, Buffer.from(raw), flags]);
      if (appendGate) await appendGate();
      if (appendFailures > 0) { appendFailures -= 1; throw Object.assign(new Error('NO [OVERQUOTA]'), { code: 'NO' }); }
      return { destination: folder, uid: 1 };
    },
    async getMailboxLock(folder) { log.push(['lock', folder]); return { release() {} }; },
    async messageFlagsAdd(range, flags, opts) {
      log.push(['flagsAdd', range, flags, opts]);
      if (failFlags) throw new Error('flag failed');
      return true;
    },
  });
  return { log, createClient: client, appends: () => log.filter((l) => l[0] === 'append'), flags: () => log.filter((l) => l[0] === 'flagsAdd'), failMore: (n) => { appendFailures = n; } };
}

/** A mailbox with the originals a reply or forward can point at. */
function fakeMailbox(messages = {}) {
  const calls = [];
  return {
    calls,
    async listFolders() { calls.push(['listFolders']); return [{ path: 'INBOX', name: 'INBOX', specialUse: '\\Inbox', messages: 1, unseen: 0 }]; },
    async fetchSource(folder, uid) { calls.push(['fetchSource', folder, uid]); return messages[`${folder}/${uid}`] ? { source: messages[`${folder}/${uid}`], seen: true, flagged: false } : null; },
  };
}

const MAILS = {
  'INBOX/7': rawMail(DIRECT),
  'INBOX/8': rawMail(VIA_GMAIL),
  'INBOX/9': Buffer.from([
    'From: Dave <dave@example.test>', 'To: clint@clintgeek.com', 'Subject: Files', 'Message-ID: <f@example.test>',
    'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary="b"', '',
    '--b', 'Content-Type: text/plain', '', 'See attached', '--b',
    'Content-Type: application/pdf; name="../../plan.pdf"', 'Content-Disposition: attachment; filename="../../plan.pdf"',
    'Content-Transfer-Encoding: base64', '', 'JVBERi0xLjQK', '--b--', '',
  ].join('\r\n')),
};

/**
 * The whole thing, wired like server.js. `sendConfig` defaults to "on" with
 * the synthetic identities; `dir` lets a test reopen the same store.
 */
function build({ gated = OWNER, sendConfig, dir, smtp = fakeSmtp(), imap = fakeImap(), clock = { t: T0 }, recover = true } = {}) {
  const dataDir = dir || fs.mkdtempSync(path.join(os.tmpdir(), 'mg-send-'));
  const logger = captureLogger();
  const cfg = sendConfig || { state: 'on', dir: path.join(dataDir, 'send'), identities: IDENTITIES };
  const now = () => clock.t;
  const store = cfg.state === 'on' ? openSendStore(cfg.dir, { now }) : null;
  const mailbox = fakeMailbox(MAILS);
  const sender = createSender({
    sendConfig: cfg, store, transportFor: smtp.transportFor,
    copier: createSentCopier(IMAP, { logger, createClient: imap.createClient }),
    mailbox, logger, now,
  });
  if (recover) sender.recover();
  const app = createApp({ mailbox, config, logger, authGated: authAs(gated), authSession: authAs(gated), sender });
  return { app, sender, store, smtp, imap, logger, mailbox, clock, dataDir, cfg };
}

let n = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
const body = (over = {}) => ({ clientId: uuid(), identityId: 'clint', to: ['alice@example.test'], subject: 'Lunch', text: 'Tomorrow?', ...over });
const post = (app, b) => request(app).post('/api/send').send(b);

// ── access ───────────────────────────────────────────────────────────────

const ROUTES = [
  ['post', '/api/send'],
  ['get', '/api/send'],
  ['get', `/api/send/${'0b9c5a4e-1f2d-4c3b-8a7e-6d5c4b3a2f10'}`],
  ['get', '/api/send/draft?folder=INBOX&uid=7'],
  ['put', '/api/send/signature'],
  ['get', '/api/send/identities'],
];

test('no session → 401 on every send route; SMTP and IMAP never touched', async () => {
  const s = build({ gated: 'none' });
  for (const [m, url] of ROUTES) {
    const r = await request(s.app)[m](url).send(m === 'post' ? body() : undefined);
    assert.equal(r.status, 401, url);
  }
  assert.equal(s.smtp.calls.length, 0);
  assert.equal(s.imap.log.length, 0);
});

test('non-owner and passkey-less device → 403 on every send route', async () => {
  for (const [who, error] of [['someone-else', 'not_owner'], ['second_factor', 'second_factor_required']]) {
    const s = build({ gated: who });
    for (const [m, url] of ROUTES) {
      const r = await request(s.app)[m](url).send(m === 'post' ? body() : undefined);
      assert.equal(r.status, 403, `${who} ${url}`);
      assert.equal(r.body.error, error);
    }
    assert.equal(s.smtp.calls.length, 0);
  }
});

test('a send from a foreign Origin is refused by the CSRF guard', async () => {
  const s = build();
  const r = await request(s.app).post('/api/send').set('Origin', 'https://evil.example').set('Cookie', 'geek_token=abc').send(body());
  assert.equal(r.status, 403);
  assert.equal(s.smtp.calls.length, 0);
  assert.equal(s.store.usage().hour, 0);
});

// ── off / misconfigured ──────────────────────────────────────────────────

test('sending off → 503 sending_off on send routes; reading is unaffected', async () => {
  const s = build({ sendConfig: { state: 'off' } });
  for (const [m, url] of ROUTES) {
    const r = await request(s.app)[m](url).send(m === 'post' ? body() : undefined);
    assert.equal(r.status, 503, url);
    assert.equal(r.body.error, 'sending_off');
  }
  const read = await request(s.app).get('/api/folders');
  assert.equal(read.status, 200);
  assert.equal(read.body.folders[0].path, 'INBOX');
  assert.equal(s.smtp.calls.length, 0);
});

test('the default app (no sender given) is off: 503, reading unaffected', async () => {
  const app = createApp({ mailbox: fakeMailbox(), config, logger: captureLogger(), authGated: authAs(OWNER), authSession: authAs(OWNER) });
  assert.equal((await post(app, body())).status, 503);
  assert.equal((await request(app).get('/api/folders')).status, 200);
});

test('identities.json invalid (644, port 25, domain mismatch) → 503 misconfigured, zero SMTP, reader ok', async () => {
  for (const [opts, list] of [
    [{ fileMode: 0o644 }, (p) => [clint(p)]],
    [{}, (p) => [clint(p, { smtp: { port: 25 } })]],
    [{}, (p) => [clint(p, { smtp: { user: 'clint@fussymonkey.dev' } })]],
    [{ passMode: 0o644 }, (p) => [clint(p)]],
  ]) {
    const { file, dir } = makeIdentities(list, opts);
    const cfg = loadSendConfig({ SEND: 'on', DATA_DIR: dir, IDENTITIES_FILE: file });
    assert.equal(cfg.state, 'misconfigured');
    const s = build({ sendConfig: cfg });
    const r = await post(s.app, body());
    assert.equal(r.status, 503);
    assert.equal(r.body.error, 'sending_misconfigured');
    assert.equal(s.smtp.calls.length, 0);
    assert.equal((await request(s.app).get('/api/folders')).status, 200);
  }
});

test('a domain mismatch that slips past the loader is still refused before SMTP', async () => {
  const bad = [{ ...IDENTITIES[0], smtp: { ...IDENTITIES[0].smtp, user: 'clint@fussymonkey.dev' } }];
  const s = build({ sendConfig: { state: 'on', dir: path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mg-send-')), 'send'), identities: bad } });
  const r = await post(s.app, body());
  assert.equal(r.status, 503);
  assert.equal(r.body.error, 'sending_misconfigured');
  assert.equal(s.smtp.calls.length, 0);
  assert.equal(s.store.usage().hour, 0);
});

// ── body limits (Gemmy build note 1) ─────────────────────────────────────

test('a > 16 kB POST /api/send is not 413; a 17 kB POST to another route still is', async () => {
  const s = build();
  const big = Buffer.alloc(300 * 1024, 7).toString('base64');
  const r = await post(s.app, body({ attachments: [{ filename: 'photo.jpg', contentType: 'image/jpeg', base64: big }] }));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(s.smtp.calls.length, 1);
  const other = await request(s.app).post('/api/folders/INBOX/messages/7/flag').set('Content-Type', 'application/json')
    .send(JSON.stringify({ flagged: true, pad: 'x'.repeat(17 * 1024) }));
  assert.equal(other.status, 413);
  const health = await request(s.app).post('/api/auth/refresh').set('Content-Type', 'application/json')
    .send(JSON.stringify({ pad: 'x'.repeat(17 * 1024) }));
  assert.equal(health.status, 413);
});

test('an unauthenticated big POST /api/send is refused before its body is read', async () => {
  const s = build({ gated: 'none' });
  const r = await post(s.app, body({ text: 'x'.repeat(200 * 1024) }));
  assert.equal(r.status, 401);
});

// ── the send ─────────────────────────────────────────────────────────────

test('a send: one SMTP call, Bcc only in the envelope, same bytes to \\Sent (by special-use), done', async () => {
  const s = build();
  const b = body({ to: [{ name: 'Alice', address: 'alice@example.test' }], cc: ['carol@example.test'], bcc: ['hidden.person@secret.test'], from: 'ceo@evil.test' });
  const r = await post(s.app, b);
  assert.equal(r.status, 200);
  assert.equal(r.body.state, 'done');
  assert.equal(r.body.copyPending, false);
  assert.equal(r.headers['cache-control'], 'no-store');
  assert.equal(s.smtp.calls.length, 1);
  const call = s.smtp.calls[0];
  assert.deepEqual(call.envelope, { from: 'clint@clintgeek.com', to: ['alice@example.test', 'carol@example.test', 'hidden.person@secret.test'] });
  const wire = call.raw.toString('latin1');
  assert.ok(!/hidden\.person|secret\.test|^bcc:/im.test(wire), 'Bcc in the wire bytes');
  assert.match(wire, /^From: Clint <clint@clintgeek\.com>$/m);
  assert.ok(!wire.includes('evil.test'));
  const [append] = s.imap.appends();
  assert.equal(append[1], 'Sent Items');
  assert.deepEqual(append[3], ['\\Seen']);
  assert.ok(append[2].equals(call.raw), 'Sent copy is not the exact bytes sent');
  assert.ok(!/hidden\.person/.test(append[2].toString('latin1')));
  assert.equal(s.store.get(b.clientId).state, 'done');
  // TLS options were built from the identity.
  assert.equal(s.smtp.made[0].secure, true);
  assert.equal(s.smtp.made[0].tls.rejectUnauthorized, true);
});

test('smtpOptions: 465 is implicit TLS, 587 requires STARTTLS, certificates checked', () => {
  const a = smtpOptions(IDENTITIES[0]);
  assert.equal(a.secure, true);
  assert.equal(a.tls.rejectUnauthorized, true);
  const b = smtpOptions(IDENTITIES[1]);
  assert.equal(b.secure, false);
  assert.equal(b.requireTLS, true);
  assert.throws(() => smtpOptions({ smtp: { ...IDENTITIES[0].smtp, port: 25 } }));
});

test('header injection → 400, zero SMTP, no quota used', async () => {
  const s = build();
  for (const b of [
    body({ subject: 'Hi\r\nBcc: victim@example.test' }),
    body({ to: [{ name: 'A\nB', address: 'a@example.test' }] }),
    body({ attachments: [{ filename: 'x\r\n.txt', contentType: 'text/plain', base64: 'eA==' }] }),
    body({ clientId: '../x' }),
  ]) {
    const r = await post(s.app, b);
    assert.equal(r.status, 400, JSON.stringify(r.body));
  }
  assert.equal(s.smtp.calls.length, 0);
  assert.equal(s.store.usage().hour, 0);
  assert.equal(fs.readdirSync(s.store.outboxDir).length, 0);
});

test('double tap: two concurrent sends with one clientId → exactly one SMTP call', async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const smtp = fakeSmtp(async () => { await gate; return { response: '250 ok' }; });
  const s = build({ smtp });
  const b = body();
  const first = post(s.app, b).then((r) => r);
  const second = (async () => {
    // Let the first reach SMTP, then tap again.
    while (smtp.calls.length === 0) await new Promise((r) => setTimeout(r, 2));
    return post(s.app, b);
  })();
  // A guard that let the second tap through would block it on the gate too:
  // stop waiting after 2 s so that shows up as a failure, not a hang.
  const r2 = await Promise.race([second, new Promise((r) => { setTimeout(r, 2000, null).unref(); })]);
  release();
  const r1 = await first;
  assert.ok(r2, 'the second tap waited on SMTP: it was sent twice');
  assert.equal(smtp.calls.length, 1);
  assert.equal(r1.status, 200);
  assert.equal(r2.status, 409);
  assert.equal(r2.body.error, 'in_progress');
  // A third tap after it finished gets the stored result, still one call.
  const r3 = await post(s.app, b);
  assert.equal(r3.status, 200);
  assert.equal(r3.body.state, 'done');
  assert.equal(smtp.calls.length, 1);
  assert.equal(s.store.usage().hour, 1);
});

test('double tap, both in flight before either claims → still one SMTP call', async () => {
  const smtp = fakeSmtp(async () => { await new Promise((r) => setTimeout(r, 20)); return { response: '250 ok' }; });
  const s = build({ smtp });
  const b = body();
  const rs = await Promise.all([post(s.app, b), post(s.app, b), post(s.app, b)]);
  assert.equal(smtp.calls.length, 1);
  assert.deepEqual(rs.map((r) => r.status).sort(), [200, 409, 409]);
});

test('rate limit: 21st in an hour → 429 + Retry-After; failures use a slot; 400s do not', async () => {
  const smtp = fakeSmtp(async (opts, i) => {
    if (i <= 20 && i % 3 === 0) throw Object.assign(new Error('refused'), { responseCode: 554 });
    return { response: '250 ok' };
  });
  const s = build({ smtp });
  for (let i = 0; i < 5; i += 1) assert.equal((await post(s.app, body({ to: [] }))).status, 400);
  const statuses = [];
  for (let i = 0; i < 20; i += 1) statuses.push((await post(s.app, body())).status);
  assert.ok(statuses.includes(502), 'some sends should have failed');
  assert.ok(statuses.every((x) => x === 200 || x === 502));
  const r = await post(s.app, body());
  assert.equal(r.status, 429);
  assert.equal(r.body.error, 'rate_limited');
  assert.ok(Number(r.headers['retry-after']) > 0 && Number(r.headers['retry-after']) <= 3600);
  assert.equal(smtp.calls.length, 20);
  // An hour later the hourly window has room again.
  s.clock.t += 3600_000 + 1000;
  assert.equal((await post(s.app, body())).status, 200);
});

test('rate limit: 100 a day across all identities', async () => {
  const s = build();
  const ids = ['clint', 'fm', 'rc'];
  for (let i = 0; i < 100; i += 1) {
    if (i > 0 && i % 20 === 0) s.clock.t += 3600_000 + 1;
    const r = await post(s.app, body({ identityId: ids[i % 3] }));
    assert.equal(r.status, 200, `send ${i}`);
  }
  s.clock.t += 3600_000 + 1;
  const r = await post(s.app, body({ identityId: 'fm' }));
  assert.equal(r.status, 429);
  assert.ok(Number(r.headers['retry-after']) > 3600);
});

test('the count survives reopening the store and deleting mirror/', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mg-send-'));
  fs.mkdirSync(path.join(dir, 'mirror'));
  fs.writeFileSync(path.join(dir, 'mirror', 'mirror.db'), 'x');
  const clock = { t: T0 };
  const a = build({ dir, clock });
  for (let i = 0; i < 20; i += 1) assert.equal((await post(a.app, body())).status, 200);
  a.store.close();
  fs.rmSync(path.join(dir, 'mirror'), { recursive: true });
  const b = build({ dir, clock });
  assert.equal((await post(b.app, body())).status, 429);
  assert.equal(b.smtp.calls.length, 0);
});

test('SMTP refusal → failed (502 with code), stored; a retap returns it without sending', async () => {
  const smtp = fakeSmtp(async () => { throw Object.assign(new Error('550 no'), { responseCode: 550, response: '550 5.7.1 rejected' }); });
  const s = build({ smtp });
  const b = body();
  const r = await post(s.app, b);
  assert.equal(r.status, 502);
  assert.equal(r.body.state, 'failed');
  assert.equal(r.body.smtpCode, 550);
  assert.equal(s.imap.appends().length, 0);
  assert.equal((await post(s.app, b)).status, 502);
  assert.equal(smtp.calls.length, 1);
});

// Box Copilot #3900: a send that breaks off with no reply may already be out.
// It must come back `uncertain` (Compose: "may have gone out"), never `failed`
// (Compose: "Nothing went out", and a fresh clientId sends it twice).
// Error shapes are nodemailer 6's own: _formatError keeps the socket error and
// sets code + command; every socket error is tagged 'CONN', even mid-DATA.
const nmErr = (message, extra) => Object.assign(new Error(message), extra);
const BROKE_OFF = [
  ['socket timeout mid-DATA', nmErr('Timeout', { code: 'ETIMEDOUT', command: 'CONN' })],
  ['reset mid-DATA', nmErr('read ECONNRESET', { code: 'ESOCKET', command: 'CONN', errno: -104, syscall: 'read' })],
  ['closed with no reply', nmErr('Connection closed unexpectedly', { code: 'ECONNECTION', command: 'CONN' })],
  ['an unknown throw', new Error('something odd')],
];
const REFUSED = [
  ['550 after the body', nmErr('Message failed: 550 5.7.1 no', { code: 'EMESSAGE', command: 'DATA', response: '550 5.7.1 no', responseCode: 550 })],
  ['421 closing the connection', nmErr('Connection closed unexpectedly: 421 bye', { code: 'ECONNECTION', command: 'CONN', response: '421 bye', responseCode: 421 })],
  ['login refused', nmErr('Invalid login: 535 nope', { code: 'EAUTH', command: 'AUTH PLAIN', response: '535 nope', responseCode: 535 })],
  ['connection refused', nmErr('connect ECONNREFUSED', { code: 'ESOCKET', command: 'CONN', errno: -111, syscall: 'connect' })],
  ['DNS failure', nmErr('getaddrinfo ENOTFOUND', { code: 'EDNS', command: 'CONN', syscall: 'getaddrinfo' })],
  ['stopped before talking', nmErr('Empty message', { code: 'EMESSAGE', command: 'API' })],
];

test('smtpRefused: only a reply, or never connecting, proves nothing went out', () => {
  for (const [what, err] of BROKE_OFF) assert.equal(smtpRefused(err), false, what);
  for (const [what, err] of REFUSED) assert.equal(smtpRefused(err), true, what);
});

test('SMTP breaks off with no reply → uncertain (409), never failed; a retap does not send again', async () => {
  for (const [what, err] of BROKE_OFF) {
    const smtp = fakeSmtp(async () => { throw err; });
    const s = build({ smtp });
    const b = body();
    const r = await post(s.app, b);
    assert.equal(r.status, 409, what);
    assert.equal(r.body.error, 'uncertain', what);
    assert.equal(s.store.get(b.clientId).state, 'uncertain', what);
    assert.equal((await post(s.app, b)).body.error, 'uncertain', what);
    assert.equal(smtp.calls.length, 1, what);
    assert.equal(s.imap.appends().length, 0, what);
    s.clock.t += 2 * 24 * 3600_000;
    await s.sender.runDueCopies();
    assert.equal(smtp.calls.length, 1, what);
    assert.equal((await request(s.app).get(`/api/send/${b.clientId}`)).body.state, 'uncertain', what);
    assert.match(s.logger.text(), /may have gone out/, what);
  }
});

test('SMTP refusals of every kind stay failed (502)', async () => {
  for (const [what, err] of REFUSED) {
    const s = build({ smtp: fakeSmtp(async () => { throw err; }) });
    const r = await post(s.app, body());
    assert.equal(r.status, 502, what);
    assert.equal(r.body.state, 'failed', what);
  }
});

// ── crash recovery ───────────────────────────────────────────────────────

test('a row left in `sending` comes back as `uncertain` on boot and is never sent', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mg-send-'));
  const clock = { t: T0 };
  const first = build({ dir, clock });
  const stuck = uuid();
  const claimedOnly = uuid();
  first.store.claim({ clientId: stuck, identityId: 'clint', recipientCount: 1, recipientDomains: ['example.test'] });
  first.store.markSending(stuck);
  first.store.claim({ clientId: claimedOnly, identityId: 'clint', recipientCount: 1, recipientDomains: ['example.test'] });
  first.store.close(); // the process "dies" here

  const s = build({ dir, clock });
  assert.equal(s.store.get(stuck).state, 'uncertain');
  assert.equal(s.store.get(claimedOnly).state, 'failed');
  const r = await post(s.app, body({ clientId: stuck }));
  assert.equal(r.status, 409);
  assert.equal(r.body.error, 'uncertain');
  s.clock.t += 2 * 24 * 3600_000;
  await s.sender.runDueCopies();
  assert.equal(s.smtp.calls.length, 0);
  assert.equal(s.imap.appends().length, 0);
  const g = await request(s.app).get(`/api/send/${stuck}`);
  assert.equal(g.body.state, 'uncertain');
  assert.match(s.logger.text(), /never resent/);
});

// ── APPEND and flags ─────────────────────────────────────────────────────

test('APPEND fails → 200 copyPending, outbox 600, \\Answered still set, retry lands it, never a second SMTP call', async () => {
  const imap = fakeImap({ failAppend: 2 });
  const s = build({ imap });
  const b = body({ inReplyTo: { folder: 'INBOX', uid: 7 } });
  const r = await post(s.app, b);
  assert.equal(r.status, 200);
  assert.equal(r.body.copyPending, true);
  assert.equal(r.body.state, 'copy_pending');
  const file = path.join(s.store.outboxDir, `${b.clientId}.eml`);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.equal(fs.statSync(s.store.outboxDir).mode & 0o777, 0o700);
  assert.ok(fs.readFileSync(file).equals(s.smtp.calls[0].raw));
  // \Answered on the original, after SMTP accepted, even though the copy failed.
  assert.deepEqual(s.imap.flags().map((f) => [f[1], f[2]]), [['7', ['\\Answered']]]);

  // Not due yet: nothing tried.
  await s.sender.runDueCopies();
  assert.equal(s.imap.appends().length, 1);
  s.clock.t += RETRY.quick[0];
  await s.sender.runDueCopies(); // fails (second failure)
  assert.equal(s.store.get(b.clientId).state, 'copy_pending');
  s.clock.t += RETRY.quick[1];
  await s.sender.runDueCopies(); // lands
  assert.equal(s.store.get(b.clientId).state, 'done');
  assert.ok(!fs.existsSync(file));
  assert.equal(s.smtp.calls.length, 1);
  const appends = s.imap.appends();
  assert.equal(appends.length, 3);
  assert.ok(appends.every((a) => a[1] === 'Sent Items' && a[2].equals(s.smtp.calls[0].raw)));
});

test('APPEND still failing after 24 h → bytes stay in the outbox, one error line, no more tries', async () => {
  const imap = fakeImap({ failAppend: 10_000 });
  const s = build({ imap });
  const b = body();
  await post(s.app, b);
  for (let i = 0; i < 200; i += 1) {
    s.clock.t += RETRY.every;
    await s.sender.runDueCopies();
  }
  const row = s.store.get(b.clientId);
  assert.equal(row.state, 'copy_pending');
  assert.equal(row.copyGaveUp, true);
  assert.ok(fs.existsSync(path.join(s.store.outboxDir, `${b.clientId}.eml`)));
  assert.equal(s.logger.lines.filter((l) => l.startsWith('error') && /after 24 h/.test(l)).length, 1);
  assert.ok(s.imap.appends().length < 110);
  assert.equal(s.smtp.calls.length, 1);
});

test('outbox write fails too → still 200 copyPending (the mail is out), one error line, never resent', async () => {
  const s = build({ imap: fakeImap({ failAppend: 1 }) });
  s.store.writeOutbox = () => { throw Object.assign(new Error('disk full'), { code: 'ENOSPC' }); };
  const b = body();
  const r = await post(s.app, b);
  assert.equal(r.status, 200);
  assert.equal(r.body.copyPending, true);
  assert.equal(s.store.get(b.clientId).copyGaveUp, true);
  assert.match(s.logger.text(), /could not write the outbox file/);
  s.clock.t += 2 * 24 * 3600_000;
  await s.sender.runDueCopies();
  assert.equal(s.smtp.calls.length, 1);
});

test('\\Answered failure is only logged; the reply still answers 200', async () => {
  const s = build({ imap: fakeImap({ failFlags: true }) });
  const r = await post(s.app, body({ inReplyTo: { folder: 'INBOX', uid: 7 } }));
  assert.equal(r.status, 200);
  assert.equal(r.body.state, 'done');
  assert.match(s.logger.text(), /could not set \\Answered/);
});

test('a new message sets no flag; a reply to a missing original → 404, nothing sent', async () => {
  const s = build();
  assert.equal((await post(s.app, body())).status, 200);
  assert.equal(s.imap.flags().length, 0);
  const r = await post(s.app, body({ inReplyTo: { folder: 'INBOX', uid: 404 } }));
  assert.equal(r.status, 404);
  assert.equal(r.body.error, 'original_not_found');
  assert.equal(s.smtp.calls.length, 1);
  assert.equal(s.store.usage().hour, 1);
});

// ── threading, footer, forward ───────────────────────────────────────────

test('a reply carries In-Reply-To and References from the original', async () => {
  const s = build();
  await post(s.app, body({ inReplyTo: { folder: 'INBOX', uid: 8 } }));
  const wire = s.smtp.calls[0].raw.toString('latin1');
  assert.match(wire, /^In-Reply-To: <gmail-1@example\.test>$/m);
  assert.match(wire, /^References: <root@example\.test> <gmail-1@example\.test>$/m);
});

const textOf = (raw) => raw.toString('utf8').replace(/=\r?\n/g, '').replace(/=E2=80=94/g, '\u2014');

test('footer: only on a reply to via-Gmail mail; noFooter and new mail get none; never twice', async () => {
  const s = build();
  await post(s.app, body({ text: 'Sure.', inReplyTo: { folder: 'INBOX', uid: 8 } }));
  await post(s.app, body({ text: 'Sure.', inReplyTo: { folder: 'INBOX', uid: 7 } }));
  await post(s.app, body({ text: 'Sure.', inReplyTo: { folder: 'INBOX', uid: 8 }, noFooter: true }));
  await post(s.app, body({ text: 'Sure.' }));
  await post(s.app, body({ text: `Sure.\n\n${LINE}`, inReplyTo: { folder: 'INBOX', uid: 8 } }));
  const texts = s.smtp.calls.map((c) => textOf(c.raw));
  assert.ok(texts[0].includes(LINE), 'via Gmail reply should have the footer');
  assert.ok(!texts[1].includes('Gmail address is being retired'), 'direct reply has a footer');
  assert.ok(!texts[2].includes('Gmail address is being retired'), 'noFooter ignored');
  assert.ok(!texts[3].includes('Gmail address is being retired'), 'new mail has a footer');
  assert.equal(texts[4].split('Gmail address is being retired').length - 1, 1, 'double footer');
});

test('forward attaches the original\'s attachments, file names made safe', async () => {
  const s = build();
  const r = await post(s.app, body({ forward: { folder: 'INBOX', uid: 9 } }));
  assert.equal(r.status, 200);
  const wire = s.smtp.calls[0].raw.toString('latin1');
  assert.match(wire, /Content-Type: application\/pdf/);
  assert.ok(!wire.includes('../'), 'path in a forwarded file name');
  assert.match(wire, /JVBERi0xLjQK/);
  assert.equal(s.imap.flags().length, 0);
});

// ── status and draft routes ──────────────────────────────────────────────

test('GET /api/send/:clientId: no-store, metadata only, strict UUID', async () => {
  const s = build();
  const b = body({ subject: 'Secret plans', text: 'The body' });
  await post(s.app, b);
  const r = await request(s.app).get(`/api/send/${b.clientId}`);
  assert.equal(r.status, 200);
  assert.equal(r.headers['cache-control'], 'no-store');
  assert.equal(r.body.state, 'done');
  assert.equal(r.body.recipientCount, 1);
  const json = JSON.stringify(r.body);
  assert.ok(!/Secret plans|The body|alice@/.test(json));
  for (const bad of ['..%2Fx', 'abc', `${b.clientId}.eml`]) {
    const x = await request(s.app).get(`/api/send/${bad}`);
    assert.equal(x.status, 400, bad);
  }
  assert.equal((await request(s.app).get(`/api/send/${uuid()}`)).status, 404);
  const list = await request(s.app).get('/api/send');
  assert.equal(list.status, 200);
  assert.equal(list.headers['cache-control'], 'no-store');
});

test('GET /api/send/identities: id, address, name and signature only; no-store; not taken for a clientId', async () => {
  const s = build();
  const r = await request(s.app).get('/api/send/identities');
  assert.equal(r.status, 200);
  assert.equal(r.headers['cache-control'], 'no-store');
  assert.ok(Array.isArray(r.body.identities) && r.body.identities.length > 0);
  for (const i of r.body.identities) assert.deepEqual(Object.keys(i).sort(), ['address', 'id', 'name', 'signature']);
  assert.ok(!/pass|secret|\/run\//i.test(JSON.stringify(r.body)));
  assert.equal(s.smtp.calls.length, 0);
});

test('GET /api/send/draft: reply-all with Chef\'s own addresses removed; footer preview when via Gmail', async () => {
  const s = build();
  const r = await request(s.app).get('/api/send/draft?folder=INBOX&uid=8&mode=all');
  assert.equal(r.status, 200);
  assert.equal(r.headers['cache-control'], 'no-store');
  assert.equal(r.body.identityId, 'clint');
  assert.equal(r.body.viaGmail, true);
  assert.equal(r.body.footer, LINE);
  const addrs = [...r.body.to, ...r.body.cc].map((a) => a.address);
  assert.deepEqual(addrs, ['bob@example.test', 'someone.made.up@gmail.com']);
  assert.ok(!addrs.includes('clint@clintgeek.com'));
  const d = await request(s.app).get('/api/send/draft?folder=INBOX&uid=7');
  assert.equal(d.body.viaGmail, false);
  assert.equal(d.body.footer, null);
  assert.equal((await request(s.app).get('/api/send/draft?folder=INBOX&uid=abc')).status, 400);
  assert.equal(s.smtp.calls.length, 0);
});

// ── logs and files ───────────────────────────────────────────────────────

test('no subject, body, Bcc address or file name in the logs or send.db', async () => {
  const s = build({ imap: fakeImap({ failAppend: 1 }) });
  const SUBJECT = 'Plantedsubjectzq';
  const BODY = 'Plantedbodytextzq';
  const BCC = 'plantedbcczq@hidden.test';
  const FILE = 'plantedfilezq.pdf';
  const TO = 'plantedtozq@example.test';
  const att = [{ filename: FILE, contentType: 'application/pdf', base64: 'JVBERi0xLjQK' }];
  await post(s.app, body({ subject: SUBJECT, text: BODY, to: [TO], bcc: [BCC], attachments: att }));
  const failing = build({ smtp: fakeSmtp(async () => { throw Object.assign(new Error(`550 ${TO} ${SUBJECT}`), { responseCode: 550 }); }) });
  await post(failing.app, body({ subject: SUBJECT, text: BODY, to: [TO], bcc: [BCC], attachments: att }));
  const logs = `${s.logger.text()}\n${failing.logger.text()}`;
  const table = JSON.stringify([...s.store.logRows(), ...failing.store.logRows()]);
  assert.ok(s.store.logRows().length >= 3, 'the send log should have rows');
  assert.match(table, /hidden\.test/); // domains are kept, by design
  const db = fs.readFileSync(s.store.file).toString('latin1') + fs.readFileSync(`${s.store.file}-wal`).toString('latin1');
  for (const planted of [SUBJECT, BODY, BCC, FILE, TO, 'plantedbcczq', 'plantedtozq']) {
    assert.ok(!logs.includes(planted), `${planted} in the log output`);
    assert.ok(!table.includes(planted), `${planted} in the send log table`);
    assert.ok(!db.includes(planted), `${planted} in send.db`);
  }
});

test('send/ is 700, send.db and its -wal/-shm are 600, outbox/ is 700', async () => {
  const s = build();
  await post(s.app, body());
  const sendDir = s.cfg.dir;
  assert.equal(fs.statSync(sendDir).mode & 0o777, 0o700);
  assert.equal(fs.statSync(s.store.outboxDir).mode & 0o777, 0o700);
  for (const f of ['send.db', 'send.db-wal', 'send.db-shm']) {
    const p = path.join(sendDir, f);
    if (fs.existsSync(p)) assert.equal(fs.statSync(p).mode & 0o777, 0o600, f);
  }
  assert.ok(fs.existsSync(path.join(sendDir, 'send.db')));
});

test('retry ticks never overlap: a tick during a slow Sent copy joins it, no second APPEND', { timeout: 3000 }, async () => {
  const waiting = [];
  let slow = false;
  const release = () => { slow = false; waiting.splice(0).forEach((r) => r()); };
  const imap = fakeImap({ failAppend: 1, appendGate: () => (slow ? new Promise((r) => { waiting.push(r); }) : null) });
  const s = build({ smtp: fakeSmtp(), imap });
  const b = body();
  assert.equal((await post(s.app, b)).body.state, 'copy_pending');
  s.clock.t += RETRY.quick[0];
  slow = true;
  const first = s.sender.runDueCopies();
  await new Promise((r) => setImmediate(r));
  while (!waiting.length) await new Promise((r) => setImmediate(r));
  const second = s.sender.runDueCopies(); // the next 10 s tick, while the APPEND hangs
  for (let i = 0; i < 20; i += 1) await new Promise((r) => setImmediate(r)); // let a second pass reach APPEND, if one runs
  release();
  await Promise.all([first, second]);
  assert.equal(s.imap.appends().length, 2, 'one failed inline copy + exactly one retry');
  assert.equal(s.store.get(b.clientId).state, 'done');
  assert.equal(s.smtp.calls.length, 1);
});

test('GET /api/send/draft: folder names get the same checks as POST /api/send (CR/LF/NUL, length)', async () => {
  const s = build();
  for (const folder of ['IN\r\nBOX', 'IN\u0000BOX', 'x'.repeat(1001)]) {
    const r = await request(s.app).get('/api/send/draft').query({ folder, uid: '7' });
    assert.equal(r.status, 400, JSON.stringify(folder).slice(0, 30));
    assert.equal(r.body.error, 'bad_reference');
  }
  assert.ok(!s.mailbox.calls.some((c) => c[0] === 'fetchSource' && c[1] !== 'INBOX'), 'a bad folder never reaches IMAP');
});

// ── signature (DAILY_USE_SPEC D5) ──

const sign = (app, b) => request(app).put('/api/send/signature').send(b);
const signatures = async (app) => Object.fromEntries((await request(app).get('/api/send/identities')).body.identities.map((i) => [i.address, i.signature]));

test('signature: kept per identity, cleaned, replaced, cleared, and there after a restart', async () => {
  const s = build();
  assert.deepEqual([...new Set(Object.values(await signatures(s.app)))], ['']);
  const r = await sign(s.app, { from: 'Clint@ClintGeek.com', text: 'Clint\r\n\tPhone\u0000\u0007 5\u0085  \n\n' });
  assert.deepEqual([r.status, r.body], [200, { ok: true, signature: 'Clint\n\tPhone 5' }]);
  await sign(s.app, { from: 'info@rallycenter.org', text: 'Rally' });
  const want = { 'clint@clintgeek.com': 'Clint\n\tPhone 5', 'clint@fussymonkey.dev': '', 'info@rallycenter.org': 'Rally' };
  assert.deepEqual(await signatures(s.app), want);
  assert.deepEqual(await signatures(build({ dir: s.dataDir }).app), want);
  assert.deepEqual((await sign(s.app, { from: 'info@rallycenter.org', text: '' })).body, { ok: true, signature: '' });
  assert.equal((await signatures(s.app))['info@rallycenter.org'], '');
  assert.ok(!s.logger.text().includes('Phone'));
});

test('signature: only for an identity, only text, at most 2000 characters', async () => {
  const s = build();
  for (const from of [undefined, null, '', 7, 'someone@example.test', 'clint', ['clint@clintgeek.com']]) {
    const r = await sign(s.app, { from, text: 'x' });
    assert.deepEqual([r.status, r.body], [400, { error: 'bad_identity' }], JSON.stringify(from));
  }
  for (const text of [undefined, null, 7, ['x']]) {
    assert.deepEqual((await sign(s.app, { from: 'clint@clintgeek.com', text })).body, { error: 'bad_signature' });
  }
  const long = await sign(s.app, { from: 'clint@clintgeek.com', text: 'x'.repeat(2001) });
  assert.deepEqual([long.status, long.body], [400, { error: 'signature_too_long' }]);
  assert.equal((await sign(s.app, { from: 'clint@clintgeek.com', text: `${'x'.repeat(2000)}   \r\n` })).status, 200);
});

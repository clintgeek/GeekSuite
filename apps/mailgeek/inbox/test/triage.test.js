// Triage routes (PARALLEL_TASKS T3): flag, move, Not junk. Fakes only: no
// real mailbox, no real mail. The fake IMAP client records every method that
// is called on it, so "never deletes" is checked against what really ran.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import express from 'express';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { createTriage, createTriageRouter, parseUid, MOVE_TARGETS } from '../src/triage.js';

const OWNER = 'owner-123';
const config = {
  ownerUserId: OWNER,
  baseGeekUrl: 'http://basegeek.test',
  publicOrigin: 'https://mail.clintgeek.com',
  allowedOrigins: ['https://mail.clintgeek.com'],
  staticDir: '',
};
const quiet = { error() {}, warn() {}, info() {} };
const IMAP = { host: 'imap.test', port: 993, secure: true, user: 'someone@example.test', pass: 'not-a-real-password' };

const FOLDERS = [
  { path: 'INBOX', specialUse: '\\Inbox', flags: new Set() },
  { path: 'Archiv', specialUse: '\\Archive', flags: new Set() },
  { path: 'Spam', specialUse: '\\Junk', flags: new Set() },
  { path: 'Papierkorb', specialUse: '\\Trash', flags: new Set() },
  { path: 'Sent', specialUse: '\\Sent', flags: new Set() },
  { path: 'Projects/2026 old', specialUse: null, flags: new Set() },
  { path: 'Projects', specialUse: null, flags: new Set(['\\Noselect']) },
];
const FORBIDDEN = /delete|expunge/i;

/**
 * ImapFlow stand-in. Every property read that turns out to be a call is logged
 * by name, including methods this fake does not have: calling one of those
 * throws, so an unexpected IMAP command can never pass silently.
 */
function fakeImap({ folders = FOLDERS, uids = [7], capabilities = ['IMAP4rev1', 'MOVE', 'UIDPLUS'], fail = {} } = {}) {
  const log = [];
  const handlers = {};
  const impl = {
    usable: false,
    capabilities: new Map(capabilities.map((c) => [c, true])),
    on(ev, fn) { handlers[ev] = fn; },
    async connect() { impl.usable = true; },
    async logout() { impl.usable = false; handlers.close?.(); },
    async list() { return folders; },
    async getMailboxLock() { return { release() { log.push(['release']); } }; },
    async fetchOne(range) { return uids.includes(Number(range)) ? { uid: Number(range) } : false; },
    async messageFlagsAdd() { return true; },
    async messageFlagsRemove() { return true; },
    async messageMove(range, path) { return { path: 'x', destination: path, uidMap: new Map([[Number(range), 99]]) }; },
  };
  const client = new Proxy(impl, {
    get(target, prop) {
      const value = target[prop];
      if (typeof prop !== 'string' || prop === 'then' || prop === 'usable' || prop === 'capabilities') return value;
      return (...args) => {
        if (prop !== 'on') log.push([prop, ...args]);
        if (fail[prop]) throw fail[prop];
        if (typeof value !== 'function') throw new Error(`fake imap: unexpected call ${prop}`);
        return value.apply(target, args);
      };
    },
  });
  return { client, log, names: () => log.map((l) => l[0]) };
}

const authAs = (who) => (req, res, next) => {
  if (who === 'none') return res.status(401).json({ message: 'Authentication token required' });
  if (who === 'second_factor') return res.status(403).json({ error: 'second_factor_required', code: 'SECOND_FACTOR_REQUIRED' });
  req.user = { id: who, username: 'u', email: 'u@x', family: 'fam-1' };
  return next();
};

/** The real app with a real triage on a fake IMAP client. */
function build({ gated = OWNER, imap = fakeImap(), onTriageWrite } = {}) {
  const made = [];
  const triage = createTriage(IMAP, { logger: quiet, idleCloseMs: 0, createClient: (opts) => { made.push(opts); return imap.client; } });
  const mailboxCalls = [];
  const mailbox = new Proxy({}, { get: (t, prop) => async (...a) => { mailboxCalls.push([prop, ...a]); } });
  const app = createApp({ mailbox, config, logger: quiet, authGated: authAs(gated), authSession: authAs(gated), triage, onTriageWrite });
  return { app, imap, triage, made, mailboxCalls };
}

const url = (folder, uid, action) => `/api/folders/${encodeURIComponent(folder)}/messages/${uid}/${action}`;
const WRITES = [
  ['INBOX', 'flag', { flagged: true }],
  ['INBOX', 'move', { to: 'trash' }],
  ['Spam', 'not-junk', {}],
];

test('no session → 401 on every triage route, IMAP never touched', async () => {
  const { app, imap, made } = build({ gated: 'none' });
  for (const [folder, action, body] of WRITES) {
    const r = await request(app).post(url(folder, 7, action)).send(body);
    assert.equal(r.status, 401, action);
  }
  assert.equal(made.length, 0);
  assert.equal(imap.log.length, 0);
});

test('someone else, or a device without the passkey → 403, IMAP never touched', async () => {
  for (const [who, error] of [['someone-else', 'not_owner'], ['second_factor', 'second_factor_required']]) {
    const { app, imap, made } = build({ gated: who });
    for (const [folder, action, body] of WRITES) {
      const r = await request(app).post(url(folder, 7, action)).send(body);
      assert.equal(r.status, 403, `${who} ${action}`);
      assert.equal(r.body.error, error);
    }
    assert.equal(made.length, 0);
    assert.equal(imap.log.length, 0);
  }
});

test('a write from a foreign origin is refused by the CSRF guard', async () => {
  const { app, imap, made } = build();
  for (const [folder, action, body] of WRITES) {
    const r = await request(app)
      .post(url(folder, 7, action))
      .set('Origin', 'https://evil.example')
      .set('Cookie', 'geek_token=abc')
      .send(body);
    assert.equal(r.status, 403, action);
  }
  assert.equal(made.length, 0);
  assert.equal(imap.log.length, 0);
});

test('bad uid → 400 before any IMAP work', async () => {
  const { app, made } = build();
  for (const bad of ['0', '-1', 'abc', '1.5', '99999999999', '4294967296', '1e3', '0x10', '%207']) {
    for (const [folder, action, body] of WRITES) {
      const r = await request(app).post(url(folder, bad, action)).send(body);
      assert.equal(r.status, 400, `${bad} ${action}`);
      assert.equal(r.body.error, 'bad_uid');
    }
  }
  assert.equal(made.length, 0);
  assert.equal(parseUid('4294967295'), 4294967295);
  assert.equal(parseUid('7'), 7);
  for (const bad of [null, undefined, {}, [7], '', ' 7', '7 ']) assert.equal(parseUid(bad), null);
});

test('flag takes a boolean only', async () => {
  const { app, made } = build();
  for (const body of [{}, { flagged: 'yes' }, { flagged: 1 }, { flagged: null }]) {
    const r = await request(app).post(url('INBOX', 7, 'flag')).send(body);
    assert.equal(r.status, 400);
    assert.equal(r.body.error, 'flagged_must_be_boolean');
  }
  assert.equal(made.length, 0);
});

test('flag and unflag: write lock on the folder, \\Flagged by UID, answer is { ok: true }', async () => {
  const { app, imap } = build();
  const on = await request(app).post(url('INBOX', 7, 'flag')).send({ flagged: true });
  assert.equal(on.status, 200);
  assert.deepEqual(on.body, { ok: true });
  assert.deepEqual(imap.log.find((l) => l[0] === 'getMailboxLock'), ['getMailboxLock', 'INBOX', { readOnly: false }]);
  assert.deepEqual(imap.log.find((l) => l[0] === 'messageFlagsAdd'), ['messageFlagsAdd', '7', ['\\Flagged'], { uid: true }]);
  assert.equal(imap.names().at(-1), 'release');

  const off = await request(app).post(url('Projects/2026 old', 7, 'flag')).send({ flagged: false });
  assert.deepEqual(off.body, { ok: true });
  assert.deepEqual(imap.log.find((l) => l[0] === 'messageFlagsRemove'), ['messageFlagsRemove', '7', ['\\Flagged'], { uid: true }]);
  assert.deepEqual(imap.log.filter((l) => l[0] === 'getMailboxLock').at(-1), ['getMailboxLock', 'Projects/2026 old', { readOnly: false }]);
});

test('move resolves the target by special-use and answers the new folder name only', async () => {
  const cases = [
    ['INBOX', 'archive', 'Archiv'],
    ['INBOX', 'junk', 'Spam'],
    ['INBOX', 'trash', 'Papierkorb'],
    ['Archiv', 'inbox', 'INBOX'],
    ['Projects/2026 old', 'trash', 'Papierkorb'],
  ];
  for (const [from, to, path] of cases) {
    const { app, imap } = build();
    const r = await request(app).post(url(from, 7, 'move')).send({ to });
    assert.equal(r.status, 200, `${from} → ${to}`);
    assert.deepEqual(r.body, { ok: true, folder: path });
    assert.deepEqual(imap.log.find((l) => l[0] === 'getMailboxLock'), ['getMailboxLock', from, { readOnly: false }]);
    assert.deepEqual(imap.log.find((l) => l[0] === 'messageMove'), ['messageMove', '7', path, { uid: true }]);
  }
  assert.deepEqual(Object.keys(MOVE_TARGETS).sort(), ['archive', 'inbox', 'junk', 'trash']);
});

test('the client can never name a folder as the move target', async () => {
  const { app, imap, made } = build();
  for (const to of ['Sent', 'Papierkorb', 'INBOX', 'Trash', '\\Trash', '../x', '', 'constructor', '__proto__', 'toString', 7, null, ['trash'], { a: 1 }]) {
    const r = await request(app).post(url('INBOX', 7, 'move')).send({ to });
    assert.equal(r.status, 400, JSON.stringify(to));
    assert.equal(r.body.error, 'bad_target');
  }
  const none = await request(app).post(url('INBOX', 7, 'move')).send({});
  assert.equal(none.status, 400);
  assert.equal(made.length, 0);
  assert.equal(imap.log.length, 0);
});

test('source == target → 400 same_folder, nothing moved', async () => {
  const { app, imap } = build();
  for (const [from, to] of [['INBOX', 'inbox'], ['Papierkorb', 'trash'], ['Spam', 'junk'], ['Archiv', 'archive']]) {
    const r = await request(app).post(url(from, 7, 'move')).send({ to });
    assert.equal(r.status, 400, from);
    assert.equal(r.body.error, 'same_folder');
  }
  assert.ok(!imap.names().includes('messageMove'));
  assert.ok(!imap.names().includes('getMailboxLock'));
});

test('unknown folder → 404, and a folder that cannot hold mail is unknown', async () => {
  const { app, imap } = build();
  for (const folder of ['Nope', 'inbox ', 'Projects', 'Archiv/..']) {
    for (const [, action, body] of WRITES) {
      const r = await request(app).post(url(folder, 7, action)).send(body);
      assert.equal(r.status, 404, `${folder} ${action}`);
      assert.equal(r.body.error, 'no_such_folder');
    }
  }
  assert.ok(!imap.names().some((n) => /^message|getMailboxLock/.test(n)));
});

test('a UID that is not in the folder → 404, nothing changed', async () => {
  const { app, imap } = build();
  for (const [folder, action, body] of WRITES) {
    const r = await request(app).post(url(folder, 8, action)).send(body);
    assert.equal(r.status, 404, action);
    assert.equal(r.body.error, 'not_found');
  }
  assert.ok(!imap.names().some((n) => /^message/.test(n)));
  assert.equal(imap.names().filter((n) => n === 'getMailboxLock').length, imap.names().filter((n) => n === 'release').length);
});

test('Not junk: only from the Junk folder, only to INBOX', async () => {
  const { app, imap } = build();
  const ok = await request(app).post(url('Spam', 7, 'not-junk')).send({});
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.body, { ok: true, folder: 'INBOX' });
  assert.deepEqual(imap.log.find((l) => l[0] === 'messageMove'), ['messageMove', '7', 'INBOX', { uid: true }]);

  const other = build();
  for (const folder of ['INBOX', 'Papierkorb', 'Archiv', 'Projects/2026 old']) {
    const r = await request(other.app).post(url(folder, 7, 'not-junk')).send({ to: 'trash' });
    assert.equal(r.status, 400, folder);
    assert.equal(r.body.error, 'not_in_junk');
  }
  assert.ok(!other.imap.names().includes('messageMove'));
});

test('a server without a Trash, Archive or Junk folder → 409, nothing moved', async () => {
  const imap = fakeImap({ folders: FOLDERS.filter((f) => f.path === 'INBOX' || f.path === 'Sent') });
  const { app } = build({ imap });
  for (const to of ['trash', 'archive', 'junk']) {
    const r = await request(app).post(url('INBOX', 7, 'move')).send({ to });
    assert.equal(r.status, 409, to);
    assert.equal(r.body.error, 'no_target_folder');
  }
  const nj = await request(app).post(url('INBOX', 7, 'not-junk')).send({});
  assert.equal(nj.status, 400);
  assert.ok(!imap.names().includes('messageMove'));
});

test('no MOVE extension → 501: never the COPY + EXPUNGE stand-in', async () => {
  const imap = fakeImap({ capabilities: ['IMAP4rev1', 'UIDPLUS'] });
  const { app } = build({ imap });
  const r = await request(app).post(url('INBOX', 7, 'move')).send({ to: 'trash' });
  assert.equal(r.status, 501);
  assert.equal(r.body.error, 'move_not_supported');
  const nj = await request(app).post(url('Spam', 7, 'not-junk')).send({});
  assert.equal(nj.status, 501);
  assert.ok(!imap.names().some((n) => /^message/.test(n)), imap.names().join(','));
});

test('no path ever calls messageDelete, expunge or any delete, on the fake or in the source', async () => {
  const imap = fakeImap({ uids: [7, 8] });
  const { app } = build({ imap });
  const every = [
    ['INBOX', 'flag', { flagged: true }], ['INBOX', 'flag', { flagged: false }],
    ['INBOX', 'move', { to: 'archive' }], ['INBOX', 'move', { to: 'junk' }], ['INBOX', 'move', { to: 'trash' }],
    ['Archiv', 'move', { to: 'inbox' }], ['Papierkorb', 'move', { to: 'inbox' }], ['Papierkorb', 'move', { to: 'trash' }],
    ['Spam', 'not-junk', {}], ['INBOX', 'not-junk', {}], ['Nope', 'move', { to: 'trash' }], ['INBOX', 'move', { to: 'nope' }],
  ];
  for (const [folder, action, body] of every) {
    for (const uid of [7, 8, 9]) await request(app).post(url(folder, uid, action)).send(body);
  }
  const bare = express().use(express.json()).use(createTriageRouter(createTriage(IMAP, { logger: quiet, idleCloseMs: 0, createClient: () => imap.client })));
  await request(bare).post('/folders/INBOX/messages/7/seen').send({ seen: true });
  await request(bare).post('/folders/INBOX/messages/7/seen').send({ seen: false });

  const used = [...new Set(imap.names())].sort();
  assert.deepEqual(used.filter((n) => FORBIDDEN.test(n)), []);
  // The whole IMAP surface triage uses. A new command here needs a reviewer's eyes.
  assert.deepEqual(used, ['connect', 'fetchOne', 'getMailboxLock', 'list', 'messageFlagsAdd', 'messageFlagsRemove', 'messageMove', 'release']);

  // And the source itself: outside comments, no delete or expunge at all.
  const src = fs.readFileSync(new URL('../src/triage.js', import.meta.url), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');
  assert.doesNotMatch(src, /delete|expunge|\\\\Deleted/i);
});

test('seen on the triage router: boolean only, \\Seen by UID under a write lock', async () => {
  const imap = fakeImap();
  const bare = express().use(express.json()).use(createTriageRouter(createTriage(IMAP, { logger: quiet, idleCloseMs: 0, createClient: () => imap.client })));
  const bad = await request(bare).post('/folders/INBOX/messages/7/seen').send({ seen: 'yes' });
  assert.equal(bad.status, 400);
  assert.equal(imap.log.length, 0);
  const on = await request(bare).post('/folders/INBOX/messages/7/seen').send({ seen: true });
  assert.deepEqual(on.body, { ok: true });
  assert.deepEqual(imap.log.find((l) => l[0] === 'messageFlagsAdd'), ['messageFlagsAdd', '7', ['\\Seen'], { uid: true }]);
  await request(bare).post('/folders/INBOX/messages/7/seen').send({ seen: false });
  assert.deepEqual(imap.log.find((l) => l[0] === 'messageFlagsRemove'), ['messageFlagsRemove', '7', ['\\Seen'], { uid: true }]);
  assert.equal((await request(bare).post('/folders/Nope/messages/7/seen').send({ seen: true })).status, 404);
});

test('in the app, /seen is answered by triage only (old mailbox route retired)', async () => {
  const { app, imap, mailboxCalls } = build();
  const r = await request(app).post(url('INBOX', 7, 'seen')).send({ seen: true });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { ok: true });
  assert.deepEqual(mailboxCalls, []);
  assert.deepEqual(imap.log.find((l) => l[0] === 'messageFlagsAdd'), ['messageFlagsAdd', '7', ['\\Seen'], { uid: true }]);
});

test('IMAP errors become 502 without leaking the server text; the lock is released', async () => {
  const err = Object.assign(new Error('NO [CANNOT] someone@example.test over quota'), { code: 'NO' });
  const imap = fakeImap({ fail: { messageMove: err, messageFlagsAdd: err } });
  const { app } = build({ imap });
  for (const [action, body] of [['move', { to: 'trash' }], ['flag', { flagged: true }]]) {
    const r = await request(app).post(url('INBOX', 7, action)).send(body);
    assert.equal(r.status, 502, action);
    assert.doesNotMatch(JSON.stringify(r.body), /example\.test|quota|CANNOT/);
  }
  assert.equal(imap.names().filter((n) => n === 'getMailboxLock').length, imap.names().filter((n) => n === 'release').length);
});

test('one connection, opened on the first action with the configured login and reused', async () => {
  const { app, made, triage, imap } = build();
  assert.equal(made.length, 0);
  await Promise.all([
    request(app).post(url('INBOX', 7, 'flag')).send({ flagged: true }),
    request(app).post(url('INBOX', 7, 'flag')).send({ flagged: false }),
  ]);
  await request(app).post(url('INBOX', 7, 'move')).send({ to: 'archive' });
  assert.equal(made.length, 1);
  assert.deepEqual(made[0].auth, { user: IMAP.user, pass: IMAP.pass });
  assert.equal(made[0].logger, false);
  await triage.close();
  assert.equal(imap.names().at(-1), 'logout');
  await request(app).post(url('INBOX', 7, 'flag')).send({ flagged: true });
  assert.equal(made.length, 2);
});

test('the connection is closed after a quiet spell', async () => {
  const imap = fakeImap();
  const triage = createTriage(IMAP, { logger: quiet, idleCloseMs: 20, createClient: () => imap.client });
  await triage.setFlagged('INBOX', 7, true);
  assert.ok(!imap.names().includes('logout'));
  await new Promise((r) => { setTimeout(r, 80); });
  assert.ok(imap.names().includes('logout'));
});

test('without IMAP settings and without an injected triage, the routes are simply absent', async () => {
  const mailbox = new Proxy({}, { get: () => async () => {} });
  const app = createApp({ mailbox, config, logger: quiet, authGated: authAs(OWNER), authSession: authAs(OWNER) });
  const r = await request(app).post(url('INBOX', 7, 'move')).send({ to: 'trash' });
  assert.equal(r.status, 404);
});

test('onWrite fires after a successful move (both folders) and flag (one), once each', async () => {
  const calls = [];
  const { app } = build({ onTriageWrite: (f) => calls.push(f) });
  await request(app).post(url('INBOX', 7, 'move')).send({ to: 'archive' }).expect(200);
  await request(app).post(url('INBOX', 7, 'flag')).send({ flagged: true }).expect(200);
  await request(app).post(url('INBOX', 7, 'seen')).send({ seen: true }).expect(200);
  assert.deepEqual(calls, [['INBOX', 'Archiv'], ['INBOX'], ['INBOX']]);
});

test('onWrite does not fire for a failed write: 404, 501, 400', async () => {
  const calls = [];
  const hook = (f) => calls.push(f);
  const a = build({ onTriageWrite: hook });
  await request(a.app).post(url('INBOX', 8, 'flag')).send({ flagged: true }).expect(404); // uid not there
  await request(a.app).post(url('Nope', 7, 'move')).send({ to: 'trash' }).expect(404);
  await request(a.app).post(url('INBOX', 7, 'move')).send({ to: 'bogus' }).expect(400);
  const b = build({ onTriageWrite: hook, imap: fakeImap({ capabilities: ['IMAP4rev1'] }) });
  await request(b.app).post(url('INBOX', 7, 'move')).send({ to: 'trash' }).expect(501);
  assert.deepEqual(calls, []);
});

test('a throwing or rejecting onWrite never breaks the response', async () => {
  for (const hook of [() => { throw new Error('boom'); }, () => Promise.reject(new Error('boom'))]) {
    const { app } = build({ onTriageWrite: hook });
    const r = await request(app).post(url('INBOX', 7, 'move')).send({ to: 'trash' });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { ok: true, folder: 'Papierkorb' });
  }
});

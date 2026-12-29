// Triage routes (PARALLEL_TASKS T3): flag, move, Not junk. Fakes only: no
// real mailbox, no real mail. The fake IMAP client records every method that
// is called on it, so "never deletes" is checked against what really ran.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { createTriage, createTriageRouter, parseUid, parseUids, BULK_MAX, EMPTY_RUN, MOVE_TARGETS } from '../src/triage.js';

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
 *
 * `live`: a move really takes the message out of the folder (bulk moves look
 * again after moving). `stuck`: UIDs a live move leaves behind. `searchAnswer`:
 * what search resolves, in place of the UIDs that are there. `copyUid`: the
 * new UID a move reports for each message; without it a move reports none.
 * `deleteStuck`: UIDs a delete leaves behind; `onDelete` runs before each one.
 */
function fakeImap({ folders = FOLDERS, uids = [7], capabilities = ['IMAP4rev1', 'MOVE', 'UIDPLUS'], fail = {}, live = false, stuck = [], searchAnswer, copyUid = null, uidValidity = 777n, targetValidity = 4242n, namespace, created = true, deleteStuck = [], onDelete } = {}) {
  const setOf = (range) => String(range).split(',').map(Number);
  const log = [];
  const handlers = {};
  const impl = {
    usable: false,
    mailbox: { uidValidity },
    namespace,
    capabilities: new Map(capabilities.map((c) => [c, true])),
    on(ev, fn) { handlers[ev] = fn; },
    async connect() { impl.usable = true; },
    async logout() { impl.usable = false; handlers.close?.(); },
    async list() { return folders; },
    async getMailboxLock() { return { release() { log.push(['release']); } }; },
    async fetchOne(range) { return uids.includes(Number(range)) ? { uid: Number(range) } : false; },
    async search(query) { return searchAnswer !== undefined ? searchAnswer : query.all ? [...uids] : setOf(query.uid).filter((u) => uids.includes(u)); },
    async mailboxCreate(path) { return { path: `${namespace?.prefix || ''}${path}`, created }; },
    async messageDelete(range) {
      onDelete?.(uids);
      for (const u of setOf(range)) if (!deleteStuck.includes(u) && uids.includes(u)) uids.splice(uids.indexOf(u), 1);
      return true;
    },
    async messageFlagsAdd() { return true; },
    async messageFlagsRemove() { return true; },
    async messageMove(range, path) {
      if (live) {
        for (const u of setOf(range)) if (!stuck.includes(u) && uids.includes(u)) uids.splice(uids.indexOf(u), 1);
      }
      // `copyUid`: what the server's COPYUID answer maps each UID to (UIDPLUS); null = it gave none.
      return { path: 'x', destination: path, ...(copyUid && targetValidity ? { uidValidity: targetValidity } : null), ...(copyUid ? { uidMap: new Map(setOf(range).map((u) => [u, copyUid(u)]).filter(([, to]) => to !== undefined)) } : null) };
    },
  };
  const client = new Proxy(impl, {
    get(target, prop) {
      const value = target[prop];
      if (typeof prop !== 'string' || prop === 'then' || prop === 'usable' || prop === 'capabilities' || prop === 'mailbox' || prop === 'namespace') return value;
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
const bulkUrl = (folder) => `/api/folders/${encodeURIComponent(folder)}/bulk`;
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

test('no route but Empty Trash ever calls messageDelete, expunge or any delete', async () => {
  const imap = fakeImap({ uids: [7, 8] });
  const { app } = build({ imap });
  const every = [
    ['INBOX', 'flag', { flagged: true }], ['INBOX', 'flag', { flagged: false }],
    ['INBOX', 'move', { to: 'archive' }], ['INBOX', 'move', { to: 'junk' }], ['INBOX', 'move', { to: 'trash' }],
    ['INBOX', 'move', { toFolder: 'Projects/2026 old' }], ['INBOX', 'move', { toFolder: 'Papierkorb' }],
    ['Archiv', 'move', { to: 'inbox' }], ['Papierkorb', 'move', { to: 'inbox' }], ['Papierkorb', 'move', { to: 'trash' }],
    ['Spam', 'not-junk', {}], ['INBOX', 'not-junk', {}], ['Nope', 'move', { to: 'trash' }], ['INBOX', 'move', { to: 'nope' }],
  ];
  for (const [folder, action, body] of every) {
    for (const uid of [7, 8, 9]) await request(app).post(url(folder, uid, action)).send(body);
  }
  const bare = express().use(express.json()).use(createTriageRouter(createTriage(IMAP, { logger: quiet, idleCloseMs: 0, createClient: () => imap.client })));
  await request(bare).post('/folders/INBOX/messages/7/seen').send({ seen: true });
  await request(bare).post('/folders/INBOX/messages/7/seen').send({ seen: false });
  for (const [folder, body] of [
    ['INBOX', { action: 'seen', seen: true }], ['INBOX', { action: 'seen', seen: false }],
    ['INBOX', { action: 'flag', flagged: true }], ['INBOX', { action: 'flag', flagged: false }],
    ['INBOX', { action: 'move', to: 'archive' }], ['INBOX', { action: 'move', to: 'junk' }], ['INBOX', { action: 'move', to: 'trash' }],
    ['Papierkorb', { action: 'move', to: 'trash' }], ['Papierkorb', { action: 'move', to: 'inbox' }],
    ['Spam', { action: 'not-junk' }], ['INBOX', { action: 'not-junk' }], ['Nope', { action: 'move', to: 'trash' }],
    ['INBOX', { action: 'trash' }], ['INBOX', { action: 'remove' }],
  ]) {
    await request(app).post(bulkUrl(folder)).send({ ...body, uids: [7, 8, 9] });
  }

  const used = [...new Set(imap.names())].sort();
  assert.deepEqual(used.filter((n) => FORBIDDEN.test(n)), []);
  // The whole IMAP surface triage uses. A new command here needs a reviewer's eyes.
  assert.deepEqual(used, ['connect', 'fetchOne', 'getMailboxLock', 'list', 'messageFlagsAdd', 'messageFlagsRemove', 'messageMove', 'release', 'search']);
  // What the source may say is checked in noDelete.test.js.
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

// ── many messages in one call ──

const BULK_WRITES = [
  ['INBOX', { action: 'seen', seen: true, uids: [7] }],
  ['INBOX', { action: 'flag', flagged: true, uids: [7] }],
  ['INBOX', { action: 'move', to: 'trash', uids: [7] }],
  ['Spam', { action: 'not-junk', uids: [7] }],
];

test('bulk: no session → 401, not the owner or no passkey → 403, foreign origin → 403; IMAP never touched', async () => {
  for (const [who, status] of [['none', 401], ['someone-else', 403], ['second_factor', 403]]) {
    const { app, imap, made } = build({ gated: who });
    for (const [folder, body] of BULK_WRITES) {
      const r = await request(app).post(bulkUrl(folder)).send(body);
      assert.equal(r.status, status, `${who} ${body.action}`);
    }
    assert.equal(made.length, 0);
    assert.equal(imap.log.length, 0);
  }
  const { app, made } = build();
  for (const [folder, body] of BULK_WRITES) {
    const r = await request(app).post(bulkUrl(folder)).set('Origin', 'https://evil.example').set('Cookie', 'geek_token=abc').send(body);
    assert.equal(r.status, 403, body.action);
  }
  assert.equal(made.length, 0);
});

test('parseUids: an array of 1 to BULK_MAX valid UIDs, repeats dropped, ascending', () => {
  assert.deepEqual(parseUids([9, '7', 7, 8]), { uids: [7, 8, 9] });
  assert.deepEqual(parseUids([]), { error: 'no_uids' });
  for (const bad of [undefined, null, '7', 7, { 0: 7, length: 1 }]) assert.deepEqual(parseUids(bad), { error: 'no_uids' });
  for (const bad of [0, -1, 'abc', 1.5, '1e3', 4294967296, null, [7], {}]) assert.deepEqual(parseUids([7, bad]), { error: 'bad_uid' }, String(bad));
  const many = Array.from({ length: BULK_MAX + 1 }, (_, i) => i + 1);
  assert.deepEqual(parseUids(many), { error: 'too_many_uids' });
  assert.equal(parseUids(many.slice(1)).uids.length, BULK_MAX);
});

test('bulk: a bad action, bad UIDs or a bad value → 400 before any IMAP work', async () => {
  const { app, made } = build();
  const cases = [
    [{ uids: [7] }, 'bad_action'],
    [{ action: 'trash', uids: [7] }, 'bad_action'],
    [{ action: 'constructor', uids: [7] }, 'bad_action'],
    [{ action: 'move', to: 'trash' }, 'no_uids'],
    [{ action: 'move', to: 'trash', uids: [] }, 'no_uids'],
    [{ action: 'move', to: 'trash', uids: [7, 'x'] }, 'bad_uid'],
    [{ action: 'move', to: 'trash', uids: Array.from({ length: BULK_MAX + 1 }, (_, i) => i + 1) }, 'too_many_uids'],
    [{ action: 'move', to: 'Papierkorb', uids: [7] }, 'bad_target'],
    [{ action: 'move', uids: [7] }, 'bad_target'],
    [{ action: 'seen', seen: 'yes', uids: [7] }, 'seen_must_be_boolean'],
    [{ action: 'flag', flagged: 1, uids: [7] }, 'flagged_must_be_boolean'],
  ];
  for (const [body, error] of cases) {
    const r = await request(app).post(bulkUrl('INBOX')).send(body);
    assert.equal(r.status, 400, JSON.stringify(body).slice(0, 80));
    assert.equal(r.body.error, error);
  }
  assert.equal(made.length, 0);
});

test('bulk seen and flag: one lock, one command for the whole set, by UID', async () => {
  const imap = fakeImap({ uids: [7, 8, 9] });
  const { app } = build({ imap });
  const r = await request(app).post(bulkUrl('INBOX')).send({ action: 'seen', seen: true, uids: [9, 7, 8, 7] });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { ok: true, done: [7, 8, 9], failed: [] });
  assert.deepEqual(imap.log.find((l) => l[0] === 'getMailboxLock'), ['getMailboxLock', 'INBOX', { readOnly: false }]);
  assert.deepEqual(imap.log.filter((l) => /^messageFlags/.test(l[0])), [['messageFlagsAdd', '7,8,9', ['\\Seen'], { uid: true }]]);
  await request(app).post(bulkUrl('INBOX')).send({ action: 'seen', seen: false, uids: [7] }).expect(200);
  await request(app).post(bulkUrl('INBOX')).send({ action: 'flag', flagged: true, uids: [7, 8] }).expect(200);
  await request(app).post(bulkUrl('INBOX')).send({ action: 'flag', flagged: false, uids: [8] }).expect(200);
  assert.deepEqual(imap.log.filter((l) => /^messageFlags/.test(l[0])).slice(1), [
    ['messageFlagsRemove', '7', ['\\Seen'], { uid: true }],
    ['messageFlagsAdd', '7,8', ['\\Flagged'], { uid: true }],
    ['messageFlagsRemove', '8', ['\\Flagged'], { uid: true }],
  ]);
  assert.equal(imap.names().filter((n) => n === 'getMailboxLock').length, imap.names().filter((n) => n === 'release').length);
});

test('bulk: a UID that is not in the folder fails by name and does not stop the others', async () => {
  const imap = fakeImap({ uids: [7, 9] });
  const { app } = build({ imap });
  const r = await request(app).post(bulkUrl('INBOX')).send({ action: 'flag', flagged: true, uids: [7, 8, 9, 10] });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { ok: false, done: [7, 9], failed: [{ uid: 8, error: 'not_found' }, { uid: 10, error: 'not_found' }] });
  assert.deepEqual(imap.log.find((l) => l[0] === 'messageFlagsAdd'), ['messageFlagsAdd', '7,9', ['\\Flagged'], { uid: true }]);
});

test('bulk: when none of the UIDs is there, nothing is written and nothing is nudged', async () => {
  const calls = [];
  const imap = fakeImap({ uids: [7] });
  const { app } = build({ imap, onTriageWrite: (f) => calls.push(f) });
  const r = await request(app).post(bulkUrl('INBOX')).send({ action: 'move', to: 'trash', uids: [1, 2] });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { ok: false, done: [], failed: [{ uid: 1, error: 'not_found' }, { uid: 2, error: 'not_found' }] });
  assert.ok(!imap.names().some((n) => /^message/.test(n)));
  assert.deepEqual(calls, []);
});

test('bulk: the server answering only some of what was asked never widens the set', async () => {
  // A search that answers with UIDs nobody asked about must not put them in play.
  const imap = fakeImap({ uids: [7, 8], searchAnswer: [7, 4000, 4001] });
  const { app } = build({ imap });
  const r = await request(app).post(bulkUrl('INBOX')).send({ action: 'flag', flagged: true, uids: [7, 8] });
  assert.deepEqual(r.body, { ok: false, done: [7], failed: [{ uid: 8, error: 'not_found' }] });
  assert.deepEqual(imap.log.find((l) => l[0] === 'messageFlagsAdd')[1], '7');
});

test('bulk move: one MOVE by special-use target, then a second look; the answer names the folder', async () => {
  const imap = fakeImap({ uids: [7, 8, 9], live: true });
  const { app } = build({ imap });
  const r = await request(app).post(bulkUrl('INBOX')).send({ action: 'move', to: 'trash', uids: [7, 8] });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { ok: true, done: [7, 8], failed: [], folder: 'Papierkorb' });
  assert.deepEqual(imap.log.filter((l) => l[0] === 'messageMove'), [['messageMove', '7,8', 'Papierkorb', { uid: true }]]);
  assert.equal(imap.names().filter((n) => n === 'search').length, 2);
  // 9 was not asked for and is still there.
  const again = await request(app).post(bulkUrl('INBOX')).send({ action: 'move', to: 'archive', uids: [7, 9] });
  assert.deepEqual(again.body, { ok: false, done: [9], failed: [{ uid: 7, error: 'not_found' }], folder: 'Archiv' });
});

test('bulk move: a message still in the folder afterwards is reported as not moved', async () => {
  const calls = [];
  const imap = fakeImap({ uids: [7, 8, 9], live: true, stuck: [8] });
  const { app } = build({ imap, onTriageWrite: (f) => calls.push(f) });
  const r = await request(app).post(bulkUrl('INBOX')).send({ action: 'move', to: 'archive', uids: [7, 8, 9] });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { ok: false, done: [7, 9], failed: [{ uid: 8, error: 'move_failed' }], folder: 'Archiv' });
  assert.deepEqual(calls, [['INBOX', 'Archiv']]);
});

test('bulk move: nothing moved → every one failed, no folder in the answer, no nudge', async () => {
  const calls = [];
  const imap = fakeImap({ uids: [7, 8], live: true, stuck: [7, 8] });
  const { app } = build({ imap, onTriageWrite: (f) => calls.push(f) });
  const r = await request(app).post(bulkUrl('INBOX')).send({ action: 'move', to: 'junk', uids: [7, 8] });
  assert.deepEqual(r.body, { ok: false, done: [], failed: [{ uid: 7, error: 'move_failed' }, { uid: 8, error: 'move_failed' }] });
  assert.deepEqual(calls, []);
});

test('bulk move: an IMAP error after part of the set moved still reports what moved', async () => {
  const err = Object.assign(new Error('NO [CANNOT] someone@example.test over quota'), { code: 'NO' });
  const imap = fakeImap({ uids: [7, 8], live: true });
  // The move goes through for 7, then the command fails.
  const real = imap.client.messageMove;
  let first = true;
  const client = new Proxy(imap.client, {
    get(target, prop) {
      if (prop !== 'messageMove') return target[prop];
      return async (range, path, opts) => {
        if (!first) return real(range, path, opts);
        first = false;
        await real('7', path, opts);
        throw err;
      };
    },
  });
  const triage = createTriage(IMAP, { logger: quiet, idleCloseMs: 0, createClient: () => client });
  const bare = express().use(express.json()).use(createTriageRouter(triage));
  const r = await request(bare).post('/folders/INBOX/bulk').send({ action: 'move', to: 'trash', uids: [7, 8] });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { ok: false, done: [7], failed: [{ uid: 8, error: 'move_failed' }], folder: 'Papierkorb' });
  assert.doesNotMatch(JSON.stringify(r.body), /example\.test|quota|CANNOT/);
});

test('bulk: IMAP errors with nothing done become 502 without the server text; the lock is released', async () => {
  const err = Object.assign(new Error('NO [CANNOT] someone@example.test over quota'), { code: 'NO' });
  const imap = fakeImap({ uids: [7, 8], live: true, fail: { messageMove: err, messageFlagsAdd: err } });
  const { app } = build({ imap });
  for (const body of [{ action: 'move', to: 'trash' }, { action: 'flag', flagged: true }]) {
    const r = await request(app).post(bulkUrl('INBOX')).send({ ...body, uids: [7, 8] });
    assert.equal(r.status, 502, body.action);
    assert.doesNotMatch(JSON.stringify(r.body), /example\.test|quota|CANNOT/);
  }
  const refused = build({ imap: fakeImap({ searchAnswer: false }) });
  const r = await request(refused.app).post(bulkUrl('INBOX')).send({ action: 'flag', flagged: true, uids: [7] });
  assert.equal(r.status, 502);
  assert.equal(r.body.error, 'lookup_failed');
  assert.ok(!refused.imap.names().some((n) => /^message/.test(n)));
  for (const i of [imap, refused.imap]) {
    assert.equal(i.names().filter((n) => n === 'getMailboxLock').length, i.names().filter((n) => n === 'release').length);
  }
});

test('bulk: a flag write the server turns down fails every message, by name', async () => {
  const { client } = fakeImap({ uids: [7, 8] });
  const triage = createTriage(IMAP, { logger: quiet, idleCloseMs: 0, createClient: () => new Proxy(client, { get: (t, p) => (p === 'messageFlagsAdd' ? async () => false : t[p]) }) });
  const bare = express().use(express.json()).use(createTriageRouter(triage));
  const r = await request(bare).post('/folders/INBOX/bulk').send({ action: 'flag', flagged: true, uids: [7, 8] });
  assert.deepEqual(r.body, { ok: false, done: [], failed: [{ uid: 7, error: 'write_failed' }, { uid: 8, error: 'write_failed' }] });
});

test('bulk keeps the per-folder rules: same folder 400, Not junk only from Junk, no target 409, no MOVE 501, unknown folder 404', async () => {
  const imap = fakeImap({ uids: [7, 8], live: true });
  const { app } = build({ imap });
  const post = (folder, body) => request(app).post(bulkUrl(folder)).send({ ...body, uids: [7, 8] });
  for (const [folder, body, status, error] of [
    ['Papierkorb', { action: 'move', to: 'trash' }, 400, 'same_folder'],
    ['Archiv', { action: 'move', to: 'archive' }, 400, 'same_folder'],
    ['INBOX', { action: 'not-junk' }, 400, 'not_in_junk'],
    ['Nope', { action: 'move', to: 'trash' }, 404, 'no_such_folder'],
    ['Projects', { action: 'flag', flagged: true }, 404, 'no_such_folder'],
  ]) {
    const r = await post(folder, body);
    assert.equal(r.status, status, `${folder} ${body.action}`);
    assert.equal(r.body.error, error);
  }
  assert.ok(!imap.names().some((n) => /^message|^search|^getMailboxLock/.test(n)), imap.names().join(','));

  const nj = await post('Spam', { action: 'not-junk' });
  assert.deepEqual(nj.body, { ok: true, done: [7, 8], failed: [], folder: 'INBOX' });

  const bare = build({ imap: fakeImap({ folders: FOLDERS.filter((f) => f.specialUse !== '\\Trash') }) });
  const r409 = await request(bare.app).post(bulkUrl('INBOX')).send({ action: 'move', to: 'trash', uids: [7] });
  assert.equal(r409.status, 409);
  const old = build({ imap: fakeImap({ capabilities: ['IMAP4rev1'] }) });
  for (const body of [{ action: 'move', to: 'trash' }, { action: 'not-junk' }]) {
    const r = await request(old.app).post(bulkUrl(body.action === 'not-junk' ? 'Spam' : 'INBOX')).send({ ...body, uids: [7] });
    assert.equal(r.status, 501);
    assert.equal(r.body.error, 'move_not_supported');
  }
  assert.ok(!old.imap.names().some((n) => /^message|^search/.test(n)));
});

test('bulk: onWrite fires once for the whole call', async () => {
  const calls = [];
  const { app } = build({ imap: fakeImap({ uids: [7, 8, 9], live: true }), onTriageWrite: (f) => calls.push(f) });
  await request(app).post(bulkUrl('INBOX')).send({ action: 'seen', seen: true, uids: [7, 8, 9] }).expect(200);
  await request(app).post(bulkUrl('INBOX')).send({ action: 'move', to: 'archive', uids: [7, 8, 9] }).expect(200);
  assert.deepEqual(calls, [['INBOX'], ['INBOX', 'Archiv']]);
});

// ── Where a moved message went (Undo, M5): the server's COPYUID answer or nothing ──
test('a move says where the message is now, from the server\'s own answer', async () => {
  const { app } = build({ imap: fakeImap({ copyUid: (u) => u + 1000 }) });
  const r = await request(app).post(url('INBOX', 7, 'move')).send({ to: 'trash' });
  assert.deepEqual(r.body, { ok: true, folder: 'Papierkorb', uidMap: { 7: 1007 }, uidValidity: '4242' });
  const nj = await request(build({ imap: fakeImap({ copyUid: (u) => u + 1000 }) }).app).post(url('Spam', 7, 'not-junk')).send({});
  assert.deepEqual(nj.body, { ok: true, folder: 'INBOX', uidMap: { 7: 1007 }, uidValidity: '4242' });
});

test('a server that gives no new UID: the move is done and no uidMap is made up', async () => {
  for (const copyUid of [null, () => undefined, () => 0, () => -4, () => 1.5, () => '12', () => 2 ** 32, () => NaN]) {
    const { app } = build({ imap: fakeImap({ copyUid }) });
    const r = await request(app).post(url('INBOX', 7, 'move')).send({ to: 'archive' });
    assert.deepEqual(r.body, { ok: true, folder: 'Archiv' }, String(copyUid));
  }
});

test('a bulk move maps only what really moved, and only what the server named', async () => {
  const imap = fakeImap({ uids: [7, 8, 9], live: true, stuck: [8], copyUid: (u) => (u === 9 ? undefined : u + 1000) });
  const { app } = build({ imap });
  const r = await request(app).post('/api/folders/INBOX/bulk').send({ action: 'move', to: 'trash', uids: [7, 8, 9, 10] });
  assert.equal(r.status, 200);
  // 8 stayed (no entry, though the server "mapped" it); 9 moved but was not named; 10 was never there.
  assert.deepEqual(r.body, { ok: false, done: [7, 9], failed: [{ uid: 8, error: 'move_failed' }, { uid: 10, error: 'not_found' }], folder: 'Papierkorb', uidMap: { 7: 1007 }, uidValidity: '4242' });
  const none = await request(build({ imap: fakeImap({ uids: [7, 8], live: true }) }).app).post('/api/folders/INBOX/bulk').send({ action: 'move', to: 'trash', uids: [7, 8] });
  assert.deepEqual(none.body, { ok: true, done: [7, 8], failed: [], folder: 'Papierkorb' });
});

test('the way back is a move like any other: out of Trash, Archive or Spam to the Inbox, by the new UIDs, and nothing is deleted', async () => {
  const imap = fakeImap({ uids: [1007, 1008], live: true, copyUid: (u) => u - 1000 });
  const { app } = build({ imap });
  const r = await request(app).post('/api/folders/Papierkorb/bulk').send({ action: 'move', to: 'inbox', uids: [1007, 1008] });
  assert.deepEqual(r.body, { ok: true, done: [1007, 1008], failed: [], folder: 'INBOX', uidMap: { 1007: 7, 1008: 8 }, uidValidity: '4242' });
  assert.deepEqual(imap.log.find((l) => l[0] === 'messageMove'), ['messageMove', '1007,1008', 'INBOX', { uid: true }]);
  assert.ok(!imap.names().some((n) => FORBIDDEN.test(n)));
});

// ── Undo proves its UIDs: the folder's UIDVALIDITY must be the one the move reported ──
test('a move with the folder\'s current UIDVALIDITY goes through; with another it is refused whole, nothing moved', async () => {
  const good = fakeImap({ uids: [1007], live: true, uidValidity: 4242n });
  const ok = await request(build({ imap: good }).app).post('/api/folders/Papierkorb/bulk').send({ action: 'move', to: 'inbox', uids: [1007], uidValidity: '4242' });
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.body.done, [1007]);

  for (const now of [4243n, 1n, undefined, null, 0n]) {
    const imap = fakeImap({ uids: [1007], live: true, uidValidity: now });
    const r = await request(build({ imap }).app).post('/api/folders/Papierkorb/bulk').send({ action: 'move', to: 'inbox', uids: [1007], uidValidity: '4242' });
    assert.equal(r.status, 409, String(now));
    assert.equal(r.body.error, 'uid_validity_changed');
    assert.ok(!imap.names().includes('messageMove'), String(now));
    assert.ok(!imap.names().includes('search'), String(now));
    assert.equal(imap.names().at(-1), 'release'); // the lock is given back
  }
});

test('uidValidity must be plain digits; a move without one is not checked, as before', async () => {
  for (const bad of ['', 'abc', '-1', '1.5', '0', '12345678901', 4242, null, ['4242'], { a: 1 }]) {
    const imap = fakeImap({ uids: [7], live: true });
    const r = await request(build({ imap }).app).post('/api/folders/INBOX/bulk').send({ action: 'move', to: 'trash', uids: [7], uidValidity: bad });
    assert.equal(r.status, 400, JSON.stringify(bad));
    assert.equal(r.body.error, 'bad_uid_validity');
    assert.ok(!imap.names().includes('getMailboxLock'), JSON.stringify(bad));
  }
  const imap = fakeImap({ uids: [7], live: true, uidValidity: undefined });
  const r = await request(build({ imap }).app).post('/api/folders/INBOX/bulk').send({ action: 'move', to: 'trash', uids: [7] });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.done, [7]);
});

test('a move reports the target\'s UIDVALIDITY only together with new UIDs, and only as digits', async () => {
  const none = await request(build({ imap: fakeImap({ copyUid: (u) => u + 1, targetValidity: null }) }).app).post(url('INBOX', 7, 'move')).send({ to: 'trash' });
  assert.deepEqual(none.body, { ok: true, folder: 'Papierkorb', uidMap: { 7: 8 } });
  const odd = await request(build({ imap: fakeImap({ copyUid: (u) => u + 1, targetValidity: 'abc' }) }).app).post(url('INBOX', 7, 'move')).send({ to: 'trash' });
  assert.deepEqual(odd.body, { ok: true, folder: 'Papierkorb', uidMap: { 7: 8 } });
  const noMap = await request(build({ imap: fakeImap({ targetValidity: 4242n }) }).app).post(url('INBOX', 7, 'move')).send({ to: 'trash' });
  assert.deepEqual(noMap.body, { ok: true, folder: 'Papierkorb' });
});

// ── READING_SPEC R1: every write proves its UIDs, and says what it did ──
const WRITE_FORBIDDEN = ['messageFlagsAdd', 'messageFlagsRemove', 'messageMove'];
const SINGLE = [
  ['INBOX', 'seen', { seen: true }],
  ['INBOX', 'flag', { flagged: true }],
  ['INBOX', 'move', { to: 'trash' }],
  ['Spam', 'not-junk', {}],
];
const MANY = [
  ['INBOX', { action: 'seen', seen: true }],
  ['INBOX', { action: 'flag', flagged: false }],
  ['INBOX', { action: 'move', to: 'archive' }],
  ['Spam', { action: 'not-junk' }],
];

test('every single write with the folder\'s UIDVALIDITY goes through; with another it is refused and nothing is written', async () => {
  for (const [folder, action, body] of SINGLE) {
    const good = fakeImap({ uidValidity: 777n });
    const ok = await request(build({ imap: good }).app).post(url(folder, 7, action)).send({ ...body, uidValidity: '777' });
    assert.equal(ok.status, 200, action);

    const imap = fakeImap({ uidValidity: 778n });
    const told = [];
    const r = await request(build({ imap, onTriageWrite: (...a) => told.push(a) }).app).post(url(folder, 7, action)).send({ ...body, uidValidity: '777' });
    assert.equal(r.status, 409, action);
    assert.equal(r.body.error, 'uid_validity_changed');
    assert.ok(!imap.names().some((n) => WRITE_FORBIDDEN.includes(n)), action);
    assert.equal(imap.names().at(-1), 'release');
    assert.deepEqual(told, []);
  }
});

test('every bulk write checks the UIDVALIDITY too', async () => {
  for (const [folder, body] of MANY) {
    const good = fakeImap({ uids: [7, 8], live: true, uidValidity: 777n });
    const ok = await request(build({ imap: good }).app).post(bulkUrl(folder)).send({ ...body, uids: [7, 8], uidValidity: '777' });
    assert.equal(ok.status, 200, body.action);
    assert.deepEqual(ok.body.done, [7, 8]);

    const imap = fakeImap({ uids: [7, 8], live: true, uidValidity: 778n });
    const r = await request(build({ imap }).app).post(bulkUrl(folder)).send({ ...body, uids: [7, 8], uidValidity: '777' });
    assert.equal(r.status, 409, body.action);
    assert.equal(r.body.error, 'uid_validity_changed');
    assert.ok(!imap.names().some((n) => WRITE_FORBIDDEN.includes(n)), body.action);
  }
});

test('a uidValidity that is not plain digits is refused before any IMAP work, on every write', async () => {
  for (const [folder, action, body] of SINGLE) {
    const imap = fakeImap();
    const r = await request(build({ imap }).app).post(url(folder, 7, action)).send({ ...body, uidValidity: 'abc' });
    assert.equal(r.status, 400, action);
    assert.equal(r.body.error, 'bad_uid_validity');
    assert.deepEqual(imap.names(), []);
  }
  for (const [folder, body] of MANY) {
    const imap = fakeImap();
    const r = await request(build({ imap }).app).post(bulkUrl(folder)).send({ ...body, uids: [7], uidValidity: 777 });
    assert.equal(r.status, 400, body.action);
    assert.equal(r.body.error, 'bad_uid_validity');
    assert.deepEqual(imap.names(), []);
  }
});

test('onWrite is told what was done, and only for the messages it was done for', async () => {
  const told = [];
  const onTriageWrite = (folders, change) => told.push(change);
  await request(build({ onTriageWrite }).app).post(url('INBOX', 7, 'seen')).send({ seen: false });
  await request(build({ onTriageWrite }).app).post(url('INBOX', 7, 'flag')).send({ flagged: true });
  await request(build({ imap: fakeImap({ copyUid: (u) => u + 100 }), onTriageWrite }).app).post(url('INBOX', 7, 'move')).send({ to: 'trash' });
  await request(build({ imap: fakeImap({ uids: [7] }), onTriageWrite }).app).post(url('Spam', 7, 'not-junk')).send({});
  await request(build({ imap: fakeImap({ uids: [7, 8, 9], live: true, stuck: [8], copyUid: (u) => u + 100 }), onTriageWrite }).app)
    .post(bulkUrl('INBOX')).send({ action: 'move', to: 'archive', uids: [7, 8, 9] });
  await request(build({ imap: fakeImap({ uids: [7] }), onTriageWrite }).app).post(bulkUrl('INBOX')).send({ action: 'seen', seen: true, uids: [7, 99] });
  assert.deepEqual(told, [
    { kind: 'seen', folder: 'INBOX', uids: [7], value: false },
    { kind: 'flag', folder: 'INBOX', uids: [7], value: true },
    { kind: 'move', folder: 'INBOX', uids: [7], to: 'Papierkorb', uidMap: { 7: 107 } },
    { kind: 'move', folder: 'Spam', uids: [7], to: 'INBOX', uidMap: null },
    { kind: 'move', folder: 'INBOX', uids: [7, 9], to: 'Archiv', uidMap: { 7: 107, 9: 109 } },
    { kind: 'seen', folder: 'INBOX', uids: [7], value: true },
  ]);
});

// ── move to any folder, and a new folder (DAILY_USE_SPEC D1) ──

const DRAFTS = { path: 'Entw\u00fcrfe', specialUse: '\\Drafts', flags: new Set() };

test('toFolder: moves to the folder named, single and bulk, and onWrite is told as for any move', async () => {
  const told = [];
  const onTriageWrite = (folders, change) => told.push([folders, change]);
  const one = fakeImap({ copyUid: (u) => u + 100 });
  const r = await request(build({ imap: one, onTriageWrite }).app).post(url('INBOX', 7, 'move')).send({ toFolder: 'Projects/2026 old', uidValidity: '777' });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { ok: true, folder: 'Projects/2026 old', uidMap: { 7: 107 }, uidValidity: '4242' });
  assert.deepEqual(one.log.find((l) => l[0] === 'messageMove'), ['messageMove', '7', 'Projects/2026 old', { uid: true }]);

  const many = fakeImap({ uids: [7, 8], live: true, copyUid: (u) => u + 100 });
  const b = await request(build({ imap: many, onTriageWrite }).app).post(bulkUrl('INBOX')).send({ action: 'move', toFolder: 'Sent', uids: [7, 8] });
  assert.deepEqual(b.body, { ok: true, done: [7, 8], failed: [], folder: 'Sent', uidMap: { 7: 107, 8: 108 }, uidValidity: '4242' });
  assert.deepEqual(told, [
    [['INBOX', 'Projects/2026 old'], { kind: 'move', folder: 'INBOX', uids: [7], to: 'Projects/2026 old', uidMap: { 7: 107 } }],
    [['INBOX', 'Sent'], { kind: 'move', folder: 'INBOX', uids: [7, 8], to: 'Sent', uidMap: { 7: 107, 8: 108 } }],
  ]);
});

test('toFolder: both targets, neither, or not a path of 1 to 255 characters → 400 before any IMAP work', async () => {
  const { app, made } = build();
  for (const body of [{}, { to: 'trash', toFolder: 'Sent' }, { to: 'trash', toFolder: null }, { toFolder: '' }, { toFolder: null }, { toFolder: 7 }, { toFolder: ['Sent'] }, { toFolder: 'x'.repeat(256) }]) {
    const one = await request(app).post(url('INBOX', 7, 'move')).send(body);
    assert.deepEqual([one.status, one.body], [400, { error: 'bad_target' }], JSON.stringify(body));
    const many = await request(app).post(bulkUrl('INBOX')).send({ ...body, action: 'move', uids: [7] });
    assert.deepEqual([many.status, many.body], [400, { error: 'bad_target' }], JSON.stringify(body));
  }
  assert.equal(made.length, 0);
});

test('toFolder: only a folder the server lists, exactly; never Drafts, never the folder it is in; MOVE or nothing', async () => {
  const cases = [
    ['Nope', 404, 'no_such_target'], ['sent', 404, 'no_such_target'], ['Sent ', 404, 'no_such_target'],
    ['Projects', 404, 'no_such_target'], // listed, but it cannot hold mail
    [DRAFTS.path, 400, 'bad_target'], ['INBOX', 400, 'same_folder'],
  ];
  for (const [toFolder, status, error] of cases) {
    const imap = fakeImap({ folders: [...FOLDERS, DRAFTS] });
    const { app } = build({ imap });
    const one = await request(app).post(url('INBOX', 7, 'move')).send({ toFolder });
    assert.deepEqual([one.status, one.body.error], [status, error], toFolder);
    const many = await request(app).post(bulkUrl('INBOX')).send({ action: 'move', toFolder, uids: [7] });
    assert.deepEqual([many.status, many.body.error], [status, error], toFolder);
    assert.ok(!imap.names().some((n) => /^message|^getMailboxLock/.test(n)), toFolder);
  }
  const old = fakeImap({ capabilities: ['IMAP4rev1', 'UIDPLUS'] });
  const r = await request(build({ imap: old }).app).post(url('INBOX', 7, 'move')).send({ toFolder: 'Sent' });
  assert.deepEqual([r.status, r.body.error], [501, 'move_not_supported']);
  assert.ok(!old.names().includes('messageMove'));
});

test('a new folder: made at the top level under its trimmed name, and onWrite is told', async () => {
  const told = [];
  const imap = fakeImap();
  const r = await request(build({ imap, onTriageWrite: (f, c) => told.push([f, c]) }).app).post('/api/folders').send({ name: '  Sch\u00fcle & more ' });
  assert.equal(r.status, 201);
  assert.deepEqual(r.body, { path: 'Sch\u00fcle & more', name: 'Sch\u00fcle & more' });
  assert.deepEqual(imap.log.filter((l) => l[0] === 'mailboxCreate'), [['mailboxCreate', 'Sch\u00fcle & more']]);
  assert.deepEqual(told, [[['Sch\u00fcle & more'], { kind: 'folder', folder: 'Sch\u00fcle & more', name: 'Sch\u00fcle & more', uids: [] }]]);
});

test('a new folder: a name that may not be used → 400 before any IMAP work', async () => {
  const { app, made } = build();
  for (const name of [undefined, null, 7, ['a'], '', '   ', 'x'.repeat(61), 'a/b', 'a\\b', 'a.b', 'a%', '*', 'a"b', 'a\nb', 'a\u0000b', 'a\u0085b', 'INBOX', ' inbox ', '\ud800']) {
    const r = await request(app).post('/api/folders').send({ name });
    assert.deepEqual([r.status, r.body], [400, { error: 'bad_folder_name' }], JSON.stringify(name));
  }
  assert.equal(made.length, 0);
});

test('a new folder: not with the server\'s own delimiter in it, and not one that is there already', async () => {
  const odd = fakeImap({ folders: FOLDERS.map((f) => ({ ...f, delimiter: '^' })) });
  const r = await request(build({ imap: odd }).app).post('/api/folders').send({ name: 'a^b' });
  assert.deepEqual([r.status, r.body.error], [400, 'bad_folder_name']);
  assert.ok(!odd.names().includes('mailboxCreate'));

  const imap = fakeImap();
  for (const name of ['Sent', 'sENT', 'projects']) {
    const x = await request(build({ imap }).app).post('/api/folders').send({ name });
    assert.deepEqual([x.status, x.body.error], [409, 'folder_exists'], name);
  }
  assert.ok(!imap.names().includes('mailboxCreate'));

  // A server that keeps folders under a prefix: the prefixed path is what is taken, and what is answered.
  const namespace = { prefix: 'INBOX.' };
  const under = () => fakeImap({ namespace, folders: [...FOLDERS, { path: 'INBOX.Bills', specialUse: null, flags: new Set() }] });
  assert.equal((await request(build({ imap: under() }).app).post('/api/folders').send({ name: 'bills' })).status, 409);
  assert.deepEqual((await request(build({ imap: under() }).app).post('/api/folders').send({ name: 'Trips' })).body, { path: 'INBOX.Trips', name: 'Trips' });
  // Made by someone else in the same moment.
  assert.equal((await request(build({ imap: fakeImap({ created: false }) }).app).post('/api/folders').send({ name: 'Trips' })).status, 409);
});

// ── Empty Trash (DAILY_USE_SPEC D2): the one thing that deletes mail ──

const empty = (app, folder, body = { confirm: 'empty' }) => request(app).post(`/api/folders/${encodeURIComponent(folder)}/empty`).send(body);

test('Empty Trash: deletes what is in Trash by UID, under a write lock, and says how many went', async () => {
  const told = [];
  const imap = fakeImap({ uids: [9, 3, 7] });
  const r = await empty(build({ imap, onTriageWrite: (f, c) => told.push([f, c]) }).app, 'Papierkorb');
  assert.deepEqual([r.status, r.body], [200, { ok: true, deleted: 3, left: 0 }]);
  assert.deepEqual(imap.log.filter((l) => l[0] === 'getMailboxLock'), [['getMailboxLock', 'Papierkorb', { readOnly: false }]]);
  assert.deepEqual(imap.log.filter((l) => l[0] === 'messageDelete'), [['messageDelete', '3,7,9', { uid: true }]]);
  assert.equal(imap.names().at(-1), 'release');
  assert.deepEqual(told, [[['Papierkorb'], { kind: 'empty', folder: 'Papierkorb', uids: [3, 7, 9] }]]);
});

test('Empty Trash: no session, someone else, or a foreign origin → refused, IMAP never touched', async () => {
  for (const [gated, status] of [['none', 401], ['someone-else', 403], ['second_factor', 403]]) {
    const { app, made } = build({ gated });
    assert.equal((await empty(app, 'Papierkorb')).status, status, gated);
    assert.equal(made.length, 0);
  }
  const { app, made } = build();
  const r = await request(app).post('/api/folders/Papierkorb/empty').set('Origin', 'https://evil.example').set('Cookie', 'geek_token=abc').send({ confirm: 'empty' });
  assert.equal(r.status, 403);
  assert.equal(made.length, 0);
});

test('Empty Trash: without the exact confirmation → 400 before any IMAP work', async () => {
  const { app, made } = build();
  for (const body of [{}, { confirm: true }, { confirm: 'yes' }, { confirm: 'EMPTY' }, { confirm: ['empty'] }]) {
    const r = await empty(app, 'Papierkorb', body);
    assert.deepEqual([r.status, r.body], [400, { error: 'confirm_required' }], JSON.stringify(body));
  }
  assert.equal(made.length, 0);
});

test('Empty Trash: any folder but the server\'s own Trash → 400 not_trash, nothing locked or deleted', async () => {
  const deleted = { path: 'Trash', specialUse: null, flags: new Set() }; // named Trash, but not marked so
  for (const folder of ['INBOX', 'Archiv', 'Spam', 'Sent', 'Trash', 'papierkorb', 'Nope', 'Projects']) {
    const imap = fakeImap({ folders: [...FOLDERS, deleted] });
    const r = await empty(build({ imap }).app, folder);
    assert.deepEqual([r.status, r.body], [400, { error: 'not_trash' }], folder);
    assert.ok(!imap.names().some((n) => /^message|^getMailboxLock/.test(n)), folder);
  }
  // No Trash at all; and one that is Trash only by imapflow's guess from its name.
  const none = fakeImap({ folders: FOLDERS.filter((f) => f.specialUse !== '\\Trash') });
  assert.equal((await empty(build({ imap: none }).app, 'INBOX')).body.error, 'not_trash');
  const guess = fakeImap({ folders: [FOLDERS[0], { path: 'Trash', specialUse: '\\Trash', specialUseSource: 'name', flags: new Set() }] });
  assert.equal((await empty(build({ imap: guess }).app, 'Trash')).body.error, 'not_trash');
  assert.ok(!guess.names().includes('messageDelete'));
});

test('Empty Trash: the folder is looked up again on every call', async () => {
  const folders = FOLDERS.map((f) => ({ ...f }));
  const imap = fakeImap({ folders, uids: [7] });
  const { app } = build({ imap });
  assert.equal((await empty(app, 'Papierkorb')).status, 200);
  folders.find((f) => f.path === 'Papierkorb').specialUse = null;
  assert.equal((await empty(app, 'Papierkorb')).body.error, 'not_trash');
});

test('Empty Trash: no UIDPLUS → 501, nothing deleted (a bare EXPUNGE takes more than was named)', async () => {
  const imap = fakeImap({ capabilities: ['IMAP4rev1', 'MOVE'] });
  const r = await empty(build({ imap }).app, 'Papierkorb');
  assert.deepEqual([r.status, r.body], [501, { error: 'expunge_not_supported' }]);
  assert.ok(!imap.names().includes('messageDelete'));
});

test('Empty Trash: runs of at most 500, only the UIDs read, and a letter that arrives meanwhile stays and is not counted', async () => {
  const uids = Array.from({ length: 1001 }, (_, i) => i + 1);
  let first = true;
  const imap = fakeImap({ uids, onDelete: (box) => { if (first) box.push(5000); first = false; } });
  const r = await empty(build({ imap }).app, 'Papierkorb');
  assert.deepEqual(r.body, { ok: true, deleted: 1001, left: 0 });
  const runs = imap.log.filter((l) => l[0] === 'messageDelete').map((l) => l[1].split(',').map(Number));
  assert.deepEqual(runs.map((x) => x.length), [EMPTY_RUN, EMPTY_RUN, 1]);
  assert.equal(EMPTY_RUN, 500);
  assert.deepEqual(runs.flat(), Array.from({ length: 1001 }, (_, i) => i + 1));
  assert.deepEqual(uids, [5000]);
});

test('Empty Trash: what is still there afterwards is counted as left, and only what went is told to the mirror', async () => {
  const told = [];
  const imap = fakeImap({ uids: [7, 8, 9], deleteStuck: [8] });
  const r = await empty(build({ imap, onTriageWrite: (f, c) => told.push(c.uids) }).app, 'Papierkorb');
  assert.deepEqual(r.body, { ok: false, deleted: 2, left: 1 });
  assert.deepEqual(told, [[7, 9]]);
});

test('Empty Trash: an empty Trash deletes nothing and nudges nothing; a failed look or delete is an error, not a success', async () => {
  const told = [];
  const onTriageWrite = (f, c) => told.push(c);
  const none = fakeImap({ uids: [] });
  assert.deepEqual((await empty(build({ imap: none, onTriageWrite }).app, 'Papierkorb')).body, { ok: true, deleted: 0, left: 0 });
  assert.ok(!none.names().includes('messageDelete'));

  const blind = fakeImap({ searchAnswer: false });
  assert.equal((await empty(build({ imap: blind, onTriageWrite }).app, 'Papierkorb')).status, 502);
  assert.ok(!blind.names().includes('messageDelete'));

  const broken = fakeImap({ fail: { messageDelete: new Error('NO secret server text') } });
  const r = await empty(build({ imap: broken, onTriageWrite }).app, 'Papierkorb');
  assert.equal(r.status, 502);
  assert.ok(!JSON.stringify(r.body).includes('secret'));
  assert.equal(broken.names().at(-1), 'release');
  assert.deepEqual(told, []);
});

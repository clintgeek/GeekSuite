// Reading from the mirror (READING_SPEC R1). Fakes only: a real mirror store
// in a temp directory, a stand-in mailbox that counts every call made to it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { openMirrorStore } from '../src/mirrorStore.js';
import { createReads, applyWriteTo } from '../src/reads.js';
import { createApp } from '../src/app.js';
import { createImapMailbox } from '../src/mailbox.js';
import { loadReadsConfig, ConfigError } from '../src/config.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'reads-'));
const quiet = { error() {}, warn() {}, info() {} };
const eml = (n) => Buffer.from(`From: Ann <ann@example.test>\r\nTo: me@example.test\r\nSubject: Letter ${n}\r\nMessage-ID: <${n}@example.test>\r\n\r\nbody ${n}\r\n`);

/** A mirror holding INBOX (UIDVALIDITY 7) with letters 1..n, each with its raw file. */
function mirrorWith(n, { validity = 7 } = {}) {
  const store = openMirrorStore(tmp());
  store.syncFolderState('INBOX', validity);
  store.syncFolderState('Trash', 9);
  for (let uid = 1; uid <= n; uid += 1) {
    store.upsert('INBOX', {
      uid, subject: `Letter ${uid}`, from: [{ name: 'Ann', address: 'ann@example.test' }], to: [],
      date: new Date(Date.UTC(2026, 0, uid)).toISOString(), seen: uid % 2 === 0, bodyText: `body ${uid}`, sha256: store.putRaw(eml(uid)),
    });
  }
  store.setFolderMeta([
    { path: 'INBOX', name: 'INBOX', specialUse: '\\Inbox', messages: 99, unseen: 99 },
    { path: 'Trash', name: 'Trash', specialUse: '\\Trash', messages: 0, unseen: 0 },
    { path: 'Projects', name: 'Projects', specialUse: null, messages: 4, unseen: 1 },
  ]);
  return store;
}

/** A mailbox that records what was asked of it; `down` makes every call fail like a dead mail server. */
function fakeMailbox({ down = false } = {}) {
  const calls = [];
  const answer = (name, value) => async (...args) => {
    calls.push([name, ...args]);
    if (down) throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });
    return value;
  };
  return {
    calls,
    listFolders: answer('listFolders', [{ path: 'INBOX', name: 'INBOX', specialUse: null, messages: 1, unseen: 0 }]),
    listMessages: answer('listMessages', { total: 1, page: 1, pageSize: 50, messages: [{ uid: 500, subject: 'from imap' }], uidValidity: '7' }),
    fetchSource: answer('fetchSource', { source: Buffer.from('Subject: from imap\r\n\r\nx'), seen: false, flagged: false }),
    searchMessages: answer('searchMessages', { total: 0, messages: [] }),
  };
}

function fakeSync({ ready = ['INBOX', 'Trash'], ok = true } = {}) {
  const state = { fresh: 0, ready: new Set(ready), ok, hang: false };
  return {
    state,
    isReady: (f) => state.ready.has(f),
    syncFresh: () => { state.fresh += 1; return state.hang ? new Promise(() => {}) : Promise.resolve([]); },
    status: () => ({ last: { ok: state.ok } }),
  };
}

test('a ready folder is listed from the mirror, newest first, with its UIDVALIDITY, and the mail server is not asked', async () => {
  const mailbox = fakeMailbox();
  const reads = createReads({ mailbox, store: mirrorWith(5), sync: fakeSync(), logger: quiet });
  const out = await reads.listMessages('INBOX', { page: 1, pageSize: 2 });
  assert.equal(out.total, 5);
  assert.deepEqual(out.messages.map((m) => m.uid), [5, 4]);
  assert.equal(out.uidValidity, '7');
  assert.equal(out.source, 'mirror');
  assert.equal(out.stale, undefined);
  assert.deepEqual((await reads.listMessages('INBOX', { page: 3, pageSize: 2 })).messages.map((m) => m.uid), [1]);
  assert.deepEqual(mailbox.calls, []);
});

test('a letter the mirror holds opens with no call to the mail server', async () => {
  const mailbox = fakeMailbox();
  const reads = createReads({ mailbox, store: mirrorWith(3), sync: fakeSync(), logger: quiet });
  const raw = await reads.fetchSource('INBOX', 2, { uidValidity: '7' });
  assert.match(raw.source.toString(), /Subject: Letter 2/);
  assert.equal(raw.seen, true);
  assert.deepEqual(mailbox.calls, []);
});

test('a letter listed under another UIDVALIDITY is never served from the mirror', async () => {
  const mailbox = fakeMailbox();
  const reads = createReads({ mailbox, store: mirrorWith(3), sync: fakeSync(), logger: quiet });
  const raw = await reads.fetchSource('INBOX', 2, { uidValidity: '8' });
  assert.match(raw.source.toString(), /from imap/);
  assert.deepEqual(mailbox.calls.map((c) => c[0]), ['fetchSource']);
});

test('a letter the mirror does not hold, or whose raw file is gone, comes from the mail server', async () => {
  const mailbox = fakeMailbox();
  const store = mirrorWith(2);
  const reads = createReads({ mailbox, store, sync: fakeSync(), logger: quiet });
  await reads.fetchSource('INBOX', 44, { uidValidity: '7' });
  store.upsert('INBOX', { uid: 3, subject: 'no file', from: [], to: [], sha256: 'a'.repeat(64) });
  await reads.fetchSource('INBOX', 3, { uidValidity: '7' });
  assert.deepEqual(mailbox.calls.map((c) => [c[0], c[2]]), [['fetchSource', 44], ['fetchSource', 3]]);
});

test('a folder still being read is listed by the mail server', async () => {
  const mailbox = fakeMailbox();
  const reads = createReads({ mailbox, store: mirrorWith(3), sync: fakeSync({ ready: [] }), logger: quiet });
  const out = await reads.listMessages('INBOX', {});
  assert.deepEqual(out.messages.map((m) => m.uid), [500]);
});

test('mail server down: a saved folder still lists (marked stale) and its letters still open; an unknown folder fails', async () => {
  const mailbox = fakeMailbox({ down: true });
  // Not ready: a restart during the outage, so no sync has finished.
  const reads = createReads({ mailbox, store: mirrorWith(3), sync: fakeSync({ ready: [], ok: false }), logger: quiet });
  const out = await reads.listMessages('INBOX', {});
  assert.deepEqual(out.messages.map((m) => m.uid), [3, 2, 1]);
  assert.equal(out.stale, true);
  assert.match((await reads.fetchSource('INBOX', 1, { uidValidity: '7' })).source.toString(), /Letter 1/);
  await assert.rejects(() => reads.listMessages('Nowhere', {}), /ECONNREFUSED/);
  await assert.rejects(() => reads.fetchSource('INBOX', 77, { uidValidity: '7' }), /ECONNREFUSED/);
});

test('a ready folder says it is stale when the last sync could not reach the mail server', async () => {
  const reads = createReads({ mailbox: fakeMailbox(), store: mirrorWith(1), sync: fakeSync({ ok: false }), logger: quiet });
  assert.equal((await reads.listMessages('INBOX', {})).stale, true);
});

test('fresh: one new sync is waited for, briefly; a sync that hangs does not hold the list', async () => {
  const sync = fakeSync();
  const reads = createReads({ mailbox: fakeMailbox(), store: mirrorWith(2), sync, logger: quiet, freshWaitMs: 30 });
  await reads.listMessages('INBOX', {});
  assert.equal(sync.state.fresh, 0);
  await reads.listMessages('INBOX', { fresh: true });
  assert.equal(sync.state.fresh, 1);
  sync.state.hang = true;
  const started = Date.now();
  const out = await reads.listMessages('INBOX', { fresh: true });
  assert.equal(out.total, 2);
  assert.ok(Date.now() - started < 1000);
});

test('the folder list comes from the mirror: own rows counted for mirrored folders, the server\'s numbers for the rest', async () => {
  const mailbox = fakeMailbox();
  const reads = createReads({ mailbox, store: mirrorWith(4), sync: fakeSync(), logger: quiet });
  const list = await reads.listFolders();
  assert.deepEqual(list.map((f) => [f.path, f.messages, f.unseen]), [['INBOX', 4, 2], ['Trash', 0, 0], ['Projects', 4, 1]]);
  assert.deepEqual(mailbox.calls, []);
});

test('before the first sync has listed the folders, the mail server is asked', async () => {
  const mailbox = fakeMailbox();
  const reads = createReads({ mailbox, store: openMirrorStore(tmp()), sync: fakeSync({ ready: [] }), logger: quiet });
  assert.equal((await reads.listFolders())[0].path, 'INBOX');
  assert.deepEqual(mailbox.calls.map((c) => c[0]), ['listFolders']);
});

test('the app\'s own writes show in the mirror at once', async () => {
  const store = mirrorWith(4);
  const reads = createReads({ mailbox: fakeMailbox(), store, sync: fakeSync(), logger: quiet });
  reads.applyWrite({ kind: 'seen', folder: 'INBOX', uids: [1, 3], value: true });
  reads.applyWrite({ kind: 'flag', folder: 'INBOX', uids: [4], value: true });
  let rows = (await reads.listMessages('INBOX', {})).messages;
  assert.deepEqual(rows.map((m) => [m.uid, m.seen, m.flagged]), [[4, true, true], [3, true, false], [2, true, false], [1, true, false]]);
  assert.equal((await reads.listFolders())[0].unseen, 0);

  // A move the server mapped: the row goes with it, search text and raw file and all.
  reads.applyWrite({ kind: 'move', folder: 'INBOX', uids: [4], to: 'Trash', uidMap: { 4: 12 } });
  // A move it did not map: the row leaves the source; the sync will find it.
  reads.applyWrite({ kind: 'move', folder: 'INBOX', uids: [3], to: 'Trash', uidMap: null });
  rows = (await reads.listMessages('INBOX', {})).messages;
  assert.deepEqual(rows.map((m) => m.uid), [2, 1]);
  const trash = (await reads.listMessages('Trash', {})).messages;
  assert.deepEqual(trash.map((m) => [m.uid, m.subject]), [[12, 'Letter 4']]);
  assert.match((await reads.fetchSource('Trash', 12, { uidValidity: '9' })).source.toString(), /Letter 4/);
  assert.equal(store.search('"body"', { folder: 'Trash' }).total, 1);
  assert.equal(store.search('"body"', { folder: 'INBOX' }).total, 2);
  assert.equal(store.getFolder('Trash').lastUid, 12);

  // And back again (an Undo), onto a UID the source has never used.
  reads.applyWrite({ kind: 'move', folder: 'Trash', uids: [12], to: 'INBOX', uidMap: { 12: 5 } });
  assert.deepEqual((await reads.listMessages('INBOX', {})).messages.map((m) => m.uid), [5, 2, 1]);
  // Nonsense never throws.
  for (const junk of [null, {}, { kind: 'move', folder: 'INBOX', uids: [] }, { kind: 'x', folder: 'INBOX', uids: [1] }]) reads.applyWrite(junk);
});

// ── through the routes ──
const OWNER = 'owner-123';
const config = { ownerUserId: OWNER, baseGeekUrl: 'http://basegeek.test', publicOrigin: 'https://mail.clintgeek.com', allowedOrigins: ['https://mail.clintgeek.com'], staticDir: '' };
const asOwner = (req, res, next) => { req.user = { id: OWNER }; next(); };

test('routes: the list carries uidValidity and passes fresh; the letter passes v; all with zero mail-server calls', async () => {
  const mailbox = fakeMailbox();
  const sync = fakeSync();
  const reads = createReads({ mailbox, store: mirrorWith(3), sync, logger: quiet });
  const app = createApp({ mailbox: reads, config, logger: quiet, authGated: asOwner, authSession: asOwner, triage: null });
  const list = await request(app).get('/api/folders/INBOX/messages?fresh=1');
  assert.equal(list.status, 200);
  assert.equal(list.body.uidValidity, '7');
  assert.deepEqual(list.body.messages.map((m) => m.uid), [3, 2, 1]);
  assert.equal(sync.state.fresh, 1);
  const letter = await request(app).get('/api/folders/INBOX/messages/2?v=7');
  assert.equal(letter.status, 200);
  assert.equal(letter.body.subject, 'Letter 2');
  const other = await request(app).get('/api/folders/INBOX/messages/2?v=8');
  assert.equal(other.body.subject, 'from imap');
  assert.deepEqual(mailbox.calls.map((c) => c[0]), ['fetchSource']);
});

test('routes: a send that goes through tells onMailWrite; a read or a refused send does not', async () => {
  let told = 0;
  const build = (sender) => createApp({ mailbox: fakeMailbox(), config, logger: quiet, authGated: asOwner, authSession: asOwner, triage: null, sender, onMailWrite: () => { told += 1; } });
  const on = { state: 'on', identities: () => [], recent: () => [], send: async () => ({ status: 200, body: { outcome: 'sent' } }) };
  await request(build(on)).get('/api/send'); // a read
  assert.equal(told, 0);
  const off = await request(build({ state: 'off' })).post('/api/send').send({});
  assert.equal(off.status, 503);
  assert.equal(told, 0);
  const sent = await request(build(on)).post('/api/send').send({});
  assert.ok(sent.status < 400, String(sent.status));
  assert.equal(told, 1);
});

test('READS: mirror needs the mirror; anything but mirror or imap refuses to start', () => {
  assert.equal(loadReadsConfig({}, null), 'imap');
  assert.equal(loadReadsConfig({ READS: 'imap' }, { dir: '/x' }), 'imap');
  assert.equal(loadReadsConfig({ READS: ' Mirror ' }, { dir: '/x' }), 'mirror');
  assert.throws(() => loadReadsConfig({ READS: 'mirror' }, null), ConfigError);
  assert.throws(() => loadReadsConfig({ READS: 'yes' }, { dir: '/x' }), ConfigError);
});

test('Empty Trash reaches the mirror at once: the rows are gone from the next Trash list, and only those', async () => {
  const store = mirrorWith(3);
  store.moveRows('INBOX', [1, 2, 3], 'Trash', { 1: 11, 2: 12, 3: 13 });
  const reads = createReads({ mailbox: fakeMailbox(), store, sync: fakeSync(), logger: quiet });
  assert.equal((await reads.listMessages('Trash')).total, 3);
  applyWriteTo(store, { kind: 'empty', folder: 'Trash', uids: [11, 13] }, quiet);
  assert.deepEqual((await reads.listMessages('Trash')).messages.map((m) => m.uid), [12]);
  assert.equal((await reads.listFolders()).find((f) => f.path === 'Trash').messages, 1);
});

test('a folder the app made is in the folder list at once, once', async () => {
  const store = mirrorWith(1);
  const reads = createReads({ mailbox: fakeMailbox(), store, sync: fakeSync(), logger: quiet });
  for (const folder of ['Trips', 'Trips', 'Projects']) applyWriteTo(store, { kind: 'folder', folder, name: folder, uids: [] }, quiet);
  const list = await reads.listFolders();
  assert.deepEqual(list.filter((f) => f.path === 'Trips'), [{ path: 'Trips', name: 'Trips', specialUse: null, messages: 0, unseen: 0 }]);
  assert.equal(list.find((f) => f.path === 'Projects').messages, 4);
});

test('a letter comes with its folder\'s UIDVALIDITY, from the mirror and from the mail server, so a write can check it', async () => {
  const reads = createReads({ mailbox: fakeMailbox(), store: mirrorWith(1), sync: fakeSync(), logger: quiet });
  assert.equal((await reads.fetchSource('INBOX', 1)).uidValidity, '7');
  const client = {
    usable: true, mailbox: { uidValidity: 42n }, on() {}, async connect() {}, async logout() {},
    async getMailboxLock() { return { release() {} }; },
    async fetchOne() { return { uid: 1, source: eml(1), flags: new Set() }; },
  };
  const mailbox = createImapMailbox({}, { logger: quiet, createClient: () => client });
  assert.equal((await mailbox.fetchSource('INBOX', 1)).uidValidity, '42');
});

// Search all mail (READING_SPEC R4). A real mirror store in a temp directory, made-up letters.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { openMirrorStore } from '../src/mirrorStore.js';
import { createApp } from '../src/app.js';

const quiet = { error() {}, warn() {}, info() {} };
const OWNER = 'owner-123';
const config = { ownerUserId: OWNER, baseGeekUrl: 'http://basegeek.test', publicOrigin: 'https://mail.clintgeek.com', allowedOrigins: ['https://mail.clintgeek.com'], staticDir: '' };
const as = (id) => (req, res, next) => { if (!id) return res.status(401).json({ error: 'no_session' }); req.user = { id }; return next(); };
const FOLDERS = [
  { path: 'INBOX', name: 'INBOX', specialUse: '\\Inbox' },
  { path: 'Sent', name: 'Sent', specialUse: '\\Sent' },
  { path: 'Archiv', name: 'Archiv', specialUse: '\\Archive' },
  { path: 'Entwürfe', name: 'Entwürfe', specialUse: '\\Drafts' },
  { path: 'Papierkorb', name: 'Papierkorb', specialUse: '\\Trash' },
  { path: 'Spam', name: 'Spam', specialUse: '\\Junk' },
  { path: 'Receipts', name: 'Receipts', specialUse: null },
];
function build({ notReady = [], user = OWNER } = {}) {
  const store = openMirrorStore(fs.mkdtempSync(path.join(os.tmpdir(), 'search-all-')));
  FOLDERS.forEach((f, i) => store.syncFolderState(f.path, 10 + i));
  store.setFolderMeta(FOLDERS);
  const put = (folder, uid, bodyText, date = '2026-12-01T00:00:00Z') => store.upsert(folder, { uid, subject: `S ${folder} ${uid}`, from: [{ name: 'Ann', address: 'ann@x.test' }], to: [], date, bodyText });
  put('INBOX', 1, 'the heron landed', '2026-12-03T00:00:00Z');
  put('Sent', 2, 'a heron and a walrus', '2026-12-04T00:00:00Z');
  put('Archiv', 3, 'heron again', '2026-12-02T00:00:00Z');
  put('Entwürfe', 4, 'heron draft', '2026-12-01T00:00:00Z');
  put('Papierkorb', 5, 'heron in the bin');
  put('Spam', 6, 'heron and a pangolin');
  put('Receipts', 7, 'heron receipt');
  const imap = [];
  const mailbox = { searchMessages: async (folder, q) => { imap.push([folder, q]); return { query: q, total: 0, truncated: false, messages: [] }; } };
  const app = createApp({ mailbox, config, logger: quiet, authGated: as(user), authSession: as(user), triage: null, mirror: { store, isReady: (f) => !notReady.includes(f) } });
  return { app, store, put, imap };
}
const search = (app, folder, q, extra = {}) => request(app).get(`/api/folders/${encodeURIComponent(folder)}/search`).query({ q, scope: 'all', ...extra });

test('all mail from the Inbox: Inbox, Archive, Sent and Drafts, newest first; never Spam, Trash or another folder', async () => {
  const { app, imap } = build();
  const r = await search(app, 'INBOX', 'heron');
  assert.equal(r.status, 200);
  assert.equal(r.body.scope, 'all');
  assert.equal(r.body.source, 'mirror');
  assert.deepEqual(r.body.messages.map((m) => [m.folder, m.uid]), [['Sent', 2], ['INBOX', 1], ['Archiv', 3], ['Entwürfe', 4]]);
  assert.deepEqual(r.body.folders.sort(), ['Archiv', 'Entwürfe', 'INBOX', 'Sent']);
  assert.equal(r.headers['cache-control'], 'no-store');
  assert.deepEqual(imap, []);
});

test('a word only in a Sent letter is found from the Inbox; each result carries its folder\'s numbering and its first words', async () => {
  const { app } = build();
  const r = await search(app, 'INBOX', 'walrus');
  assert.deepEqual(r.body.messages.map((m) => [m.folder, m.uid, m.uidValidity, m.snippet]), [['Sent', 2, '11', 'a heron and a walrus']]);
  assert.deepEqual(r.body.uidValidities, { INBOX: '10', Sent: '11', Archiv: '12', 'Entwürfe': '13' });
});

test('a word only in Spam is not found from the Inbox, and is found standing in Spam; Trash the same', async () => {
  const { app } = build();
  assert.equal((await search(app, 'INBOX', 'pangolin')).body.total, 0);
  const spam = await search(app, 'Spam', 'heron');
  assert.equal(spam.body.scope, 'folder');
  assert.deepEqual(spam.body.messages.map((m) => [m.folder, m.uid]), [['Spam', 6]]);
  assert.deepEqual((await search(app, 'Papierkorb', 'heron')).body.messages.map((m) => [m.folder, m.uid]), [['Papierkorb', 5]]);
});

test('without scope=all the search is this folder only, as before', async () => {
  const { app } = build();
  const r = await request(app).get('/api/folders/INBOX/search').query({ q: 'heron' });
  assert.equal(r.body.scope, 'folder');
  assert.deepEqual(r.body.messages.map((m) => m.uid), [1]);
  assert.equal(r.body.uidValidity, '10');
});

test('the 101st match can be reached: 50 at a time from an offset, and truncated says when there is more', async () => {
  const { app, put } = build();
  for (let i = 0; i < 120; i += 1) put(i % 2 ? 'INBOX' : 'Sent', 100 + i, 'osprey', new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString());
  const first = await search(app, 'INBOX', 'osprey');
  assert.deepEqual([first.body.total, first.body.messages.length, first.body.truncated, first.body.offset], [120, 50, true, 0]);
  assert.equal(first.body.messages[0].uid, 219);
  const third = await search(app, 'INBOX', 'osprey', { offset: 100 });
  assert.deepEqual([third.body.messages.length, third.body.truncated, third.body.offset], [20, false, 100]);
  assert.equal(third.body.messages[0].uid, 119); // the 101st, newest first
  const seen = new Set();
  for (const offset of [0, 50, 100]) for (const m of (await search(app, 'INBOX', 'osprey', { offset })).body.messages) seen.add(`${m.folder}:${m.uid}`);
  assert.equal(seen.size, 120);
  assert.equal((await search(app, 'INBOX', 'osprey', { offset: 'junk' })).body.offset, 0);
});

test('a folder of the scope that is not mirrored yet: this folder only, and the answer says so', async () => {
  const { app } = build({ notReady: ['Sent'] });
  const r = await search(app, 'INBOX', 'heron');
  assert.equal(r.body.scope, 'folder');
  assert.equal(r.body.source, 'mirror');
  assert.deepEqual(r.body.messages.map((m) => m.uid), [1]);
  const none = build({ notReady: ['INBOX', 'Sent'] });
  const viaImap = await search(none.app, 'INBOX', 'heron');
  assert.deepEqual([viaImap.body.scope, viaImap.body.source], ['folder', 'imap']);
  assert.deepEqual(none.imap, [['INBOX', 'heron']]);
});

test('searchScope: a mirror that knows no folder roles searches the folder asked for', () => {
  const store = openMirrorStore(fs.mkdtempSync(path.join(os.tmpdir(), 'search-all-')));
  assert.deepEqual(store.searchScope('Whatever'), ['Whatever']);
  assert.deepEqual(store.search('"x"', { folders: [] }), { total: 0, truncated: false, messages: [] });
});

test('strangers and the signed-out never reach the index', async () => {
  assert.equal((await search(build({ user: null }).app, 'INBOX', 'heron')).status, 401);
  assert.equal((await search(build({ user: 'someone-else' }).app, 'INBOX', 'heron')).status, 403);
});

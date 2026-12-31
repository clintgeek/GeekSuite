// Conversations (READING_SPEC R2). A real mirror store in a temp directory,
// made-up letters only. Grouping is by Message-ID, In-Reply-To and References.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import request from 'supertest';
import { openMirrorStore, cleanId, INDEX_VERSION } from '../src/mirrorStore.js';
import { parseForIndex, indexWaiting, textOfHtml, wordsOf } from '../src/threads.js';
import { createApp } from '../src/app.js';
import { loadThreadsConfig, ConfigError } from '../src/config.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'threads-'));
const quiet = { error() {}, warn() {}, info() {} };
const FOLDERS = [
  { path: 'INBOX', name: 'INBOX', specialUse: '\\Inbox' },
  { path: 'Sent', name: 'Sent', specialUse: '\\Sent' },
  { path: 'Archiv', name: 'Archiv', specialUse: '\\Archive' },
  { path: 'Papierkorb', name: 'Papierkorb', specialUse: '\\Trash' },
  { path: 'Spam', name: 'Spam', specialUse: '\\Junk' },
];
function mirror(dir = tmp()) {
  const store = openMirrorStore(dir);
  FOLDERS.forEach((f, i) => store.syncFolderState(f.path, 10 + i));
  store.setFolderMeta(FOLDERS);
  return store;
}
let day = 0;
/** Put one letter in the mirror. `id`, `re` (In-Reply-To) and `refs` are bare Message-IDs. */
function put(store, folder, uid, { id, re, refs = [], from = 'ann@x.test', name = 'Ann', subject = 'Hello', seen = true, flagged = false, body = `body ${uid}`, files = false, date } = {}) {
  day += 1;
  store.upsert(folder, {
    uid, subject, from: [{ name, address: from }], to: [{ name: '', address: 'me@x.test' }], seen, flagged, bodyText: body,
    date: date || new Date(Date.UTC(2026, 0, 1, 0, day)).toISOString(),
    meta: { messageId: id ? `<${id}>` : '', inReplyTo: re ? `<${re}>` : '', references: refs.map((r) => `<${r}>`), cc: [], hasAttachments: files },
  });
}
const ids = (store, folder) => store.listThreads(folder).threads.map((t) => t.uids);

test('a letter, the reply to it and the answer to that are one conversation, in whatever order they are indexed', () => {
  for (const order of [[1, 2, 3], [3, 2, 1], [2, 3, 1], [3, 1, 2]]) {
    const store = mirror();
    const letters = {
      1: () => put(store, 'INBOX', 1, { id: 'a', date: '2026-01-01T10:00:00.000Z' }),
      2: () => put(store, 'Sent', 5, { id: 'b', re: 'a', refs: ['a'], from: 'me@x.test', name: 'Me', date: '2026-01-01T11:00:00.000Z' }),
      3: () => put(store, 'INBOX', 2, { id: 'c', re: 'b', refs: ['a', 'b'], date: '2026-01-01T12:00:00.000Z' }),
    };
    order.forEach((n) => letters[n]());
    const list = store.listThreads('INBOX');
    assert.equal(list.total, 1, String(order));
    assert.equal(list.threads[0].count, 3, String(order));
    assert.deepEqual(list.threads[0].uids, [1, 2], String(order));
    assert.deepEqual(list.threads[0].people.map((p) => p.address).sort(), ['ann@x.test', 'me@x.test']);
    store.close();
  }
});

test('two letters with the same subject and no tie in their headers are two conversations', () => {
  const store = mirror();
  put(store, 'INBOX', 1, { id: 'a', subject: 'Invoice' });
  put(store, 'INBOX', 2, { id: 'b', subject: 'Invoice' });
  put(store, 'INBOX', 3, { subject: 'Invoice' }); // no Message-ID at all
  put(store, 'INBOX', 4, { subject: 'Invoice' });
  assert.deepEqual(ids(store, 'INBOX'), [[4], [3], [2], [1]]);
});

test('two replies to a letter the mirror does not hold are still one conversation', () => {
  const store = mirror();
  put(store, 'INBOX', 1, { id: 'b', re: 'root', refs: ['root'] });
  put(store, 'INBOX', 2, { id: 'c', re: 'root', refs: ['root'] });
  assert.deepEqual(ids(store, 'INBOX'), [[1, 2]]);
});

test('a late letter that names two conversations makes them one', () => {
  const store = mirror();
  put(store, 'INBOX', 1, { id: 'a' });
  put(store, 'INBOX', 2, { id: 'z' });
  assert.equal(store.listThreads('INBOX').total, 2);
  put(store, 'INBOX', 3, { id: 'c', re: 'a', refs: ['a', 'z'] });
  assert.deepEqual(ids(store, 'INBOX'), [[1, 2, 3]]);
});

test('indexing a letter again does not double it or lose its ties', () => {
  const store = mirror();
  put(store, 'INBOX', 1, { id: 'a' });
  put(store, 'INBOX', 2, { id: 'b', re: 'a' });
  put(store, 'INBOX', 2, { id: 'b', re: 'a' });
  assert.deepEqual(ids(store, 'INBOX'), [[1, 2]]);
});

test('the list: newest conversation first, unread and flagged if any letter is, the newest letter\'s words', () => {
  const store = mirror();
  put(store, 'INBOX', 1, { id: 'a', subject: 'Trip', seen: false });
  put(store, 'INBOX', 2, { id: 'x', subject: 'Other' });
  put(store, 'INBOX', 3, { id: 'b', re: 'a', subject: 'Re: Trip', body: 'see you there', flagged: true, files: true });
  const [first, second] = store.listThreads('INBOX').threads;
  assert.deepEqual([first.subject, first.count, first.unread, first.flagged, first.hasAttachments, first.snippet, first.top], ['Re: Trip', 2, true, true, true, 'see you there', 3]);
  assert.deepEqual([second.subject, second.count, second.unread, second.flagged], ['Other', 1, false, false]);
  const paged = store.listThreads('INBOX', { page: 2, pageSize: 1 });
  assert.equal(paged.total, 2);
  assert.deepEqual(paged.threads.map((t) => t.subject), ['Other']);
});

test('a conversation is gathered from Inbox, Archive and Sent; Spam and Trash only when standing in them', () => {
  const store = mirror();
  put(store, 'INBOX', 1, { id: 'a' });
  put(store, 'Sent', 1, { id: 'b', re: 'a' });
  put(store, 'Archiv', 1, { id: 'c', re: 'b' });
  put(store, 'Papierkorb', 1, { id: 'd', re: 'c' });
  put(store, 'Spam', 1, { id: 'e', re: 'd' });
  assert.equal(store.listThreads('INBOX').threads[0].count, 3);
  const fromTrash = store.getThread(store.listThreads('Papierkorb').threads[0].id, 'Papierkorb');
  assert.deepEqual(fromTrash.messages.map((m) => m.folder), ['INBOX', 'Sent', 'Archiv', 'Papierkorb']);
  // Only its letters in the folder being looked at are the ones an action there touches.
  assert.deepEqual(store.listThreads('Papierkorb').threads[0].uids, [1]);
  assert.equal(store.listThreads('Spam').threads[0].count, 4);
});

test('a letter held in two folders shows once, the copy in the folder being looked at', () => {
  const store = mirror();
  put(store, 'Sent', 9, { id: 'self', from: 'me@x.test' });
  put(store, 'INBOX', 4, { id: 'self', from: 'me@x.test' });
  const t = store.listThreads('INBOX').threads[0];
  assert.equal(t.count, 1);
  assert.deepEqual(store.getThread(t.id, 'INBOX').messages.map((m) => [m.folder, m.uid]), [['INBOX', 4]]);
  assert.deepEqual(store.getThread(t.id, 'Sent').messages.map((m) => [m.folder, m.uid]), [['Sent', 9]]);
});

test('one conversation: letters oldest first, each with its folder and that folder\'s UIDVALIDITY', () => {
  const store = mirror();
  put(store, 'INBOX', 1, { id: 'a', body: 'first words' });
  put(store, 'Sent', 7, { id: 'b', re: 'a' });
  const { id } = store.listThreads('INBOX').threads[0];
  const t = store.getThread(id, 'INBOX');
  assert.deepEqual(t.messages.map((m) => [m.folder, m.uid, m.uidValidity]), [['INBOX', 1, '10'], ['Sent', 7, '11']]);
  assert.equal(t.messages[0].snippet, 'first words');
  assert.equal(store.getThread('m:nothing', 'INBOX'), null);
});

test('a letter that is moved or removed takes its ties with it; the app\'s own move keeps the conversation whole', () => {
  const store = mirror();
  put(store, 'INBOX', 1, { id: 'a' });
  put(store, 'INBOX', 2, { id: 'b', re: 'a' });
  store.moveRows('INBOX', [2], 'Archiv', { 2: 40 });
  assert.deepEqual(ids(store, 'INBOX'), [[1]]);
  assert.equal(store.listThreads('INBOX').threads[0].count, 2); // the archived letter is still part of it
  store.pruneMissing('INBOX', []);
  assert.equal(store.listThreads('INBOX').total, 0);
  // 'a' is gone from the mailbox, but the archived reply still names it: a new reply to 'a' joins that one.
  put(store, 'INBOX', 3, { id: 'c', re: 'a' });
  assert.equal(store.listThreads('INBOX').threads[0].count, 2);
  // With every letter that named 'a' gone, nothing of the old conversation is left to tie to.
  store.pruneMissing('INBOX', []);
  store.pruneMissing('Archiv', []);
  put(store, 'INBOX', 4, { id: 'd', re: 'a' });
  assert.equal(store.listThreads('INBOX').threads[0].count, 1);
});

test('cleanId: brackets and spaces off, nothing for nothing or for something absurdly long', () => {
  assert.equal(cleanId(' <a@b.test> '), 'a@b.test');
  assert.equal(cleanId('a@b.test'), 'a@b.test');
  assert.equal(cleanId(''), '');
  assert.equal(cleanId(null), '');
  assert.equal(cleanId(`<${'x'.repeat(600)}>`), '');
});

const eml = ({ id, re, refs, cc, attach } = {}) => Buffer.from([
  'From: Ann <ann@x.test>', 'To: me@x.test', cc ? `Cc: ${cc}` : null, 'Subject: Hi',
  id ? `Message-ID: <${id}>` : null, re ? `In-Reply-To: <${re}>` : null, refs ? `References: ${refs.map((r) => `<${r}>`).join(' ')}` : null,
  'MIME-Version: 1.0',
  ...(attach
    ? ['Content-Type: multipart/mixed; boundary=b', '', '--b', 'Content-Type: text/plain', '', 'the words', '--b', 'Content-Type: application/pdf; name=a.pdf', 'Content-Disposition: attachment; filename=a.pdf', 'Content-Transfer-Encoding: base64', '', 'JVBERg==', '--b--']
    : ['Content-Type: text/plain', '', 'the words']),
  '',
].filter((l) => l !== null).join('\r\n'));

test('parseForIndex reads the reply headers, Cc, files and the text; garbage gives empties, never a throw', async () => {
  const out = await parseForIndex(eml({ id: 'c@x', re: 'b@x', refs: ['a@x', 'b@x'], cc: 'Bob <bob@x.test>', attach: true }));
  assert.equal(out.meta.messageId, '<c@x>');
  assert.equal(out.meta.inReplyTo, '<b@x>');
  assert.deepEqual(out.meta.references, ['<a@x>', '<b@x>']);
  assert.deepEqual(out.meta.cc, [{ name: 'Bob', address: 'bob@x.test' }]);
  assert.equal(out.meta.hasAttachments, true);
  assert.match(out.text, /the words/);
  const one = await parseForIndex(eml({ id: 'd@x', refs: ['a@x'] }));
  assert.deepEqual(one.meta.references, ['<a@x>']);
  assert.equal(one.meta.hasAttachments, false);
  const junk = await parseForIndex(Buffer.from([0xff, 0xfe, 0x00]));
  assert.deepEqual(junk.meta.references, []);
});

test('a mirror made before conversations is indexed from its own raw files, and no mail server exists to ask', async () => {
  // The database as the first release made it: no reply headers, no thread.
  const dir = tmp();
  const old = new DatabaseSync(path.join(dir, 'mirror.db'));
  old.exec(`CREATE TABLE folders (path TEXT PRIMARY KEY, uidvalidity INTEGER NOT NULL, last_uid INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE messages (id INTEGER PRIMARY KEY, folder TEXT NOT NULL, uid INTEGER NOT NULL, subject TEXT NOT NULL DEFAULT '', from_name TEXT NOT NULL DEFAULT '',
      from_addr TEXT NOT NULL DEFAULT '', to_json TEXT NOT NULL DEFAULT '[]', date TEXT, seen INTEGER NOT NULL DEFAULT 0, flagged INTEGER NOT NULL DEFAULT 0,
      size INTEGER NOT NULL DEFAULT 0, sha256 TEXT, UNIQUE (folder, uid));
    CREATE VIRTUAL TABLE msg_fts USING fts5(sender, subject, body, tokenize = 'unicode61 remove_diacritics 2');`);
  old.close();
  const store = openMirrorStore(dir);
  store.syncFolderState('INBOX', 10);
  store.setFolderMeta(FOLDERS);
  const raws = [eml({ id: 'a@x' }), eml({ id: 'b@x', re: 'a@x', refs: ['a@x'] }), eml({ id: 'z@x' })];
  raws.forEach((raw, i) => store.upsert('INBOX', { uid: i + 1, subject: 'Hi', from: [{ name: 'Ann', address: 'ann@x.test' }], to: [], sha256: store.putRaw(raw), bodyText: 'the words' }));
  store.upsert('INBOX', { uid: 9, subject: 'no raw file', from: [], to: [] });
  assert.equal(store.unindexedCount(), 4);
  assert.equal(await indexWaiting({ store, logger: quiet, batch: 2 }), 4);
  assert.equal(store.unindexedCount(), 0);
  assert.deepEqual(ids(store, 'INBOX'), [[9], [3], [1, 2]]);
  assert.equal(await indexWaiting({ store, logger: quiet }), 0); // nothing waits twice
  assert.equal(INDEX_VERSION, 4);
});

const htmlOnly = (html) => Buffer.from(['From: Shop <shop@x.test>', 'To: me@x.test', 'Subject: Receipt', 'Message-ID: <r@x>', 'MIME-Version: 1.0', 'Content-Type: text/html; charset=utf-8', '', html].join('\r\n'));
const RECEIPT = '<html><head><title>Not this</title><style>h1{color:red}</style></head><body><!-- nor this --><h1>Thanks for your order</h1><table><tr><th>Item</th><td>Felt &amp; nails &pound;12 &#8212; paid&nbsp;in full</td></tr></table><script>alert(1)</script></body></html>';

test('an HTML-only letter is indexed in the case it was written in, without its head, styles, scripts or comments', async () => {
  const { text } = await parseForIndex(htmlOnly(RECEIPT));
  assert.equal(text, 'Thanks for your order Item Felt & nails £12 — paid in full');
});

const plainOnly = (text) => Buffer.from(['From: Shop <shop@x.test>', 'To: me@x.test', 'Subject: Hi', 'Message-ID: <p@x>', 'MIME-Version: 1.0', 'Content-Type: text/plain; charset=utf-8', '', text].join('\r\n'));

test('HTML tags a sender left in the plain part, or sent escaped in the HTML one, are not among the letter\'s words', async () => {
  assert.equal((await parseForIndex(plainOnly('<p>Hello</p>\r\n<p>See you&nbsp;at <b>nine</b>.<br/>Dana &amp; Marco</p>'))).text, 'Hello See you at nine . Dana & Marco');
  assert.equal((await parseForIndex(plainOnly('<!DOCTYPE html><html><head><style>p{color:red}</style></head><body><div class="x">Hello</div></body></html>'))).text, 'Hello');
  assert.equal((await parseForIndex(htmlOnly('<html><body><div>&lt;p&gt;Hello&lt;/p&gt;</div></body></html>'))).text, 'Hello');
});

test('wordsOf: plain text that only looks a little like markup is left exactly as it was', () => {
  for (const plain of ['See <https://example.com/a?b=1&amp;c=2> or write to Dana <dana@x.test>', 'if a < b and b > c then &amp; stays', 'a <placeholder> and an <unclosed p', '']) {
    assert.equal(wordsOf(plain), plain);
  }
  assert.equal(wordsOf('Link <https://example.com> kept<br>and <a href="https://x.test">this</a> read'), 'Link <https://example.com> kept and this read');
  assert.equal(wordsOf('kept <p>one</p><style>p{} never closed'), 'kept one');
  const started = Date.now();
  wordsOf('<p>' + '<style>'.repeat(200_000));
  wordsOf('<p>' + '<p '.repeat(300_000));
  assert.ok(Date.now() - started < 2000);
});

test('textOfHtml: unknown entities stay, absurd code points become a space, unclosed pieces end the text and cost one pass', () => {
  assert.equal(textOfHtml('a &bogus; b &#0; c &#x41; d'), 'a &bogus; b c A d');
  assert.equal(textOfHtml('kept <style>p{} never closed'), 'kept');
  assert.equal(textOfHtml('kept <!-- never closed'), 'kept');
  assert.equal(textOfHtml('<header>Masthead</header> words <b'), 'Masthead words');
  assert.equal(textOfHtml(null), '');
  const t0 = Date.now();
  textOfHtml('<style '.repeat(200_000) + '<!-- '.repeat(100_000));
  assert.ok(Date.now() - t0 < 1500, `took ${Date.now() - t0} ms`);
});

test('a letter that has its own plain text is indexed from that, not from its HTML', async () => {
  const both = Buffer.from(['From: a@x.test', 'Subject: Both', 'MIME-Version: 1.0', 'Content-Type: multipart/alternative; boundary="b"', '', '--b', 'Content-Type: text/plain', '', 'the plain words', '--b', 'Content-Type: text/html', '', '<h1>the html words</h1>', '--b--', ''].join('\r\n'));
  assert.equal((await parseForIndex(both)).text, 'the plain words');
});

test('a row indexed at an older version has its words written again from its raw file, and is found by them', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mg-reindex-'));
  const store = openMirrorStore(dir);
  store.syncFolderState('INBOX', 10);
  store.setFolderMeta(FOLDERS);
  const meta = (await parseForIndex(htmlOnly(RECEIPT))).meta;
  store.upsert('INBOX', { uid: 1, subject: 'Receipt', from: [{ name: 'Shop', address: 'shop@x.test' }], to: [], sha256: store.putRaw(htmlOnly(RECEIPT)), bodyText: 'THANKS FOR YOUR ORDER old words', meta });
  store.upsert('INBOX', { uid: 2, subject: 'No file', from: [], to: [], bodyText: 'kept as it was', meta });
  assert.equal(store.unindexedCount(), 0);
  const db = new DatabaseSync(path.join(dir, fs.readdirSync(dir).find((f) => f.endsWith('.db') || f.endsWith('.sqlite'))));
  db.exec('UPDATE messages SET indexed_v = 2');
  db.close();
  assert.equal(store.unindexedCount(), 2);
  assert.equal(await indexWaiting({ store, logger: quiet }), 2);
  assert.equal(store.snippets('INBOX', [1]).get(1).snippet, 'Thanks for your order Item Felt & nails £12 — paid in full');
  // A row with no raw file keeps the words it had.
  assert.equal(store.snippets('INBOX', [2]).get(2).snippet, 'kept as it was');
  assert.equal(store.search('nails', { folder: 'INBOX' }).total, 1);
  assert.equal(store.search('old', { folder: 'INBOX' }).total, 0);
  store.close?.();
});

// ── the routes ──
const OWNER = 'owner-123';
const config = { ownerUserId: OWNER, baseGeekUrl: 'http://basegeek.test', publicOrigin: 'https://mail.clintgeek.com', allowedOrigins: ['https://mail.clintgeek.com'], staticDir: '' };
const as = (id) => (req, res, next) => { if (!id) return res.status(401).json({ error: 'no_session' }); req.user = { id }; return next(); };
const mailbox = new Proxy({}, { get: () => undefined });
function build({ ready = true, user = OWNER, on = true } = {}) {
  const store = mirror();
  put(store, 'INBOX', 1, { id: 'a', subject: 'Trip' });
  put(store, 'Sent', 7, { id: 'b', re: 'a', subject: 'Re: Trip' });
  const app = createApp({ mailbox, config, logger: quiet, authGated: as(user), authSession: as(user), triage: null, threads: on ? { store, isReady: () => ready } : null });
  return { app, store };
}

test('routes: a folder as conversations, and one conversation, for the owner', async () => {
  const { app } = build();
  const features = await request(app).get('/api/features');
  assert.deepEqual(features.body, { threads: true });
  const list = await request(app).get('/api/folders/INBOX/threads');
  assert.equal(list.status, 200);
  assert.equal(list.headers['cache-control'], 'no-store');
  assert.equal(list.body.total, 1);
  assert.equal(list.body.uidValidity, '10');
  assert.deepEqual([list.body.threads[0].count, list.body.threads[0].uids], [2, [1]]);
  const one = await request(app).get(`/api/threads/${encodeURIComponent(list.body.threads[0].id)}?folder=INBOX`);
  assert.equal(one.status, 200);
  assert.deepEqual(one.body.messages.map((m) => [m.folder, m.uid, m.uidValidity]), [['INBOX', 1, '10'], ['Sent', 7, '11']]);
});

test('routes: off → 404 and features says so; not ready → 503; unknown → 404; no folder → 400; strangers never reach the index', async () => {
  const off = build({ on: false }).app;
  assert.deepEqual((await request(off).get('/api/features')).body, { threads: false });
  assert.equal((await request(off).get('/api/folders/INBOX/threads')).status, 404);
  assert.equal((await request(off).get('/api/threads/m:a?folder=INBOX')).body.error, 'threads_off');
  const wait = build({ ready: false }).app;
  assert.equal((await request(wait).get('/api/folders/INBOX/threads')).status, 503);
  assert.equal((await request(wait).get('/api/threads/m:a?folder=INBOX')).body.error, 'threads_not_ready');
  const { app } = build();
  assert.equal((await request(app).get('/api/threads/m:nope?folder=INBOX')).status, 404);
  assert.equal((await request(app).get('/api/threads/m:a')).status, 400);
  assert.equal((await request(build({ user: null }).app).get('/api/folders/INBOX/threads')).status, 401);
  assert.equal((await request(build({ user: 'someone-else' }).app).get('/api/folders/INBOX/threads')).status, 403);
  assert.equal((await request(build({ user: 'someone-else' }).app).get('/api/threads/m:a?folder=INBOX')).status, 403);
});

test('THREADS: on needs the mirror; anything but on or off refuses to start', () => {
  assert.equal(loadThreadsConfig({}, null), false);
  assert.equal(loadThreadsConfig({ THREADS: 'off' }, { dir: '/x' }), false);
  assert.equal(loadThreadsConfig({ THREADS: ' On ' }, { dir: '/x' }), true);
  assert.throws(() => loadThreadsConfig({ THREADS: 'on' }, null), ConfigError);
  assert.throws(() => loadThreadsConfig({ THREADS: 'yes' }, { dir: '/x' }), ConfigError);
});

// People offered while an address is typed (READING_SPEC R3). A real mirror store, made-up people.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { openMirrorStore, isPersonAddress } from '../src/mirrorStore.js';
import { createApp } from '../src/app.js';

const quiet = { error() {}, warn() {}, info() {} };
const OWNER = 'owner-123';
const config = { ownerUserId: OWNER, baseGeekUrl: 'http://basegeek.test', publicOrigin: 'https://mail.clintgeek.com', allowedOrigins: ['https://mail.clintgeek.com'], staticDir: '' };
const as = (id) => (req, res, next) => { if (!id) return res.status(401).json({ error: 'no_session' }); req.user = { id }; return next(); };
const FOLDERS = [
  { path: 'INBOX', name: 'INBOX', specialUse: '\\Inbox' },
  { path: 'Sent', name: 'Sent', specialUse: '\\Sent' },
  { path: 'Archiv', name: 'Archiv', specialUse: '\\Archive' },
  { path: 'Papierkorb', name: 'Papierkorb', specialUse: '\\Trash' },
  { path: 'Spam', name: 'Spam', specialUse: '\\Junk' },
  { path: 'Lists', name: 'Lists', specialUse: null },
];
const NOW = Date.parse('2026-12-27T00:00:00Z');
const daysAgo = (n) => new Date(NOW - n * 86400000).toISOString();
function mirror() {
  const store = openMirrorStore(fs.mkdtempSync(path.join(os.tmpdir(), 'people-')));
  FOLDERS.forEach((f, i) => store.syncFolderState(f.path, 10 + i));
  store.setFolderMeta(FOLDERS);
  let uid = 0;
  const got = (folder, name, address, days = 1) => store.upsert(folder, { uid: ++uid, subject: 's', from: [{ name, address }], to: [{ name: '', address: 'me@x.test' }], date: daysAgo(days), bodyText: 'b' });
  const sent = (to, { cc = [], days = 1 } = {}) => store.upsert('Sent', { uid: ++uid, subject: 's', from: [{ name: 'Me', address: 'me@x.test' }], to, date: daysAgo(days), bodyText: 'b',
    meta: { messageId: `<s${uid}@x>`, inReplyTo: '', references: [], cc, hasAttachments: false } });
  return { store, got, sent };
}
const find = (store, text) => store.correspondents(text, { now: NOW }).map((p) => p.address);

test('people you have written to come before people who only wrote to you', () => {
  const { store, got, sent } = mirror();
  for (let i = 0; i < 9; i += 1) got('INBOX', 'Anna Loud', 'anna.loud@x.test');
  sent([{ name: 'Annika Quiet', address: 'annika@x.test' }]);
  store.rebuildCorrespondents();
  assert.deepEqual(find(store, 'an'), ['annika@x.test', 'anna.loud@x.test']);
});

test('among those written to: often and lately beats seldom or long ago', () => {
  const { store, sent } = mirror();
  sent([{ name: 'Bo Old', address: 'bo.old@x.test' }], { days: 900 });
  sent([{ name: 'Bo Old', address: 'bo.old@x.test' }], { days: 900 });
  sent([{ name: 'Bo New', address: 'bo.new@x.test' }], { days: 2 });
  for (let i = 0; i < 5; i += 1) sent([{ name: 'Bo Often', address: 'bo.often@x.test' }], { days: 10 });
  store.rebuildCorrespondents();
  assert.deepEqual(find(store, 'bo'), ['bo.often@x.test', 'bo.new@x.test', 'bo.old@x.test']);
});

test('Cc of a sent letter counts as written to', () => {
  const { store, sent } = mirror();
  sent([{ name: 'Dee', address: 'dee@x.test' }], { cc: [{ name: 'Carla Copy', address: 'carla@x.test' }] });
  store.rebuildCorrespondents();
  assert.deepEqual(find(store, 'carla'), ['carla@x.test']);
  assert.deepEqual(store.correspondents('carla', { now: NOW }), [{ name: 'Carla Copy', address: 'carla@x.test' }]);
});

test('a sender seen only in Spam, Trash or another folder is never offered; one also in the Inbox is', () => {
  const { store, got } = mirror();
  got('Spam', 'Zed Spammer', 'zed@spam.test');
  got('Papierkorb', 'Zoe Binned', 'zoe@bin.test');
  got('Lists', 'Zack List', 'zack@list.test');
  got('Archiv', 'Zara Filed', 'zara@x.test');
  got('Spam', 'Zeno Both', 'zeno@x.test');
  got('INBOX', 'Zeno Both', 'zeno@x.test');
  store.rebuildCorrespondents();
  assert.deepEqual(find(store, 'z').sort(), ['zara@x.test', 'zeno@x.test']);
});

test('machines are left out: no-reply, noreply, donotreply, bounce, mailer-daemon', () => {
  const { store, got, sent } = mirror();
  for (const a of ['no-reply@shop.test', 'noreply@shop.test', 'donotreply@shop.test', 'bounce-123@shop.test', 'MAILER-DAEMON@shop.test', 'not an address', '']) got('INBOX', 'Shop', a);
  sent([{ name: 'Shop', address: 'do-not-reply@shop.test' }]);
  got('INBOX', 'Shop Person', 'sam@shop.test');
  store.rebuildCorrespondents();
  assert.deepEqual(find(store, 'shop'), ['sam@shop.test']);
  assert.deepEqual([isPersonAddress('a@b.test'), isPersonAddress('a@b'), isPersonAddress('a b@c.test'), isPersonAddress('noreply@b.test')], [true, false, false, false]);
});

test('matching: the start of any word of the name or of the address, in any case; never the middle of a word', () => {
  const { store, got } = mirror();
  got('INBOX', 'Mary Ann O\'Brien', 'mob@firm-example.test');
  store.rebuildCorrespondents();
  for (const text of ['mar', 'ANN', 'bri', 'mob', 'firm', 'example', 'Mary A']) assert.deepEqual(find(store, text), ['mob@firm-example.test'], text);
  for (const text of ['ary', 'rien', 'xample', '', '   ']) assert.deepEqual(find(store, text), [], text);
});

test('at most 8; the name is the one most recently written; the same address in two cases is one person', () => {
  const { store, got } = mirror();
  for (let i = 0; i < 12; i += 1) got('INBOX', `Pat ${i}`, `pat${i}@x.test`, i + 1);
  got('INBOX', 'Old Name', 'Quinn@x.test', 50);
  got('INBOX', 'Quinn Now', 'quinn@x.test', 2);
  got('INBOX', '', 'quinn@x.test', 1);
  store.rebuildCorrespondents();
  assert.equal(find(store, 'pat').length, 8);
  assert.equal(find(store, 'pat')[0], 'pat0@x.test'); // the most recent first
  assert.deepEqual(store.correspondents('quinn', { now: NOW }), [{ name: 'Quinn Now', address: 'quinn@x.test' }]);
});

test('rebuilding follows the mail: a person whose only letter is gone is no longer offered', () => {
  const { store, got } = mirror();
  got('INBOX', 'Gone Soon', 'gone@x.test');
  assert.equal(store.rebuildCorrespondents(), 1);
  store.pruneMissing('INBOX', []);
  assert.equal(store.rebuildCorrespondents(), 0);
  assert.deepEqual(find(store, 'gone'), []);
});

function build({ user = OWNER, withMirror = true } = {}) {
  const m = mirror();
  m.sent([{ name: 'Annika Quiet', address: 'annika@x.test' }]);
  m.store.rebuildCorrespondents();
  const app = createApp({ mailbox: {}, config, logger: quiet, authGated: as(user), authSession: as(user), triage: null, mirror: withMirror ? { store: m.store, isReady: () => true } : null });
  return app;
}

test('route: the owner gets matches; no mirror or no text gives none; strangers get nothing', async () => {
  const r = await request(build()).get('/api/correspondents').query({ q: 'ann' });
  assert.equal(r.status, 200);
  assert.equal(r.headers['cache-control'], 'no-store');
  assert.deepEqual(r.body, { people: [{ name: 'Annika Quiet', address: 'annika@x.test' }] });
  assert.deepEqual((await request(build()).get('/api/correspondents')).body, { people: [] });
  assert.deepEqual((await request(build()).get('/api/correspondents?q=a&q=b')).body, { people: [] });
  assert.deepEqual((await request(build({ withMirror: false })).get('/api/correspondents').query({ q: 'ann' })).body, { people: [] });
  assert.equal((await request(build({ user: null })).get('/api/correspondents').query({ q: 'ann' })).status, 401);
  assert.equal((await request(build({ user: 'someone-else' })).get('/api/correspondents').query({ q: 'ann' })).status, 403);
});

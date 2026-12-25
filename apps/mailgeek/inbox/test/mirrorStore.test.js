import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openMirrorStore } from '../src/mirrorStore.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'mirror-'));
// A permissive umask, so the mode checks below prove the code sets modes itself.
process.umask(0o022);
const msg = (uid, over = {}) => ({
  uid,
  subject: `Subject ${uid}`,
  from: [{ name: 'Ann Example', address: 'ann@example.test' }],
  to: [{ name: '', address: 'me@example.test' }],
  date: new Date(Date.UTC(2026, 0, uid)).toISOString(),
  bodyText: `body of message ${uid}`,
  ...over,
});
// The FTS expressions these tests use are fixed literals, standing in for ftsQuery.js output.
const term = (s) => `"${s}"`;

test('files are private: directory 700, database 600', () => {
  const dir = tmp();
  const s = openMirrorStore(path.join(dir, 'data'));
  s.syncFolderState('INBOX', 1);
  s.upsert('INBOX', msg(1));
  assert.equal(fs.statSync(path.join(dir, 'data')).mode & 0o777, 0o700);
  for (const f of fs.readdirSync(path.join(dir, 'data')).filter((f) => f.startsWith('mirror.db'))) {
    assert.equal(fs.statSync(path.join(dir, 'data', f)).mode & 0o777, 0o600, f);
  }
  s.close();
});

test('upsert indexes sender, subject and body; search finds each, newest first', () => {
  const s = openMirrorStore(tmp());
  s.syncFolderState('INBOX', 7);
  s.upsert('INBOX', msg(1, { subject: 'Amazon order shipped' }));
  s.upsert('INBOX', msg(2, { bodyText: 'your amazon receipt' }));
  s.upsert('INBOX', msg(3, { from: [{ name: 'Amazon', address: 'ship@amazon.test' }] }));
  s.upsert('INBOX', msg(4));
  const r = s.search(term('amazon'));
  assert.equal(r.total, 3);
  assert.deepEqual(r.messages.map((m) => m.uid), [3, 2, 1]);
  assert.equal(s.getFolder('INBOX').lastUid, 4);
  s.close();
});

test('re-upserting a UID replaces its search text instead of adding a second row', () => {
  const s = openMirrorStore(tmp());
  s.syncFolderState('INBOX', 7);
  s.upsert('INBOX', msg(1, { subject: 'old words' }));
  s.upsert('INBOX', msg(1, { subject: 'new words' }));
  assert.equal(s.search(term('old')).total, 0);
  assert.equal(s.search(term('new')).total, 1);
  assert.equal(s.countFolder('INBOX'), 1);
  s.close();
});

test('UIDVALIDITY change drops the folder and restarts from UID 0', () => {
  const s = openMirrorStore(tmp());
  assert.deepEqual(s.syncFolderState('INBOX', 100), { reset: false });
  s.upsert('INBOX', msg(5, { subject: 'stale mapping' }));
  s.syncFolderState('Archive', 9);
  s.upsert('Archive', msg(5, { subject: 'stale mapping elsewhere' }));
  assert.deepEqual(s.syncFolderState('INBOX', 100), { reset: false });
  assert.deepEqual(s.syncFolderState('INBOX', 101), { reset: true });
  assert.equal(s.countFolder('INBOX'), 0);
  assert.equal(s.getFolder('INBOX').lastUid, 0);
  // the old row is gone from search too, and the other folder is untouched
  const r = s.search(term('stale'));
  assert.deepEqual(r.messages.map((m) => m.folder), ['Archive']);
  s.close();
});

test('UIDVALIDITY must be a positive integer', () => {
  const s = openMirrorStore(tmp());
  for (const bad of [0, -1, 1.5, 'x', null]) assert.throws(() => s.syncFolderState('INBOX', bad), TypeError);
  s.close();
});

test('pruneMissing removes rows the server no longer has, and their search text', () => {
  const s = openMirrorStore(tmp());
  s.syncFolderState('INBOX', 1);
  for (const u of [1, 2, 3]) s.upsert('INBOX', msg(u, { subject: `word${u}` }));
  assert.equal(s.pruneMissing('INBOX', [1, 3]), 1);
  assert.equal(s.search(term('word2')).total, 0);
  assert.equal(s.countFolder('INBOX'), 2);
  s.close();
});

test('search can be limited to one folder, caps at 100 and reports truncation', () => {
  const s = openMirrorStore(tmp());
  s.syncFolderState('INBOX', 1);
  s.syncFolderState('Sent', 2);
  for (let u = 1; u <= 120; u += 1) s.upsert('INBOX', msg(u, { subject: 'common' }));
  s.upsert('Sent', msg(1, { subject: 'common' }));
  const all = s.search(term('common'), { limit: 500 });
  assert.equal(all.total, 121);
  assert.equal(all.messages.length, 100);
  assert.equal(all.truncated, true);
  assert.equal(s.search(term('common'), { folder: 'Sent' }).total, 1);
  assert.deepEqual(s.search(null), { total: 0, truncated: false, messages: [] });
  s.close();
});

test('accents fold: café finds cafe and CAFÉ', () => {
  const s = openMirrorStore(tmp());
  s.syncFolderState('INBOX', 1);
  s.upsert('INBOX', msg(1, { subject: 'cafe menu' }));
  s.upsert('INBOX', msg(2, { subject: 'CAFÉ HOURS' }));
  assert.equal(s.search(term('café')).total, 2);
  s.close();
});

test('upsert refuses a folder that was never initialised and a bad uid', () => {
  const s = openMirrorStore(tmp());
  assert.throws(() => s.upsert('INBOX', msg(1)), /not initialised/);
  s.syncFolderState('INBOX', 1);
  assert.throws(() => s.upsert('INBOX', msg(0)), TypeError);
  s.close();
});

test('raw messages are stored by SHA-256, mode 600, and read back; bad hashes are refused', () => {
  const dir = tmp();
  const s = openMirrorStore(dir);
  const buf = Buffer.from('From: a@b.test\r\nSubject: hi\r\n\r\nbody\r\n');
  const sha = s.putRaw(buf);
  assert.match(sha, /^[0-9a-f]{64}$/);
  assert.equal(s.putRaw(buf), sha);
  const file = path.join(dir, 'eml', sha.slice(0, 2), `${sha}.eml`);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(s.getRaw(sha), buf);
  assert.equal(fs.statSync(path.dirname(file)).mode & 0o777, 0o700);
  assert.equal(fs.statSync(path.join(dir, 'eml')).mode & 0o777, 0o700);
  // a path-shaped "hash" must not read a file outside the store, even one that exists
  const name = `planted-${process.pid}-${Date.now()}`;
  const planted = path.join(path.dirname(dir), `${name}.eml`);
  fs.writeFileSync(planted, 'outside');
  try {
    assert.equal(s.getRaw(`../${name}`), null);
  } finally {
    fs.rmSync(planted, { force: true });
  }
  assert.equal(s.getRaw('../../etc/passwd'), null);
  assert.equal(s.getRaw('a'.repeat(64)), null);
  s.close();
});

test('the index survives a reopen', () => {
  const dir = tmp();
  let s = openMirrorStore(dir);
  s.syncFolderState('INBOX', 3);
  s.upsert('INBOX', msg(9, { subject: 'persisted' }));
  s.close();
  s = openMirrorStore(dir);
  assert.equal(s.search(term('persisted')).total, 1);
  assert.equal(s.getFolder('INBOX').uidvalidity, 3);
  s.close();
});

// Mirror sync worker: a fake IMAP server in memory, a real store on a temp dir.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openMirrorStore } from '../src/mirrorStore.js';
import { createMirrorSync, extractText, pickFolders, BATCH } from '../src/mirrorSync.js';

const quiet = { info() {}, warn() {} };

function eml(uid, { from = 'Ann Example <ann@example.com>', subject = `Message ${uid}`, body = `body text ${uid}`, html = false } = {}) {
  const type = html ? 'text/html' : 'text/plain';
  return Buffer.from(
    `From: ${from}\r\nTo: Chef <chef@example.com>\r\nSubject: ${subject}\r\n`
    + `Date: ${new Date(Date.UTC(2026, 11, 1, 0, uid)).toUTCString()}\r\nMessage-ID: <m${uid}@example.com>\r\n`
    + `MIME-Version: 1.0\r\nContent-Type: ${type}; charset=utf-8\r\n\r\n${body}\r\n`,
  );
}

function fakeServer() {
  const folders = new Map();
  const log = { locks: [], sourceFetches: [], failOn: null };
  const addFolder = (p, specialUse = null, uidValidity = 1) => folders.set(p, { specialUse, uidValidity, msgs: new Map() });
  const addMsg = (p, uid, opts = {}, flags = []) => folders.get(p).msgs.set(uid, { source: eml(uid, opts), flags: new Set(flags), opts });

  const createClient = () => {
    let mailbox = null;
    let current = null;
    return {
      usable: true,
      on() {},
      async connect() {},
      async logout() { this.usable = false; },
      async list() {
        return [...folders.entries()].map(([p, f]) => ({ path: p, specialUse: f.specialUse, flags: new Set() }));
      },
      async getMailboxLock(p, opts) {
        if (log.failOn === p) throw new Error('boom');
        const f = folders.get(p);
        log.locks.push({ path: p, readOnly: opts?.readOnly });
        current = f;
        mailbox = { path: p, uidValidity: BigInt(f.uidValidity), exists: f.msgs.size };
        return { release() { current = null; } };
      },
      get mailbox() { return mailbox; },
      async search(q, opts) {
        assert.deepEqual(q, { all: true });
        assert.equal(opts.uid, true);
        return [...current.msgs.keys()];
      },
      async *fetch(range, query, opts) {
        assert.equal(opts.uid, true, 'fetches must be by UID');
        const uids = String(range).split(',').map(Number);
        if (query.source) log.sourceFetches.push(uids);
        for (const uid of uids) {
          const m = current.msgs.get(uid);
          if (!m) continue;
          const out = { uid, flags: new Set(m.flags) };
          if (query.envelope) {
            out.envelope = { subject: m.opts.subject || `Message ${uid}`, from: [{ name: 'Ann Example', address: 'ann@example.com' }], to: [], date: new Date(Date.UTC(2026, 11, 1, 0, uid)) };
            out.size = m.source.length;
          }
          if (query.source) out.source = m.source;
          yield out;
        }
      },
    };
  };
  return { folders, log, addFolder, addMsg, createClient };
}

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mirror-sync-'));
  const store = openMirrorStore(path.join(dir, 'data'));
  const srv = fakeServer();
  srv.addFolder('INBOX');
  srv.addFolder('Sent', '\\Sent');
  const sync = createMirrorSync({ imap: {}, store, logger: quiet, createClient: srv.createClient });
  return { dir, store, srv, sync, done: () => { store.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

test('first pass mirrors every message: raw bytes, headers and searchable text, read-only', async () => {
  const t = setup();
  try {
    t.srv.addMsg('INBOX', 1, { body: 'quarterly invoice attached' });
    t.srv.addMsg('INBOX', 2, { subject: 'Lunch plans' });
    t.srv.addMsg('Sent', 7, { body: 'reply about the invoice' });
    const res = await t.sync.sync();
    assert.deepEqual(res.map((r) => [r.folder, r.added]), [['INBOX', 2], ['Sent', 1]]);
    assert.ok(t.srv.log.locks.every((l) => l.readOnly === true), 'every lock is EXAMINE');
    assert.equal(t.store.countFolder('INBOX'), 2);
    const hit = t.store.search('"invoice"');
    assert.equal(hit.total, 2);
    const sha = t.store.search('"quarterly"').messages[0];
    assert.equal(sha.uid, 1);
    assert.equal(t.store.getFolder('INBOX').uidvalidity, 1);
    assert.equal(t.sync.status().last.ok, true);
  } finally { t.done(); }
});

test('raw message is kept by hash and matches the server bytes', async () => {
  const t = setup();
  try {
    t.srv.addMsg('INBOX', 3);
    await t.sync.sync();
    const crypto = await import('node:crypto');
    const sha = crypto.createHash('sha256').update(t.srv.folders.get('INBOX').msgs.get(3).source).digest('hex');
    assert.deepEqual(t.store.getRaw(sha), t.srv.folders.get('INBOX').msgs.get(3).source);
  } finally { t.done(); }
});

test('second pass fetches no bodies when nothing is new', async () => {
  const t = setup();
  try {
    t.srv.addMsg('INBOX', 1);
    await t.sync.sync();
    t.srv.log.sourceFetches.length = 0;
    const res = await t.sync.sync();
    assert.equal(t.srv.log.sourceFetches.length, 0);
    assert.equal(res[0].added, 0);
  } finally { t.done(); }
});

test('backfill is newest first, in batches', async () => {
  const t = setup();
  try {
    for (let uid = 1; uid <= BATCH + 5; uid += 1) t.srv.addMsg('INBOX', uid);
    await t.sync.sync();
    const [first, second] = t.srv.log.sourceFetches;
    assert.equal(first.length, BATCH);
    assert.equal(first[0], BATCH + 5);
    assert.deepEqual(second, [5, 4, 3, 2, 1]);
  } finally { t.done(); }
});

test('an interrupted backfill resumes: older mail below the newest held UID is still fetched', async () => {
  const t = setup();
  try {
    for (let uid = 1; uid <= 4; uid += 1) t.srv.addMsg('INBOX', uid);
    // A pass that stopped after the newest message: only UID 4 is held.
    t.store.syncFolderState('INBOX', 1);
    t.store.upsert('INBOX', { uid: 4, subject: 'Message 4', bodyText: 'x' });
    const res = await t.sync.sync();
    assert.equal(res[0].added, 3);
    assert.equal(t.store.countFolder('INBOX'), 4);
  } finally { t.done(); }
});

test('a message gone from the server is dropped from the mirror', async () => {
  const t = setup();
  try {
    t.srv.addMsg('INBOX', 1, { body: 'ephemeral words' });
    t.srv.addMsg('INBOX', 2);
    await t.sync.sync();
    t.srv.folders.get('INBOX').msgs.delete(1);
    const res = await t.sync.sync();
    assert.equal(res[0].removed, 1);
    assert.equal(t.store.search('"ephemeral"').total, 0);
  } finally { t.done(); }
});

test('an emptied folder drops every row', async () => {
  const t = setup();
  try {
    t.srv.addMsg('INBOX', 1);
    await t.sync.sync();
    t.srv.folders.get('INBOX').msgs.clear();
    await t.sync.sync();
    assert.equal(t.store.countFolder('INBOX'), 0);
  } finally { t.done(); }
});

test('UIDVALIDITY change drops the folder and refetches it under the new numbering', async () => {
  const t = setup();
  try {
    t.srv.addMsg('INBOX', 1, { body: 'old numbering' });
    t.srv.addMsg('Sent', 1, { body: 'sent stays' });
    await t.sync.sync();
    const inbox = t.srv.folders.get('INBOX');
    inbox.uidValidity = 2;
    inbox.msgs.clear();
    t.srv.addMsg('INBOX', 1, { body: 'new numbering' });
    const res = await t.sync.sync();
    assert.equal(res[0].reset, true);
    assert.equal(res[1].reset, false);
    assert.equal(t.store.search('"old"').total, 0);
    assert.equal(t.store.search('"new"').total, 1);
    assert.equal(t.store.search('"stays"').total, 1);
    assert.deepEqual(t.sync.status().last.resets, ['INBOX']);
  } finally { t.done(); }
});

test('flags changed on the server are refreshed', async () => {
  const t = setup();
  try {
    t.srv.addMsg('INBOX', 1, { body: 'flagme' });
    await t.sync.sync();
    assert.equal(t.store.search('"flagme"').messages[0].seen, false);
    t.srv.folders.get('INBOX').msgs.get(1).flags = new Set(['\\Seen', '\\Flagged']);
    await t.sync.sync();
    const m = t.store.search('"flagme"').messages[0];
    assert.equal(m.seen, true);
    assert.equal(m.flagged, true);
  } finally { t.done(); }
});

test('one failing folder does not stop the others and marks the pass not ok', async () => {
  const t = setup();
  try {
    t.srv.addMsg('Sent', 1);
    t.srv.log.failOn = 'INBOX';
    const res = await t.sync.sync();
    assert.equal(res[0].error, true);
    assert.equal(res[1].added, 1);
    assert.equal(t.sync.status().last.ok, false);
  } finally { t.done(); }
});

test('the worker never calls a write command on IONOS', async () => {
  const t = setup();
  try {
    const writes = ['messageFlagsAdd', 'messageFlagsRemove', 'messageFlagsSet', 'messageMove', 'messageCopy', 'messageDelete', 'append', 'mailboxCreate', 'mailboxDelete', 'expunge'];
    const base = t.srv.createClient;
    const called = [];
    const sync = createMirrorSync({
      imap: {}, store: t.store, logger: quiet,
      createClient: () => {
        const c = base();
        for (const w of writes) c[w] = () => { called.push(w); throw new Error('write'); };
        return c;
      },
    });
    t.srv.addMsg('INBOX', 1);
    await sync.sync();
    t.srv.folders.get('INBOX').msgs.delete(1);
    await sync.sync();
    assert.deepEqual(called, []);
  } finally { t.done(); }
});

test('pickFolders keeps INBOX and SPECIAL-USE folders, skips the rest and \\Noselect', () => {
  assert.deepEqual(pickFolders([
    { path: 'INBOX' },
    { path: 'Sent Items', specialUse: '\\Sent' },
    { path: 'Papierkorb', specialUse: '\\Trash' },
    { path: 'Projects' },
    { path: 'Archive', specialUse: '\\Archive', flags: new Set(['\\Noselect']) },
    { path: 'All', specialUse: '\\All' },
  ]), ['INBOX', 'Sent Items', 'Papierkorb']);
});

test('extractText reads plain and html-only mail, and returns empty on garbage', async () => {
  assert.match(await extractText(eml(1, { body: 'hello plain' })), /hello plain/);
  const html = await extractText(eml(2, { body: '<p>hello <b>html</b></p>', html: true }));
  assert.match(html, /hello/);
  assert.match(html, /html/);
  assert.doesNotMatch(html, /<b>/);
  assert.equal(typeof await extractText(Buffer.from([0xff, 0xfe, 0x00])), 'string');
});

test('isReady: false before a pass, true after a full one, false again when the folder fails', async () => {
  const t = setup();
  try {
    t.srv.addMsg('INBOX', 1);
    assert.equal(t.sync.isReady('INBOX'), false);
    await t.sync.sync();
    assert.equal(t.sync.isReady('INBOX'), true);
    assert.equal(t.sync.isReady('Sent'), true);
    t.srv.log.failOn = 'INBOX';
    await t.sync.sync();
    assert.equal(t.sync.isReady('INBOX'), false);
    assert.equal(t.sync.isReady('Sent'), true);
  } finally { t.done(); }
});

test('isReady stays false when a backfill is stopped part-way', async () => {
  const t = setup();
  try {
    for (let uid = 1; uid <= BATCH * 2; uid += 1) t.srv.addMsg('INBOX', uid);
    let stopping;
    const sync = createMirrorSync({
      imap: {}, store: t.store, logger: quiet, createClient: t.srv.createClient,
      extractText: async () => { if (!stopping) stopping = sync.stop(); return ''; },
      setInterval: () => 0, clearInterval: () => {},
    });
    sync.start();
    await new Promise((r) => setTimeout(r, 50));
    await stopping;
    assert.ok(t.store.countFolder('INBOX') < BATCH * 2);
    assert.equal(sync.isReady('INBOX'), false);
  } finally { t.done(); }
});

test('syncFresh during a pass waits for it and then runs a new pass (a plain sync() would just join it)', async () => {
  const t = setup();
  try {
    const inboxPasses = () => t.srv.log.locks.filter((l) => l.path === 'INBOX').length;
    const a = t.sync.sync();
    const b = t.sync.sync();
    await Promise.all([a, b]);
    assert.equal(inboxPasses(), 1, 'baseline: sync() during a pass joins it');

    t.srv.addMsg('INBOX', 1);
    const running = t.sync.sync();
    t.srv.addMsg('INBOX', 2); // a write lands after the running pass started
    const fresh = t.sync.syncFresh();
    await Promise.all([running, fresh]);
    assert.equal(inboxPasses(), 3, 'syncFresh ran its own pass after the one in flight');
    assert.deepEqual([...t.store.knownUids('INBOX')].map(Number).sort((x, y) => x - y), [1, 2]);
  } finally { t.done(); }
});

test('syncFresh after stop() runs nothing', async () => {
  const t = setup();
  try {
    t.sync.start();
    await t.sync.stop();
    const before = t.srv.log.locks.length;
    assert.deepEqual(await t.sync.syncFresh(), []);
    assert.equal(t.srv.log.locks.length, before);
  } finally { t.done(); }
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadConfig, readSecretFile, ConfigError } from '../src/config.js';
import { createImapMailbox, sortFolders, summarize, cleanQuery, SEARCH_LIMIT, QUERY_MAX } from '../src/mailbox.js';

const base = { MAILGEEK_OWNER_USER_ID: 'owner-1', IMAP_USER: 'clint@clintgeek.com', IMAP_PASS_FILE: '/x' };
const readSecret = () => 'not-a-real-password';

test('config refuses to start without the owner pin', () => {
  assert.throws(() => loadConfig({ ...base, MAILGEEK_OWNER_USER_ID: '' }, { readSecret }), ConfigError);
  assert.throws(() => loadConfig({ ...base, MAILGEEK_OWNER_USER_ID: '   ' }, { readSecret }), ConfigError);
  assert.throws(() => loadConfig({ ...base, IMAP_USER: '' }, { readSecret }), ConfigError);
  const c = loadConfig(base, { readSecret });
  assert.equal(c.ownerUserId, 'owner-1');
  assert.equal(c.imap.host, 'imap.ionos.com');
  assert.equal(c.imap.secure, true);
  assert.equal(c.host, '127.0.0.1');
});

test('password file must exist, be non-empty and mode 600; its value never appears in errors', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inbox-'));
  const f = path.join(dir, 'pass');
  assert.throws(() => readSecretFile(f, 'IMAP password'), /missing/);
  fs.writeFileSync(f, 'hunter2-secret\n', { mode: 0o644 });
  fs.chmodSync(f, 0o644);
  assert.throws(() => readSecretFile(f, 'IMAP password'), (e) => /mode 600/.test(e.message) && !/hunter2/.test(e.message));
  fs.chmodSync(f, 0o600);
  assert.equal(readSecretFile(f, 'IMAP password'), 'hunter2-secret');
  fs.writeFileSync(f, '\n');
  assert.throws(() => readSecretFile(f, 'IMAP password'), /empty/);
  fs.rmSync(dir, { recursive: true });
});

test('folders sort Inbox first, then special-use, then by name; summaries read flags', () => {
  const out = sortFolders([
    { path: 'Zed', specialUse: null }, { path: 'Trash', specialUse: '\\Trash' },
    { path: 'Sent', specialUse: '\\Sent' }, { path: 'INBOX', specialUse: '\\Inbox' }, { path: 'Alpha', specialUse: null },
  ]).map((f) => f.path);
  assert.deepEqual(out, ['INBOX', 'Sent', 'Trash', 'Alpha', 'Zed']);
  const s = summarize({ uid: 3, flags: new Set(['\\Seen']), envelope: { subject: 'S', from: [{ name: 'A', address: 'a@b' }], date: new Date('2026-12-24T00:00:00Z') } });
  assert.equal(s.seen, true);
  assert.equal(s.flagged, false);
  assert.equal(s.date, '2026-12-24T00:00:00.000Z');
});

/** Minimal ImapFlow stand-in: enough surface for the mailbox module. */
function fakeImap({ exists = 0, failConnect = false } = {}) {
  const log = [];
  const handlers = {};
  const client = {
    usable: false,
    mailbox: { exists },
    log,
    on(ev, fn) { handlers[ev] = fn; },
    emit(ev) { handlers[ev]?.(); },
    async connect() { log.push('connect'); if (failConnect) throw new Error('nope'); client.usable = true; },
    async getMailboxLock(p, opts) { log.push(['lock', p, opts.readOnly]); return { release() { log.push('release'); } }; },
    async *fetch(range) {
      log.push(['fetch', range]);
      const [lo, hi] = range.split(':').map(Number);
      for (let i = lo; i <= hi; i++) yield { uid: 100 + i, envelope: { subject: `m${i}` }, flags: new Set() };
    },
    async fetchOne(uid) { log.push(['fetchOne', uid]); return uid === '5' ? { source: Buffer.from('x'), flags: new Set(['\\Flagged']) } : false; },
    async messageFlagsAdd(uid, flags) { log.push(['add', uid, flags]); },
    async messageFlagsRemove(uid, flags) { log.push(['remove', uid, flags]); },
    async logout() { log.push('logout'); },
  };
  return client;
}

const imapCfg = { host: 'h', port: 993, secure: true, user: 'u', pass: 'p' };

test('listMessages pages newest first and clamps page size', async () => {
  const c = fakeImap({ exists: 120 });
  const mb = createImapMailbox(imapCfg, { createClient: () => c, logger: { warn() {} } });
  const p1 = await mb.listMessages('INBOX', { page: 1, pageSize: 50 });
  assert.deepEqual(c.log.find((x) => x[0] === 'fetch'), ['fetch', '71:120']);
  assert.equal(p1.messages[0].uid, 220);
  assert.equal(p1.messages.length, 50);
  const p3 = await mb.listMessages('INBOX', { page: 3, pageSize: 50 });
  assert.equal(p3.messages.length, 20);
  const p4 = await mb.listMessages('INBOX', { page: 4, pageSize: 50 });
  assert.equal(p4.messages.length, 0);
  await mb.listMessages('INBOX', { pageSize: 5000 });
  assert.deepEqual(c.log.filter((x) => x[0] === 'fetch').at(-1), ['fetch', '21:120']);
  // reads take a read-only lock and always release it
  assert.ok(c.log.filter((x) => x[0] === 'lock').every((x) => x[2] === true));
  assert.equal(c.log.filter((x) => x === 'release').length, c.log.filter((x) => x[0] === 'lock').length);
});

test('empty folder lists nothing without fetching', async () => {
  const c = fakeImap({ exists: 0 });
  const mb = createImapMailbox(imapCfg, { createClient: () => c, logger: { warn() {} } });
  const out = await mb.listMessages('INBOX');
  assert.equal(out.total, 0);
  assert.equal(c.log.some((x) => x[0] === 'fetch'), false);
});

test('fetchSource by UID; setSeen takes a write lock; reconnects after close', async () => {
  const clients = [];
  const mb = createImapMailbox(imapCfg, { createClient: () => { const c = fakeImap({ exists: 1 }); clients.push(c); return c; }, logger: { warn() {} } });
  const m = await mb.fetchSource('INBOX', 5);
  assert.equal(m.flagged, true);
  assert.equal(await mb.fetchSource('INBOX', 6), null);
  await mb.setSeen('INBOX', 5, true);
  await mb.setSeen('INBOX', 5, false);
  const log = clients[0].log;
  assert.deepEqual(log.filter((x) => x[0] === 'add' || x[0] === 'remove'), [['add', '5', ['\\Seen']], ['remove', '5', ['\\Seen']]]);
  assert.ok(log.some((x) => x[0] === 'lock' && x[2] === false));
  clients[0].usable = false;
  clients[0].emit('close');
  await mb.fetchSource('INBOX', 5);
  assert.equal(clients.length, 2);
});

test('lock is released when the operation throws', async () => {
  const c = fakeImap({ exists: 1 });
  c.fetchOne = async () => { throw new Error('boom'); };
  const mb = createImapMailbox(imapCfg, { createClient: () => c, logger: { warn() {} } });
  await assert.rejects(mb.fetchSource('INBOX', 5));
  assert.equal(c.log.filter((x) => x === 'release').length, 1);
});

test('cleanQuery strips control characters, collapses space, caps length', () => {
  assert.equal(cleanQuery('  a\r\nb\u0000c\t '), 'a b c');
  assert.equal(cleanQuery(['x']), '');
  assert.equal(cleanQuery(undefined), '');
  assert.equal(cleanQuery('x'.repeat(500)).length, QUERY_MAX);
});

test('searchMessages: OR over from/to/subject/body, newest first, capped, read-only', async () => {
  const c = fakeImap({ exists: 300 });
  const all = Array.from({ length: SEARCH_LIMIT + 20 }, (_, i) => i + 1);
  c.search = async (criteria, opts) => { c.log.push(['search', criteria, opts]); return [...all]; };
  c.fetch = async function* (range, query, opts) {
    c.log.push(['fetchUids', range, opts]);
    for (const uid of range.split(',').map(Number)) yield { uid, envelope: { subject: `m${uid}` }, flags: new Set() };
  };
  const mb = createImapMailbox(imapCfg, { createClient: () => c, logger: { warn() {} } });
  const out = await mb.searchMessages('INBOX', ' invoice\r\n ');
  const s = c.log.find((x) => x[0] === 'search');
  assert.deepEqual(s[1], { or: [{ from: 'invoice' }, { to: 'invoice' }, { subject: 'invoice' }, { body: 'invoice' }] });
  assert.deepEqual(s[2], { uid: true });
  const f = c.log.find((x) => x[0] === 'fetchUids');
  assert.deepEqual(f[2], { uid: true });
  assert.equal(out.total, SEARCH_LIMIT + 20);
  assert.equal(out.truncated, true);
  assert.equal(out.messages.length, SEARCH_LIMIT);
  assert.equal(out.messages[0].uid, SEARCH_LIMIT + 20);
  assert.ok(c.log.filter((x) => x[0] === 'lock').every((x) => x[2] === true));
  assert.equal(c.log.filter((x) => x === 'release').length, 1);
});

test('searchMessages: no hits → no fetch; empty query → no IMAP at all', async () => {
  const c = fakeImap({ exists: 3 });
  c.search = async () => false;
  let made = 0;
  const mb = createImapMailbox(imapCfg, { createClient: () => { made++; return c; }, logger: { warn() {} } });
  const none = await mb.searchMessages('INBOX', '\u0001  ');
  assert.equal(none.total, 0);
  assert.equal(made, 0);
  const out = await mb.searchMessages('INBOX', 'zzz');
  assert.equal(out.total, 0);
  assert.equal(c.log.some((x) => x[0] === 'fetch'), false);
});

test('push config: off without VAPID_KEYS_FILE; on needs both files; fails closed otherwise', () => {
  const base = { MAILGEEK_OWNER_USER_ID: 'o', IMAP_USER: 'u', IMAP_PASS_FILE: '/p' };
  const secrets = { '/p': 'pw', '/v': JSON.stringify({ publicKey: 'pub', privateKey: 'priv' }), '/bad': 'nope', '/k': 'service-key' };
  const readSecret = (p) => { if (!(p in secrets)) throw new ConfigError('missing'); return secrets[p]; };
  assert.equal(loadConfig(base, { readSecret }).push, null);
  const on = loadConfig({ ...base, VAPID_KEYS_FILE: '/v', INBOX_SERVICE_KEY_FILE: '/k' }, { readSecret });
  assert.equal(on.push.vapid.publicKey, 'pub');
  assert.equal(on.push.serviceKey, 'service-key');
  assert.equal(on.dataDir, '/data');
  assert.throws(() => loadConfig({ ...base, VAPID_KEYS_FILE: '/v' }, { readSecret }), ConfigError);
  assert.throws(() => loadConfig({ ...base, VAPID_KEYS_FILE: '/bad', INBOX_SERVICE_KEY_FILE: '/k' }, { readSecret }), ConfigError);
  assert.throws(() => loadConfig({ ...base, VAPID_KEYS_FILE: '/missing', INBOX_SERVICE_KEY_FILE: '/k' }, { readSecret }), ConfigError);
});

test('mirror: off by default, on with DATA_DIR, refuses bad values or a missing DATA_DIR', () => {
  const readSecret = () => 'pw';
  const env = { MAILGEEK_OWNER_USER_ID: 'owner-1', IMAP_USER: 'u@x', IMAP_PASS_FILE: '/x' };
  assert.equal(loadConfig(env, { readSecret }).mirror, null);
  assert.equal(loadConfig({ ...env, MIRROR: 'off' }, { readSecret }).mirror, null);
  assert.deepEqual(loadConfig({ ...env, MIRROR: 'on', DATA_DIR: '/data/' }, { readSecret }).mirror, { dir: '/data/mirror' });
  assert.throws(() => loadConfig({ ...env, MIRROR: 'on' }, { readSecret }), /DATA_DIR/);
  assert.throws(() => loadConfig({ ...env, MIRROR: 'yes', DATA_DIR: '/data' }, { readSecret }), ConfigError);
});

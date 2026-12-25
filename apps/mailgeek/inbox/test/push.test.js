// Push slice (INBOX_SPEC §4.4): endpoint checks, store, anti-storm planning,
// device-bound sending, and the INBOX watcher.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isPublicAddress, checkPushEndpoint } from '../src/netcheck.js';
import { createPushStore, MAX_SUBSCRIPTIONS } from '../src/pushStore.js';
import { planPushes, createPusher, createFamilyCheck, FRESH_MS } from '../src/push.js';
import { createInboxWatcher } from '../src/watcher.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'mg-push-'));
const KEYS = { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) };

// ── endpoint checks ──
test('private, loopback, link-local, CGNAT, ULA and mapped addresses are not public', () => {
  for (const ip of ['127.0.0.1', '10.0.0.1', '172.16.5.5', '192.168.1.17', '100.64.0.1', '169.254.169.254', '0.0.0.0',
    '::1', '::', 'fe80::1', 'fd12::1', '::ffff:192.168.1.17', '::ffff:127.0.0.1', '64:ff9b::7f00:1', '2002:c0a8:111::1', 'not-an-ip']) {
    assert.equal(isPublicAddress(ip), false, ip);
  }
  for (const ip of ['8.8.8.8', '17.57.146.1', '2606:4700::1111', '::ffff:8.8.8.8']) assert.equal(isPublicAddress(ip), true, ip);
});

test('checkPushEndpoint: https only, every resolved address public', async () => {
  const lookup = (map) => async (h) => { if (!map[h]) throw new Error('ENOTFOUND'); return map[h].map((address) => ({ address })); };
  const dns = lookup({ 'push.example': ['17.57.146.1'], 'rebind.example': ['17.57.146.1', '192.168.1.17'], 'home.example': ['127.0.0.1'] });
  assert.equal(await checkPushEndpoint('https://push.example/abc', { lookup: dns }), 'https://push.example/abc');
  await assert.rejects(checkPushEndpoint('http://push.example/abc', { lookup: dns }), { code: 'endpoint_not_https' });
  await assert.rejects(checkPushEndpoint('https://rebind.example/x', { lookup: dns }), { code: 'endpoint_not_public' });
  await assert.rejects(checkPushEndpoint('https://home.example/x', { lookup: dns }), { code: 'endpoint_not_public' });
  await assert.rejects(checkPushEndpoint('https://192.168.1.17:8987/x', { lookup: dns }), { code: 'endpoint_not_public' });
  await assert.rejects(checkPushEndpoint('https://[::1]/x', { lookup: dns }), { code: 'endpoint_not_public' });
  await assert.rejects(checkPushEndpoint('https://nowhere.example/x', { lookup: dns }), { code: 'endpoint_unresolvable' });
  await assert.rejects(checkPushEndpoint('https://u:p@push.example/x', { lookup: dns }), { code: 'bad_endpoint' });
  await assert.rejects(checkPushEndpoint(42, { lookup: dns }), { code: 'bad_endpoint' });
});

// ── store ──
test('store: file is mode 600, one row per endpoint, capped, survives a restart', () => {
  const dir = tmp();
  const s = createPushStore(dir);
  const a = s.add({ endpoint: 'https://p/1', keys: KEYS, family: 'fam-a', label: 'Phone' });
  s.add({ endpoint: 'https://p/1', keys: KEYS, family: 'fam-a2', label: 'Phone again' });
  assert.equal(s.list().length, 1);
  // Renew on the same device: a new endpoint replaces that device's old row.
  s.add({ endpoint: 'https://p/1-renewed', keys: KEYS, family: 'fam-a2', label: 'Phone' });
  assert.deepEqual(s.list().map((x) => x.endpoint), ['https://p/1-renewed']);
  s.remove(s.list()[0].id);
  s.add({ endpoint: 'https://p/1', keys: KEYS, family: 'fam-a2', label: 'Phone again' });
  assert.equal(s.list()[0].family, 'fam-a2');
  assert.notEqual(s.list()[0].id, a.id);
  assert.equal(fs.statSync(path.join(dir, 'push.json')).mode & 0o777, 0o600);
  for (let i = 2; i <= MAX_SUBSCRIPTIONS; i++) s.add({ endpoint: `https://p/${i}`, keys: KEYS, family: `f${i}`, label: '' });
  assert.throws(() => s.add({ endpoint: 'https://p/x', keys: KEYS, family: 'f-new' }), { code: 'too_many_subscriptions' });
  s.setWatch({ uidValidity: 7, lastUid: 99 });
  const again = createPushStore(dir);
  assert.equal(again.list().length, MAX_SUBSCRIPTIONS);
  assert.deepEqual(again.getWatch(), { uidValidity: '7', lastUid: 99 });
  assert.equal(JSON.stringify(again.list()).includes('subject'), false);
});

// ── planning (anti-storm) ──
const NOW = new Date('2026-12-25T15:00:00Z');
const msg = (uid, over = {}) => ({ uid, from: [{ name: `Sender ${uid}`, address: `s${uid}@x` }], subject: `Subject ${uid}`, seen: false, internalDate: new Date(NOW - 60000).toISOString(), ...over });

test('plan: quiet (backfill / UIDVALIDITY rebuild) pushes nothing', () => {
  assert.deepEqual(planPushes([msg(1), msg(2)], { now: NOW, quiet: true }), []);
});

test('plan: \\Seen, older than 15 min, or no date → no push', () => {
  const out = planPushes([
    msg(1, { seen: true }),
    msg(2, { internalDate: new Date(NOW - FRESH_MS - 1000).toISOString() }),
    msg(3, { internalDate: null }),
    msg(4),
  ], { now: NOW });
  assert.equal(out.length, 1);
  assert.equal(out[0].url, '/?folder=INBOX&uid=4');
});

test('plan: up to 3 are pushed one by one with sender + subject only; more → one summary', () => {
  const three = planPushes([msg(1), msg(2), msg(3)], { now: NOW });
  assert.equal(three.length, 3);
  assert.deepEqual(Object.keys(three[0]).sort(), ['body', 'tag', 'title', 'url']);
  assert.equal(three[0].title, 'Sender 1');
  assert.equal(three[0].body, 'Subject 1');
  const five = planPushes([1, 2, 3, 4, 5].map((u) => msg(u)), { now: NOW });
  assert.deepEqual(five, [{ title: 'MailGeek', body: '5 new messages', url: '/', tag: 'mailgeek-summary' }]);
});

test('plan: control characters stripped, long subjects clipped', () => {
  const [p] = planPushes([msg(1, { subject: `a\r\nb${'x'.repeat(500)}`, from: [{ name: '', address: 'only@addr' }] })], { now: NOW });
  assert.equal(p.title, 'only@addr');
  assert.ok(p.body.startsWith('a b'));
  assert.ok(p.body.length <= 140);
});

// ── sending ──
function pusherWith({ live = ['fam-live'], liveThrows = false, sendStatus = {} } = {}) {
  const store = createPushStore(tmp());
  store.add({ endpoint: 'https://push.example/live', keys: KEYS, family: 'fam-live', label: 'Phone' });
  store.add({ endpoint: 'https://push.example/gone', keys: KEYS, family: 'fam-signed-out', label: 'Old laptop' });
  const sent = [];
  const asked = [];
  const webpush = {
    async sendNotification(sub, body) {
      sent.push([sub.endpoint, JSON.parse(body)]);
      const code = sendStatus[sub.endpoint];
      if (code) { const e = new Error('x'); e.statusCode = code; throw e; }
    },
  };
  const pusher = createPusher({
    store, webpush, vapid: { publicKey: 'pub', privateKey: 'priv', subject: 'https://mail.example' },
    liveFamilies: async (fams) => { asked.push(fams); if (liveThrows) throw new Error('down'); return new Set(live); },
    checkEndpoint: async (u) => u,
    logger: { warn() {}, info() {} },
  });
  return { store, pusher, sent, asked };
}
const P = [{ title: 't', body: 'b', url: '/', tag: 'x' }];

test('send: a signed-out device is dropped before anything is sent to it', async () => {
  const { store, pusher, sent, asked } = pusherWith();
  const out = await pusher.send(P);
  assert.deepEqual(asked[0].sort(), ['fam-live', 'fam-signed-out']);
  assert.deepEqual(sent.map((s) => s[0]), ['https://push.example/live']);
  assert.deepEqual(store.list().map((s) => s.family), ['fam-live']);
  assert.equal(out.dropped, 1);
});

test('send: basegeek unreachable → nothing sent, nothing deleted (fails closed)', async () => {
  const { store, pusher, sent } = pusherWith({ liveThrows: true });
  const out = await pusher.send(P);
  assert.equal(sent.length, 0);
  assert.equal(store.list().length, 2);
  assert.equal(out.sent, 0);
});

test('send: 404/410 from the push service deletes that subscription', async () => {
  const { store, pusher } = pusherWith({ live: ['fam-live', 'fam-signed-out'], sendStatus: { 'https://push.example/live': 410 } });
  await pusher.send(P);
  assert.deepEqual(store.list().map((s) => s.family), ['fam-signed-out']);
});

test('send: onlyFamily limits a test push to the asking device; no payloads → no basegeek call', async () => {
  const { pusher, sent, asked } = pusherWith({ live: ['fam-live', 'fam-signed-out'] });
  await pusher.send([], {});
  assert.equal(asked.length, 0);
  await pusher.send(P, { onlyFamily: 'fam-live' });
  assert.deepEqual(sent.map((s) => s[0]), ['https://push.example/live']);
});

test('send: an endpoint that now resolves into the house is dropped, never contacted', async () => {
  const { store, sent } = pusherWith();
  const p2 = createPusher({
    store, webpush: { async sendNotification(s) { sent.push([s.endpoint]); } },
    vapid: { publicKey: 'a', privateKey: 'b', subject: 'https://m' },
    liveFamilies: async () => new Set(['fam-live', 'fam-signed-out']),
    checkEndpoint: async () => { const e = new Error('endpoint_not_public'); e.code = 'endpoint_not_public'; throw e; },
    logger: { warn() {} },
  });
  await p2.send(P);
  assert.equal(sent.length, 0);
  assert.equal(store.list().length, 0);
});

test('family check: Bearer service key, owner id, fails on anything but 200 + list', async () => {
  const calls = [];
  const ok = createFamilyCheck({ baseGeekUrl: 'http://bg', serviceKey: 'svc-key-not-real', userId: 'u1',
    fetchImpl: async (url, init) => { calls.push([url, init]); return { status: 200, json: async () => ({ live: ['f1'] }) }; } });
  assert.deepEqual([...await ok(['f1', 'f2'])], ['f1']);
  assert.equal(calls[0][0], 'http://bg/api/internal/families/live');
  assert.equal(calls[0][1].headers.Authorization, 'Bearer svc-key-not-real');
  assert.deepEqual(JSON.parse(calls[0][1].body), { userId: 'u1', families: ['f1', 'f2'] });
  for (const resp of [{ status: 401, json: async () => ({}) }, { status: 200, json: async () => ({}) }]) {
    const bad = createFamilyCheck({ baseGeekUrl: 'http://bg', serviceKey: 'k', userId: 'u', fetchImpl: async () => resp });
    await assert.rejects(bad(['f']));
  }
  await assert.rejects(createFamilyCheck({ baseGeekUrl: 'http://bg', serviceKey: '', userId: 'u' })(['f']));
});

// ── watcher ──
function fakeImap({ uidValidity = 1, uidNext = 11, uids = [] } = {}) {
  const handlers = {};
  const c = {
    usable: false,
    mailbox: null,
    uids,
    opts: null,
    on(ev, fn) { handlers[ev] = fn; },
    emit(ev) { return handlers[ev]?.(); },
    async connect() { c.usable = true; },
    async mailboxOpen(p, o) { c.opened = [p, o]; c.mailbox = { uidValidity: BigInt(uidValidity), uidNext, exists: uids.length }; },
    async *fetch(range, query, opts) {
      c.fetched = [range, opts];
      (c.fetches ||= []).push(range);
      const lo = Number(range.split(':')[0]);
      const list = c.uids.filter((u) => u >= lo);
      // IMAP quirk: N:* always returns the last message, even below N.
      if (!list.length && c.uids.length) list.push(c.uids[c.uids.length - 1]);
      for (const uid of list) yield { uid, envelope: { subject: `s${uid}`, from: [{ name: 'A', address: 'a@x' }] }, flags: new Set(), internalDate: new Date() };
    },
    async logout() { c.usable = false; },
    close() {},
  };
  return c;
}
const noTimers = { setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {} };

test('watcher: first run sets the mark quietly; read-only INBOX; IDLE renew 25 min', async () => {
  const store = createPushStore(tmp());
  const c = fakeImap({ uidValidity: 5, uidNext: 101, uids: [98, 99, 100] });
  const calls = [];
  const w = createInboxWatcher({ imap: {}, store, createClient: (o) => { c.opts = o; return c; }, onNew: (m, i) => calls.push([m.length, i.quiet]), logger: { info() {}, warn() {} }, ...noTimers });
  w.start();
  await new Promise((r) => setImmediate(r));
  await w.check();
  assert.deepEqual(c.opened, ['INBOX', { readOnly: true }]);
  assert.equal(c.opts.maxIdleTime, 25 * 60 * 1000);
  assert.deepEqual(store.getWatch(), { uidValidity: '5', lastUid: 100 });
  assert.deepEqual(calls[0], [0, true]);
  assert.equal(calls.length, 1);
  await w.stop();
});

test('watcher: new UIDs above the mark go out once; the N:* quirk is ignored', async () => {
  const store = createPushStore(tmp());
  store.setWatch({ uidValidity: 5, lastUid: 100 });
  const c = fakeImap({ uidValidity: 5, uidNext: 101, uids: [99, 100] });
  const calls = [];
  const w = createInboxWatcher({ imap: {}, store, createClient: () => c, onNew: (m, i) => calls.push([m.map((x) => x.uid), i.quiet]), logger: { info() {}, warn() {} }, ...noTimers });
  w.start();
  await new Promise((r) => setImmediate(r));
  assert.equal(calls.length, 0);
  // Real ImapFlow over IDLE: '* N EXISTS' bumps mailbox.exists, never uidNext.
  c.uids.push(101, 102);
  c.mailbox.exists = 4;
  await c.emit('exists');
  await w.check();
  assert.deepEqual(calls, [[[101, 102], false]]);
  assert.deepEqual(c.fetched[1], { uid: true });
  // Start-up and the EXISTS both fetch from the mark; the next check moves on.
  assert.deepEqual(c.fetches, ['101:*', '101:*', '103:*']);
  assert.equal(store.getWatch().lastUid, 102);
  await w.stop();
});

test('watcher: a UIDVALIDITY change rebuilds the mark and pushes nothing', async () => {
  const store = createPushStore(tmp());
  store.setWatch({ uidValidity: 5, lastUid: 100 });
  const c = fakeImap({ uidValidity: 6, uidNext: 31, uids: [28, 29, 30] });
  const calls = [];
  const w = createInboxWatcher({ imap: {}, store, createClient: () => c, onNew: (m, i) => calls.push([m.length, i.quiet]), logger: { info() {}, warn() {} }, ...noTimers });
  w.start();
  await new Promise((r) => setImmediate(r));
  await w.check();
  assert.deepEqual(calls, [[0, true]]);
  assert.deepEqual(store.getWatch(), { uidValidity: '6', lastUid: 30 });
  await w.stop();
});

test('watcher: a failed connect schedules a reconnect with backoff', async () => {
  const store = createPushStore(tmp());
  const waits = [];
  let made = 0;
  const w = createInboxWatcher({
    imap: {}, store, onNew() {}, logger: { info() {}, warn() {} },
    createClient: () => { made++; const c = fakeImap(); c.connect = async () => { throw new Error('nope'); }; return c; },
    ...noTimers, setTimeout: (fn, ms) => { waits.push(ms); return 1; },
  });
  w.start();
  await new Promise((r) => setImmediate(r));
  assert.equal(made, 1);
  assert.deepEqual(waits, [5000]);
  await w.stop();
});

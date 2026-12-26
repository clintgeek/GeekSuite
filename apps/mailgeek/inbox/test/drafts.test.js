// Drafts saved to the mailbox (DRAFTS_SPEC rev 2.1 §11). The real app, the
// real drafts module, the real send route and send store (temp dir), and the
// real Sent copier, all on ONE fake IMAP server that logs every command, plus
// a fake SMTP transport that only records. No network, synthetic mail.
//
// Tests named "D01 …" to "D25 …" are the spec's numbered tests (21, 22, 26 and
// 27 are the web's; 23 has a half on each side).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import request from 'supertest';
import { simpleParser } from 'mailparser';
import { createApp } from '../src/app.js';
import { createSender } from '../src/send.js';
import { openSendStore } from '../src/sendStore.js';
import { createSentCopier, createTransportFactory } from '../src/sendTransport.js';
import { loadDraftsSwitch } from '../src/sendConfig.js';
import { createDrafts, createDraftLock, decodeReplyRef, encodeReplyRef } from '../src/drafts.js';
import { IDENTITIES, DIRECT, VIA_GMAIL, rawMail, captureLogger } from './sendFixtures.js';
import { fakeImapServer, gate, tick, DRAFTS, TRASH, SENT, ARCHIVE } from './draftsFixtures.js';

process.umask(0o022);

const OWNER = 'owner-123';
const config = {
  ownerUserId: OWNER,
  baseGeekUrl: 'http://basegeek.test',
  publicOrigin: 'https://mail.clintgeek.com',
  allowedOrigins: ['https://mail.clintgeek.com'],
  staticDir: '',
};
const IMAP = { host: 'imap.test', port: 993, secure: true, user: 'clint@clintgeek.com', pass: 'not-a-real-password' };
const T0 = Date.parse('2026-12-26T12:00:00Z');
const PDF_B64 = 'JVBERi0xLjQK';

const authAs = (who) => (req, res, next) => {
  if (who === 'none') return res.status(401).json({ message: 'Authentication token required' });
  if (who === 'second_factor') return res.status(403).json({ error: 'second_factor_required', code: 'SECOND_FACTOR_REQUIRED' });
  req.user = { id: who, username: 'u', email: 'u@x', family: 'fam-1' };
  return next();
};

/** SMTP stand-in: records every call; `behave` decides each answer. */
function fakeSmtp(behave = async () => ({ response: '250 2.0.0 Ok: queued', messageId: 'x' })) {
  const calls = [];
  const transport = { sendMail: async (opts) => { calls.push(opts); return behave(opts, calls.length); } };
  return { calls, transportFor: createTransportFactory({ createTransport: () => transport }) };
}
const refuse550 = async () => { throw Object.assign(new Error('550 5.1.1 no such user'), { responseCode: 550, response: '550 5.1.1 no such user' }); };
const breakOff = async () => { throw Object.assign(new Error('socket closed'), { code: 'ECONNRESET' }); };

/** A received mail with one PDF attached, as a forward's original. */
const withFile = (filename = 'plan.pdf', id = 'f@example.test') => Buffer.from([
  'From: Dave <dave@example.test>', 'To: clint@clintgeek.com', 'Subject: Files', `Message-ID: <${id}>`,
  'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary="b"', '',
  '--b', 'Content-Type: text/plain', '', 'See attached', '--b',
  `Content-Type: application/pdf; name="${filename}"`, `Content-Disposition: attachment; filename="${filename}"`,
  'Content-Transfer-Encoding: base64', '', PDF_B64, '--b--', '',
].join('\r\n'));

/** Wired like server.js. `draftsOn: false` is the image as it ships. */
function build({ draftsOn = true, server = fakeImapServer(), smtp = fakeSmtp(), gated = OWNER, clock = { t: T0 } } = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mg-drafts-'));
  const logger = captureLogger();
  const cfg = { state: 'on', dir: path.join(dataDir, 'send'), identities: IDENTITIES };
  const now = () => clock.t;
  const store = openSendStore(cfg.dir, { now });
  const drafts = draftsOn
    ? createDrafts({ imap: IMAP, identities: IDENTITIES, store, mailbox: server.mailbox, logger, now, createClient: server.createClient })
    : null;
  const sender = createSender({
    sendConfig: cfg, store, transportFor: smtp.transportFor,
    copier: createSentCopier(IMAP, { logger, createClient: server.createClient }),
    mailbox: server.mailbox, drafts, logger, now,
  });
  sender.recover();
  const app = createApp({ mailbox: server.mailbox, config, logger, authGated: authAs(gated), authSession: authAs(gated), sender, drafts });
  return { app, sender, store, drafts, smtp, server, logger, clock };
}

let n = 0;
const did = () => `11111111-1111-4111-8111-${String(++n).padStart(12, '0')}`;
const cid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
const fields = (over = {}) => ({ identityId: 'clint', to: ['alice@example.test'], subject: 'Lunch', text: 'Tomorrow?', ...over });
const save = (s, id, over) => request(s.app).put(`/api/drafts/${id}`).send(fields(over));
const send = (s, id, over) => request(s.app).post('/api/send').send({ clientId: cid(), draftId: id, ...fields(over) });
const discard = (s, id, uid) => request(s.app).delete(`/api/drafts/${id}${uid ? `?uid=${uid}` : ''}`);
const open = (s, uid, folder = DRAFTS) => request(s.app).get('/api/drafts/open').query({ folder, uid });
const copies = (s, id) => s.server.messages(DRAFTS).filter((m) => (m.headers.get('x-mailgeek-draft-id') || [])[0] === id);
const expunges = (s) => s.server.log.filter((l) => l[0] === 'UID EXPUNGE' || l[0] === 'EXPUNGE');
const appendsTo = (s, folder) => s.server.log.filter((l) => l[0] === 'APPEND' && l[1] === folder);
/** Start a supertest request now (it only goes out when something awaits it). */
const fire = (req) => req.then((r) => r);

// ── access and plain refusals ────────────────────────────────────────────

test('drafts routes: no session → 401, someone else or no passkey → 403, and IMAP is never touched', async () => {
  for (const [who, status] of [['none', 401], ['someone-else', 403], ['second_factor', 403]]) {
    const s = build({ gated: who });
    const id = did();
    for (const r of [await save(s, id), await discard(s, id), await open(s, 1)]) assert.equal(r.status, status, who);
    assert.equal(s.server.log.length, 0);
  }
});

test('a draftId that is not a UUID v4 → 400 bad_draft_id on save and discard; nothing reaches IMAP', async () => {
  const s = build();
  for (const bad of ['not-a-uuid', '11111111-1111-1111-8111-000000000001']) {
    assert.equal((await save(s, bad)).body.error, 'bad_draft_id');
    assert.equal((await discard(s, bad)).body.error, 'bad_draft_id');
  }
  assert.equal(s.server.log.length, 0);
});

test('the save validator is the send validator: a bad address, an unknown identity and too many recipients are refused the same way', async () => {
  const s = build();
  assert.equal((await save(s, did(), { to: ['not an address'] })).body.error, 'bad_recipient');
  assert.equal((await save(s, did(), { identityId: 'nobody' })).body.error, 'unknown_identity');
  assert.equal((await save(s, did(), { to: Array.from({ length: 51 }, (_, i) => `a${i}@example.test`) })).body.error, 'too_many_recipients');
  assert.equal((await save(s, did(), { to: [] })).status, 200, 'a draft may have no recipient yet');
  assert.equal(appendsTo(s, DRAFTS).length, 1);
});

test('DRAFTS switch: off unless DRAFTS=on, and only together with sending', () => {
  assert.deepEqual(loadDraftsSwitch({}, { state: 'on' }), { on: false });
  assert.deepEqual(loadDraftsSwitch({ DRAFTS: 'off' }, { state: 'on' }), { on: false });
  assert.deepEqual(loadDraftsSwitch({ DRAFTS: 'on' }, { state: 'on' }), { on: true });
  assert.equal(loadDraftsSwitch({ DRAFTS: 'on' }, { state: 'off' }).on, false);
  assert.match(loadDraftsSwitch({ DRAFTS: 'on' }, { state: 'misconfigured' }).reason, /needs sending/);
  assert.match(loadDraftsSwitch({ DRAFTS: 'yes' }, { state: 'on' }).reason, /"on" or "off"/);
});

test('send.db from before drafts gains the draft columns and the tombstone table; its rows are kept', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mg-drafts-old-'));
  const db = new DatabaseSync(path.join(dir, 'send.db'));
  db.exec(`CREATE TABLE sends (client_id TEXT PRIMARY KEY, state TEXT NOT NULL, identity_id TEXT NOT NULL, created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL, recipient_count INTEGER NOT NULL DEFAULT 0, recipient_domains TEXT NOT NULL DEFAULT '[]', message_id TEXT,
    smtp_code INTEGER, append_result TEXT, copy_attempts INTEGER NOT NULL DEFAULT 0, next_retry_at INTEGER, gave_up INTEGER NOT NULL DEFAULT 0)`);
  db.prepare("INSERT INTO sends (client_id, state, identity_id, created_at, updated_at) VALUES ('00000000-0000-4000-8000-0000000000aa', 'done', 'clint', ?, ?)").run(T0, T0);
  db.close();
  const store = openSendStore(dir, { now: () => T0 });
  const row = store.get('00000000-0000-4000-8000-0000000000aa');
  assert.equal(row.state, 'done');
  assert.equal(row.draftId, null);
  store.putTombstone('11111111-1111-4111-8111-0000000000aa', 'discarded');
  assert.equal(store.tombstone('11111111-1111-4111-8111-0000000000aa').reason, 'discarded');
  store.close();
  openSendStore(dir, { now: () => T0 }).close(); // opening twice does not try to add the columns again
});

test('the reply ref survives its own round trip and refuses anything malformed', () => {
  const ref = { folder: 'INBOX', uid: 7, messageId: '<a@example.test>' };
  assert.deepEqual(decodeReplyRef(encodeReplyRef(ref)), ref);
  assert.equal(decodeReplyRef('not base64url !'), null);
  assert.equal(decodeReplyRef(Buffer.from('{"folder":"INBOX","uid":"x","messageId":"<a@b>"}').toString('base64url')), null);
  assert.equal(decodeReplyRef(Buffer.from('{"folder":"INBOX","uid":7,"messageId":"no brackets"}').toString('base64url')), null);
  assert.equal(encodeReplyRef({ ...ref, folder: 'x'.repeat(900) }), null, 'too long for one header line');
});

test('the lock: one save runs, one waits, and a third replaces the waiting one (both get the newer answer)', async () => {
  const lock = createDraftLock();
  const g = gate();
  const ran = [];
  const a = lock.runSave('k', async () => { ran.push('a'); await g.wait; return 'a'; });
  const b = lock.runSave('k', async () => { ran.push('b'); return 'b'; });
  const c = lock.runSave('k', async () => { ran.push('c'); return 'c'; });
  await tick(5);
  assert.deepEqual(ran, ['a']);
  g.open();
  assert.deepEqual(await Promise.all([a, b, c]), ['a', 'c', 'c']);
  assert.deepEqual(ran, ['a', 'c']);
  assert.equal(lock.busy('k'), false);
});

// ── §11, tests 1–20 ──────────────────────────────────────────────────────

test('D01 save appends to the \\Drafts special-use folder (named Entwürfe), not to a folder that is merely named Drafts', async () => {
  const s = build();
  const id = did();
  const r = await save(s, id);
  assert.equal(r.status, 200);
  assert.equal(r.body.draftId, id);
  assert.equal(r.body.cleaned, true);
  assert.equal(r.body.savedAt, new Date(T0).toISOString());
  assert.equal('uid' in r.body, false, 'no UID is ever returned');
  assert.deepEqual(appendsTo(s, DRAFTS).map((l) => l[2]), [['\\Draft', '\\Seen']]);
  assert.equal(copies(s, id).length, 1);
  assert.equal(s.server.messages('Drafts').length, 0);
});

test('D02 a second save leaves exactly one copy with that draftId; the first UID is gone', async () => {
  const s = build();
  const id = did();
  await save(s, id, { text: 'first version' });
  const [one] = copies(s, id);
  const r = await save(s, id, { text: 'second version' });
  assert.equal(r.body.cleaned, true);
  const left = copies(s, id);
  assert.equal(left.length, 1);
  assert.notEqual(left[0].uid, one.uid);
  assert.match(left[0].text, /second version/);
});

test('D03 the append fails → the save says so and the old copy is still there', async () => {
  const s = build();
  const id = did();
  await save(s, id, { text: 'first version' });
  s.server.hooks.append = ({ path: p }) => (p === DRAFTS ? 'fail' : null);
  const r = await save(s, id, { text: 'second version' });
  assert.equal(r.status, 502);
  assert.equal(r.body.error, 'imap_unavailable');
  const left = copies(s, id);
  assert.equal(left.length, 1);
  assert.match(left[0].text, /first version/);
  assert.equal(expunges(s).length, 0);
});

test('D04 [R2] no UIDPLUS → the save succeeds with cleaned:false and nothing is expunged', async () => {
  const s = build({ server: fakeImapServer({ capabilities: ['IMAP4rev1', 'MOVE'] }) });
  const id = did();
  assert.equal((await save(s, id, { text: 'one' })).body.cleaned, true, 'a first save has nothing to clean');
  const r = await save(s, id, { text: 'two' });
  assert.equal(r.status, 200);
  assert.equal(r.body.cleaned, false);
  assert.equal(copies(s, id).length, 2);
  assert.equal(expunges(s).length, 0);
  assert.equal(s.server.commands('UID STORE').length, 0, 'not even \\Deleted is set');
  assert.match(s.logger.text(), /"why":"no_uidplus"/);
});

test('D05 [R2] an APPEND answer without APPENDUID, or with another UIDVALIDITY → nothing expunged', async () => {
  // (a) no APPENDUID at all
  const a = build();
  const idA = did();
  await save(a, idA, { text: 'one' });
  a.server.hooks.append = () => (out) => ({ destination: out.destination });
  const ra = await save(a, idA, { text: 'two' });
  assert.equal(ra.status, 200);
  assert.equal(ra.body.cleaned, false);
  assert.equal(copies(a, idA).length, 2);
  assert.equal(expunges(a).length, 0);
  assert.match(a.logger.text(), /"why":"no_appenduid"/);

  // (b) an APPENDUID from a different UIDVALIDITY: its number means nothing in the folder we searched
  const b = build();
  const idB = did();
  await save(b, idB, { text: 'one' });
  b.server.hooks.append = () => (out) => ({ destination: out.destination });
  await save(b, idB, { text: 'two' }); // leaves two old copies behind
  const oldUids = copies(b, idB).map((m) => m.uid);
  b.server.hooks.append = () => (out) => ({ ...out, uid: oldUids[1], uidValidity: 9999n });
  const rb = await save(b, idB, { text: 'three' });
  assert.equal(rb.body.cleaned, false);
  assert.equal(copies(b, idB).length, 3);
  assert.equal(expunges(b).length, 0);
  assert.match(b.logger.text(), /"why":"uidvalidity_changed"/);

  // and the next good save clears every extra copy
  b.server.hooks.append = null;
  assert.equal((await save(b, idB, { text: 'four' })).body.cleaned, true);
  assert.equal(copies(b, idB).length, 1);
});

test('D06 [R2] the re-SEARCH does not return the new UID → nothing expunged', async () => {
  const s = build();
  const id = did();
  await save(s, id, { text: 'one' });
  let searches = 0;
  s.server.hooks.search = ({ name, uids }) => {
    if (name !== 'X-MailGeek-Draft-Id') return null;
    searches += 1;
    return searches === 2 ? uids.slice(0, -1) : null; // the second search of this save is the check
  };
  const r = await save(s, id, { text: 'two' });
  assert.equal(r.status, 200);
  assert.equal(r.body.cleaned, false);
  assert.equal(copies(s, id).length, 2);
  assert.equal(expunges(s).length, 0);
});

test('D07 [R2] only UID EXPUNGE of the found UIDs; an unrelated \\Deleted message in Drafts survives; no bare EXPUNGE on any path', async () => {
  const s = build();
  const planted = s.server.put(DRAFTS, rawMail(['From: clint@clintgeek.com', 'Subject: Someone else is deleting this', 'Message-ID: <planted@example.test>']), ['\\Draft', '\\Deleted']);
  const id = did();
  await save(s, id, { text: 'one' });
  const [first] = copies(s, id);
  await save(s, id, { text: 'two' });
  assert.deepEqual(s.server.commands('UID EXPUNGE').map((l) => [l[1], l[2]]), [[DRAFTS, String(first.uid)]]);
  assert.ok(s.server.messages(DRAFTS).some((m) => m.uid === planted), 'the planted \\Deleted message is still there');

  // the other paths that remove or move drafts: send → done, and discard
  assert.equal((await send(s, id)).status, 200);
  const other = did();
  await save(s, other);
  assert.equal((await discard(s, other)).status, 200);
  assert.equal(s.server.names().includes('EXPUNGE'), false, 'a bare EXPUNGE was never sent');
  assert.ok(s.server.messages(DRAFTS).some((m) => m.uid === planted));
});

test('D08 [R1] a forward draft saved three times still holds the original\'s attachment, and the send carries it with no UID from the client', async () => {
  const s = build();
  const original = s.server.put('INBOX', withFile());
  const id = did();
  assert.equal((await save(s, id, { forward: { folder: 'INBOX', uid: original }, subject: 'Fwd: Files' })).status, 200);
  assert.equal((await save(s, id, { subject: 'Fwd: Files', text: 'second' })).status, 200);
  s.server.remove('INBOX', original); // the draft no longer depends on the original
  assert.equal((await save(s, id, { subject: 'Fwd: Files', text: 'third' })).status, 200);
  const left = copies(s, id);
  assert.equal(left.length, 1);
  assert.match(left[0].text, /third/);
  assert.ok(left[0].text.includes(PDF_B64) && left[0].text.includes('plan.pdf'));

  const r = await send(s, id, { subject: 'Fwd: Files', text: 'third' });
  assert.equal(r.status, 200);
  const parsed = await simpleParser(s.smtp.calls[0].raw);
  assert.deepEqual(parsed.attachments.map((a) => [a.filename, a.content.toString('base64')]), [['plan.pdf', PDF_B64]]);
});

test('D09 no footer in a saved draft of a Gmail-routed reply; the footer is there when that draft is sent', async () => {
  const s = build();
  const original = s.server.put('INBOX', rawMail(VIA_GMAIL));
  const id = did();
  const reply = { inReplyTo: { folder: 'INBOX', uid: original }, to: ['bob@example.test'], subject: 'Re: Old address' };
  await save(s, id, reply);
  const saved = await simpleParser(copies(s, id)[0].source);
  assert.doesNotMatch(saved.text, /being retired/);
  assert.equal(saved.inReplyTo, '<gmail-1@example.test>');
  assert.equal((await send(s, id, reply)).status, 200);
  assert.match((await simpleParser(s.smtp.calls[0].raw)).text, /My Gmail address is being retired/);
});

test('D10 a subject with CR/LF → 400 header_injection, nothing appended', async () => {
  const s = build();
  const r = await save(s, did(), { subject: 'Hi\r\nBcc: evil@example.test' });
  assert.equal(r.status, 400);
  assert.equal(r.body.error, 'header_injection');
  assert.equal(s.server.log.length, 0);
});

test('D11 [R4] a body over 64 KB → 413; attachments in the body → 400 no_files_in_drafts; nothing appended', async () => {
  const s = build();
  const big = await save(s, did(), { text: 'x'.repeat(70 * 1024) });
  assert.equal(big.status, 413);
  for (const attachments of [[], [{ filename: 'a.txt', contentType: 'text/plain', base64: 'aGk=' }]]) {
    const r = await save(s, did(), { attachments });
    assert.equal(r.status, 400);
    assert.equal(r.body.error, 'no_files_in_drafts');
  }
  assert.equal(s.server.log.length, 0);
  assert.equal((await save(s, did(), { text: 'x'.repeat(40 * 1024) })).status, 200, 'more than the global 16 kB, under 64 KB');
});

test('D12 two saves of one draft at the same moment → one append at a time, one copy left', async () => {
  const s = build();
  const id = did();
  const g = gate();
  let held = false;
  s.server.hooks.afterAppend = async ({ path: p }) => {
    if (p === DRAFTS && !held) { held = true; await g.wait; }
  };
  const one = fire(save(s, id, { text: 'one' }));
  await tick();
  const two = fire(save(s, id, { text: 'two' }));
  await tick(60);
  const appendedMeanwhile = appendsTo(s, DRAFTS).length;
  g.open();
  assert.equal(appendedMeanwhile, 1, 'the second save has not appended while the first is still running');
  assert.deepEqual((await Promise.all([one, two])).map((r) => r.status), [200, 200]);
  assert.equal(appendsTo(s, DRAFTS).length, 2);
  const left = copies(s, id);
  assert.equal(left.length, 1);
  assert.match(left[0].text, /two/);
});

test('D13 [R3] a save that arrives after Send is pressed (one already waiting on the lock too) → 409 draft_closed, nothing appended, the draft never comes back', async () => {
  const s = build();
  const id = did();
  await save(s, id, { text: 'the draft' });
  const g = gate();
  let held = false;
  s.server.hooks.fetch = async ({ path: p }) => {
    if (p === DRAFTS && !held) { held = true; await g.wait; }
  };
  const sending = fire(send(s, id)); // holds the draft's lock while it reads the draft
  await tick();
  const waiting = fire(save(s, id, { text: 'a late edit' })); // waits on that lock
  await tick(60);
  g.open();
  assert.equal((await sending).status, 200);
  const late = await waiting;
  assert.equal(late.status, 409);
  assert.deepEqual(late.body, { error: 'draft_closed', reason: 'sent' });
  const later = await save(s, id, { text: 'an even later edit' });
  assert.deepEqual([later.status, later.body.reason], [409, 'sent']);
  assert.equal(appendsTo(s, DRAFTS).length, 1, 'only the save from before Send ever appended');
  assert.equal(copies(s, id).length, 0);
});

test('D14 [R3] the send ends failed → the tombstone is removed and the next save works', async () => {
  const s = build({ smtp: fakeSmtp(refuse550) });
  const id = did();
  await save(s, id);
  const r = await send(s, id);
  assert.equal(r.body.state, 'failed');
  assert.equal(s.store.tombstone(id), null);
  assert.equal(copies(s, id).length, 1, 'nothing went out, so the draft is kept');
  const again = await save(s, id, { text: 'fixed' });
  assert.equal(again.status, 200);
  assert.equal(copies(s, id).length, 1);
});

test('D15 [R3] done inline → the draft is removed; copy_pending → kept, and the copy job removes it using sends.draft_id', async () => {
  const s = build();
  const inline = did();
  await save(s, inline);
  const r1 = await send(s, inline);
  assert.equal(r1.body.state, 'done');
  assert.equal(copies(s, inline).length, 0);

  const later = did();
  await save(s, later);
  s.server.hooks.append = ({ path: p }) => (p === SENT ? 'fail' : null);
  const r2 = await send(s, later);
  assert.equal(r2.body.state, 'copy_pending');
  assert.equal(copies(s, later).length, 1, 'no Sent copy yet, so the draft stays');
  assert.equal(s.store.get(r2.body.clientId).draftId, later);

  s.server.hooks.append = null;
  s.clock.t += 21_000;
  await s.sender.runDueCopies();
  assert.equal(s.store.get(r2.body.clientId).state, 'done');
  assert.equal(copies(s, later).length, 0);
});

test('D16 [R3] the send ends uncertain → the draft and the tombstone are both kept', async () => {
  const s = build({ smtp: fakeSmtp(breakOff) });
  const id = did();
  await save(s, id);
  const r = await send(s, id);
  assert.equal(r.body.error, 'uncertain');
  assert.equal(copies(s, id).length, 1);
  assert.equal(s.store.tombstone(id).reason, 'sent');
  assert.equal((await save(s, id, { text: 'edit and resend?' })).status, 409);
  assert.equal(expunges(s).length, 0);
});

test('D17 [R5] a draft with a Bcc, opened and sent → the address is in the SMTP envelope and not in the SMTP bytes', async () => {
  const s = build();
  const id = did();
  const BCC = 'quiet.copy@hidden.test';
  await save(s, id, { bcc: [{ name: 'Quiet', address: BCC }] });
  const [saved] = copies(s, id);
  assert.match(saved.headers.get('bcc')[0], /quiet\.copy@hidden\.test/, 'the draft keeps its Bcc header');

  const opened = await open(s, saved.uid);
  assert.equal(opened.status, 200);
  assert.equal(opened.body.draftId, id);
  assert.deepEqual(opened.body.bcc, [{ name: 'Quiet', address: BCC }]);

  const r = await send(s, id, { to: opened.body.to, bcc: opened.body.bcc });
  assert.equal(r.status, 200);
  assert.ok(s.smtp.calls[0].envelope.to.includes(BCC));
  assert.equal(s.smtp.calls[0].raw.toString('latin1').includes('hidden.test'), false);
  assert.equal(/^bcc:/im.test(s.smtp.calls[0].raw.toString('latin1')), false);
  assert.equal(s.server.messages(SENT)[0].text.includes('hidden.test'), false, 'the Sent copy is the SMTP bytes');
});

test('D18 [R5] a reply draft whose original moved to Archive reopens as a reply to the Archive copy; original gone → a new message, and the send has no In-Reply-To', async () => {
  const s = build();
  const original = s.server.put('INBOX', rawMail(DIRECT));
  const id = did();
  await save(s, id, { inReplyTo: { folder: 'INBOX', uid: original }, subject: 'Re: Hello' });
  s.server.remove('INBOX', original);
  s.server.put(ARCHIVE, rawMail(['Subject: something else', 'Message-ID: <other@example.test>']));
  const archived = s.server.put(ARCHIVE, rawMail(DIRECT));

  const opened = await open(s, copies(s, id)[0].uid);
  assert.deepEqual(opened.body.inReplyTo, { folder: ARCHIVE, uid: archived });
  assert.equal(opened.body.replyGone, false);
  const r = await send(s, id, { inReplyTo: opened.body.inReplyTo, subject: 'Re: Hello' });
  assert.equal(r.status, 200);
  assert.equal((await simpleParser(s.smtp.calls[0].raw)).inReplyTo, '<direct-1@example.test>');
  assert.ok(s.server.log.some((l) => l[0] === 'UID STORE' && l[1] === ARCHIVE && l[2] === String(archived) && l[4].includes('\\Answered')));

  // the original is nowhere any more
  const gone = s.server.put('INBOX', rawMail(['From: Zed <zed@example.test>', 'To: clint@clintgeek.com', 'Subject: Short lived', 'Message-ID: <gone@example.test>']));
  const id2 = did();
  await save(s, id2, { inReplyTo: { folder: 'INBOX', uid: gone }, to: ['zed@example.test'], subject: 'Re: Short lived' });
  s.server.remove('INBOX', gone);
  const opened2 = await open(s, copies(s, id2)[0].uid);
  assert.equal(opened2.body.inReplyTo, null);
  assert.equal(opened2.body.replyGone, true);
  assert.equal(opened2.body.subject, 'Re: Short lived');
  assert.deepEqual(opened2.body.to, [{ name: '', address: 'zed@example.test' }]);
  const r2 = await send(s, id2, { to: opened2.body.to, subject: opened2.body.subject });
  assert.equal(r2.status, 200);
  assert.equal((await simpleParser(s.smtp.calls[1].raw)).inReplyTo, undefined);
});

test('D19 [R5] discard → the copies move to Trash, a tombstone is written, nothing is expunged, and a later save gets 409', async () => {
  const s = build();
  const id = did();
  await save(s, id, { text: 'throw me away' });
  const before = s.server.log.length;
  const r = await discard(s, id);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { moved: 1 });
  assert.equal(copies(s, id).length, 0);
  assert.equal(s.server.messages(TRASH).length, 1);
  assert.match(s.server.messages(TRASH)[0].text, /throw me away/);
  assert.equal(s.store.tombstone(id).reason, 'discarded');
  const after = s.server.log.slice(before).map((l) => l[0]);
  assert.ok(after.includes('UID MOVE'));
  assert.equal(after.some((name) => /EXPUNGE|STORE/.test(name)), false);
  const late = await save(s, id, { text: 'back again' });
  assert.deepEqual([late.status, late.body.reason], [409, 'discarded']);
  assert.equal(copies(s, id).length, 0);

  // a server without MOVE: refused, and the draft stays editable
  const noMove = build({ server: fakeImapServer({ capabilities: ['IMAP4rev1', 'UIDPLUS'] }) });
  const id2 = did();
  await save(noMove, id2);
  const refused = await discard(noMove, id2);
  assert.deepEqual([refused.status, refused.body.error], [409, 'no_move']);
  assert.equal(noMove.store.tombstone(id2), null);
  assert.equal(copies(noMove, id2).length, 1);
  assert.equal((await save(noMove, id2, { text: 'still mine' })).status, 200);
});

test('D20 a planted subject, body, Bcc address and file name appear in no log line (and not in send.db\'s log)', async () => {
  const P = { subject: 'PLANTED-SUBJECT-91', text: 'PLANTED-BODY-92', bcc: 'planted.bcc93@hidden.test', file: 'planted-file-94.pdf' };
  const secret = { subject: P.subject, text: P.text, bcc: [P.bcc] };
  const s = build();
  const original = s.server.put('INBOX', withFile(P.file));
  const id = did();
  await save(s, id, { ...secret, forward: { folder: 'INBOX', uid: original } });
  await save(s, id, secret);
  await open(s, copies(s, id)[0].uid);
  s.server.hooks.append = () => (out) => ({ destination: out.destination }); // the "old copies left" warning
  await save(s, id, secret);
  s.server.hooks.append = ({ path: p }) => (p === DRAFTS ? 'fail' : null); // the "mail server error" warning
  await save(s, id, secret);
  s.server.hooks.append = null;
  assert.equal((await send(s, id, secret)).status, 200);
  const other = did();
  await save(s, other, secret);
  await discard(s, other);
  assert.equal((await save(s, other, secret)).status, 409);

  const logged = `${s.logger.text()}\n${JSON.stringify(s.store.logRows())}`;
  assert.ok(s.logger.lines.some((l) => l.includes('drafts: saved')) && s.logger.lines.some((l) => l.includes('drafts: discarded')), 'the actions were logged');
  // (The send log does carry recipient DOMAINS, by SENDING_SPEC §7; never a full address.)
  for (const needle of [...Object.values(P), 'alice@example.test', 'planted.bcc93']) {
    assert.equal(logged.includes(needle), false, `"${needle}" is in a log line`);
  }
});

// ── §11, tests 23 (inbox half), 24, 25 ───────────────────────────────────

test('D23 [R4] DRAFTS=off → /api/drafts/* is 404, a draftId on a send is ignored, and identities says drafts:false', async () => {
  const s = build({ draftsOn: false });
  const id = did();
  const planted = s.server.put(DRAFTS, rawMail(['From: clint@clintgeek.com', 'Subject: A draft', `X-MailGeek-Draft-Id: ${id}`, 'Message-ID: <d@clintgeek.com>']), ['\\Draft']);
  for (const r of [await save(s, id), await discard(s, id), await open(s, planted)]) {
    assert.equal(r.status, 404);
    assert.deepEqual(r.body, { error: 'not_found' });
  }
  assert.equal((await save(s, id, { text: 'x'.repeat(40 * 1024) })).status, 413, 'the 16 kB limit of every other route still applies');
  const ids = await request(s.app).get('/api/send/identities');
  assert.equal(ids.body.drafts, false);

  const r = await send(s, id);
  assert.equal(r.status, 200);
  assert.equal(s.store.tombstone(id), null);
  assert.equal(s.store.get(r.body.clientId).draftId, null);
  assert.ok(s.server.messages(DRAFTS).some((m) => m.uid === planted), 'the draft is not touched');
  assert.equal((await send(s, 'not-even-a-uuid')).status, 200, 'the field is not even read');
  assert.equal(s.server.log.some((l) => l[1] === DRAFTS), false, 'the Drafts folder was never opened');

  assert.equal((await request(build().app).get('/api/send/identities')).body.drafts, true);
});

test('D24 [N1] a send that arrives while a save is between APPEND and expunge waits on the lock and carries the attachment from the new copy; no expunged UID is ever fetched', async () => {
  const s = build();
  const original = s.server.put('INBOX', withFile());
  const id = did();
  await save(s, id, { forward: { folder: 'INBOX', uid: original }, text: 'one' });
  const [first] = copies(s, id);
  const g = gate();
  let held = false;
  s.server.hooks.afterAppend = async ({ path: p }) => {
    if (p === DRAFTS && !held) { held = true; await g.wait; }
  };
  const saving = fire(save(s, id, { text: 'two' })); // APPENDed, old copy not yet expunged
  await tick();
  const mark = s.server.log.length;
  const sending = fire(send(s, id, { text: 'two' }));
  await tick(60);
  const meanwhile = s.server.log.slice(mark);
  g.open();
  assert.deepEqual(meanwhile, [], 'the send has not touched the mailbox while the save holds the lock');
  assert.equal((await saving).status, 200);
  assert.equal((await sending).status, 200);

  const after = s.server.log.slice(mark);
  const expunged = after.findIndex((l) => l[0] === 'UID EXPUNGE' && l[2] === String(first.uid));
  const fetches = after.map((l, i) => [l, i]).filter(([l]) => l[0] === 'UID FETCH' && l[1] === DRAFTS);
  assert.ok(expunged >= 0 && fetches.length > 0);
  assert.ok(fetches[0][1] > expunged, 'the send read the draft only after the save had finished');
  assert.equal(fetches.some(([l]) => l[2] === first.uid), false, 'the expunged UID was never fetched');
  assert.equal(s.server.log.some((l) => l[0] === 'UID FETCH' && l[3] === 'missing'), false);
  const parsed = await simpleParser(s.smtp.calls[0].raw);
  assert.deepEqual(parsed.attachments.map((a) => a.content.toString('base64')), [PDF_B64]);
  assert.match(parsed.text, /two/);
});

test('D25 [N2] a foreign draft sent untouched is moved to Trash at done (not expunged); another Message-ID at that UID, or a draft-id header on it → left alone', async () => {
  const FOREIGN = ['From: clint@clintgeek.com', 'To: alice@example.test', 'Subject: From the phone', 'Message-ID: <foreign-1@phone.test>'];
  const s = build();
  const uid = s.server.put(DRAFTS, rawMail(FOREIGN, 'typed elsewhere'), ['\\Draft']);
  const opened = await open(s, uid);
  assert.equal(opened.body.replaces, uid);
  assert.equal(opened.body.replacesMessageId, '<foreign-1@phone.test>');
  const untouched = { replaces: opened.body.replaces, replacesMessageId: opened.body.replacesMessageId, subject: opened.body.subject, text: opened.body.text };
  assert.equal((await send(s, opened.body.draftId, untouched)).status, 200);
  assert.equal(s.server.messages(DRAFTS).length, 0);
  assert.deepEqual(s.server.messages(TRASH).map((m) => m.headers.get('message-id')[0]), ['<foreign-1@phone.test>']);
  assert.deepEqual(s.server.commands('UID MOVE').map((l) => [l[1], l[2], l[3]]), [[DRAFTS, String(uid), TRASH]]);
  assert.equal(expunges(s).length, 0);

  // the UID now holds a different message
  const b = build();
  const uidB = b.server.put(DRAFTS, rawMail(FOREIGN), ['\\Draft']);
  const openedB = await open(b, uidB);
  b.server.remove(DRAFTS, uidB);
  const stranger = b.server.put(DRAFTS, rawMail(['From: clint@clintgeek.com', 'Subject: A different draft', 'Message-ID: <foreign-2@phone.test>']), ['\\Draft']);
  assert.equal((await send(b, openedB.body.draftId, { replaces: stranger, replacesMessageId: '<foreign-1@phone.test>' })).status, 200);
  assert.deepEqual(b.server.messages(DRAFTS).map((m) => m.uid), [stranger]);
  assert.equal(b.server.messages(TRASH).length, 0);

  // the UID carries a draft-id header: it is one of ours, and not this send's
  const c = build();
  const mine = did();
  const uidC = c.server.put(DRAFTS, rawMail([...FOREIGN, `X-MailGeek-Draft-Id: ${mine}`]), ['\\Draft']);
  assert.equal((await send(c, did(), { replaces: uidC, replacesMessageId: '<foreign-1@phone.test>' })).status, 200);
  assert.deepEqual(c.server.messages(DRAFTS).map((m) => m.uid), [uidC]);
  assert.equal(c.server.messages(TRASH).length, 0);
  assert.equal(expunges(c).length + c.server.commands('UID MOVE').length, 0);
});

// ── opening, and a foreign draft that is edited ──────────────────────────

test('open: our own draft comes back as Compose fields, with its attachment names and no UID to remember', async () => {
  const s = build();
  const original = s.server.put('INBOX', withFile());
  const id = did();
  await save(s, id, { identityId: 'clint', to: [{ name: 'Alice', address: 'alice@example.test' }], cc: ['carol@example.test'], subject: 'Fwd: Files', text: 'Here you go', forward: { folder: 'INBOX', uid: original } });
  const r = await open(s, copies(s, id)[0].uid);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, {
    draftId: id,
    identityId: 'clint',
    to: [{ name: 'Alice', address: 'alice@example.test' }],
    cc: [{ name: '', address: 'carol@example.test' }],
    bcc: [],
    subject: 'Fwd: Files',
    text: 'Here you go',
    html: null,
    inReplyTo: null,
    replyGone: false,
    attachments: [{ filename: 'plan.pdf', size: 9 }],
    closed: null,
  });
});

test('open: only from the \\Drafts folder; a missing UID is 404; a draft whose send is in doubt says so', async () => {
  const s = build({ smtp: fakeSmtp(breakOff) });
  const inInbox = s.server.put('INBOX', rawMail(DIRECT));
  assert.deepEqual([(await open(s, inInbox, 'INBOX')).status, (await open(s, inInbox, 'INBOX')).body.error], [400, 'not_a_draft']);
  assert.equal((await open(s, 99)).status, 404);
  assert.equal((await request(s.app).get('/api/drafts/open').query({ folder: DRAFTS, uid: 'abc' })).body.error, 'bad_reference');
  const id = did();
  await save(s, id);
  await send(s, id); // uncertain: draft and tombstone kept
  assert.equal((await open(s, copies(s, id)[0].uid)).body.closed, 'sent');
});

test('a foreign draft that is edited: the first save replaces it (UID EXPUNGE) and our copy keeps its attachment and gets an id', async () => {
  const s = build();
  const uid = s.server.put(DRAFTS, withFile('from-phone.pdf', 'foreign-3@phone.test'), ['\\Draft']);
  const opened = await open(s, uid);
  assert.equal(opened.body.replaces, uid);
  assert.deepEqual(opened.body.attachments.map((a) => a.filename), ['from-phone.pdf']);
  const r = await save(s, opened.body.draftId, { replaces: uid, replacesMessageId: opened.body.replacesMessageId, subject: 'Files', text: 'edited here' });
  assert.equal(r.body.cleaned, true);
  const all = s.server.messages(DRAFTS);
  assert.equal(all.length, 1);
  assert.equal(all[0].headers.get('x-mailgeek-draft-id')[0], opened.body.draftId);
  assert.ok(all[0].text.includes(PDF_B64) && all[0].text.includes('edited here'));

  // `replaces` can never point at another of OUR drafts
  const victim = did();
  await save(s, victim, { text: 'not yours' });
  await save(s, did(), { replaces: copies(s, victim)[0].uid, replacesMessageId: copies(s, victim)[0].headers.get('message-id')[0], text: 'attacker' });
  assert.equal(copies(s, victim).length, 1);
});

// ── review fixes (rev 2.2, tests 28–30) ──────────────────────────────────

test('D28 [F1] a forward draft whose original is gone before its first save → 404 original_not_found, nothing appended; a send of it is refused the same way', async () => {
  const s = build();
  const original = s.server.put('INBOX', withFile());
  s.server.remove('INBOX', original);
  const id = did();
  const r = await save(s, id, { forward: { folder: 'INBOX', uid: original }, subject: 'Fwd: Files' });
  assert.equal(r.status, 404);
  assert.equal(r.body.error, 'original_not_found');
  assert.equal(appendsTo(s, DRAFTS).length, 0);
  assert.equal(s.server.messages(DRAFTS).length, 0);

  const sent = await send(s, id, { forward: { folder: 'INBOX', uid: original }, subject: 'Fwd: Files' });
  assert.equal(sent.status, 404);
  assert.equal(sent.body.error, 'original_not_found');
  assert.equal(s.smtp.calls.length, 0);
  assert.equal(s.store.tombstone(id), null, 'a refused send closes nothing');
});

test('D29 [F2] send done on a server without UIDPLUS, an unrelated \\Deleted message in Drafts → no bare EXPUNGE, that message survives, the draft is left', async () => {
  const s = build({ server: fakeImapServer({ capabilities: ['IMAP4rev1', 'MOVE'] }) });
  const planted = s.server.put(DRAFTS, rawMail(['From: clint@clintgeek.com', 'Subject: Someone else is deleting this', 'Message-ID: <planted@example.test>']), ['\\Draft', '\\Deleted']);
  const id = did();
  await save(s, id);
  const r = await send(s, id);
  assert.equal(r.status, 200);
  assert.equal(r.body.state, 'done');
  assert.equal(s.server.names().includes('EXPUNGE'), false, 'a bare EXPUNGE was never sent');
  assert.equal(expunges(s).length, 0);
  assert.equal(s.server.commands('UID STORE').length, 0, 'not even \\Deleted is set');
  assert.ok(s.server.messages(DRAFTS).some((m) => m.uid === planted), 'the unrelated \\Deleted message is still there');
  assert.equal(copies(s, id).length, 1, 'the draft is left in Drafts');
  assert.match(s.logger.text(), /"action":"send-clear","result":"no_uidplus"/);
});

test('D30 [F3] a save with `replaces` whose UID now holds another Message-ID (or that names none) → that message is untouched', async () => {
  const FOREIGN = ['From: clint@clintgeek.com', 'To: alice@example.test', 'Subject: From the phone', 'Message-ID: <foreign-1@phone.test>'];
  const s = build();
  const uid = s.server.put(DRAFTS, rawMail(FOREIGN, 'typed elsewhere'), ['\\Draft']);
  const opened = await open(s, uid);
  s.server.remove(DRAFTS, uid);
  const stranger = s.server.put(DRAFTS, withFile('not-yours.pdf', 'foreign-2@phone.test'), ['\\Draft']);

  const r = await save(s, opened.body.draftId, { replaces: stranger, replacesMessageId: opened.body.replacesMessageId, text: 'edited here' });
  assert.equal(r.status, 200);
  const none = await save(s, did(), { replaces: stranger, text: 'no message id named' });
  assert.equal(none.status, 200);

  assert.ok(s.server.messages(DRAFTS).some((m) => m.uid === stranger), 'the other message is still in Drafts');
  assert.equal(expunges(s).length, 0);
  assert.equal(s.server.commands('UID STORE').length, 0);
  const ours = copies(s, opened.body.draftId);
  assert.equal(ours.length, 1);
  assert.equal(ours[0].text.includes(PDF_B64), false, 'and nothing of it was copied into our draft');
});

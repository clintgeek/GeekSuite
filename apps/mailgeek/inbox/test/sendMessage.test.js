// Composing a send (SENDING_SPEC §3, §4, §6): validation, identity choice,
// reply recipients, threading, footer, and the raw bytes. Synthetic mail only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  validateSendRequest, parseHeaders, pickIdentity, replyRecipients, cleanReferences, cleanMessageId,
  threadingFor, applyFooter, footerLine, buildMessage, newMessageId, SendError, CAPS,
} from '../src/sendMessage.js';
import { IDENTITIES, DIRECT, VIA_GMAIL, rawMail } from './sendFixtures.js';

const ID = '0b9c5a4e-1f2d-4c3b-8a7e-6d5c4b3a2f10';
const ok = (over = {}) => ({ clientId: ID, identityId: 'clint', to: ['alice@example.test'], subject: 'Hi', text: 'Hello', ...over });
const code = (fn) => {
  try { fn(); } catch (err) { assert.ok(err instanceof SendError, String(err)); return err.code; }
  return 'accepted';
};
const v = (over) => code(() => validateSendRequest(ok(over), IDENTITIES));

test('a plain request passes; a client `from` is ignored', () => {
  const r = validateSendRequest(ok({ from: 'ceo@evil.test' }), IDENTITIES);
  assert.equal(r.identity.address, 'clint@clintgeek.com');
  assert.equal(r.from, undefined);
  assert.equal(r.clientId, ID);
});

test('clientId must be a strict UUID (never a path)', () => {
  for (const bad of ['../x', '../../etc/passwd', '', 'abc', `${ID}/..`, `${ID}.eml`, `${ID} `, 42]) {
    assert.equal(v({ clientId: bad }), 'bad_client_id', String(bad));
  }
});

test('unknown identity → 400', () => {
  assert.equal(v({ identityId: 'nope' }), 'unknown_identity');
  assert.equal(v({ identityId: undefined }), 'unknown_identity');
});

test('CR, LF or NUL in subject, display name, address or filename → header_injection', () => {
  assert.equal(v({ subject: 'Hi\r\nBcc: victim@example.test' }), 'header_injection');
  assert.equal(v({ subject: 'Hi\nX: y' }), 'header_injection');
  assert.equal(v({ subject: 'Hi\u0000' }), 'header_injection');
  assert.equal(v({ to: [{ name: 'A\r\nBcc: v@example.test', address: 'a@example.test' }] }), 'header_injection');
  assert.equal(v({ cc: ['a@example.test\r\nBcc: v@example.test'] }), 'header_injection');
  assert.equal(v({ bcc: [{ address: 'a@example.test\u0000' }] }), 'header_injection');
  const att = (filename) => ({ attachments: [{ filename, contentType: 'text/plain', base64: 'eA==' }] });
  assert.equal(v(att('a\r\n.txt')), 'header_injection');
  assert.equal(v(att('a\u0000.txt')), 'header_injection');
});

test('filenames with a path separator or .. → 400; 200 characters max', () => {
  const att = (filename) => ({ attachments: [{ filename, contentType: 'text/plain', base64: 'eA==' }] });
  assert.equal(v(att('../x.txt')), 'bad_filename');
  assert.equal(v(att('a/b.txt')), 'bad_filename');
  assert.equal(v(att('a\\b.txt')), 'bad_filename');
  assert.equal(v(att('x'.repeat(201))), 'filename_too_long');
  assert.equal(v(att('report.pdf')), 'accepted');
});

test('caps: recipients, subject, text, attachment count and size, content type', () => {
  const many = Array.from({ length: 51 }, (_, i) => `r${i}@example.test`);
  assert.equal(v({ to: many }), 'too_many_recipients');
  assert.equal(v({ to: many.slice(0, 20), cc: many.slice(20, 40), bcc: many.slice(40) }), 'too_many_recipients');
  assert.equal(v({ to: many.slice(0, 50) }), 'accepted');
  assert.equal(v({ to: [] }), 'no_recipients');
  assert.equal(v({ to: ['not an address'] }), 'bad_recipient');
  assert.equal(v({ to: ['Alice <alice@example.test>'] }), 'bad_recipient');
  assert.equal(v({ to: [{ name: 'x'.repeat(201), address: 'a@example.test' }] }), 'display_name_too_long');
  assert.equal(v({ subject: 'x'.repeat(999) }), 'subject_too_long');
  assert.equal(v({ text: 'x'.repeat(CAPS.textBytes + 1) }), 'text_too_long');
  const file = (n, b64 = 'eA==') => Array.from({ length: n }, (_, i) => ({ filename: `f${i}.txt`, contentType: 'text/plain', base64: b64 }));
  assert.equal(v({ attachments: file(11) }), 'too_many_attachments');
  const big = 'A'.repeat(Math.ceil((CAPS.attachmentBytes / 2 / 3) + 4) * 4);
  assert.equal(v({ attachments: file(2, big) }), 'attachments_too_large');
  assert.equal(v({ attachments: [{ filename: 'a', contentType: 'text', base64: 'eA==' }] }), 'bad_content_type');
  assert.equal(v({ attachments: [{ filename: 'a', contentType: 'text/plain\r\nX: y', base64: 'eA==' }] }), 'bad_content_type');
  assert.equal(v({ attachments: [{ filename: 'a', contentType: 'text/plain', base64: 'not base64!' }] }), 'bad_attachment');
});

test('inReplyTo / forward refs are checked; both at once is refused', () => {
  assert.equal(v({ inReplyTo: { folder: 'INBOX', uid: 7 } }), 'accepted');
  assert.equal(v({ inReplyTo: { folder: 'INBOX', uid: 0 } }), 'bad_in_reply_to');
  assert.equal(v({ inReplyTo: { folder: 'IN\r\nBOX', uid: 7 } }), 'bad_in_reply_to');
  assert.equal(v({ forward: { folder: 'INBOX', uid: '1e3' } }), 'bad_forward');
  assert.equal(v({ inReplyTo: { folder: 'INBOX', uid: 7 }, forward: { folder: 'INBOX', uid: 8 } }), 'reply_and_forward');
});

// ── pickIdentity (§3) ───────────────────────────────────────────────────

const pick = (lines) => pickIdentity(parseHeaders(rawMail(lines)), IDENTITIES);

test('row 1: direct to clintgeek.com → clintgeek.com, not via Gmail', () => {
  assert.deepEqual(pick(DIRECT), { identityId: 'clint', viaGmail: false });
});

test('row 2: forwarded by Gmail → clintgeek.com, via Gmail', () => {
  assert.deepEqual(pick(VIA_GMAIL), { identityId: 'clint', viaGmail: true });
});

test('row 3: fussymonkey.dev / rallycenter.org (not yet verified) → clintgeek.com', () => {
  const to = (addr) => ['From: x@example.test', `To: ${addr}`, 'Message-ID: <a@b>'];
  assert.deepEqual(pick(to('clint@fussymonkey.dev')), { identityId: 'clint', viaGmail: false });
  assert.deepEqual(pick(to('info@rallycenter.org')), { identityId: 'clint', viaGmail: false });
});

test('forged Gmail headers without the matching X-Forwarded-To → not via Gmail', () => {
  const noFwdTo = VIA_GMAIL.filter((l) => !l.startsWith('X-Forwarded-To'));
  assert.equal(pick(noFwdTo).viaGmail, false);
  const wrongFwdTo = VIA_GMAIL.map((l) => (l.startsWith('X-Forwarded-To') ? 'X-Forwarded-To: attacker@clintgeek.com' : l));
  assert.equal(pick(wrongFwdTo).viaGmail, false);
  const padded = VIA_GMAIL.map((l) => (l.startsWith('X-Forwarded-To') ? 'X-Forwarded-To: clint@clintgeek.com, x@evil.test' : l));
  assert.equal(pick(padded).viaGmail, false);
  // X-Forwarded-To right, but no Gmail mailbox anywhere.
  const noGmail = VIA_GMAIL.filter((l) => !/^(Delivered-To|X-Forwarded-For)/.test(l));
  assert.equal(pick(noGmail).viaGmail, false);
  // A lookalike domain is not Gmail.
  const lookalike = noGmail.concat(['Delivered-To: someone@gmail.com.evil.test']);
  assert.equal(pick(lookalike).viaGmail, false);
});

test('no match → clintgeek.com', () => {
  assert.deepEqual(pick(['From: x@example.test', 'To: list@lists.example.test']), { identityId: 'clint', viaGmail: false });
  assert.deepEqual(pick([]), { identityId: 'clint', viaGmail: false });
});

// ── reply recipients (§3 [G3]) ──────────────────────────────────────────

test('reply-all removes every configured identity address and every duplicate', () => {
  const h = parseHeaders(rawMail([
    'From: Alice <alice@example.test>',
    'Reply-To: Alice Work <ALICE@example.test>',
    'To: Clint <clint@clintgeek.com>, Bob <bob@example.test>, info@RallyCenter.org',
    'Cc: alice@example.test, clint@fussymonkey.dev, Carol <carol@example.test>, bob@example.test',
  ]));
  const all = replyRecipients(h, IDENTITIES, { all: true });
  assert.deepEqual(all.to.map((a) => a.address.toLowerCase()), ['alice@example.test', 'bob@example.test']);
  assert.deepEqual(all.cc.map((a) => a.address), ['carol@example.test']);
  const one = replyRecipients(h, IDENTITIES, { all: false });
  assert.deepEqual(one.to.map((a) => a.address), ['ALICE@example.test']);
  assert.deepEqual(one.cc, []);
});

test('reply goes to From when there is no Reply-To', () => {
  const r = replyRecipients(parseHeaders(rawMail(DIRECT)), IDENTITIES);
  assert.deepEqual(r.to, [{ name: 'Alice Example', address: 'alice@example.test' }]);
});

// ── threading (§4 [G4]) ─────────────────────────────────────────────────

test('a hostile References is reduced to valid tokens: ≤ 20, ≤ 2,000 characters', () => {
  const hundred = Array.from({ length: 100 }, (_, i) => `<t${i}@example.test>`).join(' ');
  const refs = cleanReferences([`<ok@a>\r\nBcc: x@evil.test <${'x'.repeat(5000)}@b> <with space@c> ${hundred}`]);
  assert.ok(refs.length <= 20);
  assert.ok(refs.join(' ').length <= 2000);
  assert.ok(refs.every((t) => /^<[^<>\s]{1,250}>$/.test(t)));
  assert.equal(refs.at(-1), '<t99@example.test>');
  // 20 tokens of 240 characters → trimmed to fit 2,000.
  const long = cleanReferences([Array.from({ length: 20 }, (_, i) => `<${String(i).padStart(3, '0')}${'y'.repeat(236)}@z>`).join(' ')]);
  assert.ok(long.join(' ').length <= 2000);
  assert.ok(long.length < 20 && long.length > 0);
  assert.equal(cleanMessageId(' <a@b> '), '<a@b>');
  assert.equal(cleanMessageId('<a@b> <c@d>'), null);
  assert.equal(cleanMessageId(`<${'x'.repeat(251)}>`), null);
});

test('threadingFor: In-Reply-To is the parent id; References ends with it', () => {
  const t = threadingFor(parseHeaders(rawMail(VIA_GMAIL)));
  assert.equal(t.inReplyTo, '<gmail-1@example.test>');
  assert.deepEqual(t.references, ['<root@example.test>', '<gmail-1@example.test>']);
  const bad = threadingFor(parseHeaders(rawMail(['Message-ID: not-a-token', 'References: junk'])));
  assert.equal(bad.inReplyTo, null);
  assert.deepEqual(bad.references, []);
});

// ── footer (§6) ─────────────────────────────────────────────────────────

const LINE = '\u2014 Sent from clint@clintgeek.com. My Gmail address is being retired; please use this one.';

test('footer text is the spec wording for the clintgeek.com identity', () => {
  assert.equal(footerLine('clint@clintgeek.com'), LINE);
});

test('footer only on a reply to via-Gmail mail; never with noFooter; never twice', () => {
  const f = (text, o) => applyFooter(text, { address: 'clint@clintgeek.com', viaGmail: true, isReply: true, noFooter: false, ...o });
  assert.equal(f('Hi'), `Hi\n\n${LINE}`);
  assert.equal(f('Hi', { viaGmail: false }), 'Hi');
  assert.equal(f('Hi', { isReply: false }), 'Hi');
  assert.equal(f('Hi', { noFooter: true }), 'Hi');
  assert.equal(f(`Hi\n\n${LINE}`), `Hi\n\n${LINE}`);
  assert.equal(f(`Hi\n\n${LINE}\n`), `Hi\n\n${LINE}\n`);
});

// ── bytes (§4 [G3]) ─────────────────────────────────────────────────────

test('Bcc is in the envelope and nowhere in the bytes', async () => {
  const req = validateSendRequest(ok({
    to: [{ name: 'Alice', address: 'alice@example.test' }],
    cc: ['carol@example.test'],
    bcc: ['hidden.person@secret.test', 'ALICE@example.test'],
  }), IDENTITIES);
  const out = await buildMessage({ ...req, attachments: req.attachments, messageId: newMessageId(req.identity), references: [] });
  const raw = out.raw.toString('latin1');
  assert.ok(!/hidden\.person|secret\.test/i.test(raw), 'Bcc address leaked into the bytes');
  assert.ok(!/^bcc:/im.test(raw), 'a Bcc header is in the bytes');
  assert.deepEqual(out.envelope, { from: 'clint@clintgeek.com', to: ['alice@example.test', 'carol@example.test', 'hidden.person@secret.test'] });
  assert.match(raw, /^From: Clint <clint@clintgeek\.com>$/m);
  assert.match(raw, /^Message-ID: <[0-9a-f-]{36}@clintgeek\.com>$/m);
});

test('a sender-rule mismatch is refused before any bytes exist', async () => {
  const bad = { ...IDENTITIES[0], smtp: { ...IDENTITIES[0].smtp, user: 'clint@fussymonkey.dev' } };
  await assert.rejects(
    buildMessage({ identity: bad, to: [{ name: '', address: 'a@example.test' }], cc: [], bcc: [], subject: 's', text: 't', attachments: [], messageId: '<x@clintgeek.com>' }),
    (err) => err instanceof SendError && err.status === 503 && err.code === 'sending_misconfigured',
  );
});

import test from 'node:test';
import assert from 'node:assert/strict';
import nodemailer from 'nodemailer';
import { build, quiet } from './helpers.js';
import { createSmtpDoor, isPrivateAddress } from '../src/smtpDoor.js';
import { rewriteFrom, formatFrom } from '../src/rawMessage.js';

test('rewriteFrom: swaps the address, keeps the name, adds Reply-To, leaves the body alone', () => {
  const body = Buffer.from([0x48, 0x69, 0xff, 0xfe, 0x0d, 0x0a]);
  const raw = Buffer.concat([
    Buffer.from('Received: from x\r\nFrom: "Zulip Server" <noreply@zulip.example>\r\nTo: a@example.org\r\nSubject: A long\r\n subject line\r\nBcc: secret@example.org\r\n\r\n', 'latin1'),
    body,
  ]);
  const out = rewriteFrom(raw, { fromAddress: 'box@example.com' });
  const text = out.raw.toString('latin1');
  const [head] = text.split('\r\n\r\n');
  assert.match(head, /^From: "Zulip Server" <box@example\.com>$/m);
  assert.match(head, /^Reply-To: noreply@zulip\.example$/m);
  assert.equal(/zulip\.example>/.test(head), false);
  assert.equal(/Bcc/i.test(head), false, 'a Bcc header is never relayed');
  assert.match(head, /^Subject: A long\r\n subject line$/m, 'other headers keep their folding');
  assert.equal(out.subject, 'A long subject line');
  assert.deepEqual(out.raw.subarray(out.raw.length - body.length), body, 'the body is byte-identical');
});

test('rewriteFrom: an existing Reply-To wins; a missing From is added; same address adds nothing', () => {
  const withReply = rewriteFrom(Buffer.from('From: a@x.test\r\nReply-To: r@x.test\r\n\r\nhi'), { fromAddress: 'box@example.com' }).raw.toString();
  assert.equal(withReply.match(/Reply-To/g).length, 1);
  assert.match(withReply, /Reply-To: r@x\.test/);

  const noFrom = rewriteFrom(Buffer.from('Subject: s\n\nhi'), { fromAddress: 'box@example.com', defaultName: 'GeekSuite' }).raw.toString();
  assert.match(noFrom, /^From: "GeekSuite" <box@example\.com>\nSubject: s\n\nhi$/);

  const same = rewriteFrom(Buffer.from('From: Box <BOX@example.com>\r\n\r\nhi'), { fromAddress: 'box@example.com' }).raw.toString();
  assert.equal(/Reply-To/.test(same), false);

  const twice = rewriteFrom(Buffer.from('From: a@x.test\r\nFrom: b@y.test\r\n\r\nhi'), { fromAddress: 'box@example.com' }).raw.toString();
  assert.equal(twice.match(/^From:/gm).length, 1);
});

test('formatFrom: quotes, keeps encoded words, drops what cannot go in a header', () => {
  assert.equal(formatFrom('Book "Geek"', 'a@b.test'), '"Book \\"Geek\\"" <a@b.test>');
  assert.equal(formatFrom('=?UTF-8?B?w6k=?=', 'a@b.test'), '=?UTF-8?B?w6k=?= <a@b.test>');
  assert.equal(formatFrom('x\r\nBcc: y@z.test', 'a@b.test'), '"x Bcc: y@z.test" <a@b.test>');
  assert.equal(formatFrom('', 'a@b.test'), 'a@b.test');
});

test('isPrivateAddress', () => {
  for (const ok of ['127.0.0.1', '192.168.1.59', '10.0.0.4', '172.18.0.5', '::ffff:192.168.1.17', '::1', 'fd00::1']) {
    assert.equal(isPrivateAddress(ok), true, ok);
  }
  for (const no of ['8.8.8.8', '172.32.0.1', '100.64.0.1', '::ffff:1.2.3.4', '2001:db8::1', '', 'nonsense']) {
    assert.equal(isPrivateAddress(no), false, no);
  }
});

async function withDoor(env, fn) {
  const ctx = build(env);
  const door = createSmtpDoor({ config: ctx.config, clients: ctx.clients, core: ctx.core, logger: quiet });
  const { port } = await door.listen(0, '127.0.0.1');
  const client = (user, pass) =>
    nodemailer.createTransport({ host: '127.0.0.1', port, secure: false, ignoreTLS: true, auth: user ? { user, pass } : undefined });
  try {
    await fn({ ...ctx, client });
  } finally {
    await door.close();
  }
}

test('smtp door: a signed-in client is relayed with the upstream address', async () => {
  await withDoor({}, async ({ clients, transport, store, client }) => {
    const { key } = clients.create({ name: 'zulip' });
    const info = await client('zulip', key).sendMail({
      from: '"Zulip" <noreply@zulip.example>',
      to: 'a@example.org',
      bcc: 'hidden@example.org',
      subject: 'Hello from SMTP',
      text: 'Line one.\r\n.A line that starts with a dot.\r\n',
    });
    assert.match(info.response, /Accepted and relayed/);
    const m = transport.sent[0];
    assert.deepEqual(m.envelope, { from: 'box@example.com', to: ['a@example.org', 'hidden@example.org'] });
    const text = m.raw.toString('latin1');
    assert.match(text, /^From: "Zulip" <box@example\.com>$/m);
    assert.match(text, /^Reply-To: noreply@zulip\.example$/m);
    assert.equal(/hidden@example\.org/.test(text), false);
    assert.match(text, /\.A line that starts with a dot\./);
    const [entry] = store.listLog();
    assert.equal(entry.door, 'smtp');
    assert.equal(entry.client, 'zulip');
    assert.equal(entry.subject, 'Hello from SMTP');
    assert.equal(entry.status, 'sent');
  });
});

test('smtp door: no sign-in, a wrong key, or another client\'s key are all refused', async () => {
  await withDoor({}, async ({ clients, transport, client }) => {
    const { key } = clients.create({ name: 'zulip' });
    clients.create({ name: 'nextcloud' });
    const msg = { from: 'x@y.test', to: 'a@example.org', subject: 's', text: 't' };
    await assert.rejects(client().sendMail(msg));
    await assert.rejects(client('zulip', 'mg_wrong').sendMail(msg), /535|Invalid/);
    await assert.rejects(client('nextcloud', key).sendMail(msg), /535|Invalid/);
    assert.equal(transport.sent.length, 0);
  });
});

test('smtp door: limits and upstream failures come back as SMTP errors', async () => {
  await withDoor({ DEFAULT_HOURLY_LIMIT: '1' }, async ({ clients, transport, client }) => {
    const { key } = clients.create({ name: 'zulip' });
    const msg = { from: 'x@y.test', to: 'a@example.org', subject: 's', text: 't' };
    await client('zulip', key).sendMail(msg);
    await assert.rejects(client('zulip', key).sendMail(msg), (err) => err.responseCode === 452);

    const { key: key2 } = clients.create({ name: 'other' });
    transport.failWith(new Error('upstream down'));
    await assert.rejects(client('other', key2).sendMail(msg), (err) => err.responseCode === 451);
  });
});

test('smtp door: a client disabled mid-connection cannot finish a send', async () => {
  await withDoor({}, async ({ clients, transport, client }) => {
    const { key } = clients.create({ name: 'zulip' });
    const pooled = nodemailer.createTransport({ ...client('zulip', key).options, pool: true, maxConnections: 1 });
    const msg = { from: 'x@y.test', to: 'a@example.org', subject: 's', text: 't' };
    await pooled.sendMail(msg);
    clients.update('zulip', { enabled: false });
    await assert.rejects(pooled.sendMail(msg));
    pooled.close();
    assert.equal(transport.sent.length, 1);
  });
});

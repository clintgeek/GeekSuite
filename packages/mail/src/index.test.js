import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createMailClient, MailGeekError } from './index.js';

const reply = (status, body) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });

test('not configured: says so and calls nothing', async () => {
  let called = 0;
  const client = createMailClient({ url: '', key: '', fetch: async () => { called += 1; } });
  assert.deepEqual(await client.send({ to: 'a@example.org', subject: 's', text: 't' }), { sent: false, reason: 'mailgeek_not_configured' });
  assert.equal(called, 0);
});

test('sends multipart with the key, fields as JSON and files as files', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mail-sdk-'));
  const file = path.join(dir, 'book.epub');
  fs.writeFileSync(file, Buffer.from([1, 2, 3, 255]));
  let seen;
  const client = createMailClient({
    url: 'http://mailgeek:1850/',
    key: 'mg_test',
    fetch: async (url, init) => {
      seen = { url, init };
      return reply(200, { sent: true, messageId: '<1@x>' });
    },
  });
  try {
    const out = await client.send({
      to: 'kindle@example.org',
      subject: 'A book',
      text: 'Attached.',
      tag: 'kindle',
      attachments: [{ path: file, contentType: 'application/epub+zip' }, { filename: 'note.txt', content: 'hi' }],
    });
    assert.deepEqual(out, { sent: true, messageId: '<1@x>' });
    assert.equal(seen.url, 'http://mailgeek:1850/api/send');
    assert.equal(seen.init.headers.Authorization, 'Bearer mg_test');
    const message = JSON.parse(seen.init.body.get('message'));
    assert.equal(message.to, 'kindle@example.org');
    assert.equal(message.tag, 'kindle');
    assert.deepEqual(message.attachments, [
      { filename: 'book.epub', contentType: 'application/epub+zip' },
      { filename: 'note.txt', contentType: 'application/octet-stream' },
    ]);
    const files = seen.init.body.getAll('attachments');
    assert.equal(files.length, 2);
    assert.deepEqual(Buffer.from(await files[0].arrayBuffer()), Buffer.from([1, 2, 3, 255]));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a refusal, a non-JSON reply and a dead network all throw: never a quiet success', async () => {
  const make = (fetch) => createMailClient({ url: 'http://m', key: 'k', fetch });
  const msg = { to: 'a@example.org', subject: 's', text: 't' };
  await assert.rejects(
    make(async () => reply(502, { sent: false, error: { message: 'upstream said no', code: 'UPSTREAM_FAILED' } })).send(msg),
    (err) => err instanceof MailGeekError && err.code === 'UPSTREAM_FAILED' && err.status === 502 && /upstream said no/.test(err.message),
  );
  await assert.rejects(make(async () => reply(200, '<html>nginx</html>')).send(msg), MailGeekError);
  await assert.rejects(make(async () => reply(200, { sent: false })).send(msg), MailGeekError);
  await assert.rejects(
    make(async () => { throw new Error('ECONNREFUSED'); }).send(msg),
    (err) => err.code === 'MAILGEEK_UNREACHABLE',
  );
});

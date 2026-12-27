// Attachment download (INBOX_SPEC \u00a74.2 item 7; Gemmy #4965 "H1"): gated like
// the message, a download and nothing else, under a cleaned filename.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { safeFilename, contentDisposition, parseAttachmentIndex, ATTACHMENT_MAX_BYTES } from '../src/attachments.js';

const OWNER = 'owner-123';
const config = { ownerUserId: OWNER, baseGeekUrl: 'http://basegeek.test', publicOrigin: 'https://mail.clintgeek.com', allowedOrigins: ['https://mail.clintgeek.com'], staticDir: '' };
const quiet = { error() {}, warn() {}, info() {} };

const HTML_FILE = '<html><script>alert(document.cookie)</script></html>';
const PDF_BYTES = Buffer.from([0x25, 0x50, 0x44, 0x46, 0x2d, 0x00, 0xff, 0xfe, 0x0d, 0x0a, 0x80]);
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');

// Parts, in wire order: the body, an inline cid: picture (not a listed file),
// an HTML file whose name tries a path, a header break and a quote, then a PDF
// with a non-ASCII name.
const RAW = Buffer.from([
  'From: Mallory <m@example.com>',
  'To: clint@clintgeek.com',
  'Subject: Files',
  'Date: Thu, 24 Dec 2026 10:00:00 +0000',
  'MIME-Version: 1.0',
  'Content-Type: multipart/mixed; boundary="m"',
  '',
  '--m',
  'Content-Type: text/html; charset=utf-8',
  '',
  '<p>See attached <img src="cid:logo@x"></p>',
  '--m',
  'Content-Type: image/png',
  'Content-Transfer-Encoding: base64',
  'Content-ID: <logo@x>',
  'Content-Disposition: inline; filename="logo.png"',
  '',
  PNG.toString('base64'),
  '--m',
  'Content-Type: text/html; charset=utf-8',
  "Content-Disposition: attachment; filename*=UTF-8''..%2F..%2Fetc%2Fpass%22wd%0D%0ASet-Cookie%3A%20x%3D1%5C.html",
  '',
  HTML_FILE,
  '--m',
  'Content-Type: application/pdf',
  'Content-Transfer-Encoding: base64',
  "Content-Disposition: attachment; filename*=UTF-8''Rechnung%20%C3%BCber%20100%E2%82%AC%20(M%C3%A4rz).pdf",
  '',
  PDF_BYTES.toString('base64'),
  '--m--',
  '',
].join('\r\n'));

function fakeMailbox() {
  const calls = [];
  return { calls, async fetchSource(folder, uid) { calls.push(['fetchSource', folder, uid]); return uid === 7 ? { source: RAW, seen: true, flagged: false } : null; } };
}
const authAs = (who) => (req, res, next) => {
  if (who === 'none') return res.status(401).json({ message: 'Authentication token required' });
  if (who === 'second_factor') return res.status(403).json({ error: 'second_factor_required', code: 'SECOND_FACTOR_REQUIRED' });
  req.user = { id: who, family: 'fam-1' };
  return next();
};
function build({ gated = OWNER, attachmentMaxBytes } = {}) {
  const mailbox = fakeMailbox();
  return { mailbox, app: createApp({ mailbox, config, logger: quiet, authGated: authAs(gated), authSession: authAs(gated), attachmentMaxBytes }) };
}
/** supertest, with the body kept as raw bytes whatever the type. */
const get = (app, path) => request(app).get(path).buffer(true).parse((res, done) => {
  const chunks = [];
  res.on('data', (c) => chunks.push(c));
  res.on('end', () => done(null, Buffer.concat(chunks)));
});
const BASE = '/api/folders/INBOX/messages/7/attachments';

test('the message lists its files with the index to download each by; the inline picture is not one', async () => {
  const { app } = build();
  const r = await request(app).get('/api/folders/INBOX/messages/7');
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.attachments.map((a) => a.index), [0, 1]);
  assert.match(r.body.attachments[0].filename, /\.html$/);
  assert.equal(r.body.attachments[1].filename, 'Rechnung über 100€ (März).pdf');
});

test('no session, no passkey, or not the owner: refused, and nothing is read from the mailbox', async () => {
  for (const [gated, status] of [['none', 401], ['second_factor', 403], ['someone-else', 403]]) {
    const { app, mailbox } = build({ gated });
    const r = await request(app).get(`${BASE}/0`);
    assert.equal(r.status, status, gated);
    assert.equal(r.headers['content-disposition'], undefined);
    assert.equal(mailbox.calls.length, 0, gated);
  }
});

test('a file comes back byte for byte, as a download and nothing else', async () => {
  const { app } = build();
  const r = await get(app, `${BASE}/1`);
  assert.equal(r.status, 200);
  assert.ok(Buffer.isBuffer(r.body) && r.body.equals(PDF_BYTES));
  assert.equal(r.headers['content-length'], String(PDF_BYTES.length));
  // The sender said application/pdf; the browser is told nothing it could show.
  assert.equal(r.headers['content-type'], 'application/octet-stream');
  assert.match(r.headers['content-disposition'], /^attachment; /);
  assert.equal(r.headers['x-content-type-options'], 'nosniff');
  assert.equal(r.headers['content-security-policy'], "default-src 'none'; sandbox");
  assert.equal(r.headers['cache-control'], 'no-store');
  assert.equal(r.headers['x-frame-options'], 'DENY');
});

test('an HTML attachment is never served as HTML or inline', async () => {
  const { app } = build();
  const r = await get(app, `${BASE}/0`);
  assert.equal(r.status, 200);
  assert.equal(r.body.toString('utf8').trim(), HTML_FILE);
  assert.equal(r.headers['content-type'], 'application/octet-stream');
  assert.doesNotMatch(r.headers['content-disposition'], /inline/i);
  assert.match(r.headers['content-disposition'], /^attachment; /);
  assert.equal(r.headers['content-security-policy'], "default-src 'none'; sandbox");
});

test('the filename is cleaned: no path, no header break, no quote; the full name rides RFC 5987', async () => {
  const { app } = build();
  const evil = (await get(app, `${BASE}/0`)).headers['content-disposition'];
  assert.equal(evil, 'attachment; filename="etc_pass_wdSet-Cookie_ x=1_.html"; filename*=UTF-8\'\'etc_pass_wdSet-Cookie_%20x%3D1_.html');
  assert.equal((await get(app, `${BASE}/0`)).headers['set-cookie'], undefined);
  const pdf = (await get(app, `${BASE}/1`)).headers['content-disposition'];
  assert.equal(pdf, 'attachment; filename="Rechnung _ber 100_ (M_rz).pdf"; filename*=UTF-8\'\'Rechnung%20%C3%BCber%20100%E2%82%AC%20%28M%C3%A4rz%29.pdf');
});

test('safeFilename', () => {
  const cases = [
    ['report.pdf', 'report.pdf'],
    ['../../etc/passwd', 'etc_passwd'],
    ['..\\..\\boot.ini', 'boot.ini'],
    ['/abs/path.txt', 'abs_path.txt'],
    ['.htaccess', 'htaccess'],
    ['...', 'attachment'],
    ['', 'attachment'],
    [undefined, 'attachment'],
    [null, 'attachment'],
    [{ toString() { return 'x'; } }, 'attachment'],
    ['a\r\nb\u0000c\u001f.txt', 'abc.txt'],
    ['invoice\u202efdp.exe', 'invoicefdp.exe'], // right-to-left override: would read "invoiceexe.pdf"
    ['"quoted" \'name\'.txt', 'quoted_ _name_.txt'],
    ['a<b>c|d?e*f:g.txt', 'a_b_c_d_e_f_g.txt'],
    ['  spaced   out .txt  ', 'spaced out .txt'],
    ['trailing.dots...', 'trailing.dots'],
    ['naïve résumé.docx', 'naïve résumé.docx'],
    ['bad\ud800surrogate.txt', 'badsurrogate.txt'],
  ];
  for (const [raw, want] of cases) assert.equal(safeFilename(raw), want, JSON.stringify(raw));
  const long = safeFilename(`${'x'.repeat(400)}.tar.gz`);
  assert.ok(long.length <= 120 && long.endsWith('.gz'), long);
  // Whatever goes in, nothing unsafe comes out, and the header is one clean line.
  for (const raw of ['\r\nX-Evil: 1', 'a";b=c', '%0d%0a', "it's*(1).txt", 'x'.repeat(5000), '\u2028\u2029\ufeff', '🎄 karte.png']) {
    const name = safeFilename(raw);
    assert.doesNotMatch(name, /[\u0000-\u001f\u007f-\u009f/\\"'<>|:*?]/, JSON.stringify(raw)); // eslint-disable-line no-control-regex
    const header = contentDisposition(raw);
    assert.match(header, /^attachment; filename="[\x20-\x7e]*"; filename\*=UTF-8''[A-Za-z0-9!#$&+.^_`|~%-]+$/, header);
    assert.equal((header.match(/"/g) || []).length, 2, header);
    assert.equal(decodeURIComponent(header.split("filename*=UTF-8''")[1]), name);
  }
});

test('the index is 0 to 999 in digits; anything else is refused before the mailbox is read', async () => {
  for (const raw of ['abc', '-1', '1.5', '1e2', '0x1', '1000', ' 1', '']) assert.equal(parseAttachmentIndex(raw), null, raw);
  assert.equal(parseAttachmentIndex('0'), 0);
  assert.equal(parseAttachmentIndex('999'), 999);
  const { app, mailbox } = build();
  for (const bad of ['abc', '-1', '1.5', '1000', '0%200', '0%00']) {
    const r = await request(app).get(`${BASE}/${bad}`);
    assert.equal(r.status, 400, bad);
    assert.equal(r.body.error, 'bad_attachment');
  }
  assert.equal((await request(app).get('/api/folders/INBOX/messages/x/attachments/0')).status, 400);
  assert.equal(mailbox.calls.length, 0);
});

test('no such file or message: 404, with no download headers', async () => {
  const { app } = build();
  for (const path of [`${BASE}/2`, `${BASE}/999`, '/api/folders/INBOX/messages/8/attachments/0']) {
    const r = await request(app).get(path);
    assert.equal(r.status, 404, path);
    assert.equal(r.body.error, 'not_found');
    assert.equal(r.headers['content-disposition'], undefined);
    assert.equal(r.headers['cache-control'], 'no-store');
  }
});

test('the inline cid: picture cannot be fetched as a file: indexes count listed files only', async () => {
  const { app } = build();
  const first = await get(app, `${BASE}/0`);
  assert.ok(!first.body.equals(PNG));
  const second = await get(app, `${BASE}/1`);
  assert.ok(!second.body.equals(PNG));
});

test('a file over the size cap is refused whole: 413, no bytes', async () => {
  assert.equal(ATTACHMENT_MAX_BYTES, 70 * 1024 * 1024);
  const { app } = build({ attachmentMaxBytes: PDF_BYTES.length - 1 });
  const r = await request(app).get(`${BASE}/1`);
  assert.equal(r.status, 413);
  assert.equal(r.body.error, 'attachment_too_large');
  assert.equal(r.headers['content-disposition'], undefined);
  const { app: atCap } = build({ attachmentMaxBytes: PDF_BYTES.length });
  assert.equal((await get(atCap, `${BASE}/1`)).status, 200);
});

test('reading only: there is no way to write to an attachment', async () => {
  const { app, mailbox } = build();
  for (const method of ['post', 'put', 'delete']) {
    const r = await request(app)[method](`${BASE}/0`).set('Origin', 'https://mail.clintgeek.com');
    assert.equal(r.status, 404, method);
  }
  assert.equal(mailbox.calls.length, 0);
});

test('downloads run one at a time, in order; with two waiting, the next is told to come back', async () => {
  // A mailbox whose reads finish only when the test says so.
  const gates = [];
  const calls = [];
  const mailbox = { async fetchSource(folder, uid) { calls.push(uid); await new Promise((r) => gates.push(r)); return uid === 7 ? { source: RAW, seen: true, flagged: false } : null; } };
  const app = createApp({ mailbox, config, logger: quiet, authGated: authAs(OWNER), authSession: authAs(OWNER) });
  const server = app.listen(0);
  try {
    const url = (path) => `http://127.0.0.1:${server.address().port}${path}`;
    const tick = () => new Promise((r) => setTimeout(r, 40));
    const first = fetch(url(`${BASE}/1`));
    await tick();
    const second = fetch(url(`${BASE}/0`));
    const third = fetch(url('/api/folders/INBOX/messages/8/attachments/0'));
    await tick();
    // Only the first has reached the mailbox; two wait; a fourth is refused at once.
    assert.deepEqual(calls, [7]);
    const fourth = await fetch(url(`${BASE}/1`));
    assert.equal(fourth.status, 429);
    assert.equal((await fourth.json()).error, 'busy');
    assert.equal(fourth.headers.get('retry-after'), '5');
    assert.deepEqual(calls, [7]);
    // A refused index is not a download and never waits.
    assert.equal((await fetch(url(`${BASE}/abc`))).status, 400);
    gates.shift()();
    const r1 = await first;
    assert.equal(r1.status, 200);
    assert.ok(Buffer.from(await r1.arrayBuffer()).equals(PDF_BYTES));
    await tick();
    assert.deepEqual(calls, [7, 7]);
    gates.shift()();
    assert.equal((await second).status, 200);
    await tick();
    assert.deepEqual(calls, [7, 7, 8]);
    gates.shift()();
    assert.equal((await third).status, 404); // a miss gives its turn up too
    // The line is free again.
    const again = fetch(url(`${BASE}/1`));
    await tick();
    gates.shift()();
    assert.equal((await again).status, 200);
  } finally {
    server.closeAllConnections?.();
    await new Promise((r) => server.close(r));
  }
});

test('a mailbox error in one download does not block the next', async () => {
  let n = 0;
  const mailbox = { async fetchSource() { n += 1; if (n === 1) throw Object.assign(new Error('imap down'), { code: 'ETIMEDOUT' }); return { source: RAW, seen: true, flagged: false }; } };
  const app = createApp({ mailbox, config, logger: quiet, authGated: authAs(OWNER), authSession: authAs(OWNER) });
  assert.equal((await request(app).get(`${BASE}/1`)).status, 502);
  assert.equal((await get(app, `${BASE}/1`)).status, 200);
});

test('a client that gives up mid-read does not wedge the line: the next download still comes (Gemmy #5334)', async () => {
  const gates = [];
  const calls = [];
  const mailbox = { async fetchSource(folder, uid) { calls.push(uid); await new Promise((r) => gates.push(r)); return { source: RAW, seen: true, flagged: false }; } };
  const app = createApp({ mailbox, config, logger: quiet, authGated: authAs(OWNER), authSession: authAs(OWNER) });
  const server = app.listen(0);
  try {
    const url = (path) => `http://127.0.0.1:${server.address().port}${path}`;
    const tick = (ms = 60) => new Promise((r) => setTimeout(r, ms));
    // 1. Aborted while the mailbox read is in flight.
    const stop = new AbortController();
    const first = fetch(url(`${BASE}/1`), { signal: stop.signal }).catch((err) => err);
    await tick();
    assert.deepEqual(calls, [7]);
    stop.abort();
    assert.equal((await first).name, 'AbortError');
    await tick(); // the server has seen the socket close
    gates.shift()(); // the read finishes for nobody
    await tick();
    // 2. The line is free: the next download is read and answered.
    const second = fetch(url(`${BASE}/1`), { signal: AbortSignal.timeout(3000) });
    await tick();
    assert.deepEqual(calls, [7, 7]);
    gates.shift()();
    const r2 = await second;
    assert.equal(r2.status, 200);
    assert.ok(Buffer.from(await r2.arrayBuffer()).equals(PDF_BYTES));
    // 3. Aborted while waiting its turn: never read at all, and the one after still comes.
    const third = fetch(url(`${BASE}/1`), { signal: AbortSignal.timeout(3000) });
    await tick();
    const stop4 = new AbortController();
    const fourth = fetch(url(`${BASE}/0`), { signal: stop4.signal }).catch((err) => err);
    await tick();
    stop4.abort();
    await fourth;
    await tick();
    gates.shift()();
    assert.equal((await third).status, 200);
    await tick();
    assert.deepEqual(calls, [7, 7, 7]); // the fourth never reached the mailbox
    const fifth = fetch(url(`${BASE}/1`), { signal: AbortSignal.timeout(3000) });
    await tick();
    gates.shift()();
    assert.equal((await fifth).status, 200);
  } finally {
    server.closeAllConnections?.();
    await new Promise((r) => server.close(r));
  }
});

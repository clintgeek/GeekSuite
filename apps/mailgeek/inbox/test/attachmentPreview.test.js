// Photos and PDFs open in the app (READING_SPEC R5), the server's part: which
// files may be shown is decided by their bytes, and a picture leaves only
// through /img/ under a token for that one file. Made-up mail only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createImageSigner } from '../src/imageToken.js';
import { previewKind, PREVIEW_IMAGE_MAX_BYTES, PREVIEW_PDF_MAX_BYTES } from '../src/attachments.js';
import { createApp } from '../src/app.js';

const KEY = Buffer.alloc(32, 7);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(40, 3)]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(24, 1)]);
const HTML = Buffer.from('<!doctype html><html><script>alert(document.cookie)</script></html>');
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><rect width="9" height="9"/></svg>');
const PDF = Buffer.from('%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n');
const HEIC = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypheic'), Buffer.alloc(4), Buffer.from('mif1heic')]);

const OWNER = 'owner-123';
const config = { ownerUserId: OWNER, baseGeekUrl: 'http://basegeek.test', publicOrigin: 'https://mail.clintgeek.com', allowedOrigins: ['https://mail.clintgeek.com'], staticDir: '', imap: null };
const quiet = { error() {}, warn() {}, info() {} };
const authAs = (who) => (req, res, next) => { if (who === 'none') return res.status(401).json({ message: 'no' }); req.user = { id: who }; return next(); };

/** A letter with these files attached: [{ name, type, bytes }]. */
function mailWith(files) {
  const lines = ['From: Ann <ann@x.test>', 'To: me@x.test', 'Subject: Files', 'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary="m"', '', '--m', 'Content-Type: text/plain', '', 'see attached'];
  for (const f of files) lines.push('--m', `Content-Type: ${f.type}; name="${f.name}"`, 'Content-Transfer-Encoding: base64', `Content-Disposition: attachment; filename="${f.name}"`, '', f.bytes.toString('base64').replace(/.{76}/g, '$&\r\n'));
  lines.push('--m--', '');
  return Buffer.from(lines.join('\r\n'));
}
function build(files, { gated = OWNER, signer = createImageSigner({ key: KEY }) } = {}) {
  const raw = mailWith(files);
  let reads = 0;
  const mailbox = { async fetchSource(folder, uid) { reads += 1; return folder === 'INBOX' && uid === 7 ? { source: raw, seen: true, flagged: false } : null; } };
  const app = createApp({ mailbox, config, logger: quiet, authGated: authAs(gated), authSession: authAs(gated), imageSigner: signer, triage: null });
  return { app, signer, reads: () => reads };
}
const bytes = (req) => req.buffer(true).parse((res, cb) => { const c = []; res.on('data', (d) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); });
const imgPath = (url) => url.replace('https://mail.clintgeek.com', '');
const att = (signer, index, extra = {}) => `/img/${signer.sign({ kind: 'att', ref: String(index), folder: 'INBOX', uid: 7, ...extra })}`;

test('previewKind goes by the bytes and the size, never by a name', () => {
  assert.equal(previewKind(JPEG), 'image');
  assert.equal(previewKind(PNG), 'image');
  assert.equal(previewKind(PDF), 'pdf');
  for (const [what, b] of [['html', HTML], ['svg', SVG], ['heic', HEIC], ['empty', Buffer.alloc(0)], ['text', Buffer.from('hello there, plain words')]]) assert.equal(previewKind(b), null, what);
  assert.equal(previewKind('not a buffer'), null);
  const big = (head, size) => { const b = Buffer.alloc(size, 0); head.copy(b); return b; };
  assert.equal(previewKind(big(JPEG, PREVIEW_IMAGE_MAX_BYTES)), 'image');
  assert.equal(previewKind(big(JPEG, PREVIEW_IMAGE_MAX_BYTES + 1)), null);
  assert.equal(previewKind(big(PDF, PREVIEW_PDF_MAX_BYTES)), 'pdf');
  assert.equal(previewKind(big(PDF, PREVIEW_PDF_MAX_BYTES + 1)), null);
});

test('a JPEG attachment is listed as a picture with its own /img/ address, which serves it locked down', async () => {
  const { app } = build([{ name: 'photo.jpg', type: 'image/jpeg', bytes: JPEG }, { name: 'notes.txt', type: 'text/plain', bytes: Buffer.from('some plain notes here') }]);
  const r = await request(app).get('/api/folders/INBOX/messages/7');
  assert.equal(r.status, 200);
  const [photo, notes] = r.body.attachments;
  assert.equal(photo.preview, 'image');
  assert.match(photo.previewUrl, /^https:\/\/mail\.clintgeek\.com\/img\/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/);
  assert.deepEqual(notes, { index: 1, filename: 'notes.txt', contentType: 'text/plain', size: notes.size });
  // No session is needed and none is sent: the token alone names the file.
  const img = await bytes(request(build([{ name: 'photo.jpg', type: 'image/jpeg', bytes: JPEG }], { gated: 'none' }).app).get(imgPath(photo.previewUrl)));
  assert.equal(img.status, 200);
  assert.equal(img.headers['content-type'], 'image/jpeg');
  assert.equal(img.headers['x-content-type-options'], 'nosniff');
  assert.equal(img.headers['content-security-policy'], "default-src 'none'; sandbox");
  assert.ok(img.body.equals(JPEG));
});

test('a file named photo.jpg whose bytes are HTML or SVG gets no preview and is never served from /img/', async () => {
  for (const [what, evil] of [['html', HTML], ['svg', SVG]]) {
    const { app, signer } = build([{ name: 'photo.jpg', type: 'image/jpeg', bytes: evil }]);
    const r = await request(app).get('/api/folders/INBOX/messages/7');
    const [file] = r.body.attachments;
    assert.equal(file.preview, undefined, what);
    assert.equal(file.previewUrl, undefined, what);
    // Even a token made for it (one the server itself would never hand out) gets nothing.
    const forged = await bytes(request(app).get(att(signer, 0)));
    assert.equal(forged.status, 415, what);
    assert.equal(forged.body.length, 0, what);
    assert.equal(forged.headers['content-security-policy'], "default-src 'none'; sandbox");
  }
});

test('a token for one attachment cannot fetch another', async () => {
  const { app, signer } = build([{ name: 'a.jpg', type: 'image/jpeg', bytes: JPEG }, { name: 'b.png', type: 'image/png', bytes: PNG }]);
  const r = await request(app).get('/api/folders/INBOX/messages/7');
  const [a, b] = r.body.attachments;
  assert.notEqual(a.previewUrl, b.previewUrl);
  assert.ok((await bytes(request(app).get(imgPath(a.previewUrl)))).body.equals(JPEG));
  assert.ok((await bytes(request(app).get(imgPath(b.previewUrl)))).body.equals(PNG));
  // The index is inside the signed part: changing it breaks the signature.
  const [payload, sig] = imgPath(a.previewUrl).slice(5).split('.');
  const claim = JSON.parse(Buffer.from(payload, 'base64url').toString());
  assert.equal(claim.r, '0');
  const other = Buffer.from(JSON.stringify({ ...claim, r: '1' })).toString('base64url');
  assert.equal((await request(app).get(`/img/${other}.${sig}`)).status, 403);
  // Nor another letter, nor a file that is not there, nor an index that is not a number.
  assert.equal((await request(app).get(att(signer, 0, { uid: 8 }))).status, 404);
  assert.equal((await request(app).get(att(signer, 5))).status, 404);
  assert.equal((await request(app).get(att(signer, 0, { ref: '0;1' }))).status, 404);
  assert.equal((await request(app).get(att(signer, 0, { ref: '-1' }))).status, 404);
  assert.equal((await request(build([{ name: 'a.jpg', type: 'image/jpeg', bytes: JPEG }], { signer: createImageSigner() }).app).get(imgPath(a.previewUrl))).status, 403, 'another key (a restart)');
});

test('a PDF is marked for the viewer and has no /img/ address; a token made for it serves nothing', async () => {
  const { app, signer } = build([{ name: 'bill.pdf', type: 'application/pdf', bytes: PDF }, { name: 'IMG_1.HEIC', type: 'image/heic', bytes: HEIC }]);
  const r = await request(app).get('/api/folders/INBOX/messages/7');
  const [pdf, heic] = r.body.attachments;
  assert.equal(pdf.preview, 'pdf');
  assert.equal(pdf.previewUrl, undefined);
  assert.equal(heic.preview, undefined, 'HEIC is download only');
  assert.equal((await request(app).get(att(signer, 0))).status, 415);
  assert.equal((await request(app).get(att(signer, 1))).status, 415);
  // The PDF's bytes come through the download route, which is the owner's alone.
  const dl = await bytes(request(app).get('/api/folders/INBOX/messages/7/attachments/0'));
  assert.equal(dl.status, 200);
  assert.ok(dl.body.equals(PDF));
  assert.equal((await request(build([{ name: 'bill.pdf', type: 'application/pdf', bytes: PDF }], { gated: 'none' }).app).get('/api/folders/INBOX/messages/7/attachments/0')).status, 401);
});

test('a letter with several pictures is read and parsed once for all of them', async () => {
  const { app, signer, reads } = build([{ name: 'a.jpg', type: 'image/jpeg', bytes: JPEG }, { name: 'b.png', type: 'image/png', bytes: PNG }]);
  for (const i of [0, 1, 0, 1]) assert.equal((await request(app).get(att(signer, i))).status, 200);
  assert.equal(reads(), 1);
});

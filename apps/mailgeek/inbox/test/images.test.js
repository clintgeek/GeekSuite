// Images in mail (INBOX_SPEC §4.2 items 3, 5, 6): signed tokens, the address
// blocklist, the remote proxy's refusals, cid: serving, the "always" list and
// the message response with and without images.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { createImageSigner, TOKEN_TTL_MS } from '../src/imageToken.js';
import { fetchRemoteImage, sniffRasterType, IMAGE_MAX_BYTES, IMAGE_TIMEOUT_MS } from '../src/imageProxy.js';
import { isPublicAddress } from '../src/netcheck.js';
import { createApp } from '../src/app.js';
import { openMirrorStore } from '../src/mirrorStore.js';

const KEY = Buffer.alloc(32, 7);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(24, 1)]);
const GIF = Buffer.concat([Buffer.from('GIF89a'), Buffer.alloc(20, 0)]);
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><rect width="9" height="9"/></svg>');
const allowAll = () => true;

// ── tokens ──

test('token: sign then verify returns the claim', () => {
  const s = createImageSigner({ key: KEY, account: 'me@x.test' });
  const t = s.sign({ kind: 'remote', ref: 'https://a.test/p.png', folder: 'INBOX', uid: 7 });
  assert.match(t, /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/);
  assert.deepEqual(s.verify(t), { kind: 'remote', ref: 'https://a.test/p.png', folder: 'INBOX', uid: 7 });
  assert.ok(!Buffer.from(t.split('.')[0], 'base64url').toString().includes('me@x.test'), 'account is not in the URL');
});

test('token: expires after ten minutes', () => {
  let now = 1_000_000;
  const s = createImageSigner({ key: KEY, now: () => now });
  const t = s.sign({ kind: 'cid', ref: 'logo@x', folder: 'INBOX', uid: 1 });
  now += TOKEN_TTL_MS - 1;
  assert.ok(s.verify(t), 'still good just before expiry');
  now += 1;
  assert.equal(s.verify(t), null, 'dead at expiry');
  assert.equal(TOKEN_TTL_MS, 10 * 60 * 1000);
});

test('token: any tampering, another key or another account is refused', () => {
  const s = createImageSigner({ key: KEY, account: 'me@x.test' });
  const t = s.sign({ kind: 'remote', ref: 'https://a.test/p.png', folder: 'INBOX', uid: 7 });
  const [payload, sig] = t.split('.');
  const p = JSON.parse(Buffer.from(payload, 'base64url').toString());
  const forged = Buffer.from(JSON.stringify({ ...p, r: 'http://192.168.1.17:1850/' })).toString('base64url');
  assert.equal(s.verify(`${forged}.${sig}`), null, 'URL swapped, old MAC');
  const longer = Buffer.from(JSON.stringify({ ...p, e: p.e + 3600_000 })).toString('base64url');
  assert.equal(s.verify(`${longer}.${sig}`), null, 'expiry stretched');
  const flipped = sig.slice(0, -2) + (sig.at(-2) === 'A' ? 'B' : 'A') + sig.at(-1);
  assert.equal(s.verify(`${payload}.${flipped}`), null, 'MAC changed');
  assert.equal(createImageSigner({ key: Buffer.alloc(32, 8), account: 'me@x.test' }).verify(t), null, 'other key (a restart)');
  assert.equal(createImageSigner({ key: KEY, account: 'other@x.test' }).verify(t), null, 'other mailbox');
  for (const junk of ['', 'abc', `${payload}.`, `.${sig}`, `${payload}.${sig}.x`, null, 42]) assert.equal(s.verify(junk), null, String(junk));
});

test('token: a forged expiry far in the future is refused even with a valid MAC', () => {
  let now = 5_000_000;
  const later = createImageSigner({ key: KEY, now: () => now + 3600_000 });
  const t = later.sign({ kind: 'cid', ref: 'a@b', folder: 'INBOX', uid: 1 });
  assert.equal(createImageSigner({ key: KEY, now: () => now }).verify(t), null);
});

test('token: refuses to sign odd input', () => {
  const s = createImageSigner({ key: KEY });
  assert.equal(s.sign({ kind: 'file', ref: 'x', folder: 'INBOX', uid: 1 }), null);
  assert.equal(s.sign({ kind: 'remote', ref: `https://a.test/${'x'.repeat(3000)}`, folder: 'INBOX', uid: 1 }), null);
  assert.equal(s.sign({ kind: 'remote', ref: 'https://a.test/', folder: 'INBOX', uid: 0 }), null);
});

// ── address blocklist ──

test('blocklist: private, loopback, link-local, CGNAT, unspecified, multicast, broadcast refused (v4)', () => {
  for (const ip of ['10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.17', '127.0.0.1', '127.9.9.9', '169.254.169.254',
    '100.64.0.1', '100.127.255.254', '0.0.0.0', '0.1.2.3', '224.0.0.1', '239.255.255.250', '255.255.255.255']) {
    assert.equal(isPublicAddress(ip), false, ip);
  }
  for (const ip of ['93.184.216.34', '8.8.8.8', '100.63.255.255', '100.128.0.0', '172.32.0.1']) assert.equal(isPublicAddress(ip), true, ip);
});

test('blocklist: IPv6 loopback, unspecified, ULA, link-local, multicast and mapped forms refused', () => {
  for (const ip of ['::1', '::', 'fc00::1', 'fd12:3456::1', 'fe80::1', 'fe80::1%eth0', 'febf::1', 'ff02::1',
    '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:10.0.0.1', '::ffff:192.168.1.17', '::ffff:100.64.0.1', '::ffff:169.254.169.254',
    '::ffff:0:127.0.0.1', '0:0:0:0:0:ffff:c0a8:111', '64:ff9b::10.0.0.1', '::127.0.0.1']) {
    assert.equal(isPublicAddress(ip), false, ip);
  }
  for (const ip of ['2606:4700::1111', '::ffff:93.184.216.34', '2001:4860:4860::8888']) assert.equal(isPublicAddress(ip), true, ip);
  assert.equal(isPublicAddress('not-an-ip'), false);
});

// ── magic bytes ──

test('sniff: the five raster types and nothing else', () => {
  assert.equal(sniffRasterType(PNG), 'image/png');
  assert.equal(sniffRasterType(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(12)])), 'image/jpeg');
  assert.equal(sniffRasterType(GIF), 'image/gif');
  assert.equal(sniffRasterType(Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 ')])), 'image/webp');
  const avif = Buffer.alloc(32); avif.writeUInt32BE(28, 0); avif.write('ftypavif', 4, 'latin1');
  assert.equal(sniffRasterType(avif), 'image/avif');
  const heic = Buffer.alloc(32); heic.writeUInt32BE(24, 0); heic.write('ftypheic', 4, 'latin1');
  assert.equal(sniffRasterType(heic), null);
  for (const b of [SVG, Buffer.from('<!doctype html><html><body>hi</body></html>'), Buffer.from('%PDF-1.7 xxxxxxxxx'), Buffer.alloc(4)]) {
    assert.equal(sniffRasterType(b), null);
  }
});

// ── remote proxy against a local server ──

async function withServer(handler, fn) {
  const hits = [];
  const server = http.createServer((req, res) => { hits.push({ url: req.url, headers: req.headers }); handler(req, res); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  try { return await fn({ port, hits, base: `http://127.0.0.1:${port}` }); } finally {
    server.closeAllConnections?.();
    await new Promise((r) => server.close(r));
  }
}

const rejectsCode = (p, code) => assert.rejects(p, (err) => { assert.equal(err.code, code); return true; });

test('proxy: serves a raster image with the sniffed type, sends no cookie or referer', async () => {
  await withServer((req, res) => { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(PNG); }, async ({ base, hits }) => {
    const out = await fetchRemoteImage(`${base}/a.png?x=1`, { isAllowedAddress: allowAll });
    assert.equal(out.type, 'image/png');
    assert.ok(out.body.equals(PNG));
    assert.equal(hits[0].url, '/a.png?x=1');
    assert.equal(hits[0].headers.cookie, undefined);
    assert.equal(hits[0].headers.referer, undefined);
    assert.doesNotMatch(hits[0].headers['user-agent'], /mailgeek|clintgeek/i);
  });
});

test('proxy: connects to the vetted IP, sends the hostname as Host', async () => {
  await withServer((req, res) => res.end(PNG), async ({ port, hits }) => {
    let lookups = 0;
    const lookup = async () => { lookups += 1; return [{ address: '127.0.0.1', family: 4 }]; };
    await fetchRemoteImage(`http://img.example.test:${port}/p.png`, { lookup, isAllowedAddress: allowAll });
    assert.equal(lookups, 1, 'resolved exactly once');
    assert.equal(hits[0].headers.host, `img.example.test:${port}`);
  });
});

test('proxy: refuses a redirect and does not follow it', async () => {
  await withServer((req, res) => {
    if (req.url === '/start') { res.writeHead(302, { Location: '/final' }); return res.end(); }
    return res.end(PNG);
  }, async ({ base, hits }) => {
    await rejectsCode(fetchRemoteImage(`${base}/start`, { isAllowedAddress: allowAll }), 'redirect_refused');
    assert.deepEqual(hits.map((h) => h.url), ['/start']);
  });
});

test('proxy: refuses when ANY resolved address is private, before connecting', async () => {
  await withServer((req, res) => res.end(PNG), async ({ port, hits }) => {
    const lookup = async () => [{ address: '93.184.216.34' }, { address: '127.0.0.1' }];
    await rejectsCode(fetchRemoteImage(`http://rebind.example.test:${port}/p.png`, { lookup }), 'not_public');
    await rejectsCode(fetchRemoteImage(`http://127.0.0.1:${port}/p.png`), 'not_public');
    await rejectsCode(fetchRemoteImage(`http://[::ffff:127.0.0.1]:${port}/p.png`), 'not_public');
    await rejectsCode(fetchRemoteImage(`http://nowhere.test/p.png`, { lookup: async () => [] }), 'unresolvable');
    assert.equal(hits.length, 0, 'the house was never contacted');
  });
});

test('proxy: refuses SVG and HTML whatever the Content-Type says', async () => {
  await withServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'image/png' });
    res.end(req.url === '/svg' ? SVG : '<html><script>alert(1)</script></html>');
  }, async ({ base }) => {
    await rejectsCode(fetchRemoteImage(`${base}/svg`, { isAllowedAddress: allowAll }), 'not_raster');
    await rejectsCode(fetchRemoteImage(`${base}/html`, { isAllowedAddress: allowAll }), 'not_raster');
  });
});

test('proxy: enforces the 5 MB cap, declared or streamed', async () => {
  const big = Buffer.concat([PNG, Buffer.alloc(IMAGE_MAX_BYTES)]);
  await withServer((req, res) => {
    if (req.url === '/declared') { res.writeHead(200, { 'Content-Length': big.length }); return res.end(big); }
    res.writeHead(200); // chunked, no length
    return res.end(big);
  }, async ({ base }) => {
    await rejectsCode(fetchRemoteImage(`${base}/declared`, { isAllowedAddress: allowAll }), 'too_large');
    await rejectsCode(fetchRemoteImage(`${base}/streamed`, { isAllowedAddress: allowAll }), 'too_large');
  });
  assert.equal(IMAGE_MAX_BYTES, 5 * 1024 * 1024);
});

test('proxy: a declared oversize body is refused before it is read', async () => {
  // Declares 6 MB, sends a few bytes and stalls: only the Content-Length check can answer in time.
  await withServer((req, res) => { res.writeHead(200, { 'Content-Length': IMAGE_MAX_BYTES + 1 }); res.write(PNG); }, async ({ base }) => {
    await rejectsCode(fetchRemoteImage(`${base}/big`, { isAllowedAddress: allowAll, timeoutMs: 2000 }), 'too_large');
  });
});

test('proxy: a stalled server times out', { timeout: 3000 }, async () => {
  await withServer((req, res) => { res.writeHead(200); res.write(PNG.subarray(0, 4)); }, async ({ base }) => {
    await rejectsCode(fetchRemoteImage(`${base}/slow`, { isAllowedAddress: allowAll, timeoutMs: 150 }), 'timeout');
  });
});

test('proxy: only http(s), no userinfo', async () => {
  for (const u of ['ftp://a.test/x.png', 'file:///etc/passwd', 'data:image/png;base64,AAAA', 'javascript:alert(1)']) {
    await rejectsCode(fetchRemoteImage(u, { isAllowedAddress: allowAll }), 'bad_scheme');
  }
  await rejectsCode(fetchRemoteImage('http://u:p@a.test/x.png', { isAllowedAddress: allowAll }), 'bad_url');
});

// ── the app: message response, /img/, the sender list ──

const OWNER = 'owner-123';
const config = {
  ownerUserId: OWNER,
  baseGeekUrl: 'http://basegeek.test',
  publicOrigin: 'https://mail.clintgeek.com',
  allowedOrigins: ['https://mail.clintgeek.com'],
  staticDir: '',
  imap: null,
};
const quiet = { error() {}, warn() {}, info() {} };

function rawMail({ from = 'News <News@Example.test>', cidBytes = PNG, cidType = 'image/png' } = {}) {
  return Buffer.from([
    `From: ${from}`,
    'To: clint@clintgeek.com',
    'Subject: Pictures',
    'Date: Thu, 24 Dec 2026 10:00:00 +0000',
    'MIME-Version: 1.0',
    'Content-Type: multipart/related; boundary="r"',
    '',
    '--r',
    'Content-Type: text/html; charset=utf-8',
    '',
    '<p>Hi <img src="https://track.example.test/p.gif"><img src="cid:logo@x"><img src="cid:missing@x"></p>',
    '--r',
    `Content-Type: ${cidType}`,
    'Content-Transfer-Encoding: base64',
    'Content-ID: <logo@x>',
    'Content-Disposition: inline; filename="logo.png"',
    '',
    cidBytes.toString('base64'),
    '--r--',
    '',
  ].join('\r\n'));
}

const authAs = (who) => (req, res, next) => {
  if (who === 'none') return res.status(401).json({ message: 'Authentication token required' });
  req.user = { id: who, family: 'fam-1' };
  return next();
};

function build({ raw = rawMail(), imageSenders = null, gated = OWNER, signer = createImageSigner({ key: KEY }) } = {}) {
  const fetched = [];
  const mailbox = {
    async fetchSource(folder, uid) { return uid === 7 && folder === 'INBOX' ? { source: raw, seen: true, flagged: false } : null; },
  };
  const fetchImage = async (url) => { fetched.push(url); return { type: 'image/gif', body: GIF }; };
  const app = createApp({ mailbox, config, logger: quiet, authGated: authAs(gated), authSession: authAs(gated), imageSigner: signer, fetchImage, imageSenders, triage: null });
  return { app, fetched, signer };
}

const imgPaths = (html) => [...html.matchAll(/src="https:\/\/mail\.clintgeek\.com(\/img\/[^"]+)"/g)].map((m) => m[1]);

test('message without images: remote hidden and counted, cid loads, missing cid blocked', async () => {
  const { app, fetched } = build();
  const r = await request(app).get('/api/folders/INBOX/messages/7');
  assert.equal(r.status, 200);
  assert.equal(r.body.remoteImages, 1);
  assert.equal(r.body.remoteImagesLoaded, false);
  assert.equal(r.body.alwaysLoadImages, false);
  assert.equal(r.body.canAlwaysLoadImages, false);
  assert.equal(r.body.blockedImages, 2, 'the remote one and the missing cid');
  assert.equal(r.body.inlineImages, 1, 'only the cid that loads counts, not the missing one');
  assert.doesNotMatch(r.body.html, /track\.example/);
  const paths = imgPaths(r.body.html);
  assert.equal(paths.length, 1, 'only the cid image is rewritten');
  assert.equal((await request(app).get(paths[0])).status, 200);
  const restarted = build({ signer: createImageSigner() }).app;
  assert.equal((await request(restarted).get(paths[0])).status, 403, 'a token from before a restart is refused');
  assert.equal(fetched.length, 0);
});

test('cid image: served from the message by token alone, raster type, locked-down headers', async () => {
  const signer = createImageSigner({ key: KEY });
  const { app } = build({ signer, gated: 'none' });
  const token = signer.sign({ kind: 'cid', ref: 'logo@x', folder: 'INBOX', uid: 7 });
  const r = await request(app).get(`/img/${token}`).buffer(true).parse((res, cb) => { const c = []; res.on('data', (d) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); });
  assert.equal(r.status, 200);
  assert.equal(r.headers['content-type'], 'image/png');
  assert.equal(r.headers['x-content-type-options'], 'nosniff');
  assert.equal(r.headers['content-security-policy'], "default-src 'none'; sandbox");
  assert.match(r.headers['cache-control'], /^private, max-age=\d+$/);
  assert.ok(r.body.equals(PNG));
});

test('cid image that is SVG is refused even though the part says image/png', async () => {
  const signer = createImageSigner({ key: KEY });
  const { app } = build({ signer, raw: rawMail({ cidBytes: SVG, cidType: 'image/png' }) });
  const r = await request(app).get(`/img/${signer.sign({ kind: 'cid', ref: 'logo@x', folder: 'INBOX', uid: 7 })}`);
  assert.equal(r.status, 415);
  assert.equal(r.headers['content-security-policy'], "default-src 'none'; sandbox");
});

test('/img/: bad or expired token → 403 and nothing fetched', async () => {
  let now = 1_000_000;
  const signer = createImageSigner({ key: KEY, now: () => now });
  const { app, fetched } = build({ signer });
  const token = signer.sign({ kind: 'remote', ref: 'https://a.test/p.png', folder: 'INBOX', uid: 7 });
  now += TOKEN_TTL_MS;
  for (const p of [`/img/${token}`, '/img/nope', `/img/${token.slice(0, -1)}A`]) {
    const r = await request(app).get(p);
    assert.equal(r.status, 403, p);
  }
  assert.equal(fetched.length, 0);
});

test('message with ?images=1: remote images go through /img/ to the proxy', async () => {
  const { app, fetched } = build();
  const r = await request(app).get('/api/folders/INBOX/messages/7?images=1');
  assert.equal(r.status, 200);
  assert.equal(r.body.remoteImagesLoaded, true);
  assert.equal(r.body.blockedImages, 1, 'only the missing cid');
  const paths = imgPaths(r.body.html);
  assert.equal(paths.length, 2);
  for (const p of paths) assert.equal((await request(app).get(p)).status, 200, p);
  assert.deepEqual(fetched, ['https://track.example.test/p.gif']);
});

test('/img/ re-checks the fetcher: SVG labelled image/png is refused', async () => {
  const signer = createImageSigner({ key: KEY });
  const mailbox = { async fetchSource() { return null; } };
  const app = createApp({ mailbox, config, logger: quiet, authGated: authAs(OWNER), authSession: authAs(OWNER), imageSigner: signer, imageSenders: null, triage: null,
    fetchImage: async () => ({ type: 'image/png', body: SVG }) });
  const r = await request(app).get(`/img/${signer.sign({ kind: 'remote', ref: 'https://a.test/x.png', folder: 'INBOX', uid: 7 })}`);
  assert.equal(r.status, 415);
});

test('/img/ answers 502 when the proxy refuses, without saying why', async () => {
  const signer = createImageSigner({ key: KEY });
  const mailbox = { async fetchSource() { return null; } };
  const app = createApp({ mailbox, config, logger: quiet, authGated: authAs(OWNER), authSession: authAs(OWNER), imageSigner: signer, imageSenders: null, triage: null,
    fetchImage: (url) => fetchRemoteImage(url) });
  const r = await request(app).get(`/img/${signer.sign({ kind: 'remote', ref: 'http://127.0.0.1:1850/', folder: 'INBOX', uid: 7 })}`);
  assert.equal(r.status, 502);
  assert.equal(r.text, '');
});

test('sender list: "always" loads remote images for that sender, and can be removed', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mg-img-'));
  const store = openMirrorStore(dir);
  try {
    const { app, fetched } = build({ imageSenders: store });
    let r = await request(app).get('/api/folders/INBOX/messages/7');
    assert.equal(r.body.canAlwaysLoadImages, true);
    assert.equal(r.body.remoteImagesLoaded, false);

    const add = await request(app).post('/api/image-senders').send({ address: ' News@Example.TEST ' });
    assert.equal(add.status, 201);
    assert.equal(add.body.address, 'news@example.test');

    r = await request(app).get('/api/folders/INBOX/messages/7');
    assert.equal(r.body.alwaysLoadImages, true);
    assert.equal(r.body.remoteImagesLoaded, true);
    assert.equal(imgPaths(r.body.html).length, 2);

    const list = await request(app).get('/api/image-senders');
    assert.deepEqual(list.body.senders.map((s) => s.address), ['news@example.test']);

    assert.equal((await request(app).delete(`/api/image-senders/${encodeURIComponent('news@example.test')}`)).status, 204);
    assert.equal((await request(app).delete(`/api/image-senders/${encodeURIComponent('news@example.test')}`)).status, 404);
    r = await request(app).get('/api/folders/INBOX/messages/7');
    assert.equal(r.body.remoteImagesLoaded, false);
    assert.equal(fetched.length, 0);
  } finally { store.close(); }
});

test('sender list survives a reopen of the store (it is not rebuildable from IONOS)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mg-img-'));
  let s = openMirrorStore(dir);
  s.addImageSender('A@B.test');
  s.close();
  s = openMirrorStore(dir);
  assert.equal(s.hasImageSender('a@b.test'), true);
  assert.equal(s.hasImageSender('c@b.test'), false);
  s.close();
});

test('sender list: bad address 400, no session 401, mirror off 503', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mg-img-'));
  const store = openMirrorStore(dir);
  try {
    const { app } = build({ imageSenders: store });
    for (const address of ['', 'no-at-sign', 'a b@c.test', 'x@', '@x', 42, 'a<b>@c.test']) {
      assert.equal((await request(app).post('/api/image-senders').send({ address })).status, 400, String(address));
    }
    const anon = build({ imageSenders: store, gated: 'none' }).app;
    assert.equal((await request(anon).post('/api/image-senders').send({ address: 'a@b.test' })).status, 401);
    assert.equal((await request(anon).get('/api/image-senders')).status, 401);
    assert.equal(store.listImageSenders().length, 0);
  } finally { store.close(); }
  const off = build({ imageSenders: null }).app;
  assert.equal((await request(off).post('/api/image-senders').send({ address: 'a@b.test' })).status, 503);
});

test('proxy: the 10 s cap is the whole fetch, DNS included', { timeout: 3000 }, async () => {
  assert.equal(IMAGE_TIMEOUT_MS, 10_000);
  const hung = () => new Promise(() => {});
  let guard;
  const missed = new Promise((_, reject) => {
    guard = setTimeout(() => reject(Object.assign(new Error('deadline missed'), { code: 'deadline_missed' })), 1000);
  });
  try {
    await rejectsCode(Promise.race([fetchRemoteImage('http://slow-dns.test/p.png', { lookup: hung, timeoutMs: 150 }), missed]), 'timeout');
  } finally { clearTimeout(guard); }
});

test('proxy: a resolver that throws is unresolvable, not a crash', async () => {
  await rejectsCode(fetchRemoteImage('http://bad-dns.test/p.png', { lookup: () => { throw new Error('boom'); } }), 'unresolvable');
});

// Shared fakes for the sending tests. Synthetic addresses and a fake password
// only; nothing here is a real credential.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const FAKE_PASS = 'fake-test-password-not-real';

/** A temp dir with a password file and an identities file holding `list` (both 600 unless told). */
export function makeIdentities(list, { fileMode = 0o600, passMode = 0o600 } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mg-send-cfg-'));
  const passFile = path.join(dir, 'smtp.pass');
  fs.writeFileSync(passFile, `${FAKE_PASS}\n`);
  fs.chmodSync(passFile, passMode);
  const file = path.join(dir, 'identities.json');
  const body = typeof list === 'function' ? list(passFile) : list;
  fs.writeFileSync(file, typeof body === 'string' ? body : JSON.stringify(body));
  fs.chmodSync(file, fileMode);
  return { dir, file, passFile };
}

export const clint = (passFile, over = {}) => ({
  id: 'clint',
  address: 'clint@clintgeek.com',
  name: 'Clint',
  ...over,
  smtp: { host: 'smtp.ionos.test', port: 465, user: 'clint@clintgeek.com', passFile, ...(over.smtp || {}) },
});

/** Runtime identities (as loadSendConfig returns them) without touching disk. */
export const IDENTITIES = Object.freeze([
  { id: 'clint', address: 'clint@clintgeek.com', name: 'Clint', domain: 'clintgeek.com', smtp: { host: 'smtp.ionos.test', port: 465, secure: true, requireTLS: false, user: 'clint@clintgeek.com', pass: FAKE_PASS } },
  { id: 'fm', address: 'clint@fussymonkey.dev', name: 'Clint', domain: 'fussymonkey.dev', smtp: { host: 'smtp.ionos.test', port: 587, secure: false, requireTLS: true, user: 'clint@fussymonkey.dev', pass: FAKE_PASS } },
  { id: 'rc', address: 'info@rallycenter.org', name: 'Rally Center', domain: 'rallycenter.org', smtp: { host: 'smtp.ionos.test', port: 465, secure: true, requireTLS: false, user: 'info@rallycenter.org', pass: FAKE_PASS } },
]);

/** A raw received message from header lines and a body. */
export const rawMail = (headers, body = 'Body text') => Buffer.from(`${headers.join('\r\n')}\r\n\r\n${body}\r\n`);

/** Mail straight to clintgeek.com (§3 row 1). */
export const DIRECT = [
  'Envelope-To: clint@clintgeek.com',
  'From: Alice Example <alice@example.test>',
  'To: Clint <clint@clintgeek.com>',
  'Subject: Hello',
  'Message-ID: <direct-1@example.test>',
  'Date: Thu, 24 Dec 2026 10:00:00 +0000',
];

/** Mail Gmail forwarded in (§3 row 2). */
export const VIA_GMAIL = [
  'Delivered-To: someone.made.up@gmail.com',
  'Received: by mail.google.test with SMTP id x; Thu, 24 Dec 2026 10:00:00 +0000',
  'ARC-Seal: i=1; a=rsa-sha256; t=1; cv=none; d=google.com; s=arc; b=AAAA',
  'X-Forwarded-To: clint@clintgeek.com',
  'X-Forwarded-For: someone.made.up@gmail.com clint@clintgeek.com',
  'Envelope-To: clint@clintgeek.com',
  'From: Bob Example <bob@example.test>',
  'To: someone.made.up@gmail.com',
  'Subject: Old address',
  'Message-ID: <gmail-1@example.test>',
  'References: <root@example.test>',
  'Date: Thu, 24 Dec 2026 10:00:00 +0000',
];

/** A logger that keeps every call, serialised, so tests can grep it. */
export function captureLogger() {
  const lines = [];
  const rec = (level) => (...args) => { lines.push(`${level} ${args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ')}`); };
  return { lines, error: rec('error'), warn: rec('warn'), info: rec('info'), debug: rec('debug'), fatal: rec('fatal'), text: () => lines.join('\n') };
}

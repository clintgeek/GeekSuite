// Send configuration (SENDING_SPEC §2): off by default, fails closed without
// throwing. Fake identities and fake password files in a temp dir only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadSendConfig } from '../src/sendConfig.js';
import { FAKE_PASS, makeIdentities, clint } from './sendFixtures.js';

process.umask(0o022); // so a 644 file really is 644 whatever the shell's umask

const env = (file, extra = {}) => ({ SEND: 'on', DATA_DIR: '/tmp/x', IDENTITIES_FILE: file, ...extra });

test('SEND unset or off → off, whatever else is set', () => {
  const { file } = makeIdentities((p) => [clint(p)]);
  assert.deepEqual(loadSendConfig({}), { state: 'off' });
  assert.deepEqual(loadSendConfig({ SEND: 'off', IDENTITIES_FILE: file, DATA_DIR: '/tmp/x' }), { state: 'off' });
});

test('SEND=on with no identities file → off (that is how sending ships)', () => {
  assert.deepEqual(loadSendConfig(env('/nonexistent/identities.json')), { state: 'off' });
});

test('a valid clintgeek.com identity → on, password read, TLS fixed by port', () => {
  const { file } = makeIdentities((p) => [clint(p), clint(p, { id: 'clint587', smtp: { port: 587 } })]);
  const cfg = loadSendConfig(env(file));
  assert.equal(cfg.state, 'on');
  assert.equal(cfg.dir, '/tmp/x/send');
  assert.equal(cfg.identities[0].smtp.pass, FAKE_PASS);
  assert.equal(cfg.identities[0].smtp.secure, true);
  assert.equal(cfg.identities[1].smtp.secure, false);
  assert.equal(cfg.identities[1].smtp.requireTLS, true);
  assert.equal(cfg.identities[0].domain, 'clintgeek.com');
});

const MISCONFIGURED = [
  ['address domain ≠ SMTP login domain', (p) => [clint(p, { address: 'clint@fussymonkey.dev' })], /does not match/],
  ['port 25', (p) => [clint(p, { smtp: { port: 25 } })], /465 or 587/],
  ['465 with TLS off', (p) => [clint(p, { smtp: { secure: false } })], /needs TLS/],
  ['587 with STARTTLS off', (p) => [clint(p, { smtp: { port: 587, requireTLS: false } })], /STARTTLS/],
  ['ignoreTLS', (p) => [clint(p, { smtp: { port: 587, ignoreTLS: true } })], /TLS may not/],
  ['certificate checks off', (p) => [clint(p, { smtp: { tls: { rejectUnauthorized: false } } })], /certificate/],
  ['duplicate id', (p) => [clint(p), clint(p)], /used twice/],
  ['CR in name', (p) => [clint(p, { name: 'Clint\r\nBcc: x@evil.test' })], /CR, LF or NUL/],
  ['NUL in name', (p) => [clint(p, { name: 'Clint\u0000' })], /CR, LF or NUL/],
  ['no clintgeek.com identity', (p) => [clint(p, { id: 'fm', address: 'a@fussymonkey.dev', smtp: { user: 'a@fussymonkey.dev' } })], /no clintgeek\.com/],
  ['relative passFile', () => [clint('smtp.pass')], /absolute/],
  ['missing password file', () => [clint('/nonexistent/smtp.pass')], /password file is missing/],
  ['not JSON', () => '{nope', /not JSON/],
  ['empty list', () => [], /no identities/],
];

for (const [name, list, reason] of MISCONFIGURED) {
  test(`misconfigured (never throws): ${name}`, () => {
    const { file } = makeIdentities(list);
    const cfg = loadSendConfig(env(file));
    assert.equal(cfg.state, 'misconfigured');
    assert.match(cfg.reason, reason);
    assert.ok(!cfg.reason.includes(FAKE_PASS));
  });
}

test('identities.json at mode 644 → misconfigured', () => {
  const { file } = makeIdentities((p) => [clint(p)], { fileMode: 0o644 });
  const cfg = loadSendConfig(env(file));
  assert.equal(cfg.state, 'misconfigured');
  assert.match(cfg.reason, /identities file must be mode 600/);
});

test('a password file at mode 644 → misconfigured', () => {
  const { file } = makeIdentities((p) => [clint(p)], { passMode: 0o644 });
  const cfg = loadSendConfig(env(file));
  assert.equal(cfg.state, 'misconfigured');
  assert.match(cfg.reason, /password file must be mode 600/);
});

test('SEND=yes or no DATA_DIR → misconfigured, not a crash', () => {
  const { file } = makeIdentities((p) => [clint(p)]);
  assert.equal(loadSendConfig(env(file, { SEND: 'yes' })).state, 'misconfigured');
  assert.equal(loadSendConfig(env(file, { DATA_DIR: '' })).state, 'misconfigured');
});

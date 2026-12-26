// Sending configuration (SENDING_SPEC §2, §9). OFF unless SEND=on, and even
// then it fails CLOSED WITHOUT TAKING THE READER DOWN: a missing identities
// file means `off`, an invalid one means `misconfigured` (one reason, logged
// once by the caller). Nothing here throws, so a bad send setup can never
// stop the inbox from starting.
//
// identities.json holds paths to password files, never passwords. The file
// and every password file it names must be mode 600. Passwords are read into
// memory here and never logged.

import fs from 'node:fs';
import path from 'node:path';

/** The domain new mail and unmatched replies default to (§3 rule 3). */
export const DEFAULT_DOMAIN = 'clintgeek.com';

/**
 * Domains whose arrival headers have been checked against the §3 table. A
 * reply can be routed to a verified identity by To/Cc; anything else defaults
 * to clintgeek.com. Adding a domain here is a spec change (§3 rule 2).
 */
export const VERIFIED_DOMAINS = Object.freeze(['clintgeek.com']);

/** A clientId: a lower-case UUID, the only thing ever used in an outbox file name. */
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Send states in which a second request with the same clientId must wait (409). */
export const IN_PROGRESS = Object.freeze(['claimed', 'sending', 'accepted']);

const ID_RE = /^[a-z0-9][a-z0-9_-]{0,39}$/;
// eslint-disable-next-line no-control-regex
const CTL_RE = /[\r\n\u0000]/;
const ADDR_RE = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;

export const domainOf = (address) => String(address).slice(String(address).lastIndexOf('@') + 1).toLowerCase();

/** A plain addr-spec (no display name, no comments), at most 254 characters. */
export function isPlainAddress(v) {
  return typeof v === 'string' && v.length <= 254 && ADDR_RE.test(v) && !v.includes('..') && !v.startsWith('.') && !/\.@/.test(v);
}

class Misconfigured extends Error {}
const bad = (reason) => { throw new Misconfigured(reason); };

/** Mode 600 or tighter: group and other may not read, write or run it. */
function checkPrivate(file, label, statImpl) {
  let st;
  try { st = statImpl(file); } catch { bad(`${label} is missing`); }
  if (!st.isFile()) bad(`${label} is not a file`);
  if ((st.mode & 0o077) !== 0) bad(`${label} must be mode 600`);
}

/**
 * One identity, checked rule by rule (§2). Returns the runtime shape:
 * `{ id, address, name, domain, smtp: { host, port, secure, requireTLS, user, pass } }`.
 */
function checkIdentity(raw, i, { statImpl, readImpl }) {
  const at = `identity ${i + 1}`;
  if (!raw || typeof raw !== 'object') bad(`${at} is not an object`);
  if (typeof raw.id !== 'string' || !ID_RE.test(raw.id)) bad(`${at}: id must be 1-40 of a-z 0-9 _ -`);
  const where = `identity "${raw.id}"`;
  if (!isPlainAddress(raw.address)) bad(`${where}: address is not a plain address`);
  const name = raw.name === undefined ? '' : raw.name;
  if (typeof name !== 'string' || name.length > 200) bad(`${where}: name must be text of at most 200 characters`);
  if (CTL_RE.test(name)) bad(`${where}: name contains CR, LF or NUL`);

  const s = raw.smtp;
  if (!s || typeof s !== 'object') bad(`${where}: smtp is missing`);
  if (typeof s.host !== 'string' || !/^[A-Za-z0-9.-]{1,253}$/.test(s.host)) bad(`${where}: smtp.host is not a host name`);
  if (!isPlainAddress(s.user)) bad(`${where}: smtp.user is not a mailbox address`);
  // IONOS sender rule: the From domain must be the login mailbox's domain.
  if (domainOf(raw.address) !== domainOf(s.user)) bad(`${where}: address domain does not match the SMTP login domain`);

  // TLS only, certificates verified (§2 [G4]).
  const port = s.port;
  if (port !== 465 && port !== 587) bad(`${where}: smtp.port must be 465 or 587`);
  if (port === 465 && s.secure === false) bad(`${where}: port 465 needs TLS (secure)`);
  if (port === 587 && (s.requireTLS === false || s.secure === true)) bad(`${where}: port 587 needs STARTTLS (requireTLS)`);
  if (s.ignoreTLS === true) bad(`${where}: TLS may not be turned off`);
  if (s.tls !== undefined) {
    if (!s.tls || typeof s.tls !== 'object') bad(`${where}: smtp.tls must be an object`);
    if (s.tls.rejectUnauthorized === false) bad(`${where}: certificate checks may not be turned off`);
  }

  if (typeof s.passFile !== 'string' || !path.isAbsolute(s.passFile)) bad(`${where}: smtp.passFile must be an absolute path`);
  checkPrivate(s.passFile, `${where} password file`, statImpl);
  const pass = String(readImpl(s.passFile)).replace(/\r?\n$/, '');
  if (!pass) bad(`${where} password file is empty`);

  return Object.freeze({
    id: raw.id,
    address: raw.address,
    name,
    domain: domainOf(raw.address),
    smtp: Object.freeze({
      host: s.host,
      port,
      secure: port === 465,
      requireTLS: port === 587,
      user: s.user,
      pass,
    }),
  });
}

/**
 * @param {NodeJS.ProcessEnv} env
 * @param {{ statImpl?: typeof fs.statSync, readImpl?: (p: string) => string }} [deps]
 * @returns {{ state: 'off' } | { state: 'misconfigured', reason: string } |
 *           { state: 'on', dir: string, identities: ReadonlyArray<object> }}
 */
export function loadSendConfig(env = process.env, deps = {}) {
  const statImpl = deps.statImpl || fs.statSync;
  const readImpl = deps.readImpl || ((p) => fs.readFileSync(p, 'utf8'));
  const v = String(env.SEND || '').trim().toLowerCase();
  if (!v || v === 'off') return { state: 'off' };
  try {
    if (v !== 'on') bad('SEND must be "on" or "off"');
    if (!env.DATA_DIR) bad('SEND=on needs DATA_DIR (a local-disk data directory)');
    const [major, minor] = process.versions.node.split('.').map(Number);
    if (major < 22 || (major === 22 && minor < 5)) bad('SEND=on needs Node 22.5+ (node:sqlite)');

    const file = env.IDENTITIES_FILE || '/run/secrets/identities.json';
    // A missing file is "off", not an error: that is how sending ships (§9).
    try { statImpl(file); } catch { return { state: 'off' }; }
    checkPrivate(file, 'identities file', statImpl);

    let parsed;
    try { parsed = JSON.parse(readImpl(file)); } catch { bad('identities file is not JSON'); }
    const list = Array.isArray(parsed) ? parsed : parsed?.identities;
    if (!Array.isArray(list) || list.length === 0) bad('identities file lists no identities');
    if (list.length > 20) bad('identities file lists more than 20 identities');

    const identities = list.map((raw, i) => checkIdentity(raw, i, { statImpl, readImpl }));
    const ids = new Set();
    for (const idn of identities) {
      if (ids.has(idn.id)) bad(`identity id "${idn.id}" is used twice`);
      ids.add(idn.id);
    }
    if (!identities.some((idn) => idn.domain === DEFAULT_DOMAIN)) bad(`no ${DEFAULT_DOMAIN} identity (the default for replies)`);

    return {
      state: 'on',
      dir: `${String(env.DATA_DIR).replace(/\/+$/, '')}/send`,
      identities: Object.freeze(identities),
    };
  } catch (err) {
    if (err instanceof Misconfigured) return { state: 'misconfigured', reason: err.message };
    return { state: 'misconfigured', reason: 'identities file could not be read' };
  }
}

/**
 * Drafts saved to the mailbox (DRAFTS_SPEC §9): OFF unless DRAFTS=on, and only
 * ever on together with sending, because the tombstones live in send.db.
 * Never throws.
 * @returns {{ on: boolean, reason?: string }}
 */
export function loadDraftsSwitch(env = process.env, sendConfig = { state: 'off' }) {
  const v = String(env.DRAFTS || '').trim().toLowerCase();
  if (!v || v === 'off') return { on: false };
  if (v !== 'on') return { on: false, reason: 'DRAFTS must be "on" or "off"' };
  if (sendConfig?.state !== 'on') return { on: false, reason: 'DRAFTS=on needs sending to be on' };
  return { on: true };
}

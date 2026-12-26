// SMTP and the Sent copy (SENDING_SPEC §2, §4, §5).
//
// SMTP: one nodemailer transport per identity, to IONOS under that identity's
// own login. TLS only: 465 = implicit TLS, 587 = STARTTLS required;
// certificates verified. Never the local relay.
//
// Sent copy: its own short IMAP connection on the main mailbox. The folder is
// found by special-use \Sent, never by name. The only IMAP writes here are
// APPEND (with \Seen) and \Answered on a replied-to original.

import { createRequire } from 'node:module';
import { ImapFlow } from 'imapflow';

const require = createRequire(import.meta.url);

/** nodemailer options for one identity. Exported so a test can check TLS. */
export function smtpOptions(identity) {
  const { host, port, user, pass } = identity.smtp;
  if (port !== 465 && port !== 587) throw new Error('smtp port must be 465 or 587');
  return {
    host,
    port,
    secure: port === 465,
    requireTLS: port === 587,
    auth: { user, pass },
    tls: { rejectUnauthorized: true, minVersion: 'TLSv1.2', servername: host },
    connectionTimeout: 20_000,
    greetingTimeout: 20_000,
    socketTimeout: 60_000,
    logger: false,
    debug: false,
  };
}

/**
 * @param {{ createTransport?: (opts: object) => { sendMail: Function, close?: Function } }} [deps]
 * @returns {(identity: object) => { sendMail: Function }} cached per identity id
 */
export function createTransportFactory(deps = {}) {
  const createTransport = deps.createTransport || require('nodemailer').createTransport;
  const cache = new Map();
  return (identity) => {
    if (!cache.has(identity.id)) cache.set(identity.id, createTransport(smtpOptions(identity)));
    return cache.get(identity.id);
  };
}

/** SMTP's numeric reply code from nodemailer's info or error, or null. */
export function smtpCode(x) {
  if (Number.isInteger(x?.responseCode)) return x.responseCode;
  const m = /^(\d{3})[\s-]/.exec(String(x?.response || ''));
  return m ? Number(m[1]) : null;
}

/**
 * True only when we KNOW nothing went out (SENDING_SPEC §4, Box Copilot #3900):
 *   - the server answered 4xx/5xx (a refusal is a reply, and 250 never came), or
 *   - nodemailer stopped before talking to the server (command 'API'), or
 *   - DNS, the TCP connect or login failed (always before MAIL FROM).
 * Anything else (a timeout, a reset or a close with no reply, an unknown
 * throw) may have happened after the message body went over the wire, so the
 * caller must record `uncertain`, never `failed`: a `failed` row tells
 * Compose "nothing went out" and lets Chef send it again.
 * nodemailer tags every socket error 'CONN', even mid-DATA, so the command
 * alone cannot say how far the send got.
 */
export function smtpRefused(err) {
  const code = smtpCode(err);
  if (code !== null && code >= 400 && code < 600) return true;
  if (err?.command === 'API') return true;
  if (err?.code === 'EDNS' || err?.code === 'EAUTH') return true;
  if (err?.syscall === 'connect' || err?.syscall === 'getaddrinfo') return true;
  return false;
}

const flagSet = (v) => (v instanceof Set ? v : new Set(v || []));

/**
 * @param {{ host: string, port: number, secure: boolean, user: string, pass: string }} imap
 * @param {{ logger?: any, createClient?: (opts: object) => any }} [deps]
 */
export function createSentCopier(imap, deps = {}) {
  const logger = deps.logger || console;
  const createClient = deps.createClient || ((opts) => new ImapFlow(opts));

  async function withClient(fn) {
    const c = createClient({
      host: imap.host,
      port: imap.port,
      secure: imap.secure,
      auth: { user: imap.user, pass: imap.pass },
      logger: false,
      emitLogs: false,
    });
    c.on('error', (err) => logger.warn?.({ err: { code: err?.code } }, 'send: imap connection error'));
    await c.connect();
    try {
      return await fn(c);
    } finally {
      await c.logout().catch(() => {});
    }
  }

  return {
    /** APPEND the exact bytes to the \Sent folder, marked \Seen. */
    async appendSent(raw) {
      return withClient(async (c) => {
        const list = await c.list();
        const sent = list.find((f) => f.specialUse === '\\Sent' && !flagSet(f.flags).has('\\Noselect'));
        if (!sent) {
          const err = new Error('no \\Sent folder');
          err.code = 'no_sent_folder';
          throw err;
        }
        const out = await c.append(sent.path, raw, ['\\Seen']);
        if (!out) throw Object.assign(new Error('append refused'), { code: 'append_refused' });
        return { folder: sent.path };
      });
    },

    /** \Answered on the original a reply went to. One attempt; the caller only logs a failure. */
    async markAnswered(folder, uid) {
      return withClient(async (c) => {
        const lock = await c.getMailboxLock(folder, { readOnly: false });
        try {
          await c.messageFlagsAdd(String(uid), ['\\Answered'], { uid: true });
        } finally {
          lock.release();
        }
      });
    },
  };
}

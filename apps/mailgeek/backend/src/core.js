import crypto from 'node:crypto';
import nodemailer from 'nodemailer';
import { MailError } from './errors.js';
import { rewriteFrom } from './rawMessage.js';

// The one delivery path. Both doors end here, so the sender address, the
// limits and the send log cannot differ between them:
//
//   admit (limits) -> normalise From -> upstream -> log
//
// Delivery is synchronous: the caller waits for the upstream's answer and is
// told plainly whether the message left. Nothing is queued or retried, so a
// "sent" is never a promise about later.

const ADDRESS = /^[^\s<>"@,;]+@[^\s<>"@,;]+\.[^\s<>"@,;]+$/;

/** One or many addresses, as an array of validated strings. */
export function addressList(value, field, { required = false } = {}) {
  const list = (Array.isArray(value) ? value : value ? [value] : [])
    .flatMap((v) => String(v).split(','))
    .map((v) => v.trim())
    .filter(Boolean);
  if (required && list.length === 0) throw new MailError(`${field} is required`, 'BAD_REQUEST', 400);
  for (const a of list) {
    if (!ADDRESS.test(a) || a.length > 254) throw new MailError(`${field} has an address that is not valid`, 'BAD_REQUEST', 400);
  }
  return list;
}

const oneLine = (value, field, max) => {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') throw new MailError(`${field} must be text`, 'BAD_REQUEST', 400);
  if (/[\r\n]/.test(value)) throw new MailError(`${field} must be a single line`, 'BAD_REQUEST', 400);
  if (value.length > max) throw new MailError(`${field} is longer than ${max} characters`, 'BAD_REQUEST', 400);
  return value;
};

/**
 * @param {object} deps
 * @param {ReturnType<import('./config.js').loadConfig>} deps.config
 * @param {ReturnType<import('./store.js').createStore>} deps.store
 * @param {ReturnType<import('./clients.js').createClients>} deps.clients
 * @param {object} deps.logger
 * @param {object} [deps.transport] a nodemailer transport (tests pass a fake)
 * @param {() => number} [deps.now]
 */
export function createCore({ config, store, clients, logger, transport, now = Date.now }) {
  let upstream = transport || null;
  let lastCheck = null;

  function getTransport() {
    if (upstream) return upstream;
    if (!config.upstreamConfigured) return null;
    upstream = nodemailer.createTransport({
      host: config.upstream.host,
      port: config.upstream.port,
      secure: config.upstream.secure,
      auth: { user: config.upstream.user, pass: config.upstream.pass },
      // A hung upstream must become an answer, not a caller that waits forever.
      connectionTimeout: 15000,
      greetingTimeout: 15000,
      socketTimeout: 120000,
    });
    return upstream;
  }

  function record(entry) {
    store.appendLog({ id: crypto.randomUUID(), at: new Date(now()).toISOString(), ...entry });
  }

  /**
   * @param {object} job
   * @param {object} job.client the authenticated client (from clients.byKey / byNameAndKey)
   * @param {'http'|'smtp'} job.door
   * @param {string[]} job.recipients every envelope recipient
   * @param {string} job.subject for the log only
   * @param {number} job.bytes for the log only
   * @param {string} [job.tag]
   * @param {object} job.message nodemailer options, without from/envelope
   */
  async function dispatch({ client, door, recipients, subject, bytes, tag = '', message }) {
    const base = { client: client.name, door, to: recipients, subject: String(subject || '').slice(0, 200), bytes, tag };
    const started = now();
    const reject = (err) => {
      record({ ...base, status: 'rejected', error: err.message, messageId: null, ms: now() - started });
      throw err;
    };

    if (recipients.length === 0) reject(new MailError('a message needs at least one recipient', 'BAD_REQUEST', 400));
    if (recipients.length > config.maxRecipients) {
      reject(new MailError(`a message may have at most ${config.maxRecipients} recipients`, 'TOO_MANY_RECIPIENTS', 400));
    }
    if (bytes > config.maxMessageBytes) {
      reject(new MailError(`the message is larger than ${Math.round(config.maxMessageBytes / 1048576)} MB`, 'TOO_LARGE', 413));
    }
    const smtp = getTransport();
    if (!smtp) reject(new MailError('MailGeek has no upstream mail account configured', 'UPSTREAM_NOT_CONFIGURED', 503));
    try {
      clients.admit(client);
    } catch (err) {
      reject(err);
    }

    try {
      const info = await smtp.sendMail({
        ...message,
        envelope: { from: config.fromAddress, to: recipients },
      });
      record({ ...base, status: 'sent', error: null, messageId: info?.messageId || null, ms: now() - started });
      logger.info({ client: client.name, door, recipients: recipients.length, bytes, tag }, 'mail sent');
      return { sent: true, messageId: info?.messageId || null };
    } catch (err) {
      // The upstream's own words go to the log and the admin view. They name
      // the host and sometimes the mailbox, never the password.
      const reason = String(err?.response || err?.message || 'upstream error').slice(0, 300);
      record({ ...base, status: 'failed', error: reason, messageId: null, ms: now() - started });
      logger.warn({ client: client.name, door, code: err?.code, responseCode: err?.responseCode }, 'mail upstream refused');
      throw new MailError(`the upstream mail server did not accept the message: ${reason}`, 'UPSTREAM_FAILED', 502);
    }
  }

  /** HTTP door: a message described in fields. */
  async function sendStructured(client, input = {}) {
    const to = addressList(input.to, 'to', { required: true });
    const cc = addressList(input.cc, 'cc');
    const bcc = addressList(input.bcc, 'bcc');
    const replyTo = addressList(input.replyTo, 'replyTo');
    const subject = oneLine(input.subject, 'subject', 500);
    const fromName = oneLine(input.fromName, 'fromName', 80);
    const tag = oneLine(input.tag, 'tag', 64);
    const text = input.text === undefined || input.text === null ? undefined : String(input.text);
    const html = input.html === undefined || input.html === null ? undefined : String(input.html);
    if (!subject) throw new MailError('subject is required', 'BAD_REQUEST', 400);
    if (!text && !html) throw new MailError('a message needs text or html', 'BAD_REQUEST', 400);

    const attachments = (input.attachments || []).map((a, i) => {
      if (!a || !Buffer.isBuffer(a.content)) throw new MailError(`attachment ${i + 1} has no content`, 'BAD_REQUEST', 400);
      return {
        filename: oneLine(a.filename, 'attachment filename', 255) || `attachment-${i + 1}`,
        content: a.content,
        contentType: oneLine(a.contentType, 'attachment contentType', 127) || undefined,
      };
    });

    const bytes =
      Buffer.byteLength(text || '') + Buffer.byteLength(html || '') + attachments.reduce((n, a) => n + a.content.length, 0);

    return dispatch({
      client,
      door: 'http',
      recipients: [...to, ...cc, ...bcc],
      subject,
      bytes,
      tag,
      message: {
        from: { name: fromName || config.fromName, address: config.fromAddress },
        to,
        cc: cc.length ? cc : undefined,
        // bcc is envelope-only: no header is written for it.
        replyTo: replyTo.length ? replyTo : undefined,
        subject,
        text,
        html,
        attachments,
      },
    });
  }

  /** SMTP door: a finished message and its envelope recipients. */
  async function sendRaw(client, { raw, recipients }) {
    const to = addressList(recipients, 'recipient');
    const rewritten = rewriteFrom(raw, { fromAddress: config.fromAddress, defaultName: config.fromName });
    return dispatch({
      client,
      door: 'smtp',
      recipients: to,
      subject: rewritten.subject,
      bytes: raw.length,
      message: { raw: rewritten.raw },
    });
  }

  /** Does the upstream accept our sign-in right now? Cached for 15 s. */
  async function checkUpstream() {
    if (lastCheck && now() - lastCheck.at < 15000) return lastCheck.result;
    const result = {
      configured: config.upstreamConfigured || Boolean(transport),
      host: config.upstream.host,
      port: config.upstream.port,
      user: config.upstream.user,
      from: config.fromAddress,
      ok: null,
      error: null,
      checkedAt: new Date(now()).toISOString(),
    };
    const smtp = getTransport();
    if (smtp) {
      try {
        await smtp.verify();
        result.ok = true;
      } catch (err) {
        result.ok = false;
        result.error = String(err?.response || err?.message || 'could not sign in').slice(0, 300);
      }
    }
    lastCheck = { at: now(), result };
    return result;
  }

  return { sendStructured, sendRaw, checkUpstream };
}

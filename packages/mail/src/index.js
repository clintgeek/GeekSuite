import { readFile } from 'node:fs/promises';
import path from 'node:path';

// @geeksuite/mail — how a suite backend sends mail.
//
//   import { sendMail } from '@geeksuite/mail';
//   await sendMail({ to, subject, text, html, attachments, fromName, tag });
//
// It hands the message to MailGeek (apps/mailgeek) over HTTP. The app holds
// one MailGeek client key and nothing else: no SMTP host, no mailbox
// password, no nodemailer. Env: MAILGEEK_URL, MAILGEEK_KEY.
//
// The answer is plain. `{ sent: true, messageId }` means the upstream mail
// server accepted the message. Not configured returns `{ sent: false,
// reason: 'mailgeek_not_configured' }` so a caller can say so. Everything
// else throws a MailGeekError: a mail that did not leave is never a success.

export class MailGeekError extends Error {
  constructor(message, { code = 'MAILGEEK_ERROR', status = 0 } = {}) {
    super(message);
    this.name = 'MailGeekError';
    this.code = code;
    this.status = status;
  }
}

async function toPart(attachment, index) {
  const a = attachment || {};
  let content = a.content;
  if (content === undefined || content === null) {
    if (!a.path) throw new MailGeekError(`attachment ${index + 1} has neither content nor path`, { code: 'BAD_REQUEST' });
    content = await readFile(a.path);
  }
  const filename = a.filename || (a.path ? path.basename(a.path) : `attachment-${index + 1}`);
  const contentType = a.contentType || 'application/octet-stream';
  return { meta: { filename, contentType }, blob: new Blob([content], { type: contentType }), filename };
}

/**
 * @param {object} [options]
 * @param {string} [options.url]       MailGeek's base URL (default MAILGEEK_URL)
 * @param {string} [options.key]       this app's client key (default MAILGEEK_KEY)
 * @param {number} [options.timeoutMs] default 120 s: a large attachment is relayed before the answer comes
 * @param {typeof fetch} [options.fetch]
 */
export function createMailClient(options = {}) {
  const url = () => String(options.url ?? process.env.MAILGEEK_URL ?? '').replace(/\/+$/, '');
  const key = () => String(options.key ?? process.env.MAILGEEK_KEY ?? '');
  const timeoutMs = options.timeoutMs || 120000;
  const doFetch = options.fetch || globalThis.fetch;

  const configured = () => Boolean(url() && key());

  /**
   * @param {object} message
   * @param {string|string[]} message.to
   * @param {string|string[]} [message.cc]
   * @param {string|string[]} [message.bcc]
   * @param {string|string[]} [message.replyTo]
   * @param {string} message.subject
   * @param {string} [message.text]
   * @param {string} [message.html]
   * @param {string} [message.fromName] display name only; the address is MailGeek's
   * @param {string} [message.tag]      a label for the send log, e.g. "kindle"
   * @param {{ filename?: string, content?: Buffer|Uint8Array|string, path?: string, contentType?: string }[]} [message.attachments]
   */
  async function send(message = {}) {
    if (!configured()) return { sent: false, reason: 'mailgeek_not_configured' };

    const { attachments = [], ...fields } = message;
    const parts = await Promise.all(attachments.map(toPart));
    const form = new FormData();
    form.append('message', JSON.stringify({ ...fields, attachments: parts.map((p) => p.meta) }));
    for (const p of parts) form.append('attachments', p.blob, p.filename);

    let res;
    try {
      res = await doFetch(`${url()}/api/send`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${key()}` },
        body: form,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      throw new MailGeekError(`MailGeek did not answer: ${err?.name === 'TimeoutError' ? 'timed out' : err?.message || 'network error'}`, {
        code: 'MAILGEEK_UNREACHABLE',
      });
    }

    let body = null;
    try {
      body = await res.json();
    } catch {
      // handled below: a reply that is not JSON is not a success
    }
    if (res.ok && body?.sent === true) return { sent: true, messageId: body.messageId || null };
    throw new MailGeekError(body?.error?.message || `MailGeek answered ${res.status}`, {
      code: body?.error?.code || 'MAILGEEK_ERROR',
      status: res.status,
    });
  }

  return { send, configured };
}

const defaultClient = createMailClient();

/** Send with the app's environment (MAILGEEK_URL, MAILGEEK_KEY). */
export const sendMail = (message) => defaultClient.send(message);
export const mailConfigured = () => defaultClient.configured();

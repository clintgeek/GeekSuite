import addressparser from 'nodemailer/lib/addressparser/index.js';

// The SMTP door receives a finished message. The upstream mailbox only
// accepts mail From its own address, so the From header is rewritten here and
// nothing else in the message is touched: the body is passed through byte for
// byte.
//
//   From: "Zulip" <noreply@zulip.example>      (as sent)
//   From: "Zulip" <clint@example.com>          (as relayed)
//   Reply-To: noreply@zulip.example            (added, unless one was set)

const ENCODED_WORD = /^(=\?[^?\s]+\?[bBqQ]\?[^?\s]*\?=\s*)+$/;

/** A display name as it may appear in a header. Encoded words stay as they are. */
export function formatFrom(name, address) {
  // No control characters and nothing outside printable ASCII: this lands in
  // a header.
  const clean = String(name || '').replace(/[\r\n]+/g, ' ').replace(/[^\x20-\x7e]/g, '').trim();
  if (!clean) return address;
  if (ENCODED_WORD.test(clean)) return `${clean} <${address}>`;
  return `"${clean.replace(/["\\]/g, '\\$&')}" <${address}>`;
}

function splitMessage(raw) {
  // Headers end at the first empty line. Accept bare LF too: not every script
  // that speaks SMTP writes CRLF.
  const crlf = raw.indexOf('\r\n\r\n');
  const lf = raw.indexOf('\n\n');
  if (crlf !== -1 && (lf === -1 || crlf <= lf)) {
    return { head: raw.subarray(0, crlf), body: raw.subarray(crlf + 4), eol: '\r\n' };
  }
  if (lf !== -1) return { head: raw.subarray(0, lf), body: raw.subarray(lf + 2), eol: '\n' };
  return { head: raw, body: Buffer.alloc(0), eol: '\r\n' };
}

/**
 * @param {Buffer} raw the message as received
 * @param {object} options
 * @param {string} options.fromAddress the address every message leaves as
 * @param {string} [options.defaultName] display name when the sender gave none
 * @returns {{ raw: Buffer, subject: string, originalFrom: string }}
 */
export function rewriteFrom(raw, { fromAddress, defaultName = '' }) {
  const { head, body, eol } = splitMessage(raw);
  // latin1 keeps every byte as it was through the round trip.
  const lines = head.toString('latin1').split(/\r?\n/);

  /** @type {string[][]} one entry per header field, continuation lines included */
  const fields = [];
  for (const line of lines) {
    if (/^[ \t]/.test(line) && fields.length) fields[fields.length - 1].push(line);
    else if (line) fields.push([line]);
  }

  const nameOf = (field) => field[0].slice(0, field[0].indexOf(':')).trim().toLowerCase();
  const valueOf = (field) => field.join(' ').slice(field[0].indexOf(':') + 1).replace(/\s+/g, ' ').trim();

  let originalName = '';
  let originalAddress = '';
  let subject = '';
  let hasReplyTo = false;
  let fromAt = -1;

  const kept = [];
  for (const field of fields) {
    const name = nameOf(field);
    if (name === 'from') {
      if (fromAt === -1) {
        fromAt = kept.length;
        const parsed = addressparser(valueOf(field))[0] || {};
        originalName = parsed.name || '';
        originalAddress = parsed.address || '';
        kept.push(null);
      }
      continue; // a second From is dropped, not relayed
    }
    // A Bcc header that survived the sender's own client would show every
    // hidden recipient to all the others. The envelope already carries them.
    if (name === 'bcc') continue;
    if (name === 'reply-to') hasReplyTo = true;
    if (name === 'subject') subject = valueOf(field);
    kept.push(field);
  }

  const newFrom = [`From: ${formatFrom(originalName || defaultName, fromAddress)}`];
  if (fromAt === -1) kept.unshift(newFrom);
  else kept[fromAt] = newFrom;

  const differs = originalAddress && originalAddress.toLowerCase() !== fromAddress.toLowerCase();
  // Only a plain address goes back into a header we write ourselves.
  if (differs && !hasReplyTo && /^[^\s<>"@]+@[^\s<>"@]+$/.test(originalAddress)) {
    kept.push([`Reply-To: ${originalAddress}`]);
  }

  const newHead = kept.map((field) => field.join(eol)).join(eol);
  return {
    raw: Buffer.concat([Buffer.from(newHead + eol + eol, 'latin1'), body]),
    subject,
    originalFrom: originalAddress,
  };
}

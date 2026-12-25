// The browser's side of sending (SENDING_SPEC §4, §5). It turns every answer
// POST /api/send can give, and every way the request can fail on the way,
// into one plain outcome the Compose screen can show.
//
// The rule this file exists for: ONE compose = ONE clientId, for as long as
// that compose is open. The server sends a clientId at most once, so asking
// again with the same id is always safe and asking with a new id is a second
// email. Nothing here ever makes up a new id or re-posts on its own; when the
// answer was lost on the way (no network, a timeout, a gateway error) it only
// ASKS what happened to that id.

export const LIMITS = Object.freeze({
  recipients: 50,
  attachments: 10,
  attachmentBytes: 20 * 1024 * 1024,
});

export const POLL = Object.freeze({ everyMs: 1000, forMs: 60_000 });
const POST_TIMEOUT_MS = 120_000; // up to 28 MB of JSON on a phone connection

const IN_PROGRESS = ['claimed', 'sending', 'accepted'];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A fresh id for a new compose. Keep it until that compose is sent or thrown away. */
export function newClientId() {
  return globalThis.crypto.randomUUID();
}

/**
 * What a send row's state means for the person who pressed Send.
 *  sent        IONOS accepted it. `copyPending`: the copy in Sent is still being saved.
 *  failed      IONOS refused it. Nothing went out.
 *  uncertain   The server stopped mid-send. It may or may not have gone out.
 */
function fromState(row) {
  const base = { clientId: row.clientId };
  if (row.state === 'done') return { ...base, outcome: 'sent', copyPending: false, messageId: row.messageId ?? null };
  if (row.state === 'copy_pending') return { ...base, outcome: 'sent', copyPending: true, messageId: row.messageId ?? null };
  if (row.state === 'failed') return { ...base, outcome: 'failed', smtpCode: row.smtpCode ?? null };
  if (row.state === 'uncertain') return { ...base, outcome: 'uncertain' };
  return null; // claimed, sending, accepted: not settled yet
}

const retryAfterOf = (res) => {
  const n = Number(res?.data?.retryAfter ?? res?.headers?.['retry-after']);
  return Number.isFinite(n) && n > 0 ? Math.ceil(n) : null;
};

/**
 * @param {{ get: Function, post: Function }} http  the axios instance from api.js
 * @param {{ sleep?: (ms: number) => Promise<void>, now?: () => number, poll?: { everyMs: number, forMs: number } }} [opts]
 */
export function createSendClient(http, opts = {}) {
  const sleep = opts.sleep || ((ms) => new Promise((r) => { setTimeout(r, ms); }));
  const now = opts.now || Date.now;
  const poll = opts.poll || POLL;

  /** GET /api/send/:clientId → the row, or null when the server has never claimed that id. */
  async function status(clientId) {
    try {
      const { data } = await http.get(`/send/${encodeURIComponent(clientId)}`);
      return data;
    } catch (err) {
      if (err?.response?.status === 404) return null;
      throw err;
    }
  }

  /**
   * Ask about one clientId until its send has settled or `forMs` has passed.
   * Never posts. `seen` says whether the server knows the id at all.
   */
  async function settle(clientId, { seen = false, onState } = {}) {
    const deadline = now() + poll.forMs;
    let reachable = false;
    for (;;) {
      try {
        const row = await status(clientId);
        reachable = true;
        if (row) {
          seen = true;
          onState?.(row.state);
          const out = fromState(row);
          if (out) return out;
        } else if (!seen) {
          // Not there. The POST may never have arrived, or may still be on its
          // way: either way the same id can be sent again without a second email.
          return { clientId, outcome: 'unconfirmed', seen: false, reachable: true };
        }
      } catch {
        // Offline or the server is restarting: keep asking until the deadline.
      }
      if (now() + poll.everyMs > deadline) return { clientId, outcome: 'unconfirmed', seen, reachable };
      await sleep(poll.everyMs);
    }
  }

  return {
    status,

    /** The last sends (metadata only), newest first. */
    async recent() {
      const { data } = await http.get('/send');
      return data.sends || [];
    },

    /**
     * The starting point of a reply: who it goes to, which identity, the footer line.
     * @param {string} folder @param {number} uid @param {{ all?: boolean }} [o] all = reply-all
     */
    async draft(folder, uid, { all = false } = {}) {
      const { data } = await http.get('/send/draft', { params: { folder, uid, ...(all ? { mode: 'all' } : {}) } });
      return data;
    },

    /**
     * Send, or find out what became of an earlier try with the same clientId.
     * Always resolves to an outcome (it throws only for a programming error):
     *
     *  { outcome: 'sent', copyPending, messageId }
     *  { outcome: 'failed', smtpCode }        refused by the mail server; nothing went out
     *  { outcome: 'uncertain' }               may have gone out; never resent automatically
     *  { outcome: 'unconfirmed', seen }       no answer; pressing Send again (same id) is safe
     *  { outcome: 'invalid', code }           the form needs fixing; nothing was sent
     *  { outcome: 'rate_limited', retryAfter } seconds
     *  { outcome: 'off' }                     sending is switched off on the server
     *  { outcome: 'signed_out' }              the session ended; sign in and press Send again
     *
     * @param {object} payload  the POST /api/send body, with its clientId
     * @param {{ onState?: (state: string) => void }} [o]
     */
    async send(payload, { onState } = {}) {
      const clientId = payload?.clientId;
      if (typeof clientId !== 'string' || !UUID_RE.test(clientId)) throw new TypeError('send: payload.clientId must be a UUID');

      let res;
      try {
        res = await http.post('/send', payload, { timeout: POST_TIMEOUT_MS });
      } catch (err) {
        res = err?.response || null;
        if (!res) return settle(clientId, { onState }); // no answer at all
      }
      const { status: code, data } = res;
      const error = data && typeof data === 'object' ? data.error : undefined;

      if (code >= 200 && code < 300 && data?.state) {
        return fromState({ ...data, clientId }) || settle(clientId, { seen: true, onState });
      }
      if (code === 409 && error === 'in_progress') return settle(clientId, { seen: true, onState });
      if (code === 409 && error === 'uncertain') return { clientId, outcome: 'uncertain' };
      // Only the server's own "failed" row counts as failed. A bare 502 from a
      // proxy says nothing about whether the mail went out.
      if (code === 502 && error === 'send_failed' && data.state === 'failed') {
        return { clientId, outcome: 'failed', smtpCode: data.smtpCode ?? null };
      }
      if (code === 429) return { clientId, outcome: 'rate_limited', retryAfter: retryAfterOf(res) };
      if (code === 503 && (error === 'sending_off' || error === 'sending_misconfigured')) return { clientId, outcome: 'off' };
      if (code === 401 || (code === 403 && error !== undefined)) return { clientId, outcome: 'signed_out', code: error ?? null };
      if (code === 413) return { clientId, outcome: 'invalid', code: 'attachments_too_large' };
      if ((code === 400 || code === 404) && typeof error === 'string') return { clientId, outcome: 'invalid', code: error };
      return settle(clientId, { onState }); // anything else: ask, never assume
    },
  };
}

const INVALID_TEXT = {
  no_recipients: 'Add at least one recipient.',
  bad_recipient: 'One of the addresses is not a valid email address.',
  too_many_recipients: `That is more than ${LIMITS.recipients} recipients.`,
  display_name_too_long: 'A recipient name is too long.',
  header_injection: 'The subject, a name or a file name contains a line break or a control character.',
  subject_too_long: 'The subject is too long.',
  text_too_long: 'The message is too long.',
  too_many_attachments: `That is more than ${LIMITS.attachments} attachments.`,
  attachments_too_large: 'The attachments are over 20 MB in total.',
  bad_filename: 'An attachment has a file name that cannot be sent.',
  filename_too_long: 'An attachment has a file name that is too long.',
  bad_content_type: 'An attachment has a type that cannot be sent.',
  bad_attachment: 'An attachment could not be read.',
  unknown_identity: 'That From address is not set up for sending.',
  original_not_found: 'The message you are replying to is no longer there.',
};

/** One plain sentence for the Compose screen. Never includes an address, a subject or server text. */
export function outcomeText(result) {
  switch (result?.outcome) {
    case 'sent':
      return result.copyPending ? 'Sent. The copy in Sent is still being saved.' : 'Sent.';
    case 'failed':
      return 'Not sent: the mail server refused it. Nothing went out.';
    case 'uncertain':
      return 'This may have been sent. Check Sent, or ask the recipient, before sending it again.';
    case 'unconfirmed':
      return result.seen
        ? 'Still sending. Check Sent in a moment before trying again.'
        : 'No answer from the server. Press Send again: it will not send twice.';
    case 'rate_limited':
      return result.retryAfter
        ? `Too many messages for now. Try again in ${Math.max(1, Math.ceil(result.retryAfter / 60))} min.`
        : 'Too many messages for now. Try again later.';
    case 'off':
      return 'Sending is switched off.';
    case 'signed_out':
      return 'You need to sign in again. Your message is still here.';
    case 'invalid':
      return INVALID_TEXT[result.code] || 'This message cannot be sent as it is.';
    default:
      return 'Something went wrong.';
  }
}

/** After which outcomes the compose (and its clientId) is finished and may be closed. */
export function isFinal(result) {
  return result?.outcome === 'sent';
}

/**
 * Why these files cannot be attached, as an `invalid` code, or null when they can.
 * @param {{ name: string, size: number }[]} files  File objects (or look-alikes)
 */
export function checkAttachments(files) {
  const list = Array.from(files || []);
  if (list.length > LIMITS.attachments) return 'too_many_attachments';
  if (list.reduce((n, f) => n + (Number(f.size) || 0), 0) > LIMITS.attachmentBytes) return 'attachments_too_large';
  for (const f of list) {
    const name = String(f.name ?? '');
    // eslint-disable-next-line no-control-regex
    if (/[\u0000-\u001f\u007f]/.test(name)) return 'header_injection';
    if (!name.trim() || /[/\\]/.test(name) || name.includes('..')) return 'bad_filename';
    if (name.length > 200) return 'filename_too_long';
  }
  return null;
}

/** A File → the `{ filename, contentType, base64 }` the send route takes. */
export async function toAttachment(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  const type = /^[\w.+-]+\/[\w.+-]+$/.test(file.type || '') ? file.type : 'application/octet-stream';
  return { filename: file.name, contentType: type, base64: btoa(binary) };
}

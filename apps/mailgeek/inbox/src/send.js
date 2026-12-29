// Sending (SENDING_SPEC §4, §5, §6): the route's work, the Sent-copy retries
// and the routes themselves. Order for one send:
//   validate (400, no quota) → read the original if replying/forwarding →
//   build the bytes → claim clientId + rate slot (BEGIN IMMEDIATE) →
//   commit `sending` → SMTP once → `accepted` | `failed` (a refusal) | `uncertain` (broke off, may be out) →
//   APPEND to \Sent once inline → `done` | outbox + `copy_pending` →
//   \Answered on the original (one try, failure only logged).
//
// SMTP is called from exactly one place, sendOnce(), and only for a row this
// request has just claimed. The retry worker has no transport: a Sent copy is
// retried, a message is never re-sent.
//
// Drafts (DRAFTS_SPEC §7), only when DRAFTS=on (`deps.drafts`): a send that
// names a `draftId` writes that draft's tombstone in the claim transaction,
// takes the draft's mailbox attachments from its newest saved copy, and
// removes the draft when the row becomes `done`: here inline, or in the copy
// job. With drafts off a `draftId` field is ignored entirely.
//
// Logs carry identity, state, counts, recipient DOMAINS, SMTP code and
// Message-ID. Never a subject, a body, a full address or a file name.

import express from 'express';
import { simpleParser } from 'mailparser';
import {
  SendError, validateSendRequest, parseHeaders, pickIdentity, replyRecipients, threadingFor,
  applyFooter, footerLine, forwardedAttachments, buildMessage, newMessageId, mailRef,
  checkDraftId, optionalUid, cleanMessageId,
} from './sendMessage.js';
import { smtpCode, smtpRefused } from './sendTransport.js';
import { domainOf, UUID_RE, IN_PROGRESS } from './sendConfig.js';

const SECOND = 1000;
const MINUTE = 60 * SECOND;
export const RETRY = Object.freeze({ quick: [20 * SECOND, 20 * SECOND, 20 * SECOND], every: 15 * MINUTE, giveUpAfter: 24 * 60 * MINUTE, tick: 10 * SECOND });

/** When the next background APPEND is due, or null once 24 h have passed since the send. */
export function nextRetryAt({ attempts, createdAtMs, nowMs }) {
  if (nowMs - createdAtMs >= RETRY.giveUpAfter) return null;
  const delay = attempts < RETRY.quick.length ? RETRY.quick[attempts] : RETRY.every;
  return Math.min(nowMs + delay, createdAtMs + RETRY.giveUpAfter);
}

/** The longest signature kept, in characters (DAILY_USE_SPEC D5). */
export const SIGNATURE_MAX = 2000;

/** A signature as it is kept: plain text, LF line ends, no control characters but newline and tab, no trailing space. */
export function cleanSignature(raw) {
  if (typeof raw !== 'string') throw new SendError(400, 'bad_signature');
  const text = raw.replace(/\r\n/g, '\n').replace(/[^\P{Cc}\n\t]/gu, '').trimEnd();
  if (text.length > SIGNATURE_MAX) throw new SendError(400, 'signature_too_long');
  return text;
}

/** What the client sees for a row that already exists (a second tap, a poll). */
export function resultFor(row) {
  if (IN_PROGRESS.includes(row.state)) return { status: 409, body: { error: 'in_progress', state: row.state, clientId: row.clientId } };
  if (row.state === 'done') return { status: 200, body: { state: 'done', clientId: row.clientId, messageId: row.messageId, copyPending: false } };
  if (row.state === 'copy_pending') return { status: 200, body: { state: 'copy_pending', clientId: row.clientId, messageId: row.messageId, copyPending: true } };
  if (row.state === 'uncertain') return { status: 409, body: { error: 'uncertain', state: 'uncertain', clientId: row.clientId } };
  return { status: 502, body: { error: 'send_failed', state: 'failed', clientId: row.clientId, smtpCode: row.smtpCode } };
}

/** Metadata only: never a subject, body or address (GET /api/send/:clientId). */
const publicRow = (r) => ({
  clientId: r.clientId,
  state: r.state,
  identityId: r.identityId,
  createdAt: r.createdAt,
  updatedAt: r.updatedAt,
  recipientCount: r.recipientCount,
  messageId: r.messageId,
  smtpCode: r.smtpCode,
  copyPending: r.state === 'copy_pending',
  copyGaveUp: r.copyGaveUp,
});

/**
 * @param {object} deps
 * @param {{ state: 'off'|'misconfigured'|'on', identities?: any[] }} deps.sendConfig from loadSendConfig()
 * @param {ReturnType<import('./sendStore.js').openSendStore>} [deps.store]   required when on
 * @param {(identity: any) => { sendMail: Function }} [deps.transportFor]   required when on
 * @param {ReturnType<import('./sendTransport.js').createSentCopier>} [deps.copier] required when on
 * @param {{ fetchSource: Function }} [deps.mailbox] reads a replied-to / forwarded original
 * @param {ReturnType<import('./drafts.js').createDrafts> | null} [deps.drafts] null/absent = DRAFTS off
 * @param {any} [deps.logger]
 * @param {() => number} [deps.now]
 */
export function createSender(deps) {
  const { sendConfig, store, transportFor, copier, mailbox } = deps;
  const logger = deps.logger || console;
  const now = deps.now || Date.now;
  const state = sendConfig?.state || 'off';
  const identities = state === 'on' ? sendConfig.identities : [];
  const drafts = state === 'on' ? deps.drafts || null : null;
  let timer = null;

  /** The draft a send names, or null. With drafts off the field is not even read. */
  const draftOf = (body) => {
    if (!drafts || body.draftId === undefined || body.draftId === null) return null;
    return {
      draftId: checkDraftId(body.draftId),
      replaces: optionalUid(body.replaces, 'bad_replaces'),
      replacesMessageId: cleanMessageId(body.replacesMessageId),
    };
  };

  const logFields = (row, extra = {}) => ({
    clientId: row.clientId,
    identityId: row.identityId,
    state: row.state,
    recipientCount: row.recipientCount,
    smtpCode: row.smtpCode,
    messageId: row.messageId,
    ...extra,
  });

  /** The original a reply or forward refers to: headers, and (forward) parsed parts. */
  async function original(ref, { parse }) {
    const got = await mailbox.fetchSource(ref.folder, ref.uid);
    if (!got || !got.source) throw new SendError(404, 'original_not_found');
    const headers = parseHeaders(got.source);
    const parsed = parse ? await simpleParser(got.source, { skipHtmlToText: true, skipTextToHtml: true, skipImageLinks: true }) : null;
    return { headers, parsed };
  }

  /** SMTP, exactly once, for a row this request claimed. */
  async function sendOnce(clientId, identity, built, messageId) {
    store.markSending(clientId); // committed before the connection opens
    let handedOff = false; // false until nodemailer has the message
    try {
      const transport = transportFor(identity);
      handedOff = true;
      const info = await transport.sendMail({ raw: built.raw, envelope: built.envelope });
      store.markAccepted(clientId, { messageId, smtpCode: smtpCode(info) ?? 250 });
      return { ok: true };
    } catch (err) {
      // Only a known refusal is `failed`; a send that broke off mid-way may be out.
      if (!handedOff || smtpRefused(err)) store.markFailed(clientId, { smtpCode: smtpCode(err) });
      else store.markUncertain(clientId, { smtpCode: smtpCode(err) });
      return { ok: false, code: err?.code || 'smtp_error' };
    }
  }

  async function send(body) {
    if (state === 'off') throw new SendError(503, 'sending_off');
    if (state !== 'on') throw new SendError(503, 'sending_misconfigured');

    const req = validateSendRequest(body, identities);
    const { identity, clientId } = req;

    // A duplicate never rebuilds or re-reads anything: answer from the row.
    const existing = store.get(clientId);
    if (existing) return resultFor(existing);
    const draft = draftOf(body);

    const messageId = newMessageId(identity);
    let built;
    let recipientDomains;
    /** Read what the message needs, build the bytes, then claim the id (and the draft's tombstone). */
    const buildAndClaim = async () => {
      let text = req.text;
      let threading = { inReplyTo: null, references: [] };
      let attachments = req.attachments;
      const already = { bytes: req.attachmentBytes, count: attachments.length };
      // A saved draft holds its mailbox attachments itself (a forward's
      // original was copied in on the first save), so they come from there.
      const fromDraft = draft ? await drafts.attachmentsForSend(draft, already) : null;
      if (fromDraft) attachments = [...attachments, ...fromDraft];
      if (req.inReplyTo) {
        const { headers } = await original(req.inReplyTo, { parse: false });
        threading = threadingFor(headers);
        const { viaGmail } = pickIdentity(headers, identities);
        text = applyFooter(text, { viaGmail, isReply: true, noFooter: req.noFooter, address: identity.address });
      } else if (req.forward && !fromDraft) {
        const { parsed } = await original(req.forward, { parse: true });
        attachments = [...attachments, ...forwardedAttachments(parsed, already)];
      }
      built = await buildMessage({
        identity, to: req.to, cc: req.cc, bcc: req.bcc, subject: req.subject, text,
        attachments, messageId, inReplyTo: threading.inReplyTo, references: threading.references,
        date: new Date(now()),
      });
      recipientDomains = [...new Set(built.envelope.to.map(domainOf))].sort();
      return store.claim({ clientId, identityId: identity.id, recipientCount: built.envelope.to.length, recipientDomains, draft });
    };
    // [N1] With a draft, the read and the tombstone write happen under the
    // draft's lock: a save that is mid-append or mid-cleanup finishes first,
    // and a save waiting behind this meets the tombstone.
    const claim = draft ? await drafts.withLock(draft.draftId, buildAndClaim) : await buildAndClaim();
    if (claim.existing) return resultFor(claim.existing);
    if (claim.limited) {
      logger.warn?.({ identityId: identity.id }, 'send: rate limit reached');
      return { status: 429, headers: { 'Retry-After': String(claim.retryAfter) }, body: { error: 'rate_limited', retryAfter: claim.retryAfter } };
    }

    const smtp = await sendOnce(clientId, identity, built, messageId);
    if (!smtp.ok) {
      const row = store.get(clientId);
      logger.warn?.(logFields(row, { recipientDomains, errCode: smtp.code }), row.state === 'uncertain' ? 'send: SMTP broke off; may have gone out (never resent)' : 'send: SMTP refused');
      return resultFor(row);
    }

    // Sent copy: once inline, then the outbox and the background retries.
    let copyPending = false;
    try {
      await copier.appendSent(built.raw);
      store.markDone(clientId, 'ok');
      if (draft) await drafts.removeAfterDone(draft); // `done`: the mail is out AND in Sent
    } catch (err) {
      copyPending = true;
      let kept = true;
      try {
        store.writeOutbox(clientId, built.raw);
      } catch (writeErr) {
        // The mail is out either way; the answer must still say so.
        kept = false;
        logger.error?.({ clientId, errCode: writeErr?.code || 'error' }, 'send: could not write the outbox file; no Sent copy will be made');
      }
      store.markCopyPending(clientId, kept ? nextRetryAt({ attempts: 0, createdAtMs: now(), nowMs: now() }) : null);
      if (!kept) store.markRetry(clientId, { nextRetryAt: null, gaveUp: true });
      else logger.warn?.({ clientId, errCode: err?.code || 'error' }, 'send: Sent copy failed, kept in outbox');
    }

    // \Answered after SMTP accepted, whatever happened to the copy. One try.
    if (req.inReplyTo) {
      try {
        await copier.markAnswered(req.inReplyTo.folder, req.inReplyTo.uid);
      } catch (err) {
        logger.warn?.({ clientId, errCode: err?.code || 'error' }, 'send: could not set \\Answered');
      }
    }

    const row = store.get(clientId);
    logger.info?.(logFields(row, { recipientDomains, append: copyPending ? 'pending' : 'ok' }), 'send: accepted');
    return resultFor(row);
  }

  /** One pass of the Sent-copy retries. Never touches SMTP. */
  let copying = null; // the pass in flight; a tick during it joins it, never a second APPEND
  function runDueCopies() {
    if (state !== 'on') return Promise.resolve({ tried: 0 });
    if (copying) return copying;
    copying = copyPass().finally(() => { copying = null; });
    return copying;
  }

  async function copyPass() {
    let tried = 0;
    for (const row of store.dueCopies()) {
      tried += 1;
      const raw = store.readOutbox(row.clientId);
      if (!raw) {
        store.markRetry(row.clientId, { nextRetryAt: null, gaveUp: true });
        logger.error?.({ clientId: row.clientId }, 'send: outbox file missing; Sent copy cannot be made');
        continue;
      }
      try {
        await copier.appendSent(raw);
        store.markDone(row.clientId, 'retried');
        store.removeOutbox(row.clientId);
        logger.info?.({ clientId: row.clientId }, 'send: Sent copy made on retry');
        // The row is `done` only now, so the draft goes only now (sends.draft_id says which).
        if (drafts && row.draftId) {
          await drafts.removeAfterDone({ draftId: row.draftId, replaces: row.replacesUid, replacesMessageId: row.replacesMessageId });
        }
      } catch (err) {
        const next = nextRetryAt({ attempts: row.copyAttempts + 1, createdAtMs: Date.parse(row.createdAt), nowMs: now() });
        store.markRetry(row.clientId, { nextRetryAt: next, gaveUp: next === null });
        if (next === null) {
          logger.error?.({ clientId: row.clientId, errCode: err?.code || 'error' }, 'send: Sent copy still failing after 24 h; bytes kept in outbox');
        }
      }
    }
    return { tried };
  }

  return {
    state,
    identities,
    draftsOn: Boolean(drafts),
    send,
    runDueCopies,

    get(clientId) {
      if (state === 'off') throw new SendError(503, 'sending_off');
      if (state !== 'on') throw new SendError(503, 'sending_misconfigured');
      if (!UUID_RE.test(String(clientId))) throw new SendError(400, 'bad_client_id');
      const row = store.get(clientId);
      if (!row) throw new SendError(404, 'not_found');
      return publicRow(row);
    },

    /** The From choices: id, address, name and signature only (never a password path). */
    publicIdentities() {
      if (state !== 'on') return [];
      return identities.map((i) => ({ id: i.id, address: i.address, name: i.name, signature: store.signature(i.address) }));
    },

    /** Keep the signature of one identity, named by its address. Resolves the text as kept. */
    setSignature(from, text) {
      if (state === 'off') throw new SendError(503, 'sending_off');
      if (state !== 'on') throw new SendError(503, 'sending_misconfigured');
      const want = typeof from === 'string' ? from.trim().toLowerCase() : '';
      const idn = identities.find((i) => i.address.toLowerCase() === want);
      if (!idn) throw new SendError(400, 'bad_identity');
      const signature = cleanSignature(text);
      store.putSignature(idn.address, signature);
      return signature;
    },

    recent() {
      if (state === 'off') throw new SendError(503, 'sending_off');
      if (state !== 'on') throw new SendError(503, 'sending_misconfigured');
      return store.recent().map(publicRow);
    },

    /** The reply form's starting point (§3): identity, footer, recipients with Chef's own removed. */
    async draft(ref, { all }) {
      if (state === 'off') throw new SendError(503, 'sending_off');
      if (state !== 'on') throw new SendError(503, 'sending_misconfigured');
      const { headers } = await original(ref, { parse: false });
      const picked = pickIdentity(headers, identities);
      const idn = identities.find((i) => i.id === picked.identityId);
      return {
        identityId: picked.identityId,
        viaGmail: picked.viaGmail,
        footer: picked.viaGmail && idn ? footerLine(idn.address) : null,
        ...replyRecipients(headers, identities, { all }),
        identities: identities.map((i) => ({ id: i.id, address: i.address, name: i.name })),
      };
    },

    /** Boot: rows left mid-flight are settled before any route is served. */
    recover() {
      if (state !== 'on') return null;
      const out = store.recoverOnBoot();
      const pruned = store.prune();
      if (out.uncertain || out.failed || out.copyLost) logger.warn?.(out, 'send: recovered rows left by the last run (never resent)');
      if (pruned.sends || pruned.log || pruned.tombstones) logger.info?.(pruned, 'send: pruned rows older than 30 days');
      return out;
    },

    start() {
      if (state !== 'on' || timer) return;
      timer = setInterval(() => {
        runDueCopies().catch((err) => logger.warn?.({ errCode: err?.code || 'error' }, 'send: retry pass failed'));
      }, RETRY.tick);
      timer.unref?.();
    },

    stop() {
      clearInterval(timer);
      timer = null;
    },
  };
}

/**
 * Routes, mounted inside the `api` router (after the auth gate and the owner
 * pin; the app-wide CSRF guard covers the POST). POST /send has its own 28 MB
 * JSON parser; app.js keeps the global 16 kB parser off this one path.
 * @param {ReturnType<typeof createSender>} sender
 */
export function createSendRouter(sender) {
  const router = express.Router();
  const bigJson = express.json({ limit: '28mb' });
  const fail = (res, next) => (err) => {
    if (err instanceof SendError) return res.status(err.status).json({ error: err.code });
    return next(err);
  };
  const offGate = (req, res, next) => {
    if (sender.state === 'off') return res.status(503).json({ error: 'sending_off' });
    if (sender.state !== 'on') return res.status(503).json({ error: 'sending_misconfigured' });
    return next();
  };

  router.post('/send', offGate, bigJson, async (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const out = await sender.send(req.body);
      if (out.headers) res.set(out.headers);
      return res.status(out.status).json(out.body);
    } catch (err) { return fail(res, next)(err); }
  });

  router.get('/send', offGate, (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    try { return res.json({ sends: sender.recent() }); } catch (err) { return fail(res, next)(err); }
  });

  router.get('/send/draft', offGate, async (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      // Same folder/UID rules as POST /api/send's references (length cap, no CR/LF/NUL).
      const ref = mailRef({ folder: typeof req.query.folder === 'string' ? req.query.folder : '', uid: String(req.query.uid || '') }, 'bad_reference');
      return res.json(await sender.draft(ref, { all: req.query.mode === 'all' }));
    } catch (err) { return fail(res, next)(err); }
  });

  // The From choices for a new message (a reply gets them from /send/draft).
  // Also how the web app learns that sending is on: off answers 503. `drafts`
  // says whether DRAFTS=on (DRAFTS_SPEC §9); the web reads it and nothing else.
  router.get('/send/identities', offGate, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ identities: sender.publicIdentities(), drafts: sender.draftsOn });
  });

  router.put('/send/signature', offGate, (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      return res.json({ ok: true, signature: sender.setSignature(req.body?.from, req.body?.text) });
    } catch (err) { return fail(res, next)(err); }
  });

  router.get('/send/:clientId', offGate, (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    try { return res.json(sender.get(String(req.params.clientId).toLowerCase())); } catch (err) { return fail(res, next)(err); }
  });

  return router;
}

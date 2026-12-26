// Drafts saved to the mailbox (DRAFTS_SPEC rev 2.1). The mailbox's \Drafts
// folder is the store; the X-MailGeek-Draft-Id header, never a UID, finds a
// draft again. send.db holds only the tombstones (sent / discarded).
//
// What this module may do to mail, and nothing else:
//   APPEND a new copy to \Drafts (flags \Draft \Seen);
//   UID EXPUNGE old copies of the SAME draft, only after the new copy is
//     proven to be there (save), or after the mail is in Sent (send `done`);
//   UID MOVE copies to \Trash (discard, and a foreign draft sent untouched).
// A bare EXPUNGE is never sent: every expunge goes through expungeUids(),
// which refuses without UIDPLUS. "A duplicate draft is a nuisance; a lost one
// is not acceptable."
//
// Logs carry the first 8 characters of the draftId, the action and the
// result. Never a subject, a body, an address or a file name.

import crypto from 'node:crypto';
import express from 'express';
import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import {
  SendError, validateSendRequest, parseHeaders, threadingFor, cleanMessageId, cleanReferences,
  forwardedAttachments, buildMessage, newMessageId, mailRef, checkDraftId, optionalUid, CAPS,
} from './sendMessage.js';
import { isPlainAddress } from './sendConfig.js';
import { sanitizeMailHtml } from './sanitize.js';

export const DRAFT_ID_HEADER = 'X-MailGeek-Draft-Id';
export const REPLY_REF_HEADER = 'X-MailGeek-Reply-Ref';
export const DRAFT_BODY_LIMIT = '64kb';
const REF_MAX = 600; // a header line must stay well under 998 characters
const REF_RE = /^[A-Za-z0-9_-]{1,600}$/;

const flagSet = (v) => (v instanceof Set ? v : new Set(v || []));
const short = (draftId) => String(draftId).slice(0, 8);
const first = (headers, name) => (headers.get(name) || [])[0] || '';
const PARSE = { skipHtmlToText: true, skipTextToHtml: true, skipImageLinks: true, skipTextLinks: true };

/** The draftId a message's headers carry, or null (a draft from another mail client). */
export function draftIdOf(headers) {
  try { return checkDraftId(first(headers, DRAFT_ID_HEADER.toLowerCase()).trim()); } catch { return null; }
}

/** { folder, uid, messageId } of a replied-to original ↔ the X-MailGeek-Reply-Ref value (§6). */
export function encodeReplyRef(ref) {
  const v = Buffer.from(JSON.stringify({ folder: ref.folder, uid: ref.uid, messageId: ref.messageId })).toString('base64url');
  return v.length <= REF_MAX ? v : null;
}
export function decodeReplyRef(value) {
  const v = String(value || '').trim();
  if (!REF_RE.test(v)) return null;
  try {
    const o = JSON.parse(Buffer.from(v, 'base64url').toString('utf8'));
    const at = mailRef({ folder: o?.folder, uid: o?.uid }, 'bad_reference');
    const messageId = cleanMessageId(o?.messageId);
    return at && messageId ? { ...at, messageId } : null;
  } catch {
    return null;
  }
}

/**
 * The per-draftId lock (§3, §7), in memory. Everything that touches one draft
 * runs one at a time. Saves get one extra rule: one runs, one waits, and a
 * newer save REPLACES the waiting one (both callers get the newer answer), so
 * a slow mailbox never builds a queue of stale saves.
 */
export function createDraftLock() {
  const tails = new Map();
  const waitingSave = new Map();

  function run(key, fn) {
    const p = (tails.get(key) || Promise.resolve()).then(fn);
    const tail = p.catch(() => {});
    tails.set(key, tail);
    tail.then(() => { if (tails.get(key) === tail) tails.delete(key); });
    return p;
  }

  function runSave(key, fn) {
    const waiting = waitingSave.get(key);
    if (waiting) {
      waiting.fn = fn;
      return waiting.promise;
    }
    if (!tails.has(key)) return run(key, fn);
    const slot = { fn };
    slot.promise = run(key, () => { waitingSave.delete(key); return slot.fn(); });
    waitingSave.set(key, slot);
    return slot.promise;
  }

  return { run, runSave, busy: (key) => tails.has(key) };
}

/**
 * @param {object} deps
 * @param {{ host: string, port: number, secure: boolean, user: string, pass: string }} deps.imap
 * @param {ReadonlyArray<object>} deps.identities  the send identities
 * @param {ReturnType<import('./sendStore.js').openSendStore>} deps.store  tombstones live in send.db
 * @param {{ fetchSource: Function }} deps.mailbox  reads a replied-to / forwarded original
 * @param {any} [deps.logger]
 * @param {() => number} [deps.now]
 * @param {(opts: object) => any} [deps.createClient]
 */
export function createDrafts(deps) {
  const { imap, identities, store, mailbox } = deps;
  const logger = deps.logger || console;
  const now = deps.now || Date.now;
  const createClient = deps.createClient || ((opts) => new ImapFlow(opts));
  const lock = createDraftLock();

  /** One short IMAP connection per action; never the reader's. */
  async function withClient(fn) {
    const c = createClient({
      host: imap.host,
      port: imap.port,
      secure: imap.secure,
      auth: { user: imap.user, pass: imap.pass },
      logger: false,
      emitLogs: false,
    });
    c.on('error', (err) => logger.warn?.({ err: { code: err?.code } }, 'drafts: imap connection error'));
    await c.connect();
    try {
      return await fn(c);
    } finally {
      await c.logout().catch(() => {});
    }
  }

  /** IMAP trouble becomes 502 imap_unavailable; our own refusals pass through. */
  async function guarded(draftId, action, fn) {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof SendError) throw err;
      logger.warn?.({ draft: short(draftId), action, result: 'imap_unavailable', errCode: err?.code || 'error' }, 'drafts: mail server error');
      throw new SendError(502, 'imap_unavailable');
    }
  }

  /** A folder by special-use, never by name. */
  async function special(c, use) {
    const list = await c.list();
    return list.find((f) => f.specialUse === use && !flagSet(f.flags).has('\\Noselect')) || null;
  }

  async function inFolder(c, path, fn, { readOnly = false } = {}) {
    const mlock = await c.getMailboxLock(path, { readOnly });
    try {
      return await fn();
    } finally {
      mlock.release();
    }
  }

  /** UID SEARCH HEADER <name> <value> in the selected folder → UIDs, ascending. */
  async function searchHeader(c, name, value) {
    const found = await c.search({ header: { [name]: value } }, { uid: true });
    return (Array.isArray(found) ? found : []).map(Number).filter((n) => Number.isInteger(n) && n > 0).sort((a, b) => a - b);
  }
  const copiesOf = (c, draftId) => searchHeader(c, DRAFT_ID_HEADER, draftId);

  /** Raw bytes of one message in the selected folder, or null when the UID is gone. */
  async function sourceOf(c, uid) {
    const msg = await c.fetchOne(String(uid), { uid: true, source: true }, { uid: true });
    return msg && msg.source ? msg.source : null;
  }

  /**
   * The ONLY place drafts code expunges. UIDPLUS or nothing: without it
   * imapflow's messageDelete would fall back to a bare EXPUNGE, which removes
   * every \Deleted message in the folder, not just ours.
   */
  async function expungeUids(c, uids) {
    if (!uids.length) return true;
    if (!c.capabilities?.has?.('UIDPLUS')) return false;
    return (await c.messageDelete(uids.join(','), { uid: true })) === true;
  }

  /**
   * A foreign draft's UID is ours to touch only if it is in \Drafts (the
   * selected folder) and carries no X-MailGeek-Draft-Id at all.
   * `messageId`, when given, must match as well ([N2]).
   */
  async function foreignUid(c, uid, messageId) {
    if (!uid) return null;
    const src = await sourceOf(c, uid);
    if (!src) return null;
    const headers = parseHeaders(src);
    if (first(headers, DRAFT_ID_HEADER.toLowerCase())) return null;
    if (messageId !== undefined && (!messageId || cleanMessageId(first(headers, 'message-id')) !== messageId)) return null;
    return { uid, source: src };
  }

  // ── save (§3) ──────────────────────────────────────────────────────────

  async function doSave(draftId, req) {
    // 0. A draft that was sent or discarded never comes back.
    const tomb = store.tombstone(draftId);
    if (tomb) throw Object.assign(new SendError(409, 'draft_closed'), { extra: { reason: tomb.reason } });

    return guarded(draftId, 'save', () => withClient(async (c) => {
      // 1. \Drafts by special-use, never by name.
      const folder = await special(c, '\\Drafts');
      if (!folder) throw new SendError(409, 'no_drafts_folder');

      return inFolder(c, folder.path, async () => {
        // 2. The copies this save replaces, and where mailbox attachments come from.
        const validity = String(c.mailbox?.uidValidity ?? '');
        const own = await copiesOf(c, draftId);
        // [F3] The foreign UID is ours to replace only while it still holds the Message-ID the client opened.
        const foreign = own.includes(req.replaces) ? null : await foreignUid(c, req.replaces, req.replacesMessageId || null);
        const old = [...own, ...(foreign ? [foreign.uid] : [])];

        let source = null; // the draft's own newest copy; never a UID the client remembered
        if (own.length) {
          source = await sourceOf(c, own[own.length - 1]);
          // Found by SEARCH but unreadable: stop, or this save would write a
          // copy without the attachments and then expunge the one that has them.
          if (!source) throw Object.assign(new Error('draft copy unreadable'), { code: 'draft_unreadable' });
        } else if (foreign) {
          source = foreign.source;
        }
        let attachments = [];
        if (source) {
          attachments = forwardedAttachments(await simpleParser(source, PARSE), { bytes: 0, count: 0 });
        } else if (req.forward) {
          // [F1] A first save that cannot read the forwarded original is refused, as the send
          // route refuses it: a forward draft is never saved without the original's attachments.
          const got = await mailbox.fetchSource(req.forward.folder, req.forward.uid);
          if (!got?.source) throw new SendError(404, 'original_not_found');
          attachments = forwardedAttachments(await simpleParser(got.source, PARSE), { bytes: 0, count: 0 });
        }

        // 3. The bytes: no footer, Bcc kept, a new Message-ID per save.
        const headers = { [DRAFT_ID_HEADER]: draftId };
        let threading = { inReplyTo: null, references: [] };
        if (req.inReplyTo) {
          const got = await mailbox.fetchSource(req.inReplyTo.folder, req.inReplyTo.uid);
          if (got?.source) {
            threading = threadingFor(parseHeaders(got.source));
            const ref = threading.inReplyTo && encodeReplyRef({ ...req.inReplyTo, messageId: threading.inReplyTo });
            if (ref) headers[REPLY_REF_HEADER] = ref;
          } else if (source) {
            // The original is gone; keep what the last copy already said about it.
            const h = parseHeaders(source);
            threading = { inReplyTo: cleanMessageId(first(h, 'in-reply-to')), references: cleanReferences(h.get('references') || []) };
            const ref = first(h, REPLY_REF_HEADER.toLowerCase());
            if (REF_RE.test(ref)) headers[REPLY_REF_HEADER] = ref;
          }
        }
        const built = await buildMessage({
          identity: req.identity, to: req.to, cc: req.cc, bcc: req.bcc, subject: req.subject, text: req.text,
          attachments, messageId: newMessageId(req.identity), inReplyTo: threading.inReplyTo, references: threading.references,
          date: new Date(now()), headers, keepBcc: true,
        });

        // 4. APPEND. If it fails, nothing was touched: the old copy is still there.
        const out = await c.append(folder.path, built.raw, ['\\Draft', '\\Seen']);
        if (!out) throw Object.assign(new Error('append refused'), { code: 'append_refused' });

        // 5. The expunge guard. Any doubt → nothing is deleted.
        let left = null; // why old copies were left behind, or null
        if (old.length) {
          try {
            const newUid = Number.isInteger(out.uid) && out.uid > 0 ? out.uid : null;
            if (!c.capabilities?.has?.('UIDPLUS')) left = 'no_uidplus';
            else if (!newUid) left = 'no_appenduid';
            else if (!validity || String(out.uidValidity ?? '') !== validity) left = 'uidvalidity_changed';
            else if (!(await copiesOf(c, draftId)).includes(newUid)) left = 'new_copy_not_found';
            else if (!(await expungeUids(c, old.filter((uid) => uid !== newUid)))) left = 'expunge_failed';
          } catch (err) {
            left = err?.code || 'error'; // the draft IS saved; only the tidy-up failed
          }
          if (left) logger.warn?.({ draft: short(draftId), action: 'save', result: 'ok', cleaned: false, why: left }, 'drafts: old copies left in place');
        }
        const cleaned = !left;
        if (cleaned) logger.info?.({ draft: short(draftId), action: 'save', result: 'ok', cleaned }, 'drafts: saved');
        return { draftId, savedAt: new Date(now()).toISOString(), cleaned };
      });
    }));
  }

  // ── send (§7) ──────────────────────────────────────────────────────────

  /**
   * The mailbox attachments of the draft being sent, from its newest copy
   * found by draftId (or the untouched foreign draft, [N2]). Returns null when
   * the draft has no copy in the mailbox (it was never saved). The caller
   * holds the per-draftId lock ([N1]), so no save is mid-append or mid-expunge.
   */
  async function attachmentsForSend(draft, already) {
    return guarded(draft.draftId, 'send-read', () => withClient(async (c) => {
      const folder = await special(c, '\\Drafts');
      if (!folder) return null;
      return inFolder(c, folder.path, async () => {
        const own = await copiesOf(c, draft.draftId);
        let source = null;
        if (own.length) {
          source = await sourceOf(c, own[own.length - 1]);
          if (!source) throw Object.assign(new Error('draft copy unreadable'), { code: 'draft_unreadable' });
        } else {
          source = (await foreignUid(c, draft.replaces, draft.replacesMessageId))?.source || null;
        }
        if (!source) return null;
        return forwardedAttachments(await simpleParser(source, PARSE), already);
      }, { readOnly: true });
    }));
  }

  /**
   * After a send is `done` (SMTP accepted AND the Sent copy exists): remove
   * every copy of the draft. One attempt; a failure is only logged, because a
   * leftover draft is harmless.
   */
  function removeAfterDone(draft) {
    const { draftId } = draft;
    return lock.run(draftId, async () => {
      try {
        await withClient(async (c) => {
          const folder = await special(c, '\\Drafts');
          if (!folder) return;
          const trash = await special(c, '\\Trash');
          await inFolder(c, folder.path, async () => {
            const own = await copiesOf(c, draftId);
            const removed = await expungeUids(c, own);
            // [N2] A foreign draft sent untouched is moved to Trash, never expunged.
            let foreign = 'none';
            if (draft.replaces) {
              const hit = await foreignUid(c, draft.replaces, draft.replacesMessageId || null);
              if (!hit) foreign = 'left_alone';
              else if (!trash || !c.capabilities?.has?.('MOVE')) foreign = 'no_move';
              else foreign = (await c.messageMove(String(hit.uid), trash.path, { uid: true })) ? 'moved' : 'move_failed';
            }
            const level = removed && (foreign === 'none' || foreign === 'moved') ? 'info' : 'warn';
            logger[level]?.({ draft: short(draftId), action: 'send-clear', result: removed ? 'ok' : 'no_uidplus', copies: own.length, foreign }, 'drafts: cleared after send');
          });
        });
      } catch (err) {
        logger.warn?.({ draft: short(draftId), action: 'send-clear', result: 'failed', errCode: err?.code || 'error' }, 'drafts: could not clear the draft after send');
      }
    });
  }

  // ── discard (§7) ───────────────────────────────────────────────────────

  async function doDiscard(draftId, foreign) {
    const tomb = store.tombstone(draftId);
    if (tomb?.reason === 'sent') throw Object.assign(new SendError(409, 'draft_closed'), { extra: { reason: 'sent' } });
    store.putTombstone(draftId, 'discarded');
    try {
      return await guarded(draftId, 'discard', () => withClient(async (c) => {
        const folder = await special(c, '\\Drafts');
        if (!folder) throw new SendError(409, 'no_drafts_folder');
        const trash = await special(c, '\\Trash');
        // The server's own MOVE or nothing: imapflow would emulate it with COPY + EXPUNGE.
        if (!trash || !c.capabilities?.has?.('MOVE')) throw new SendError(409, 'no_move');
        return inFolder(c, folder.path, async () => {
          const uids = await copiesOf(c, draftId);
          const hit = uids.includes(foreign) ? null : await foreignUid(c, foreign);
          if (hit) uids.push(hit.uid);
          if (uids.length && !(await c.messageMove(uids.join(','), trash.path, { uid: true }))) {
            throw Object.assign(new Error('move failed'), { code: 'move_failed' });
          }
          logger.info?.({ draft: short(draftId), action: 'discard', result: 'ok', moved: uids.length }, 'drafts: discarded');
          return { moved: uids.length };
        });
      }));
    } catch (err) {
      if (!tomb) store.removeTombstone(draftId, 'discarded'); // nothing moved: the draft stays editable
      throw err;
    }
  }

  // ── open (§8, §6) ──────────────────────────────────────────────────────

  const people = (field) => {
    const out = [];
    const walk = (list) => {
      for (const a of list || []) {
        if (Array.isArray(a.group)) walk(a.group);
        else if (isPlainAddress(a.address)) {
          // eslint-disable-next-line no-control-regex
          out.push({ name: String(a.name || '').replace(/[\r\n\u0000]/g, ' ').trim().slice(0, CAPS.displayName), address: a.address });
        }
      }
    };
    for (const f of [].concat(field || [])) walk(f.value);
    return out.slice(0, CAPS.recipients);
  };

  /** Where the replied-to original is now (§6), or null when it is gone. */
  async function replyTarget(c, ref, messageId) {
    const sameAt = async (folder, uid) => {
      try {
        return await inFolder(c, folder, async () => {
          const src = await sourceOf(c, uid);
          return Boolean(src) && cleanMessageId(first(parseHeaders(src), 'message-id')) === messageId;
        }, { readOnly: true });
      } catch {
        return false; // the folder itself is gone
      }
    };
    if (ref && await sameAt(ref.folder, ref.uid)) return { folder: ref.folder, uid: ref.uid };
    const list = await c.list();
    const usable = (f) => f && !flagSet(f.flags).has('\\Noselect');
    const inbox = list.find((f) => f.path.toUpperCase() === 'INBOX');
    const archive = list.find((f) => f.specialUse === '\\Archive');
    for (const f of [inbox, archive].filter(usable)) {
      const uids = await inFolder(c, f.path, () => searchHeader(c, 'Message-ID', messageId), { readOnly: true });
      if (uids.length) return { folder: f.path, uid: uids[uids.length - 1] };
    }
    return null;
  }

  async function open(ref) {
    return guarded('open', 'open', () => withClient(async (c) => {
      const folder = await special(c, '\\Drafts');
      if (!folder) throw new SendError(409, 'no_drafts_folder');
      if (ref.folder !== folder.path) throw new SendError(400, 'not_a_draft');
      const source = await inFolder(c, folder.path, () => sourceOf(c, ref.uid), { readOnly: true });
      if (!source) throw new SendError(404, 'not_found');

      const headers = parseHeaders(source);
      const parsed = await simpleParser(source, PARSE);
      const ours = draftIdOf(headers);
      const draftId = ours || crypto.randomUUID();
      const from = people(parsed.from)[0]?.address.toLowerCase();
      const identity = identities.find((i) => i.address.toLowerCase() === from) || identities[0];

      const replyRef = decodeReplyRef(first(headers, REPLY_REF_HEADER.toLowerCase()));
      const repliedTo = replyRef?.messageId || cleanMessageId(first(headers, 'in-reply-to'));
      const target = repliedTo ? await replyTarget(c, replyRef, repliedTo) : null;

      const text = typeof parsed.text === 'string' ? parsed.text : '';
      const html = !text.trim() && typeof parsed.html === 'string' && parsed.html.trim() ? sanitizeMailHtml(parsed.html, {}).html : null;
      logger.info?.({ draft: short(draftId), action: 'open', result: 'ok', foreign: !ours }, 'drafts: opened');
      return {
        draftId,
        // A draft from another mail client: the first save (or an untouched send) replaces this UID.
        ...(ours ? {} : { replaces: ref.uid, replacesMessageId: cleanMessageId(first(headers, 'message-id')) }),
        identityId: identity.id,
        to: people(parsed.to),
        cc: people(parsed.cc),
        bcc: people(parsed.bcc),
        // eslint-disable-next-line no-control-regex
        subject: String(parsed.subject || '').replace(/[\r\n\u0000]+/g, ' ').slice(0, CAPS.subject),
        text,
        html,
        inReplyTo: target,
        replyGone: Boolean(repliedTo) && !target,
        attachments: (parsed.attachments || [])
          .filter((a) => a.contentDisposition !== 'inline' || !a.contentId)
          .map((a) => ({ filename: a.filename || 'attachment', size: a.size || 0 })),
        closed: store.tombstone(draftId)?.reason || null,
      };
    }));
  }

  return {
    /** PUT /api/drafts/:draftId */
    async save(rawId, body) {
      const draftId = checkDraftId(rawId);
      const req = validateSendRequest(body, identities, { draft: true });
      return lock.runSave(draftId, () => doSave(draftId, req));
    },

    /** DELETE /api/drafts/:draftId[?uid=] */
    async discard(rawId, rawUid) {
      const draftId = checkDraftId(rawId);
      const foreign = optionalUid(rawUid, 'bad_uid');
      return lock.run(draftId, () => doDiscard(draftId, foreign));
    },

    open,
    attachmentsForSend,
    removeAfterDone,
    /** Run `fn` holding this draft's lock (the send route, [N1]). */
    withLock: (draftId, fn) => lock.run(draftId, fn),
  };
}

/**
 * Routes, mounted inside the `api` router (after the auth gate and the owner
 * pin; the app-wide CSRF guard covers PUT and DELETE) and ONLY when DRAFTS=on.
 * The save route has its own 64 kB JSON parser: a draft carries text, never
 * file bytes.
 * @param {ReturnType<typeof createDrafts>} drafts
 */
export function createDraftsRouter(drafts) {
  const router = express.Router();
  const json = express.json({ limit: DRAFT_BODY_LIMIT });
  const fail = (res, next) => (err) => {
    if (err instanceof SendError) return res.status(err.status).json({ error: err.code, ...(err.extra || {}) });
    return next(err);
  };

  router.get('/drafts/open', async (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const ref = mailRef({ folder: typeof req.query.folder === 'string' ? req.query.folder : '', uid: String(req.query.uid || '') }, 'bad_reference');
      return res.json(await drafts.open(ref));
    } catch (err) { return fail(res, next)(err); }
  });

  router.put('/drafts/:draftId', json, async (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    try { return res.json(await drafts.save(req.params.draftId, req.body)); } catch (err) { return fail(res, next)(err); }
  });

  router.delete('/drafts/:draftId', async (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const uid = typeof req.query.uid === 'string' && req.query.uid ? req.query.uid : null;
      return res.json(await drafts.discard(req.params.draftId, uid));
    } catch (err) { return fail(res, next)(err); }
  });

  return router;
}

// MailGeek inbox HTTP app (slice 2: read-only). Everything under /api except
// health and the auth proxy needs a basegeek session that passed the passkey
// gate for `mailgeek` (PASSKEY_GATE_SPEC §5) AND belongs to the one owner
// (INBOX_SPEC §4.5). Pulled out of server.js so tests drive it with supertest.

import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { renderMessage } from './message.js';
import { cleanQuery } from './mailbox.js';
import { toFtsMatch } from './ftsQuery.js';
import { checkPushEndpoint, EndpointError } from './netcheck.js';
import { createTriage, createTriageRouter } from './triage.js';
import { createUnsubscribeRouter } from './unsubscribe.js';
import { createSender, createSendRouter } from './send.js';
import { createDraftsRouter } from './drafts.js';
import { createImageSigner } from './imageToken.js';
import { createImageRouter, createImageSendersRouter } from './images.js';
import { ATTACHMENT_MAX_BYTES, ATTACHMENT_MAX_WAITING, downloadHeaders, findAttachment, parseAttachmentIndex } from './attachments.js';

const require = createRequire(import.meta.url);
const userServer = require('@geeksuite/user/server');

export const APP_ID = 'mailgeek';
const UPSTREAM_TIMEOUT_MS = 8000;

/** Folder paths travel URL-encoded in one segment; UIDs are positive integers. */
function parseUid(raw) {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 && n < 2 ** 32 ? n : null;
}

function forwardSetCookie(res, headers) {
  const cookies = typeof headers.getSetCookie === 'function'
    ? headers.getSetCookie()
    : (headers.get('set-cookie') ? [headers.get('set-cookie')] : []);
  if (cookies.length) res.setHeader('Set-Cookie', cookies);
}

/**
 * @param {object} deps
 * @param {ReturnType<import('./mailbox.js').createImapMailbox>} deps.mailbox
 * @param {object} deps.config            from loadConfig()
 * @param {any} [deps.logger]
 * @param {Function} [deps.authGated]     middleware: session + passkey for mailgeek (tests inject)
 * @param {Function} [deps.authSession]   middleware: session only, for /api/me (tests inject)
 * @param {typeof fetch} [deps.fetchImpl] upstream for the auth proxy (tests inject)
 * @param {{ store: any, pusher: any, publicKey: string } | null} [deps.push] null = push off
 * @param {(url: string) => Promise<string>} [deps.checkEndpoint] (tests inject)
 * @param {{ store: any, isReady: (folder: string) => boolean } | null} [deps.mirror] null = IMAP search only
 * @param {ReturnType<typeof createTriage>} [deps.triage] flag and move writes (tests inject)
 * @param {(folders: string[], change?: object) => void} [deps.onTriageWrite] called after a successful triage write (mirror nudge), with what was done
 * @param {{ store: any, isReady: (folder: string) => boolean } | null} [deps.threads] conversations (READING_SPEC R2); null = off
 * @param {() => void} [deps.onMailWrite] called after a send or draft write that succeeded (mirror nudge)
 * @param {ReturnType<typeof createSender>} [deps.sender] sending (SENDING_SPEC); absent = off (503 sending_off)
 * @param {ReturnType<import('./drafts.js').createDrafts> | null} [deps.drafts] drafts (DRAFTS_SPEC); absent = DRAFTS off, routes not mounted
 * @param {ReturnType<typeof createImageSigner>} [deps.imageSigner] /img/ tokens; default: a fresh random key
 * @param {(url: string) => Promise<{ type: string, body: Buffer }>} [deps.fetchImage] remote image fetch (tests inject)
 * @param {(url: string) => Promise<{ ok: boolean, status: number }>} [deps.postOneClick] one-click unsubscribe request (tests and the demo inject)
 * @param {number} [deps.attachmentMaxBytes] largest attachment served (tests inject a small one)
 * @param {object | null} [deps.imageSenders] the "always show images" list; default: the mirror store, if on
 */
export function createApp(deps) {
  const { mailbox, config } = deps;
  const logger = deps.logger || console;
  const fetchImpl = deps.fetchImpl || fetch;
  const push = deps.push || null;
  const mirror = deps.mirror || null;
  const threads = deps.threads || null;
  const checkEndpoint = deps.checkEndpoint || checkPushEndpoint;
  const triage = deps.triage || (config.imap ? createTriage(config.imap, { logger }) : null);
  const sender = deps.sender || createSender({ sendConfig: { state: 'off' }, logger });
  const drafts = deps.drafts || null;
  const imageSigner = deps.imageSigner || createImageSigner({ account: config.imap?.user || '' });
  const imageSenders = deps.imageSenders !== undefined
    ? deps.imageSenders
    : (typeof mirror?.store?.hasImageSender === 'function' ? mirror.store : null);
  const attachmentMaxBytes = Number.isInteger(deps.attachmentMaxBytes) ? deps.attachmentMaxBytes : ATTACHMENT_MAX_BYTES;
  let lastTestPush = 0;
  const authGated = deps.authGated || userServer.attachUser({ app: APP_ID, baseGeekUrl: config.baseGeekUrl });
  const authSession = deps.authSession || userServer.attachUser({ baseGeekUrl: config.baseGeekUrl });

  const ownerOnly = (req, res, next) => {
    const id = String(req.user?.id || req.user?._id || req.user?.userId || '');
    if (!id || id !== config.ownerUserId) {
      return res.status(403).json({ error: 'not_owner', message: 'This mailbox belongs to someone else.' });
    }
    return next();
  };

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    next();
  });

  app.use((req, res, next) => {
    // csrfGuard reads req.cookies; a tiny parser keeps cookie-parser out.
    if (!req.cookies) {
      req.cookies = {};
      for (const part of String(req.headers.cookie || '').split(';')) {
        const i = part.indexOf('=');
        if (i <= 0) continue;
        const raw = part.slice(i + 1).trim();
        // A stray % in any .clintgeek.com cookie must not take the app down.
        let value = raw;
        try { value = decodeURIComponent(raw); } catch { /* keep raw */ }
        req.cookies[part.slice(0, i).trim()] = value;
      }
    }
    next();
  });
  app.use(userServer.csrfGuard({ allowedOrigins: config.allowedOrigins, logger, appName: APP_ID }));
  // 16 kB for every route but POST /api/send, which mounts its own 28 MB
  // parser AFTER the auth gate and the owner pin (SENDING_SPEC §4 [G4]).
  // With DRAFTS=on, PUT /api/drafts/:id likewise brings its own 64 kB parser.
  const smallJson = express.json({ limit: '16kb' });
  const ownParser = (req) => (req.method === 'POST' && /^\/api\/send\/?$/i.test(req.path))
    || (Boolean(drafts) && req.method === 'PUT' && /^\/api\/drafts\/[^/]+\/?$/i.test(req.path));
  app.use((req, res, next) => (ownParser(req) ? next() : smallJson(req, res, next)));

  // Images for the message iframe: authorized by the signed token alone (no
  // cookie reaches here from the opaque-origin frame), so OUTSIDE /api and
  // before the PWA's fallback.
  app.use(createImageRouter({ signer: imageSigner, mailbox, fetchImage: deps.fetchImage, logger }));

  app.get('/api/health', (req, res) => res.json({ status: 'healthy', service: 'mailgeek-inbox' }));

  // ── auth proxy: the suite client calls /api/auth/* on its own origin ──
  const proxy = (upstreamPath, bodyFor) => async (req, res) => {
    try {
      const upstream = await fetchImpl(`${config.baseGeekUrl}${upstreamPath}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...userServer.authProxyHeaders(req) },
        body: JSON.stringify(bodyFor(req)),
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      });
      const data = await upstream.json().catch(() => ({}));
      forwardSetCookie(res, upstream.headers);
      return res.status(upstream.status).json(data);
    } catch {
      res.set('Retry-After', '5');
      return res.status(503).json({ message: 'Sign-in service is busy. Try again in a moment.', code: 'AUTH_UNAVAILABLE' });
    }
  };
  app.post('/api/auth/refresh', proxy('/api/auth/refresh', (req) => ({ refreshToken: req.body?.refreshToken, app: APP_ID })));
  app.post('/api/auth/logout', proxy('/api/auth/logout', () => ({})));

  // Session only (no passkey) so a new device can learn who it is and then be
  // asked for the passkey by the API calls below; still owner-only.
  app.get('/api/me', authSession, ownerOnly, userServer.meHandler());

  const api = express.Router();
  api.use(authGated, ownerOnly);

  api.get('/folders', async (req, res, next) => {
    try {
      res.json({ folders: await mailbox.listFolders() });
    } catch (err) { next(err); }
  });

  // A preview line for list rows, where it costs nothing: the local mirror
  // already holds each letter's text for search, so a ready folder's rows get
  // the first words from there, and the mail server is not asked for anything
  // more. No mirror, a folder still syncing, a letter the mirror has not
  // reached, or a failed read: the row goes out without a snippet, as before.
  // A snippet is used only when the mirror's row has the same subject as the
  // row the mail server just listed, so a UID that has come to mean another
  // letter never lends its text.
  const withSnippets = (folder, messages) => {
    if (!mirror || !Array.isArray(messages) || messages.length === 0) return messages;
    if (typeof mirror.store?.snippets !== 'function' || !mirror.isReady(folder)) return messages;
    try {
      const found = mirror.store.snippets(folder, messages.map((m) => m.uid));
      return messages.map((m) => {
        const hit = found.get(m.uid);
        return hit && hit.snippet && hit.subject === (m.subject || '') ? { ...m, snippet: hit.snippet } : m;
      });
    } catch (err) {
      logger.warn?.({ err: { message: err?.message } }, 'list: snippets failed, sending rows without');
      return messages;
    }
  };

  api.get('/folders/:folder/messages', async (req, res, next) => {
    try {
      // `fresh=1`: the person asked for the newest (Refresh). Only a mirror-backed reader acts on it.
      const out = await mailbox.listMessages(req.params.folder, { page: req.query.page, pageSize: req.query.pageSize, ...(req.query.fresh === '1' ? { fresh: true } : null) });
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ...out, messages: withSnippets(req.params.folder, out.messages) });
    } catch (err) { next(err); }
  });

  // People to offer while an address is typed (READING_SPEC R3): from the
  // mirror only, at most 8. No mirror → none, and compose works as it did.
  api.get('/correspondents', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    if (!mirror || typeof mirror.store?.correspondents !== 'function') return res.json({ people: [] });
    try {
      return res.json({ people: mirror.store.correspondents(q) });
    } catch (err) {
      logger.warn?.({ err: { message: err?.message } }, 'correspondents: lookup failed');
      return res.json({ people: [] });
    }
  });

  // What this server can do, so the app asks only for what is on.
  api.get('/features', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ threads: Boolean(threads) });
  });

  // Conversations (READING_SPEC R2): a folder as one row per conversation, and
  // one conversation's letters. From the mirror only. Off → 404; a folder the
  // mirror has not finished reading or indexing → 503, and the app shows the
  // plain list instead. The letters themselves are read by the message route.
  const threadsOff = (res) => res.status(404).json({ error: 'threads_off' });
  api.get('/folders/:folder/threads', async (req, res, next) => {
    if (!threads) return threadsOff(res);
    res.setHeader('Cache-Control', 'no-store');
    const folder = req.params.folder;
    try {
      if (req.query.fresh === '1') await mailbox.freshen?.();
      if (!threads.isReady(folder)) return res.status(503).json({ error: 'threads_not_ready' });
      const out = threads.store.listThreads(folder, { page: req.query.page, pageSize: req.query.pageSize });
      const validity = threads.store.getFolder(folder)?.uidvalidity;
      return res.json({ ...out, uidValidity: validity ? String(validity) : null, ...(mailbox.isBehind?.() ? { stale: true } : null) });
    } catch (err) { return next(err); }
  });
  api.get('/threads/:id', (req, res, next) => {
    if (!threads) return threadsOff(res);
    res.setHeader('Cache-Control', 'no-store');
    const folder = typeof req.query.folder === 'string' ? req.query.folder : '';
    if (!folder || req.params.id.length > 600) return res.status(400).json({ error: 'bad_thread' });
    try {
      if (!threads.isReady(folder)) return res.status(503).json({ error: 'threads_not_ready' });
      const out = threads.store.getThread(req.params.id, folder);
      return out ? res.json(out) : res.status(404).json({ error: 'not_found' });
    } catch (err) { return next(err); }
  });

  api.get('/folders/:folder/search', async (req, res, next) => {
    const q = cleanQuery(req.query.q);
    if (!q) return res.status(400).json({ error: 'empty_query' });
    res.setHeader('Cache-Control', 'no-store');
    // Local FTS5 mirror once the folder is fully synced; IONOS SEARCH otherwise
    // (first backfill still running, mirror off, or the index fails).
    const folder = req.params.folder;
    // `scope=all` (READING_SPEC R4): Inbox, Archive, Sent and Drafts together,
    // 50 at a time from `offset`. From Spam or Trash it is that folder alone.
    // Every folder searched must be fully mirrored; otherwise this falls
    // through to a search of this folder, and the answer's `scope` says so.
    if (req.query.scope === 'all' && mirror && typeof mirror.store.searchScope === 'function') {
      try {
        const folders = mirror.store.searchScope(folder);
        if (folders.every((f) => mirror.isReady(f))) {
          const out = mirror.store.search(toFtsMatch(q), { folders, limit: 50, offset: req.query.offset });
          const uidValidities = {};
          for (const f of folders) { const v = mirror.store.getFolder(f)?.uidvalidity; if (v) uidValidities[f] = String(v); }
          // Each letter with its first words and its own folder's numbering: a result is acted on where it lives.
          const words = new Map(folders.map((f) => [f, mirror.store.snippets(f, out.messages.filter((m) => m.folder === f).map((m) => m.uid))]));
          out.messages = out.messages.map((m) => ({ ...m, uidValidity: uidValidities[m.folder] || null, snippet: words.get(m.folder)?.get(m.uid)?.snippet || '' }));
          return res.json({ query: q, ...out, source: 'mirror', scope: folders.length > 1 ? 'all' : 'folder', folders, uidValidities, offset: Math.max(0, Math.floor(Number(req.query.offset)) || 0) });
        }
      } catch (err) {
        logger.warn?.({ err: { message: err?.message } }, 'search: all-mail search failed, searching this folder');
      }
    }
    if (mirror && mirror.isReady(folder)) {
      try {
        const out = mirror.store.search(toFtsMatch(q), { folder });
        const validity = mirror.store.getFolder?.(folder)?.uidvalidity;
        return res.json({ query: q, ...out, messages: withSnippets(folder, out.messages), source: 'mirror', scope: 'folder', uidValidity: validity ? String(validity) : null });
      } catch (err) {
        logger.warn?.({ err: { message: err?.message } }, 'search: mirror failed, using IMAP');
      }
    }
    try {
      return res.json({ ...(await mailbox.searchMessages(folder, q)), source: 'imap', scope: 'folder' });
    } catch (err) { return next(err); }
  });

  api.get('/folders/:folder/messages/:uid', async (req, res, next) => {
    const uid = parseUid(req.params.uid);
    if (!uid) return res.status(400).json({ error: 'bad_uid' });
    try {
      // `v`: the UIDVALIDITY of the list this UID was read from (READING_SPEC R1).
      const raw = await mailbox.fetchSource(req.params.folder, uid, { uidValidity: typeof req.query.v === 'string' ? req.query.v : undefined });
      if (!raw) return res.status(404).json({ error: 'not_found' });
      // Remote images: only on ?images=1 (this read) or for a sender on the
      // "always" list. cid: images always load (they are in the message).
      const askedForImages = req.query.images === '1';
      let alwaysLoadImages = false;
      const msg = await renderMessage(raw.source, {
        publicOrigin: config.publicOrigin,
        signer: imageSigner,
        identity: { folder: req.params.folder, uid },
        allowRemote: (fromAddress) => {
          alwaysLoadImages = Boolean(imageSenders && fromAddress && imageSenders.hasImageSender(fromAddress));
          return askedForImages || alwaysLoadImages;
        },
      });
      res.setHeader('Cache-Control', 'no-store');
      return res.json({
        uid, folder: req.params.folder, seen: raw.seen, flagged: raw.flagged, ...msg,
        alwaysLoadImages,
        canAlwaysLoadImages: Boolean(imageSenders),
      });
    } catch (err) { return next(err); }
  });

  // One attachment, as a download only (INBOX_SPEC §4.2 item 7). Behind the
  // same gate as the message itself: session + passkey + owner (api.use above).
  // The index is the file's place in the message's `attachments` list.
  // One at a time (Server #5278): a download holds the whole message and the
  // decoded file in memory, up to 70 MB each, on a machine shared with many
  // other containers. The next one starts when the one before has left the
  // socket; with two already waiting, a further one is told to come back.
  let downloadTail = Promise.resolve();
  let downloadsWaiting = 0;
  api.get('/folders/:folder/messages/:uid/attachments/:index', async (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    const uid = parseUid(req.params.uid);
    if (!uid) return res.status(400).json({ error: 'bad_uid' });
    const index = parseAttachmentIndex(req.params.index);
    if (index === null) return res.status(400).json({ error: 'bad_attachment' });
    if (downloadsWaiting >= ATTACHMENT_MAX_WAITING) {
      res.set('Retry-After', '5');
      return res.status(429).json({ error: 'busy', message: 'Another download is running. Try again in a moment.' });
    }
    downloadsWaiting += 1;
    const turn = downloadTail.then(async () => {
      downloadsWaiting -= 1;
      // The person may give up at any point. A response that is already
      // closed never emits 'finish' or 'close' again, so waiting for either
      // would hold the line forever (Gemmy #5334): look before each step.
      const gone = () => req.destroyed || res.destroyed || res.closed || res.writableEnded;
      if (gone()) return undefined; // gave up while waiting
      const raw = await mailbox.fetchSource(req.params.folder, uid, { uidValidity: typeof req.query.v === 'string' ? req.query.v : undefined });
      if (gone()) return undefined; // gave up during the read: do not parse it
      if (!raw) return res.status(404).json({ error: 'not_found' });
      const file = await findAttachment(raw.source, index);
      if (gone()) return undefined;
      if (!file) return res.status(404).json({ error: 'not_found' });
      if (file.content.length > attachmentMaxBytes) return res.status(413).json({ error: 'attachment_too_large' });
      res.set(downloadHeaders(file.filename, file.content.length));
      // Hold the turn until the bytes are out, or the socket is gone.
      await new Promise((resolve) => {
        if (gone()) { resolve(); return; }
        res.once('finish', resolve);
        res.once('close', resolve);
        res.once('error', resolve);
        res.status(200).end(file.content, () => resolve());
      });
      return undefined;
    });
    downloadTail = turn.catch(() => {});
    try { return await turn; } catch (err) { return next(err); }
  });

  // ── push (INBOX_SPEC §4.4): subscriptions are bound to the device (basegeek family) ──
  const pushOff = (res) => res.status(503).json({ error: 'push_not_configured' });
  const b64url = (v, min, max) => typeof v === 'string' && v.length >= min && v.length <= max && /^[A-Za-z0-9_-]+=*$/.test(v);

  api.get('/push/key', (req, res) => (push ? res.json({ publicKey: push.publicKey }) : pushOff(res)));

  api.get('/push/subscriptions', (req, res) => {
    if (!push) return pushOff(res);
    const mine = req.user?.family || null;
    res.setHeader('Cache-Control', 'no-store');
    return res.json({
      subscriptions: push.store.list().map((s) => ({ id: s.id, label: s.label, createdAt: s.createdAt, thisDevice: Boolean(mine) && s.family === mine })),
    });
  });

  api.post('/push/subscriptions', async (req, res, next) => {
    if (!push) return pushOff(res);
    const family = req.user?.family;
    if (!family) return res.status(400).json({ error: 'no_device_session' });
    const sub = req.body?.subscription;
    if (!sub || typeof sub !== 'object' || !b64url(sub.keys?.p256dh, 80, 100) || !b64url(sub.keys?.auth, 16, 32)) {
      return res.status(400).json({ error: 'bad_subscription' });
    }
    const label = typeof req.body?.label === 'string'
      ? req.body.label.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 60) // eslint-disable-line no-control-regex
      : '';
    try {
      const endpoint = await checkEndpoint(sub.endpoint);
      const row = push.store.add({ endpoint, keys: sub.keys, family, label: label || 'Device' });
      return res.status(201).json({ id: row.id, label: row.label });
    } catch (err) {
      if (err instanceof EndpointError || err?.code?.startsWith?.('endpoint_') || err?.code === 'bad_endpoint') {
        return res.status(400).json({ error: err.code });
      }
      if (err?.code === 'too_many_subscriptions') return res.status(409).json({ error: err.code });
      return next(err);
    }
  });

  api.delete('/push/subscriptions/:id', (req, res) => {
    if (!push) return pushOff(res);
    return push.store.remove(String(req.params.id)) ? res.status(204).end() : res.status(404).json({ error: 'not_found' });
  });

  /** One test push to this device only; at most one every 10 s. */
  api.post('/push/test', async (req, res, next) => {
    if (!push) return pushOff(res);
    const family = req.user?.family;
    if (!family) return res.status(400).json({ error: 'no_device_session' });
    if (Date.now() - lastTestPush < 10000) return res.status(429).json({ error: 'slow_down' });
    lastTestPush = Date.now();
    try {
      const out = await push.pusher.send([{ title: 'MailGeek', body: 'Notifications are on for this device.', url: '/', tag: 'mailgeek-test' }], { onlyFamily: family });
      return res.json(out);
    } catch (err) { return next(err); }
  });

  // Triage (read/unread, flag, move, Not junk, a new folder, Empty Trash): the only write routes on mail.
  if (triage) api.use(createTriageRouter(triage, { onWrite: deps.onTriageWrite, logger }));

  // One-click unsubscribe (DAILY_USE_SPEC D3): a request to the list's own address, taken from the letter.
  api.use(createUnsubscribeRouter({ mailbox, postOneClick: deps.postOneClick, logger }));

  // A send or a draft write that went through changed Sent or Drafts on the
  // mail server: tell the owner (the mirror nudge), so a list read from the
  // mirror shows it soon. Fire-and-forget, after the answer has gone out.
  if (deps.onMailWrite) {
    api.use((req, res, next) => {
      if (req.method !== 'GET' && /^\/(send|drafts)(\/|$)/i.test(req.path)) {
        res.once('finish', () => {
          if (res.statusCode >= 400) return;
          try { deps.onMailWrite(); } catch (err) { logger.warn?.({ err: { message: err?.message } }, 'inbox: onMailWrite failed'); }
        });
      }
      next();
    });
  }

  // Sending: answers 503 sending_off / sending_misconfigured unless the
  // send override is applied and identities.json is valid.
  api.use(createSendRouter(sender));

  // Drafts: mounted only when DRAFTS=on. Off → these paths are a plain 404.
  if (drafts) api.use(createDraftsRouter(drafts));

  // "Always show images from <sender>": 503 image_senders_off without the mirror.
  api.use(createImageSendersRouter(imageSenders));

  app.use('/api', api);
  app.use('/api', (req, res) => res.status(404).json({ error: 'not_found' }));

  // ── the PWA ──
  const staticDir = config.staticDir && fs.existsSync(config.staticDir) ? config.staticDir : null;
  if (staticDir) {
    app.use(express.static(staticDir, {
      index: false,
      setHeaders(res, filePath) {
        if (filePath.includes(`${path.sep}assets${path.sep}`)) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        } else {
          res.setHeader('Cache-Control', 'no-cache');
        }
      },
    }));
    // SPA fallback for page routes only: anything that looks like a file
    // 404s, so a stale hashed asset is never answered with index.html.
    app.get(/^\/(?!api\/).*/, (req, res) => {
      if (/\/[^/?]+\.[^/]+$/.test(req.path)) return res.status(404).end();
      res.setHeader('Cache-Control', 'no-cache');
      return res.sendFile(path.join(staticDir, 'index.html'));
    });
  }

  // Errors: never echo IMAP or parser messages (they can carry addresses).
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    // Body parser refusals are the client's: a too-large or broken JSON body.
    if (err?.type === 'entity.too.large') return res.status(413).json({ error: 'too_large' });
    if (err?.type === 'entity.parse.failed' || err?.type === 'encoding.unsupported' || err?.type === 'charset.unsupported') {
      return res.status(400).json({ error: 'bad_json' });
    }
    const code = err?.code || err?.name || 'error';
    logger.error?.({ code, path: req.path }, 'inbox: request failed');
    if (err?.mailboxMissing || /NONEXISTENT|Mailbox doesn't exist/i.test(String(err?.responseText || ''))) {
      return res.status(404).json({ error: 'no_such_folder' });
    }
    return res.status(502).json({ error: 'mail_server_error', message: 'Could not reach the mail server. Try again.' });
  });

  return app;
}

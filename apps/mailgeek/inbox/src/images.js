// /img/<token> and the "always show images" sender list (INBOX_SPEC §4.2
// items 3, 5, 6).
//
// /img/ is mounted OUTSIDE /api: the message iframe has an opaque origin and
// sends no cookie, so there is no session to check. The signed token is the
// whole authorization; a bad, tampered or expired token is a 403 before
// anything is fetched or read.
//
// Every image answer carries the sniffed raster type (never the sender's),
// nosniff and `default-src 'none'; sandbox`, so even a mistake here could not
// run as a page on mail.clintgeek.com.

import express from 'express';
import { simpleParser } from 'mailparser';
import { fetchRemoteImage, sniffRasterType, ImageError } from './imageProxy.js';
import { listedAttachments, parseAttachmentIndex, previewKind } from './attachments.js';
import { findCidPart } from './message.js';

const IMAGE_CSP = "default-src 'none'; sandbox";

function imageHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', IMAGE_CSP);
  res.setHeader('Referrer-Policy', 'no-referrer');
}

/**
 * @param {object} deps
 * @param {ReturnType<import('./imageToken.js').createImageSigner>} deps.signer
 * @param {{ fetchSource: (folder: string, uid: number) => Promise<{ source: Buffer } | null> }} deps.mailbox
 * @param {(url: string) => Promise<{ type: string, body: Buffer }>} [deps.fetchImage]  remote fetch (tests inject)
 * @param {any} [deps.logger]
 */
export function createImageRouter(deps) {
  const { signer, mailbox } = deps;
  const fetchImage = deps.fetchImage || ((url) => fetchRemoteImage(url));
  const logger = deps.logger || console;
  const router = express.Router();

  // A small memory of parsed messages, so a letter with eight inline images is
  // fetched and parsed once, not eight times. Bounded by count and age.
  const parsedCache = new Map();
  const CACHE_MAX = 4;
  const CACHE_MS = 2 * 60 * 1000;
  async function inlineParts(folder, uid) {
    const key = `${uid}\0${folder}`;
    const hit = parsedCache.get(key);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.attachments;
    const raw = await mailbox.fetchSource(folder, uid);
    if (!raw) return null;
    const parsed = await simpleParser(raw.source, { skipImageLinks: true, skipTextToHtml: true, skipTextLinks: true });
    const attachments = (parsed.attachments || []).filter((a) => a.cid || a.contentId)
      .map((a) => ({ cid: a.cid, contentId: a.contentId, content: a.content }));
    // The listed files too, in the order the reader numbers them (READING_SPEC R5).
    attachments.listed = listedAttachments(parsed).map((a) => a.content);
    parsedCache.delete(key);
    parsedCache.set(key, { at: Date.now(), attachments });
    while (parsedCache.size > CACHE_MAX) parsedCache.delete(parsedCache.keys().next().value);
    return attachments;
  }

  const refuse = (res, status) => {
    imageHeaders(res);
    res.setHeader('Cache-Control', 'no-store');
    return res.status(status).end();
  };

  router.get('/img/:token', async (req, res) => {
    const claim = signer.verify(req.params.token);
    if (!claim) return refuse(res, 403);
    try {
      let type;
      let body;
      if (claim.kind === 'cid') {
        const parts = await inlineParts(claim.folder, claim.uid);
        const part = parts && findCidPart(parts, claim.ref);
        if (!part || !Buffer.isBuffer(part.content)) return refuse(res, 404);
        type = sniffRasterType(part.content);
        if (!type) return refuse(res, 415);
        body = part.content;
      } else if (claim.kind === 'att') {
        // An attached picture: the one file the token names, and only if its
        // own bytes say it is a raster picture. HTML or SVG never leaves here.
        const index = parseAttachmentIndex(claim.ref);
        const parts = index === null ? null : await inlineParts(claim.folder, claim.uid);
        const content = parts?.listed?.[index];
        if (!Buffer.isBuffer(content)) return refuse(res, 404);
        if (previewKind(content) !== 'image') return refuse(res, 415);
        type = sniffRasterType(content);
        if (!type) return refuse(res, 415);
        body = content;
      } else {
        ({ type, body } = await fetchImage(claim.ref));
        // fetchRemoteImage already sniffed; check again so an injected or
        // future fetcher can never hand back something that isn't raster.
        if (sniffRasterType(body) !== type) return refuse(res, 415);
      }
      imageHeaders(res);
      res.setHeader('Content-Type', type);
      res.setHeader('Content-Length', String(body.length));
      res.setHeader('Cache-Control', 'private, max-age=600');
      return res.status(200).end(body);
    } catch (err) {
      if (err instanceof ImageError) {
        // The URL is the sender's tracking key; only the reason is logged.
        logger.info?.({ reason: err.code, kind: claim.kind }, 'img: refused');
        return refuse(res, err.code === 'not_raster' ? 415 : 502);
      }
      logger.warn?.({ code: err?.code || err?.name || 'error', kind: claim.kind }, 'img: failed');
      return refuse(res, 502);
    }
  });

  return router;
}

/** A lowercased email address, or null. Not a full RFC 5322 parser on purpose. */
export function cleanSenderAddress(raw) {
  if (typeof raw !== 'string') return null;
  const a = raw.trim().toLowerCase();
  if (!a || a.length > 254) return null;
  // eslint-disable-next-line no-control-regex
  if (/[\s\u0000-\u001f\u007f<>"]/.test(a)) return null;
  const at = a.lastIndexOf('@');
  if (at <= 0 || at === a.length - 1) return null;
  return a;
}

/**
 * Routes under the authenticated /api router.
 * @param {{ listImageSenders: Function, addImageSender: Function, removeImageSender: Function } | null} store
 *        null when the mirror is off: the list lives in mirror.db
 */
export function createImageSendersRouter(store) {
  const router = express.Router();
  const off = (res) => res.status(503).json({ error: 'image_senders_off' });

  router.get('/image-senders', (req, res) => {
    if (!store) return off(res);
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ senders: store.listImageSenders() });
  });

  router.post('/image-senders', (req, res) => {
    if (!store) return off(res);
    const address = cleanSenderAddress(req.body?.address);
    if (!address) return res.status(400).json({ error: 'bad_address' });
    store.addImageSender(address);
    return res.status(201).json({ address });
  });

  router.delete('/image-senders/:address', (req, res) => {
    if (!store) return off(res);
    const address = cleanSenderAddress(req.params.address);
    if (!address) return res.status(400).json({ error: 'bad_address' });
    return store.removeImageSender(address) ? res.status(204).end() : res.status(404).json({ error: 'not_found' });
  });

  return router;
}

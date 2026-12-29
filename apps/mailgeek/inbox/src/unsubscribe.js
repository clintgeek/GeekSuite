// Leaving a mailing list (DAILY_USE_SPEC D3).
//
// The List-Unsubscribe header (RFC 2369) says how; List-Unsubscribe-Post
// (RFC 8058) says one POST is enough. The app offers it, the person taps, and
// only then does this server make the request. The address always comes from
// the letter itself, read again, never from the request: so nothing but a
// letter in this mailbox can make the server call anything.
//
// The request goes through the same guard as the image proxy (netcheck.js
// vetTarget): public addresses only, the socket pinned to the address checked.
// Redirects are not followed, the answer's body is not read, and nothing about
// the person is sent.

import https from 'node:https';
import express from 'express';
import { vetTarget } from './netcheck.js';
import { parseHeaders } from './sendMessage.js';
import { isPlainAddress } from './sendConfig.js';
import { parseUid, uidValidityText } from './triage.js';

export const LINK_MAX = 2000;
export const SUBJECT_MAX = 200;
export const ONE_CLICK_TIMEOUT_MS = 10_000;
const ONE_CLICK_BODY = 'List-Unsubscribe=One-Click';
const USER_AGENT = 'Mozilla/5.0 (compatible; mail-unsubscribe)';
/** A letter's headers are at its start: no need to read a 70 MB letter for them. */
const HEADER_BYTES = 256 * 1024;

/** An https: address that can be opened or posted to, as a clean URL, or null. */
function httpsLink(uri) {
  if (!/^https:/i.test(uri) || uri.length > LINK_MAX) return null;
  try {
    const url = new URL(uri);
    // A name and password in an address is a trick, not a list.
    if (url.username || url.password || url.href.length > LINK_MAX) return null;
    return url.href;
  } catch { return null; }
}

/** { address, subject } from a mailto: URI that names one plain address, or null. */
function mailtoOf(uri) {
  if (!/^mailto:/i.test(uri)) return null;
  const [to, ...rest] = uri.slice('mailto:'.length).split('?');
  let address;
  try { address = decodeURIComponent(to).trim(); } catch { return null; }
  if (!isPlainAddress(address)) return null;
  let subject = '';
  for (const pair of rest.join('?').split('&')) {
    const at = pair.indexOf('=');
    if (at < 0 || pair.slice(0, at).toLowerCase() !== 'subject') continue;
    // In a mailto: address a plus is a plus, so not URLSearchParams.
    try { subject = decodeURIComponent(pair.slice(at + 1)); } catch { subject = ''; }
    break;
  }
  subject = Array.from(subject.replace(/\p{Cc}/gu, '').trim()).slice(0, SUBJECT_MAX).join('').trim();
  return { address, subject: subject || 'unsubscribe' };
}

/**
 * What the two headers offer, or null. Never throws.
 * @param {string[]} header  the List-Unsubscribe values
 * @param {string[]} [post]  the List-Unsubscribe-Post values
 * @returns {{ oneClick: boolean, link: string | null, mailto: { address: string, subject: string } | null } | null}
 */
export function parseUnsubscribe(header, post = []) {
  let link = null;
  let mailto = null;
  for (const [, inside] of (header || []).join(',').matchAll(/<([^<>]*)>/g)) {
    link = link || httpsLink(inside.replace(/\s+/g, '')); // a long address may be folded over lines
    mailto = mailto || mailtoOf(inside.trim());
  }
  if (!link && !mailto) return null;
  const oneClick = Boolean(link) && (post || []).some((v) => /^List-Unsubscribe\s*=\s*One-Click$/i.test(v.trim()));
  return { oneClick, link, mailto };
}

/** The same, from a letter's raw bytes. */
export function unsubscribeOf(source) {
  const headers = parseHeaders(source.slice(0, HEADER_BYTES));
  return parseUnsubscribe(headers.get('list-unsubscribe'), headers.get('list-unsubscribe-post'));
}

export class UnsubscribeError extends Error {
  constructor(code) { super(code); this.code = code; }
}

/**
 * The one-click request. Resolves with the list's answer; throws
 * UnsubscribeError when there was none, or when the address may not be called.
 * @param {string} link
 * @param {object} [deps]
 * @param {(host: string) => Promise<{ address: string }[]>} [deps.lookup]
 * @param {(ip: string) => boolean} [deps.isAllowedAddress]  tests widen this to reach 127.0.0.1
 * @param {typeof https.request} [deps.request]  tests inject a plain-HTTP one
 * @param {number} [deps.timeoutMs]
 * @returns {Promise<{ ok: boolean, status: number }>}
 */
export async function postOneClick(link, deps = {}) {
  const request = deps.request || https.request;
  const { deadline, options } = await vetTarget(link, {
    protocols: ['https:'], timeoutMs: deps.timeoutMs || ONE_CLICK_TIMEOUT_MS,
    lookup: deps.lookup, isAllowedAddress: deps.isAllowedAddress, makeError: (code) => new UnsubscribeError(code),
  });
  return new Promise((resolve, reject) => {
    let timer = null;
    const req = request({
      ...options,
      method: 'POST',
      headers: {
        ...options.headers,
        'User-Agent': USER_AGENT,
        'Content-Type': 'application/x-www-form-urlencoded',
        'Content-Length': String(Buffer.byteLength(ONE_CLICK_BODY)),
        Connection: 'close',
      },
    }, (res) => {
      clearTimeout(timer);
      const status = res.statusCode || 0;
      res.on('error', () => {}); // the body is dropped unread, on purpose
      req.destroy();
      // A redirect is an answer like any other here: not a yes, and not followed.
      resolve({ ok: status >= 200 && status < 300, status });
    });
    const fail = (code) => { clearTimeout(timer); req.destroy(); reject(new UnsubscribeError(code)); };
    timer = setTimeout(() => fail('timeout'), Math.max(0, deadline - Date.now()));
    req.on('error', () => fail('upstream_error'));
    req.end(ONE_CLICK_BODY);
  });
}

/** Refusals of the address itself, as opposed to a list that did not answer. */
const BAD_ADDRESS = new Set(['bad_url', 'bad_scheme', 'not_public']);

/**
 * POST /folders/:folder/messages/:uid/unsubscribe, mounted inside the `api`
 * router (after the auth gate and the owner pin; the CSRF guard covers it).
 * Logs carry the reason and the status only: the address is the sender's key
 * to this mailbox.
 * @param {object} deps
 * @param {{ fetchSource: Function }} deps.mailbox
 * @param {(link: string) => Promise<{ ok: boolean, status: number }>} [deps.postOneClick]
 * @param {any} [deps.logger]
 */
export function createUnsubscribeRouter(deps) {
  const { mailbox } = deps;
  const post = deps.postOneClick || ((link) => postOneClick(link));
  const logger = deps.logger || console;
  const router = express.Router();

  router.post('/folders/:folder/messages/:uid/unsubscribe', async (req, res, next) => {
    const uid = parseUid(req.params.uid);
    if (!uid) return res.status(400).json({ error: 'bad_uid' });
    const asked = req.body?.uidValidity;
    if (asked !== undefined && (typeof asked !== 'string' || !uidValidityText(asked))) return res.status(400).json({ error: 'bad_uid_validity' });
    try {
      const raw = await mailbox.fetchSource(req.params.folder, uid, { uidValidity: asked });
      if (!raw) return res.status(404).json({ error: 'not_found' });
      // The folder was renumbered since the list was read: this may be another letter.
      if (asked !== undefined && raw.uidValidity !== asked) return res.status(409).json({ error: 'uid_validity_changed' });
      const how = unsubscribeOf(raw.source);
      if (!how?.oneClick) return res.status(409).json({ error: 'no_one_click' });
      let out;
      try {
        out = await post(how.link);
      } catch (err) {
        if (!(err instanceof UnsubscribeError)) throw err;
        logger.info?.({ reason: err.code }, 'unsubscribe: no answer');
        if (BAD_ADDRESS.has(err.code)) return res.status(400).json({ error: 'bad_unsubscribe_address' });
        return res.status(502).json({ error: 'unsubscribe_failed' });
      }
      if (out.ok) return res.json({ ok: true });
      logger.info?.({ status: out.status }, 'unsubscribe: refused by the list');
      return res.status(502).json({ error: 'unsubscribe_failed', status: out.status });
    } catch (err) { return next(err); }
  });

  return router;
}

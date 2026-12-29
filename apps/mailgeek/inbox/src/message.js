// Raw RFC 822 bytes → what the reader shows. HTML goes through the sanitizer.
//
// Images (INBOX_SPEC §4.2 items 3, 5, 6; as built 2026-12-25):
//   - cid: images that name a part of this message load automatically: they
//     are rewritten to /img/<token> (imageToken.js) and app.js serves the
//     part's bytes, raster only.
//   - Remote images stay blocked (placeholder) unless the caller allows them
//     for this read: ?images=1, or the sender is on the "always" list. Then
//     they too become /img/<token> and go through the proxy (imageProxy.js).
//   - Without a signer (drafts.js, tests) every image stays blocked.

import { simpleParser } from 'mailparser';
import { sanitizeMailHtml, PUBLIC_ORIGIN_DEFAULT } from './sanitize.js';
import { listedAttachments, previewKind } from './attachments.js';
import { findInvite } from './invite.js';
import { unsubscribeOf } from './unsubscribe.js';

const addrList = (a) => {
  if (!a) return [];
  const list = Array.isArray(a) ? a.flatMap((x) => x.value || []) : (a.value || []);
  return list.map((v) => ({ name: v.name || '', address: v.address || '' }));
};

const stripCid = (v) => String(v || '').replace(/^cid:/i, '').trim().replace(/^<|>$/g, '');

/** The message's inline part for a cid: reference, or null. */
export function findCidPart(attachments, ref) {
  const want = stripCid(ref);
  if (!want) return null;
  const list = attachments || [];
  return list.find((a) => stripCid(a.cid || a.contentId) === want)
    || list.find((a) => stripCid(a.cid || a.contentId).toLowerCase() === want.toLowerCase())
    || null;
}

/**
 * @param {Buffer|string} source  the message's raw bytes
 * @param {object} [opts]
 * @param {string} [opts.publicOrigin]
 * @param {ReturnType<import('./imageToken.js').createImageSigner>} [opts.signer]  absent = every image blocked
 * @param {{ folder: string, uid: number }} [opts.identity]  the message, bound into each token
 * @param {boolean | ((fromAddress: string) => boolean)} [opts.allowRemote]  load remote images this time
 */
export async function renderMessage(source, opts = {}) {
  const parsed = await simpleParser(source, {
    skipImageLinks: true,
    skipTextToHtml: true,
    skipTextLinks: true,
  });
  const from = addrList(parsed.from);
  const fromAddress = String(from[0]?.address || '').trim().toLowerCase();
  const origin = String(opts.publicOrigin || PUBLIC_ORIGIN_DEFAULT).replace(/\/+$/, '');
  const { signer, identity } = opts;
  const canSign = Boolean(signer && identity && typeof identity.folder === 'string' && Number.isInteger(identity.uid));
  const allowRemote = canSign && (typeof opts.allowRemote === 'function' ? Boolean(opts.allowRemote(fromAddress)) : opts.allowRemote === true);

  const rewriteImage = (url, kind) => {
    if (!canSign) return null;
    if (kind === 'cid' && !findCidPart(parsed.attachments, url)) return null;
    if (kind === 'remote' && !allowRemote) return null;
    const token = signer.sign({ kind, ref: kind === 'cid' ? stripCid(url) : url, folder: identity.folder, uid: identity.uid });
    return token ? `${origin}/img/${token}` : null;
  };

  let html = null;
  let blockedImages = 0;
  let remoteImages = 0;
  let inlineImages = 0;
  if (typeof parsed.html === 'string' && parsed.html.trim()) {
    const out = sanitizeMailHtml(parsed.html, { publicOrigin: origin, rewriteImage });
    html = out.html;
    blockedImages = out.blockedImages;
    remoteImages = out.remoteImages;
    inlineImages = out.inlineImages;
  }
  return {
    subject: parsed.subject || '',
    from,
    to: addrList(parsed.to),
    cc: addrList(parsed.cc),
    replyTo: addrList(parsed.replyTo),
    date: parsed.date ? parsed.date.toISOString() : null,
    messageId: parsed.messageId || null,
    text: typeof parsed.text === 'string' ? parsed.text : '',
    html,
    blockedImages,
    // How many remote images the HTML has, and whether this render loaded them.
    remoteImages,
    remoteImagesLoaded: allowRemote && remoteImages > 0,
    // Pictures carried in the message, which always load. When some show,
    // the reader drops the "images hidden" bar (Chef #4800).
    inlineImages,
    // How to leave the list this letter came from, and the meeting it carries
    // (DAILY_USE_SPEC D3, D4): each null when there is none.
    unsubscribe: unsubscribeOf(source),
    invite: findInvite(parsed.attachments),
    // `index` is the file's place in this list: GET …/attachments/<index> downloads it.
    // `preview` (READING_SPEC R5): 'image' or 'pdf' when the app may show the
    // file, decided by its bytes. A picture also gets `previewUrl`, a token
    // for that one file; a PDF is read through the download route.
    attachments: listedAttachments(parsed)
      .map((a, index) => {
        const preview = previewKind(a.content);
        const token = preview === 'image' && canSign ? signer.sign({ kind: 'att', ref: String(index), folder: identity.folder, uid: identity.uid }) : null;
        return {
          index, filename: a.filename || '', contentType: a.contentType || '', size: a.size || 0,
          ...(preview === 'pdf' || token ? { preview } : null),
          ...(token ? { previewUrl: `${origin}/img/${token}` } : null),
        };
      }),
  };
}

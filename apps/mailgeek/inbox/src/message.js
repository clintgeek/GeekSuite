// Raw RFC 822 bytes → what the reader shows. HTML goes through the sanitizer;
// remote and cid: images stay blocked until the /img/ proxy lands (slice 4).

import { simpleParser } from 'mailparser';
import { sanitizeMailHtml } from './sanitize.js';

const addrList = (a) => {
  if (!a) return [];
  const list = Array.isArray(a) ? a.flatMap((x) => x.value || []) : (a.value || []);
  return list.map((v) => ({ name: v.name || '', address: v.address || '' }));
};

/**
 * @param {Buffer|string} source  the message's raw bytes
 * @param {{ publicOrigin?: string }} [opts]
 */
export async function renderMessage(source, opts = {}) {
  const parsed = await simpleParser(source, {
    skipImageLinks: true,
    skipTextToHtml: true,
    skipTextLinks: true,
  });
  let html = null;
  let blockedImages = 0;
  let remoteImages = 0;
  if (typeof parsed.html === 'string' && parsed.html.trim()) {
    const out = sanitizeMailHtml(parsed.html, { publicOrigin: opts.publicOrigin });
    html = out.html;
    blockedImages = out.blockedImages;
    remoteImages = out.remoteImages;
  }
  return {
    subject: parsed.subject || '',
    from: addrList(parsed.from),
    to: addrList(parsed.to),
    cc: addrList(parsed.cc),
    replyTo: addrList(parsed.replyTo),
    date: parsed.date ? parsed.date.toISOString() : null,
    messageId: parsed.messageId || null,
    text: typeof parsed.text === 'string' ? parsed.text : '',
    html,
    blockedImages,
    remoteImages,
    attachments: (parsed.attachments || [])
      .filter((a) => a.contentDisposition !== 'inline' || !a.contentId)
      .map((a) => ({ filename: a.filename || '', contentType: a.contentType || '', size: a.size || 0 })),
  };
}

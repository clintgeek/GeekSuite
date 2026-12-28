// Attachment download (INBOX_SPEC \u00a74.2 item 7; Gemmy #4965 "H1").
//
// A message's files leave only as a download: never shown by this origin.
// So every answer is application/octet-stream with
// `Content-Disposition: attachment`, nosniff, a CSP that allows nothing, and
// no-store, whatever type the sender claimed. The filename the browser saves
// under is the sender's, cleaned: nothing that is a path, a control or
// direction character, or a quote survives.

import { simpleParser } from 'mailparser';
import { sniffRasterType } from './imageProxy.js';

/** IONOS takes mail up to 70 MB; one decoded file can never be larger. */
export const ATTACHMENT_MAX_BYTES = 70 * 1024 * 1024;
/** Downloads run one at a time; this many more may wait their turn before a 429. */
export const ATTACHMENT_MAX_WAITING = 2;
const NAME_MAX = 120;

/** A picture larger than this is download only (READING_SPEC R5). */
export const PREVIEW_IMAGE_MAX_BYTES = 15 * 1024 * 1024;
/** A PDF larger than this is download only. */
export const PREVIEW_PDF_MAX_BYTES = 25 * 1024 * 1024;

/**
 * What the app may show of a file, decided by its first bytes and its size:
 * never by its name or by the type the sender wrote. A picture is one of the
 * raster kinds a browser draws (PNG, JPEG, GIF, WebP, AVIF); so HTML or SVG
 * named photo.jpg is nothing, and so is HEIC.
 * @param {Buffer} content
 * @returns {'image'|'pdf'|null}
 */
export function previewKind(content) {
  if (!Buffer.isBuffer(content) || content.length === 0) return null;
  if (content.length <= PREVIEW_IMAGE_MAX_BYTES && sniffRasterType(content)) return 'image';
  if (content.length <= PREVIEW_PDF_MAX_BYTES && content.subarray(0, 5).toString('latin1') === '%PDF-') return 'pdf';
  return null;
}

/** The files the reader lists: every part that is not an inline cid: picture. Order is the wire order. */
export function listedAttachments(parsed) {
  return (parsed?.attachments || []).filter((a) => a.contentDisposition !== 'inline' || !a.contentId);
}

/**
 * A sender's filename → one safe to save under. Gone: C0/C1 controls (CR, LF,
 * NUL…), direction and zero-width marks, path separators, quotes, and the
 * characters Windows forbids; leading dots (no hidden file, no ".."); trailing
 * dots and spaces. Too long → cut, keeping the extension. Nothing left → "attachment".
 */
export function safeFilename(raw) {
  let name = typeof raw === 'string' ? raw : '';
  try { name = name.normalize('NFC'); } catch { /* keep */ }
  name = name
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb]/g, '')
    .replace(/[/\\:*?"'`<>|]/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s_]+/, '')
    .replace(/[.\s]+$/, '');
  // Lone surrogates cannot be percent-encoded.
  name = name.replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '');
  if (name.length > NAME_MAX) {
    const dot = name.lastIndexOf('.');
    const ext = dot > 0 && name.length - dot <= 12 ? name.slice(dot) : '';
    name = `${name.slice(0, NAME_MAX - ext.length).replace(/[.\s]+$/, '')}${ext}`;
    name = name.replace(/[\ud800-\udbff]$/, '');
  }
  return name || 'attachment';
}

/** RFC 5987 value: UTF-8, percent-encoded, with the characters encodeURIComponent leaves that attr-char forbids. */
const rfc5987 = (s) => encodeURIComponent(s).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/** `attachment` always (never inline), an ASCII fallback name, and the full name per RFC 6266 / 5987. */
export function contentDisposition(rawName) {
  const name = safeFilename(rawName);
  const ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/[%;]/g, '_');
  return `attachment; filename="${ascii}"; filename*=UTF-8''${rfc5987(name)}`;
}

/** The index in a URL: 0–999, digits only. */
export function parseAttachmentIndex(raw) {
  return typeof raw === 'string' && /^\d{1,3}$/.test(raw) ? Number(raw) : null;
}

/**
 * The file at `index` of the message's listed attachments, or null.
 * @returns {Promise<{ filename: string, content: Buffer } | null>}
 */
export async function findAttachment(source, index) {
  const parsed = await simpleParser(source, { skipImageLinks: true, skipTextToHtml: true, skipTextLinks: true });
  const part = listedAttachments(parsed)[index];
  if (!part || !Buffer.isBuffer(part.content)) return null;
  return { filename: part.filename || '', content: part.content };
}

/** Headers for the bytes. Content-Type is fixed: the sender's claim is never passed on. */
export function downloadHeaders(filename, length) {
  return {
    'Content-Type': 'application/octet-stream',
    'Content-Length': String(length),
    'Content-Disposition': contentDisposition(filename),
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; sandbox",
    'Cache-Control': 'no-store',
    'Cross-Origin-Resource-Policy': 'same-origin',
  };
}

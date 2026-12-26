// Composing a send (SENDING_SPEC §3, §4, §6): request validation, reply
// identity and recipients, threading headers, the Gmail footer and the raw
// bytes. Pure functions plus nodemailer's composer; no network here.
//
// Every received header is UNTRUSTED. A header can only choose among the
// configured identities; it never adds one, changes the From, or adds a
// recipient Chef doesn't see in the form.

import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { DEFAULT_DOMAIN, VERIFIED_DOMAINS, domainOf, isPlainAddress } from './sendConfig.js';

const require = createRequire(import.meta.url);
const MailComposer = require('nodemailer/lib/mail-composer');
const addressparser = require('nodemailer/lib/addressparser');

export const CAPS = Object.freeze({
  recipients: 50,
  displayName: 200,
  subject: 998,
  textBytes: 1024 * 1024,
  attachments: 10,
  attachmentBytes: 20 * 1024 * 1024,
  filename: 200,
  folder: 1000,
});
export const THREAD = Object.freeze({ maxTokens: 20, maxChars: 2000 });
const TOKEN_RE = /^<[^<>\s]{1,250}>$/;
// eslint-disable-next-line no-control-regex
const CTL_RE = /[\r\n\u0000]/;
const CONTENT_TYPE_RE = /^[A-Za-z0-9][A-Za-z0-9!#$&^_.+-]{0,126}\/[A-Za-z0-9][A-Za-z0-9!#$&^_.+-]{0,126}$/;
// A plain character class (no repeated group): safe on a 27 MB string.
const isBase64 = (s) => s.length % 4 === 0 && /^[A-Za-z0-9+/]*={0,2}$/.test(s);
const UUID_ANYCASE_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UUID_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const GMAIL_DOMAINS = new Set(['gmail.com', 'googlemail.com']);

/** A refusal with an HTTP status; `code` is the only text the client sees. */
export class SendError extends Error {
  constructor(status, code) {
    super(code);
    this.name = 'SendError';
    this.status = status;
    this.code = code;
  }
}
const reject = (code) => { throw new SendError(400, code); };

/** The footer line (§6). The address is the identity's; for clintgeek.com it is the spec's text exactly. */
export const footerLine = (address) => `\u2014 Sent from ${address}. My Gmail address is being retired; please use this one.`;

// ── received headers ─────────────────────────────────────────────────────

/** The header block of a raw message → Map(lower-case name → [unfolded values]). */
export function parseHeaders(raw) {
  const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(String(raw || ''));
  const text = buf.toString('latin1');
  let end = text.search(/\r?\n\r?\n/);
  if (end === -1) end = text.length;
  const lines = text.slice(0, end).replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/);
  const out = new Map();
  for (const line of lines) {
    const i = line.indexOf(':');
    if (i <= 0) continue;
    const key = line.slice(0, i).trim().toLowerCase();
    if (!/^[\x21-\x39\x3b-\x7e]+$/.test(key)) continue;
    if (!out.has(key)) out.set(key, []);
    out.get(key).push(line.slice(i + 1).trim());
  }
  return out;
}

/** Plain addresses in an address-list header (To, Cc, From, Reply-To), with names. */
function addressList(headers, name) {
  const out = [];
  const walk = (list) => {
    for (const a of list) {
      if (Array.isArray(a.group)) walk(a.group);
      else if (a.address && isPlainAddress(a.address)) {
        const n = String(a.name || '').replace(/[\r\n\u0000]/g, ' ').trim().slice(0, CAPS.displayName); // eslint-disable-line no-control-regex
        out.push({ name: n, address: a.address });
      }
    }
  };
  for (const v of headers.get(name) || []) walk(addressparser(v));
  return out;
}

/** Bare addresses anywhere in a header's values (Delivered-To, X-Forwarded-For). */
function looseAddresses(headers, name) {
  const out = [];
  for (const v of headers.get(name) || []) {
    for (const m of v.match(/[^\s<>,;:"()[\]]+@[^\s<>,;:"()[\]]+/g) || []) if (isPlainAddress(m)) out.push(m);
  }
  return out;
}

const defaultIdentity = (identities) => identities.find((i) => i.domain === DEFAULT_DOMAIN) || null;

/**
 * Which identity a reply goes out as (§3), and whether the original came in
 * through Gmail's forward (§3 rule 1, §6).
 * @param {Map<string, string[]>} headers from parseHeaders()
 * @param {ReadonlyArray<{ id: string, address: string, domain: string }>} identities
 * @returns {{ identityId: string|null, viaGmail: boolean }}
 */
export function pickIdentity(headers, identities) {
  const fallback = defaultIdentity(identities);

  // 1. Gmail's forward: BOTH the forward target is exactly our clintgeek.com
  //    address AND a Gmail mailbox is in Delivered-To or X-Forwarded-For.
  if (fallback) {
    const fwdTo = (headers.get('x-forwarded-to') || []).map((v) => v.trim().toLowerCase());
    const target = fallback.address.toLowerCase();
    const viaGmailBox = [...looseAddresses(headers, 'delivered-to'), ...looseAddresses(headers, 'x-forwarded-for')]
      .some((a) => GMAIL_DOMAINS.has(domainOf(a)));
    if (fwdTo.includes(target) && viaGmailBox) return { identityId: fallback.id, viaGmail: true };
  }

  // 2. The first To, then Cc, address on a verified identity's domain.
  const verified = identities.filter((i) => VERIFIED_DOMAINS.includes(i.domain));
  for (const a of [...addressList(headers, 'to'), ...addressList(headers, 'cc')]) {
    const addr = a.address.toLowerCase();
    const exact = verified.find((i) => i.address.toLowerCase() === addr);
    if (exact) return { identityId: exact.id, viaGmail: false };
    const sameDomain = verified.find((i) => i.domain === domainOf(addr));
    if (sameDomain) return { identityId: sameDomain.id, viaGmail: false };
  }

  // 3. clintgeek.com.
  return { identityId: fallback ? fallback.id : null, viaGmail: false };
}

/**
 * Who a reply (or reply-all) goes to, before the form is shown (§3). Every
 * configured identity address and every duplicate is removed. Chef sees and
 * edits all of it; nothing here sends.
 */
export function replyRecipients(headers, identities, { all = false } = {}) {
  const own = new Set(identities.map((i) => i.address.toLowerCase()));
  const seen = new Set();
  const keep = (list) => list.filter((a) => {
    const k = a.address.toLowerCase();
    if (own.has(k) || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  const replyTo = addressList(headers, 'reply-to');
  const primary = replyTo.length ? replyTo : addressList(headers, 'from');
  const to = keep(all ? [...primary, ...addressList(headers, 'to')] : primary);
  const cc = all ? keep(addressList(headers, 'cc')) : [];
  return { to, cc };
}

/** One Message-ID token, or null. */
export function cleanMessageId(value) {
  const v = String(value ?? '').trim();
  return TOKEN_RE.test(v) ? v : null;
}

/**
 * References: only well-formed tokens, the last 20 at most, 2,000 characters
 * at most (joined by single spaces). Anything else is dropped.
 */
export function cleanReferences(values) {
  const tokens = [];
  for (const v of values) {
    for (const t of String(v ?? '').match(/<[^<>]*>/g) || []) if (TOKEN_RE.test(t)) tokens.push(t);
  }
  let kept = tokens.slice(-THREAD.maxTokens);
  while (kept.length && kept.join(' ').length > THREAD.maxChars) kept = kept.slice(1);
  return kept;
}

/** In-Reply-To and References for a reply to the message with these headers. */
export function threadingFor(headers) {
  const parentId = cleanMessageId((headers.get('message-id') || [])[0]);
  const refs = cleanReferences([...(headers.get('references') || []), parentId || '']);
  return { inReplyTo: parentId, references: refs };
}

/** text + the footer when the rule holds; never twice (§6). */
export function applyFooter(text, { viaGmail, isReply, noFooter, address }) {
  if (!isReply || !viaGmail || noFooter) return text;
  const line = footerLine(address);
  if (text.replace(/\s+$/, '').endsWith(line)) return text;
  return `${text.replace(/\s+$/, '')}\n\n${line}`;
}

// ── the request ──────────────────────────────────────────────────────────

function recipient(v) {
  let name = '';
  let address = v;
  if (v && typeof v === 'object') {
    name = v.name ?? '';
    address = v.address;
  }
  if (typeof name !== 'string') reject('bad_recipient');
  if (CTL_RE.test(name) || (typeof address === 'string' && CTL_RE.test(address))) reject('header_injection');
  if (name.length > CAPS.displayName) reject('display_name_too_long');
  if (!isPlainAddress(address)) reject('bad_recipient');
  return { name: name.trim(), address };
}

export function mailRef(v, code) {
  if (v === undefined || v === null) return null;
  if (typeof v !== 'object') reject(code);
  const { folder } = v;
  if (typeof folder !== 'string' || !folder || folder.length > CAPS.folder || CTL_RE.test(folder)) reject(code);
  const uid = typeof v.uid === 'number' || typeof v.uid === 'string' ? String(v.uid) : '';
  if (!/^[0-9]{1,10}$/.test(uid) || Number(uid) <= 0 || Number(uid) >= 2 ** 32) reject(code);
  return { folder, uid: Number(uid) };
}

/** A draft's id (DRAFTS_SPEC §2): a UUID v4, lower-cased. Throws 400 bad_draft_id. */
export function checkDraftId(v) {
  if (typeof v !== 'string' || !UUID_V4_RE.test(v)) reject('bad_draft_id');
  return v.toLowerCase();
}

/** An optional message UID (a draft's `replaces`), or null. */
export function optionalUid(v, code) {
  if (v === undefined || v === null) return null;
  const uid = typeof v === 'number' || typeof v === 'string' ? String(v) : '';
  if (!/^[0-9]{1,10}$/.test(uid) || Number(uid) <= 0 || Number(uid) >= 2 ** 32) reject(code);
  return Number(uid);
}

/** A filename from Chef's device or from a forwarded original. */
function checkFilename(name) {
  if (typeof name !== 'string' || !name.trim()) reject('bad_filename');
  if (CTL_RE.test(name)) reject('header_injection');
  if (name.length > CAPS.filename) reject('filename_too_long');
  if (/[/\\]/.test(name) || name.includes('..')) reject('bad_filename');
  return name;
}

/**
 * Validate POST /api/send's body. Throws SendError(400, code). A client
 * `from` is ignored: the From is built from the identity.
 *
 * `draft: true` is PUT /api/drafts/:draftId (DRAFTS_SPEC §3): the SAME rules,
 * so a draft can never hold something the send route would refuse in a
 * different way, with three differences: there is no clientId, an empty
 * recipient list is allowed, and file bytes are refused.
 */
export function validateSendRequest(body, identities, { draft = false } = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) reject('bad_request');
  let clientId = null;
  if (!draft) {
    if (typeof body.clientId !== 'string' || !UUID_ANYCASE_RE.test(body.clientId)) reject('bad_client_id');
    clientId = body.clientId.toLowerCase();
  }
  if (draft && body.attachments !== undefined && body.attachments !== null) reject('no_files_in_drafts');

  const identity = identities.find((i) => i.id === body.identityId);
  if (typeof body.identityId !== 'string' || !identity) reject('unknown_identity');

  const list = (k) => {
    const v = body[k];
    if (v === undefined || v === null) return [];
    if (!Array.isArray(v)) reject('bad_recipient');
    if (v.length > CAPS.recipients) reject('too_many_recipients');
    return v.map(recipient);
  };
  const to = list('to');
  const cc = list('cc');
  const bcc = list('bcc');
  const total = to.length + cc.length + bcc.length;
  if (total === 0 && !draft) reject('no_recipients');
  if (total > CAPS.recipients) reject('too_many_recipients');

  const subject = body.subject ?? '';
  if (typeof subject !== 'string') reject('bad_subject');
  if (CTL_RE.test(subject)) reject('header_injection');
  if (subject.length > CAPS.subject) reject('subject_too_long');

  const text = body.text ?? '';
  if (typeof text !== 'string') reject('bad_text');
  if (Buffer.byteLength(text, 'utf8') > CAPS.textBytes) reject('text_too_long');

  if (body.noFooter !== undefined && typeof body.noFooter !== 'boolean') reject('bad_no_footer');

  const inReplyTo = mailRef(body.inReplyTo, 'bad_in_reply_to');
  const forward = mailRef(body.forward, 'bad_forward');
  if (inReplyTo && forward) reject('reply_and_forward');

  const rawAtt = body.attachments ?? [];
  if (!Array.isArray(rawAtt)) reject('bad_attachment');
  if (rawAtt.length > CAPS.attachments) reject('too_many_attachments');
  let bytes = 0;
  const attachments = rawAtt.map((a) => {
    if (!a || typeof a !== 'object') reject('bad_attachment');
    const filename = checkFilename(a.filename);
    if (typeof a.contentType !== 'string' || !CONTENT_TYPE_RE.test(a.contentType)) reject('bad_content_type');
    if (typeof a.base64 !== 'string' || !isBase64(a.base64)) reject('bad_attachment');
    // Size from the base64 length, before decoding anything.
    bytes += Math.floor((a.base64.length * 3) / 4) - (a.base64.endsWith('==') ? 2 : a.base64.endsWith('=') ? 1 : 0);
    if (bytes > CAPS.attachmentBytes) reject('attachments_too_large');
    return { filename, contentType: a.contentType.toLowerCase(), base64: a.base64 };
  });

  return {
    clientId, identity, to, cc, bcc, subject, text,
    noFooter: body.noFooter === true,
    inReplyTo, forward, attachments, attachmentBytes: bytes,
    replaces: draft ? optionalUid(body.replaces, 'bad_replaces') : null,
    replacesMessageId: draft ? cleanMessageId(body.replacesMessageId) : null,
  };
}

/**
 * Attachments of a forwarded original (already parsed by mailparser), made
 * safe and counted against the same caps as Chef's own files.
 */
export function forwardedAttachments(parsed, already) {
  const out = [];
  let bytes = already.bytes;
  let count = already.count;
  for (const a of parsed.attachments || []) {
    const filename = String(a.filename || 'attachment')
      .replace(/[\r\n\u0000/\\]/g, '_') // eslint-disable-line no-control-regex
      .replace(/\.\.+/g, '.')
      .slice(0, CAPS.filename) || 'attachment';
    const contentType = CONTENT_TYPE_RE.test(String(a.contentType || '')) ? a.contentType.toLowerCase() : 'application/octet-stream';
    count += 1;
    bytes += a.content?.length || 0;
    if (count > CAPS.attachments) reject('too_many_attachments');
    if (bytes > CAPS.attachmentBytes) reject('attachments_too_large');
    out.push({ filename, contentType, content: a.content });
  }
  return out;
}

// ── the bytes ────────────────────────────────────────────────────────────

/** A new Message-ID on the identity's own domain. */
export const newMessageId = (identity) => `<${crypto.randomUUID()}@${identity.domain}>`;

/**
 * The raw message, built once. There is NO Bcc in it: Bcc lives only in the
 * SMTP envelope. The same bytes go to SMTP and to Sent.
 *
 * The one exception is a saved draft (DRAFTS_SPEC §5): `keepBcc: true` writes
 * the Bcc header, because that is the only way a Bcc survives a save. Only
 * drafts.js passes it, and those bytes go to \Drafts by APPEND, never to SMTP.
 * `headers` adds the draft's own X-MailGeek-* headers.
 * @returns {Promise<{ raw: Buffer, envelope: { from: string, to: string[] } }>}
 */
export async function buildMessage(msg) {
  const { identity } = msg;
  // IONOS sender rule, checked again right before the bytes exist.
  if (identity.domain !== domainOf(identity.address) || identity.domain !== domainOf(identity.smtp.user)) {
    throw new SendError(503, 'sending_misconfigured');
  }
  const composer = new MailComposer({
    from: { name: identity.name || '', address: identity.address },
    to: msg.to,
    cc: msg.cc.length ? msg.cc : undefined,
    bcc: msg.keepBcc && msg.bcc.length ? msg.bcc : undefined,
    headers: msg.headers || undefined,
    subject: msg.subject,
    text: msg.text,
    messageId: msg.messageId,
    date: msg.date || new Date(),
    inReplyTo: msg.inReplyTo || undefined,
    references: msg.references && msg.references.length ? msg.references : undefined,
    attachments: msg.attachments.map((a) => ({
      filename: a.filename,
      contentType: a.contentType,
      content: a.content || Buffer.from(a.base64, 'base64'),
    })),
    disableFileAccess: true,
    disableUrlAccess: true,
  });
  const raw = await new Promise((resolve, reject2) => {
    const node = composer.compile();
    node.keepBcc = msg.keepBcc === true;
    node.build((err, out) => (err ? reject2(err) : resolve(out)));
  });
  const rcpt = [];
  const seen = new Set();
  for (const a of [...msg.to, ...msg.cc, ...msg.bcc]) {
    const k = a.address.toLowerCase();
    if (!seen.has(k)) { seen.add(k); rcpt.push(a.address); }
  }
  return { raw, envelope: { from: identity.address, to: rcpt } };
}

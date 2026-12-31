// Conversations (READING_SPEC R2): what the mirror needs to know of a letter
// to tie it to the letters it answers, and the pass that fills that in for a
// mirror made before conversations existed. Grouping itself is in
// mirrorStore.js (`link`): by Message-ID, In-Reply-To and References only.

import { simpleParser } from 'mailparser';
import { listedAttachments } from './attachments.js';

export const TEXT_MAX = 100_000;
const addr = (field) => (field?.value || []).map((a) => ({ name: a.name || '', address: a.address || '' })).filter((a) => a.address);
const list = (v) => (Array.isArray(v) ? v : typeof v === 'string' ? v.split(/\s+/) : []).filter(Boolean);

const HTML_MAX = 2_000_000;
const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', mdash: '\u2014', ndash: '\u2013', hellip: '\u2026', lsquo: '\u2018', rsquo: '\u2019', ldquo: '\u201C', rdquo: '\u201D', middot: '\u00B7', bull: '\u2022', copy: '\u00A9', reg: '\u00AE', trade: '\u2122', pound: '\u00A3', euro: '\u20AC', zwnj: '', zwj: '', shy: '' };
const point = (n) => (Number.isInteger(n) && n > 31 && n <= 0x10FFFF && !(n >= 0xD800 && n <= 0xDFFF) ? String.fromCodePoint(n) : ' ');

const entities = (s) => s.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]{2,8}));/gi, (all, dec, hex, name) => {
  if (dec) return point(Number(dec));
  if (hex) return point(parseInt(hex, 16));
  const known = NAMED[name.toLowerCase()];
  return known === undefined ? all : known;
});

/**
 * The words of an HTML letter, for search and for the list's first words: what
 * is in its head, its styles, its scripts and its comments is dropped, every
 * tag becomes a space, and the common entities are read. The words keep the
 * case the sender wrote them in (a converter that makes headings capitals
 * gives a list that shouts). One pass: each piece is consumed whole, closed or
 * not, so a letter of unclosed tags costs no more than its length.
 */
export function textOfHtml(html) {
  return entities(String(html || '').slice(0, HTML_MAX)
    .replace(/<!--[\s\S]*?(?:-->|$)|<(style|script|head|title)\b[\s\S]*?(?:<\/\1\s*>|$)|<[^>]*>?/gi, ' '))
    .replace(/\s+/g, ' ').trim();
}

// Markup where words were expected: some senders put their HTML in the plain
// part, and some send it escaped inside the HTML one, so "<p>Hello</p>" would
// be the list's first words. Only tags by these names, closed, are taken for
// markup: "<https://example.com>", "<dana@x.test>" and "a < b" are plain text.
const TAG_NAMES = 'a|abbr|b|blockquote|body|br|center|code|div|em|font|h[1-6]|head|hr|html|i|img|li|meta|ol|p|pre|small|span|strong|style|sub|sup|table|tbody|td|th|thead|title|tr|u|ul';
const TAG = `<\\/?(?:${TAG_NAMES})(?:\\s[^<>]*)?\\/?>`;
const HAS_TAG = new RegExp(TAG, 'i');
const MARKUP = new RegExp(`<!--[\\s\\S]*?(?:-->|$)|<(style|script|head|title)\\b[^<>]*>[\\s\\S]*?(?:<\\/\\1\\s*>|$)|<!doctype\\b[^<>]*>|${TAG}`, 'gi');

/**
 * Text that should be words, without the HTML tags a sender left in it. Text
 * with no such tag comes back exactly as it was, entities and all.
 */
export function wordsOf(text) {
  const s = String(text || '').slice(0, HTML_MAX);
  if (!HAS_TAG.test(s)) return s;
  return entities(s.replace(MARKUP, ' ')).replace(/\s+/g, ' ').trim();
}

/**
 * One parse for the index: the letter's text for search, and its reply
 * headers. Never throws: a letter that cannot be parsed has no text and no ties.
 * @returns {Promise<{ text: string, meta: { messageId: string, inReplyTo: string, references: string[], cc: object[], hasAttachments: boolean } }>}
 */
export async function parseForIndex(source) {
  const empty = { text: '', meta: { messageId: '', inReplyTo: '', references: [], cc: [], hasAttachments: false } };
  try {
    // A letter's own plain text is used as it is, unless it holds HTML tags
    // (wordsOf). One that is HTML only is read by textOfHtml, not by the
    // parser's converter.
    const parsed = await simpleParser(source, { skipImageLinks: true, skipTextToHtml: true, skipHtmlToText: true });
    let text = typeof parsed.text === 'string' ? parsed.text : '';
    if (!text.trim() && typeof parsed.html === 'string') text = textOfHtml(parsed.html);
    return {
      text: wordsOf(text).replace(/\s+/g, ' ').trim().slice(0, TEXT_MAX),
      meta: {
        messageId: typeof parsed.messageId === 'string' ? parsed.messageId : '',
        inReplyTo: typeof parsed.inReplyTo === 'string' ? parsed.inReplyTo : '',
        references: list(parsed.references),
        cc: addr(parsed.cc),
        hasAttachments: listedAttachments(parsed).length > 0,
      },
    };
  } catch {
    return empty;
  }
}

/**
 * Index every row that waits, from its raw file on disk. No mail server is
 * involved. Runs in small batches and yields between them, so a large mirror
 * does not hold the process. Resolves how many rows were indexed.
 * @param {{ store: object, parse?: typeof parseForIndex, logger?: any, batch?: number, isStopped?: () => boolean }} deps
 */
export async function indexWaiting(deps) {
  const { store } = deps;
  const parse = deps.parse || parseForIndex;
  const logger = deps.logger || console;
  let done = 0;
  for (;;) {
    if (deps.isStopped?.()) break;
    const rows = store.rowsToIndex(deps.batch || 50);
    if (rows.length === 0) break;
    for (const r of rows) {
      const raw = r.sha256 ? store.getRaw(r.sha256) : null;
      const { meta, text } = raw ? await parse(raw) : { meta: null };
      // The words are written again too: what is indexed of them can change
      // between versions (3: an HTML letter's words keep their case).
      store.setMeta(r.id, meta, raw ? text : undefined);
      done += 1;
    }
    await new Promise((resolve) => { setImmediate(resolve); });
  }
  if (done > 0) logger.info?.({ indexed: done }, 'mirror: conversations indexed');
  return done;
}

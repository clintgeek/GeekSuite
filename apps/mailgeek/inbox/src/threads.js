// Conversations (READING_SPEC R2): what the mirror needs to know of a letter
// to tie it to the letters it answers, and the pass that fills that in for a
// mirror made before conversations existed. Grouping itself is in
// mirrorStore.js (`link`): by Message-ID, In-Reply-To and References only.

import { simpleParser } from 'mailparser';
import { listedAttachments } from './attachments.js';

export const TEXT_MAX = 100_000;
const addr = (field) => (field?.value || []).map((a) => ({ name: a.name || '', address: a.address || '' })).filter((a) => a.address);
const list = (v) => (Array.isArray(v) ? v : typeof v === 'string' ? v.split(/\s+/) : []).filter(Boolean);

/**
 * One parse for the index: the letter's text for search, and its reply
 * headers. Never throws: a letter that cannot be parsed has no text and no ties.
 * @returns {Promise<{ text: string, meta: { messageId: string, inReplyTo: string, references: string[], cc: object[], hasAttachments: boolean } }>}
 */
export async function parseForIndex(source) {
  const empty = { text: '', meta: { messageId: '', inReplyTo: '', references: [], cc: [], hasAttachments: false } };
  try {
    const parsed = await simpleParser(source, { skipImageLinks: true, skipTextToHtml: true, skipHtmlToText: false });
    let text = typeof parsed.text === 'string' ? parsed.text : '';
    if (!text && typeof parsed.html === 'string') text = parsed.html.replace(/<[^>]*>/g, ' ');
    return {
      text: text.replace(/\s+/g, ' ').trim().slice(0, TEXT_MAX),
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
      const { meta } = raw ? await parse(raw) : { meta: null };
      store.setMeta(r.id, meta);
      done += 1;
    }
    await new Promise((resolve) => { setImmediate(resolve); });
  }
  if (done > 0) logger.info?.({ indexed: done }, 'mirror: conversations indexed');
  return done;
}

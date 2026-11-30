/**
 * Word search over the notes kept on this device (DOCS/OFFLINE_PLAN.md §1,
 * A5; built 2026-11-30).
 *
 * Search was the gateway's alone, so with the server unreachable the search
 * page was an error: a library you could scroll and not look anything up in.
 * This answers the same question from the device copy, by word only. Search
 * by meaning needs the embeddings on the server and is not attempted.
 *
 * A note matches when EVERY word of the query is somewhere in its title, its
 * tags, or its text. The text is the kept body for a typed note; for a note
 * whose body is not on the device (a sketch, a locked note) it is the list
 * row's `preview`, which for a locked or encrypted note is null (D6), so
 * those match on title and tags only.
 *
 * Rows come back in the shape `searchNotes` answers, so the results page
 * draws them without knowing where they came from.
 */
import { normalizeTag } from '@geeksuite/tags';
import { isSealed, isSketch, noteKey } from './noteLibrary.js';

export const DEVICE_SEARCH_LIMIT = 50;
const SNIPPET_CHARS = 180;
const SNIPPET_LEAD = 50;

/**
 * A body as words to search: tags of markup removed (not from a code or
 * plain-text note, where `<T>` is the content), whitespace collapsed.
 * Markdown is left as written; fenced code stays searchable.
 */
const AS_WRITTEN = new Set(['code', 'text']);
export function searchText(content, type) {
  if (typeof content !== 'string' || !content || content.startsWith('data:image/')) return '';
  const plain = AS_WRITTEN.has(type) ? content : content.replace(/<[^>]+>/g, ' ');
  return plain.replace(/\s+/g, ' ').trim();
}

const lower = (value) => String(value || '').toLowerCase();
export const queryWords = (q) => lower(q).split(/\s+/).filter(Boolean);
const time = (value) => {
  const ms = value ? new Date(value).getTime() : NaN;
  return Number.isFinite(ms) ? ms : 0;
};
const inSubtree = (tag, root) => tag === root || tag.startsWith(`${root}/`);

/** The passage around the first word found in the text, cut on spaces. */
export function snippetAround(text, words) {
  if (!text) return '';
  const hay = text.toLowerCase();
  let at = -1;
  for (const word of words) {
    const i = hay.indexOf(word);
    if (i >= 0 && (at < 0 || i < at)) at = i;
  }
  if (at < 0) return '';
  let start = Math.max(0, at - SNIPPET_LEAD);
  if (start > 0) {
    const space = text.indexOf(' ', start);
    if (space >= 0 && space < at) start = space + 1;
  }
  let end = Math.min(text.length, start + SNIPPET_CHARS);
  if (end < text.length) {
    const space = text.lastIndexOf(' ', end);
    if (space > at) end = space;
  }
  return `${start > 0 ? '…' : ''}${text.slice(start, end).trim()}${end < text.length ? '…' : ''}`;
}

/**
 * The matches for `q` among `rows`, best first.
 *
 * @param {object[]} rows   the library's list rows
 * @param {Map<string,string>} texts  plain text of the bodies on the device, by id
 * @param {string} q
 * @param {string} [under]  only notes carrying this tag or one beneath it
 */
export function searchRows({ rows, texts = new Map(), q, under, limit = DEVICE_SEARCH_LIMIT }) {
  const words = queryWords(q);
  if (!words.length) return [];
  const root = normalizeTag(under || '');
  const found = [];
  for (const row of rows || []) {
    if (!row?.id) continue;
    const tags = (row.tags || []).map((t) => normalizeTag(t)).filter(Boolean);
    if (root && !tags.some((t) => inSubtree(t, root))) continue;
    const title = lower(row.title);
    const tagText = tags.join(' ');
    const body = texts.get(row.id) ?? (isSealed(row) ? '' : String(row.preview || ''));
    const bodyLow = body.toLowerCase();
    let score = 0;
    let all = true;
    for (const word of words) {
      const inTitle = title.includes(word);
      const inTags = tagText.includes(word);
      const inBody = bodyLow.includes(word);
      if (!inTitle && !inTags && !inBody) { all = false; break; }
      score += (inTitle ? 3 : 0) + (inTags ? 2 : 0) + (inBody ? 1 : 0);
    }
    if (!all) continue;
    found.push({
      ...row,
      _id: row.id,
      score,
      snippet: snippetAround(body, words) || null,
      message: null,
      matchedBy: 'keyword',
      why: null,
      bestMatch: false,
    });
  }
  found.sort((a, b) => (b.score - a.score) || (time(b.updatedAt) - time(a.updatedAt)) || String(a.id).localeCompare(String(b.id)));
  return limit > 0 ? found.slice(0, limit) : found;
}

// The plain text of each kept body, per saved copy: reading and stripping
// every note on each keystroke would be slow, and the copy object is replaced
// when the account changes, which drops its texts with it.
const textsByCopy = new WeakMap();

/**
 * Plain text for every typed note whose body is on the device, read once and
 * then only where the kept copy has changed (`library.kept[id].updatedAt`).
 */
export async function deviceTexts(copy, library) {
  if (!copy || !library) return new Map();
  let cache = textsByCopy.get(copy);
  if (!cache) {
    cache = new Map();
    textsByCopy.set(copy, cache);
  }
  const kept = library.kept || {};
  const typeOf = new Map((library.rows || []).map((row) => [row.id, row]));
  for (const id of [...cache.keys()]) if (!kept[id]) cache.delete(id);
  const stale = Object.keys(kept).filter((id) => {
    const row = typeOf.get(id);
    if (!row || isSketch(row) || isSealed(row)) return false;
    return cache.get(id)?.updatedAt !== kept[id].updatedAt;
  });
  const CHUNK = 40;
  for (let i = 0; i < stale.length; i += CHUNK) {
    await Promise.all(stale.slice(i, i + CHUNK).map(async (id) => {
      const note = (await copy.get(noteKey(id)))?.value;
      if (!note || isSealed(note)) return;
      cache.set(id, {
        updatedAt: kept[id].updatedAt,
        text: searchText(note.content, note.type),
      });
    }));
  }
  const texts = new Map();
  for (const [id, entry] of cache) texts.set(id, entry.text);
  return texts;
}

/** Search the device: the rows, plus the text of every kept typed note. */
export async function searchDevice({ copy, library, q, under, limit }) {
  if (!library?.rows) return [];
  const texts = await deviceTexts(copy, library);
  return searchRows({ rows: library.rows, texts, q, under, limit });
}

/**
 * Completing a `#tag` as it is typed in the add box (2026-12-05).
 *
 * Pure: the box hands in its text and caret, and gets back the tag being
 * typed, the tags that match it, and the text with one of them put in.
 */
import { normalizeTag } from '@geeksuite/tags';

// A `#` at the start, or after a space or `(`, then what has been typed of
// the tag — the same places the suite's tag reader accepts one.
const TYPING = /(^|[\s(])#([^\s#]*)$/;

/**
 * The tag being typed at the caret: `{ start, end, typed }` (`start` is the
 * `#`), or null. Only at the END of a token: with the caret inside a word
 * there is nothing to complete.
 */
export function tagTokenAt(value, caret) {
  const text = String(value || '');
  const at = Number.isInteger(caret) ? caret : text.length;
  const after = text.slice(at);
  if (after && !/^\s/.test(after)) return null;
  const m = TYPING.exec(text.slice(0, at));
  if (!m) return null;
  return { start: at - m[2].length - 1, end: at, typed: m[2] };
}

/**
 * The tags to offer for what has been typed, `limit` at most, in the order
 * `options` gives them (most used first): those that START with it, then
 * those with a later part that does (`roof` finds `house/roof`, `suite`
 * finds `geek-suite`). A bare `#` offers the top of the list. A tag typed in
 * full is not offered back, but the tags inside it are (`#house` →
 * `house/roof`).
 */
export function completeTags(typed, options, limit = 5) {
  const list = options || [];
  const asTyped = String(typed || '');
  const raw = asTyped.toLowerCase();
  if (!raw) return list.slice(0, limit);
  // `GeekS` is `geek-s` in the standard spelling; a trailing `/` is kept.
  const std = normalizeTag(asTyped) + (raw.endsWith('/') ? '/' : '');
  const wants = std && std !== raw ? [raw, std] : [raw];
  const starts = [];
  const inside = [];
  for (const tag of list) {
    if (wants.includes(tag)) continue;
    if (wants.some((q) => tag.startsWith(q))) starts.push(tag);
    else if (tag.split(/[/-]/).some((part) => wants.some((q) => part.startsWith(q)))) inside.push(tag);
  }
  return [...starts, ...inside].slice(0, limit);
}

/** `value` with the token replaced by `#tag ` and where the caret goes. */
export function applyTag(value, token, tag) {
  const text = String(value || '');
  const head = `${text.slice(0, token.start)}#${tag} `;
  return { value: head + text.slice(token.end).replace(/^\s+/, ''), caret: head.length };
}

/** `first`, then whatever of `rest` is not in it yet. Each tag once. */
export function mergeTags(first, rest) {
  const out = [];
  const seen = new Set();
  for (const tag of [...(first || []), ...(rest || [])]) {
    if (tag && !seen.has(tag)) { seen.add(tag); out.push(tag); }
  }
  return out;
}

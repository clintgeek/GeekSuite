/**
 * What a list row calls a note (overnight 2026-11-29).
 *
 * A note saved from Home's capture box has no title (1.21 keeps an empty
 * title empty), so a list of quick captures used to read "Untitled",
 * "Untitled", "Untitled". A row with no title is now named by its own first
 * words, the way a phone's notes app does it, and the preview under it
 * carries on from there instead of saying the same words twice. Nothing is
 * written: the stored title stays empty, and the editor still shows its
 * "Untitled note" placeholder.
 */

/** Longest name taken from the text, in characters; cut at a word. */
export const DERIVED_TITLE_MAX = 60;

/**
 * `{ title, rest, derived }`: the title to show, what of `text` is left for
 * the preview line, and whether the title came from the text.
 */
export function rowTitle(title, text) {
  const own = String(title ?? '').trim();
  if (own) return { title: own, rest: null, derived: false };
  const words = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!words) return { title: 'Untitled', rest: null, derived: false };
  if (words.length <= DERIVED_TITLE_MAX) return { title: words, rest: '', derived: true };
  const cut = words.lastIndexOf(' ', DERIVED_TITLE_MAX);
  const at = cut > DERIVED_TITLE_MAX / 2 ? cut : DERIVED_TITLE_MAX;
  return { title: words.slice(0, at).trimEnd(), rest: words.slice(at).trim(), derived: true };
}

/**
 * Tap to write (overnight 2026-11-29). A typed note opens rendered; a tap on
 * its text opens the editor with the caret where the tap was, instead of
 * making the writer find the pencil and then scroll the raw Markdown back to
 * the place they meant.
 *
 * Two halves:
 *   - `rehypeSourceOffsets`: a rehype plugin for the viewer's ReactMarkdown
 *     that writes each element's source range onto it as
 *     `data-src-start` / `data-src-end` (character offsets into the note's
 *     Markdown, from the parser's own positions).
 *   - `caretFromTap`: from a block's range and how far into its RENDERED text
 *     the tap landed, the caret in the SOURCE. The block's leading markup
 *     (`## `, `- `, `- [ ] `, `1. `, `> `) is skipped, then the rendered
 *     offset is added. Inline markup before the tap (`**`, `[link](…)`)
 *     shifts it by a few characters; that is close enough to land on the right
 *     line, which is what matters.
 */

/** Elements whose range is worth a caret: the blocks a person taps in. */
const BLOCKS = new Set(['p', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'td', 'th', 'blockquote', 'pre']);

/** rehype plugin: source offsets on block elements. Writes nothing else. */
export function rehypeSourceOffsets() {
  const walk = (node) => {
    if (node.type === 'element' && BLOCKS.has(node.tagName)) {
      const start = node.position?.start?.offset;
      const end = node.position?.end?.offset;
      if (Number.isInteger(start) && Number.isInteger(end)) {
        node.properties = { ...node.properties, dataSrcStart: start, dataSrcEnd: end };
      }
    }
    if (Array.isArray(node.children)) node.children.forEach(walk);
  };
  return (tree) => walk(tree);
}

/** Leading block markup: indents, heading hashes, quote marks, bullets, task boxes, numbers. */
const LEADING_MARKUP = /^(?:[ \t]*(?:#{1,6}[ \t]+|>[ \t]?|[-*+][ \t]+(?:\[[ xX]\][ \t]+)?|\d{1,9}[.)][ \t]+(?:\[[ xX]\][ \t]+)?))*/;

/**
 * The caret in `source` for a tap `textOffset` characters into the rendered
 * text of the block spanning `[start, end)`. No offset (the browser could not
 * say) puts the caret at the end of the block — where you would add to it.
 */
export function caretFromTap(source, start, end, textOffset) {
  const text = String(source ?? '');
  const s = Math.max(0, Math.min(Number(start) || 0, text.length));
  const e = Math.max(s, Math.min(Number.isFinite(Number(end)) ? Number(end) : text.length, text.length));
  if (!Number.isFinite(textOffset) || textOffset < 0) return e;
  const block = text.slice(s, e);
  const prefix = block.match(LEADING_MARKUP)?.[0].length || 0;
  return Math.min(e, s + prefix + Math.floor(textOffset));
}

/**
 * How many characters of `el`'s rendered text come before the point
 * (x, y), or null when the browser has no way to say (jsdom, old engines).
 */
export function textOffsetAt(el, x, y) {
  if (typeof document === 'undefined' || !el) return null;
  let node = null;
  let offset = 0;
  if (typeof document.caretPositionFromPoint === 'function') {
    const pos = document.caretPositionFromPoint(x, y);
    if (pos) { node = pos.offsetNode; offset = pos.offset; }
  } else if (typeof document.caretRangeFromPoint === 'function') {
    const range = document.caretRangeFromPoint(x, y);
    if (range) { node = range.startContainer; offset = range.startOffset; }
  }
  if (!node || !el.contains(node)) return null;
  try {
    const before = document.createRange();
    before.setStart(el, 0);
    before.setEnd(node, offset);
    return before.toString().length;
  } catch {
    return null;
  }
}

/**
 * Whether a click on the rendered note should open the editor: not on
 * anything that does its own thing (a link, a tag, a task box, a button, a
 * scrolling code block), and not when it ended a text selection — reading
 * includes selecting a line to copy.
 */
export function isWriteTap(event) {
  if (!event || event.defaultPrevented || event.button > 0) return false;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return false;
  const target = event.target;
  if (target?.closest?.('a, button, input, label, select, textarea, summary, [role="button"], [role="region"], [data-mermaid]')) return false;
  const sel = typeof window !== 'undefined' ? window.getSelection?.() : null;
  if (sel && !sel.isCollapsed && String(sel).trim()) return false;
  return true;
}

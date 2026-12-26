// Plain-text mail, read for show: which parts are web links, and which lines
// are quoted from an earlier letter. Pure functions; the reader turns the
// result into React elements, so nothing from a letter is ever set as HTML.

const URL_AT = /https?:\/\/[^\s<>"'`]+/gi;
// What ends a sentence, not a link: "see https://x.test/a." links https://x.test/a
const TRAILING = /[.,;:!?'"*]+$/;
const PAIRS = { ')': '(', ']': '[', '}': '{' };

/** The link inside a run of non-space text: without the sentence's own punctuation after it. */
function trimUrl(raw) {
  let url = raw;
  for (;;) {
    const before = url;
    url = url.replace(TRAILING, '');
    const last = url[url.length - 1];
    const open = PAIRS[last];
    // A closing bracket belongs to the link only if the link opened it.
    if (open && url.split(last).length > url.split(open).length) url = url.slice(0, -1);
    if (url === before) return url;
  }
}

/** Only http and https, and only what the browser itself reads as such. */
export function safeHref(candidate) {
  try {
    const u = new URL(candidate);
    return (u.protocol === 'http:' || u.protocol === 'https:') && u.hostname ? u.href : null;
  } catch {
    return null;
  }
}

/**
 * A line of text as parts: `{ text }` or `{ text, href }`. The parts' text,
 * joined, is the line exactly as it came.
 */
export function linkParts(line) {
  const s = String(line ?? '');
  const parts = [];
  let at = 0;
  for (const m of s.matchAll(URL_AT)) {
    const url = trimUrl(m[0]);
    const href = safeHref(url);
    if (!href) continue;
    if (m.index > at) parts.push({ text: s.slice(at, m.index) });
    parts.push({ text: url, href });
    at = m.index + url.length;
  }
  if (at < s.length || !parts.length) parts.push({ text: s.slice(at) });
  return parts;
}

/**
 * The text as runs of lines: `{ quoted: boolean, lines: string[] }`. A line is
 * quoted when it starts with ">" (as a reply quotes the letter it answers).
 */
export function quoteBlocks(text) {
  const blocks = [];
  for (const line of String(text ?? '').split('\n')) {
    const quoted = /^\s{0,3}>/.test(line);
    const last = blocks[blocks.length - 1];
    if (last && last.quoted === quoted) last.lines.push(line);
    else blocks.push({ quoted, lines: [line] });
  }
  return blocks;
}

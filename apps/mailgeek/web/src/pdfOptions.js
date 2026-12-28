// How a PDF from the mail is opened (READING_SPEC R5). Kept apart from the
// library so it can be read and tested without loading it.
//
// A PDF is drawn to a canvas and nothing else. The library's script sandbox
// (pdf.sandbox, quickjs) is never loaded, so JavaScript inside a PDF has
// nothing to run in. The bytes are handed over whole; the library is told to
// fetch nothing of its own.

export const PDF_OPTIONS = Object.freeze({
  // XFA forms bring their own markup and script: not rendered.
  enableXfa: false,
  // Nothing is fetched: no character maps, no font files, no wasm decoders.
  // What that costs: a scan stored as JBIG2 or JPEG 2000 may show blank, and
  // some East Asian text may not draw. Download is always there for those.
  useWorkerFetch: false,
  useWasm: false,
  // The whole file is already in memory; no ranges, no streams, no fetching ahead.
  disableRange: true,
  disableStream: true,
  disableAutoFetch: true,
  // One image inside a PDF may not decode to more than this many pixels (a 64 MP page scan fits).
  maxImageSize: 64 * 1024 * 1024,
});

/** The widest a page is drawn, in device pixels: enough for a sharp phone or a 4K column, bounded for memory. */
export const PAGE_MAX_PIXELS_WIDE = 2400;
/** At most this many pages keep their drawing at once; the ones scrolled far away give theirs back. */
export const PAGES_KEPT = 6;
export const ZOOMS = Object.freeze([1, 1.5, 2, 3]);

/** How many device pixels wide to draw a page shown `cssWidth` wide. */
export function drawWidth(cssWidth, dpr = 1) {
  const want = Math.round(Math.max(1, cssWidth) * Math.min(Math.max(1, dpr || 1), 3));
  return Math.min(want, PAGE_MAX_PIXELS_WIDE);
}

/** Which of the rendered pages to let go of when `shown` joins them: the ones farthest from it, beyond PAGES_KEPT. */
export function pagesToDrop(rendered, shown, keep = PAGES_KEPT) {
  const all = [...new Set([...rendered, shown])];
  if (all.length <= keep) return [];
  return all.filter((n) => n !== shown).sort((x, y) => Math.abs(y - shown) - Math.abs(x - shown)).slice(0, all.length - keep);
}

// Search-box text → a safe FTS5 MATCH expression (T1, PARALLEL_TASKS §T1).
// Every term is quoted, so FTS5 operators and column filters search as plain
// text; the last term gets a prefix * so typing narrows as you go.

export const FTS_QUERY_MAX = 200;
export const FTS_TERMS_MAX = 12;

export function toFtsMatch(raw) {
  if (typeof raw !== 'string') return null;
  // eslint-disable-next-line no-control-regex
  const clean = raw.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, FTS_QUERY_MAX);
  const terms = clean.split(' ').map((t) => t.replace(/"/g, '')).filter(Boolean).slice(0, FTS_TERMS_MAX);
  if (!terms.length) return null;
  return terms
    .map((t, i) => `"${t}"${i === terms.length - 1 && [...t].length >= 2 ? '*' : ''}`)
    .join(' ');
}

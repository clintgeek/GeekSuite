// Recipients as text and as a list. Compose keeps each of To, Cc and Bcc as
// one string ("Ann <ann@x.test>, bob@y.test"): what a draft stores and what
// Send reads. The chip field (RecipientField) draws that string as chips.

/** "Ann <ann@x.test>, bob@y.test" ↔ [{ name, address }]. Names with , ; < > " show as the bare address. */
export function formatRecipients(list) {
  return (list || [])
    .map((r) => {
      const address = typeof r === 'string' ? r : r?.address;
      const name = typeof r === 'string' ? '' : (r?.name || '').trim();
      if (!address) return '';
      return name && !/[,;<>"]/.test(name) ? `${name} <${address}>` : address;
    })
    .filter(Boolean)
    .join(', ');
}

export function parseRecipients(text) {
  return String(text || '')
    .split(/[,;\n]/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => {
      const m = /^(.*?)\s*<([^<>]+)>$/.exec(s);
      return m ? { name: m[1].trim(), address: m[2].trim() } : { name: '', address: s };
    });
}

export const LOOKS_LIKE_ADDRESS = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/;

/** True for text that is one whole recipient: an address, or "Name <address>". */
export function isWholeRecipient(text) {
  const [one, ...rest] = parseRecipients(text);
  return Boolean(one) && rest.length === 0 && LOOKS_LIKE_ADDRESS.test(one.address);
}

/** Chips and the text still being typed, as the one string Compose keeps. */
export function joinRecipients(chips, text = '') {
  return [formatRecipients(chips), String(text).trim()].filter(Boolean).join(', ');
}

/**
 * What typing or pasting `text` into the field makes: the recipients that are
 * finished (chips) and what is left in the field.
 * - Typed: everything before the last comma, semicolon or line break is
 *   finished; so is a whole recipient followed by a space.
 * - Pasted: a paste of whole recipients is all finished, the last one too.
 */
export function takeRecipients(text, { pasted = false } = {}) {
  const raw = String(text || '');
  if (pasted) {
    const all = parseRecipients(raw);
    if (all.length > 0 && all.every((r) => LOOKS_LIKE_ADDRESS.test(r.address))) return { chips: all, text: '' };
  }
  const cut = Math.max(raw.lastIndexOf(','), raw.lastIndexOf(';'), raw.lastIndexOf('\n'));
  const head = cut >= 0 ? parseRecipients(raw.slice(0, cut)) : [];
  const tail = cut >= 0 ? raw.slice(cut + 1).replace(/^\s+/, '') : raw;
  if (/\s$/.test(tail) && isWholeRecipient(tail)) return { chips: [...head, ...parseRecipients(tail)], text: '' };
  return { chips: head, text: tail };
}

/** Which suggestion Enter takes: the one arrowed to; else what is typed when it is whole; else the first offered; else what is typed. */
export function enterChoice(text, options, active) {
  if (active >= 0 && options[active]) return options[active];
  if (isWholeRecipient(text)) return parseRecipients(text)[0];
  if (options.length > 0) return options[0];
  return parseRecipients(text)[0] || null;
}

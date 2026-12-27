/** "Alice" or "alice@example.com"; first sender only. */
export function senderName(list) {
  const a = (list || [])[0];
  if (!a) return '(no sender)';
  return a.name || a.address || '(no sender)';
}

export function addressLine(list) {
  return (list || []).map((a) => (a.name ? `${a.name} <${a.address}>` : a.address)).join(', ');
}

/** Today → time; this year → "Dec 24"; older → "Dec 24, 2025". */
export function shortDate(iso, now = new Date()) {
  if (!iso) return '';
  const d = new Date(iso);
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (d.getFullYear() === now.getFullYear()) return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
  return d.toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' });
}

/** `?folder=INBOX&uid=N` from a notification → { uid }, or null. Inbox only. */
export function parseMessageLink(search) {
  const q = new URLSearchParams(search || '');
  const uid = Number(q.get('uid'));
  if (q.get('folder') !== 'INBOX' || !Number.isInteger(uid) || uid <= 0 || uid >= 2 ** 32) return null;
  return { uid };
}

/** 1536 -> "1.5 KB". Nothing for an unknown size. */
export function sizeText(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB'];
  let n = bytes / 1024;
  let u = 0;
  while (n >= 1024 && u < units.length - 1) { n /= 1024; u += 1; }
  return `${n >= 10 ? Math.round(n) : Math.round(n * 10) / 10} ${units[u]}`;
}

/** The name to save under: the sender's, with nothing that is a path or a control character. The server cleans its own copy. */
export function saveName(raw) {
  const name = String(raw || '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, '')
    .replace(/[/\\:*?"<>|]/g, '_')
    .replace(/^[.\s_]+/, '')
    .trim();
  return name || 'attachment';
}

/**
 * Who a list row is about. In Sent and Drafts every letter is from you, so
 * the row names who it went to (F9): `text` is what the row says, `name` is
 * the one the stamp's initial and the select label are taken from.
 */
export function rowWho(message, showRecipients = false) {
  if (!showRecipients) {
    const name = senderName(message?.from);
    return { text: name, name };
  }
  const first = (message?.to || [])[0];
  const name = first ? (first.name || first.address || '') : '';
  if (!name) return { text: '(no recipient)', name: '(no recipient)' };
  const more = (message.to.length - 1);
  return { text: `To ${name}${more > 0 ? ` +${more}` : ''}`, name };
}

/** The reader's date: "Dec 26, 2026, 9:12 AM". No seconds (F28). */
export function readerDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
}

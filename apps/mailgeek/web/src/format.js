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

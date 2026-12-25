// Sends that need the person's eyes (SENDING_SPEC §4 step 4, §5). The server
// lists every send that is not plainly done (GET /api/send: metadata only,
// never a subject or an address); this picks the ones worth showing and says
// what each means. A send that is still on its way is not a problem.
//
// "Got it" only hides a row on this device. Nothing here can resend, retry or
// delete anything: an uncertain send is never resent automatically, and doing
// it by hand is a new message in Compose.

export const KINDS = Object.freeze({
  uncertain: 'This may have been sent. Check Sent, or ask the recipient, before sending it again.',
  failed: 'Not sent: the mail server refused it. Nothing went out.',
  copy_lost: 'Sent, but the copy could not be saved to the Sent folder.',
});

const DISMISSED_KEY = 'mailgeek.sendProblems.dismissed';
const DISMISSED_MAX = 200;
const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Which kind of problem a send row is, or null when it is not one. */
export function kindOf(row) {
  if (!row || typeof row !== 'object') return null;
  if (row.state === 'uncertain') return 'uncertain';
  if (row.state === 'failed') return 'failed';
  if (row.state === 'copy_pending' && row.copyGaveUp) return 'copy_lost';
  return null; // claimed, sending, accepted, copy still being saved, done
}

/**
 * The rows to show, newest first, uncertain ones on top.
 * @param {object[]} rows                       from GET /api/send
 * @param {{ dismissed?: Iterable<string>, identities?: { id: string, address: string }[] }} [o]
 */
export function problemRows(rows, { dismissed = [], identities = [] } = {}) {
  const hidden = new Set(dismissed);
  const fromOf = new Map(identities.map((i) => [i.id, i.address]));
  const out = [];
  const seen = new Set();
  for (const row of Array.isArray(rows) ? rows : []) {
    const kind = kindOf(row);
    if (!kind || typeof row.clientId !== 'string' || !ID_RE.test(row.clientId)) continue;
    if (hidden.has(row.clientId) || seen.has(row.clientId)) continue;
    seen.add(row.clientId);
    const n = Number(row.recipientCount);
    out.push({
      clientId: row.clientId,
      kind,
      text: KINDS[kind],
      when: typeof row.createdAt === 'string' && !Number.isNaN(Date.parse(row.createdAt)) ? row.createdAt : null,
      from: fromOf.get(row.identityId) || null,
      recipientCount: Number.isInteger(n) && n > 0 ? n : null,
    });
  }
  const rank = (p) => (p.kind === 'uncertain' ? 0 : 1);
  return out.sort((a, b) => rank(a) - rank(b) || String(b.when || '').localeCompare(String(a.when || '')));
}

/** "To 3 recipients, from you@example.test" — counts only: the server keeps no addresses to show. */
export function describe(problem) {
  const parts = [];
  if (problem.recipientCount) parts.push(`To ${problem.recipientCount} ${problem.recipientCount === 1 ? 'recipient' : 'recipients'}`);
  if (problem.from) parts.push(`${parts.length ? 'from' : 'From'} ${problem.from}`);
  return parts.join(', ');
}

/** The ids hidden on this device. Anything unreadable counts as none hidden. */
export function loadDismissed(storage = globalThis.localStorage) {
  try {
    const list = JSON.parse(storage.getItem(DISMISSED_KEY) || '[]');
    return Array.isArray(list) ? list.filter((id) => typeof id === 'string' && ID_RE.test(id)).slice(-DISMISSED_MAX) : [];
  } catch {
    return [];
  }
}

/** Hide one more id; returns the new list. A full or blocked storage only means it shows again next time. */
export function dismiss(clientId, storage = globalThis.localStorage) {
  const list = loadDismissed(storage).filter((id) => id !== clientId);
  if (typeof clientId === 'string' && ID_RE.test(clientId)) list.push(clientId);
  const next = list.slice(-DISMISSED_MAX);
  try { storage.setItem(DISMISSED_KEY, JSON.stringify(next)); } catch { /* shown again next time */ }
  return next;
}

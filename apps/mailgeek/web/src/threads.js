// Conversations in the app (READING_SPEC R2): the pure parts. A conversation
// row sits in the list where a letter row would, under the UID of its newest
// letter in the folder, and carries `uids`: its letters in that folder, which
// is what an action on the row acts on.

/** A server thread → a list row. `uid` is its newest letter here, so the row has one stable key in this folder. */
export function rowOfThread(t) {
  return {
    uid: t.top,
    // The mark of a conversation row. Not `threadId`: a letter row from the mirror carries one too.
    conversation: true,
    threadId: t.id,
    uids: Array.isArray(t.uids) && t.uids.length ? t.uids : [t.top],
    count: t.count || 1,
    people: t.people || [],
    from: (t.people || []).slice(-1),
    to: t.to || [],
    subject: t.subject || '',
    date: t.date || null,
    snippet: t.snippet || '',
    seen: !t.unread,
    flagged: Boolean(t.flagged),
    hasAttachments: Boolean(t.hasAttachments),
  };
}

/** Every letter the rows stand for, as UIDs of this folder, ascending. A plain letter row stands for itself. */
export function letterUids(rows) {
  const out = new Set();
  for (const r of rows) for (const uid of (r.uids?.length ? r.uids : [r.uid])) out.add(uid);
  return [...out].sort((x, y) => x - y);
}

/**
 * A bulk answer about letters, retold about rows. A row is done when every
 * letter of it was done (one that was already gone does not hold it back);
 * a row whose letters were all gone failed as `not_found`; any other row
 * failed with the first reason given, and stays on screen.
 * @param {{ uid: number, uids?: number[] }[]} rows
 * @param {{ done: number[], failed: { uid: number, error: string }[] }} out
 */
export function rowsOutcome(rows, out) {
  const done = new Set(out.done);
  const why = new Map(out.failed.map((f) => [f.uid, f.error]));
  const res = { done: [], failed: [] };
  for (const r of rows) {
    const uids = r.uids?.length ? r.uids : [r.uid];
    const kept = uids.find((u) => !done.has(u) && why.get(u) !== 'not_found');
    if (kept !== undefined) res.failed.push({ uid: r.uid, error: why.get(kept) || 'unknown' });
    else if (uids.some((u) => done.has(u))) res.done.push(r.uid);
    else res.failed.push({ uid: r.uid, error: 'not_found' });
  }
  return res;
}

/** Letters grouped by the folder they are in: [{ folder, uidValidity, uids }]. */
export function byFolder(letters) {
  const groups = new Map();
  for (const l of letters) {
    if (!groups.has(l.folder)) groups.set(l.folder, { folder: l.folder, uidValidity: l.uidValidity || null, uids: [] });
    groups.get(l.folder).uids.push(l.uid);
  }
  return [...groups.values()];
}

/** The letter a conversation opens at: its first unread one, else its newest. */
export function firstToRead(letters) {
  return letters.find((l) => !l.seen) || letters[letters.length - 1] || null;
}

/** True for the refusals that mean "no conversations to show here": the app lists letters instead. */
export function noThreads(err) {
  const code = err?.response?.data?.error;
  return code === 'threads_off' || code === 'threads_not_ready';
}

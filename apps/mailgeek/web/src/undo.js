// The way back from a move (M5, Gemmy #4965 / Boss #5294). No React in here.
//
// Undo is a second move, never anything else: from the folder the messages
// went to, back to the folder they came from, naming them by the UIDs the
// mail server itself reported for them there (the move's `uidMap`). If the
// server reported none, or not for every message that moved, there is no
// Undo: a UID is never guessed. The way back is to the Inbox, Archive, Spam
// or Trash by the server's own name for them, and to any other folder by its
// path (DAILY_USE_SPEC D1). Drafts is never moved into, so a move out of it
// has no Undo.

const KEY = Object.freeze({ '\\Inbox': 'inbox', '\\Archive': 'archive', '\\Junk': 'junk', '\\Trash': 'trash' });
const isUid = (n) => Number.isInteger(n) && n > 0 && n < 2 ** 32;

/** The server's name for a folder as a move target ('inbox' | 'archive' | 'junk' | 'trash'), or null. */
export function targetKey(folder) {
  if (!folder || typeof folder.path !== 'string') return null;
  if (folder.path.toUpperCase() === 'INBOX') return 'inbox';
  return Object.hasOwn(KEY, folder.specialUse) ? KEY[folder.specialUse] : null;
}

/**
 * @param {{ path: string, specialUse?: string }} from  the folder the messages were in
 * @param {number[]} moved                             the UIDs the server says it moved
 * @param {{ folder?: string, uidMap?: object }} out   the move's answer
 * @returns {{ folder: string, uids: number[], to?: string, toFolder?: string, uidValidity?: string } | null}  the move that undoes it, or null
 */
export function undoPlan(from, moved, out) {
  const key = targetKey(from);
  const back = key ? { to: key } : (from && typeof from.path === 'string' && from.path && from.specialUse !== '\\Drafts' ? { toFolder: from.path } : null);
  const to = back;
  const folder = out?.folder;
  const map = out?.uidMap;
  if (!to || typeof folder !== 'string' || !folder || folder === from.path) return null;
  if (!Array.isArray(moved) || moved.length === 0 || !map || typeof map !== 'object') return null;
  const uids = [];
  for (const uid of moved) {
    const now = Object.hasOwn(map, uid) ? map[uid] : null;
    if (!isUid(now)) return null; // one unknown: no Undo for any, never half of one
    uids.push(now);
  }
  if (new Set(uids).size !== uids.length) return null;
  // The folder's UIDVALIDITY when the server gave it: the Undo then moves only if it still holds.
  const uidValidity = typeof out.uidValidity === 'string' && /^[1-9][0-9]{0,9}$/.test(out.uidValidity) ? out.uidValidity : null;
  return { folder, uids: uids.sort((x, y) => x - y), ...back, ...(uidValidity ? { uidValidity } : null) };
}

/** What one moved message is said to have done. */
export const MOVED_TEXT = Object.freeze({
  archive: 'Archived.',
  junk: 'Moved to Spam.',
  trash: 'Moved to Trash.',
  inbox: 'Moved to the Inbox.',
  notJunk: 'Moved to the Inbox.',
});

/** How an undo came out, in one line. @returns {{ text: string, failed: boolean }} */
export function undoSummary(asked, out) {
  const done = Array.isArray(out?.done) ? out.done.length : 0;
  const left = asked - done;
  if (left <= 0) return { text: asked === 1 ? 'Moved back.' : `${asked} moved back.`, failed: false };
  if (done === 0) return { text: asked === 1 ? 'Could not move it back. It is still where it was moved to.' : `Could not move the ${asked} back. They are still where they were moved to.`, failed: true };
  return { text: `${done} moved back. ${left} could not be and ${left === 1 ? 'is' : 'are'} still where ${left === 1 ? 'it was' : 'they were'} moved to.`, failed: true };
}

// Actions on several selected messages: what each one sends, what it changes
// on screen, and how its outcome is said in words. No React in here.

/**
 * `body`: what the bulk route gets besides the UIDs. `patch`: the change to
 * each message it was done for. `moves`: the message leaves this folder.
 * `did` / `to`: "3 <did>." and "2 could not be <to>." There is no "delete
 * forever" here either: Trash is a move.
 */
export const BULK_ACTIONS = Object.freeze({
  read: { body: { action: 'seen', seen: true }, patch: { seen: true }, did: 'marked read', to: 'marked read' },
  unread: { body: { action: 'seen', seen: false }, patch: { seen: false }, did: 'marked unread', to: 'marked unread' },
  flag: { body: { action: 'flag', flagged: true }, patch: { flagged: true }, did: 'flagged', to: 'flagged' },
  unflag: { body: { action: 'flag', flagged: false }, patch: { flagged: false }, did: 'unflagged', to: 'unflagged' },
  archive: { body: { action: 'move', to: 'archive' }, moves: true, did: 'archived', to: 'archived' },
  junk: { body: { action: 'move', to: 'junk' }, moves: true, did: 'moved to Spam', to: 'moved to Spam' },
  trash: { body: { action: 'move', to: 'trash' }, moves: true, did: 'moved to Trash', to: 'moved to Trash' },
  inbox: { body: { action: 'move', to: 'inbox' }, moves: true, did: 'moved to the Inbox', to: 'moved to the Inbox' },
  notJunk: { body: { action: 'not-junk' }, moves: true, did: 'moved to the Inbox', to: 'moved to the Inbox' },
});

/** A move of the selection to a folder the person picked (DAILY_USE_SPEC D1), shaped like the actions above. */
export const moveToFolder = (folder, label) => Object.freeze({
  body: { action: 'move', toFolder: folder }, moves: true, did: `moved to ${label}`, to: `moved to ${label}`,
});
/** A name from BULK_ACTIONS, or an action of the same shape. */
export const bulkActionOf = (kind) => (typeof kind === 'string' ? BULK_ACTIONS[kind] : kind);

/** The UIDs a failed list names as no longer in the folder. */
export const goneUids = (failed) => failed.filter((f) => f.error === 'not_found').map((f) => f.uid);
/** The UIDs that are still there and were not changed. */
export const keptUids = (failed) => failed.filter((f) => f.error !== 'not_found').map((f) => f.uid);

/**
 * The outcome of a bulk action in one line: how many it was done for, how many
 * it was not done for, and how many were already gone. `failed` is true when
 * the whole selection did not go through, so the line is shown as an error.
 * @returns {{ text: string, failed: boolean }}
 */
export function bulkSummary(kind, { done, failed }) {
  const words = bulkActionOf(kind);
  const gone = goneUids(failed).length;
  const kept = failed.length - gone;
  const parts = [];
  if (done.length > 0) parts.push(`${done.length} ${words.did}.`);
  if (kept > 0) parts.push(done.length === 0 && gone === 0 && kept > 1 ? `None of the ${kept} could be ${words.to}.` : `${kept} could not be ${words.to}.`);
  if (gone > 0) parts.push(`${gone} ${gone === 1 ? 'was' : 'were'} already gone.`);
  return { text: parts.join(' ') || 'Nothing was selected.', failed: failed.length > 0 };
}

/**
 * A bulk call that was refused or never answered. `unknown` is true when the
 * server may have changed something before the call failed (no answer, or a
 * 5xx); a 4xx or 501 is refused before any write.
 * @returns {{ text: string, unknown: boolean }}
 */
export function bulkErrorText(err) {
  const s = err?.response?.status;
  const code = err?.response?.data?.error;
  if (!err?.response) return { text: 'Offline or the server is unreachable.', unknown: true };
  if (s === 501) return { text: "This mail server doesn't support moving messages.", unknown: false };
  if (s === 409) return { text: code === 'uid_validity_changed' ? 'This folder has changed on the mail server.' : 'This mailbox has no folder for that.', unknown: false };
  if (s === 404) return { text: 'That folder is no longer there.', unknown: false };
  if (s === 400 && code === 'bad_target') return { text: 'Mail cannot be moved to that folder.', unknown: false };
  if (s === 400) return { text: code === 'too_many_uids' ? 'That is too many messages at once.' : 'That cannot be done in this folder.', unknown: false };
  if (s === 403) return { text: code === 'not_owner' ? 'This mailbox belongs to someone else.' : 'Something went wrong.', unknown: false };
  if (s === 502) return { text: 'Could not reach the mail server.', unknown: true };
  return { text: 'Something went wrong.', unknown: s >= 500 };
}

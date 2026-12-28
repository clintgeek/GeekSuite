// Search results from all mail (READING_SPEC R4): the pure parts. A result is
// a letter that may be in any folder, and two folders can use the same UID.
// So a result row has a key of its own, never a real UID (a key sent to the
// server by mistake is refused, not acted on), and `at`: where the letter is.

/**
 * All-mail results → list rows.
 * @param {object[]} messages  the server's results, each with folder, uid and uidValidity
 * @param {number} from  how many keys this search has handed out already
 */
export function rowsOfResults(messages, from = 0) {
  return (messages || []).map((m, i) => ({ ...m, uid: -(from + i + 1), at: { folder: m.folder, uid: m.uid, uidValidity: m.uidValidity || null } }));
}

/** The rows of `more` that are not already among `rows` (a letter moved between two reads can come back twice). */
export function newResults(rows, more) {
  const have = new Set(rows.map((r) => `${r.at?.folder}\u0000${r.at?.uid}`));
  return more.filter((r) => !have.has(`${r.at.folder}\u0000${r.at.uid}`));
}

/** What can be done with a letter in a folder of this special use. */
export function canFor(special) {
  return {
    // A draft is not filed or reported, and your own sent mail is not spam (F14).
    archive: special !== '\\Archive' && special !== '\\Drafts',
    junk: special !== '\\Junk' && special !== '\\Sent' && special !== '\\Drafts',
    notJunk: special === '\\Junk',
    // Out of Trash or Archive, back to the Inbox (F3). Spam has "Not spam" for that.
    inbox: special === '\\Trash' || special === '\\Archive',
    trash: special !== '\\Trash',
  };
}

/** True where a search is of that folder alone, whatever is asked: Spam and Trash. */
export const searchedAlone = (special) => special === '\\Junk' || special === '\\Trash';

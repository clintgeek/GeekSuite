// Reading from the local mirror (READING_SPEC R1).
//
// The mirror already holds every letter's raw bytes. With READS=mirror the
// folder list, a folder's rows and an opened letter come from it, and the mail
// server is asked only when the mirror cannot answer. So reading is quick, and
// it still works when the mail server is down. Writes are not touched here:
// they go to the mail server as before, and fail when it is down.
//
// What this returns has the shape of mailbox.js, so everything that reads
// through a mailbox (the list, the letter, attachments, cid: pictures) can be
// handed this in its place.
//
// UIDs can go stale: the mirror may be minutes behind a folder the mail server
// has renumbered. Every list answer therefore names the folder's UIDVALIDITY,
// a letter is served from the mirror only under the UIDVALIDITY the caller
// listed it under, and every write sends it back to be checked (triage.js).

import { sortFolders } from './mailbox.js';

/** How long a list the person asked to refresh waits for a new sync before answering with what there is. */
export const FRESH_WAIT_MS = 3000;

const digits = (v) => {
  const text = v === undefined || v === null ? '' : String(v);
  return /^[0-9]{1,10}$/.test(text) && text !== '0' ? text : null;
};

/**
 * @param {object} deps
 * @param {ReturnType<import('./mailbox.js').createImapMailbox>} deps.mailbox
 * @param {ReturnType<import('./mirrorStore.js').openMirrorStore>} deps.store
 * @param {{ isReady: (folder: string) => boolean, syncFresh: () => Promise<any>, status: () => any }} deps.sync
 * @param {number} [deps.freshWaitMs]
 */
export function createReads(deps) {
  const { mailbox, store, sync } = deps;
  const logger = deps.logger || console;
  const freshWaitMs = deps.freshWaitMs ?? FRESH_WAIT_MS;

  /** The mail server could not be reached at the last sync: what the mirror shows may be old. */
  const behind = () => sync.status?.().last?.ok === false;
  const validityOf = (folder) => digits(store.getFolder(folder)?.uidvalidity);

  /** A sync that starts now, waited for briefly. Never throws, never waits long. */
  async function freshen() {
    let timer;
    try {
      await Promise.race([
        Promise.resolve().then(() => sync.syncFresh()).catch(() => {}),
        new Promise((resolve) => { timer = setTimeout(resolve, freshWaitMs); timer.unref?.(); }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  const fromMirror = (folder, opts) => {
    const out = store.listFolder(folder, opts);
    return { ...out, uidValidity: validityOf(folder), source: 'mirror', ...(behind() ? { stale: true } : null) };
  };

  return {
    ...mailbox,

    async listFolders() {
      let saved = [];
      try { saved = store.folderList(); } catch (err) { logger.warn?.({ err: { message: err?.message } }, 'reads: folder list failed, using IMAP'); }
      // Before the first sync has listed the folders there is nothing to draw from.
      if (saved.length === 0) return mailbox.listFolders();
      return sortFolders(saved);
    },

    /** A sync that starts now, waited for briefly (the person asked for the newest). */
    freshen,
    /** True when the last sync could not reach the mail server. */
    isBehind: behind,

    /** `fresh`: the person asked for the newest (Refresh, or just after their own send or undo). */
    async listMessages(folder, opts = {}) {
      if (opts.fresh) await freshen();
      if (sync.isReady(folder)) {
        try { return fromMirror(folder, opts); } catch (err) { logger.warn?.({ err: { message: err?.message } }, 'reads: mirror list failed, using IMAP'); }
      }
      try {
        return await mailbox.listMessages(folder, opts);
      } catch (err) {
        // The mail server is unreachable and this folder was never fully read
        // since the start (a restart during an outage): show what was saved.
        if (!store.getFolder(folder)) throw err;
        try { return { ...fromMirror(folder, opts), stale: true }; } catch { throw err; }
      }
    },

    /**
     * `uidValidity`: what the caller's list said. A letter comes from the
     * mirror only when that still matches (or was not given, by an older
     * client): otherwise the UID may name another letter there.
     */
    async fetchSource(folder, uid, { uidValidity } = {}) {
      try {
        const asked = digits(uidValidity);
        const row = (!asked || asked === validityOf(folder)) ? store.getMessage(folder, uid) : null;
        const source = row?.sha256 ? store.getRaw(row.sha256) : null;
        if (source) return { source, seen: row.seen, flagged: row.flagged, uidValidity: validityOf(folder), from: 'mirror' };
      } catch (err) {
        logger.warn?.({ err: { message: err?.message } }, 'reads: mirror read failed, using IMAP');
      }
      return mailbox.fetchSource(folder, uid);
    },

    /** See applyWriteTo. */
    applyWrite(change) { applyWriteTo(store, change, logger); },
  };
}

/**
 * The app's own write, told to the mirror at once so the next list does not
 * show the old state; the sync that follows confirms it. Never throws.
 * @param {ReturnType<import('./mirrorStore.js').openMirrorStore>} store
 * @param {{ kind: 'seen'|'flag'|'move'|'empty'|'folder', folder: string, uids: number[], value?: boolean, to?: string, uidMap?: object, name?: string }} change
 */
export function applyWriteTo(store, change, logger = console) {
  try {
    // A folder the app made: listed at once. It holds no letters yet.
    if (change?.kind === 'folder') { store.addFolderMeta(change.folder, change.name); return; }
    if (!change || !Array.isArray(change.uids) || change.uids.length === 0) return;
    if (change.kind === 'seen') store.markSeen(change.folder, change.uids, change.value === true);
    else if (change.kind === 'flag') store.markFlagged(change.folder, change.uids, change.value === true);
    else if (change.kind === 'move') store.moveRows(change.folder, change.uids, change.to || null, change.uidMap || null);
    // Empty Trash: these letters are gone from the server, so their rows go, to nowhere.
    else if (change.kind === 'empty') store.moveRows(change.folder, change.uids, null);
  } catch (err) {
    logger.warn?.({ err: { message: err?.message } }, 'reads: write not applied to the mirror');
  }
}

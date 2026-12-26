// The local copy of a draft (DRAFTS_SPEC §10): what you typed, kept on this
// device in IndexedDB so a dead network never loses it. Not localStorage:
// bodies can be large. One record per draft:
//   { draftId, fields, updatedAt }
// It NEVER holds picked files (they stay in memory until Send).
//
// Nothing here ever rejects: a browser without IndexedDB, a private window or
// a full disk must not break Compose. Then the copy is simply not kept.

const DB = 'mailgeek-drafts';
const STORE = 'drafts';

const done = (req) => new Promise((resolve, reject) => {
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});

/** @param {IDBFactory} [idb] defaults to this browser's IndexedDB */
export function createLocalDrafts(idb = globalThis.indexedDB) {
  let opening = null;
  const open = () => {
    if (!opening) {
      opening = new Promise((resolve, reject) => {
        const req = idb.open(DB, 1);
        req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'draftId' });
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      opening.catch(() => { opening = null; });
    }
    return opening;
  };
  const run = async (mode, fn, fallback) => {
    if (!idb) return fallback;
    try {
      const db = await open();
      return await done(fn(db.transaction(STORE, mode).objectStore(STORE)));
    } catch {
      return fallback;
    }
  };

  return {
    /** @param {{ draftId: string, fields: object, updatedAt: number }} record */
    put: (record) => run('readwrite', (s) => s.put(record), undefined),
    get: async (draftId) => (await run('readonly', (s) => s.get(draftId), null)) || null,
    remove: (draftId) => run('readwrite', (s) => s.delete(draftId), undefined),
    /** Every copy on this device, newest first. */
    all: async () => ((await run('readonly', (s) => s.getAll(), [])) || []).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)),
  };
}

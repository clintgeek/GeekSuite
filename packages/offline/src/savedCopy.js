/**
 * savedCopy — the last good copy of what an app loaded, kept on this device
 * (DOCS/OFFLINE_PLAN.md §3.1, 2026-11-30).
 *
 * The apps read the gateway with `no-cache` into their own state, so nothing
 * survives a reload: with the server down they open to an error. An app now
 * writes what it just loaded here and reads it back before it asks the
 * network, so it can draw at once and say how old the copy is.
 *
 *   const copy = createSavedCopy({ app: 'todogeek', userId: user.id });
 *   await copy.put('allTasks', tasks);
 *   const saved = await copy.get('allTasks');   // { value, savedAt } or null
 *
 * ## Whose copy it is
 *
 * One database per app (each app is its own origin anyway), owned by one
 * user id. Opening it as a different user empties it first: a second person
 * signing in on the same device never sees the first one's data. A session
 * that merely expired keeps the copy for when the same person signs back in.
 * Signing out on purpose calls `forgetSavedCopy`. With no user id nothing is
 * kept at all.
 *
 * ## Best effort
 *
 * Raw IndexedDB, no dependency, like NoteGeek's draftStore: a sketch is
 * megabytes and localStorage is ~5 MB and synchronous. Nothing here throws
 * into the app. A browser without IndexedDB (private mode, blocked storage)
 * gets a copy that lasts as long as the page, which is what the app had
 * before.
 *
 * The `outbox` store is created now and used by the write queue later
 * (plan B1), so that step needs no schema upgrade against open tabs.
 */

export const DB_PREFIX = 'geeksuite-offline:';
export const DB_VERSION = 1;
const COPIES = 'copies';
const META = 'meta';
const OUTBOX = 'outbox';
const OWNER_KEY = 'owner';

function defaultFactory() {
  try {
    return typeof indexedDB !== 'undefined' && indexedDB ? indexedDB : null;
  } catch {
    return null;
  }
}

/** Resolve with the request's result, or `fallback` if it fails. Never rejects. */
function settle(request, fallback = null) {
  return new Promise((resolve) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = (event) => {
      // Keep one failed request from aborting the whole transaction.
      event?.preventDefault?.();
      resolve(fallback);
    };
  });
}

function txDone(tx) {
  return new Promise((resolve) => {
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => resolve(false);
    tx.onabort = () => resolve(false);
  });
}

function openDb(factory, name) {
  return new Promise((resolve) => {
    let req;
    try {
      req = factory.open(name, DB_VERSION);
    } catch {
      resolve(null);
      return;
    }
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(COPIES)) db.createObjectStore(COPIES, { keyPath: 'key' });
      if (!db.objectStoreNames.contains(META)) db.createObjectStore(META, { keyPath: 'key' });
      if (!db.objectStoreNames.contains(OUTBOX)) db.createObjectStore(OUTBOX, { keyPath: 'seq', autoIncrement: true });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
    req.onblocked = () => resolve(null);
  });
}

/**
 * Make the database this user's. A different owner's copies (and unsent
 * changes) are removed first. Returns false if that could not be done, in
 * which case the database must not be used.
 */
function claim(db, userId) {
  // Callbacks, not awaits: every request is queued from inside the previous
  // one's handler, so the transaction cannot commit between them.
  return new Promise((resolve) => {
    try {
      const tx = db.transaction([META, COPIES, OUTBOX], 'readwrite');
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
      const meta = tx.objectStore(META);
      const read = meta.get(OWNER_KEY);
      read.onsuccess = () => {
        const owner = read.result;
        if (owner && owner.value === userId) return;
        if (owner) {
          tx.objectStore(COPIES).clear();
          tx.objectStore(OUTBOX).clear();
        }
        meta.put({ key: OWNER_KEY, value: userId });
      };
    } catch {
      resolve(false);
    }
  });
}

/**
 * @param {object} opts
 * @param {string} opts.app      – 'todogeek', 'notegeek', 'geekday'
 * @param {string} opts.userId   – whose copy this is; falsy keeps nothing on the device
 * @param {IDBFactory|null} [opts.factory] – for tests
 * @param {() => number} [opts.now]
 */
export function createSavedCopy({ app, userId, factory = defaultFactory(), now = () => Date.now() }) {
  const owner = userId ? String(userId) : '';
  const memory = new Map();
  // Changes queued while the device store was unavailable. Their numbers
  // start far above anything the store hands out, so the two never collide.
  const memoryOutbox = new Map();
  let memorySeq = 2 ** 40;
  let dbPromise = null;

  function db() {
    if (!factory || !owner || !app) return Promise.resolve(null);
    if (dbPromise) return dbPromise;
    dbPromise = openDb(factory, DB_PREFIX + app).then(async (opened) => {
      if (!opened) return null;
      // Another tab asked to delete or upgrade: let go, reopen on next use.
      opened.onversionchange = () => {
        try { opened.close(); } catch { /* ignore */ }
        dbPromise = null;
      };
      if (!(await claim(opened, owner))) {
        try { opened.close(); } catch { /* ignore */ }
        return null;
      }
      return opened;
    }).then((opened) => {
      if (!opened) dbPromise = null; // try again next time rather than give up for the session
      return opened;
    });
    return dbPromise;
  }

  /** Run `work(store)` in one transaction; `fallback` if the device store is unavailable. */
  async function withStore(mode, work, fallback) {
    const opened = await db();
    if (!opened) return fallback();
    try {
      const tx = opened.transaction(COPIES, mode);
      const done = txDone(tx);
      const result = await work(tx.objectStore(COPIES));
      const ok = await done;
      return mode === 'readwrite' ? ok : result;
    } catch {
      return fallback();
    }
  }

  return {
    /**
     * Keep `value` under `key`. Resolves true when it reached the device,
     * false when it is only in memory. `value` must be structured-cloneable
     * (plain objects, arrays, strings, dates): what a query answer is.
     */
    async put(key, value) {
      const record = { key: String(key), value, savedAt: now() };
      memory.set(record.key, record);
      return withStore('readwrite', (store) => settle(store.put(record)), () => false);
    },

    /** `{ value, savedAt }` (savedAt in ms, this device's clock) or null. */
    async get(key) {
      const k = String(key);
      const record = await withStore('readonly', (store) => settle(store.get(k)), () => memory.get(k) || null);
      return record ? { value: record.value, savedAt: record.savedAt } : null;
    },

    /** Every kept key, optionally only those starting with `prefix`. */
    async keys(prefix = '') {
      const all = await withStore('readonly', (store) => settle(store.getAllKeys(), []), () => [...memory.keys()]);
      return (all || []).map(String).filter((k) => k.startsWith(prefix));
    },

    async remove(key) {
      const k = String(key);
      memory.delete(k);
      return withStore('readwrite', (store) => settle(store.delete(k)), () => false);
    },

    /** Drop every saved copy for this app. Unsent changes are not touched. */
    async clear() {
      memory.clear();
      return withStore('readwrite', (store) => settle(store.clear()), () => false);
    },

    /**
     * The raw list of changes waiting to be sent, oldest first. `outbox.js`
     * is the queue built on it; nothing else should write here. Each record
     * is `{ seq, ...entry }`; `seq` is given by the store and orders them.
     * Without a device store the list lasts as long as the page.
     */
    outbox: {
      async add(entry) {
        const fallback = () => {
          memorySeq += 1;
          memoryOutbox.set(memorySeq, { ...entry, seq: memorySeq });
          return memorySeq;
        };
        const opened = await db();
        if (!opened) return fallback();
        try {
          const tx = opened.transaction(OUTBOX, 'readwrite');
          const done = txDone(tx);
          const { seq: _ignored, ...rest } = entry;
          const seq = await settle(tx.objectStore(OUTBOX).add(rest));
          return (await done) && seq != null ? seq : fallback();
        } catch {
          return fallback();
        }
      },
      async all() {
        const fromMemory = () => [...memoryOutbox.values()].sort((x, y) => x.seq - y.seq);
        const opened = await db();
        if (!opened) return fromMemory();
        try {
          const tx = opened.transaction(OUTBOX, 'readonly');
          const rows = await settle(tx.objectStore(OUTBOX).getAll(), []);
          // Anything added while the device store was unavailable is still owed.
          return [...(rows || []), ...fromMemory()].sort((x, y) => x.seq - y.seq);
        } catch {
          return fromMemory();
        }
      },
      async put(record) {
        if (memoryOutbox.has(record.seq)) { memoryOutbox.set(record.seq, record); return true; }
        const opened = await db();
        if (!opened) return false;
        try {
          const tx = opened.transaction(OUTBOX, 'readwrite');
          const done = txDone(tx);
          await settle(tx.objectStore(OUTBOX).put(record));
          return done;
        } catch {
          return false;
        }
      },
      async remove(seq) {
        if (memoryOutbox.delete(seq)) return true;
        const opened = await db();
        if (!opened) return false;
        try {
          const tx = opened.transaction(OUTBOX, 'readwrite');
          const done = txDone(tx);
          await settle(tx.objectStore(OUTBOX).delete(seq));
          return done;
        } catch {
          return false;
        }
      },
    },

    /** Let go of the connection (tests, sign-out). The next call reopens it. */
    async close() {
      const pending = dbPromise;
      dbPromise = null;
      const opened = pending ? await pending : null;
      try { opened?.close(); } catch { /* ignore */ }
    },
  };
}

/**
 * Remove everything this app keeps on the device: saved copies and unsent
 * changes. For a deliberate sign-out. Resolves true once it is gone.
 */
export function forgetSavedCopy({ app, factory = defaultFactory() }) {
  if (!factory || !app) return Promise.resolve(false);
  return new Promise((resolve) => {
    let req;
    try {
      req = factory.deleteDatabase(DB_PREFIX + app);
    } catch {
      resolve(false);
      return;
    }
    req.onsuccess = () => resolve(true);
    req.onerror = () => resolve(false);
    // An open tab is holding it; its onversionchange lets go and the delete
    // then completes. Report it as not-yet-gone rather than wait forever.
    req.onblocked = () => resolve(false);
  });
}

/**
 * Ask the browser not to evict this origin's storage under pressure. An
 * installed PWA is usually granted it. Resolves true when it is persistent.
 */
export async function requestPersistence(storage = typeof navigator !== 'undefined' ? navigator.storage : null) {
  try {
    if (!storage || typeof storage.persist !== 'function') return false;
    if (typeof storage.persisted === 'function' && (await storage.persisted())) return true;
    return Boolean(await storage.persist());
  } catch {
    return false;
  }
}

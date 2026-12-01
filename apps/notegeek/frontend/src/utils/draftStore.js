/**
 * draftStore — the editor's unsaved work, on this device (review 2026-11, 1.2).
 *
 * Autosave waits two seconds after the last edit, and Android can freeze an
 * installed PWA sooner than that: switch to the camera, take a call, tap Back.
 * So the editor mirrors what is on screen here, keyed by note id (or a
 * `new:<history key>` for a note that has no id yet), and clears it when the
 * server acknowledges the save. A draft that is still here when the note is
 * opened again is work the server never got: the editor offers to restore it.
 *
 * Raw IndexedDB — no dependency — because a sketch is megabytes and
 * localStorage is ~5 MB for the whole origin and synchronous. Every call is
 * best effort: a browser without IndexedDB (private mode, a test runner)
 * falls back to memory, and nothing here ever throws into the editor.
 *
 * Whose it is (2026-12-01). The database is one per device, not per person,
 * and drafts used to carry no owner: harmless while only an open editor ever
 * sent one, but the background sender (offline/draftSender.js) would have
 * sent one person's unsent notes under the next person's account. Every
 * draft now carries `owner` (the signed-in user id, set by `setDraftOwner`),
 * a draft is only ever handed to its owner, and a deliberate sign-out
 * removes that person's drafts (`clearDraftsOf`). A draft with no owner (from
 * before this) is handed to nobody's sender and is offered only by the
 * editor, as it always was.
 *
 * A draft: { key, owner, noteId, title, content, tags, type, baseUpdatedAt, savedAt }
 * `savedAt` is this device's clock (ms); `baseUpdatedAt` the server version
 * the edit was made against, so restoring it still meets the conflict check.
 */

const DB_NAME = 'notegeek-drafts';
const STORE = 'drafts';
const VERSION = 1;

const memory = new Map();
let dbPromise = null;
let owner = null;

/** Who is signed in on this device (a user id), or null. */
export function setDraftOwner(userId) {
  owner = userId ? String(userId) : null;
}
export const getDraftOwner = () => owner;
/** Mine, or from before drafts had owners. Never someone else's. */
const mineOrUnowned = (draft) => Boolean(draft) && (!draft.owner || draft.owner === owner);

function idb() {
  try {
    return typeof indexedDB !== 'undefined' && indexedDB ? indexedDB : null;
  } catch {
    return null;
  }
}

function open() {
  const factory = idb();
  if (!factory) return Promise.resolve(null);
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    let req;
    try {
      req = factory.open(DB_NAME, VERSION);
    } catch {
      resolve(null);
      return;
    }
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'key' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
    req.onblocked = () => resolve(null);
  }).then((db) => {
    if (!db) dbPromise = null; // try again next time rather than give up for the session
    return db;
  });
  return dbPromise;
}

function run(mode, fn) {
  return open().then((db) => {
    if (!db) return undefined;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE, mode);
        const req = fn(tx.objectStore(STORE));
        tx.oncomplete = () => resolve(req?.result);
        tx.onerror = () => resolve(undefined);
        tx.onabort = () => resolve(undefined);
      } catch {
        resolve(undefined);
      }
    });
  }).catch(() => undefined);
}

/**
 * Where a draft is actually stored. The caller's key (`note:<id>`,
 * `new:<history key>`) says nothing about whose it is, and two people on one
 * device can meet on the same one (`new:default` is everybody's first new
 * note): one's save would replace the other's unsent work, and one's "saved"
 * would clear it. So the stored key carries the owner. Callers never see it.
 */
const SEP = '|';
const storageKey = (key) => (owner ? `${owner}${SEP}${key}` : key);
const logical = (draft) => {
  if (!draft) return draft;
  const prefix = draft.owner ? `${draft.owner}${SEP}` : '';
  return prefix && String(draft.key).startsWith(prefix) ? { ...draft, key: String(draft.key).slice(prefix.length) } : draft;
};

const listeners = new Set();
/** Told whenever a draft is written or removed (the "not sent yet" lines). */
export function subscribeDrafts(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
const changed = () => { for (const listener of [...listeners]) { try { listener(); } catch { /* ignore */ } } };

/** Keep `draft` under `key`. Resolves when written (or when it could not be). */
export async function saveDraft(key, draft) {
  if (!key) return;
  const at = storageKey(key);
  const record = { ...draft, key: at, owner: owner ?? undefined, savedAt: draft?.savedAt ?? Date.now() };
  memory.set(at, record);
  await run('readwrite', (store) => store.put(record));
  changed();
}

/** A draft from before drafts had owners, under the plain key. */
async function unowned(key) {
  const old = (await run('readonly', (store) => store.get(key))) || memory.get(key) || null;
  return old && !old.owner ? old : null;
}

/** The draft under `key`, or null. */
export async function getDraft(key) {
  if (!key) return null;
  const at = storageKey(key);
  const stored = (await run('readonly', (store) => store.get(at))) || memory.get(at) || null;
  // Mine; or one from before drafts had owners. Never another person's.
  if (stored && mineOrUnowned(stored)) return logical(stored);
  return owner ? unowned(key) : null;
}

/**
 * Remove every draft that is `userId`'s (a deliberate sign-out: nothing of
 * this person's stays on the device). Resolves with how many went.
 */
export async function clearDraftsOf(userId) {
  const who = userId ? String(userId) : null;
  if (!who) return 0;
  const all = await listDrafts({ everyone: true });
  const theirs = all.filter((draft) => draft.owner === who);
  for (const draft of theirs) {
    memory.delete(draft.key);
    await run('readwrite', (store) => store.delete(draft.key));
  }
  changed();
  return theirs.length;
}

/**
 * The signed-in person's drafts, oldest first. Only drafts that say they are
 * theirs: an unowned one is not sent in the background. `everyone` is for
 * housekeeping.
 */
export async function listDrafts({ everyone = false } = {}) {
  const stored = (await run('readonly', (store) => store.getAll())) || [];
  const byKey = new Map(stored.map((draft) => [draft.key, draft]));
  for (const [key, draft] of memory) if (!byKey.has(key)) byKey.set(key, draft);
  // `everyone` gives the records as stored (their keys carry the owner).
  return [...byKey.values()]
    .filter((draft) => everyone || (owner && draft.owner === owner))
    .map((draft) => (everyone ? draft : logical(draft)))
    .sort((a, b) => (a.savedAt || 0) - (b.savedAt || 0));
}

/** Forget the draft under `key`. */
export async function clearDraft(key) {
  if (!key) return;
  const at = storageKey(key);
  memory.delete(at);
  await run('readwrite', (store) => store.delete(at));
  // And the one from before drafts had owners, if that is what was restored.
  if (at !== key && (await unowned(key))) {
    memory.delete(key);
    await run('readwrite', (store) => store.delete(key));
  }
  changed();
}

/**
 * Forget `key` only if what it holds is still `content`/`title` — the save
 * that just landed wrote exactly this. A newer draft (typed during the round
 * trip) is left for the next save.
 */
export async function clearDraftIfSaved(key, { content, title }) {
  if (!key) return;
  const current = await getDraft(key);
  if (!current) return;
  if (current.content === content && (current.title || '') === (title || '')) {
    await clearDraft(key);
  }
}

/** The key a note's draft lives under. */
export const draftKeyFor = (noteId, newKey) => (noteId ? `note:${noteId}` : `new:${newKey || 'default'}`);

/** Tests only: every draft on the device, whoever's. */
export async function __clearAllDraftsForTests() {
  memory.clear();
  await run('readwrite', (store) => store.clear());
}

/** Tests only. */
export function __resetDraftsForTests() {
  memory.clear();
  dbPromise = null;
  owner = null;
}

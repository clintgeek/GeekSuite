/**
 * The device's library, live in the page (DOCS/OFFLINE_PLAN.md A5).
 *
 * Holds the `library` record (rows, tags, when it was read) in memory so the
 * list, the tag tree and Home can draw from it at once, and runs the sync
 * that keeps it current: shortly after sign-in, when the app comes back to
 * the front, every SYNC_EVERY_MS, and a little after any write
 * (`requestLibrarySync`, called where the note lists are invalidated).
 *
 * Everything here is a no-op until `openDeviceLibrary` is called with a
 * signed-in user, which keeps tests and signed-out pages untouched.
 */
import { requestPersistence } from '@geeksuite/offline';
import { forgetDraftsOnSignOut, startDraftSender, stopDraftSender } from './draftSender.js';
import { applyNoteActions, ensureNoteActions, noteActionEntries, onNoteActionsChanged } from './noteActions.js';
import { getDraftOwner } from '../utils/draftStore';
import { currentSavedCopy, forgetNoteSavedCopy, savedCopyFor } from './savedCopy.js';
import { LIBRARY_KEY, syncLibrary } from './noteLibrary.js';

export const FIRST_SYNC_AFTER_MS = 3000;
export const SYNC_AFTER_WRITE_MS = 8000;
export const SYNC_EVERY_MS = 10 * 60 * 1000;
/** Coming back to the front syncs only if the last one is at least this old. */
export const RESUME_MIN_MS = 60 * 1000;

let library = null;
const listeners = new Set();
let client = null;
let timer = null;
let interval = null;
let running = null;
let lastSyncAt = 0;
let generation = 0;
// Settles once the device's library has been read for the signed-in user.
let firstRead = Promise.resolve();

// What the device holds, as read; `library` is that with every pin, archive
// and delete still waiting to be sent applied on top (offline/noteActions.js).
let raw = null;
function publish(next) {
  raw = next;
  library = next ? applyNoteActions(next, noteActionEntries()) : null;
  for (const listener of [...listeners]) listener();
}
let hadActions = false;
let listeningToActions = false;
/** Registered on first sign-in, not at import: the two modules import each other through cacheUpdates. */
function listenToActions() {
  if (listeningToActions) return;
  listeningToActions = true;
  onNoteActionsChanged(() => {
    if (raw) publish(raw);
    // Everything waiting has gone out: read the library for what the server now says.
    const waiting = noteActionEntries().some((entry) => entry.state !== 'parked');
    if (waiting) hadActions = true;
    else if (hadActions) { hadActions = false; schedule(0); }
  });
}

export const getDeviceLibrary = () => library;
/**
 * The library once the device has been asked for it. A request can fail
 * before that first read finishes (a cold start with the server down), and a
 * caller that only looked at `getDeviceLibrary()` then would find nothing.
 */
export const deviceLibraryWhenRead = () => firstRead.then(() => library);
export function subscribeDeviceLibrary(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function schedule(ms) {
  clearTimeout(timer);
  timer = setTimeout(runSync, ms);
}

async function runSync() {
  const copy = currentSavedCopy();
  if (!copy || !client) return null;
  if (running) return running;
  const mine = generation;
  running = syncLibrary({ client, copy, cancelled: () => mine !== generation })
    .then((result) => {
      if (mine !== generation) return result;
      lastSyncAt = Date.now();
      if (result.library) publish({ ...result.library });
      return result;
    })
    .catch(() => null)
    .finally(() => { running = null; });
  return running;
}

const onVisible = () => {
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
  if (Date.now() - lastSyncAt >= RESUME_MIN_MS) schedule(0);
};

/** Someone is signed in: read what the device has, then keep it current. */
export function openDeviceLibrary(user, apolloClient) {
  const userId = user?.id ?? user?._id ?? null;
  const copy = savedCopyFor(userId);
  if (!copy) return;
  client = apolloClient;
  generation += 1;
  const mine = generation;
  requestPersistence();
  firstRead = copy.get(LIBRARY_KEY).then((saved) => {
    if (mine === generation && saved?.value && !library) publish(saved.value);
  }).catch(() => {});
  schedule(FIRST_SYNC_AFTER_MS);
  // Unsaved work from an earlier visit goes out too (plan B5).
  startDraftSender(apolloClient, userId);
  listenToActions();
  ensureNoteActions(apolloClient);
  clearInterval(interval);
  interval = setInterval(() => schedule(0), SYNC_EVERY_MS);
  if (typeof document !== 'undefined') {
    document.removeEventListener('visibilitychange', onVisible);
    document.addEventListener('visibilitychange', onVisible);
  }
  if (typeof window !== 'undefined') {
    window.removeEventListener('online', onVisible);
    window.addEventListener('online', onVisible);
  }
}

/** A write changed the library: bring the device copy up to date soon. */
export function requestLibrarySync(ms = SYNC_AFTER_WRITE_MS) {
  if (!client || !currentSavedCopy()) return;
  schedule(ms);
}

/** Sync now (tests, and "Try now"). Resolves with the result, or null. */
export const syncDeviceLibraryNow = () => runSync();

function stop() {
  stopDraftSender();
  generation += 1;
  clearTimeout(timer);
  clearInterval(interval);
  timer = null;
  interval = null;
  client = null;
  lastSyncAt = 0;
  if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible);
  if (typeof window !== 'undefined') window.removeEventListener('online', onVisible);
}

/** The session ended without a sign-out: stop syncing, keep what is here. */
export function pauseDeviceLibrary() {
  stop();
  publish(null);
}

/** A deliberate sign-out: stop, and remove everything from the device. */
export function closeDeviceLibrary() {
  // This person's unsent notes go too: left behind, the next person to sign
  // in on this device would have sent them as their own.
  const who = getDraftOwner();
  stop();
  forgetDraftsOnSignOut(who).catch(() => {});
  publish(null);
  return forgetNoteSavedCopy().catch(() => false);
}

/**
 * Pin, archive and delete while the server can't be reached
 * (DOCS/OFFLINE_PLAN.md B5, second part, 2026-12-01).
 *
 * These three were the server's alone: with it down they failed with a raw
 * "Failed to fetch". They now go through the same outbox TodoGeek and GeekDay
 * use (@geeksuite/offline): the change shows at once in the library kept on
 * this device, waits there, survives a reload, and is sent in order, once,
 * when the server answers again. A refusal on the way out is kept and named.
 *
 * Note TEXT does not go through here: the editor's unsaved work has its own
 * store and sender (offline/draftSender.js), with the conflict check a note
 * body needs. These are the small, state-an-outcome changes.
 *
 *   setNotePinned { id, pinned }
 *   archiveNotes  { ids }
 *   deleteNote    { id }
 */
import { createOutbox, isUnreachable, reachability } from '@geeksuite/offline';
import { SET_NOTE_PINNED } from '../graphql/pinNote';
import { ARCHIVE_NOTES } from '../graphql/archive';
import { DELETE_NOTE } from '../graphql/mutations';
import { onNoteDeleted, onNotePinned, onNotesArchived } from '../graphql/cacheUpdates';
import { currentSavedCopy } from './savedCopy.js';

const SEND_TIMEOUT_MS = 15000;
/** How long the first try of a pin, archive or delete may hang before it waits on the device instead. */
export const ACTION_TIMEOUT_MS = 8000;
/** A request still unanswered after this long is written to the device while it waits. */
export const JOURNAL_AFTER_MS = 1500;
const NOT_FOUND = /not found/i;

let current = { copy: null, outbox: null, client: null, off: null };
const listeners = new Set();
/** Told whenever what is waiting changes (the device library re-applies it; the screens count it). */
export function onNoteActionsChanged(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
const changed = () => { for (const listener of [...listeners]) { try { listener(); } catch { /* ignore */ } } };

async function sendEntry(entry) {
  const client = current.client;
  const context = { timeoutMs: SEND_TIMEOUT_MS };
  const gone = (err) => (err?.graphQLErrors || []).some((e) => NOT_FOUND.test(e?.message || ''));
  if (entry.op === 'setNotePinned') {
    await client.mutate({ mutation: SET_NOTE_PINNED, variables: entry.vars, update: onNotePinned, context });
    return {};
  }
  if (entry.op === 'archiveNotes') {
    await client.mutate({ mutation: ARCHIVE_NOTES, variables: entry.vars, update: onNotesArchived(true), context });
    return {};
  }
  if (entry.op === 'deleteNote') {
    try {
      await client.mutate({ mutation: DELETE_NOTE, variables: entry.vars, update: onNoteDeleted(entry.vars.id), context });
    } catch (err) {
      // Already gone (deleted on another device): that is what was wanted.
      if (!gone(err)) throw err;
    }
    return {};
  }
  throw Object.assign(new Error(`Unknown change: ${entry.op}`), { graphQLErrors: [{ message: `Unknown change: ${entry.op}` }] });
}

/** The queue for whoever is signed in on this device, or null (nobody, or tests). */
export function ensureNoteActions(client) {
  const copy = currentSavedCopy();
  if (current.copy !== copy) {
    current.off?.();
    current.outbox?.stop();
    current = { copy, outbox: null, client: client || current.client, off: null };
    if (copy?.outbox) {
      current.outbox = createOutbox({ store: copy.outbox, name: 'notegeek', send: sendEntry });
      current.off = current.outbox.subscribe(changed);
      current.outbox.ready().then(changed).catch(() => {});
      current.outbox.start();
    }
    changed();
  }
  if (client) current.client = client;
  return current.outbox;
}
export const currentNoteActions = () => (current.copy === currentSavedCopy() ? current.outbox : null);
const NO_ENTRIES = [];
/** The waiting entries; the same array until they change (screens subscribe to it). */
export const noteActionEntries = () => currentNoteActions()?.getState().entries || NO_ENTRIES;

/** Did it fail because the server could not be reached, as opposed to being refused? */
export function isQueueable(err) {
  if (!err || (Array.isArray(err.graphQLErrors) && err.graphQLErrors.length > 0)) return false;
  const net = err.networkError ?? ((err.name === 'TimeoutError' || err.timeout || err instanceof TypeError) ? err : null);
  if (!net) return false;
  if (net.statusCode === 401 || net.statusCode === 403) return false;
  return isUnreachable(net);
}

const mustQueue = (queue) => Boolean(queue) && (
  queue.getState().waiting > 0
  || reachability.get() === false
  || (typeof navigator !== 'undefined' && navigator.onLine === false)
);

/**
 * Make the request, or queue `entry` when the server can't be reached.
 * Resolves `{ queued: true, seq }` or `{ data }`; rejects only with a refusal.
 * A request still out after JOURNAL_AFTER_MS is written to the device, held,
 * so a reload behind a server that hangs does not lose it.
 */
export async function runOrQueue(client, { send, entry }) {
  const queue = ensureNoteActions(client);
  if (mustQueue(queue)) {
    const kept = await queue.enqueue(entry);
    return { queued: true, seq: kept.seq };
  }
  let journal = null;
  const timer = queue ? setTimeout(() => { journal = queue.enqueue({ ...entry, hold: true }).catch(() => null); }, JOURNAL_AFTER_MS) : null;
  try {
    const result = await send();
    clearTimeout(timer);
    const kept = journal ? await journal : null;
    if (kept) await queue.settle(kept.seq);
    return { data: result?.data };
  } catch (error) {
    clearTimeout(timer);
    const kept = journal ? await journal : null;
    if (queue && isQueueable(error)) {
      reachability.report(false);
      if (kept) { queue.release(kept.seq); return { queued: true, seq: kept.seq }; }
      const added = await queue.enqueue(entry);
      return { queued: true, seq: added.seq };
    }
    if (kept) await queue.settle(kept.seq);
    throw error;
  }
}

/** Take back a change that has not been sent yet (the toast's Undo). Resolves false if it has gone. */
export async function undoQueued(seq) {
  const queue = currentNoteActions();
  if (!queue || !queue.getState().entries.some((e) => e.seq === seq)) return false;
  await queue.discard(seq);
  return true;
}

/**
 * The library as the device has it, with every waiting change applied: a
 * pinned note is pinned, an archived or deleted one is off the list.
 */
export function applyNoteActions(library, entries) {
  if (!library?.rows || !entries?.length) return library;
  let rows = library.rows;
  for (const entry of entries) {
    if (entry.state === 'parked') continue; // refused: the list shows what the server has
    if (entry.op === 'setNotePinned') {
      const { id, pinned } = entry.vars;
      rows = rows.map((row) => (row.id === id ? { ...row, pinned, pinnedAt: pinned ? (entry.local?.at || row.pinnedAt || null) : null } : row));
    } else if (entry.op === 'archiveNotes') {
      const gone = new Set((entry.vars.ids || []).map(String));
      rows = rows.filter((row) => !gone.has(String(row.id)));
    } else if (entry.op === 'deleteNote') {
      rows = rows.filter((row) => String(row.id) !== String(entry.vars.id));
    }
  }
  return rows === library.rows ? library : { ...library, rows };
}

/**
 * The same, for a list of rows a screen already holds (the server's page in
 * Apollo's cache): what is waiting is applied, and pinned notes stay first.
 * The Notes list drew the cached page as it was, so a note archived while
 * down stayed listed until "Try now" (browser check 2026-12-01).
 */
export function applyNoteActionsToRows(rows, entries) {
  if (!Array.isArray(rows) || !entries?.length) return rows;
  const out = applyNoteActions({ rows }, entries).rows;
  if (out === rows) return rows;
  // A stable re-sort on the one thing these changes move: pinned first.
  const pinnedFirst = out.filter((row) => row.pinned);
  const rest = out.filter((row) => !row.pinned);
  return [...pinnedFirst, ...rest];
}

/** The pin a note is waiting to be given, or undefined when none waits. */
export function waitingPinFor(id, entries = noteActionEntries()) {
  let pin;
  for (const entry of entries) {
    if (entry.state !== 'parked' && entry.op === 'setNotePinned' && String(entry.vars.id) === String(id)) {
      pin = { pinned: entry.vars.pinned, pinnedAt: entry.vars.pinned ? (entry.local?.at || null) : null };
    }
  }
  return pin;
}

const NAMES = { setNotePinned: 'pin', archiveNotes: 'archive', deleteNote: 'delete' };
/** "Couldn't archive “Garage”: Note is locked." */
export function refusedActionWords(change) {
  const verb = change?.op === 'setNotePinned' && change?.vars?.pinned === false ? 'unpin' : (NAMES[change?.op] || 'change');
  const what = change?.label ? `“${change.label}”` : 'a note';
  const why = change?.error ? `: ${String(change.error).replace(/[.\s]+$/, '')}.` : '.';
  return `Couldn’t ${verb} ${what}${why}`;
}

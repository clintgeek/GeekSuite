/**
 * Sends the editor's unsaved work when the server can be reached again
 * (DOCS/OFFLINE_PLAN.md B5, 2026-12-01).
 *
 * The editor already keeps what the server has not accepted on the device
 * (utils/draftStore.js), but only the editor sent it, and only while that
 * note was open: a note written on a plane and closed stayed on the tablet
 * until it was opened again. This sends every such draft: when the app
 * starts, when the server answers again, on `online`, on return to the app,
 * and every SEND_EVERY_MS while any wait.
 *
 * Once each:
 *   - a NEW note carries a `clientId` (kept in its draft), so a create whose
 *     answer was lost returns the note it made instead of a second one;
 *   - an EDIT is sent against the version it was made on (`baseUpdatedAt`).
 *     Refused as changed elsewhere, it is NOT resolved here: the draft is
 *     marked `conflict` and stays, and opening the note offers it back and
 *     then asks which copy to keep, as the editor always has. (When the
 *     server already holds exactly this text, it was our own lost answer:
 *     done.)
 *   - any other refusal marks the draft `refused` with the reason; it stays.
 *
 * A draft whose note is open in an editor is left to that editor.
 *
 * Only the signed-in person's own drafts are ever sent (utils/draftStore.js,
 * "Whose it is"): the first browser check found one person's unsent notes
 * going out under the next person's account.
 */
import { isUnreachable, reachability } from '@geeksuite/offline';
import { CREATE_NOTE, UPDATE_NOTE } from '../graphql/mutations';
import { onNoteCreated, onNoteUpdated } from '../graphql/cacheUpdates';
import { clearDraftIfSaved, clearDraftsOf, listDrafts, saveDraft, setDraftOwner, subscribeDrafts } from '../utils/draftStore';
import { previewText } from '../utils/previewText';
import { rememberSaved } from './noteLibrary.js';
import { currentSavedCopy } from './savedCopy.js';

export const SEND_EVERY_MS = 60 * 1000;
export const FIRST_SEND_AFTER_MS = 4000;
/** After an editor closes: its own last save may still be in the air. */
export const AFTER_EDITOR_MS = 5000;
const SEND_TIMEOUT_MS = 30000;

export function newNoteClientId() {
  try {
    if (globalThis.crypto?.randomUUID) return `ng:${globalThis.crypto.randomUUID()}`;
  } catch { /* fall through */ }
  return `ng:${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 14)}`;
}

/* ---------- which drafts an editor has open ---------- */

const editors = new Set();
/** An open editor says which draft is its own (the key changes when a new note gets its id). */
export function registerEditor(getKey) {
  editors.add(getKey);
  return () => {
    editors.delete(getKey);
    // The screens are told at once that this note's work is waiting (it took
    // 5 s, and 35 s behind a server that hangs); the send waits a moment.
    refreshWaitingDrafts().catch(() => {});
    schedule(AFTER_EDITOR_MS);
  };
}
const beingEdited = (key) => [...editors].some((getKey) => {
  try { return getKey() === key; } catch { return false; }
});

/* ---------- what is waiting, for the screens ---------- */

const EMPTY = { waiting: 0, newNotes: [], conflicts: [], refused: [] };
let state = EMPTY;
const listeners = new Set();
export const getWaitingDrafts = () => state;
export function subscribeWaitingDrafts(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const hasWords = (draft) => Boolean((draft?.content || '').trim() || (draft?.title || '').trim());

/** Read the drafts again and tell the screens. Drafts an editor has open are that editor's to show. */
export async function refreshWaitingDrafts() {
  const drafts = (await listDrafts()).filter((draft) => hasWords(draft) && !beingEdited(draft.key));
  const row = (draft) => ({
    key: draft.key,
    noteId: draft.noteId || null,
    title: draft.title || '',
    preview: previewText(draft.content || '', draft.type, 140),
    type: draft.type || 'markdown',
    savedAt: draft.savedAt || null,
    reason: draft.refused || null,
  });
  const next = {
    waiting: drafts.filter((d) => !d.conflict && !d.refused).length,
    newNotes: drafts.filter((d) => !d.noteId).map(row),
    conflicts: drafts.filter((d) => d.conflict).map(row),
    refused: drafts.filter((d) => d.refused).map(row),
  };
  const same = JSON.stringify(next) === JSON.stringify(state);
  if (!same) {
    state = next;
    for (const listener of [...listeners]) listener();
  }
  return state;
}

/* ---------- sending ---------- */

const conflictOf = (error) => {
  const hit = (error?.graphQLErrors || []).find((e) => e?.extensions?.code === 'CONFLICT');
  return hit ? hit.extensions.serverNote || {} : null;
};
const unreachable = (error) => {
  if (Array.isArray(error?.graphQLErrors) && error.graphQLErrors.length) return false;
  const net = error?.networkError ?? error;
  if (net?.statusCode === 401 || net?.statusCode === 403) return true; // not a verdict on the note: wait for sign-in
  return isUnreachable(net);
};

/**
 * Send every draft no editor has open. Stops at the first one the server
 * could not be reached for. Resolves `{ sent, kept, stopped }`.
 */
export async function sendDrafts(client) {
  const out = { sent: 0, kept: 0, stopped: false };
  if (!client) return out;
  const drafts = await listDrafts();
  for (const draft of drafts) {
    if (!hasWords(draft) || draft.conflict || draft.refused || beingEdited(draft.key)) continue;
    const title = (draft.title || '').trim();
    const content = draft.content || '';
    const tags = Array.isArray(draft.tags) ? draft.tags : [];
    const sentWhat = { content: draft.content, title: draft.title };
    try {
      let saved;
      if (draft.noteId) {
        const { data } = await client.mutate({
          mutation: UPDATE_NOTE,
          variables: { id: draft.noteId, title, content, tags, type: draft.type, baseUpdatedAt: draft.baseUpdatedAt || undefined },
          update: onNoteUpdated,
          context: { timeoutMs: SEND_TIMEOUT_MS },
        });
        saved = data?.updateNote;
      } else {
        // The id that makes a repeat of this create harmless is fixed in the
        // draft BEFORE the first attempt.
        let clientId = draft.clientId;
        if (!clientId) {
          clientId = newNoteClientId();
          await saveDraft(draft.key, { ...draft, clientId });
        }
        const { data } = await client.mutate({
          mutation: CREATE_NOTE,
          variables: { title, content, tags, type: draft.type, clientId },
          update: onNoteCreated,
          context: { timeoutMs: SEND_TIMEOUT_MS },
        });
        saved = data?.createNote;
      }
      if (!saved) throw Object.assign(new Error('The server returned nothing'), { graphQLErrors: [{ message: 'The server returned nothing' }] });
      await clearDraftIfSaved(draft.key, sentWhat);
      rememberSaved(currentSavedCopy(), {
        id: saved.id || draft.noteId, title, content, tags: saved.tags || tags, updatedAt: saved.updatedAt || null,
      }).catch(() => {});
      out.sent += 1;
    } catch (error) {
      const server = conflictOf(error);
      if (server) {
        if ((server.content ?? '') === content && (server.title ?? '') === title) {
          // The server already has exactly this: our own answer was lost.
          await clearDraftIfSaved(draft.key, sentWhat);
          out.sent += 1;
        } else {
          await saveDraft(draft.key, { ...draft, conflict: true });
          out.kept += 1;
        }
        continue;
      }
      if (unreachable(error)) {
        reachability.report(false);
        out.stopped = true;
        break;
      }
      const reason = String(error?.graphQLErrors?.[0]?.message || error?.message || 'The server refused this note').slice(0, 300);
      await saveDraft(draft.key, { ...draft, refused: reason });
      out.kept += 1;
    }
  }
  return out;
}

/* ---------- when ---------- */

let client = null;
let timer = null;
let interval = null;
let running = null;
let offReach = null;

async function run() {
  if (!client) return null;
  if (running) return running;
  running = refreshWaitingDrafts().catch(() => {})
    .then(() => sendDrafts(client))
    .catch(() => null)
    .then(async (result) => { await refreshWaitingDrafts().catch(() => {}); return result; })
    .finally(() => { running = null; });
  return running;
}
function schedule(ms) {
  if (!client) return;
  clearTimeout(timer);
  timer = setTimeout(run, ms);
}
const onVisible = () => {
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
  schedule(0);
};

// Whoever writes or removes a draft (an editor saving after it has closed,
// a discard, this sender), the screens are told: a "not sent yet" row used
// to outlive its note by half a minute, and opened an empty page.
let refreshTimer = null;
subscribeDrafts(() => {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => { refreshWaitingDrafts().catch(() => {}); }, 150);
});

/** Send now ("Try now"). */
export const sendDraftsNow = () => run();

/** Someone is signed in: send what waits of theirs, and keep doing so. */
export function startDraftSender(apolloClient, userId) {
  stopDraftSender();
  setDraftOwner(userId);
  client = apolloClient;
  refreshWaitingDrafts().catch(() => {});
  schedule(FIRST_SEND_AFTER_MS);
  interval = setInterval(() => { if (state.waiting > 0) schedule(0); }, SEND_EVERY_MS);
  offReach = reachability.subscribe((ok) => { if (ok) schedule(0); });
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisible);
  if (typeof window !== 'undefined') window.addEventListener('online', onVisible);
}

/**
 * A deliberate sign-out: stop, and remove this person's unsent work from the
 * device with everything else of theirs. (The screen asks first when there
 * is any: `signOutQuestion`.)
 */
export async function forgetDraftsOnSignOut(userId) {
  stopDraftSender();
  const gone = await clearDraftsOf(userId).catch(() => 0);
  setDraftOwner(null);
  state = EMPTY;
  for (const listener of [...listeners]) listener();
  return gone;
}

/** The question asked before a sign-out that would lose unsent notes; '' when there are none. */
export function signOutQuestion(count, otherChanges = 0) {
  if (!count && !otherChanges) return '';
  const parts = [];
  if (count) parts.push(count === 1 ? '1 note has changes that have' : `${count} notes have changes that have`);
  if (otherChanges) parts.push(otherChanges === 1 ? '1 other change has' : `${otherChanges} other changes have`);
  return `${parts.join(', and ')} not been sent to NoteGeek yet. Signing out now loses them. Sign out anyway?`;
}

/** Every draft of this person's with words in it, open in an editor or not. */
export async function countUnsentDrafts() {
  return (await listDrafts()).filter(hasWords).length;
}

export function stopDraftSender() {
  clearTimeout(timer);
  clearInterval(interval);
  timer = null;
  interval = null;
  client = null;
  offReach?.();
  offReach = null;
  if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible);
  if (typeof window !== 'undefined') window.removeEventListener('online', onVisible);
}

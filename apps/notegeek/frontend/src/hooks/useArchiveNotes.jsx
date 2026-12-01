import React, { useCallback, useContext, useRef } from 'react';
import { getApolloContext, useMutation } from '@apollo/client';
import { useToast } from '@geeksuite/ui';
import { ARCHIVE_NOTES, RESTORE_NOTES } from '../graphql/archive';
import { onNotesArchived } from '../graphql/cacheUpdates';
import useNoteStore from '../store/noteStore';
import UndoButton from '../components/notes/UndoButton';
import { ACTION_TIMEOUT_MS, runOrQueue, undoQueued } from '../offline/noteActions.js';

const plural = (n) => `${n} note${n === 1 ? '' : 's'}`;

/**
 * Archive and restore (DOCS/COMPOSE_MANY_AND_ARCHIVE_SPEC.md §3, U5–U8).
 *
 * One place owns the two mutations, their cache consequences and their
 * toasts, so the editor's ⋯ menu, the viewer, the selection bar, the archived
 * banner and Compose's archive offer all behave the same:
 *
 *   - `archive(ids)` → "Archived 4 notes" with **Undo** (→ `restore`).
 *   - `restore(ids)` → "Restored 4 notes".
 *
 * Apollo-backed lists follow from `onNotesArchived` (graphql/cacheUpdates.js).
 * Home and search read the zustand store, which is told separately: archived
 * rows are dropped from it at once, restored ones re-read.
 *
 * Each returns the ids that actually changed, or `null` when the call failed
 * (already said in an error toast), so a caller can keep its selection.
 */
export function useArchiveNotes() {
  const { notify, dismiss } = useToast();
  const [archiveMutation, { loading: archiving }] = useMutation(ARCHIVE_NOTES, { update: onNotesArchived(true) });
  const [restoreMutation, { loading: restoring }] = useMutation(RESTORE_NOTES, { update: onNotesArchived(false) });
  // The Undo button outlives the component that archived (the toast stays
  // up while Compose opens the new note), so it calls through a ref.
  const restoreRef = useRef(null);
  // Tolerant of a screen drawn without a provider (tests): the queue keeps the client it was given at sign-in.
  const client = useContext(getApolloContext())?.client || null;

  const restore = useCallback(async (ids, { quiet = false } = {}) => {
    if (!ids?.length) return [];
    try {
      const { data } = await restoreMutation({ variables: { ids } });
      const changed = data?.restoreNotes?.ids || [];
      useNoteStore.getState().refreshLists?.();
      if (!quiet) notify(`Restored ${plural(changed.length)}`, { tone: 'success' });
      return changed;
    } catch (err) {
      notify(err?.message || 'Could not restore. Try again from Archived.', { tone: 'error' });
      return null;
    }
  }, [restoreMutation, notify]);
  restoreRef.current = restore;

  const archive = useCallback(async (ids, { undo = true } = {}) => {
    if (!ids?.length) return [];
    try {
      // With the server unreachable the archive waits on the device and is
      // sent later (offline/noteActions.js); the rows go now.
      const result = await runOrQueue(client, {
        send: () => archiveMutation({ variables: { ids }, context: { timeoutMs: ACTION_TIMEOUT_MS } }),
        entry: {
          op: 'archiveNotes', vars: { ids },
          label: ids.length === 1 ? (useNoteStore.getState().notes.find((n) => String(n.id || n._id) === String(ids[0]))?.title || null) : plural(ids.length),
        },
      });
      if (result.queued) {
        useNoteStore.getState().dropNotes?.(ids);
        let waitingId = null;
        waitingId = notify(`Archived ${plural(ids.length)} on this device. It will be sent when NoteGeek can be reached.`, {
          tone: 'info',
          duration: undo ? 10000 : undefined,
          action: undo ? (
            <UndoButton
              onClick={async () => {
                if (waitingId != null) dismiss?.(waitingId);
                if (await undoQueued(result.seq)) useNoteStore.getState().refreshLists?.();
                else restoreRef.current?.(ids);
              }}
            />
          ) : undefined,
        });
        return ids;
      }
      const changed = result.data?.archiveNotes?.ids || [];
      useNoteStore.getState().dropNotes?.(changed);
      let toastId = null;
      toastId = notify(`Archived ${plural(changed.length)}`, {
        tone: 'success',
        duration: undo ? 10000 : undefined,
        action: undo && changed.length ? (
          <UndoButton
            onClick={() => {
              if (toastId != null) dismiss?.(toastId);
              restoreRef.current?.(changed);
            }}
          />
        ) : undefined,
      });
      return changed;
    } catch (err) {
      notify(err?.message || 'Could not archive. Nothing changed.', { tone: 'error' });
      return null;
    }
  }, [archiveMutation, notify, dismiss, client]);

  return { archive, restore, archiving, restoring, busy: archiving || restoring };
}

export default useArchiveNotes;

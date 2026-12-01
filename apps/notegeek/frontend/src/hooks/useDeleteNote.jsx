import React, { useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useToast } from '@geeksuite/ui';
import useNoteStore from '../store/noteStore';
import { restoreNoteApi } from '../services/api';
import UndoButton from '../components/notes/UndoButton';
import { undoQueued } from '../offline/noteActions.js';

/**
 * Put one note back from Recently deleted, refresh the lists, and say so —
 * the delete toast's Undo and the deleted note's banner both do exactly
 * this. Resolves true when it is back. (Recently deleted's own bar restores
 * in batches through Apollo; that is DeletedNotes.jsx.)
 */
export async function restoreDeletedNote(noteId, notify, { failMessage = 'Could not restore the note.' } = {}) {
  try {
    await restoreNoteApi(noteId);
    useNoteStore.getState().refreshLists?.();
    notify('Note restored', { tone: 'success' });
    return true;
  } catch (err) {
    notify(err?.message || failMessage, { tone: 'error' });
    return false;
  }
}

/**
 * Delete a note at once, with Undo in the toast — the same as Archive.
 *
 * Delete is a soft delete (contract C4): the note waits in Recently deleted
 * for 30 days with its history. Because it can be undone, it no longer asks
 * first (review 2026-11-18 #8, reversing decision D1's "Cancel focused"
 * confirm; suite rule: an action that can be undone acts at once and offers
 * Undo; only one that cannot asks). "Delete forever" in Recently deleted is
 * the one that still asks.
 *
 * `deleteNote(id, { onDeleted })`: `onDeleted` runs once the server has the
 * delete and before navigating home — the editor uses it to stand down its
 * unmount flush, which would otherwise fire `updateNote` at a deleted row.
 * Returns true when the note was deleted.
 */
export function useDeleteNote() {
  const navigate = useNavigate();
  const { notify, dismiss } = useToast();

  return useCallback(async (noteId, { onDeleted } = {}) => {
    if (!noteId) return false;
    let success = false;
    try {
      success = await useNoteStore.getState().deleteNote(noteId);
    } catch (err) {
      console.error('Error deleting note:', err);
    }
    if (!success) {
      notify(useNoteStore.getState().selectedError || 'Could not delete the note.', { tone: 'error' });
      return false;
    }
    onDeleted?.();
    navigate('/');
    const queued = useNoteStore.getState().queuedDelete;
    if (queued && String(queued.id) === String(noteId)) {
      // Not sent yet: it waits on this device. Undo takes it back off the queue.
      let waitingId = null;
      waitingId = notify('Deleted on this device. It will be sent when NoteGeek can be reached.', {
        tone: 'info',
        duration: 10000,
        action: (
          <UndoButton
            onClick={async () => {
              if (waitingId != null) dismiss?.(waitingId);
              if (await undoQueued(queued.seq)) useNoteStore.getState().refreshLists?.();
              else restoreDeletedNote(noteId, notify, { failMessage: 'Could not restore it. It is in Recently deleted.' });
            }}
          />
        ),
      });
      return true;
    }
    // The toast outlives the page it was raised on, so Undo calls the API
    // directly rather than anything of the caller's.
    let toastId = null;
    toastId = notify('Note deleted', {
      tone: 'success',
      duration: 10000,
      action: (
        <UndoButton
          onClick={() => {
            if (toastId != null) dismiss?.(toastId);
            restoreDeletedNote(noteId, notify, { failMessage: 'Could not restore it. It is in Recently deleted.' });
          }}
        />
      ),
    });
    return true;
  }, [navigate, notify, dismiss]);
}

export default useDeleteNote;

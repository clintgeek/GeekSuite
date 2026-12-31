import { useState } from 'react';
import { useToast } from '@geeksuite/ui';
import { changeWaiting, dropWaiting, getView, putBackWaiting, waitingEntry } from '../../offline/foodQueue.js';
import { offerPutBack } from '../FoodSearch/undoToast.jsx';
import { friendlyDay } from '../../utils/plainWords.js';

/**
 * Changing or removing food that is still on the phone. Everything here works
 * with no signal: the change is to what will be sent, a removal means it never
 * is, and Undo puts the very same entry back.
 *
 * It can go out while its sheet is open; then the change or the removal is of
 * the logged row, and `reload` brings that in.
 */
export function useWaitingEdits({ day, today, reload }) {
  const toast = useToast();
  const [entry, setEntry] = useState(null);

  const open = (id) => setEntry(getView().entries.find((e) => e.id === id) || null);

  const save = async (id, patch) => {
    const stillHere = Boolean(waitingEntry(id));
    if (!(await changeWaiting(id, patch))) throw new Error('It is gone');
    setEntry(null);
    if (!stillHere) reload?.();
    const moved = patch.log_date && patch.log_date !== day;
    const where = moved && friendlyDay(patch.log_date, today);
    toast.notify(moved ? `Moved to ${['Today', 'Yesterday'].includes(where) ? where.toLowerCase() : where}` : 'Changed', { tone: 'success' });
  };

  const remove = async (id, name) => {
    const kept = waitingEntry(id);
    const { failed } = await dropWaiting([id]);
    if (failed.length) throw new Error('Not removed');
    setEntry(null);
    if (kept) offerPutBack(toast, `Removed ${name}`, async () => { if (!(await putBackWaiting(kept))) throw new Error('Not put back'); });
    else { reload?.(); toast.notify(`Removed ${name}`, { tone: 'info' }); }
  };

  return { entry, open, close: () => setEntry(null), save, remove };
}

export default useWaitingEdits;

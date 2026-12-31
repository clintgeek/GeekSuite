import { useRef, useState } from 'react';
import { useToast } from '@geeksuite/ui';
import { fitnessGeekService } from '../../services/fitnessGeekService.js';
import { offerPutBack } from '../FoodSearch/undoToast.jsx';
import { mealOnDayShort } from '../FoodLog/dayWords.js';
import { errorMessage } from '../../utils/errorMessage.js';
import { mealWord } from '../../utils/plainWords.js';
import { rowToRestore } from './restoreRow.js';

/**
 * Acting on a whole logged meal (one `meal_log_id`): remove it, or move it to
 * another meal or day. Each is one gateway call that is safe to send twice,
 * and each ends with an Undo. Undoing a removal puts the rows back one at a
 * time through `/logs/restore`, which keeps their ids, so trying again never
 * logs anything twice.
 *
 * @param {object} p
 * @param {string} p.day          the day on screen (YYYY-MM-DD)
 * @param {string} p.today
 * @param {Function} p.reloadFood re-reads the food of the day on screen
 * @param {Function} [p.onChanged] (logId) for each row that left its place
 */
export function useMealLogActions({ day, today, reloadFood, onChanged }) {
  const toast = useToast();
  const { notify } = toast;
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState(null);
  const inFlight = useRef(false);
  // An Undo can be tapped after the day on screen has changed: re-read that
  // one, not the day the toast was made on.
  const reloadRef = useRef(reloadFood);
  reloadRef.current = reloadFood;
  const reload = () => reloadRef.current?.();

  // One group action at a time. A failure re-reads the day too: the answer
  // may have been lost after the server did the work.
  const act = async (failed, fn) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    try {
      await fn();
    } catch (error) {
      console.error(failed, error);
      notify(errorMessage(error, failed), { tone: 'error' });
      await reload();
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  const remove = (group) => act('Couldn’t remove that. Try again.', async () => {
    const rows = await fitnessGeekService.removeMealLog(group.mealLogId);
    rows.forEach((row) => onChanged?.(row.id));
    await reload();
    if (!rows.length) {
      notify('Those foods were already removed', { tone: 'info' });
      return;
    }
    offerPutBack(toast, `Removed ${group.name || `${rows.length} foods`}`, async () => {
      try {
        // In turn: each one adds the day up again.
        for (const row of rows) await fitnessGeekService.restoreLog(rowToRestore(row), []);
      } finally {
        await reload();
      }
    });
  });

  /** @param {{date?: string, mealType?: string}} to what changes; the rest stays */
  const move = (group, to) => act('Couldn’t move that. Try again.', async () => {
    const from = { date: day, mealType: group.mealType };
    const next = { ...from, ...to };
    await fitnessGeekService.moveMealLog(group.mealLogId, next);
    setPicking(null);
    group.logs.forEach((log) => onChanged?.(log.id || log._id));
    await reload();
    const meal = mealWord(next.mealType);
    const where = next.date === from.date ? meal : mealOnDayShort(meal, next.date, today);
    offerPutBack(toast, `Moved to ${where}`, async () => {
      await fitnessGeekService.moveMealLog(group.mealLogId, from);
      await reload();
    });
  });

  return { busy, remove, move, picking, pickDay: setPicking, closePicker: () => setPicking(null) };
}

export default useMealLogActions;

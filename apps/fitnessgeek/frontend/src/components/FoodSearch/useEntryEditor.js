import { useCallback, useMemo, useRef } from 'react';
import { useToast } from '@geeksuite/ui';
import { fitnessGeekService } from '../../services/fitnessGeekService.js';
import { foodService } from '../../services/foodService.js';
import { displayName, entryFromLogged } from './entries.js';
import { newIdempotencyKey } from './idempotency.js';
import { refreshDay, watchEstimates } from './estimateReview.js';
import { offerPutBack } from './undoToast.jsx';

/** Write what it really was, the way that kind of thing is always written. */
async function logInstead(entry, { text, food, key }) {
  const { mealType, date } = entry;
  if (text) {
    const result = await foodService.describe(text, { date, mealType, idempotencyKey: key });
    watchEstimates(result?.logged || []);
    return (result?.logged || []).map((row) => entryFromLogged(row, { mealType, date, questions: result.questions }));
  }
  if (food.kind === 'meal' || food.type === 'meal') {
    const response = await fitnessGeekService.addMealToLog(food._id || food.id, date, mealType, food.requestedQuantity, { clientId: key });
    return (response?.data?.logs || []).map((log) => entryFromLog(log, { mealType, date }));
  }
  const servings = Number(food.requestedQuantity) > 0 ? Math.max(0.1, Number(food.requestedQuantity)) : 1;
  const response = await fitnessGeekService.addFoodToLog({
    food_item: food, meal_type: mealType, servings, log_date: date, nutrition: food.nutrition,
  }, { clientId: key });
  return response?.data ? [entryFromLog({ servings, nutrition: food.nutrition, food_item_id: food, ...response.data }, { mealType, date })] : [];
}

function entryFromLog(log, { mealType, date }) {
  const food = log.food_item_id || {};
  const nutrition = log.nutrition || food.nutrition || {};
  const servings = Number(log.servings) || 1;
  return {
    logId: String(log.id || log._id),
    foodId: food.id || food._id || null,
    name: food.name,
    nutrition,
    servings,
    calories: Math.round((Number(nutrition.calories_per_serving) || 0) * servings),
    mealType,
    date,
    range: null,
    estimated: false,
  };
}

/** One picked food or meal in place of one entry. */
const pickOf = (entry, food) => JSON.stringify([entry.logId, food.kind || food.type || 'food', food._id || food.id || [food.name, food.brand], food.requestedQuantity ?? null]);

/**
 * What the entry editor does when it says "Log this instead", for every
 * screen that opens it: Today's rows, the "Just added" strip, the composer's
 * result.
 *
 * The new food is written FIRST; only once it is in does it take the old
 * entry's place (same day, meal and spot in the list), so a failure leaves
 * the entry she had. One toast, one Undo, and Undo puts that same entry back.
 *
 * @param {{onSwap?: (outIds: string[], entries: object[]) => void}} [options]
 *   hears what left and what came in its place, on the change and on its Undo
 */
export function useEntryEditor({ onSwap } = {}) {
  const { notify, dismiss } = useToast();
  // The id of each pick that hasn't been answered: tapped again after a lost
  // answer, it is the same write. (Typed words bring their own key.)
  const unanswered = useRef(new Map());

  /** @param {object} entry the entry as entries.js shapes it */
  const replace = useCallback(async (entry, instead) => {
    const pick = instead.food ? pickOf(entry, instead.food) : null;
    if (pick && !unanswered.current.has(pick)) unanswered.current.set(pick, newIdempotencyKey());
    const key = pick ? unanswered.current.get(pick) : instead.key;
    const added = (await logInstead(entry, { ...instead, key })).filter((row) => row?.logId);
    unanswered.current.delete(pick);
    if (!added.length) {
      const nothing = new Error('nothing');
      nothing.response = { status: 422 };
      throw nothing;
    }
    const ids = added.map((row) => row.logId);
    let old = null;
    try {
      old = await fitnessGeekService.replaceLog(entry.logId, ids);
    } catch (error) {
      // Refused: take the new ones back out, so trying again starts from the
      // day she had. No answer: it may have been done, and then taking them
      // out would leave her with neither, so both stay and she is told.
      if (error?.response) await Promise.allSettled(ids.map((id) => fitnessGeekService.deleteFoodLog(id)));
      else error.plain = `Added ${displayName(added[0].name)}, but the old one may still be there. Check the list.`;
      // The same words are a new press now, not a retry of this one.
      error.spent = true;
      refreshDay();
      throw error;
    }
    onSwap?.([entry.logId], added.map((row) => ({ ...row, mealType: entry.mealType, date: entry.date })));
    refreshDay();
    const names = added.map((row) => displayName(row.name));
    offerPutBack({ notify, dismiss }, `Changed to ${names.length > 2 ? `${names.length} foods` : names.join(' and ')}`, async () => {
      await fitnessGeekService.restoreLog(old, ids);
      onSwap?.(ids, [entry]);
      refreshDay();
    });
  }, [notify, dismiss, onSwap]);

  const save = useCallback(async (logId, patch) => {
    await fitnessGeekService.updateFoodLog(logId, patch);
    refreshDay();
  }, []);

  return useMemo(() => ({ replace, save }), [replace, save]);
}

export default useEntryEditor;

import { useCallback, useEffect } from 'react';
import { fitnessGeekService } from '../services/fitnessGeekService.js';
import { foodService } from '../services/foodService.js';
import logger from '../utils/logger.js';
import { mealTypeForHour } from '../utils/plainWords.js';
import { forgetRecentLogs } from './useRecentLogs.js';
import { changeWaiting, dropWaiting, isLocalId, logOrKeep } from '../offline/foodQueue.js';
import { knownOffline } from '../offline/unreachable.js';
import { newIdempotencyKey } from '../components/FoodSearch/idempotency.js';
import { onEstimateReviewed, watchEstimates } from '../components/FoodSearch/estimateReview.js';

/**
 * Logging a food, and taking it back.
 *
 * The search box logs on a tap rather than staging-then-committing, which only
 * works if undo is real — so every write returns the log ids it created and
 * `undoLogs` deletes exactly those. Both the Food Log page and the full-page
 * search mount the same box, so this lives here rather than being written
 * twice with two different notions of what "logged" means.
 *
 * `describeMeal` is the other way in, and the one Chef actually asked for: a
 * sentence goes to `POST /logs/describe` and comes back already written. It
 * returns the same `{ok, fail, logIds}` shape as `logItems` precisely so undo
 * and the session ribbon cannot develop two behaviours.
 *
 * THE REFRESH COMES AFTER THE ANSWER. `onChanged` is a page reload — nine
 * calls on Home — and every write used to `await` it before returning, so a
 * tap sat silent for 1–3 s on a phone and a second tap logged it twice
 * (REVIEW_2026-10 B7). Writes now return as soon as the write itself is done;
 * the caller says so, and the reload runs behind it.
 *
 * @param {{date: string, onChanged?: () => Promise<void>|void}} options
 */
export const useFoodLogging = ({ date, onChanged }) => {
  // The Again chips and "Same as yesterday's" are cached for two minutes;
  // any write makes that cache wrong, so it goes with every one of them.
  const refreshLater = useCallback(() => {
    forgetRecentLogs();
    if (!onChanged) return;
    Promise.resolve()
      .then(() => onChanged())
      .catch((err) => logger.warn('Refresh after a food write failed:', err?.message));
  }, [onChanged]);

  // The server changed a guess after answering: the day on screen is stale.
  useEffect(() => onEstimateReviewed({ refresh: refreshLater }), [refreshLater]);

  /**
   * @param {object[]} items   foods carrying a `servings` count
   * @param {string} mealType
   * @returns {Promise<{ok, fail, logIds: string[], perItem: string[][]}>}
   *          `logIds` is every id written, flat, which is what undo needs.
   *          `perItem` is the same ids grouped by the item that produced them,
   *          because one saved meal expands into several logs and anything
   *          pairing items to ids by index would mis-attribute the rest.
   *          `errors` is each failed item's reason, for `errorMessage()`.
   *          `waiting` is how many are on the phone, waiting to be sent; they
   *          count as `ok`, and their ids work with everything below.
   */
  const logItems = useCallback(async (items, mealType = 'snack') => {
    if (!items?.length) return { ok: 0, fail: 0, waiting: 0, logIds: [], perItem: [], errors: [] };

    const settled = await Promise.allSettled(
      items.map(async (item) => {
        // Everything the write needs is fixed here, at the tap, with the id
        // that makes it safe to send twice: with no signal it waits on the
        // phone and goes later exactly as it was (offline/foodQueue.js), and
        // its one `waiting_…` id stands in for the log ids until then.
        const clientId = newIdempotencyKey();
        // "Same as Chef's dinner" (L7): the gateway's household copy path
        // copies that member's meal into this person's log, on this day and
        // into this meal, and answers with the new rows — so Undo removes
        // exactly the copies.
        if (item?.type === 'household-meal') {
          return logOrKeep({
            op: 'copyMeal',
            clientId,
            vars: { fromDate: item.fromDate || date, date, fromMealType: item.fromMealType || mealType, mealType, fromUserId: item.fromUserId },
            show: { date, mealType, servings: 1, item },
          });
        }
        // A saved meal expands into several logs. Those ids used to be
        // dropped on the floor — `addMealToLog` has always returned them — so
        // logging a meal produced nothing to undo and the toast quietly came
        // up without its button. Undo only means something if it covers
        // everything that was written.
        if (item?.type === 'meal' && (item._id || item.id)) {
          return logOrKeep({
            op: 'logMeal',
            clientId,
            vars: { mealId: item._id || item.id, date, mealType, portion: item.portion },
            show: { date, mealType, servings: Number(item.portion) || 1, item },
          });
        }

        const given = Number(item.servings);
        const servings = Number.isFinite(given) && given > 0 ? Math.max(0.1, given) : 1;
        return logOrKeep({
          op: 'addFood',
          clientId,
          vars: { food_item: item, meal_type: mealType, servings, log_date: date, nutrition: item.nutrition },
          show: { date, mealType, servings, item },
        });
      })
    );

    let ok = 0;
    let fail = 0;
    let waiting = 0;
    const perItem = [];
    const errors = [];
    for (const result of settled) {
      if (result.status === 'fulfilled') {
        ok += 1;
        perItem.push(result.value.ids);
        if (result.value.queued) waiting += 1;
      } else {
        fail += 1;
        perItem.push([]);
        errors.push(result.reason);
        logger.error('Failed to log food:', result.reason?.message);
      }
    }

    // One refresh for the batch, not one per item — and not awaited.
    // What waits is drawn from the phone; there is nothing new to read.
    if (ok > waiting) refreshLater();
    else if (waiting) forgetRecentLogs();

    return { ok, fail, waiting, logIds: perItem.flat(), perItem, errors };
  }, [date, refreshLater]);

  /**
   * Delete exactly these logs. Says which went and which didn't: `allSettled`
   * used to swallow every rejection, so a failed undo looked like a working
   * one and the row was still there on the next refresh (B8).
   *
   * @returns {Promise<{deleted: string[], failed: string[]}>}
   */
  const undoLogs = useCallback(async (logIds) => {
    if (!logIds?.length) return { deleted: [], failed: [] };
    const stored = logIds.filter((id) => !isLocalId(id));
    // Still on the phone: dropped, never sent (or deleted, if it just went).
    const { deleted, failed } = await dropWaiting(logIds.filter(isLocalId));
    const settled = await Promise.allSettled(stored.map((id) => fitnessGeekService.deleteFoodLog(id)));
    settled.forEach((result, i) => {
      if (result.status === 'fulfilled') deleted.push(stored[i]);
      else {
        failed.push(stored[i]);
        logger.error('Failed to undo a food log:', result.reason?.message);
      }
    });
    if (deleted.some((id) => !isLocalId(id)) || (deleted.length && !knownOffline())) refreshLater();
    else forgetRecentLogs();
    return { deleted, failed };
  }, [refreshLater]);

  /**
   * Describe a meal; the backend writes it.
   *
   * Returns the same `{ok, fail, logIds}` shape `logItems` does, so the box
   * can treat a described meal and a tapped row identically for undo and for
   * the session ribbon — plus `logged`/`skipped` for what to actually say.
   *
   * A described meal can partially succeed: the sanity rails reject an entry
   * whose numbers are nonsense while its neighbours on the same line write
   * fine. That is reported, not hidden, or the log quietly disagrees with what
   * he told it.
   *
   * `idempotencyKey` is one per press of Log it (C2). A describe that times
   * out here can still finish on the server; sending the same key again on
   * the retry gets that first answer back instead of a second copy.
   */
  const describeMeal = useCallback(async (text, { mealType, idempotencyKey, date: onDay, signal } = {}) => {
    // `onDay` is the day the person confirmed when the text named one
    // ("last night" → yesterday). Otherwise the day on screen.
    const target = onDay || date;
    const { queued, ids, answer: result } = await logOrKeep({
      op: 'describe',
      clientId: idempotencyKey || newIdempotencyKey(),
      vars: {
        text,
        date: target,
        // The server runs UTC and cannot guess which meal 8pm is.
        hour: new Date().getHours(),
        // …and when the person already picked the meal, it doesn't have to.
        mealType,
      },
      show: { date: target, mealType: mealType || mealTypeForHour(new Date().getHours()), words: text },
      signal
    });
    // Kept on the phone: there is an id to undo it by, and no answer yet.
    if (queued) {
      forgetRecentLogs();
      return { ok: 1, fail: 0, waiting: 1, logIds: ids, logged: [], skipped: [], questions: [], totalCalories: 0, dayHint: null, dayWords: [] };
    }

    const logged = result?.logged || [];
    const skipped = result?.skipped || [];
    const logIds = result?.logIds || [];

    if (logged.length > 0) refreshLater();
    watchEstimates(logged);

    return {
      ok: logged.length,
      fail: skipped.length,
      logIds,
      logged,
      skipped,
      questions: result?.questions || [],
      totalCalories: result?.totalCalories ?? 0,
      // What the server heard as a day (Phase 3.17). It never moves the date
      // itself; the composer compares it with the day it sent.
      dayHint: result?.dayHint ?? null,
      dayWords: result?.dayWords || []
    };
  }, [date, refreshLater]);

  /**
   * Re-scale one already-written log to a different calorie total.
   *
   * This is what answering the portion question does. The macros move with the
   * calories rather than staying put, because a bigger plate of the same dish
   * has proportionally more of everything — keeping 34g of fat while doubling
   * the calories would describe a food that does not exist, and the sanity
   * rails would be right to object to it.
   *
   * The log is patched, not rewritten: `FoodLogUpdateInput` is a partial, so
   * only `nutrition` moves and meal, date and servings stay as logged.
   */
  const adjustLogCalories = useCallback(async (logId, nutrition, servings, targetCalories) => {
    const per = Number(nutrition?.calories_per_serving) || 0;
    const count = Number(servings) || 1;
    const current = per * count;
    if (!logId || !Number.isFinite(targetCalories) || targetCalories <= 0 || current <= 0) return false;

    const factor = targetCalories / current;
    const scaled = Object.fromEntries(
      Object.entries(nutrition || {}).map(([key, value]) => [
        key,
        typeof value === 'number' && Number.isFinite(value)
          ? Math.round(value * factor * 10) / 10
          : value
      ])
    );

    await fitnessGeekService.updateFoodLog(logId, { nutrition: scaled });
    refreshLater();
    return true;
  }, [refreshLater]);

  /**
   * A partial edit of one log ("Make it 2", moving it to another day). The
   * patch goes out as `FoodLogUpdateInput`, so only what is sent is written.
   */
  const updateLog = useCallback(async (logId, patch) => {
    if (!logId || !patch) return false;
    if (isLocalId(logId)) {
      const changed = await changeWaiting(logId, patch);
      if (!knownOffline()) refreshLater();
      return changed;
    }
    await fitnessGeekService.updateFoodLog(logId, patch);
    refreshLater();
    return true;
  }, [refreshLater]);

  /** The "Can't find it? Create …" escape hatch. */
  const createFood = useCallback(async (payload) => {
    const created = await foodService.create(payload);
    return created?.data || created;
  }, []);

  return { logItems, undoLogs, describeMeal, adjustLogCalories, updateLog, createFood };
};

export default useFoodLogging;

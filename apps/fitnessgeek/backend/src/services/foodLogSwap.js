import FoodItem from '../models/FoodItem.js';
import FoodLog from '../models/FoodLog.js';
import DailySummary from '../models/DailySummary.js';
import { householdMemberIds, foodReadableFilter } from './householdAccess.js';
import foodCorrections from '@geeksuite/schemas/fitnessgeek/foodCorrections';

/**
 * "It was something else": one logged entry gives its place to others, and
 * Undo gives it back.
 *
 * The new entries are written first, the way any entry is (a description, a
 * picked food, a saved meal), so a failure there leaves the day as it was.
 * This only moves them to where the old one stood — same day, same meal, same
 * place in the list, which is ordered by `created_at` — and takes the old one
 * out. What it took out goes back to the caller whole, so Undo is a write of
 * the same row and not an approximation of it.
 */

const ROW_ID = /^[0-9a-f]{24}$/i;
export const isRowId = (id) => typeof id === 'string' && ROW_ID.test(id);
export const areRowIds = (ids) => Array.isArray(ids) && ids.length > 0 && ids.length <= 50 && ids.every(isRowId);

const KEPT = ['_id', 'food_item_id', 'log_date', 'meal_type', 'servings', 'notes', 'estimated', 'nutrition', 'client_id', 'meal_log_id', 'created_at'];
const kept = (row) => Object.fromEntries(KEPT.filter((key) => row?.[key] !== undefined).map((key) => [key, row[key]]));

const refreshDays = async (userId, dates) => {
  const days = new Map(dates.filter(Boolean).map((d) => [new Date(d).toISOString().slice(0, 10), d]));
  for (const date of days.values()) await DailySummary.updateFromLogs(userId, date);
};

/** @returns {Promise<object|null>} the row taken out, or null when either side isn't there */
export async function replaceLog(userId, id, withIds) {
  const old = await FoodLog.findOne({ _id: id, user_id: userId }).lean();
  const added = await FoodLog.find({ _id: { $in: withIds }, user_id: userId }).lean();
  if (!old || added.length !== new Set(withIds).size || withIds.includes(id)) return null;

  await FoodLog.updateMany(
    { _id: { $in: withIds }, user_id: userId },
    { $set: { log_date: old.log_date, meal_type: old.meal_type, created_at: old.created_at } },
    // `created_at` is immutable to every other write.
    { overwriteImmutable: true }
  );
  await FoodLog.deleteOne({ _id: id, user_id: userId });
  await refreshDays(userId, [old.log_date, ...added.map((row) => row.log_date)]);
  return kept(old);
}

/**
 * What each of these entries' foods would log at if they were logged again:
 * an entry's own number, unless it repeats one this person has corrected
 * since. It is what a meal saved from them will log, so the dialog shows it.
 * @returns {Promise<Object<string, object>>} log id -> per-serving nutrition
 */
export async function numbersNow(userId, ids) {
  const logs = await FoodLog.find({ _id: { $in: ids }, user_id: userId }).populate('food_item_id').lean();
  const withFood = logs.filter((log) => log.food_item_id?._id);
  const versions = await foodCorrections.versionsFor(FoodItem, userId, withFood.map((log) => log.food_item_id._id));
  return Object.fromEntries(withFood.map((log) => [String(log._id), foodCorrections.mealItemNutrition(log, versions)]));
}

/**
 * Put a row back and take out the ones that stood in for it. Asking twice is
 * the same as asking once.
 * @returns {Promise<boolean>} false when the food isn't one this person can log
 */
export async function restoreLog(userId, log, removeIds) {
  const members = await householdMemberIds(userId);
  const food = await FoodItem.findOne({ $and: [{ _id: log.food_item_id }, foodReadableFilter(userId, members)] }).lean();
  if (!food) return false;

  if (!await FoodLog.findOne({ _id: log._id, user_id: userId }).lean()) {
    try {
      await new FoodLog({ ...kept(log), user_id: userId }).save();
    } catch (error) {
      // Two copies of this Undo at once, or the write that first made the row
      // was sent again and has already put it back. Either way it is there.
      const back = error?.code === 11000 && await FoodLog.exists({
        user_id: userId,
        $or: [{ _id: log._id }, ...(typeof log.client_id === 'string' ? [{ client_id: log.client_id }] : [])]
      });
      if (!back) throw error;
    }
  }
  const removed = await FoodLog.find({ _id: { $in: removeIds }, user_id: userId }).lean();
  await FoodLog.deleteMany({ _id: { $in: removeIds }, user_id: userId });
  await refreshDays(userId, [new Date(log.log_date), ...removed.map((row) => row.log_date)]);
  return true;
}

/**
 * Corrections that stick: which number a food logs at, for this person.
 *
 * Two writers log foods (the gateway, and fitnessgeek's describe path), so the
 * rule lives here once.
 *
 * WHERE A CORRECTION IS KEPT
 *   - A food the person OWNS (`user_id` is theirs) is corrected in place.
 *   - Any other food (global catalog, a household member's) is left alone, and
 *     the person gets their own private copy of it: an ordinary custom food
 *     whose `version_of` points at the original. It shows in My foods, where
 *     it can be edited, or deleted to go back to the original's number. Saved
 *     meals, favourites and old entries keep pointing at the original; the
 *     copy only decides the numbers, at the moment something is logged.
 *
 * WHICH SNAPSHOTS IT REPLACES
 * An entry, a copied day and a saved-meal item each carry their own nutrition.
 * Most carry it because it is what the food said then; some because a person
 * changed that one entry on purpose. `corrected_from` lists the calories per
 * serving that were replaced, so the first kind can be brought up to date and
 * the second is left as it was.
 */

const NUTRITION_KEYS = Object.freeze([
  'calories_per_serving', 'protein_grams', 'carbs_grams', 'fat_grams',
  'fiber_grams', 'sugar_grams', 'sodium_mg',
]);

/** How many replaced numbers a food remembers. */
const CORRECTED_FROM_LIMIT = 10;

/** Calories per serving to a tenth, so a float's tail is not a change. */
const perServing = (nutrition) =>
  Math.round((Number(nutrition?.calories_per_serving) || 0) * 10) / 10;

/** Does this snapshot say anything? (An absent one hydrates as an empty object.) */
const hasNumbers = (nutrition) => nutrition?.calories_per_serving != null;

/** The seven nutrition keys as a plain object; null ("not known") stays null. */
const plainNutrition = (nutrition) =>
  Object.fromEntries(NUTRITION_KEYS.map((k) => [k, nutrition?.[k] === null ? null : Number(nutrition?.[k]) || 0]));

/** Same seven numbers, to a tenth? null and 0 are different answers. */
const sameNutrition = (a, b) => NUTRITION_KEYS.every((k) => {
  const [x, y] = [plainNutrition(a)[k], plainNutrition(b)[k]];
  return x === null || y === null ? x === y : Math.round(x * 10) === Math.round(y * 10);
});

/**
 * The numbers to log `food` at, given the snapshot that came with it: the
 * food's own when there is no snapshot or it repeats a replaced number,
 * otherwise the snapshot.
 */
const currentNutrition = (food, snapshot) => {
  if (!hasNumbers(snapshot)) return food?.nutrition;
  const replaced = (food?.corrected_from || []).some((c) => Math.round(c * 10) === Math.round(perServing(snapshot) * 10));
  return replaced ? food.nutrition : snapshot;
};

/** `corrected_from` after a correction that replaced these nutritions. */
const correctedFrom = (food, ...replaced) =>
  [...new Set([...(food?.corrected_from || []), ...replaced.filter(hasNumbers).map(perServing)])].slice(-CORRECTED_FROM_LIMIT);

/**
 * This person's own versions of the given foods, as original id -> version.
 *
 * @param {import('mongoose').Model} Model the caller's FoodItem model
 * @param {string} userId
 * @param {Array} [foodIds] omit for all of them
 * @returns {Promise<Map<string, object>>}
 */
async function versionsFor(Model, userId, foodIds) {
  if (!userId || (foodIds && foodIds.length === 0)) return new Map();
  const rows = await Model.find({
    user_id: String(userId),
    is_deleted: false,
    version_of: foodIds ? { $in: foodIds } : { $type: 'objectId' },
  }).lean();
  return new Map((rows || []).filter((r) => r?.version_of).map((r) => [String(r.version_of), r]));
}

/** What one serving of a saved-meal item (food populated) logs at for the holder of `versions`. */
const mealItemNutrition = (item, versions) => {
  const food = item.food_item_id;
  return currentNutrition(versions.get(String(food._id)) || food, item.nutrition);
};

module.exports = {
  NUTRITION_KEYS,
  perServing,
  hasNumbers,
  plainNutrition,
  sameNutrition,
  currentNutrition,
  correctedFrom,
  versionsFor,
  mealItemNutrition,
};

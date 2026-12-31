const NUTRITION = ['calories_per_serving', 'protein_grams', 'carbs_grams', 'fat_grams', 'fiber_grams', 'sugar_grams', 'sodium_mg'];
const KEPT = ['log_date', 'meal_type', 'servings', 'notes', 'estimated', 'meal_log_id', 'created_at'];

/**
 * A removed row as `/logs/restore` takes it: the same id, numbers, place in
 * the list and logged meal. A nutrition value of null is "not known" and is
 * kept; any other field with no value is left out.
 */
export function rowToRestore(log) {
  const food = log.food_item_id || log.food_item;
  return {
    _id: log.id || log._id,
    food_item_id: food?.id || food?._id,
    ...Object.fromEntries(KEPT.filter((key) => log[key] != null).map((key) => [key, log[key]])),
    nutrition: Object.fromEntries(NUTRITION.filter((key) => log.nutrition?.[key] !== undefined).map((key) => [key, log.nutrition[key]])),
  };
}

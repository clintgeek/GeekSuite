/**
 * What a waiting entry looks like in the day's list: rows shaped like the
 * server's, so Today draws, adds up and groups them the same way.
 *
 * `waiting: true` marks them; `waiting_id` is the entry they belong to, which
 * is the id Undo, "Make it 2" and the edit sheet use. A saved meal's rows
 * share a `meal_log_id`, like the real ones.
 */
export const LOCAL_PREFIX = 'waiting_';
export const isLocalId = (id) => String(id ?? '').startsWith(LOCAL_PREFIX);
export const localIdOf = (clientId) => `${LOCAL_PREFIX}${clientId}`;
export const clientIdOf = (localId) => String(localId).slice(LOCAL_PREFIX.length);

const foodOf = (item) => ({
  id: item?.id || item?._id || null,
  name: item?.name || '',
  brand: item?.brand ?? null,
  serving_size: item?.serving_size ?? item?.serving?.size ?? null,
  serving_unit: item?.serving_unit ?? item?.serving?.unit ?? null,
});

const round = (n) => Math.round(n * 1000) / 1000;

/**
 * @param {{op, item, words, date, mealType, servings, clientId}} what
 * @returns {object[]}
 */
export function rowsFor({ op, item, words, date, mealType, servings = 1, clientId }) {
  const waitingId = localIdOf(clientId);
  const base = { log_date: date, meal_type: mealType, notes: null, meal_log_id: null, waiting: true, waiting_id: waitingId };
  if (op === 'describe') {
    // No calories: nobody has worked them out yet.
    return [{ ...base, id: waitingId, servings: 1, nutrition: null, described: true, food_item_id: { id: null, name: words } }];
  }
  const parts = op === 'logMeal' ? (item?.food_items || []).filter((p) => p?.food_item_id || p?.food_item) : [];
  if (parts.length) {
    return parts.map((part, i) => {
      const food = part.food_item_id || part.food_item;
      return {
        ...base,
        id: `${waitingId}:${i}`,
        servings: round((Number(part.servings) || 1) * servings),
        nutrition: part.nutrition || food.nutrition || null,
        notes: `Added from meal: ${item.name}`,
        meal_log_id: waitingId,
        food_item_id: foodOf(food),
      };
    });
  }
  return [{ ...base, id: waitingId, servings, nutrition: item?.nutrition || item?.totalNutrition || null, food_item_id: foodOf(item) }];
}

/** The same rows after the entry's amount, meal or day changed. */
export function changeRows(rows, { factor = 1, mealType, date }) {
  return rows.map((row) => ({
    ...row,
    servings: round(row.servings * factor),
    ...(mealType ? { meal_type: mealType } : {}),
    ...(date ? { log_date: date } : {}),
  }));
}

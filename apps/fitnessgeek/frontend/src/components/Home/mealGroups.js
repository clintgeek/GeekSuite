import { MEAL_ORDER } from '../../theme/theme.jsx';

/** The day's rows by meal; an unknown meal type counts as a snack. */
export function logsByMeal(logs = []) {
  const groups = Object.fromEntries(MEAL_ORDER.map((m) => [m, []]));
  for (const log of logs) {
    (groups[log?.meal_type] || groups.snack).push(log);
  }
  return groups;
}

// "Added from meal: <name>", perhaps of a copy, perhaps with what the
// background check later changed.
const SAVED_MEAL_NOTE = /^(?:\(Copied\) )*Added from meal: (.+?)(?: · Adjusted .*)?$/;
const savedMealName = (log) => SAVED_MEAL_NOTE.exec(String(log?.notes || '').trim())?.[1] || null;

/**
 * A meal's rows, in order, with the rows of one logging of a meal
 * (`meal_log_id`) gathered where the first of them sits. A run with no
 * `mealLogId` is one row on its own: everything logged by itself, and a lone
 * survivor of a logged meal. The name is the saved meal's only when every row
 * says the same one; a copy of loose foods has none.
 *
 * @returns {{ key: string, mealLogId: string|null, mealType: string, name: string|null, logs: object[] }[]}
 */
export function mealRuns(logs = []) {
  const together = new Map();
  for (const log of logs) {
    if (!log?.meal_log_id) continue;
    if (!together.has(log.meal_log_id)) together.set(log.meal_log_id, []);
    together.get(log.meal_log_id).push(log);
  }
  const runs = [];
  logs.forEach((log, i) => {
    const rows = together.get(log?.meal_log_id);
    if (!rows || rows.length < 2) {
      runs.push({ key: String(log?.id || log?._id || i), mealLogId: null, mealType: log?.meal_type, name: null, logs: [log] });
      return;
    }
    if (rows[0] !== log) return;
    const names = new Set(rows.map(savedMealName));
    runs.push({
      key: log.meal_log_id,
      mealLogId: log.meal_log_id,
      mealType: log.meal_type,
      name: names.size === 1 ? [...names][0] : null,
      logs: rows,
    });
  });
  return runs;
}

import { recall } from './device.js';
import { FAVORITES_KEY, RECENT_KEY } from './listKeys.js';

const LIMIT = 15;

/**
 * "egg", looked up in what is saved on this phone: her saved meals, what she
 * logged lately (with the numbers it was logged with), her favorites. Every
 * word typed has to be in the name.
 */
export async function searchSaved(text) {
  const words = String(text || '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const matches = (item) => {
    const name = `${item?.name || ''} ${item?.brand || ''}`.toLowerCase();
    return words.every((word) => name.includes(word));
  };
  const [recent, favorites] = await Promise.all([recall(RECENT_KEY), recall(FAVORITES_KEY)]);
  const found = new Map();
  const add = (item) => {
    const id = item.id || item._id;
    if (id && matches(item) && !found.has(id)) found.set(id, item);
  };
  for (const meal of recent?.value?.meals || []) add({ ...meal, kind: 'meal', type: 'meal' });
  const logs = [...(recent?.value?.logs || [])].sort((a, b) => String(b.log_date).localeCompare(String(a.log_date)));
  for (const log of logs) {
    const food = log.food_item_id || log.food_item;
    if (food && typeof food === 'object') add({ ...food, nutrition: log.nutrition || food.nutrition });
  }
  (favorites?.value || []).forEach(add);
  return [...found.values()].slice(0, LIMIT);
}

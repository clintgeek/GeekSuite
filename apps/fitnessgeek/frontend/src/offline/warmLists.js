import { loadFavorites } from '../components/FoodSearch/useFavoriteFoods.js';
import { loadRecent } from '../hooks/useRecentLogs.js';
import { device, recall } from './device.js';
import { FAVORITES_KEY, RECENT_KEY } from './listKeys.js';

const STALE_MS = 60 * 60 * 1000;

/**
 * Have the add sheet's lists on the phone before the signal is gone, not only
 * if the sheet happened to be opened. Asked when Today has loaded; does
 * nothing when they were saved in the last hour.
 */
export async function warmLists(date) {
  if (!device()) return;
  const lists = [[RECENT_KEY, () => loadRecent(date)], [FAVORITES_KEY, () => loadFavorites()]];
  await Promise.all(lists.map(async ([key, load]) => {
    const kept = await recall(key);
    if (!kept || Date.now() - kept.savedAt > STALE_MS) await load();
  }));
}

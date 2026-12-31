import { useEffect, useState } from 'react';
import { foodService } from '../../services/foodService.js';
import { onDeviceChange, recall, remember } from '../../offline/device.js';
import { FAVORITES_KEY } from '../../offline/listKeys.js';
import { freshOrSaved } from '../../offline/freshOrSaved.js';

/**
 * The foods this person starred, for the add sheet's "Favorites" chips.
 *
 * The star lives in Edit entry, and until now the only place it showed up
 * again was a small star on a row inside the folded "Your foods" list: you
 * had to know to open it. A favorite is offered on the sheet itself now,
 * whether or not it was eaten lately (the Again chips need two logs in four
 * weeks; a favorite needs one tap on the star).
 *
 * A short module cache, like the Again chips', so opening the sheet three
 * times in a sitting asks once. A failed read is not "no favorites": the list
 * saved on this phone is shown (nothing, when there is none), nothing is
 * cached, and the next open asks again. Starring or un-starring drops the
 * cache (`forgetFavorites`, called by EditLogDialog).
 */
const TTL_MS = 2 * 60 * 1000;
let cached = null; // { at, value }

/** Drop the cache: a star was added or removed. */
export function forgetFavorites() {
  cached = null;
}

onDeviceChange(forgetFavorites);

const usable = (food) => Boolean(food && typeof food === 'object' && (food.id || food._id) && String(food.name || '').trim());

async function read() {
  const answer = await foodService.getFavorites();
  const list = Array.isArray(answer) ? answer : (Array.isArray(answer?.data) ? answer.data : []);
  const value = list.filter(usable);
  cached = { at: Date.now(), value };
  remember(FAVORITES_KEY, value);
  return value;
}

/** @param {(foods: object[]) => void} show may be called twice: the saved list, then the server's. */
export async function loadFavorites(show = () => {}) {
  if (cached && Date.now() - cached.at < TTL_MS) { show(cached.value); return; }
  const outcome = await freshOrSaved({
    read,
    saved: async () => (await recall(FAVORITES_KEY))?.value || null,
    show,
  });
  if (outcome === 'nothing') show([]);
}

/** @returns {object[]} the starred foods; empty while loading or when the read failed. */
export function useFavoriteFoods({ enabled = true } = {}) {
  const [favorites, setFavorites] = useState(() => (cached && Date.now() - cached.at < TTL_MS ? cached.value : []));

  useEffect(() => {
    if (!enabled) return undefined;
    let cancelled = false;
    loadFavorites((value) => { if (!cancelled) setFavorites(value); });
    return () => { cancelled = true; };
  }, [enabled]);

  return favorites;
}

export default useFavoriteFoods;

import { useEffect, useState } from 'react';
import { apiService } from '../services/apiService.js';
import { daysBefore, rowDay } from '../utils/experience.js';
import { onDeviceChange, recall, remember } from '../offline/device.js';
import { RECENT_KEY } from '../offline/listKeys.js';
import { freshOrSaved } from '../offline/freshOrSaved.js';
import { dayKey } from '../offline/savedDay.js';

/**
 * The person's own recent logs and saved meals — what the "Again" chips and
 * "Same as yesterday's …" are made of (utils/againChips.js).
 *
 * Four weeks of logs is enough to know a habit and small enough to fetch
 * whole: Chef's heaviest month is ~330 rows. Kept in a short-lived module
 * cache so opening the add sheet three times in a sitting asks once.
 *
 * Also kept on the phone (offline/device.js), so the add sheet has its chips
 * in a shop with no signal, after a cold start.
 */
export const RECENT_DAYS = 28;
const TTL_MS = 2 * 60 * 1000;
const cache = new Map();

const rows = (response) => {
  const data = response?.data ?? response;
  return Array.isArray(data) ? data : [];
};

/** Drop the cache. useFoodLogging calls this after every log, undo and adjust. */
export function forgetRecentLogs() {
  cache.clear();
}

// Somebody else's phone now: not the last person's chips.
onDeviceChange(forgetRecentLogs);

/**
 * A food that has since been deleted can't be logged again (the write fails
 * the catalog check), so it is not offered as a chip or as part of
 * "Same as yesterday's".
 */
const loggable = (log) => {
  const food = log?.food_item_id || log?.food_item;
  return !(food && typeof food === 'object' && food.is_deleted);
};

/** What the server says. Throws unless both halves answered, with what it did get on `partial`. */
async function read(date) {
  const start = daysBefore(date, RECENT_DAYS);
  const [logs, meals] = await Promise.allSettled([
    apiService.get(`/logs?startDate=${start}&endDate=${date}`).then(rows),
    apiService.get('/meals').then(rows),
  ]);
  const value = {
    logs: logs.status === 'fulfilled' ? logs.value.filter(loggable) : null,
    meals: meals.status === 'fulfilled' ? meals.value : null,
  };
  // A failed read is not "no history". Caching it as empty hid the chips for
  // two minutes after every deploy blip; only a clean answer is kept.
  if (!value.logs || !value.meals) throw Object.assign(new Error('Part of the list did not load'), { partial: value });
  cache.set(date, { at: Date.now(), value });
  // Backfilling last week must not replace the newer list.
  recall(RECENT_KEY).then((kept) => {
    if (!kept || (kept.value?.date || '') <= date) remember(RECENT_KEY, { ...value, date });
  });
  return value;
}

/**
 * The list on this phone, up to `date`. The last two days come from the saved
 * days when those are newer: "Same as yesterday's dinner" has to know a
 * dinner logged after the list was last read.
 */
async function saved(date) {
  const list = await recall(RECENT_KEY);
  if (!list) return null;
  let logs = list.value.logs || [];
  for (const day of [daysBefore(date, 1), date]) {
    const kept = await recall(dayKey(day));
    if (kept && kept.savedAt > list.savedAt && Array.isArray(kept.value?.logs)) {
      logs = [...logs.filter((log) => rowDay(log) !== day), ...kept.value.logs.filter(loggable)];
    }
  }
  return { logs: logs.filter((log) => (rowDay(log) || '') <= date), meals: list.value.meals || [] };
}

/** @param {(value: {logs, meals}) => void} show may be called twice: the saved list, then the server's. */
export async function loadRecent(date, show = () => {}) {
  const hit = cache.get(date);
  if (hit && Date.now() - hit.at < TTL_MS) { show(hit.value); return; }
  let partial = null;
  const outcome = await freshOrSaved({
    read: () => read(date).catch((err) => { partial = err.partial || null; throw err; }),
    saved: () => saved(date),
    show,
  });
  if (outcome === 'nothing') show({ logs: partial?.logs || [], meals: partial?.meals || [] });
}

/** @returns {{logs: object[], meals: object[], loading: boolean}} */
export function useRecentLogs(date, { enabled = true } = {}) {
  const [state, setState] = useState({ logs: [], meals: [], loading: Boolean(enabled && date) });

  useEffect(() => {
    if (!enabled || !date) return undefined;
    let cancelled = false;
    setState((prev) => ({ ...prev, loading: true }));
    loadRecent(date, (value) => {
      if (!cancelled) setState({ ...value, loading: false });
    });
    return () => { cancelled = true; };
  }, [date, enabled]);

  return state;
}

export default useRecentLogs;

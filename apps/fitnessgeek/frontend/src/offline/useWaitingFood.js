import { useMemo, useSyncExternalStore } from 'react';
import { caloriesOf, nutritionOf, servingsOf } from '../components/FoodLog/amount.js';
import { netCarbs } from '../utils/ketoMath.js';
import { getView, subscribe } from './foodQueue.js';

/** The queue as it is now: `{ entries, notices, needsSignIn }`. */
export const useFoodQueue = () => useSyncExternalStore(subscribe, getView, getView);

/**
 * The day with its waiting food in it: the rows, and the same rows added to
 * what the server counted, so what is left always agrees with the list.
 *
 * Words nobody has worked out yet add nothing and are counted in
 * `uncounted`, so the page can say so.
 *
 * @param {{logs: object[], data: object, entries: object[], day: string}} p
 */
export function withWaiting({ logs, data, entries, day }) {
  const stored = new Set(logs.map((log) => String(log.id || log._id)));
  const rows = entries
    .filter((e) => e.date === day)
    // Sent, and already read back: the real rows are in the list.
    .filter((e) => !(e.ids || []).some((id) => stored.has(id)))
    .flatMap((e) => e.rows);
  if (!rows.length) return { logs, data, uncounted: 0 };

  const sum = (key) => rows.reduce((total, row) => total + (Number(nutritionOf(row)[key]) || 0) * servingsOf(row), 0);
  const more = (macro, key) => ({ ...macro, current: macro.current + sum(key) });
  return {
    logs: [...logs, ...rows],
    data: {
      ...data,
      calories: { ...data.calories, consumed: data.calories.consumed + rows.reduce((total, row) => total + caloriesOf(row), 0) },
      netCarbs: data.netCarbs + rows.reduce((total, row) => total + netCarbs({ nutrition: nutritionOf(row) }).netCarbs * servingsOf(row), 0),
      macros: {
        protein: more(data.macros.protein, 'protein_grams'),
        carbs: more(data.macros.carbs, 'carbs_grams'),
        fat: more(data.macros.fat, 'fat_grams'),
      },
    },
    uncounted: rows.filter((row) => row.described).length,
  };
}

export function useWaitingFood({ logs, data, day }) {
  const view = useFoodQueue();
  const { entries, notices, needsSignIn } = view;
  const merged = useMemo(() => withWaiting({ logs, data, entries, day }), [logs, data, entries, day]);
  return { ...merged, notices, needsSignIn, waiting: entries.length };
}

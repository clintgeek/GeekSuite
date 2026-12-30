/**
 * Which days Trends > Food counts, and what "on target" means: one rule for
 * the averages, the day cards and "Days on target".
 *
 * A DAY COUNTS ONCE IT IS OVER AND HAS 800 CALORIES LOGGED. Today at 9am with
 * one breakfast, and a day where only a coffee was written down, used to be
 * averaged in as whole days, which pulled every average down: the comforting
 * direction. The report says how many entries a day has but not how many
 * meals, and one described breakfast can be four entries, so calories are the
 * honest test of the two. 800 is under any plan this app will make (1,200).
 */
import { targetsForDate } from '@geeksuite/utils';

export const FULL_DAY_CALORIES = 800;

/** The band for "on target", as shares of the day's own target. */
export const ON_TARGET = Object.freeze({ low: 0.85, high: 1.05 });
export const ON_TARGET_WORDS = 'On target is from 15% under to 5% over that day’s own target. For protein, more is fine: anything from 15% under counts.';
/** The same, when the days' own targets couldn't be read. */
export const ON_TARGET_AVERAGE_WORDS = 'Couldn’t load each day’s own target, so these use your plan’s average day, from 15% under to 5% over. For protein, anything from 15% under counts.';

/** Days on target: the band, except that going over on protein is not a miss. */
export function isOnTarget(metric, amount, target) {
  if (metric === 'protein') return amount / target >= ON_TARGET.low;
  return dayStatus(amount, target)?.label === 'On target';
}

const commas = (n) => Math.round(Number(n) || 0).toLocaleString('en-US');

/**
 * How a day's calories sit against the target. Null without a target.
 * `label` is the band in a word; `text` is what the card says: the fact, as
 * a number ("105 over", "300 under"), or "On target". `over` marks the two
 * over bands, the only ones that get a coloured dot.
 */
export function dayStatus(amount, target) {
  if (!target) return null;
  const share = amount / target;
  const diff = commas(Math.abs(amount - target));
  if (share < ON_TARGET.low) return { label: 'Under', text: `${diff} under`, over: false };
  if (share <= ON_TARGET.high) return { label: 'On target', text: 'On target', over: false };
  if (share <= 1.15) return { label: 'A bit over', text: `${diff} over`, over: true };
  return { label: 'Over', text: `${diff} over`, over: true };
}

/** 'today' (not over yet), 'short' (too little logged) or 'full'. */
export function dayKind(day, today) {
  if (day.date >= today) return 'today';
  return Number(day.calories) >= FULL_DAY_CALORIES ? 'full' : 'short';
}

export const fullDays = (daily, today) => (daily || []).filter((d) => dayKind(d, today) === 'full');

/** The mean of each of `keys` over `days`; a figure no day carries is left out. */
export function averagesOf(days, keys) {
  return keys.flatMap((key) => {
    const values = days.map((d) => d[key]).filter((v) => Number.isFinite(v));
    return values.length ? [[key, values.reduce((a, b) => a + b, 0) / values.length]] : [];
  });
}

const PLAN_KEYS = { calories: 'target_calories', protein: 'protein_g', carbs: 'carbs_g', fat: 'fat_g' };

/**
 * `(ymd, metric) → target`: the plan's own number for that date (its one-day
 * change, or its weekday). Fiber has one flat target. Without the plan, the
 * report's flat targets (the plan's average day) stand in for every day.
 */
export function targetLookup(derived, flat) {
  const planned = Array.isArray(derived?.weekly) && derived.weekly.length === 7;
  return (ymd, metric) => {
    const own = planned && PLAN_KEYS[metric] ? targetsForDate(derived, ymd)?.[PLAN_KEYS[metric]] : flat?.[metric];
    return Number(own) > 0 ? Number(own) : null;
  };
}

/** `[{ metric, hit, of }]` for every metric with a target on some counted day. */
export function daysOnTarget(days, targetFor) {
  return [...Object.keys(PLAN_KEYS), 'fiber'].flatMap((metric) => {
    const graded = days.map((d) => [Number(d[metric]) || 0, targetFor(d.date, metric)]).filter(([, target]) => target);
    return graded.length ? [{ metric, hit: graded.filter(([amount, target]) => isOnTarget(metric, amount, target)).length, of: graded.length }] : [];
  });
}

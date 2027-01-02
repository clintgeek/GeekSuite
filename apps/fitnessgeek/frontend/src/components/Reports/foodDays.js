/**
 * Which days Trends > Food counts, and what "on target" means: one rule for
 * the averages, the day cards and "Days on target" (behind "How close to your
 * target").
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
const ROW_WORDS = {
  protein: 'For protein, more is fine: anything from 15% below counts.',
  net_carbs: 'For net carbs, any amount up to your limit counts.',
};

/**
 * What counts as on target, for the rows on screen: `isOnTarget` in words.
 * `ownTargets` is false when the days' own targets couldn't be read.
 */
export function onTargetWords(metrics, ownTargets = true) {
  return [
    ownTargets
      ? 'A day counts when it’s close to its own target: no more than 15% below it or 5% above.'
      : 'Couldn’t load each day’s own target, so these use your plan’s average day. A day counts when it’s no more than 15% below that or 5% above.',
    ...metrics.map((metric) => ROW_WORDS[metric]).filter(Boolean),
  ].join(' ');
}

/**
 * Days on target: the band, except that going over on protein is not a miss,
 * and keto's net carbs are a limit: anything up to it counts (in the whole
 * grams Today shows).
 */
export function isOnTarget(metric, amount, target) {
  if (metric === 'net_carbs') return Math.round(amount) <= target;
  if (metric === 'protein') return amount / target >= ON_TARGET.low;
  return inBand(amount, target);
}

/** Inside the band for the day. False without a target. */
export function inBand(amount, target) {
  if (!target) return false;
  const share = amount / target;
  return share >= ON_TARGET.low && share <= ON_TARGET.high;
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
 *
 * On keto the carb target is the net-carb limit, so it is net carbs that have
 * a target and total carbs that have none.
 */
export function targetLookup(derived, flat) {
  const planned = Array.isArray(derived?.weekly) && derived.weekly.length === 7;
  const keto = planned && Boolean(derived.rules?.keto);
  return (ymd, metric) => {
    if (metric === (keto ? 'carbs' : 'net_carbs')) return null;
    if (metric === 'net_carbs') {
      const limit = Number(derived.rules.net_carb_limit_g ?? targetsForDate(derived, ymd)?.carbs_g);
      return limit > 0 ? limit : null;
    }
    const own = planned && PLAN_KEYS[metric] ? targetsForDate(derived, ymd)?.[PLAN_KEYS[metric]] : flat?.[metric];
    return Number(own) > 0 ? Number(own) : null;
  };
}

/** `[{ metric, hit, of }]` for every metric with a target on some counted day. */
export function daysOnTarget(days, targetFor) {
  return ['calories', 'protein', 'carbs', 'net_carbs', 'fat', 'fiber'].flatMap((metric) => {
    const graded = days.map((d) => [Number(d[metric]) || 0, targetFor(d.date, metric)]).filter(([, target]) => target);
    return graded.length ? [{ metric, hit: graded.filter(([amount, target]) => isOnTarget(metric, amount, target)).length, of: graded.length }] : [];
  });
}

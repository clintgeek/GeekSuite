/**
 * planMath — the Calorie Wizard's schedule arithmetic, pure so it can be
 * tested directly.
 *
 * Why it moved out of AIGoalPlanner (2026-09-23): Chef chose a Weekender plan
 * and got the same target every day. The arithmetic was right — at 2 lb/week
 * his target sat BELOW the safety floor (80% of BMR), was clamped UP to it,
 * and a Weekender only moves calories to Fri/Sat by cutting other days, which
 * can't go under the floor either. Zero room, so seven equal days. What was
 * wrong was saying nothing, and a second thing the same clamp hid: a plan
 * pinned at the floor can't deliver the rate the user asked for, yet the
 * timeline and the tracker's pace were both built on it.
 */

import { lbToKg, tdeeFromBMR as tdeeFromBmr } from '@geeksuite/utils';

/** 1 lb of body fat ≈ 3,500 kcal, so 1 lb/week ≈ 500 kcal/day. */
export const KCAL_PER_LB_PER_WEEK_DAY = 500;
/** Weekender: Fri and Sat each get up to this much more than the base target. */
export const WEEKENDER_INCREASE = 0.15;
/** No day moves further than this from the base target. */
export const SCHEDULE_CAP = 0.2;
/** The rates the wizard offers, in lb/week. */
export const RATE_OPTIONS = [0.5, 1, 1.5, 2, 2.5];

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** Minimum recommended calories: max(1200, BMR − 20%). */
export const minSafeCalories = (bmr) => Math.max(1200, Math.round(bmr * 0.8));

/**
 * The seven-day schedule for a plan type. Identical arithmetic to the
 * wizard's original inline version.
 *
 * @param {'standard'|'weekender'} planType
 * @param {number} baseTarget the daily target
 * @param {number} minSafe the safety floor
 */
export function computeWeeklySchedule(planType, baseTarget, minSafe) {
  const maxCals = Math.round(baseTarget * (1 + SCHEDULE_CAP));
  const floor = Math.max(minSafe, Math.round(baseTarget * (1 - SCHEDULE_CAP)));

  if (planType === 'weekender') {
    // Extra on Fri/Sat, paid for by the other five days, which can't go
    // under the floor — so the increase is whatever those days can give up.
    const wanted = baseTarget * WEEKENDER_INCREASE * 2;
    const available = Math.max(baseTarget - floor, 0) * 5;
    const increase = Math.min(wanted, available);
    return DAYS.map((day, idx) => {
      const raw = idx === 4 || idx === 5 ? baseTarget + increase / 2 : baseTarget - increase / 5;
      return { day, calories: Math.round(Math.min(maxCals, Math.max(floor, raw))) };
    });
  }
  // 'standard', and anything unknown (an old plan's 'auto').
  return DAYS.map((day) => ({ day, calories: Math.round(baseTarget) }));
}

/**
 * The daily target and the rate it actually delivers.
 *
 * @returns {{ dailyCalories: number, floored: boolean, requestedRate: number,
 *   effectiveRate: number }} `effectiveRate` is lb/week to one decimal; it
 *   equals the requested rate unless the floor clamped the target.
 */
export function planTarget({ tdee, requestedRate, minSafe }) {
  const requested = Number(requestedRate);
  const wanted = tdee - requested * KCAL_PER_LB_PER_WEEK_DAY;
  const floored = wanted < minSafe;
  const dailyCalories = floored ? minSafe : wanted;
  const effectiveRate = floored
    ? Math.max(0, Math.round(((tdee - dailyCalories) / KCAL_PER_LB_PER_WEEK_DAY) * 10) / 10)
    : requested;
  return { dailyCalories: Math.round(dailyCalories), floored, requestedRate: requested, effectiveRate };
}

/** True when a Weekender schedule actually gives Fri/Sat more than other days. */
export const weekenderHasRoom = (schedule) => {
  if (!Array.isArray(schedule) || schedule.length !== 7) return false;
  return schedule[4].calories > schedule[0].calories;
};

/**
 * The fastest offered rate, slower than `currentRate`, at which a Weekender
 * has room — and what that schedule would be. Null if even the slowest has
 * none.
 */
export function weekenderSuggestion({ tdee, minSafe, currentRate }) {
  const slower = RATE_OPTIONS.filter((r) => r < Number(currentRate)).sort((a, b) => b - a);
  for (const rate of slower) {
    const { dailyCalories } = planTarget({ tdee, requestedRate: rate, minSafe });
    const schedule = computeWeeklySchedule('weekender', dailyCalories, minSafe);
    if (weekenderHasRoom(schedule)) {
      return { rate, weekday: schedule[0].calories, weekend: schedule[4].calories };
    }
  }
  return null;
}

/**
 * Measured activity (TRENDS_PLAN D4, Chef agreed 2026-09-23).
 *
 * Instead of a guessed activity multiplier, TDEE = BMR + the mean of Garmin's
 * active kcal over the last 30 days. NOT Garmin's own total burn: that is
 * built on Garmin's weight-only BMR, the same kind of estimate a body scan
 * corrects, and would inflate the target. It errs LOW — Garmin's active kcal
 * leaves out digestion (roughly 10% of intake) — which is the safe direction
 * for a weight-loss target.
 */
export const MEASURED_ACTIVITY = 'measured';
/** Days with Garmin data (of the last 30) before the measured option is offered. */
export const MIN_MEASURED_DAYS = 14;

/** A usable measured-activity mean from getTrends().activeKcal30, or null. */
export function usableMeasuredActivity(activeKcal30) {
  const mean = Number(activeKcal30?.mean);
  const days = Number(activeKcal30?.days);
  if (!Number.isFinite(mean) || mean < 0 || !Number.isFinite(days) || days < MIN_MEASURED_DAYS) return null;
  return { mean: Math.round(mean), days };
}

/**
 * TDEE for a plan: BMR + measured activity when that is the chosen level and
 * a usable mean exists; otherwise the multiplier table (`tdeeFromBMR`), whose
 * unknown-key fallback is sedentary — the smallest, never an inflation.
 */
export function tdeeFor({ bmr, activityLevel, measured, tdeeFromBMR }) {
  if (activityLevel === MEASURED_ACTIVITY && measured && Number(bmr) > 0) {
    return Math.round(Number(bmr) + measured.mean);
  }
  return tdeeFromBMR(bmr, activityLevel);
}

/**
 * The target a saved plan would have at another calories-at-rest figure, from
 * what the plan itself stores: the same activity, the same speed, the same
 * floor. Null when it doesn't hold enough to say.
 */
export function targetAtBmr(nutritionGoal, bmr) {
  const ng = nutritionGoal || {};
  const rest = Number(bmr);
  const rate = Number(ng.weight_change_rate);
  if (!(rest > 0) || ng.weight_change_rate == null || !(rate >= 0) || !ng.activity_level) return null;
  let tdee;
  if (ng.activity_level === MEASURED_ACTIVITY) {
    const stored = ng.calc_inputs?.active_kcal;
    const active = stored != null && Number(stored) >= 0 ? Number(stored) : Number(ng.tdee) - Number(ng.bmr);
    if (!(active >= 0)) return null;
    tdee = Math.round(rest + active);
  } else {
    tdee = tdeeFromBmr(rest, ng.activity_level);
  }
  // A saved rate the safety floor slowed down goes back to the speed that
  // was asked for, as the plan page does.
  const requestedRate = rate > 0 ? (RATE_OPTIONS.find((o) => o >= rate) ?? RATE_OPTIONS[RATE_OPTIONS.length - 1]) : 0;
  return planTarget({ tdee, requestedRate, minSafe: minSafeCalories(rest) }).dailyCalories;
}

/**
 * When a weight change makes a plan worth updating (2026-12-28).
 *
 * The rule is in calories, not pounds: the target would move by 100 or more.
 * A pound is worth 4.5 calories at rest, times the activity level, so 10 lb
 * moves a desk job's target by only 54 and a prompt then would offer about the
 * same number back. 100 is 18 lb mostly sitting, 15 lb active, 12 lb extra
 * active, 22 lb on the watch's figure, and 28 lb for a plan held at its floor
 * of 80% of calories at rest. A plan held at the 1,200 minimum doesn't move
 * at all, so it is never prompted for a number that would come back as 1,200.
 */
export const PLAN_WEIGHT_MOVE_KCAL = 100;
/** With a fresh scan the new target comes from lean mass; the weight must
 * still have really moved before the app says that it has. */
const MIN_WEIGHT_MOVE_LB = 10;

/** The weight a saved plan was worked out from, lb, or null. */
export const planWeightLb = (ng) => [ng?.calc_inputs?.weight_lb, ng?.start_weight].map(Number).find((n) => n > 0) ?? null;

/** Would going from one weight to the other move this plan's target enough to
 * matter? By the weight term of the resting-calories formula (10 per kg). */
export function weightMovesTarget(ng, fromLb, toLb) {
  const planLb = planWeightLb(ng);
  if (!planLb || !(Number(fromLb) > 0) || !(Number(toLb) > 0)) return false;
  const at = (lb) => targetAtBmr(ng, Number(ng.bmr) + 10 * lbToKg(Number(lb) - planLb));
  const from = at(fromLb);
  const to = at(toLb);
  return from !== null && to !== null && Math.abs(to - from) >= PLAN_WEIGHT_MOVE_KCAL;
}

/**
 * Has the person's weight moved far enough from the plan's to update it?
 *
 * A plan made from body scans, with a recent scan to update from, is judged on
 * what that scan makes of it: much of the weight lost is fat, which moves the
 * scan's figure far less than the estimate's.
 *
 * @param {Object} ng the stored nutrition_goal
 * @param {number|null} weightLb the 7-day average (weightTrend `currentAverage`)
 * @param {Object|null} scanBmr the body-composition summary's `bmr`
 */
export function isPlanWeightStale(ng, weightLb, scanBmr = null) {
  if (ng?.bmr_source === 'scan' && scanBmr?.source === 'scan' && Number(scanBmr.bmr) > 0) {
    const planLb = planWeightLb(ng);
    if (!planLb || !(Number(weightLb) > 0) || Math.abs(weightLb - planLb) < MIN_WEIGHT_MOVE_LB) return false;
    const was = targetAtBmr(ng, ng.bmr);
    const now = targetAtBmr(ng, scanBmr.bmr);
    return was !== null && now !== null && Math.abs(now - was) >= PLAN_WEIGHT_MOVE_KCAL;
  }
  return weightMovesTarget(ng, planWeightLb(ng), weightLb);
}

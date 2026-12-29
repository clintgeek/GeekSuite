// planMath — Chef's real case on 2026-09-23: TDEE 2,537, BMR 2,114 (floor
// 1,691), 2 lb/week, Weekender — and got seven equal days.
import { describe, it, expect } from 'vitest';
import {
  computeWeeklySchedule, planTarget, weekenderHasRoom, weekenderSuggestion, minSafeCalories,
  usableMeasuredActivity, tdeeFor, MEASURED_ACTIVITY, isPlanWeightStale, targetAtBmr, weightMovesTarget,
} from '../planMath.js';
import { mifflinStJeorBMR, tdeeFromBMR } from '@geeksuite/utils';

const TDEE = 2537;
const FLOOR = minSafeCalories(2114);

// The wizard's schedule arithmetic before it moved here, written out again —
// moving it must not change a single number.
const legacyWeekender = (base, minCals) => {
  const maxCals = Math.round(base * 1.2);
  const floor = Math.max(minCals, Math.round(base * 0.8));
  const inc = Math.min(base * 0.15 * 2, Math.max(base - floor, 0) * 5);
  return [0, 1, 2, 3, 4, 5, 6].map((i) => Math.round(Math.min(maxCals, Math.max(floor, i === 4 || i === 5 ? base + inc / 2 : base - inc / 5))));
};

describe('computeWeeklySchedule', () => {
  it.each([[2000, 1400], [1787, 1691], [2600, 1700], [1691, 1691]])('weekender at %i over floor %i matches the old arithmetic', (base, floor) => {
    expect(computeWeeklySchedule('weekender', base, floor).map((d) => d.calories)).toEqual(legacyWeekender(base, floor));
  });
  it('standard is seven equal days', () => {
    expect(new Set(computeWeeklySchedule('standard', 2000, 1400).map((d) => d.calories))).toEqual(new Set([2000]));
  });
});

describe('planTarget — the rate a plan actually delivers', () => {
  it('Chef: 2 lb/week is below the floor, so the target clamps to 1,691 and delivers ~1.7', () => {
    expect(FLOOR).toBe(1691);
    expect(planTarget({ tdee: TDEE, requestedRate: 2, minSafe: FLOOR })).toEqual({
      dailyCalories: 1691, floored: true, requestedRate: 2, effectiveRate: 1.7,
    });
  });
  it('above the floor the requested rate stands', () => {
    expect(planTarget({ tdee: TDEE, requestedRate: 1, minSafe: FLOOR })).toEqual({
      dailyCalories: 2037, floored: false, requestedRate: 1, effectiveRate: 1,
    });
  });
});

describe('Weekender room', () => {
  it('Chef at 2 lb/week: no room — every day at the floor', () => {
    const { dailyCalories } = planTarget({ tdee: TDEE, requestedRate: 2, minSafe: FLOOR });
    const schedule = computeWeeklySchedule('weekender', dailyCalories, FLOOR);
    expect(new Set(schedule.map((d) => d.calories))).toEqual(new Set([1691]));
    expect(weekenderHasRoom(schedule)).toBe(false);
  });
  it('suggests the fastest slower rate that makes room, with its real numbers', () => {
    expect(weekenderSuggestion({ tdee: TDEE, minSafe: FLOOR, currentRate: 1.7 })).toEqual({ rate: 1.5, weekday: 1691, weekend: 2027 });
  });
  it('null when even the slowest rate has no room', () => {
    expect(weekenderSuggestion({ tdee: 1500, minSafe: 1500, currentRate: 2 })).toBeNull();
  });
});

describe('measured activity (TRENDS_PLAN D4)', () => {
  it('needs at least 14 days of Garmin data in the 30', () => {
    expect(usableMeasuredActivity({ mean: 480.4, days: 14 })).toEqual({ mean: 480, days: 14 });
    expect(usableMeasuredActivity({ mean: 480, days: 13 })).toBeNull();
    expect(usableMeasuredActivity(null)).toBeNull();
    expect(usableMeasuredActivity({ mean: -5, days: 30 })).toBeNull();
  });
  it('TDEE is BMR + the measured mean, not a multiplier', () => {
    expect(tdeeFor({ bmr: 2000, activityLevel: MEASURED_ACTIVITY, measured: { mean: 480, days: 30 }, tdeeFromBMR })).toBe(2480);
  });
  it('without usable data a "measured" level falls back to the table (sedentary), never inflates', () => {
    expect(tdeeFor({ bmr: 2000, activityLevel: MEASURED_ACTIVITY, measured: null, tdeeFromBMR })).toBe(tdeeFromBMR(2000, 'sedentary'));
    expect(tdeeFor({ bmr: 2000, activityLevel: 'moderate', measured: { mean: 480, days: 30 }, tdeeFromBMR })).toBe(tdeeFromBMR(2000, 'moderate'));
  });
});

describe('a weight change that makes a plan worth updating', () => {
  const WHO = { heightIn: 71, age: 45, gender: 'male' };
  const plan = (weightLb, activity_level, weight_change_rate, who = WHO) => {
    const bmr = mifflinStJeorBMR({ weightLb, ...who });
    const watch = activity_level === MEASURED_ACTIVITY;
    return {
      bmr, bmr_source: 'mifflin', activity_level, weight_change_rate,
      tdee: watch ? bmr + 500 : tdeeFromBMR(bmr, activity_level),
      calc_inputs: { weight_lb: weightLb, ...(watch ? { active_kcal: 500 } : {}) },
    };
  };
  const scan = (bmr) => ({ source: 'scan', bmr });

  it.each([
    ['sedentary', 18, 19], ['light', 16, 17], ['moderate', 14, 15], ['very', 12, 13], ['extra', 11, 12], [MEASURED_ACTIVITY, 21.5, 22.5],
  ])('%s: %i lb is not enough, %i lb is, and that is 100 calories', (activity, under, over) => {
    const ng = plan(220, activity, 0.5);
    expect(isPlanWeightStale(ng, 220 - under)).toBe(false);
    expect(isPlanWeightStale(ng, 220 - over)).toBe(true);
    expect(isPlanWeightStale(ng, 220 + over)).toBe(true);
    // The same answer as working the plan out again at the new weight.
    const again = targetAtBmr(ng, mifflinStJeorBMR({ weightLb: 220 - over, ...WHO }));
    expect(targetAtBmr(ng, ng.bmr) - again).toBeGreaterThanOrEqual(99);
  });

  it('30 lb down is noticed even on a plan held at its floor', () => {
    const ng = plan(320, 'sedentary', 2);
    expect(isPlanWeightStale(ng, 302)).toBe(false);
    expect(isPlanWeightStale(ng, 290)).toBe(true);
  });

  it('a plan at the 1,200 minimum is not prompted for the same 1,200', () => {
    const ng = plan(160, 'sedentary', 1, { heightIn: 64, age: 52, gender: 'female' });
    expect(targetAtBmr(ng, ng.bmr)).toBe(1200);
    expect(isPlanWeightStale(ng, 125)).toBe(false);
  });

  it('a scan plan with a recent scan is judged on what the scan makes of it', () => {
    const ng = { ...plan(320, 'sedentary', 0.5), bmr: 2104, bmr_source: 'scan', tdee: tdeeFromBMR(2104, 'sedentary') };
    // 30 lb down, mostly fat: about the same target.
    expect(isPlanWeightStale(ng, 290, scan(2060))).toBe(false);
    expect(isPlanWeightStale(ng, 290, scan(2000))).toBe(true);
    // "Your weight has changed" is not said of a weight that hasn't.
    expect(isPlanWeightStale(ng, 318, scan(2000))).toBe(false);
    // No recent scan: back to the weight.
    expect(isPlanWeightStale(ng, 290, { source: 'mifflin', bmr: null })).toBe(true);
  });

  it('falls back to start_weight, and says nothing without a weight or a rate', () => {
    const ng = plan(220, 'sedentary', 1);
    expect(isPlanWeightStale({ ...ng, calc_inputs: null, start_weight: 220 }, 190)).toBe(true);
    expect(isPlanWeightStale({ ...ng, calc_inputs: null }, 190)).toBe(false);
    expect(isPlanWeightStale(ng, null)).toBe(false);
    expect(isPlanWeightStale({ ...ng, weight_change_rate: null }, 190)).toBe(false);
    expect(isPlanWeightStale(null, 190)).toBe(false);
    expect(weightMovesTarget(ng, 200, 195)).toBe(false);
  });
});

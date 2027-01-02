/**
 * On keto, "Days on target" measured TOTAL carbs against a NET carb limit,
 * and wanted them within 15% of it: 35 g of carbs with 18 g of fiber (17 net)
 * missed a 20 g limit, and so did a day of 8 g.
 */
import { describe, it, expect } from 'vitest';
import { daysOnTarget, onTargetWords, targetLookup } from '../foodDays.js';

// Lazy keto: the plan's carbs ARE the net-carb limit.
const slot = (i, carbs_g) => ({ dayIndex: i, target_calories: 1800, protein_g: 120, fat_g: 138, carbs_g });
const planOf = (rules, carbs_g = 20) => ({ rules, weekly: Array.from({ length: 7 }, (_, i) => slot(i, carbs_g)), day_overrides: [] });
const day = (carbs, fiber) => ({ date: '2026-10-13', calories: 1800, protein: 120, fat: 138, carbs, fiber, net_carbs: Math.max(0, carbs - fiber) });
const score = (plan, ...days) => Object.fromEntries(daysOnTarget(days, targetLookup(plan, { fiber: 20, carbs: 20, net_carbs: 20 })).map((r) => [r.metric, `${r.hit} of ${r.of}`]));

describe('days on target, keto', () => {
  it.each([
    ['35 g carbs, 18 g fiber (17 net) of 20', '1 of 1', day(35, 18)],
    ['8 net of 20, well under', '1 of 1', day(10, 2)],
    ['exactly 20 net of 20', '1 of 1', day(28, 8)],
    ['21 net of 20', '0 of 1', day(29, 8)],
  ])('%s: on target %s', (_name, said, d) => {
    const result = score(planOf({ keto: true }), d);
    expect(result.net_carbs).toBe(said);
    expect(result.carbs).toBeUndefined(); // total carbs are not graded
  });

  it('uses the plan’s own limit when the plan says it: 22 net of 20 is a miss though the split allows 23', () => {
    expect(score(planOf({ keto: true, net_carb_limit_g: 20 }, 23), day(22, 0)).net_carbs).toBe('0 of 1');
  });

  it('the caption says what each row on screen counts, and never "over"', () => {
    const limit = 'For net carbs, any amount up to your limit counts.';
    expect(onTargetWords(['calories', 'protein', 'net_carbs', 'fat'])).toContain(limit);
    expect(onTargetWords(['calories', 'protein', 'carbs', 'fat'])).not.toContain('net carbs');
    for (const own of [true, false]) expect(onTargetWords(['protein', 'net_carbs'], own)).not.toMatch(/\bover\b/);
  });

  it('off keto nothing changes: total carbs, 15% under to 5% over', () => {
    const plan = planOf({ keto: false }, 200);
    expect(score(plan, day(200, 30), day(120, 30))).toMatchObject({ carbs: '1 of 2' });
    expect(score(plan, day(200, 30)).net_carbs).toBeUndefined();
  });
});

/**
 * macros.js — the macro targets: protein, fat and carbohydrate grams for a
 * day's calories. ONE implementation (DOCS/FITNESSGEEK_BODY_DATA_PLAN.md D5).
 *
 * This arithmetic used to be copy-pasted three times — basegeek's
 * `derivedMacros` resolver, its `nutritionGoalBridge.deriveGoalFromSettings`,
 * and fitnessgeek's REST `GET /goals/nutrition/macros` — with a comment in the
 * bridge pleading that they stay identical. Two changes arrived at once that
 * would each have had to be made three times:
 *
 * 1. PROTEIN FROM LEAN MASS (plan D3). With a recent body scan, protein is
 *    `protein_g_per_lb_lean` (default 1.0) × measured lean mass — the tissue
 *    protein exists to preserve. Without one, the long-standing rule:
 *    `protein_g_per_lb_goal` (0.8) × goal weight.
 * 2. KETO MODE (plan D4). All three copies ignored `mode: 'keto'` and handed a
 *    keto user a carb target of hundreds of grams. Now: carbs come from the
 *    keto split (or the net-carb cap, for 'lazy'); protein as above when lean
 *    mass is known, else the split's protein %; fat is the remainder, or the
 *    split's fat % when nothing anchors protein.
 *
 * Standard mode keeps its rules exactly: fat = `fat_g_per_lb_goal` (0.35) ×
 * goal weight, carbs = whatever calories remain, clamped at zero.
 *
 * What stays with the callers: which calories apply to which day (weekly
 * schedule, the caller's own weekday, Garmin eat-back). This module answers
 * "given this many calories, how many grams of each" and nothing about dates.
 * Pure: no I/O, no clock.
 */

export const DEFAULT_PROTEIN_G_PER_LB_GOAL = 0.8;
export const DEFAULT_FAT_G_PER_LB_GOAL = 0.35;
export const DEFAULT_PROTEIN_G_PER_LB_LEAN = 1.0;

const KETO_SPLITS = Object.freeze({
  classic: Object.freeze({ fat_pct: 70, protein_pct: 25, carb_pct: 5 }),
  high_protein: Object.freeze({ fat_pct: 60, protein_pct: 35, carb_pct: 5 }),
});

const positive = (n) => {
  const v = Number(n);
  return Number.isFinite(v) && v > 0 ? v : null;
};

/**
 * The rules a nutrition goal implies, before any calories are applied.
 *
 * @param {Object|null|undefined} ng a stored `UserSettings.nutrition_goal`
 * @param {Object} [opts]
 * @param {number|null} [opts.leanMassLb] averaged recent lean mass
 *   (`leanMassForTargets`), or null when no usable scan exists
 */
export function macroRules(ng, { leanMassLb = null } = {}) {
  const goal = ng || {};
  const goalWeightLbs = goal.goal_weight_lbs ?? goal.target_weight ?? goal.targetWeight ?? null;
  const lean = positive(leanMassLb);
  const keto = goal.mode === 'keto';
  const preset = goal.keto?.macro_split?.preset;
  const split = keto
    ? (preset === 'lazy'
      ? null
      : {
        fat_pct: Number(goal.keto?.macro_split?.fat_pct ?? KETO_SPLITS.classic.fat_pct),
        protein_pct: Number(goal.keto?.macro_split?.protein_pct ?? KETO_SPLITS.classic.protein_pct),
        carb_pct: Number(goal.keto?.macro_split?.carb_pct ?? KETO_SPLITS.classic.carb_pct),
      })
    : null;

  const proteinPerLbGoal = goal.protein_g_per_lb_goal ?? goal.protein_g_per_lb ?? DEFAULT_PROTEIN_G_PER_LB_GOAL;
  const proteinPerLbLean = goal.protein_g_per_lb_lean ?? DEFAULT_PROTEIN_G_PER_LB_LEAN;
  const fatPerLb = goal.fat_g_per_lb_goal ?? goal.fat_g_per_lb ?? DEFAULT_FAT_G_PER_LB_GOAL;

  let proteinBasis;
  if (lean) proteinBasis = 'lean_mass';
  else if (keto && split) proteinBasis = 'percent';
  else proteinBasis = 'goal_weight';

  return {
    goal_weight_lbs: goalWeightLbs,
    protein_g_per_lb: proteinPerLbGoal,
    protein_g_per_lb_lean: proteinPerLbLean,
    fat_g_per_lb: fatPerLb,
    protein_basis: proteinBasis,
    lean_mass_lb: lean ? Math.round(lean * 10) / 10 : null,
    keto,
    keto_preset: keto ? (preset || 'classic') : null,
    keto_split: split,
    net_carb_limit_g: keto ? positive(goal.keto?.net_carb_limit_g) ?? 20 : null,
  };
}

/**
 * Gram targets for one day's calories under `rules` (from `macroRules`).
 *
 * @param {number} calories
 * @param {Object} rules
 * @returns {{protein_g: number, fat_g: number, carbs_g: number}}
 */
export function macrosForCalories(calories, rules) {
  const cal = Math.max(0, Number(calories) || 0);
  const goalWeight = positive(rules.goal_weight_lbs);
  const lean = positive(rules.lean_mass_lb);

  const proteinByRule = () => {
    if (lean) return Math.round(rules.protein_g_per_lb_lean * lean);
    return goalWeight ? Math.round(rules.protein_g_per_lb * goalWeight) : 0;
  };

  if (rules.keto) {
    const split = rules.keto_split;
    // Carbs: the split's share, or for lazy keto the cap itself.
    const carbsG = split
      ? Math.round((cal * (split.carb_pct / 100)) / 4)
      : Math.round(rules.net_carb_limit_g ?? 20);

    if (split && !lean) {
      // Nothing anchors protein: the saved split, exactly as the wizard's
      // keto step displays it.
      return {
        protein_g: Math.round((cal * (split.protein_pct / 100)) / 4),
        fat_g: Math.round((cal * (split.fat_pct / 100)) / 9),
        carbs_g: carbsG,
      };
    }
    const proteinG = proteinByRule();
    const fatG = Math.max(0, Math.round((cal - proteinG * 4 - carbsG * 4) / 9));
    return { protein_g: proteinG, fat_g: fatG, carbs_g: carbsG };
  }

  const proteinG = proteinByRule();
  const fatG = goalWeight ? Math.round(rules.fat_g_per_lb * goalWeight) : 0;
  // Carbohydrate is whatever calories are left once protein and fat are paid
  // for. Clamped at zero: a plan whose protein and fat exceed its calories is
  // over-specified, and a negative goal would grade every day non-compliant.
  const carbsG = Math.max(0, Math.round((cal - (proteinG * 4 + fatG * 9)) / 4));
  return { protein_g: proteinG, fat_g: fatG, carbs_g: carbsG };
}

// What a person with no plan is measured against: nothing. The eat-back is
// zeroed too, or a caller that adds live activity (REST) would turn "no
// target" into a target of a few hundred calories.
const NO_PLAN = Object.freeze({ activity_eatback_fraction: 0, activity_eatback_cap_kcal: 0 });

/**
 * Is this stored goal a plan the person is on? "Remove plan" keeps the numbers
 * and writes `enabled: false`, so a disabled goal is NO plan, whatever it still
 * holds. A goal that never said (`enabled` absent) counts as one. The same test
 * as the gateway's goal bridge, which Reports and the AI context read through.
 */
export const isPlanInForce = (ng) => !!ng && ng.enabled !== false;

// ── One day's number, set by hand ──────────────────────────────────────────
//
// `nutrition_goal.day_overrides` is a list of { date: 'YYYY-MM-DD', calories }.
// It says "this one date is different"; `weekly_schedule` says "this weekday is
// different every week". Dates are calendar days as strings, never instants.

/** Overrides older than this many days are dropped when the list is written. */
export const DAY_OVERRIDE_KEEP_DAYS = 60;
/** The floor for a plan that stored none (the wizard's own minimum). */
const DEFAULT_MIN_SAFE_CALORIES = 1200;
const MAX_DAY_CALORIES = 10000;
const DAY_MS = 86400000;

/** Whole days since the epoch for a real 'YYYY-MM-DD', else null. */
const dayOf = (ymd) => {
  if (typeof ymd !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return null;
  const ms = Date.parse(`${ymd}T00:00:00.000Z`);
  return !Number.isNaN(ms) && new Date(ms).toISOString().slice(0, 10) === ymd ? ms / DAY_MS : null;
};

/** The Monday-first (0..6) weekday of a real 'YYYY-MM-DD', else null. */
export const weekdayIndexOf = (ymd) => {
  const day = dayOf(ymd);
  return day === null ? null : (((day + 3) % 7) + 7) % 7; // 1970-01-01 was a Thursday
};

/**
 * The list to store: one entry per date (the last one sent wins), oldest first,
 * without the days that have aged out. Throws a TypeError on anything that is
 * not a real date with a real number: a bad entry is refused, not stored.
 *
 * @param {Array<{date: string, calories: number}>|null|undefined} list
 * @param {Object} opts
 * @param {string} opts.today a calendar day; a server's UTC day is near enough
 */
export function normalizeDayOverrides(list, { today }) {
  if (list == null) return [];
  if (!Array.isArray(list)) throw new TypeError('day_overrides must be a list');
  const oldest = dayOf(today) - DAY_OVERRIDE_KEEP_DAYS;
  const byDate = new Map();
  for (const entry of list) {
    const day = dayOf(entry?.date);
    const calories = entry?.calories;
    if (day === null) throw new TypeError('day_overrides: `date` must be a YYYY-MM-DD calendar date');
    if (typeof calories !== 'number' || !(calories > 0 && calories <= MAX_DAY_CALORIES)) {
      throw new TypeError(`day_overrides: \`calories\` must be a number from 1 to ${MAX_DAY_CALORIES}`);
    }
    if (day >= oldest) byDate.set(entry.date, Math.round(calories));
  }
  return [...byDate].sort(([a], [b]) => (a < b ? -1 : 1)).map(([date, calories]) => ({ date, calories }));
}

/**
 * The targets for one calendar day: its own override if it has one, otherwise
 * its weekday's slot. `derived` is what `deriveMacroTargets` returned.
 */
export function targetsForDate(derived, ymd) {
  const own = derived?.day_overrides?.find((d) => d.date === ymd);
  return own ?? derived?.weekly?.[weekdayIndexOf(ymd)] ?? null;
}

/**
 * The whole `derivedMacros` payload minus "which day is today", which only a
 * caller that knows the user's calendar can answer.
 *
 * With no plan in force (`isPlanInForce`) the shape is the same and every
 * target is 0, `calories.daily` null: no calories, and no grams either, not
 * even protein from a body scan.
 *
 * @param {Object|null|undefined} ng
 * @param {Object} [opts]
 * @param {number|null} [opts.leanMassLb]
 * @returns {{rules: Object, fixed: Object, calories: Object, weekly: Array, day_overrides: Array}}
 *   `day_overrides` holds one entry per date set by hand, the same shape as a
 *   `weekly` day plus `date`, never under the plan's safe minimum. `weekly` is
 *   the plan's recurring week and knows nothing of them: ask `targetsForDate`
 *   for a date. `weekly` is Monday-first, `activity_add_kcal: 0` (eat-back is live and
 *   per-day; callers that apply it recompute that day with `macrosForCalories`).
 */
export function deriveMacroTargets(ng, { leanMassLb = null } = {}) {
  const inForce = isPlanInForce(ng);
  const goal = inForce ? ng : NO_PLAN;
  const rules = {
    ...macroRules(goal, { leanMassLb: inForce ? leanMassLb : null }),
    calorie_target_mode: goal.calorie_target_mode || 'fixed',
    activity_eatback_fraction: typeof goal.activity_eatback_fraction === 'number' ? goal.activity_eatback_fraction : 0.6,
    activity_eatback_cap_kcal: typeof goal.activity_eatback_cap_kcal === 'number' ? goal.activity_eatback_cap_kcal : 500,
  };

  const dailyCal = goal.daily_calorie_target || goal.auto_base_calories || goal.fixed_calories || null;
  const weeklyBase = Array.isArray(goal.weekly_schedule) && goal.weekly_schedule.length === 7
    ? goal.weekly_schedule
    : (dailyCal ? new Array(7).fill(dailyCal) : [0, 0, 0, 0, 0, 0, 0]);

  const weekly = weeklyBase.map((baseCal, idx) => ({
    dayIndex: idx,
    base_calories: baseCal,
    activity_add_kcal: 0,
    target_calories: baseCal,
    ...macrosForCalories(baseCal, rules),
  }));

  const minSafe = positive(goal.min_safe_calories) ?? DEFAULT_MIN_SAFE_CALORIES;
  const dayOverrides = (Array.isArray(goal.day_overrides) ? goal.day_overrides : [])
    .filter((o) => dayOf(o?.date) !== null && positive(o.calories))
    .map((o) => {
      const cal = Math.max(minSafe, Math.round(Number(o.calories)));
      return {
        date: o.date,
        dayIndex: weekdayIndexOf(o.date),
        base_calories: cal,
        activity_add_kcal: 0,
        target_calories: cal,
        ...macrosForCalories(cal, rules),
      };
    });

  // "Fixed" macros are the day-independent part. In standard mode protein and
  // fat never vary with calories; in keto they can (the split is a share of
  // calories), so they are reported at the plan's base daily target.
  const atBase = macrosForCalories(dailyCal ?? weeklyBase[0] ?? 0, rules);
  const fixed = {
    protein_g: atBase.protein_g,
    fat_g: atBase.fat_g,
    protein_kcal: atBase.protein_g * 4,
    fat_kcal: atBase.fat_g * 9,
  };

  return { rules, fixed, calories: { daily: dailyCal, weekly_schedule: weeklyBase }, weekly, day_overrides: dayOverrides };
}

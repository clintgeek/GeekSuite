// FitnessGeek fixtures. Every network call the app makes goes through
// /graphql (apiService rewrites its REST-looking calls into named Apollo
// operations) plus the shared session routes, so nearly everything below is
// keyed by GraphQL operation name.
import { sessionRoutes, graphqlRoute, json, DEFAULT_USER } from '../../lib/net.mjs';
import { withHistoryBounds } from './history-ops.mjs';
// The same smoothing the gateway runs (FITNESSGEEK_BODY_DATA_PLAN §0), so the
// summary fixture is exactly what the resolver would say about these scans —
// not a hand-typed number that could drift from the rule.
import { bodyCompCurrent, bodyCompChange } from '../../../../packages/utils/src/bodyComp.js';

const today = new Date();
// LOCAL calendar dates, like the app's own "today" (and the browser, which
// runs in this machine's timezone). toISOString() is UTC: after 7 PM CDT it
// is already tomorrow there, and "yesterday's lunch" pointed at a day with no
// lunch (21-add-sheet-again failed every evening, 2026-09-30).
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const daysAgo = (n) => { const d = new Date(today); d.setDate(d.getDate() - n); return iso(d); };
const TODAY = iso(today);

const nut = (cal, p, c, f, fib = 2) => ({
  __typename: 'Nutrition',
  calories_per_serving: cal, protein_grams: p, carbs_grams: c, fat_grams: f,
  fiber_grams: fib, sugar_grams: 3, sodium_mg: 180,
});

const foodLog = (id, name, brand, meal, servings, n, day = TODAY) => ({
  __typename: 'FoodLog',
  id, log_date: day, meal_type: meal, servings, notes: null, meal_log_id: null,
  nutrition: n, calculatedNutrition: n,
  food_item_id: {
    __typename: 'FitnessFood',
    id: `f-${id}`, name, brand, serving_size: 100, serving_unit: 'g', barcode: null,
  },
});

export const FOOD_LOGS = [
  foodLog('l1', 'Greek Yogurt, Plain Whole Milk', 'Fage', 'breakfast', 1, nut(190, 18, 8, 10, 0)),
  foodLog('l2', 'Blueberries', null, 'breakfast', 0.5, nut(42, 0.5, 11, 0.2, 1.8)),
  foodLog('l3', 'Chicken Caesar Salad', "Chef's kitchen", 'lunch', 1, nut(480, 38, 12, 31, 3)),
  foodLog('l4', 'Sourdough Toast', 'Boudin', 'lunch', 2, nut(120, 4, 22, 1, 1)),
  foodLog('l5', 'Ribeye, grilled', null, 'dinner', 1.5, nut(310, 26, 0, 23, 0)),
  foodLog('l6', 'Roasted Brussels Sprouts', null, 'dinner', 1, nut(120, 4, 12, 7, 5)),
  foodLog('l7', 'Almonds', 'Blue Diamond', 'snack', 1, nut(164, 6, 6, 14, 3.5)),
];

// Four weeks of Chef-shaped history for the "Again" chips and "Same as
// yesterday's …": yogurt and blueberries most breakfasts, the Caesar most
// lunches, ribeye twice a week. Food ids match FOOD_LOGS so a chip is the
// same food as today's row. Dated calendar days, like every stored log.
const HISTORY = Array.from({ length: 27 }, (_, i) => i + 1).flatMap((n) => {
  const d = daysAgo(n);
  const rows = [
    foodLog(`h${n}a`, 'Greek Yogurt, Plain Whole Milk', 'Fage', 'breakfast', 1, nut(190, 18, 8, 10, 0), d),
  ];
  if (n % 3 !== 0) rows.push(foodLog(`h${n}b`, 'Blueberries', null, 'breakfast', 0.5, nut(42, 0.5, 11, 0.2, 1.8), d));
  if (n % 2 === 1) rows.push(foodLog(`h${n}c`, 'Chicken Caesar Salad', "Chef's kitchen", 'lunch', 1, nut(480, 38, 12, 31, 3), d));
  if (n % 4 === 1) rows.push(foodLog(`h${n}d`, 'Sourdough Toast', 'Boudin', 'lunch', 2, nut(120, 4, 22, 1, 1), d));
  if (n % 7 === 2 || n % 7 === 5) rows.push(foodLog(`h${n}e`, 'Ribeye, grilled', null, 'dinner', 1.5, nut(310, 26, 0, 23, 0), d));
  if (n % 2 === 0) rows.push(foodLog(`h${n}f`, 'Almonds', 'Blue Diamond', 'snack', 1, nut(164, 6, 6, 14, 3.5), d));
  // Catalog names as OpenFoodFacts really spells them — long, and sometimes
  // shouted — so the Again chips and rows show their clamps (L13, A4).
  if (n % 3 === 0) rows.push(foodLog(`h${n}g`, 'Breaded Southern Fried Chicken Breast', 'Tyson', 'lunch', 1, nut(260, 19, 14, 14, 1), d));
  if (n % 5 === 0) rows.push(foodLog(`h${n}h`, 'Queso Quesadilla Cheese', 'Cacique', 'lunch', 1, nut(110, 6, 1, 9, 0), d));
  if (n % 2 === 1) rows.push(foodLog(`h${n}i`, 'CHOCOLATE PEANUT BUTTER protein bar', 'ONE', 'snack', 1, nut(220, 20, 23, 8, 1), d));
  return rows;
});
// Food ids keyed by name, so history rows share today's food ids.
const FOOD_ID = Object.fromEntries(
  [['Greek Yogurt, Plain Whole Milk', 'f-l1'], ['Blueberries', 'f-l2'], ['Chicken Caesar Salad', 'f-l3'],
    ['Sourdough Toast', 'f-l4'], ['Ribeye, grilled', 'f-l5'], ['Almonds', 'f-l7'],
    ['Breaded Southern Fried Chicken Breast', 'f-off1'], ['Queso Quesadilla Cheese', 'f-off2'],
    ['CHOCOLATE PEANUT BUTTER protein bar', 'f-off3']]
);
for (const row of HISTORY) row.food_item_id.id = FOOD_ID[row.food_item_id.name] || row.food_item_id.id;

/** GetFoodLogs: a day's logs, or (with a range) the history plus today. */
export const foodLogsFor = (today, history) => (vars = {}) => ({
  foodLogs: vars.startDate ? [...history, ...today] : today,
});

const memberLog = (id, name, brand, meal, servings, n, day) => {
  const row = foodLog(id, name, brand, meal, servings, n, day);
  return { ...row, food_item_id: { ...row.food_item_id, nutrition: { __typename: 'Nutrition', calories_per_serving: n.calories_per_serving } } };
};
/** Sarah's log for one day: breakfast, lunch and a three-food dinner. */
export const sarahDay = (day) => [
  memberLog(`s-${day}-1`, 'Overnight oats with berries', null, 'breakfast', 1, nut(310, 11, 52, 7, 6), day),
  memberLog(`s-${day}-2`, 'Turkey and Swiss on rye', null, 'lunch', 1, nut(420, 31, 36, 16, 4), day),
  memberLog(`s-${day}-3`, 'Grilled salmon', null, 'dinner', 1, nut(367, 39, 0, 22, 0), day),
  memberLog(`s-${day}-4`, 'Rice pilaf', 'Near East', 'dinner', 1, nut(220, 5, 44, 3, 1), day),
  memberLog(`s-${day}-5`, 'Green beans, steamed', null, 'dinner', 1, nut(44, 2, 10, 0, 4), day),
];

export const SAVED_MEALS = [
  {
    __typename: 'FitnessMeal', id: 'meal-1', name: 'Usual breakfast', meal_type: 'breakfast', shared_by: null,
    food_items: [
      { __typename: 'MealFoodItem', servings: 1, food_item_id: { __typename: 'FitnessFood', id: 'f-l1', name: 'Greek Yogurt, Plain Whole Milk', brand: 'Fage', serving_size: 170, serving_unit: 'g', nutrition: nut(190, 18, 8, 10, 0) } },
      { __typename: 'MealFoodItem', servings: 0.5, food_item_id: { __typename: 'FitnessFood', id: 'f-l2', name: 'Blueberries', brand: null, serving_size: 148, serving_unit: 'g', nutrition: nut(42, 0.5, 11, 0.2, 1.8) } },
    ],
    totalNutrition: nut(232, 18.5, 19, 10.2, 1.8),
  },
];

// Meals somebody else in the household saved (`shared_by`).
const sharedMeal = (id, name, meal_type, foods) => ({
  __typename: 'FitnessMeal', id, name, meal_type, shared_by: 'Chef',
  food_items: foods.map(([food, cal], i) => ({ __typename: 'MealFoodItem', servings: 1, food_item_id: { __typename: 'FitnessFood', id: `${id}-${i}`, name: food, brand: null, serving_size: 100, serving_unit: 'g', nutrition: nut(cal, 12, 20, 9, 2) } })),
  totalNutrition: nut(foods.reduce((sum, [, cal]) => sum + cal, 0), 24, 40, 18, 4),
});
export const SHARED_MEALS = [
  sharedMeal('meal-taco', 'Taco night', 'lunch', [['Corn tortillas', 160], ['Seasoned ground beef', 340]]),
  sharedMeal('meal-soup', 'Slow cooker chicken and white bean soup', 'lunch', [['Chicken soup', 260], ['White beans', 120]]),
];

const med = (id, name, times) => ({
  __typename: 'FitnessMedication', id, display_name: name, is_supplement: false, med_type: 'rx',
  rxcui: null, ingredient_name: name, brand_name: null, form: 'tablet', route: 'oral', strength: null,
  dose_value: null, dose_unit: null, sig: null, times_of_day: times, suggested_indications: [],
  user_indications: [], supply_start_date: null, days_supply: null, notes: null,
  schedule_kind: null, schedule_days: [], stopped_on: null, past_schedules: [], created_at: '2026-01-05T15:00:00.000Z',
});
export const MEDS = [
  med('m1', 'Lisinopril 10 mg', ['morning']),
  med('m2', 'Metformin 500 mg', ['morning', 'evening']),
];
/** The gateway's `fitnessReminders`: all off, except what is named ('meals.lunch'). */
export const remindersOf = (on = {}) => ({
  __typename: 'FitnessReminders',
  ...Object.fromEntries(Object.entries({
    meals: { breakfast: '08:30', lunch: '12:30', dinner: '19:00' },
    meds: { morning: '08:00', afternoon: '13:00', evening: '19:00', bedtime: '22:00' },
  }).map(([group, times]) => [group, {
    __typename: group === 'meals' ? 'FitnessMealReminders' : 'FitnessMedReminders',
    ...Object.fromEntries(Object.entries(times).map(([name, at]) => [name, { __typename: 'FitnessReminder', on: Boolean(on[`${group}.${name}`]), at }])),
  }])),
});
// GET /api/meds/logs/by-date — REST, the dose log. One of three taken.
export const MED_LOGS = [
  { _id: 'ml1', medication_id: 'm1', time_of_day: 'morning', taken: true, log_date: `${TODAY}T00:00:00.000Z`, created_at: `${TODAY}T13:02:00.000Z` },
];

// The saved "experience" document (ONE_APP_PLAN.md: there is one app; the
// old `mode` field is only read, to decide who still needs the three-step
// first run). Chef never chose a mode and has logs, so he never sees it. The
// first-run scenes are the only ones that set `mode` or leave the history
// empty; everything else patches larger_text / preferred_name / goal at most.
export const EXPERIENCE = {
  __typename: 'FitnessUserSettings', id: 'us1',
  experience: { __typename: 'FitnessExperienceSettings', mode: null, larger_text: false, first_run_done: false, preferred_name: null, goal: null },
};
export const experienceOf = (patch) => ({
  fitnessUserSettings: { ...EXPERIENCE, experience: { ...EXPERIENCE.experience, ...patch } },
});

export const SETTINGS = {
  __typename: 'FitnessUserSettings',
  id: 'us1', theme: 'dark', influxEnabled: false,
  dashboard: {
    __typename: 'DashboardSettings',
    show_current_weight: true, show_blood_pressure: true, show_calories_today: true,
    show_login_streak: true, show_nutrition_today: true, show_garmin_summary: true,
    show_quick_actions: true, show_weight_goal: true, show_nutrition_goal: true,
    card_order: ['calories', 'nutrition', 'weight', 'bp'],
  },
  garmin: { __typename: 'GarminSettings', enabled: true, username: 'chef', last_connected_at: daysAgo(1) },
  healthBaselines: { __typename: 'HealthBaselines', weeklyHRV: 62, restingHR: 54, lastUpdated: daysAgo(1) },
  notifications: { __typename: 'NotificationSettings', enabled: true, daily_reminder: true, goal_reminders: true },
  nutrition_goal: {
    __typename: 'NutritionGoal',
    enabled: true, start_date: daysAgo(120), start_weight: 232, target_weight: 195,
    activity_level: 'moderate', weight_change_rate: 1, plan_type: 'standard',
    calorie_target_mode: 'auto', auto_base_calories: 2100, fixed_calories: null,
    activity_eatback_fraction: 0.5, activity_eatback_cap_kcal: 400,
    protein_g_per_lb_goal: 0.8, fat_g_per_lb_goal: 0.4, goal_weight_lbs: 195,
    show_adjustment: true, daily_calorie_target: 2100,
    weekly_schedule: [2100, 2100, 2100, 2100, 2100, 2400, 2400],
    // `bmr` with no `bmr_calc_version`: a plan saved before the 20 Sep BMR
    // unit fix, like Chef's — so the dashboard shows the non-dismissible
    // "needs recalculating" banner on 01-home (PlanAccuracyBanner, plan D2).
    min_safe_calories: 1500, bmr: 1980, tdee: 2600, timeline_weeks: 37,
    estimated_end_date: '2026-12-01', mode: 'standard',
    keto: {
      __typename: 'KetoSettings', net_carb_limit_g: 20, track_net_carbs: true,
      macro_split: { __typename: 'MacroSplit', preset: 'balanced', fat_pct: 40, protein_pct: 30, carb_pct: 30 },
    },
  },
  weight_goal: {
    __typename: 'WeightGoal',
    enabled: true, startWeight: 232, targetWeight: 195, startDate: daysAgo(69),
    goalDate: '2026-12-01', ratePerWeek: 1, lastRecalculated: daysAgo(7), unit: 'lbs', is_active: true,
  },
  units: { __typename: 'Units', weight: 'lbs', height: 'in' },
  ai: {
    __typename: 'AiSettings', enabled: true,
    features: {
      __typename: 'AiFeatures', natural_language_food_logging: false, meal_suggestions: true,
      nutrition_analysis: true, goal_recommendations: true,
    },
  },
  household: {
    __typename: 'Household', household_id: 'h1', display_name: 'Chef',
    share_food_logs: true, share_weight: false, share_meals: true,
  },
  favorite_foods: [
    { __typename: 'FitnessFood', id: 'f-fav1', name: 'Greek Yogurt', brand: 'Fage' },
    { __typename: 'FitnessFood', id: 'f-fav2', name: 'Ribeye', brand: null },
  ],
};

// Every third day for ~10 weeks. The most recent month came off the scale
// (`arboleaf_xlsx`, the Nextcloud folder import); older rows were typed.
export const WEIGHTS = Array.from({ length: 24 }, (_, i) => {
  const n = 23 - i;
  return {
    __typename: 'FitnessWeight',
    id: `w${i}`,
    weight_value: Math.round((232 - (23 - n) * 0.55 + Math.sin(i) * 0.8) * 10) / 10,
    log_date: daysAgo(n * 3),
    notes: i === 2 ? 'Morning, before coffee' : null,
    source: n * 3 <= 30 ? 'arboleaf_xlsx' : 'manual',
    formatted_date: daysAgo(n * 3),
  };
}).reverse();

// ── Body composition ──────────────────────────────────────────────────────
// A daily scan for 30 days: weight 222 → ~218, body fat ~36 % with the
// ±1 % hydration swing a bioimpedance scale really has. `scan(n)` is n days ago.
const scan = (n, k = 0) => {
  const t = 30 - n; // days since the first scan
  const water = Math.sin(n * 1.7 + k) * 0.9; // hydration noise, lb of "fat"
  const weight = Math.round((222 - t * 0.13 + Math.sin(n * 2.3 + k) * 1.1) * 10) / 10;
  const fat = Math.round((80.5 - t * 0.1 + water) * 10) / 10;
  const lean = Math.round((weight - fat) * 10) / 10;
  return {
    __typename: 'BodyComposition',
    id: `bc${n}-${k}`,
    measured_at: `${daysAgo(n)}T12:${String(10 + k).padStart(2, '0')}:00.000Z`,
    log_date: `${daysAgo(n)}T00:00:00.000Z`,
    source: 'arboleaf_xlsx',
    weight_value: weight,
    body_fat_mass_lb: fat,
    body_water_l: Math.round(lean * 0.73 * 0.4536 * 10) / 10,
    skeletal_muscle_lb: Math.round(lean * 0.56 * 10) / 10,
    visceral_fat_index: 12,
    device_name: 'Arboleaf CS20M',
    derived: {
      __typename: 'BodyCompDerived',
      fat_free_mass_lb: lean,
      body_fat_pct: Math.round((fat / weight) * 1000) / 10,
      body_water_pct: Math.round(((lean * 0.73) / weight) * 1000) / 10,
      skeletal_muscle_pct: Math.round(((lean * 0.56) / weight) * 1000) / 10,
      bmr_kcal: Math.round(370 + 21.6 * lean * 0.4536),
    },
  };
};

const toPoint = (s) => ({
  date: s.log_date.slice(0, 10),
  weight_lb: s.weight_value,
  fat_mass_lb: s.body_fat_mass_lb,
  lean_mass_lb: s.derived.fat_free_mass_lb,
  body_fat_pct: s.derived.body_fat_pct,
  skeletal_muscle_lb: s.skeletal_muscle_lb,
  body_water_pct: s.derived.body_water_pct,
  visceral_fat_index: s.visceral_fat_index,
  bmr_kcal: s.derived.bmr_kcal,
});

const typedWindow = (w) => (w ? { __typename: 'BodyCompWindow', ...w } : null);

export function bodyCompSummary(scans) {
  const points = scans.map(toPoint);
  const current = bodyCompCurrent(points);
  const change = bodyCompChange(points);
  return {
    __typename: 'BodyCompSummary',
    total_scans: scans.length,
    first_scan_at: scans[0]?.measured_at ?? null,
    latest_scan_at: scans[scans.length - 1]?.measured_at ?? null,
    current: typedWindow(current),
    change: {
      __typename: 'BodyCompChange',
      ...change,
      baseline: typedWindow(change.baseline),
      latest: typedWindow(change.latest),
    },
    bmr: {
      __typename: 'BodyCompBmr',
      bmr: current?.bmr_kcal ?? null,
      source: 'scan',
      lean_mass_lb: current?.lean_mass_lb ?? null,
      scans: current?.scans ?? 0,
      scan_age_days: 0,
    },
  };
}

// A month of scans: the change card has numbers.
export const BODY_COMP_SCANS = Array.from({ length: 31 }, (_, i) => scan(30 - i));
export const BODY_COMP_SUMMARY = bodyCompSummary(BODY_COMP_SCANS);

// Chef's real shape on 2026-09-22: eight scans over a week, four of them on
// one day — the change card must say WHEN, not a number.
export const BODY_COMP_SCANS_EARLY = [7, 6, 6, 6, 6, 4, 2, 0].map((n, i) => scan(n, i));
export const BODY_COMP_SUMMARY_EARLY = bodyCompSummary(BODY_COMP_SCANS_EARLY);

export const BPS = Array.from({ length: 14 }, (_, i) => ({
  __typename: 'BloodPressure',
  id: `bp${i}`,
  systolic: 118 + ((i * 5) % 17),
  diastolic: 74 + ((i * 3) % 11),
  pulse: 62 + ((i * 2) % 9),
  log_date: daysAgo(i * 2),
  notes: null,
}));

// ── Garmin trends (GET /api/influx/trends, REST — not GraphQL) ───────────
// 90 invented days, oldest first, shaped as influxService.getTrends documents
// (FITNESSGEEK_TRENDS_PLAN §3). Resting HR drifts down ~4 bpm and HRV up over
// the quarter, with day-to-day wobble; the watch was off the wrist at night
// for 17 days mid-range (sleep, HRV and resting HR are null there), so the
// sparklines must BREAK rather than draw across the gap.
const NIGHTS_OFF = new Set(Array.from({ length: 17 }, (_, i) => 48 - i)); // days-ago 32…48
export const INFLUX_TRENDS = {
  available: true,
  days: Array.from({ length: 90 }, (_, i) => {
    const n = 89 - i; // days ago
    const t = i / 89; // 0 → 1 across the range
    const off = NIGHTS_OFF.has(n);
    const r1 = (k) => Math.round(k);
    // Deterministic day-to-day scatter in [-1, 1): readings jump around like
    // real ones, so the 7-day line is visibly calmer than any single day.
    const z = (k) => { const x = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453; return (x - Math.floor(x)) * 2 - 1; };
    const weekend = [0, 6].includes(new Date(`${daysAgo(n)}T12:00:00Z`).getUTCDay());
    return {
      date: daysAgo(n),
      restingHR: off ? null : r1(61 - 4 * t + z(1) * 2),
      overnightHRV: off ? null : r1(38 + 7 * t + z(2) * 6),
      sleepScore: off ? null : r1(71 + 6 * t + z(3) * 9),
      sleepHours: off ? null : Math.round((6.6 + 0.5 * t + z(4) * 0.8) * 10) / 10,
      steps: r1(7200 + 1600 * t + (weekend ? 2500 : 0) + z(5) * 1800),
      moderateMin: Math.max(0, r1(16 + 8 * t + z(6) * 12)),
      vigorousMin: weekend ? r1(18 + 10 * t) : 0,
      activeKcal: r1(420 + 90 * t + z(7) * 150),
      stressMean: r1(34 - 5 * t + z(8) * 8),
      bodyBatteryHigh: off ? null : r1(74 + 8 * t + z(9) * 10),
      bodyBatteryLow: r1(21 + 3 * t + z(10) * 6),
      fitnessAge: i % 7 === 0 ? (i < 45 ? 49 : 47) : null,
    };
  }),
  fitnessAge: { current: 47, chronological: 44, achievable: 39 },
  activeKcal30: { mean: 498, days: 30 },
};

export const DERIVED = {
  __typename: 'DerivedMacros',
  todayIndex: (today.getDay() + 6) % 7,
  calories: { __typename: 'DerivedCalories', daily: 2100, weekly_schedule: [2100, 2100, 2100, 2100, 2100, 2400, 2400] },
  fixed: { __typename: 'DerivedFixed', protein_g: 156, fat_g: 78, protein_kcal: 624, fat_kcal: 702 },
  rules: {
    __typename: 'DerivedRules', goal_weight_lbs: 195, protein_g_per_lb: 0.8, fat_g_per_lb: 0.4,
    calorie_target_mode: 'auto', activity_eatback_fraction: 0.5, activity_eatback_cap_kcal: 400,
  },
  today: {
    __typename: 'DerivedDay', dayIndex: (today.getDay() + 6) % 7, base_calories: 2100,
    activity_add_kcal: 240, target_calories: 2340, protein_g: 156, fat_g: 78, carbs_g: 148,
  },
  weekly: Array.from({ length: 7 }, (_, i) => ({
    __typename: 'DerivedDay', dayIndex: i, base_calories: 2100, activity_add_kcal: 200,
    target_calories: 2300, protein_g: 156, fat_g: 78, carbs_g: 145,
  })),
  // One-day changes to a day's target; none in the standing fixture.
  day_overrides: [],
};

const totals = FOOD_LOGS.reduce((acc, l) => {
  const s = l.servings;
  acc.calories += l.nutrition.calories_per_serving * s;
  acc.protein_grams += l.nutrition.protein_grams * s;
  acc.carbs_grams += l.nutrition.carbs_grams * s;
  acc.fat_grams += l.nutrition.fat_grams * s;
  acc.fiber_grams += l.nutrition.fiber_grams * s;
  return acc;
}, { calories: 0, protein_grams: 0, carbs_grams: 0, fat_grams: 0, fiber_grams: 0 });

export const DAILY_SUMMARY = {
  __typename: 'DailySummary',
  date: TODAY,
  calorieGoal: 2340,
  totals: {
    __typename: 'NutritionTotals',
    calories: Math.round(totals.calories), protein_grams: Math.round(totals.protein_grams),
    carbs_grams: Math.round(totals.carbs_grams), fat_grams: Math.round(totals.fat_grams),
    fiber_grams: Math.round(totals.fiber_grams), net_carbs_grams: Math.round(totals.carbs_grams - totals.fiber_grams),
    sugar_grams: 21, sodium_mg: 1980,
  },
  meals: {
    __typename: 'MealTotals',
    breakfast: { __typename: 'MealTotal', calories: 211, protein_grams: 18, carbs_grams: 14, fat_grams: 10 },
    lunch: { __typename: 'MealTotal', calories: 720, protein_grams: 46, carbs_grams: 56, fat_grams: 33 },
    dinner: { __typename: 'MealTotal', calories: 585, protein_grams: 43, carbs_grams: 12, fat_grams: 42 },
    snack: { __typename: 'MealTotal', calories: 164, protein_grams: 6, carbs_grams: 6, fat_grams: 14 },
  },
};

export const FOODS = [
  { __typename: 'FitnessFood', id: 'f1', name: 'Greek Yogurt, Plain Whole Milk', brand: 'Fage', serving_size: 170, serving_unit: 'g', nutrition: nut(190, 18, 8, 10, 0), barcode: '0891234500017', is_verified: true },
  { __typename: 'FitnessFood', id: 'f2', name: 'Ribeye Steak, grilled', brand: null, serving_size: 113, serving_unit: 'g', nutrition: nut(310, 26, 0, 23, 0), barcode: null, is_verified: true },
  { __typename: 'FitnessFood', id: 'f3', name: 'Almonds, raw', brand: 'Blue Diamond', serving_size: 28, serving_unit: 'g', nutrition: nut(164, 6, 6, 14, 3.5), barcode: '0410000010101', is_verified: false },
  { __typename: 'FitnessFood', id: 'f4', name: 'Sourdough Bread', brand: 'Boudin', serving_size: 50, serving_unit: 'g', nutrition: nut(120, 4, 22, 1, 1), barcode: null, is_verified: false },
];

export const OPS = {
  GetFitnessUserSettings: { fitnessUserSettings: SETTINGS },
  // Whose session the gateway sees (offline/sessionOwner.js). The same person
  // `/api/me` names in lib/net.mjs, or the queue holds its food back.
  GetFitnessSessionOwner: { fitnessUserSettings: { user_id: 'u1' } },
  UpdateFitnessUserSettings: { updateFitnessUserSettings: { __typename: 'FitnessUserSettings', id: 'us1', theme: 'dark' } },
  GetFoodLogs: foodLogsFor(FOOD_LOGS, HISTORY),
  GetFoodLogActivity: { foodLogs: FOOD_LOGS.map((l) => ({ __typename: 'FoodLog', id: l.id, log_date: l.log_date })) },
  GetFitnessExperience: { fitnessUserSettings: EXPERIENCE },
  GetFitnessWeights: { fitnessWeights: WEIGHTS },
  GetBodyCompositionSummary: { bodyCompositionSummary: BODY_COMP_SUMMARY },
  GetBodyCompositions: { bodyCompositions: BODY_COMP_SCANS },
  // The weight edit dialog's save (scene 13 does not click Save, but a stray
  // Enter must not log an unstubbed op).
  UpdateFitnessWeight: (vars) => ({
    updateFitnessWeight: { ...(WEIGHTS.find((w) => w.id === vars.id) || WEIGHTS[0]), ...(vars.input || {}) },
  }),
  GetBps: { bloodPressures: BPS },
  GetDerivedMacros: { derivedMacros: DERIVED },
  GetDailySummary: { dailySummary: DAILY_SUMMARY },
  GetWeeklySummary: { weeklySummary: {} },
  GetActiveNutritionGoals: { activeNutritionGoals: null },
  GetFitnessFoods: { fitnessFoods: FOODS },
  // The composer's writes (a tapped row, "Make it 2", a Fix, Undo). Echoed
  // back with an id, as the gateway would.
  AddFoodLog: (vars) => ({ addFoodLog: { ...FOOD_LOGS[0], id: 'log-added', meal_type: vars.input?.meal_type || 'lunch', servings: vars.input?.servings ?? 1 } }),
  UpdateFoodLog: (vars) => ({ updateFoodLog: { ...FOOD_LOGS[0], id: vars.id, ...(vars.input?.servings != null ? { servings: vars.input.servings } : {}) } }),
  DeleteFoodLog: { deleteFoodLog: true },
  LogMeal: { logMeal: [{ ...FOOD_LOGS[0], id: 'log-meal-1' }, { ...FOOD_LOGS[0], id: 'log-meal-2' }] },
  GetFitnessFood: { fitnessFood: FOODS[0] },
  GetFitnessMeals: { fitnessMeals: SAVED_MEALS },
  GetFitnessMedications: { fitnessMedications: MEDS },
  // Settings › Reminders, as for a person who never turned one on.
  GetFitnessReminders: { fitnessReminders: remindersOf() },
  GetPushVapidKey: { pushVapidKey: 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U' },
  SaveFitnessPushSubscription: { saveFitnessPushSubscription: { __typename: 'FitnessPushSubscription', id: 'ps1' } },
  GetLoginStreak: { loginStreak: { __typename: 'LoginStreak', currentStreak: 12, longestStreak: 31, lastLoginDate: TODAY, streakStartDate: daysAgo(11) } },
  // The dashboard records a login on mount; without this the harness logs an
  // unstubbed op on every run.
  RecordLoginStreak: { recordLoginStreak: { __typename: 'LoginStreak', currentStreak: 12, longestStreak: 31, lastLoginDate: TODAY, streakStartDate: daysAgo(11) } },
  GetFitnessHousehold: {
    fitnessHousehold: {
      __typename: 'Household', household_id: 'h1', display_name: 'Chef',
      share_food_logs: true, share_weight: false, share_meals: true,
      members: [
        { __typename: 'HouseholdMember', user_id: 'u2', display_name: 'Sarah', shares_food_logs: true, shares_meals: true },
      ],
    },
  },
  // Sarah shares food logs: a whole day, so "Same as Sarah's dinner" (L7),
  // Copy Meal's "Whose log" and the household view all have something real.
  GetHouseholdMemberLogs: (vars = {}) => ({ fitnessHouseholdMemberLogs: sarahDay(vars.date || TODAY) }),
  GetGarminStatus: { garminStatus: { __typename: 'GarminStatus', enabled: true, hasCredentials: true, hasTokens: true, lastConnectedAt: daysAgo(0) } },
  GetGarminDaily: {
    garminDaily: {
      __typename: 'GarminDaily', date: TODAY, steps: 8421, calories: 2632, activeCalories: 512,
      restingHeartRate: 54, distance: 6.1, floors: 12, intensityMinutes: 44,
    },
  },
  GetGarminSleep: { garminSleep: null },
  GetGarminActivities: { garminActivities: [] },
  // Reports (/reports). Five of seven days logged, today (n = 0) one breakfast
  // in, so the averages have a day to leave out. The plan (DERIVED) says 2,300
  // on every weekday: two days on target, one under, one over.
  GetFoodReportOverview: {
    fitnessFoodReportOverview: {
      range: { start: daysAgo(6).slice(0, 10), end: TODAY, days: 7 },
      totals: {},
      averages: { calories: 1885, protein: 130, carbs: 120, fat: 58, fiber: 18, sugar: 28, sodium: 1700, net_carbs: 102 },
      daily: [6, 5, 3, 1, 0].map((n, i) => ({
        date: daysAgo(n).slice(0, 10),
        calories: [2250, 2290, 1840, 2640, 405][i],
        protein: [150, 171, 138, 166, 25][i], carbs: [140, 150, 119, 170, 21][i],
        fat: [76, 78, 59, 90, 10][i], fiber: [20, 24, 19, 25, 2][i], sugar: [30, 36, 29, 41, 4][i],
        sodium: [2100, 1950, 1800, 2600, 210][i], net_carbs: [120, 126, 100, 145, 19][i], entries: [8, 9, 6, 10, 2][i],
      })),
      // Summed over the range, as the gateway sends them (the page divides
      // by days logged).
      meals: {
        breakfast: { calories: 2100, protein: 140, count: 5 }, lunch: { calories: 3050, protein: 290, count: 5 },
        dinner: { calories: 3100, protein: 330, count: 5 }, snack: { calories: 550, protein: 50, count: 3 },
      },
      topFoods: [
        { name: 'Greek yogurt, plain', count: 5, calories: 650 },
        { name: 'Chicken breast, grilled', count: 4, calories: 1100 },
      ],
      goalCompliance: { calories: { goal: 2300, daysWithin: 2, percentage: 40 } },
      targets: { calories: 2300, protein: 178, carbs: 150, fat: 77, fiber: 25 },
      days_logged: 5,
    },
  },
  GetFoodReportTrends: {
    fitnessFoodReportTrends: {
      range: { start: daysAgo(6).slice(0, 10), end: TODAY, days: 7 },
      daily: [], rolling: [], weights: [],
      highlights: [],
    },
  },
  GetWeeklyInsightReport: { fitnessInsightsWeeklyReport: null },
};

// The calorie wizard reads age, height and sex from the baseGeek profile
// (`/api/me`); without them its "Next" is disabled and a re-run can't reach
// the old-vs-new card (scene 15).
export const USER = {
  ...DEFAULT_USER,
  profile: { age: 44, height: '6\'1"', gender: 'male' },
};

/** OPS with the settings document's nutrition_goal patched — for page-scoped stubs. */
export const opsWithPlan = (patch, extra = {}) => ({
  ...OPS,
  GetFitnessUserSettings: {
    fitnessUserSettings: { ...SETTINGS, nutrition_goal: { ...SETTINGS.nutrition_goal, ...patch } },
  },
  ...extra,
});

// ── The food composer (REVIEW_2026-10 §4) ──────────────────────────────
// REST shapes, as /api/foods/suggest and /api/foods?search= return them.
const restFood = (id, name, brand, cal, size, unit, source = 'usda', extra = {}) => ({
  id, kind: 'food', name, brand, source,
  serving: { size, unit },
  nutrition: { calories_per_serving: cal, protein_grams: 10, carbs_grams: 12, fat_grams: 5, ...(extra.macros || {}) },
  ...extra,
});
/** Wave one for "fage": her own row first, then the catalog. */
export const SUGGEST_FAGE = [
  restFood('f1', 'Greek Yogurt, Plain Whole Milk', 'Fage', 190, 170, 'g', 'custom', { shelf: 'recent' }),
  restFood('s2', 'Fage Total 2% Greek Yogurt, Plain Lowfat', 'Fage', 150, 170, 'g', 'openfoodfacts'),
  restFood('s3', 'Fage Total 0% Greek Yogurt, Plain Nonfat', 'Fage', 90, 170, 'g', 'openfoodfacts'),
];
/** Wave two for "fage": more brands, plus one the first wave already had. */
export const DEEP_FAGE = [
  restFood('d1', 'Fage Total 5% Greek Yogurt', 'Fage', 190, 170, 'g', 'fatsecret'),
  restFood('s2', 'Fage Total 2% Greek Yogurt, Plain Lowfat', 'Fage', 150, 170, 'g', 'openfoodfacts'),
  restFood('d3', 'Fage TruBlend Vanilla', 'Fage', 110, 150, 'g', 'openfoodfacts'),
  restFood('d4', 'Fage Total Split Cup, Strawberry', 'Fage', 140, 150, 'g', 'fatsecret'),
  restFood('d5', 'Greek Yogurt, Fage, Honey', 'Fage', 270, 150, 'g', 'usda'),
  restFood('d6', 'Fage BestSelf Lactose Free', 'Fage', 110, 150, 'g', 'openfoodfacts'),
];
/** Long catalog names, as OpenFoodFacts spells them (L13, A4): "chicken", "bar", "queso". */
export const SUGGEST_LONG = [
  restFood('f-off1', 'Breaded Southern Fried Chicken Breast', 'Tyson', 260, 112, 'g', 'custom', { shelf: 'recent', macros: { protein_grams: 19, carbs_grams: 14, fat_grams: 14 } }),
  restFood('o2', 'CHOCOLATE PEANUT BUTTER protein bar', 'ONE', 220, 60, 'g', 'openfoodfacts', { macros: { protein_grams: 20, carbs_grams: 23, fat_grams: 8 } }),
  restFood('o3', 'Queso Quesadilla Cheese', 'Cacique', 110, 28, 'g', 'openfoodfacts', { macros: { protein_grams: 6, carbs_grams: 1, fat_grams: 9 } }),
  restFood('s2', 'Fage Total 2% Greek Yogurt, Plain Lowfat', 'Fage', 150, 170, 'g', 'openfoodfacts', { macros: { protein_grams: 17, carbs_grams: 6, fat_grams: 4 } }),
  restFood('s3', 'Fage Total 0% Greek Yogurt, Plain Nonfat', 'Fage', 90, 170, 'g', 'openfoodfacts', { macros: { protein_grams: 18, carbs_grams: 5, fat_grams: 0 } }),
];

/** Suggest for the soup sentence: what "Or pick an exact food" counts. */
export const SUGGEST_SOUP = [
  { kind: 'meal', id: 'meal-1', name: 'Soup and crackers lunch', meal_type: 'lunch', food_count: 2, nutrition: { calories_per_serving: 350 }, source: 'meal' },
  restFood('c1', 'Chicken Noodle Soup', 'Campbell\'s', 120, 1, 'cup', 'local'),
  restFood('c2', 'Saltine Crackers', 'Premium', 60, 5, 'crackers', 'local'),
];
/** POST /api/logs/describe for "a bowl of chicken soup and some crackers". */
export const DESCRIBED_SOUP = {
  logged: [
    { logId: 'desc-soup', name: 'Chicken soup, 1 bowl', servings: 1, loggedServings: 1, mealType: 'lunch', calories: 220,
      nutrition: { calories_per_serving: 220, protein_grams: 14, carbs_grams: 20, fat_grams: 8 }, source: 'estimate', flags: [] },
    { logId: 'desc-crk', name: 'Crackers, about 6', servings: 6, loggedServings: 1, mealType: 'lunch', calories: 130,
      nutrition: { calories_per_serving: 130, protein_grams: 3, carbs_grams: 22, fat_grams: 3 }, source: 'estimate', flags: [] },
  ],
  skipped: [],
  logIds: ['desc-soup', 'desc-crk'],
  questions: [],
  totalCalories: 350,
  dayHint: null,
  dayWords: [],
};

export async function routes(ctx, { base, scheme, viewport } = {}) {
  await sessionRoutes(ctx, USER);
  // Every load starts with an empty phone: the app keeps the last copy of a
  // day and food waiting to be sent in IndexedDB, and one context serves every
  // scene. A scene that reloads on purpose sets the flag (scenes-offline.mjs).
  await ctx.addInitScript(() => {
    try {
      if (!sessionStorage.getItem('fg-harness-keep')) indexedDB.deleteDatabase('geeksuite-offline:fitnessgeek:u1');
    } catch { /* blocked */ }
  });
  await graphqlRoute(ctx, withHistoryBounds(OPS));
  // After sessionRoutes: its catch-all `/api/` answers `{ success, data: {} }`,
  // and a later route wins. Reports' Body & recovery reads this.
  await ctx.route('**/api/influx/trends*', (r) => json(r, INFLUX_TRENDS));
  // The dose log (REST): today's doses, and a tick's write echoed back.
  await ctx.route('**/api/meds/logs/by-date*', (r) => json(r, { success: true, data: MED_LOGS }));
  await ctx.route('**/api/meds/logs/range*', (r) => json(r, { success: true, data: [] }));
  await ctx.route(/\/api\/meds\/[^/]+\/logs$/, (r) => json(r, {
    success: true,
    data: { _id: 'ml-new', ...(r.request().postDataJSON?.() || {}), created_at: new Date().toISOString() },
  }));
}

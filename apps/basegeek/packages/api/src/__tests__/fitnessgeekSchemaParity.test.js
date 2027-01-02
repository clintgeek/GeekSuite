/**
 * fitnessgeekSchemaParity.test.js — the table-driven tripwire for the
 * fitnessgeek model consolidation (DOCS/FITNESSGEEK_MODEL_CONSOLIDATION.md).
 *
 * fitnessgeek's backend and basegeek's GraphQL gateway declare Mongoose models
 * against THE SAME collections in the SAME `fitnessgeek` database. Mongoose
 * runs strict mode by default: an unknown path in a `$set` is dropped
 * silently, not rejected. So when two copies of a schema drift, writes through
 * the copy that doesn't know a field return HTTP 200 and persist nothing. That
 * is exactly how `nutrition_goal.keto` evaporated in April 2026.
 *
 * The field sets now live in @geeksuite/schemas and both models build from
 * them. This suite fails the moment either side stops doing that.
 *
 * `UserSettings` — the first pair, consolidated 2026-09-05 — has its own
 * dedicated suite (`userSettingsSchemaParity.test.js`) because its
 * write-through cases are about specific historical fields. This file is the
 * general harness: to add pair 3..10, add a row to PAIRS below.
 *
 * The fitnessgeek half of the tripwire is
 * `apps/fitnessgeek/backend/src/__tests__/models/sharedSchemaParity.test.js`.
 * That suite is hermetic (no Mongo, no network), so it does source-level
 * checks; the real two-model comparison and the write-through live here, on
 * the in-memory Mongo this package's jest globalSetup provides.
 */

import mongoose from 'mongoose';

// ---------------------------------------------------------------------------
// The pairs under test. Add a row per consolidated model.
// ---------------------------------------------------------------------------

const { default: WeightGraphQL } = await import('../graphql/fitnessgeek/models/Weight.js');
const { default: WeightRest } = await import(
  '../../../../../fitnessgeek/backend/src/models/Weight.js'
);
const { default: weightShared } = await import('@geeksuite/schemas/fitnessgeek/weight');

const { default: BloodPressureGraphQL } = await import(
  '../graphql/fitnessgeek/models/BloodPressure.js'
);
const { default: BloodPressureRest } = await import(
  '../../../../../fitnessgeek/backend/src/models/BloodPressure.js'
);
const { default: bpShared } = await import('@geeksuite/schemas/fitnessgeek/bloodPressure');

const { default: MedicationGraphQL } = await import(
  '../graphql/fitnessgeek/models/Medication.js'
);
const { default: MedicationRest } = await import(
  '../../../../../fitnessgeek/backend/src/models/Medication.js'
);
const { default: medicationShared } = await import('@geeksuite/schemas/fitnessgeek/medication');

const { default: LoginStreakGraphQL } = await import(
  '../graphql/fitnessgeek/models/LoginStreak.js'
);
const { default: LoginStreakRest } = await import(
  '../../../../../fitnessgeek/backend/src/models/LoginStreak.js'
);
const { default: loginStreakShared } = await import('@geeksuite/schemas/fitnessgeek/loginStreak');

const { default: WeightGoalsGraphQL } = await import(
  '../graphql/fitnessgeek/models/WeightGoals.js'
);
const { default: WeightGoalsRest } = await import(
  '../../../../../fitnessgeek/backend/src/models/WeightGoals.js'
);
const { default: weightGoalsShared } = await import('@geeksuite/schemas/fitnessgeek/weightGoals');

const { default: NutritionGoalsGraphQL } = await import(
  '../graphql/fitnessgeek/models/NutritionGoals.js'
);
const { default: NutritionGoalsRest } = await import(
  '../../../../../fitnessgeek/backend/src/models/NutritionGoals.js'
);
const { default: nutritionGoalsShared } = await import(
  '@geeksuite/schemas/fitnessgeek/nutritionGoals'
);

const { default: MealGraphQL } = await import('../graphql/fitnessgeek/models/Meal.js');
const { default: MealRest } = await import(
  '../../../../../fitnessgeek/backend/src/models/Meal.js'
);
const { default: mealShared } = await import('@geeksuite/schemas/fitnessgeek/meal');

// Pair 8. Also the model `Meal`'s list statics `.populate()` through its ref,
// so importing it here registers `FoodItem` on the gateway's connection —
// without that, `populate` throws MissingSchemaError and the Meal statics
// tests below would pass for the wrong reason.
const { default: FoodItemGraphQL } = await import('../graphql/fitnessgeek/models/FoodItem.js');
const { default: FoodItemRest } = await import(
  '../../../../../fitnessgeek/backend/src/models/FoodItem.js'
);
const { default: foodItemShared } = await import('@geeksuite/schemas/fitnessgeek/foodItem');

// Pair 9.
const { default: FoodLogGraphQL } = await import('../graphql/fitnessgeek/models/FoodLog.js');
const { default: FoodLogRest } = await import(
  '../../../../../fitnessgeek/backend/src/models/FoodLog.js'
);
const { default: foodLogShared } = await import('@geeksuite/schemas/fitnessgeek/foodLog');

// Pair 10. `UserSettings` is imported only so the recompute can read
// `nutrition_goal` off this connection — it is not under test here (it has its
// own suite next door).
const { default: DailySummaryGraphQL } = await import(
  '../graphql/fitnessgeek/models/DailySummary.js'
);
const { default: DailySummaryRest } = await import(
  '../../../../../fitnessgeek/backend/src/models/DailySummary.js'
);
const { default: dailySummaryShared } = await import(
  '@geeksuite/schemas/fitnessgeek/dailySummary'
);
const { default: UserSettingsGraphQL } = await import(
  '../graphql/fitnessgeek/models/UserSettings.js'
);

// Pair 11.
const { default: BodyCompositionGraphQL } = await import(
  '../graphql/fitnessgeek/models/BodyComposition.js'
);
const { default: BodyCompositionRest } = await import(
  '../../../../../fitnessgeek/backend/src/models/BodyComposition.js'
);
const { default: bodyCompositionShared } = await import(
  '@geeksuite/schemas/fitnessgeek/bodyComposition'
);

const OWNER = String(new mongoose.Types.ObjectId());

const PAIRS = [
  {
    name: 'Weight',
    Rest: WeightRest,
    GraphQL: WeightGraphQL,
    createSchema: weightShared.createWeightSchema,
    // Every declared path, so a silently-dropped one is named by the failure.
    expectedPaths: [
      'userId',
      'weight_value',
      'log_date',
      'notes',
      'source',
      'created_at',
      'updated_at',
    ],
    expectedVirtuals: ['formatted_date'],
    serializesVirtuals: true,
    ownerField: 'userId',
    // A document each side must accept and persist whole.
    doc: () => ({
      userId: OWNER,
      weight_value: 184.4,
      log_date: new Date('2026-09-05T00:00:00.000Z'),
      notes: 'post-consolidation probe',
    }),
    // The field a drifted copy would have eaten.
    probe: (doc) => ({ weight_value: doc.weight_value, notes: doc.notes }),
  },
  {
    name: 'BloodPressure',
    Rest: BloodPressureRest,
    GraphQL: BloodPressureGraphQL,
    createSchema: bpShared.createBloodPressureSchema,
    expectedPaths: [
      'userId',
      'systolic',
      'diastolic',
      'pulse',
      'log_date',
      'measured_at',
      'notes',
      'created_at',
      'updated_at',
    ],
    expectedVirtuals: ['formatted_date', 'status'],
    serializesVirtuals: true,
    ownerField: 'userId',
    doc: () => ({
      userId: OWNER,
      systolic: 128,
      diastolic: 78,
      pulse: 61,
      log_date: new Date('2026-09-05T00:00:00.000Z'),
      measured_at: new Date('2026-09-05T08:01:00.000Z'),
      notes: 'post-consolidation probe',
    }),
    probe: (doc) => ({ pulse: doc.pulse, notes: doc.notes, measured_at: new Date(doc.measured_at).toISOString() }),
  },
  {
    name: 'Medication',
    Rest: MedicationRest,
    GraphQL: MedicationGraphQL,
    createSchema: medicationShared.createMedicationSchema,
    // `updatedAt` (camel) alongside `created_at` (snake) is what both shipped
    // copies declared. See the shared module's header before "fixing" it.
    expectedPaths: [
      'user_id',
      'display_name',
      'is_supplement',
      'med_type',
      'rxcui',
      'ingredient_name',
      'brand_name',
      'form',
      'route',
      'strength',
      'dose_value',
      'dose_unit',
      'sig',
      'times_of_day',
      'schedule_kind',
      'schedule_days',
      'stopped_on',
      'past_schedules',
      'deleted_at',
      'suggested_indications',
      'user_indications',
      'supply_start_date',
      'days_supply',
      'notes',
      'created_at',
      'updatedAt',
    ],
    // No virtual is declared; both copies still pass `virtuals: true`, so
    // mongoose's automatic `id` is serialized and nothing else is.
    expectedVirtuals: [],
    serializesVirtuals: true,
    ownerField: 'user_id',
    doc: () => ({
      user_id: OWNER,
      display_name: 'Metformin 500mg',
      med_type: 'rx',
      rxcui: '860975',
      times_of_day: ['morning', 'bedtime'],
      user_indications: ['type 2 diabetes'],
      supply_start_date: new Date('2026-09-01T00:00:00.000Z'),
      days_supply: 90,
      notes: 'post-consolidation probe',
    }),
    // times_of_day and days_supply are the ones a drifted copy would eat.
    probe: (doc) => ({
      times_of_day: [...doc.times_of_day],
      days_supply: doc.days_supply,
      rxcui: doc.rxcui,
      notes: doc.notes,
    }),
  },
  {
    name: 'LoginStreak',
    Rest: LoginStreakRest,
    GraphQL: LoginStreakGraphQL,
    createSchema: loginStreakShared.createLoginStreakSchema,
    // Four timestamp paths: `created_at`/`updated_at` by hand, plus
    // `createdAt`/`updatedAt` from `timestamps: true`. Both copies did this.
    expectedPaths: [
      'user_id',
      'current_streak',
      'longest_streak',
      'last_login_date',
      'streak_start_date',
      'created_at',
      'updated_at',
      'createdAt',
      'updatedAt',
    ],
    expectedVirtuals: [],
    serializesVirtuals: false,
    ownerField: 'user_id',
    doc: () => ({
      user_id: OWNER,
      current_streak: 6,
      longest_streak: 11,
      last_login_date: new Date('2026-09-05T00:00:00.000Z'),
      streak_start_date: new Date('2026-08-31T00:00:00.000Z'),
    }),
    probe: (doc) => ({
      current_streak: doc.current_streak,
      longest_streak: doc.longest_streak,
      streak_start_date: doc.streak_start_date,
    }),
  },
  {
    name: 'WeightGoals',
    Rest: WeightGoalsRest,
    GraphQL: WeightGoalsGraphQL,
    createSchema: weightGoalsShared.createWeightGoalsSchema,
    expectedPaths: [
      'user_id',
      'startWeight',
      'targetWeight',
      'startDate',
      'goalDate',
      'is_active',
      'created_at',
      'updated_at',
    ],
    expectedVirtuals: [],
    serializesVirtuals: false,
    ownerField: 'user_id',
    doc: () => ({
      user_id: OWNER,
      startWeight: 212.5,
      targetWeight: 185,
      startDate: new Date('2026-09-01T00:00:00.000Z'),
      goalDate: new Date('2026-12-01T00:00:00.000Z'),
      is_active: true,
    }),
    probe: (doc) => ({
      startWeight: doc.startWeight,
      targetWeight: doc.targetWeight,
      goalDate: doc.goalDate,
      is_active: doc.is_active,
    }),
  },
  {
    name: 'NutritionGoals',
    Rest: NutritionGoalsRest,
    GraphQL: NutritionGoalsGraphQL,
    createSchema: nutritionGoalsShared.createNutritionGoalsSchema,
    // NOT `UserSettings.nutrition_goal` — a different collection with a
    // different field set. See the shared module's header.
    expectedPaths: [
      'user_id',
      'calories',
      'protein_grams',
      'carbs_grams',
      'fat_grams',
      'fiber_grams',
      'sugar_grams',
      'sodium_mg',
      'start_date',
      'end_date',
      'is_active',
      'created_at',
      'updated_at',
    ],
    expectedVirtuals: [],
    serializesVirtuals: false,
    ownerField: 'user_id',
    doc: () => ({
      user_id: OWNER,
      calories: 2100,
      protein_grams: 165,
      carbs_grams: 40,
      fat_grams: 140,
      fiber_grams: 25,
      sugar_grams: 30,
      sodium_mg: 2300,
      start_date: new Date('2026-09-01T00:00:00.000Z'),
      end_date: new Date('2026-12-01T00:00:00.000Z'),
      is_active: true,
    }),
    // Every macro is a path a drifted copy could have eaten silently.
    probe: (doc) => ({
      calories: doc.calories,
      protein_grams: doc.protein_grams,
      carbs_grams: doc.carbs_grams,
      fat_grams: doc.fat_grams,
      fiber_grams: doc.fiber_grams,
      sugar_grams: doc.sugar_grams,
      sodium_mg: doc.sodium_mg,
      end_date: doc.end_date,
    }),
  },
  {
    name: 'Meal',
    Rest: MealRest,
    GraphQL: MealGraphQL,
    createSchema: mealShared.createMealSchema,
    // The only model in the set with no schema options at all: `created_at`
    // and `updated_at` are ordinary declared paths, not `timestamps`.
    expectedPaths: [
      'user_id',
      'name',
      'meal_type',
      'food_items',
      'is_deleted',
      'created_at',
      'updated_at',
    ],
    expectedVirtuals: [],
    serializesVirtuals: false,
    ownerField: 'user_id',
    doc: () => ({
      user_id: OWNER,
      name: 'Post-consolidation probe bowl',
      meal_type: 'lunch',
      food_items: [
        { food_item_id: new mongoose.Types.ObjectId(), servings: 2 },
        { food_item_id: new mongoose.Types.ObjectId(), servings: 0.5 },
      ],
      is_deleted: false,
    }),
    // `food_items` is a DocumentArray of a shared sub-schema — the one path in
    // this set whose contents a drifted copy would eat item-by-item.
    probe: (doc) => ({
      name: doc.name,
      meal_type: doc.meal_type,
      is_deleted: doc.is_deleted,
      servings: doc.food_items.map((i) => i.servings),
      refs: doc.food_items.map((i) => String(i.food_item_id)),
    }),
  },
  {
    name: 'FoodItem',
    Rest: FoodItemRest,
    GraphQL: FoodItemGraphQL,
    createSchema: foodItemShared.createFoodItemSchema,
    // `nutrition` and `serving` are nested OBJECTS, not sub-schemas, so
    // mongoose flattens them into dotted paths — unlike `Meal.food_items`,
    // which is a DocumentArray and needs its own comparison.
    expectedPaths: [
      'name',
      'brand',
      'barcode',
      'nutrition.calories_per_serving',
      'nutrition.protein_grams',
      'nutrition.carbs_grams',
      'nutrition.fat_grams',
      'nutrition.fiber_grams',
      'nutrition.sugar_grams',
      'nutrition.sodium_mg',
      'serving.size',
      'serving.unit',
      'source',
      'source_id',
      'user_id',
      'version_of',
      'copied_from',
      'corrected_from',
      'is_deleted',
      // A single nested sub-schema (recipes, RECIPES_PLAN.md) — one path.
      'recipe',
      'created_at',
      'updated_at',
    ],
    expectedVirtuals: ['totalCalories'],
    // No `toJSON`/`toObject` options: `totalCalories` is readable on the
    // document but is NOT on the wire. Both sides shipped it that way.
    serializesVirtuals: false,
    ownerField: 'user_id',
    doc: () => ({
      name: 'Post-consolidation probe bar',
      brand: 'ProbeCo',
      // Unique per run: `barcode` carries `unique: true, sparse: true`, so a
      // fixed literal would collide across the write-through cases.
      barcode: `probe-${new mongoose.Types.ObjectId()}`,
      nutrition: {
        calories_per_serving: 210,
        protein_grams: 21,
        carbs_grams: 4,
        fat_grams: 12,
        fiber_grams: 9,
        sugar_grams: 1,
        sodium_mg: 140,
      },
      serving: { size: 60, unit: 'g' },
      source: 'openfoodfacts',
      source_id: 'off-probe-1',
      user_id: OWNER,
      is_deleted: false,
    }),
    // `barcode` is the field the plan names for this pair — it is the dedupe
    // key, so a drifted copy eating it would fork the catalog.
    probe: (doc) => ({
      barcode: doc.barcode,
      source: doc.source,
      source_id: doc.source_id,
      calories: doc.nutrition.calories_per_serving,
      sodium: doc.nutrition.sodium_mg,
      serving: { size: doc.serving.size, unit: doc.serving.unit },
    }),
  },
  {
    name: 'FoodLog',
    Rest: FoodLogRest,
    GraphQL: FoodLogGraphQL,
    createSchema: foodLogShared.createFoodLogSchema,
    // `nutrition` is a nested OBJECT (dotted paths). `updatedAt` (camel)
    // beside `created_at` (snake) is the asymmetric rename both copies
    // shipped — the `Medication` quirk again. Spelled out so nobody
    // "fixes" it by accident.
    expectedPaths: [
      'user_id',
      'log_date',
      'meal_type',
      'food_item_id',
      'servings',
      'notes',
      'estimated',
      'client_id',
      'meal_log_id',
      'nutrition.calories_per_serving',
      'nutrition.protein_grams',
      'nutrition.carbs_grams',
      'nutrition.fat_grams',
      'nutrition.fiber_grams',
      'nutrition.sugar_grams',
      'nutrition.sodium_mg',
      'created_at',
      'updatedAt',
    ],
    expectedVirtuals: ['calculatedNutrition'],
    serializesVirtuals: true,
    ownerField: 'user_id',
    doc: () => ({
      user_id: OWNER,
      log_date: new Date('2026-09-05T00:00:00.000Z'),
      meal_type: 'lunch',
      food_item_id: new mongoose.Types.ObjectId(),
      servings: 1.5,
      notes: 'post-consolidation probe',
      nutrition: {
        calories_per_serving: 210,
        protein_grams: 21,
        carbs_grams: 4,
        fat_grams: 12,
        fiber_grams: 9,
        sugar_grams: 1,
        sodium_mg: 140,
      },
    }),
    // The stored nutrition snapshot is the point of this collection — it is
    // what a log keeps when the catalog row later changes — so it is what a
    // drifted copy would eat.
    probe: (doc) => ({
      meal_type: doc.meal_type,
      servings: doc.servings,
      notes: doc.notes,
      nutrition: {
        calories_per_serving: doc.nutrition.calories_per_serving,
        fiber_grams: doc.nutrition.fiber_grams,
        sodium_mg: doc.nutrition.sodium_mg,
      },
    }),
  },
  {
    name: 'DailySummary',
    Rest: DailySummaryRest,
    GraphQL: DailySummaryGraphQL,
    createSchema: dailySummaryShared.createDailySummarySchema,
    // 32 paths, every one of them a leaf of a nested OBJECT. This is the pair
    // the whole exercise is named after: `totals.net_carbs_grams` was missing
    // from the gateway's copy, and because `updateFromLogs` writes the whole
    // `totals` sub-document, reading a day through the gateway erased it.
    expectedPaths: [
      'user_id',
      'date',
      'totals.calories',
      'totals.protein_grams',
      'totals.carbs_grams',
      'totals.fat_grams',
      'totals.fiber_grams',
      'totals.net_carbs_grams',
      'totals.sugar_grams',
      'totals.sodium_mg',
      'meals.breakfast.calories',
      'meals.breakfast.protein_grams',
      'meals.breakfast.carbs_grams',
      'meals.breakfast.fat_grams',
      'meals.lunch.calories',
      'meals.lunch.protein_grams',
      'meals.lunch.carbs_grams',
      'meals.lunch.fat_grams',
      'meals.dinner.calories',
      'meals.dinner.protein_grams',
      'meals.dinner.carbs_grams',
      'meals.dinner.fat_grams',
      'meals.snack.calories',
      'meals.snack.protein_grams',
      'meals.snack.carbs_grams',
      'meals.snack.fat_grams',
      'goals_met.calories',
      'goals_met.protein',
      'goals_met.carbs',
      'goals_met.fat',
      'created_at',
      'updated_at',
    ],
    expectedVirtuals: [],
    serializesVirtuals: false,
    ownerField: 'user_id',
    doc: () => ({
      user_id: OWNER,
      date: new Date('2026-09-05T00:00:00.000Z'),
      totals: {
        calories: 1840,
        protein_grams: 142,
        carbs_grams: 46,
        fat_grams: 121,
        fiber_grams: 19,
        net_carbs_grams: 27,
        sugar_grams: 12,
        sodium_mg: 2410,
      },
      meals: {
        breakfast: { calories: 420, protein_grams: 32, carbs_grams: 8, fat_grams: 30 },
        lunch: { calories: 610, protein_grams: 48, carbs_grams: 14, fat_grams: 41 },
        dinner: { calories: 700, protein_grams: 54, carbs_grams: 18, fat_grams: 44 },
        snack: { calories: 110, protein_grams: 8, carbs_grams: 6, fat_grams: 6 },
      },
      goals_met: { calories: true, protein: true, carbs: false, fat: true },
    }),
    // `totals.net_carbs_grams` is the field the plan names for this pair: the
    // one a drifted copy actually ate in production.
    probe: (doc) => ({
      net_carbs: doc.totals.net_carbs_grams,
      fiber: doc.totals.fiber_grams,
      sodium: doc.totals.sodium_mg,
      lunch: doc.meals.lunch.calories,
      snack_fat: doc.meals.snack.fat_grams,
      goals_met: { ...doc.goals_met },
    }),
  },
  {
    name: 'BodyComposition',
    Rest: BodyCompositionRest,
    GraphQL: BodyCompositionGraphQL,
    createSchema: bodyCompositionShared.createBodyCompositionSchema,
    // 30 paths: 9 whole-body/provenance scalars, 10 segmental (5 segments x 2
    // measures — nested OBJECTS, dotted paths, same shape as `DailySummary`'s
    // `meals.<type>`), measured_at/log_date/source, the 3-field `extraction`
    // sub-object, notes, and the two timestamps.
    expectedPaths: [
      'userId',
      'weight_value',
      'body_fat_mass_lb',
      'body_water_l',
      'protein_lb',
      'bone_mass_lb',
      'skeletal_muscle_lb',
      'subcutaneous_fat_lb',
      'visceral_fat_index',
      'height_cm',
      'left_arm.muscle_lb',
      'left_arm.fat_lb',
      'right_arm.muscle_lb',
      'right_arm.fat_lb',
      'trunk.muscle_lb',
      'trunk.fat_lb',
      'left_leg.muscle_lb',
      'left_leg.fat_lb',
      'right_leg.muscle_lb',
      'right_leg.fat_lb',
      'measured_at',
      'log_date',
      'source',
      'extraction.validation_passed',
      'extraction.confidence',
      'extraction.method',
      'device.name',
      'device.mac',
      'notes',
      'created_at',
      'updated_at',
    ],
    expectedVirtuals: ['formatted_date'],
    serializesVirtuals: true,
    ownerField: 'userId',
    doc: () => ({
      userId: OWNER,
      weight_value: 246.0,
      body_fat_mass_lb: 69.0,
      body_water_l: 73.2,
      protein_lb: 30.1,
      bone_mass_lb: 9.2,
      skeletal_muscle_lb: 125.3,
      // The two the coordinator added after the first pass: neither is
      // arithmetic over anything else stored here, so both are plain
      // primaries. See the shared module's header.
      subcutaneous_fat_lb: 112,
      visceral_fat_index: 20,
      left_arm: { muscle_lb: 7.1, fat_lb: 3.2 },
      right_arm: { muscle_lb: 7.3, fat_lb: 3.1 },
      trunk: { muscle_lb: 61.4, fat_lb: 28.9 },
      left_leg: { muscle_lb: 21.2, fat_lb: 9.8 },
      right_leg: { muscle_lb: 21.5, fat_lb: 9.6 },
      measured_at: new Date('2026-09-16T08:01:00.000Z'),
      log_date: new Date('2026-09-16T00:00:00.000Z'),
      source: 'arboleaf_pdf',
      extraction: { validation_passed: true, confidence: 0.94, method: 'gpt-vision-scan' },
      notes: 'post-consolidation probe',
    }),
    // subcutaneous_fat_lb and visceral_fat_index are the fields a drifted
    // copy would have silently eaten — see the shared module's header for why
    // neither can be recomputed from anything else on this document.
    probe: (doc) => ({
      subcutaneous_fat_lb: doc.subcutaneous_fat_lb,
      visceral_fat_index: doc.visceral_fat_index,
      trunk: { muscle_lb: doc.trunk.muscle_lb, fat_lb: doc.trunk.fat_lb },
      extraction: { ...doc.extraction },
      notes: doc.notes,
    }),
  },
];

/** The filter that scopes a pair's probe rows to this run's owner. */
const ownerFilter = (pair) => ({ [pair.ownerField]: OWNER });

// ---------------------------------------------------------------------------
// Helpers (lifted verbatim from userSettingsSchemaParity.test.js where they
// already existed, so the two suites describe a path the same way).
// ---------------------------------------------------------------------------

/** Stable, comparable description of a single schema path. */
function describePath(path) {
  const o = path.options || {};
  return JSON.stringify({
    instance: path.instance,
    enum: o.enum ? [].concat(o.enum) : undefined,
    default: typeof o.default === 'function' ? '[fn]' : o.default,
    required: !!o.required,
    index: !!o.index,
    unique: !!o.unique,
    sparse: !!o.sparse,
    trim: !!o.trim,
    ref: o.ref,
    min: o.min,
    max: o.max,
    maxlength: o.maxlength,
  });
}

/**
 * `describePath` only sees the path-level `index: true` flag, never a
 * `schema.index()` call — and a compound index is exactly the kind of thing
 * that can drift unnoticed while both processes race to create it.
 *
 * `weights` is in the description because of `FoodItem`: it declares a text
 * index (`{ name: 'text', brand: 'text' }`) with no weights on either side, so
 * both fields rank equally. Adding a weight on one side only would change
 * search ranking for one writer and nothing else — exactly the kind of silent
 * one-sided change this suite exists to catch.
 */
const describeIndexes = (schema) =>
  schema
    .indexes()
    .map(([keys, opts = {}]) =>
      JSON.stringify([
        keys,
        {
          unique: !!opts.unique,
          sparse: !!opts.sparse,
          expireAfterSeconds: opts.expireAfterSeconds,
          weights: opts.weights,
          partial: opts.partialFilterExpression,
        },
      ])
    )
    .sort();

const COMPILED_ONLY = new Set(['_id', '__v']);
const fieldKeys = (paths) => Object.keys(paths).filter((k) => !COMPILED_ONLY.has(k)).sort();

// ---------------------------------------------------------------------------
// Schema parity
// ---------------------------------------------------------------------------

describe.each(PAIRS.map((p) => [p.name, p]))(
  '%s schema parity (tripwire)',
  (name, pair) => {
    test('both models expose exactly the same schema paths', () => {
      const restKeys = fieldKeys(pair.Rest.schema.paths);
      const graphqlKeys = fieldKeys(pair.GraphQL.schema.paths);

      // Named explicitly so a failure points at the offending field.
      const onlyInRest = restKeys.filter((k) => !graphqlKeys.includes(k));
      const onlyInGraphQL = graphqlKeys.filter((k) => !restKeys.includes(k));

      expect({ onlyInRest, onlyInGraphQL }).toEqual({ onlyInRest: [], onlyInGraphQL: [] });
      // Sanity: not passing because both sides are empty, and not passing
      // because someone quietly dropped half the model.
      expect(restKeys).toEqual([...pair.expectedPaths].sort());
    });

    test('both models agree on every path type, default, bound and index flag', () => {
      const mismatches = [];
      for (const key of Object.keys(pair.Rest.schema.paths)) {
        const a = describePath(pair.Rest.schema.paths[key]);
        const b = describePath(pair.GraphQL.schema.paths[key]);
        if (a !== b) mismatches.push({ path: key, rest: a, graphql: b });
      }
      expect(mismatches).toEqual([]);
    });

    test('both models match the shared @geeksuite/schemas definition', () => {
      const shared = pair.createSchema(mongoose);
      const sharedKeys = fieldKeys(shared.paths);

      expect(fieldKeys(pair.Rest.schema.paths)).toEqual(sharedKeys);
      expect(fieldKeys(pair.GraphQL.schema.paths)).toEqual(sharedKeys);
    });

    test('both models declare exactly the same indexes', () => {
      // The rollback claim in DOCS/FITNESSGEEK_MODEL_CONSOLIDATION.md rests on
      // this: identical indexes mean neither process depends on an index the
      // other creates, so either side can be deployed or rolled back alone.
      expect(describeIndexes(pair.Rest.schema)).toEqual(describeIndexes(pair.GraphQL.schema));
      expect(describeIndexes(pair.Rest.schema)).toEqual(
        describeIndexes(pair.createSchema(mongoose))
      );
    });

    test('both models expose exactly the same virtuals, and serialize them', () => {
      const virtuals = (m) =>
        Object.keys(m.schema.virtuals)
          .filter((v) => v !== 'id')
          .sort();

      expect(virtuals(pair.Rest)).toEqual([...pair.expectedVirtuals].sort());
      expect(virtuals(pair.GraphQL)).toEqual([...pair.expectedVirtuals].sort());

      // Which pairs opt into virtual serialization is itself part of the wire
      // contract, so assert the shipped answer either way.
      for (const m of [pair.Rest, pair.GraphQL]) {
        if (pair.serializesVirtuals) {
          expect(m.schema.options.toJSON).toEqual({ virtuals: true });
          expect(m.schema.options.toObject).toEqual({ virtuals: true });
        } else {
          expect(m.schema.options.toJSON).toBeUndefined();
          expect(m.schema.options.toObject).toBeUndefined();
        }
      }
    });
  }
);

// ---------------------------------------------------------------------------
// The BloodPressure `status` virtual — behaviour, not just presence
// ---------------------------------------------------------------------------

describe('BloodPressure `status` virtual behaviour', () => {
  // The ladder has real logic in it and it is on the wire (toJSON includes
  // virtuals on both sides), so asserting that a virtual named `status` exists
  // would prove nothing. These are the boundaries of every band.
  const CASES = [
    [110, 70, 'Normal'],
    [119, 79, 'Normal'],
    [120, 79, 'Elevated'],
    [129, 79, 'Elevated'],
    [130, 79, 'High Normal'],
    [139, 89, 'High Normal'],
    [140, 89, 'Stage 1'],
    [159, 99, 'Stage 1'],
    [160, 99, 'Stage 2'],
    [179, 109, 'Stage 2'],
    [180, 109, 'Crisis'],
    [190, 120, 'Crisis'],
    // Both numbers must clear a band's ceiling: a normal systolic with a
    // stage-1 diastolic reads as the worse of the two, not as Normal.
    [110, 95, 'Stage 1'],
  ];

  test.each(CASES)('%i/%i is %s on both models and the shared helper', (sys, dia, expected) => {
    const attrs = { userId: OWNER, systolic: sys, diastolic: dia, log_date: new Date() };
    expect(new BloodPressureRest(attrs).status).toBe(expected);
    expect(new BloodPressureGraphQL(attrs).status).toBe(expected);
    expect(bpShared.classifyBloodPressure(sys, dia)).toBe(expected);
  });

  test('the virtual is serialized by toJSON on both sides', () => {
    const attrs = {
      userId: OWNER,
      systolic: 145,
      diastolic: 88,
      log_date: new Date('2026-09-05T00:00:00.000Z'),
    };
    for (const Model of [BloodPressureRest, BloodPressureGraphQL]) {
      const json = new Model(attrs).toJSON();
      expect(json.status).toBe('Stage 1');
      expect(json.formatted_date).toBe('2026-09-05');
    }
  });

  test('the exported bounds are the bounds the schema actually enforces', () => {
    // fitnessgeek's zod request validator imports these same numbers, so this
    // is what stops the validator and the schema disagreeing about a legal
    // reading.
    const { bloodPressureBounds } = bpShared;
    for (const Model of [BloodPressureRest, BloodPressureGraphQL]) {
      const p = Model.schema.paths;
      expect(p.systolic.options.min).toBe(bloodPressureBounds.systolic.min);
      expect(p.systolic.options.max).toBe(bloodPressureBounds.systolic.max);
      expect(p.diastolic.options.min).toBe(bloodPressureBounds.diastolic.min);
      expect(p.diastolic.options.max).toBe(bloodPressureBounds.diastolic.max);
      expect(p.pulse.options.min).toBe(bloodPressureBounds.pulse.min);
      expect(p.pulse.options.max).toBe(bloodPressureBounds.pulse.max);
      expect(p.notes.options.maxlength).toBe(bloodPressureBounds.notes.maxlength);
    }
  });
});

// ---------------------------------------------------------------------------
// Write-through: REST ⇄ GraphQL on one collection
// ---------------------------------------------------------------------------

describe.each(PAIRS.map((p) => [p.name, p]))(
  '%s write-through (REST ⇄ GraphQL on one collection)',
  (name, pair) => {
    // Bind fitnessgeek's OWN schema object to the in-memory connection, on the
    // collection basegeek's model uses. This is the production topology: two
    // models, two schemas, one collection.
    let RestSide;

    beforeAll(() => {
      RestSide = pair.GraphQL.db.model(
        `${name}RestSide`,
        pair.Rest.schema,
        pair.GraphQL.collection.name
      );
    });

    afterEach(async () => {
      await pair.GraphQL.deleteMany(ownerFilter(pair));
    });

    test('both models resolve to the same collection', () => {
      // The rollback claim depends on this: the collection is the contract, so
      // a half-switched deploy is indistinguishable at the database level.
      expect(pair.GraphQL.collection.name).toBe(pair.Rest.collection.name);
    });

    test('a document written by the REST model reads back whole through GraphQL', async () => {
      const doc = pair.doc();
      await RestSide.create(doc);

      const after = await pair.GraphQL.findOne(ownerFilter(pair)).lean();
      expect(after).toBeTruthy();
      expect(pair.probe(after)).toEqual(pair.probe(doc));
    });

    test('a document written by the GraphQL model reads back whole through REST', async () => {
      const doc = pair.doc();
      await pair.GraphQL.create(doc);

      const after = await RestSide.findOne(ownerFilter(pair)).lean();
      expect(after).toBeTruthy();
      expect(pair.probe(after)).toEqual(pair.probe(doc));
    });

    test('control: strict mode really does drop a path neither schema declares', async () => {
      // If this ever fails, strict mode is off and the two tests above prove
      // nothing — they would pass no matter how far the schemas drifted.
      await pair.GraphQL.findOneAndUpdate(
        ownerFilter(pair),
        { $set: { ...pair.doc(), not_a_real_field: 'nope' } },
        { upsert: true, new: true }
      );

      const after = await pair.GraphQL.findOne(ownerFilter(pair)).lean();
      expect(after).toBeTruthy();
      expect(after.not_a_real_field).toBeUndefined();
    });
  }
);

// ---------------------------------------------------------------------------
// BloodPressure — the (userId, measured_at) dedupe index, and the widened
// typo-guard bounds, against real Mongo. Same shape as the BodyComposition
// block below: the hermetic fitnessgeek suite covers the same ground without
// a database; this half proves the index actually enforces the constraint at
// the collection level, and that two readings the SAME calendar day (the
// headline bug this pair fixes) really do both save.
// ---------------------------------------------------------------------------

describe('BloodPressure dedupe index and widened bounds (real Mongo)', () => {
  const legalDoc = (over = {}) => ({
    userId: OWNER,
    systolic: 128,
    diastolic: 78,
    pulse: 61,
    log_date: new Date('2026-09-16T00:00:00.000Z'),
    measured_at: new Date('2026-09-16T08:01:00.000Z'),
    ...over,
  });

  afterEach(async () => {
    await BloodPressureGraphQL.deleteMany({ userId: OWNER });
  });

  test('a second write at the exact same measured_at collides — the real E11000', async () => {
    await BloodPressureGraphQL.create(legalDoc());
    await expect(BloodPressureGraphQL.create(legalDoc())).rejects.toMatchObject({ code: 11000 });
    expect(await BloodPressureGraphQL.countDocuments({ userId: OWNER })).toBe(1);
  });

  test('a morning AND an evening reading the SAME calendar day both save — the headline fix', async () => {
    // The bug this pair exists to close: the controller used to reject a
    // second reading on the same `log_date`. Two distinct instants, same
    // day, must both persist.
    await BloodPressureGraphQL.create(
      legalDoc({ measured_at: new Date('2026-09-16T08:01:00.000Z') })
    );
    await BloodPressureGraphQL.create(
      legalDoc({ measured_at: new Date('2026-09-16T20:15:00.000Z') })
    );
    expect(await BloodPressureGraphQL.countDocuments({ userId: OWNER })).toBe(2);
    const rows = await BloodPressureGraphQL.find({ userId: OWNER }).sort({ measured_at: 1 }).lean();
    expect(rows.map((r) => r.log_date.toISOString())).toEqual([
      '2026-09-16T00:00:00.000Z',
      '2026-09-16T00:00:00.000Z',
    ]);
  });

  test('a different user at the SAME measured_at is not a collision', async () => {
    const other = String(new mongoose.Types.ObjectId());
    await BloodPressureGraphQL.create(legalDoc());
    await BloodPressureGraphQL.create(legalDoc({ userId: other }));
    expect(
      await BloodPressureGraphQL.countDocuments({ measured_at: legalDoc().measured_at })
    ).toBe(2);
    await BloodPressureGraphQL.deleteMany({ userId: other });
  });

  test('both models declare the SAME unique index, not one each', () => {
    const uniqueOf = (schema) =>
      schema
        .indexes()
        .filter(([, opts = {}]) => opts.unique)
        .map(([keys]) => keys);
    expect(uniqueOf(BloodPressureRest.schema)).toEqual([{ userId: 1, measured_at: 1 }]);
    expect(uniqueOf(BloodPressureGraphQL.schema)).toEqual([{ userId: 1, measured_at: 1 }]);
  });

  test('a 200/130 hypertensive-crisis reading saves on both models — bounds are typo guards, not a clinical ceiling', async () => {
    const crisis = legalDoc({ systolic: 200, diastolic: 130, measured_at: new Date('2026-09-17T07:00:00.000Z') });
    const saved = await BloodPressureGraphQL.create(crisis);
    expect(saved.systolic).toBe(200);
    expect(saved.diastolic).toBe(130);
    expect(saved.status).toBe('Crisis');

    for (const Model of [BloodPressureRest, BloodPressureGraphQL]) {
      expect(new Model(crisis).validateSync()).toBeUndefined();
    }
  });

  test('log_date stays UTC midnight and measured_at stays a real instant through a real write and read-back', async () => {
    const midnight = new Date('2026-09-16T00:00:00.000Z');
    const instant = new Date('2026-09-16T20:15:00.000Z');
    await BloodPressureGraphQL.create(legalDoc({ log_date: midnight, measured_at: instant }));

    const stored = await BloodPressureGraphQL.findOne({ userId: OWNER }).lean();
    expect(new Date(stored.log_date).toISOString()).toBe('2026-09-16T00:00:00.000Z');
    expect(new Date(stored.measured_at).toISOString()).toBe('2026-09-16T20:15:00.000Z');
  });
});

// ---------------------------------------------------------------------------
// Medication — the enums and bounds, enforced by both models
// ---------------------------------------------------------------------------

describe('Medication enums and bounds', () => {
  const { MED_TIME_OF_DAY, MED_TYPES, medicationBounds } = medicationShared;

  test('both models declare the shared enums, not a local copy', () => {
    for (const Model of [MedicationRest, MedicationGraphQL]) {
      const p = Model.schema.paths;
      expect(p.med_type.enumValues).toEqual([...MED_TYPES]);
      expect(p.med_type.options.default).toBe('rx');
      expect(p.times_of_day.caster.enumValues).toEqual([...MED_TIME_OF_DAY]);
    }
  });

  test('both models enforce the shared numeric bounds', () => {
    const { days_supply: DS, notes: NOTES } = medicationBounds;
    for (const Model of [MedicationRest, MedicationGraphQL]) {
      const p = Model.schema.paths;
      expect([p.days_supply.options.min, p.days_supply.options.max]).toEqual([DS.min, DS.max]);
      expect(p.notes.options.maxlength).toBe(NOTES.maxlength);
    }
  });

  test('an out-of-enum med_type is rejected by both, not silently coerced', () => {
    for (const Model of [MedicationRest, MedicationGraphQL]) {
      const err = new Model({
        user_id: OWNER,
        display_name: 'X',
        med_type: 'prescription',
      }).validateSync();
      expect(err && err.errors.med_type).toBeTruthy();
    }
  });

  test('an out-of-enum times_of_day slot is rejected by both', () => {
    for (const Model of [MedicationRest, MedicationGraphQL]) {
      const err = new Model({
        user_id: OWNER,
        display_name: 'X',
        times_of_day: ['noon'],
      }).validateSync();
      expect(err).toBeTruthy();
    }
  });
});

// ---------------------------------------------------------------------------
// LoginStreak — the shared instance method, against a real collection
// ---------------------------------------------------------------------------

describe('LoginStreak recordLogin (shared instance method)', () => {
  const { applyLoginToStreak } = loginStreakShared;
  const day = (y, m, d) => new Date(Date.UTC(y, m, d));
  const todayUtc = () => {
    const n = new Date();
    return day(n.getFullYear(), n.getMonth(), n.getDate());
  };

  afterEach(async () => {
    await LoginStreakGraphQL.deleteMany({ user_id: OWNER });
  });

  test('both models carry it, from the same implementation', () => {
    // Two separate `createLoginStreakSchema(mongoose)` calls, so these are two
    // function objects — but they are the same source, because they come from
    // the one factory. That is the property worth asserting: not that a method
    // by this name exists on both, but that neither side wrote its own.
    expect(typeof LoginStreakRest.schema.methods.recordLogin).toBe('function');
    expect(String(LoginStreakGraphQL.schema.methods.recordLogin)).toBe(
      String(LoginStreakRest.schema.methods.recordLogin)
    );
    expect(String(LoginStreakRest.schema.methods.recordLogin)).toContain('applyLoginToStreak');
  });

  test('it persists the incremented streak through the real collection', async () => {
    const doc = await LoginStreakGraphQL.create({
      user_id: OWNER,
      current_streak: 3,
      longest_streak: 3,
      last_login_date: new Date(todayUtc().getTime() - 24 * 60 * 60 * 1000),
    });

    await doc.recordLogin();

    const after = await LoginStreakGraphQL.findOne({ user_id: OWNER }).lean();
    expect(after.current_streak).toBe(4);
    expect(after.longest_streak).toBe(4);
    expect(new Date(after.last_login_date)).toEqual(todayUtc());
  });

  test('a gap resets it, and the reset persists', async () => {
    const doc = await LoginStreakGraphQL.create({
      user_id: OWNER,
      current_streak: 9,
      longest_streak: 9,
      last_login_date: day(2026, 0, 1),
    });

    await doc.recordLogin();

    const after = await LoginStreakGraphQL.findOne({ user_id: OWNER }).lean();
    expect(after.current_streak).toBe(1);
    expect(after.longest_streak).toBe(9);
  });

  test('the exported arithmetic matches what the method does', () => {
    // `applyLoginToStreak` is what the hermetic fitnessgeek suite asserts
    // against; this proves it is the same code the method runs.
    const plain = {
      current_streak: 3,
      longest_streak: 3,
      last_login_date: new Date(todayUtc().getTime() - 24 * 60 * 60 * 1000),
      streak_start_date: null,
    };
    applyLoginToStreak(plain);
    expect(plain.current_streak).toBe(4);
    expect(plain.last_login_date).toEqual(todayUtc());
  });
});

// ---------------------------------------------------------------------------
// The statics divergence is deliberate, and it survived the move
// ---------------------------------------------------------------------------

describe('ownership guards stayed app-side (statics policy)', () => {
  // DOCS/FITNESSGEEK_MODEL_CONSOLIDATION.md §3: fields, indexes, virtuals and
  // instance methods move into @geeksuite/schemas; statics do not, because the
  // gateway fails closed on an unscoped query while fitnessgeek's callers are
  // already past auth. Statics don't affect `schema.paths`, so the two writers
  // are free to disagree. These assertions are what makes that a decision
  // rather than an accident.
  let WeightGoalsRestSide;
  let NutritionGoalsRestSide;
  let MealRestSide;

  beforeAll(() => {
    // fitnessgeek's own schema — statics included, since they live on the
    // schema — bound to the in-memory connection on the same collection.
    WeightGoalsRestSide = WeightGoalsGraphQL.db.model(
      'WeightGoalsGuardProbe',
      WeightGoalsRest.schema,
      WeightGoalsGraphQL.collection.name
    );
    NutritionGoalsRestSide = NutritionGoalsGraphQL.db.model(
      'NutritionGoalsGuardProbe',
      NutritionGoalsRest.schema,
      NutritionGoalsGraphQL.collection.name
    );
    MealRestSide = MealGraphQL.db.model(
      'MealGuardProbe',
      MealRest.schema,
      MealGraphQL.collection.name
    );
  });

  afterEach(async () => {
    await MealGraphQL.deleteMany({});
  });

  test('the gateway refuses an unscoped getOrCreateStreak', async () => {
    await expect(LoginStreakGraphQL.getOrCreateStreak(undefined)).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });
  });

  test.each(['getActiveWeightGoals', 'createWeightGoals', 'updateWeightGoals'])(
    'the gateway refuses an unscoped %s',
    async (name) => {
      await expect(WeightGoalsGraphQL[name](undefined, {})).rejects.toMatchObject({
        code: 'UNAUTHORIZED',
      });
    }
  );

  test('fitnessgeek’s copy is unguarded, deliberately, and still works', async () => {
    // Not a bug to fix here: every fitnessgeek caller is post-auth. Tightening
    // it is the hardening follow-up the plan names (PRE-4), and it belongs in
    // a commit whose title says so.
    await expect(WeightGoalsRestSide.getActiveWeightGoals(undefined)).resolves.toBeNull();
  });

  test.each(['getActiveGoals', 'createGoals', 'updateGoals'])(
    'the gateway refuses an unscoped NutritionGoals.%s',
    async (name) => {
      await expect(NutritionGoalsGraphQL[name](undefined, {})).rejects.toMatchObject({
        code: 'UNAUTHORIZED',
      });
    }
  );

  test('fitnessgeek’s NutritionGoals copy is unguarded, deliberately', async () => {
    await expect(NutritionGoalsRestSide.getActiveGoals(undefined)).resolves.toBeNull();
  });

  test('the two sides really are separate implementations', () => {
    expect(LoginStreakGraphQL.schema.statics.getOrCreateStreak).not.toBe(
      LoginStreakRest.schema.statics.getOrCreateStreak
    );
    for (const name of ['getActiveWeightGoals', 'createWeightGoals', 'updateWeightGoals']) {
      expect(WeightGoalsGraphQL.schema.statics[name]).not.toBe(
        WeightGoalsRest.schema.statics[name]
      );
    }
    for (const name of ['getActiveGoals', 'createGoals', 'updateGoals']) {
      expect(NutritionGoalsGraphQL.schema.statics[name]).not.toBe(
        NutritionGoalsRest.schema.statics[name]
      );
    }
    for (const name of ['getActiveMeals', 'getMealsByType', 'searchMeals']) {
      expect(MealGraphQL.schema.statics[name]).not.toBe(MealRest.schema.statics[name]);
    }
  });

  // -------------------------------------------------------------------------
  // Meal — divergence C4, asserted as a decision rather than described as one
  // -------------------------------------------------------------------------

  test('FoodItem is registered, so the populating statics can actually run', () => {
    // Guard for the three tests below: without this the `populate()` inside
    // fitnessgeek's list statics would throw MissingSchemaError and the
    // "returns everybody's meals" assertion would pass for the wrong reason.
    expect(FoodItemGraphQL.modelName).toBe('FoodItem');
  });

  test.each([
    ['getActiveMeals', []],
    ['getMealsByType', ['lunch']],
    ['searchMeals', ['bowl']],
    ['findOwned', [String(new mongoose.Types.ObjectId())]],
  ])('the gateway refuses an unscoped Meal.%s', async (name, args) => {
    await expect(MealGraphQL[name](...args, undefined)).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });
  });

  test('fitnessgeek’s Meal copy returns EVERY user’s meals when unscoped', async () => {
    // This is the divergence, not a bug being introduced: fitnessgeek's
    // statics scope only `if (userId)`. Every live caller passes one
    // (routes/mealRoutes.js:19, :21, :23 take it from the authenticated
    // request), so this is latent — but it is why neither side's statics were
    // promoted. Tightening this is its own ticket with its own test; if
    // someone does it, this assertion is what makes them say so.
    const other = String(new mongoose.Types.ObjectId());
    await MealGraphQL.create([
      { user_id: OWNER, name: 'Mine', meal_type: 'lunch' },
      { user_id: other, name: 'Somebody else’s', meal_type: 'dinner' },
    ]);

    const all = await MealRestSide.getActiveMeals(undefined);
    expect(all.map((m) => m.name).sort()).toEqual(['Mine', 'Somebody else’s']);

    const mine = await MealRestSide.getActiveMeals(OWNER);
    expect(mine.map((m) => m.name)).toEqual(['Mine']);
  });

  test('findOwned exists only on the gateway', () => {
    expect(typeof MealGraphQL.findOwned).toBe('function');
    expect(MealRest.schema.statics.findOwned).toBeUndefined();
  });

  // -------------------------------------------------------------------------
  // FoodItem — the split is the point: one shared dedupe, two ownership policies
  // -------------------------------------------------------------------------

  test('both sides expose exactly the statics the split says they should', () => {
    // The deliberate asymmetry, asserted as a decision. `findOrCreate` and
    // `search` on both; `findAccessible`/`findAccessibleMany` on the gateway
    // only, because only it is multi-tenant at the model layer.
    const statics = (M) => Object.keys(M.schema.statics).sort();
    expect(statics(FoodItemRest)).toEqual(['findOrCreate', 'search']);
    // `findOrCreateOwned` (C5, 2026-10-16) is the gateway's: a tapped AI
    // result is minted owned by the tapper. It reuses the shared ladder's
    // rungs (`foodItemDedupeFilters`) and attrs (`newFoodItemAttrs`), scoped
    // to what the caller can see — ownership policy, so it stays app-side.
    expect(statics(FoodItemGraphQL)).toEqual([
      'findAccessible',
      'findAccessibleMany',
      'findOrCreate',
      'findOrCreateOwned',
      'findOrCreateReadable', // the same scope, for a catalog food being logged
      'search',
    ]);
    // The shared module attaches no statics at all.
    expect(Object.keys(foodItemShared.createFoodItemSchema(mongoose).statics)).toEqual([]);
  });

  test('both findOrCreate statics delegate to the one shared implementation', () => {
    // This is the carve-out from the statics policy, so what matters is not
    // that a function by this name exists on both — it is that neither side
    // wrote its own ladder.
    for (const M of [FoodItemRest, FoodItemGraphQL]) {
      const src = String(M.schema.statics.findOrCreate);
      expect(src).toContain('findOrCreateFoodItem');
      // No ladder of its own: none of the three dedupe filters is restated.
      expect(src).not.toContain('is_deleted');
      expect(src).not.toContain('source_id');
    }
    // The two bodies are the same code once each side's prose is stripped —
    // the wrappers explain the same delegation in their own words.
    const body = (M) =>
      String(M.schema.statics.findOrCreate)
        .split('\n')
        .filter((l) => !l.trim().startsWith('//'))
        .join('\n');
    expect(body(FoodItemGraphQL)).toBe(body(FoodItemRest));
  });

  test('the gateway refuses an unscoped findAccessible / findAccessibleMany', async () => {
    await expect(
      FoodItemGraphQL.findAccessible(String(new mongoose.Types.ObjectId()), undefined)
    ).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    await expect(FoodItemGraphQL.findAccessibleMany(['x'], undefined)).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });
  });

  test('the accessibility re-check is the resolver’s, not the static’s', () => {
    // The gateway's deliberate divergence from REST (79b1b57):
    // `resolveLogFoodItem` puts the resolved row through `findAccessible`
    // afterwards. That lives in resolvers.js. If
    // somebody moves it into the static, every caller pays a second query and
    // this assertion is what makes them say so.
    expect(String(FoodItemGraphQL.schema.statics.findOrCreate)).not.toContain('findAccessible');
    expect(String(FoodItemRest.schema.statics.findOrCreate)).not.toContain('findAccessible');
  });

  test('search stayed app-side on both, and now agrees with foodCatalogFilter (Q41, fixed 2026-09-06)', async () => {
    // Byte-identical copies, still not promoted as statics — but both now
    // build their "who can see this" clause from the shared
    // `foodCatalogVisibilityFilter` instead of each hand-rolling
    // `{user_id: null}`, which is narrower than `foodCatalogFilter` (below)
    // always was. Two definitions of "visible" reconciled into one.
    expect(String(FoodItemGraphQL.schema.statics.search)).toBe(
      String(FoodItemRest.schema.statics.search)
    );
    expect(String(FoodItemRest.schema.statics.search)).toContain('foodCatalogVisibilityFilter');
    // findAccessible reads through `foodReadFilter` since C4 (2026-10-16):
    // `foodCatalogFilter` plus the caller's household. See ownership.js.
    expect(String(FoodItemGraphQL.schema.statics.findAccessible)).toContain('readScope');
    const { foodReadFilter, foodCatalogFilter } = await import('../graphql/fitnessgeek/ownership.js');
    expect(foodReadFilter('me', [])).toEqual(foodCatalogFilter('me'));
    expect(foodReadFilter('me', ['them']).$or).toEqual([...foodCatalogFilter('me').$or, { user_id: { $in: ['them'] } }]);
  });
});

// ---------------------------------------------------------------------------
// NutritionGoals — the instance methods stay deleted (Q39)
// ---------------------------------------------------------------------------

describe('NutritionGoals goal arithmetic (deleted with Q39)', () => {
  // `checkGoalsMet` and `getProgress` were caller-less on every side; the
  // shared module dropped them, their `evaluateGoalsMet` /
  // `computeGoalProgress` exports and the attacher on 2026-09-11. The ceiling
  // semantics they shipped (sugar/sodium as limits) survives in git history.
  // This block is the tripwire: the methods stay gone on both writers.
  test('neither model carries the methods', () => {
    // `timestamps` auto-adds `initializeTimestamps`; the assertion is that the
    // two deleted names — and only mongoose's own — are what remains.
    for (const methods of [
      NutritionGoalsRest.schema.methods,
      NutritionGoalsGraphQL.schema.methods,
    ]) {
      expect(Object.keys(methods)).toEqual(['initializeTimestamps']);
      expect(methods.checkGoalsMet).toBeUndefined();
      expect(methods.getProgress).toBeUndefined();
    }
  });
});

// ---------------------------------------------------------------------------
// Meal — the sub-schema, the hook, and the deleted arithmetic
// ---------------------------------------------------------------------------

describe('Meal sub-schema, hook and deleted getNutrition', () => {
  const { MEAL_TYPES } = mealShared;

  afterEach(async () => {
    await MealGraphQL.deleteMany({ user_id: OWNER });
  });

  test('both models embed the same food_items sub-schema', () => {
    const sub = (M) => M.schema.paths.food_items.schema;
    expect(Object.keys(sub(MealRest).paths).sort()).toEqual(
      Object.keys(sub(MealGraphQL).paths).sort()
    );
    expect(Object.keys(sub(MealGraphQL).paths).sort()).toEqual([
      '_id',
      'food_item_id',
      'nutrition.calories_per_serving',
      'nutrition.carbs_grams',
      'nutrition.fat_grams',
      'nutrition.fiber_grams',
      'nutrition.protein_grams',
      'nutrition.sodium_mg',
      'nutrition.sugar_grams',
      'servings',
    ]);
    expect(sub(MealGraphQL).paths.food_item_id.options.ref).toBe('FoodItem');
    expect(sub(MealGraphQL).paths.servings.options.default).toBe(1);
  });

  test('both models declare the shared meal_type enum', () => {
    for (const M of [MealRest, MealGraphQL]) {
      expect(M.schema.paths.meal_type.enumValues).toEqual([...MEAL_TYPES]);
    }
    const err = new MealGraphQL({ name: 'X', meal_type: 'brunch' }).validateSync();
    expect(err && err.errors.meal_type).toBeTruthy();
  });

  test('the pre(save) hook stamps updated_at on both sides', async () => {
    // The only hook either side declares. It fires on save() only — nothing
    // stamps updated_at on a findOneAndUpdate, on either side. Shipped
    // behaviour; see the shared module's header.
    const doc = await MealGraphQL.create({
      user_id: OWNER,
      name: 'Hook probe',
      meal_type: 'snack',
      updated_at: new Date('2020-01-01T00:00:00.000Z'),
    });
    expect(doc.updated_at.getFullYear()).toBeGreaterThan(2020);
  });

  test('getNutrition stays deleted on both writers (Q39)', () => {
    // Caller-less on every side; removed 2026-09-11 with `sumMealNutrition`
    // and `attachMealMethods`. The summed-and-rounded arithmetic survives in
    // git history if a totals surface ever wants it back.
    expect(Object.keys(MealRest.schema.methods)).toEqual([]);
    expect(Object.keys(MealGraphQL.schema.methods)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// FoodItem — the shared dedupe ladder, against a real collection
// ---------------------------------------------------------------------------

describe('FoodItem findOrCreate (the shared dedupe ladder)', () => {
  const { findOrCreateFoodItem, foodItemDedupeFilters, newFoodItemAttrs, FOOD_SOURCES } =
    foodItemShared;

  // Bind fitnessgeek's own schema to the in-memory connection, on the same
  // collection: the production topology, two models over one catalog.
  let FoodItemRestSide;

  beforeAll(() => {
    FoodItemRestSide = FoodItemGraphQL.db.model(
      'FoodItemDedupeProbe',
      FoodItemRest.schema,
      FoodItemGraphQL.collection.name
    );
  });

  afterEach(async () => {
    await FoodItemGraphQL.deleteMany({});
  });

  const food = (over = {}) => ({
    name: 'Dedupe probe bar',
    brand: 'ProbeCo',
    nutrition: { calories_per_serving: 200, protein_grams: 20, sodium_mg: 90 },
    serving: { size: 55, unit: 'g' },
    source: 'usda',
    source_id: 'usda-777',
    ...over,
  });

  test('a miss creates ONE global row, with the provenance intact', async () => {
    const created = await FoodItemGraphQL.findOrCreate(food(), OWNER);

    expect(created.source).toBe('usda');
    expect(created.source_id).toBe('usda-777');
    // Global, even though a userId was passed. That is the shipped rule: the
    // private-custom-food path is a different call.
    expect(created.user_id ?? null).toBeNull();
    expect(created.isGlobal()).toBe(true);
    expect(await FoodItemGraphQL.countDocuments({})).toBe(1);
  });

  test('a second identical call returns the same row rather than a duplicate', async () => {
    const first = await FoodItemGraphQL.findOrCreate(food(), OWNER);
    const second = await FoodItemGraphQL.findOrCreate(food(), OWNER);

    expect(String(second._id)).toBe(String(first._id));
    expect(await FoodItemGraphQL.countDocuments({})).toBe(1);
  });

  test('rung 1 — barcode matches even when name, brand and source all differ', async () => {
    const seeded = await FoodItemGraphQL.create(
      food({ barcode: '0123456789012', name: 'Seeded', brand: 'SeedCo' })
    );

    const resolved = await FoodItemGraphQL.findOrCreate(
      food({ barcode: '0123456789012', name: 'Totally different', brand: 'OtherCo',
             source: 'openfoodfacts', source_id: 'off-1' }),
      OWNER
    );

    expect(String(resolved._id)).toBe(String(seeded._id));
    expect(await FoodItemGraphQL.countDocuments({})).toBe(1);
  });

  test('rung 2 — (source, source_id) matches when there is no barcode', async () => {
    const seeded = await FoodItemGraphQL.create(food({ name: 'Seeded', brand: 'SeedCo' }));

    const resolved = await FoodItemGraphQL.findOrCreate(
      food({ name: 'Different name', brand: 'DifferentCo' }),
      OWNER
    );

    expect(String(resolved._id)).toBe(String(seeded._id));
    expect(await FoodItemGraphQL.countDocuments({})).toBe(1);
  });

  test('rung 3 — (name, brand) matches when there is no barcode and no source_id', async () => {
    const seeded = await FoodItemGraphQL.create(food({ source: 'custom', source_id: undefined }));

    const resolved = await FoodItemGraphQL.findOrCreate(
      food({ source: 'custom', source_id: undefined, nutrition: { calories_per_serving: 1 } }),
      OWNER
    );

    expect(String(resolved._id)).toBe(String(seeded._id));
    // The existing row wins whole — nothing is merged from the incoming food.
    expect(resolved.nutrition.calories_per_serving).toBe(200);
    expect(await FoodItemGraphQL.countDocuments({})).toBe(1);
  });

  test('a soft-deleted row is not resurrected — every rung requires is_deleted:false', async () => {
    // No barcode on this one, so the ladder falls to (source, source_id).
    await FoodItemGraphQL.create(food({ is_deleted: true }));

    const resolved = await FoodItemGraphQL.findOrCreate(food(), OWNER);

    expect(resolved.is_deleted).toBe(false);
    expect(await FoodItemGraphQL.countDocuments({})).toBe(2);
  });

  test('a soft-deleted row that holds a BARCODE no longer blocks a re-add (Q40, fixed 2026-09-06)', async () => {
    // Used to throw E11000 here: the dedupe ladder skips `is_deleted: true`,
    // but the old `unique: true, sparse: true` index on `barcode` enforced
    // uniqueness across every row that had one, soft-deleted included, so a
    // soft-deleted row's barcode collided with the fresh insert that follows
    // the ladder finding nothing. The index is now a PARTIAL unique index
    // (`partialFilterExpression: { is_deleted: false, barcode: { $type:
    // 'string' } }`, packages/schemas/fitnessgeek/foodItem.js), so a
    // soft-deleted row's barcode no longer participates in the constraint at
    // all, and re-adding a previously-deleted product mints a new row.
    await FoodItemGraphQL.init();
    await FoodItemGraphQL.create(food({ barcode: '9999999999999', is_deleted: true }));

    const resolved = await FoodItemGraphQL.findOrCreate(food({ barcode: '9999999999999' }), OWNER);
    expect(resolved.is_deleted).toBe(false);
    expect(resolved.barcode).toBe('9999999999999');
    expect(await FoodItemGraphQL.countDocuments({ barcode: '9999999999999' })).toBe(2);

    // And REST's copy does the same thing, because it is the same ladder and
    // the same shared index.
    const viaRest = await FoodItemRestSide.findOrCreate(food({ barcode: '9999999999999' }));
    expect(viaRest.is_deleted).toBe(false);
  });

  test('both writers dedupe against each other, which is the whole point', async () => {
    // REST mints it, the gateway finds it. If the two ladders ever diverged,
    // this is the test that fails and the catalog is what pays.
    const viaRest = await FoodItemRestSide.findOrCreate(food({ barcode: '5555555555555' }));
    const viaGateway = await FoodItemGraphQL.findOrCreate(
      food({ barcode: '5555555555555', name: 'Gateway spelling' }),
      OWNER
    );

    expect(String(viaGateway._id)).toBe(String(viaRest._id));
    expect(await FoodItemGraphQL.countDocuments({})).toBe(1);
  });

  test('the exported ladder is the ladder, in order', () => {
    // `foodItemDedupeFilters` is what the hermetic fitnessgeek suite asserts
    // against; this proves it is the same code the static runs.
    expect(foodItemDedupeFilters(food({ barcode: 'b1' })).map((r) => r.by)).toEqual([
      'barcode',
      'source',
      'name_brand',
    ]);
    expect(foodItemDedupeFilters({ name: 'n' })).toEqual([]);
  });

  test('the create defaults are the shared ones', () => {
    const attrs = newFoodItemAttrs({ name: 'Bare' });
    expect(attrs.serving).toEqual({ size: 100, unit: 'g' });
    expect(attrs.source).toBe('custom');
    expect(attrs.user_id).toBeNull();
    expect(attrs.nutrition.calories_per_serving).toBe(0);
  });

  test('both models declare the shared source enum, and reject anything else', () => {
    for (const M of [FoodItemRest, FoodItemGraphQL]) {
      expect(M.schema.paths.source.enumValues).toEqual([...FOOD_SOURCES]);
    }
    const err = new FoodItemGraphQL({
      name: 'X',
      source: 'myfitnesspal',
      nutrition: { calories_per_serving: 1 },
      serving: { size: 1 },
    }).validateSync();
    expect(err && err.errors.source).toBeTruthy();
  });

  test('barcode really is unique in the database, not just in the schema', async () => {
    // The one `unique` index in packages/schemas/fitnessgeek — a PARTIAL
    // index as of Q40 (2026-09-06), not `sparse` (see the header and the
    // soft-deleted-barcode test above) — but the flag has to actually be
    // doing something for that claim to mean anything.
    await FoodItemGraphQL.init();
    await FoodItemGraphQL.create(food({ barcode: 'dup-check-1' }));
    await expect(
      FoodItemGraphQL.create(food({ barcode: 'dup-check-1', name: 'Second' }))
    ).rejects.toMatchObject({ code: 11000 });

    // The partial filter excludes rows with no barcode at all, same as
    // `sparse` used to: two such rows are fine.
    await FoodItemGraphQL.create(food({ name: 'No barcode A' }));
    await FoodItemGraphQL.create(food({ name: 'No barcode B' }));
  });

  test('the text index is declared with no weights, on both sides', () => {
    const textIndex = (M) =>
      M.schema.indexes().find(([keys]) => Object.values(keys).includes('text'));
    for (const M of [FoodItemRest, FoodItemGraphQL]) {
      const [keys, opts = {}] = textIndex(M);
      expect(keys).toEqual({ name: 'text', brand: 'text' });
      // No weights means name and brand rank equally. Asserted so that adding
      // a weight to one side alone is a failure, not a silent ranking change.
      expect(opts.weights).toBeUndefined();
    }
  });

  test('isGlobal is the shared implementation on both sides', () => {
    expect(String(FoodItemGraphQL.schema.methods.isGlobal)).toBe(
      String(FoodItemRest.schema.methods.isGlobal)
    );
    const attrs = { name: 'X', source: 'custom', nutrition: { calories_per_serving: 1 },
                    serving: { size: 1 } };
    expect(new FoodItemGraphQL(attrs).isGlobal()).toBe(true);
    expect(new FoodItemGraphQL({ ...attrs, user_id: OWNER }).isGlobal()).toBe(false);
  });

  test('totalCalories reads through but is NOT serialized, on both sides', () => {
    const attrs = { name: 'X', source: 'custom', nutrition: { calories_per_serving: 321 },
                    serving: { size: 1 } };
    for (const M of [FoodItemRest, FoodItemGraphQL]) {
      const doc = new M(attrs);
      expect(doc.totalCalories).toBe(321);
      // No toJSON: {virtuals: true} on this pair — shipped behaviour.
      expect(doc.toJSON().totalCalories).toBeUndefined();
    }
  });
});

// ---------------------------------------------------------------------------
// FoodLog — the shared enum and the virtual, against a real collection
// ---------------------------------------------------------------------------

describe('FoodLog meal types and calculatedNutrition', () => {
  let food;

  beforeAll(async () => {
    await FoodLogGraphQL.db.asPromise();
  }, 60000);

  beforeEach(async () => {
    food = await FoodItemGraphQL.create({
      name: 'Parity probe food',
      nutrition: {
        calories_per_serving: 100,
        protein_grams: 5,
        carbs_grams: 20,
        fat_grams: 2,
        fiber_grams: 4,
        sugar_grams: 3,
        sodium_mg: 10,
      },
      serving: { size: 100, unit: 'g' },
      source: 'custom',
      user_id: OWNER,
    });
  });

  afterEach(async () => {
    await Promise.all([
      FoodLogGraphQL.deleteMany({}),
      FoodItemGraphQL.deleteMany({}),
    ]);
  });

  test('both models take their meal_type enum from the shared meal.js', () => {
    // Pair 9's decision. `logMeal` writes a saved Meal's `meal_type` straight
    // into a row here, and `DailySummary` buckets these rows by it, so the two
    // collections share ONE vocabulary rather than two equal literals.
    expect(foodLogShared.MEAL_TYPES).toBe(mealShared.MEAL_TYPES);
    for (const M of [FoodLogRest, FoodLogGraphQL]) {
      expect(M.schema.paths.meal_type.enumValues).toEqual([...mealShared.MEAL_TYPES]);
    }
    expect(MealGraphQL.schema.paths.meal_type.enumValues).toEqual([
      ...FoodLogGraphQL.schema.paths.meal_type.enumValues,
    ]);
  });

  test('both models reject a meal type Meal would reject', async () => {
    await expect(
      FoodLogGraphQL.create({
        user_id: OWNER,
        log_date: new Date('2026-09-05T00:00:00.000Z'),
        meal_type: 'brunch',
        food_item_id: food._id,
        servings: 1,
      })
    ).rejects.toThrow(/meal_type/);
  });

  test('the virtual falls back to the POPULATED food when no snapshot was stored', async () => {
    // The branch the hermetic half cannot reach: this needs a real populate.
    await FoodLogGraphQL.create({
      user_id: OWNER,
      log_date: new Date('2026-09-05T00:00:00.000Z'),
      meal_type: 'dinner',
      food_item_id: food._id,
      servings: 2,
    });

    const populated = await FoodLogGraphQL.findOne({ user_id: OWNER }).populate('food_item_id');
    expect(populated.calculatedNutrition).toEqual({
      calories: 200,
      protein_grams: 10,
      carbs_grams: 40,
      fat_grams: 4,
      fiber_grams: 8,
      sugar_grams: 6,
      sodium_mg: 20,
    });

    // Un-populated, the same row reads zeros rather than throwing — the
    // stored snapshot defaults to 0 on every leaf.
    const bare = await FoodLogGraphQL.findOne({ user_id: OWNER });
    expect(bare.calculatedNutrition.calories).toBe(0);
  });

  test('both sides compute the virtual identically, and it is on the wire', () => {
    const attrs = {
      user_id: OWNER,
      log_date: new Date('2026-09-05T00:00:00.000Z'),
      meal_type: 'lunch',
      food_item_id: new mongoose.Types.ObjectId(),
      servings: 2.5,
      nutrition: { calories_per_serving: 210, protein_grams: 21 },
    };
    const rest = new FoodLogRest(attrs).calculatedNutrition;
    const gql = new FoodLogGraphQL(attrs).calculatedNutrition;
    expect(rest).toEqual(gql);
    expect(rest.calories).toBe(525);
    // `toJSON: { virtuals: true }` on both sides, so it is in every response.
    expect(new FoodLogGraphQL(attrs).toJSON().calculatedNutrition.calories).toBe(525);
  });

  test('the gateway refuses an unscoped list static, fitnessgeek’s does not', async () => {
    for (const [name, args] of [
      ['getLogsForDate', ['2026-09-05']],
      ['getLogsForDateRange', ['2026-09-01', '2026-09-05']],
      ['getRecentLogs', []],
      ['getLogsByMealType', ['lunch', '2026-09-05']],
    ]) {
      await expect(FoodLogGraphQL[name](undefined, ...args)).rejects.toMatchObject({
        code: 'UNAUTHORIZED',
      });
    }

    const RestSide = FoodLogGraphQL.db.model(
      'FoodLogGuardProbe',
      FoodLogRest.schema,
      FoodLogGraphQL.collection.name
    );
    await expect(RestSide.getLogsForDate(undefined, '2026-09-05')).resolves.toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// DailySummary — the shared recompute, and the divergence that ate a field
// ---------------------------------------------------------------------------

describe('DailySummary.updateFromLogs — one recompute, two schemas', () => {
  const { updateDailySummaryFromLogs, summarizeFoodLogs } = dailySummaryShared;

  const DAY = '2026-09-05';
  const START = new Date('2026-09-05T00:00:00.000Z');
  const END = new Date('2026-09-05T23:59:59.999Z');

  let SummaryRestSide;

  beforeAll(async () => {
    await DailySummaryGraphQL.db.asPromise();
    // fitnessgeek's OWN schema, bound to this connection on the gateway's
    // collection: the production topology, two schemas over one collection.
    SummaryRestSide = DailySummaryGraphQL.db.model(
      'DailySummaryRecomputeProbe',
      DailySummaryRest.schema,
      DailySummaryGraphQL.collection.name
    );
  }, 60000);

  const seed = async () => {
    const keto = await FoodItemGraphQL.create({
      name: 'Recompute probe — high fibre',
      nutrition: {
        calories_per_serving: 120,
        protein_grams: 6,
        carbs_grams: 30,
        fat_grams: 4,
        fiber_grams: 12,
        sugar_grams: 2,
        sodium_mg: 90,
      },
      serving: { size: 100, unit: 'g' },
      source: 'custom',
      user_id: OWNER,
    });
    const plain = await FoodItemGraphQL.create({
      name: 'Recompute probe — plain',
      nutrition: {
        calories_per_serving: 200,
        protein_grams: 18,
        carbs_grams: 5,
        fat_grams: 14,
        fiber_grams: 1,
        sugar_grams: 1,
        sodium_mg: 300,
      },
      serving: { size: 100, unit: 'g' },
      source: 'custom',
      user_id: OWNER,
    });
    await FoodLogGraphQL.create([
      {
        user_id: OWNER,
        log_date: new Date('2026-09-05T08:00:00.000Z'),
        meal_type: 'breakfast',
        food_item_id: keto._id,
        servings: 2,
      },
      {
        user_id: OWNER,
        log_date: new Date('2026-09-05T19:00:00.000Z'),
        meal_type: 'dinner',
        food_item_id: plain._id,
        servings: 1.5,
      },
    ]);
  };

  const stripVolatile = (doc) => {
    const { _id, __v, created_at, updated_at, ...rest } = doc;
    return rest;
  };

  afterEach(async () => {
    await Promise.all([
      DailySummaryGraphQL.deleteMany({}),
      FoodLogGraphQL.deleteMany({}),
      FoodItemGraphQL.deleteMany({}),
      UserSettingsGraphQL.deleteMany({}),
    ]);
  });

  test('the gateway’s recompute persists every macro, net carbs included', async () => {
    await seed();
    await DailySummaryGraphQL.updateFromLogs(OWNER, DAY);

    // Read the PERSISTED document, not the one updateFromLogs returned, so
    // that mongoose strict-mode stripping is actually exercised. This is the
    // exact assertion C1 would have failed.
    const stored = await DailySummaryGraphQL.findOne({ user_id: OWNER }).lean();
    expect(stored.totals).toEqual({
      calories: 540,
      protein_grams: 39,
      carbs_grams: 67.5,
      fat_grams: 29,
      fiber_grams: 25.5,
      // (30 − 12) × 2 = 36, plus (5 − 1) × 1.5 = 6.
      net_carbs_grams: 42,
      sugar_grams: 5.5,
      sodium_mg: 630,
    });
    expect(stored.meals.breakfast.calories).toBe(240);
    expect(stored.meals.dinner.calories).toBe(300);
    expect(stored.meals.lunch.calories).toBe(0);
    expect(stored.date).toEqual(START);
  });

  test('fitnessgeek’s schema persists byte-identical numbers on the same logs', async () => {
    // The proof the pair exists for: the two writers agree. Same logs, same
    // window, same shared helper — but the document is written through
    // fitnessgeek's OWN schema object the second time. If either schema were
    // missing a path, strict mode would drop it here and the two would differ.
    await seed();

    await DailySummaryGraphQL.updateFromLogs(OWNER, DAY);
    const viaGateway = await DailySummaryGraphQL.findOne({ user_id: OWNER }).lean();

    await DailySummaryGraphQL.deleteMany({ user_id: OWNER });

    await updateDailySummaryFromLogs({
      SummaryModel: SummaryRestSide,
      FoodLogModel: FoodLogGraphQL,
      UserSettingsModel: UserSettingsGraphQL,
      userId: OWNER,
      startDate: START,
      endDate: END,
    });
    const viaRest = await SummaryRestSide.findOne({ user_id: OWNER }).lean();

    expect(stripVolatile(viaRest)).toEqual(stripVolatile(viaGateway));
    expect(viaRest.totals.net_carbs_grams).toBe(42);

    // And both match the exported arithmetic run over the same logs.
    const logs = await FoodLogGraphQL.find({ user_id: OWNER }).populate('food_item_id');
    expect(viaRest.totals).toEqual(summarizeFoodLogs(logs).totals);
  });

  test('a second recompute does not erase what the first wrote', async () => {
    // The gateway's `dailySummary` QUERY calls updateFromLogs, so a day is
    // recomputed every time it is read. That read-triggers-write path is what
    // turned a missing field into data loss rather than a stale value.
    await seed();
    await DailySummaryGraphQL.updateFromLogs(OWNER, DAY);
    await DailySummaryGraphQL.updateFromLogs(OWNER, DAY);

    const stored = await DailySummaryGraphQL.findOne({ user_id: OWNER }).lean();
    expect(stored.totals.net_carbs_grams).toBe(42);
    expect(await DailySummaryGraphQL.countDocuments({ user_id: OWNER })).toBe(1);
  });

  test('goals_met comes from UserSettings.nutrition_goal — and three of the four can never be met', async () => {
    await seed();
    await UserSettingsGraphQL.create({
      user_id: OWNER,
      nutrition_goal: { daily_calorie_target: 500, protein_grams: 30, carbs_grams: 200 },
    });

    await DailySummaryGraphQL.updateFromLogs(OWNER, DAY);
    const stored = await DailySummaryGraphQL.findOne({ user_id: OWNER }).lean();

    // 540 >= 500, so calories is met. The other three are NOT, and not
    // because the day missed them: `UserSettings.nutrition_goal` declares
    // `daily_calorie_target` and no `protein_grams` / `carbs_grams` /
    // `fat_grams` at all, so strict mode dropped the two written just above
    // and `evaluateDailyGoalsMet` reads `undefined` for all three. That makes
    // `goals_met.protein`, `.carbs` and `.fat` permanently false in
    // production, identically on both sides. Found by consolidating; shipped
    // behaviour, deliberately unchanged, recorded as a follow-up in §12 of
    // DOCS/FITNESSGEEK_MODEL_CONSOLIDATION.md.
    expect(stored.goals_met).toEqual({
      calories: true,
      protein: false,
      carbs: false,
      fat: false,
    });

    const settings = await UserSettingsGraphQL.findOne({ user_id: OWNER }).lean();
    expect(settings.nutrition_goal.daily_calorie_target).toBe(500);
    expect(settings.nutrition_goal.protein_grams).toBeUndefined();
    expect(settings.nutrition_goal.carbs_grams).toBeUndefined();

    // The helper itself is fine — hand it a goal object that HAS the macro and
    // it says so. The gap is in the settings schema, not in the arithmetic.
    expect(
      dailySummaryShared.evaluateDailyGoalsMet(stored.totals, {
        daily_calorie_target: 500,
        protein_grams: 30,
      })
    ).toEqual({ calories: true, protein: true, carbs: false, fat: false });
  });

  test('both wrappers delegate the recompute and neither restates the arithmetic', () => {
    // The carve-out is only worth anything if both sides actually use it.
    for (const M of [DailySummaryRest, DailySummaryGraphQL]) {
      const src = String(M.schema.statics.updateFromLogs);
      expect(src).toContain('updateDailySummaryFromLogs');
      expect(src).not.toContain('net_carbs_grams');
      expect(src).not.toContain('Math.max(');
      // The date normalization stayed app-side: @geeksuite/utils is ESM-only
      // and cannot be required from the CommonJS shared package.
      expect(src).toContain('toUtcMidnight');
    }
    // The shared factory attaches no statics at all.
    expect(
      Object.keys(dailySummaryShared.createDailySummarySchema(mongoose).statics)
    ).toEqual([]);
    // The deliberate asymmetry is the guard, and nothing else.
    const statics = (M) => Object.keys(M.schema.statics).sort();
    expect(statics(DailySummaryRest)).toEqual(statics(DailySummaryGraphQL));
    expect(statics(DailySummaryRest)).toEqual([
      'getOrCreate',
      'getSummaryRange',
      'updateFromLogs',
    ]);
  });

  test('the gateway refuses an unscoped recompute, fitnessgeek’s copy does not', async () => {
    for (const [name, args] of [
      ['getOrCreate', [DAY]],
      ['updateFromLogs', [DAY]],
      ['getSummaryRange', [DAY, DAY]],
    ]) {
      await expect(DailySummaryGraphQL[name](undefined, ...args)).rejects.toMatchObject({
        code: 'UNAUTHORIZED',
      });
    }
    await expect(SummaryRestSide.getSummaryRange(undefined, DAY, DAY)).resolves.toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// BodyComposition — the unique dedupe index, bounds, and log_date's UTC
// handling, against real Mongo (the hermetic fitnessgeek suite covers the
// same ground without a database; this half proves the index actually
// enforces the constraint at the collection level).
// ---------------------------------------------------------------------------

describe('BodyComposition dedupe index, bounds and UTC log_date (real Mongo)', () => {
  const legalDoc = (over = {}) => ({
    userId: OWNER,
    weight_value: 246.0,
    measured_at: new Date('2026-09-16T08:01:00.000Z'),
    log_date: new Date('2026-09-16T00:00:00.000Z'),
    source: 'arboleaf_pdf',
    ...over,
  });

  afterEach(async () => {
    await BodyCompositionGraphQL.deleteMany({ userId: OWNER });
  });

  test('a second scan for the same user at the same measured_at collides — the real E11000', async () => {
    // The scenario the shared module's header names: a user shares the PDF,
    // then later shares a photo of the exact same printout. Same userId, same
    // instant read off the report, so the second insert must collide rather
    // than double-count the reading. A file hash could not do this — the two
    // uploads are different bytes.
    await BodyCompositionGraphQL.create(legalDoc());
    await expect(BodyCompositionGraphQL.create(legalDoc())).rejects.toMatchObject({
      code: 11000,
    });
    expect(await BodyCompositionGraphQL.countDocuments({ userId: OWNER })).toBe(1);
  });

  test('the same user at a DIFFERENT measured_at is a second, legitimate scan', async () => {
    await BodyCompositionGraphQL.create(legalDoc());
    await BodyCompositionGraphQL.create(
      legalDoc({ measured_at: new Date('2026-09-17T08:03:00.000Z'), log_date: new Date('2026-09-17T00:00:00.000Z') })
    );
    expect(await BodyCompositionGraphQL.countDocuments({ userId: OWNER })).toBe(2);
  });

  test('a different user at the SAME measured_at is not a collision', async () => {
    const other = String(new mongoose.Types.ObjectId());
    await BodyCompositionGraphQL.create(legalDoc());
    await BodyCompositionGraphQL.create(legalDoc({ userId: other }));
    expect(await BodyCompositionGraphQL.countDocuments({ measured_at: legalDoc().measured_at })).toBe(2);
    await BodyCompositionGraphQL.deleteMany({ userId: other });
  });

  test('both models declare the SAME unique index, not one each', () => {
    const uniqueOf = (schema) =>
      schema
        .indexes()
        .filter(([, opts = {}]) => opts.unique)
        .map(([keys]) => keys);
    expect(uniqueOf(BodyCompositionRest.schema)).toEqual([{ userId: 1, measured_at: 1 }]);
    expect(uniqueOf(BodyCompositionGraphQL.schema)).toEqual([{ userId: 1, measured_at: 1 }]);
  });

  test('log_date persists as exact UTC midnight through a real write and read-back', async () => {
    // Regression target: were `log_date` ever given a `Date.now`-shaped
    // default (an INSTANT default on a CALENDAR field), a round-trip through
    // Mongo would still show the seconds/milliseconds of whenever the row was
    // inserted. This schema declares no default at all — the value written is
    // the value read back, byte for byte.
    const midnight = new Date('2026-09-16T00:00:00.000Z');
    await BodyCompositionGraphQL.create(legalDoc({ log_date: midnight }));

    const stored = await BodyCompositionGraphQL.findOne({ userId: OWNER }).lean();
    expect(new Date(stored.log_date).toISOString()).toBe('2026-09-16T00:00:00.000Z');

    const viaRest = await RestSide().findOne({ userId: OWNER });
    expect(viaRest.toJSON().formatted_date).toBe('2026-09-16');
  });

  test('the numeric bounds are enforced identically by both models', async () => {
    for (const Model of [BodyCompositionRest, BodyCompositionGraphQL]) {
      const overWeight = new Model(legalDoc({ weight_value: 1001 }));
      expect(overWeight.validateSync().errors.weight_value).toBeTruthy();

      const overIndex = new Model(legalDoc({ visceral_fat_index: 61 }));
      expect(overIndex.validateSync().errors.visceral_fat_index).toBeTruthy();

      const badConfidence = new Model(legalDoc({ extraction: { confidence: 1.5 } }));
      expect(badConfidence.validateSync().errors['extraction.confidence']).toBeTruthy();
    }
  });

  test('an unknown source is rejected by both models', () => {
    for (const Model of [BodyCompositionRest, BodyCompositionGraphQL]) {
      const err = new Model(legalDoc({ source: 'fitbit' })).validateSync();
      expect(err && err.errors.source).toBeTruthy();
    }
  });

  // fitnessgeek's own schema bound to the gateway's connection and collection
  // — the production topology, exactly as the write-through block above does
  // for every other pair.
  function RestSide() {
    return BodyCompositionGraphQL.db.model(
      'BodyCompositionRestSide',
      BodyCompositionRest.schema,
      BodyCompositionGraphQL.collection.name
    );
  }
});

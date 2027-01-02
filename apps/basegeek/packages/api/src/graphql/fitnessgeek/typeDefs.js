import { gql } from 'graphql-tag';

export const typeDefs = gql`


  type DashboardSettings {
    show_current_weight: Boolean
    show_blood_pressure: Boolean
    show_calories_today: Boolean
    show_login_streak: Boolean
    show_nutrition_today: Boolean
    show_garmin_summary: Boolean
    show_quick_actions: Boolean
    show_weight_goal: Boolean
    show_nutrition_goal: Boolean
    card_order: [String]
  }

  type GarminSettings {
    enabled: Boolean
    username: String
    last_connected_at: Date
  }

  # Per-user opt-outs for health alerts (default on).
  type HealthAlertSettings {
    sleep_apnea_screening: Boolean
  }

  type HealthBaselines {
    weeklyHRV: Float
    restingHR: Float
    lastUpdated: Date
  }

  type NotificationSettings {
    enabled: Boolean
    daily_reminder: Boolean
    goal_reminders: Boolean
  }

  type KetoMacroSplit {
    preset: String
    fat_pct: Float
    protein_pct: Float
    carb_pct: Float
  }

  type KetoSettings {
    net_carb_limit_g: Float
    track_net_carbs: Boolean
    macro_split: KetoMacroSplit
  }

  type NutritionGoalSettings {
    enabled: Boolean
    start_date: Date
    start_weight: Float
    target_weight: Float
    activity_level: String
    weight_change_rate: Float
    plan_type: String
    calorie_target_mode: String
    auto_base_calories: Float
    fixed_calories: Float
    activity_eatback_fraction: Float
    activity_eatback_cap_kcal: Float
    protein_g_per_lb_goal: Float
    fat_g_per_lb_goal: Float
    goal_weight_lbs: Float
    show_adjustment: Boolean
    daily_calorie_target: Float
    weekly_schedule: [Float]
    # One date's number, set by hand; beats weekly_schedule for that date only.
    day_overrides: [NutritionDayOverride]
    min_safe_calories: Float
    bmr: Float
    tdee: Float
    # Provenance for the two numbers above — see the shared schema's comment
    # on \`bmr_calc_version\`. The INPUT side of this settings write is a
    # JSON scalar, so a new field reaches Mongo without being declared; this
    # READ type is what decides whether it ever reaches the browser again.
    # Omitting it here is how a field exists in the database, is written
    # correctly, and still renders as undefined forever.
    bmr_calc_version: Float
    # 'scan' (Katch-McArdle from lean mass) or 'mifflin'; null = saved before
    # 2026-09-22, i.e. Mifflin. DOCS/FITNESSGEEK_BODY_DATA_PLAN.md D1.
    bmr_source: String
    lean_mass_lb: Float
    protein_g_per_lb_lean: Float
    calc_inputs: NutritionGoalCalcInputs
    timeline_weeks: Float
    estimated_end_date: Date
    mode: String
    keto: KetoSettings
  }

  type NutritionDayOverride {
    date: String
    calories: Float
  }

  # What the saved plan's BMR was actually computed from. Persisted so a plan
  # can be re-derived or audited; plans written before 2026-09-20 have none,
  # which is precisely why they cannot be repaired automatically.
  type NutritionGoalCalcInputs {
    weight_lb: Float
    height_in: Float
    age: Float
    gender: String
    activity_level: String
    # Garmin's 30-day mean active kcal when activity_level is 'measured'.
    active_kcal: Float
  }

  type WeightGoalSettings {
    enabled: Boolean
    startWeight: Float
    targetWeight: Float
    startDate: String
    goalDate: String
    ratePerWeek: Float
    lastRecalculated: String
    unit: String
    is_active: Boolean
  }

  type UnitSettings {
    weight: String
    height: String
  }

  type AIFeatures {
    natural_language_food_logging: Boolean
    meal_suggestions: Boolean
    nutrition_analysis: Boolean
    goal_recommendations: Boolean
  }

  type AISettings {
    enabled: Boolean
    features: AIFeatures
  }

  # Simple and Full (apps/fitnessgeek/DOCS/SIMPLE_AND_FULL_PLAN.md). \`mode\`
  # null means the person never chose, and the app decides from their history.
  type FitnessExperienceSettings {
    mode: String
    larger_text: Boolean
    first_run_done: Boolean
    preferred_name: String
    goal: String
  }

  type HouseholdSettings {
    household_id: String
    name: String
    display_name: String
    share_food_logs: Boolean
    share_weight: Boolean
    share_meals: Boolean
  }

  type HouseholdMember {
    user_id: ID!
    display_name: String
    shares_food_logs: Boolean
    shares_weight: Boolean
    shares_meals: Boolean
  }

  type Household {
    household_id: String
    "The household's name, e.g. Crocker. Same for every member."
    name: String
    display_name: String
    share_food_logs: Boolean
    share_weight: Boolean
    share_meals: Boolean
    members: [HouseholdMember]
  }

  type FitnessUserSettings {
    id: ID!
    user_id: String!
    theme: String
    influxEnabled: Boolean
    dashboard: DashboardSettings
    garmin: GarminSettings
    healthBaselines: HealthBaselines
    health_alerts: HealthAlertSettings
    notifications: NotificationSettings
    nutrition_goal: NutritionGoalSettings
    weight_goal: WeightGoalSettings
    units: UnitSettings
    ai: AISettings
    experience: FitnessExperienceSettings
    household: HouseholdSettings
    favorite_foods: [FitnessFood]
    created_at: Date
    updated_at: Date
  }

  input FitnessUserSettingsInput {
    theme: String
    influxEnabled: Boolean
    dashboard: FitnessJSON
    garmin: FitnessJSON
    healthBaselines: FitnessJSON
    health_alerts: FitnessJSON
    notifications: FitnessJSON
    nutrition_goal: FitnessJSON
    weight_goal: FitnessJSON
    units: FitnessJSON
    ai: FitnessJSON
    experience: FitnessJSON
    household: FitnessJSON
  }

  scalar FitnessJSON

  "One reminder. 'at' is 'HH:MM', 24-hour, on the person's own clock."
  type FitnessReminder {
    on: Boolean!
    at: String!
  }

  type FitnessMealReminders {
    breakfast: FitnessReminder!
    lunch: FitnessReminder!
    dinner: FitnessReminder!
  }

  "By the medication's time of day. One with no time set counts as morning."
  type FitnessMedReminders {
    morning: FitnessReminder!
    afternoon: FitnessReminder!
    evening: FitnessReminder!
    bedtime: FitnessReminder!
  }

  type FitnessReminders {
    meals: FitnessMealReminders!
    meds: FitnessMedReminders!
  }

  input FitnessReminderInput {
    on: Boolean
    at: String
  }

  input FitnessMealRemindersInput {
    breakfast: FitnessReminderInput
    lunch: FitnessReminderInput
    dinner: FitnessReminderInput
  }

  input FitnessMedRemindersInput {
    morning: FitnessReminderInput
    afternoon: FitnessReminderInput
    evening: FitnessReminderInput
    bedtime: FitnessReminderInput
  }

  "Only what is sent changes."
  input FitnessRemindersInput {
    meals: FitnessMealRemindersInput
    meds: FitnessMedRemindersInput
  }

  "A device that gets this person's FitnessGeek reminders."
  type FitnessPushSubscription {
    id: ID!
    endpoint: String!
    userAgent: String
    timeZone: String!
    createdAt: Date
  }

  input FitnessPushKeysInput {
    p256dh: String!
    auth: String!
  }

  type FitnessWeight {
    id: ID!
    userId: String!
    weight_value: Float!
    log_date: Date!
    notes: String
    source: String
    formatted_date: String
    created_at: Date
    updated_at: Date
  }

  input WeightInput {
    weight_value: Float!
    log_date: Date
    notes: String
  }

  type NutritionGoals {
    id: ID!
    user_id: String!
    calories: Float
    protein_grams: Float
    carbs_grams: Float
    fat_grams: Float
    fiber_grams: Float
    sugar_grams: Float
    sodium_mg: Float
    start_date: Date
    end_date: Date
    is_active: Boolean
    created_at: Date
    updated_at: Date
  }

  input NutritionGoalsInput {
    calories: Float
    protein_grams: Float
    carbs_grams: Float
    fat_grams: Float
    fiber_grams: Float
    sugar_grams: Float
    sodium_mg: Float
    start_date: Date
    end_date: Date
    is_active: Boolean
  }

  type NutritionData {
    calories_per_serving: Float
    protein_grams: Float
    carbs_grams: Float
    fat_grams: Float
    fiber_grams: Float
    sugar_grams: Float
    sodium_mg: Float
  }

  input NutritionDataInput {
    calories_per_serving: Float
    protein_grams: Float
    carbs_grams: Float
    fat_grams: Float
    fiber_grams: Float
    sugar_grams: Float
    sodium_mg: Float
  }

  type FitnessFood {
    id: ID!
    name: String
    brand: String
    serving_size: Float
    serving_unit: String
    nutrition: NutritionData
    barcode: String
    is_verified: Boolean
    "Where the row came from: 'custom' (made by a person), 'usda', 'openfoodfacts', 'ai', …"
    source: String
    "Set only on a recipe: the ingredients this food's per-serving nutrition is computed from."
    recipe: FitnessRecipe
    user_id: String
    is_deleted: Boolean
    created_at: Date
    updated_at: Date
  }

  "A custom food built from ingredients (apps/fitnessgeek/DOCS/RECIPES_PLAN.md)."
  type FitnessRecipe {
    yield_servings: Float
    ingredients: [FitnessRecipeIngredient]
  }

  type FitnessRecipeIngredient {
    "Catalog row it came from, when there is one. Nutrition below is a snapshot, not a live link."
    food_item_id: ID
    name: String
    "What the person typed: amount and unit, e.g. 1 lb."
    amount: Float
    unit: String
    "That amount in servings of the ingredient."
    servings: Float
    "The ingredient's own serving, which amount/unit were converted against."
    serving_size: Float
    serving_unit: String
    "Per ONE serving of the ingredient."
    nutrition: NutritionData
    "True when the nutrition came from an AI estimate rather than a catalog row."
    estimated: Boolean
  }

  input FitnessRecipeInput {
    yield_servings: Float!
    ingredients: [FitnessRecipeIngredientInput!]!
  }

  input FitnessRecipeIngredientInput {
    food_item_id: ID
    name: String!
    amount: Float
    unit: String
    servings: Float!
    serving_size: Float
    serving_unit: String
    nutrition: NutritionDataInput!
    estimated: Boolean
  }

  input FitnessFoodInput {
    """
    Catalog row id, when the client already has one. A value that is not a
    Mongo ObjectId — the synthetic ids food search mints, e.g. 'usda_1234'
    or 'openfoodfacts_5000112548167' — means "not in the catalog yet".
    Read ONLY by 'FoodLogInput.food_item'; 'addFitnessFood' /
    'updateFitnessFood' ignore it.
    """
    id: ID
    name: String!
    brand: String
    serving_size: Float!
    serving_unit: String!
    barcode: String
    nutrition: NutritionDataInput!
    """
    Catalog provenance: one of 'nutritionix', 'usda', 'openfoodfacts',
    'custom', 'ai', 'fatsecret'. Read ONLY by 'FoodLogInput.food_item', where
    it feeds the '(source, source_id)' dedupe — 'addFitnessFood' /
    'updateFitnessFood' always write 'custom' and ignore this field.
    """
    source: String
    """
    Provenance id within 'source' (USDA fdcId, OpenFoodFacts code, …). Same
    scope as 'source': only 'FoodLogInput.food_item' reads it.
    """
    source_id: String
    """
    Makes this food a recipe. When sent, the server recomputes 'nutrition'
    (per recipe serving) and sets the serving to 1 'serving'; the client's
    'nutrition' / 'serving_*' are ignored. Read by 'addFitnessFood' /
    'updateFitnessFood' only.
    """
    recipe: FitnessRecipeInput
  }

  type FoodLog {
    id: ID!
    user_id: String!
    log_date: Date!
    meal_type: String!
    food_item_id: FitnessFood!
    servings: Float!
    notes: String
    nutrition: NutritionData
    calculatedNutrition: NutritionData
    """
    true: the numbers are a guess. false: a person set the calories. null: not
    known, which is every entry logged before this field existed.
    """
    estimated: Boolean
    """
    Shared by the rows one logging of a meal made (logMeal, copyFitnessMeal, a
    described saved meal); what removeMealLog and moveMealLog take. null: logged
    by itself, before this field existed, or since moved away from the rest.
    """
    meal_log_id: String
    created_at: Date
    updated_at: Date
  }

  input FoodLogInput {
    """
    Calendar date, not an instant. A plain 'YYYY-MM-DD' is normalized to
    **UTC** midnight ('@geeksuite/utils' 'toUtcMidnight'), which is what every
    read path here queries against. Deliberately NOT the local midnight the
    old REST 'POST /api/meals/:id/add-to-log' wrote — that lands on the wrong
    UTC day for anyone west of UTC.
    """
    log_date: Date!
    meal_type: String!
    """
    An existing catalog row. Required unless 'food_item' is supplied; when
    both are given and 'food_item.id' is an ObjectId they must agree, because
    'food_item.id' wins.
    """
    food_item_id: ID
    """
    A whole food object, for logging something that is not in the catalog yet
    — a search result, a barcode scan, an AI-generated food. When its 'id' is
    absent or is not an ObjectId the server dedupes on 'barcode', then
    '(source, source_id)', then '(name, brand)', and otherwise creates a
    **global** catalog row ('user_id: null') carrying 'source'/'source_id'.
    Whatever it resolves to still has to pass the catalog accessibility check.
    """
    food_item: FitnessFoodInput
    servings: Float!
    notes: String
    nutrition: NutritionDataInput
    "For Undo of removeMealLog: the removed row's own, so the meal is one thing again."
    meal_log_id: String
  }

  """
  Partial patch for an existing food log: every field is optional and only the
  ones actually supplied are written. Omitting 'food_item_id' also skips the
  catalog accessibility check, so editing the servings on a log whose food has
  since been soft-deleted still works.
  """
  input FoodLogUpdateInput {
    """
    Moves the entry to another day. Send a plain 'YYYY-MM-DD'; same UTC-midnight
    normalization as 'FoodLogInput.log_date'. Must be a real day between 2000
    and a year from now. Both days' summaries are recomputed.
    """
    log_date: Date
    meal_type: String
    food_item_id: ID
    servings: Float
    notes: String
    nutrition: NutritionDataInput
    """
    Per-serving overrides on THIS log's nutrition snapshot (the catalog food is
    untouched); any left out keep their value. calories 0-10000, the three
    macros 0-1000 grams. 'calories' is the snapshot's 'calories_per_serving'.
    """
    calories: Float
    protein_grams: Float
    carbs_grams: Float
    fat_grams: Float
    """
    true: use the new calories per serving the next time this food is logged
    too. The caller's own food is corrected; a shared one is left alone and the
    caller gets a private version of it. Does nothing unless the calories per
    serving change.
    """
    remember: Boolean
  }

  type MealItem {
    "The food as this meal logs it for the caller: its 'nutrition' is what one serving will be logged at."
    food_item_id: FitnessFood!
    servings: Float!
  }

  input MealItemInput {
    food_item_id: ID!
    servings: Float!
    """
    Per serving, when the entry being saved says something other than its food.
    Kept only if it differs. Left out on an update, the saved one stays.
    """
    nutrition: NutritionDataInput
  }

  type FitnessMeal {
    id: ID!
    user_id: String
    name: String!
    meal_type: String!
    food_items: [MealItem]
    is_deleted: Boolean
    created_at: Date
    updated_at: Date
    totalNutrition: NutritionData
    "The household name of whoever saved it, when that isn't the caller; it can be logged but not changed. null: the caller's own."
    shared_by: String
  }

  input FitnessMealInput {
    name: String!
    meal_type: String!
    food_items: [MealItemInput]
  }

  "What a medication's schedule used to be, up to but not including 'until' (YYYY-MM-DD)."
  type FitnessMedicationPastSchedule {
    until: String!
    "daily, some_days, as_needed, or stopped (a gap when it wasn't being taken)"
    kind: String!
    days: [String!]
    times: [String!]
  }

  type FitnessMedication {
    id: ID!
    user_id: String!
    display_name: String!
    is_supplement: Boolean
    med_type: String
    rxcui: String
    ingredient_name: String
    brand_name: String
    form: String
    route: String
    strength: String
    dose_value: Float
    dose_unit: String
    sig: String
    times_of_day: [String]
    "daily, some_days or as_needed. Null means daily."
    schedule_kind: String
    "For some_days: mon, tue, wed, thu, fri, sat, sun."
    schedule_days: [String!]
    "YYYY-MM-DD: not due from this day on. Null while it is being taken."
    stopped_on: String
    "Oldest first."
    past_schedules: [FitnessMedicationPastSchedule!]
    suggested_indications: [String]
    user_indications: [String]
    supply_start_date: Date
    days_supply: Int
    notes: String
    created_at: Date
    updated_at: Date
  }

  input FitnessMedicationInput {
    display_name: String!
    is_supplement: Boolean
    med_type: String
    rxcui: String
    ingredient_name: String
    brand_name: String
    form: String
    route: String
    strength: String
    dose_value: Float
    dose_unit: String
    sig: String
    times_of_day: [String]
    schedule_kind: String
    schedule_days: [String!]
    # Readable on FitnessMedication and present on the model
    # (packages/schemas/fitnessgeek/medication.js) but missing here, which
    # broke Add and Edit Medication outright rather than silently:
    # Medications.jsx's buildPayload() sends suggested_indications on EVERY
    # save, and an unrecognized field on an input-object VARIABLE is a
    # coercion error - graphql-js refuses the whole operation before the
    # resolver runs, even when the value is []. The RxNorm-derived
    # suggestions are cached on the record so the edit form can re-offer
    # them, so the field is declared rather than stripped client-side.
    suggested_indications: [String]
    user_indications: [String]
    supply_start_date: Date
    days_supply: Int
    notes: String
  }

  type LoginStreak {
    currentStreak: Int
    longestStreak: Int
    lastLoginDate: String
    streakStartDate: String
  }

  type MealTotals {
    calories: Float
    protein_grams: Float
    carbs_grams: Float
    fat_grams: Float
  }

  type DailySummaryMeals {
    breakfast: MealTotals
    lunch: MealTotals
    dinner: MealTotals
    snack: MealTotals
  }

  type DailySummaryTotals {
    calories: Float
    protein_grams: Float
    carbs_grams: Float
    fat_grams: Float
    fiber_grams: Float
    net_carbs_grams: Float
    sugar_grams: Float
    sodium_mg: Float
  }

  type FitnessDailySummary {
    date: String
    totals: DailySummaryTotals
    meals: DailySummaryMeals
    calorieGoal: Float
  }

  type MacroDay {
    # YYYY-MM-DD on a day set by hand (day_overrides, or today when it is one);
    # null on the plan's own weekdays.
    date: String
    dayIndex: Int
    base_calories: Float
    activity_add_kcal: Float
    target_calories: Float
    protein_g: Float
    fat_g: Float
    carbs_g: Float
  }

  type MacroRules {
    goal_weight_lbs: Float
    protein_g_per_lb: Float
    fat_g_per_lb: Float
    # Protein's basis: 'lean_mass' (a recent body scan exists — protein is
    # protein_g_per_lb_lean x lean_mass_lb), 'goal_weight' (protein_g_per_lb x
    # goal_weight_lbs) or 'percent' (keto split, no scan). @geeksuite/utils
    # macros.js; DOCS/FITNESSGEEK_BODY_DATA_PLAN.md D3/D4.
    protein_basis: String
    protein_g_per_lb_lean: Float
    lean_mass_lb: Float
    keto: Boolean
    # The plan's own limit, on keto; null off it. Not the split's carb grams.
    net_carb_limit_g: Float
    calorie_target_mode: String
    activity_eatback_fraction: Float
    activity_eatback_cap_kcal: Float
  }

  type MacroFixed {
    protein_g: Float
    fat_g: Float
    protein_kcal: Float
    fat_kcal: Float
  }

  type MacroCalories {
    daily: Float
    weekly_schedule: [Float]
  }

  type DerivedMacros {
    rules: MacroRules
    fixed: MacroFixed
    calories: MacroCalories
    # The plan's recurring week, Monday first. Never holds a one-day change.
    weekly: [MacroDay]
    # Every stored one-day change, whatever \`date\` was asked about. A day's
    # target is its entry here if it has one, else its weekday in \`weekly\`.
    day_overrides: [MacroDay]
    # The day asked about, its one-day change already applied.
    today: MacroDay
    todayIndex: Int
  }

  # ---- Body composition (DOCS/FITNESSGEEK_BODY_DATA_PLAN.md §3.2) ----------
  # Scans are stored as the scale's primaries; everything else is derived on
  # read by @geeksuite/schemas' derive(). Every AVERAGE and CHANGE below
  # follows the smoothing rule (@geeksuite/utils bodyComp.js): no field here
  # is ever the difference between two individual scans.

  type BodyCompSegment {
    muscle_lb: Float
    fat_lb: Float
  }

  type BodyCompDerived {
    fat_free_mass_lb: Float
    body_fat_pct: Float
    body_water_pct: Float
    skeletal_muscle_pct: Float
    bmr_kcal: Float
    bmi: Float
    smi: Float
  }

  type BodyComposition {
    id: ID!
    # The instant printed on the scan, and the UTC-midnight calendar day it
    # counts for — two different things (THE_CONTEXT.md §3.1).
    measured_at: Date!
    log_date: Date!
    source: String!
    weight_value: Float!
    body_fat_mass_lb: Float
    body_water_l: Float
    protein_lb: Float
    bone_mass_lb: Float
    skeletal_muscle_lb: Float
    subcutaneous_fat_lb: Float
    visceral_fat_index: Float
    height_cm: Float
    left_arm: BodyCompSegment
    right_arm: BodyCompSegment
    trunk: BodyCompSegment
    left_leg: BodyCompSegment
    right_leg: BodyCompSegment
    device_name: String
    derived: BodyCompDerived
  }

  # Means over the scans in a window. \`scans\` is how many; \`from\`/\`to\`
  # are the first and last scan days actually inside it.
  type BodyCompWindow {
    from: Date!
    to: Date!
    scans: Int!
    weight_lb: Float
    fat_mass_lb: Float
    lean_mass_lb: Float
    body_fat_pct: Float
    skeletal_muscle_lb: Float
    body_water_pct: Float
    visceral_fat_index: Float
    bmr_kcal: Float
  }

  # 7-day mean vs 7-day mean, window centres at least 14 days apart. When
  # \`available\` is false every change is null and \`available_from\` says
  # when the comparison should first appear if scanning continues.
  type BodyCompChange {
    available: Boolean!
    available_from: Date
    gap_days: Int
    baseline: BodyCompWindow
    latest: BodyCompWindow
    weight_change_lb: Float
    fat_change_lb: Float
    lean_change_lb: Float
  }

  # The BMR a plan made today would use: 'scan' (Katch-McArdle from the 14-day
  # mean lean mass, latest scan <= 30 days old) or 'mifflin' (no usable scan;
  # \`bmr\` is null here because Mifflin needs profile inputs the gateway
  # does not hold — the planner computes it).
  type BodyCompBmr {
    bmr: Float
    source: String!
    lean_mass_lb: Float
    scans: Int
    scan_age_days: Int
  }

  type BodyCompSummary {
    total_scans: Int!
    first_scan_at: Date
    latest_scan_at: Date
    # 14-day mean ending at the latest scan.
    current: BodyCompWindow
    change: BodyCompChange!
    bmr: BodyCompBmr!
  }

  type BloodPressure {
    id: ID!
    userId: String!
    systolic: Float!
    diastolic: Float!
    pulse: Float
    # The calendar DAY the reading belongs to, at UTC midnight, and the
    # INSTANT it was taken. Two different things — see THE_CONTEXT.md §3.1.
    # \`measured_at\` is what distinguishes a morning reading from an evening
    # one and what the unique (userId, measured_at) index dedupes on.
    # Nullable because rows predating the 2026-09 backfill may lack it.
    measured_at: Date
    log_date: Date!
    notes: String
    formatted_date: String
    status: String
    created_at: Date
    updated_at: Date
  }

  input BloodPressureInput {
    systolic: Float!
    diastolic: Float!
    pulse: Float
    # Optional: the backend defaults it to now when a caller omits it.
    # It must be declared here regardless — GraphQL rejects an undeclared
    # input field by failing the WHOLE mutation, so a client sending
    # \`measured_at\` against a schema without it cannot log at all.
    measured_at: Date
    log_date: Date
    notes: String
  }

  type FitnessFoodReport {
    range: FitnessJSON
    totals: FitnessJSON
    averages: FitnessJSON
    daily: [FitnessJSON]
    meals: FitnessJSON
    topFoods: [FitnessJSON]
    goalCompliance: FitnessJSON
    # The plan's daily targets ({ calories, protein, carbs, fat, fiber }), or
    # null without a plan — what the day ribbon colours against.
    targets: FitnessJSON
    # Days in the range with at least one log. \`averages\` divide by this,
    # not by the range length: an unlogged day is unknown, not zero.
    days_logged: Int
  }

  type FitnessTrendReport {
    range: FitnessJSON
    daily: [FitnessJSON]
    rolling: [FitnessJSON]
    weights: [FitnessJSON]
    highlights: [String]
  }

  type FitnessInsight {
    type: String
    content: String
    generatedAt: Date
    context: FitnessJSON
    # Governed insights (2026-11-06): false when no model answered (daily cap,
    # aiGeek down or slow, an empty answer). Then content is null and message
    # is the sentence to show in place. Null on answers from older gateways.
    ok: Boolean
    reason: String
    message: String
    provenance: AIProvenance
  }

  input ChatMessageInput {
    role: String
    content: String
  }

  type GarminStatus {
    enabled: Boolean
    hasCredentials: Boolean
    hasTokens: Boolean
    lastConnectedAt: Date
  }

  type GarminActivity {
    activityId: ID
    activityName: String
    activityType: String
    startTimeLocal: String
    startTimeGMT: String
    duration: Float
    distance: Float
    calories: Float
    averageHR: Float
    maxHR: Float
    averageSpeed: Float
    elevationGain: Float
    steps: Int
  }

  type GarminDaily {
    date: String
    steps: Int
    activeCalories: Int
    restingHR: Int
    weightLbs: Float
    sleepMinutes: Int
    fetchedAt: String
    lastSyncAt: Date
  }

  type GarminSleepData {
    date: String
    totalSleepMinutes: Int
    deepSleepMinutes: Int
    lightSleepMinutes: Int
    remSleepMinutes: Int
    awakeSleepMinutes: Int
    sleepStartTime: String
    sleepEndTime: String
    sleepScore: Int
    sleepQuality: String
    sleepFeedback: String
    restingHeartRate: Int
    avgOvernightHrv: Int
    hrvStatus: String
    avgSpO2: Int
    avgRespiration: Float
    avgSleepStress: Int
    bodyBatteryChange: Int
  }

  """
  One thing the person said they ate, turned into a **search query** — never a
  food. The frontend runs \`query\` through the existing food search and logs
  the row the user ticks through the ordinary \`addFoodLog\` mutation, so a
  fragment with no catalog match becomes "no match — search?" rather than an
  invented item.
  """
  type ParsedFoodFragment {
    """The piece of the person's own sentence this came from."""
    text: String!
    """What to search the food catalog for. Non-empty, at most 80 characters."""
    query: String!
    """How many of it. Greater than 0, at most 50."""
    servings: Float!
    """The measure word they used ('cup', 'slice'), or null. A UI hint; the nutrition math never reads it."""
    unit: String
    """breakfast | lunch | dinner | snack."""
    mealType: String!
  }

  """
  A quick-add proposal. Nothing here is written: every row the user keeps goes
  through \`addFoodLog\` after an explicit action, exactly as a hand-entered one
  would.
  """
  type ParsedFoodEntry {
    fragments: [ParsedFoodFragment!]!
    provenance: AIProvenance!
  }

  type Query {
    fitnessUserSettings: FitnessUserSettings
    # Newest first. Every argument optional; with none, every row (older
    # frontends send none). startDate/endDate bound log_date inclusively;
    # limit (1-5000) keeps the newest N.
    fitnessWeights(startDate: Date, endDate: Date, limit: Int): [FitnessWeight]
    fitnessWeight(id: ID!): FitnessWeight
    activeNutritionGoals: NutritionGoals
    nutritionGoalsHistory: [NutritionGoals]
    "mine: true = only the caller's own rows (the My Foods library), not the shared catalog."
    fitnessFoods(search: String, mine: Boolean): [FitnessFood]
    fitnessFood(id: ID!): FitnessFood
    foodLogs(date: Date, startDate: Date, endDate: Date, mealType: String): [FoodLog]
    foodLog(id: ID!): FoodLog
    fitnessMeals(mealType: String, search: String): [FitnessMeal]
    fitnessMeal(id: ID!): FitnessMeal
    fitnessMedications: [FitnessMedication]
    fitnessMedication(id: ID!): FitnessMedication
    # Same optional window / newest-N arguments as fitnessWeights.
    bloodPressures(startDate: Date, endDate: Date, limit: Int): [BloodPressure]
    bloodPressure(id: ID!): BloodPressure
    # Scans, oldest first, within an inclusive calendar-day window (either end
    # optional).
    bodyCompositions(startDate: Date, endDate: Date): [BodyComposition!]!
    # \`date\` is the caller's local calendar day (YYYY-MM-DD), used only to
    # age the latest scan for \`bmr\`; without it the server's UTC day is used.
    bodyCompositionSummary(date: String): BodyCompSummary!
    loginStreak: LoginStreak
    dailySummary(date: String): FitnessDailySummary
    weeklySummary(startDate: String!): FitnessJSON
    # \`date\` is the CALLER'S local calendar day (YYYY-MM-DD). Without it the
    # resolver has to guess with \`new Date()\`, which on a UTC container is
    # the UTC weekday — so a weekly calorie schedule rolled over to the next
    # day's target at 19:00 US-Central, five hours early.
    derivedMacros(date: String): DerivedMacros
    fitnessHousehold: Household
    fitnessHouseholdMemberLogs(memberId: ID!, date: String!): [FoodLog]
    # Report windows: \`days\` whole days from \`start\` (YYYY-MM-DD). Or send
    # \`end\` instead — the caller's local today, the window's LAST day. With
    # neither, the window ends on the server's UTC today, which is tomorrow
    # all evening in US-Central. Same three args on the two AI reports below.
    fitnessFoodReportOverview(start: String, end: String, days: Int): FitnessFoodReport
    fitnessFoodReportTrends(start: String, end: String, days: Int): FitnessTrendReport
    fitnessInsightsMorningBrief(date: String): FitnessInsight
    fitnessInsightsDailySummary(date: String): FitnessInsight
    fitnessInsightsCorrelations(date: String): FitnessInsight
    fitnessInsightsWeeklyReport(start: String, end: String, days: Int): FitnessInsight
    fitnessInsightsTrendWatch(start: String, end: String, days: Int): FitnessInsight
    fitnessInsightsCoaching(date: String): FitnessInsight
    fitnessInsightsContext(days: Int): FitnessJSON

    """
    Natural-language quick-add. \`text\` is one "what I ate" sentence (at most
    500 characters); \`date\` is the caller's LOCAL wall clock
    (\`YYYY-MM-DDTHH:mm\`) and only its hour is read, to pick a meal type — this
    process runs in UTC and cannot infer the caller's hour. Read-only: it
    proposes, it never logs.
    """
    parseFoodEntry(text: String!, date: String): ParsedFoodEntry!

    "The caller's devices, the one saved last first. The key to subscribe with is 'pushVapidKey'."
    fitnessPushSubscriptions: [FitnessPushSubscription!]!
    "Every reminder, off and at its default time until the person changes it."
    fitnessReminders: FitnessReminders!

    garminStatus: GarminStatus
    garminDaily(date: String): GarminDaily
    garminSleep(date: String): GarminSleepData
    garminActivities(start: Int, limit: Int): [GarminActivity]
  }

  type Mutation {
    updateFitnessUserSettings(input: FitnessUserSettingsInput!): FitnessUserSettings
    addFitnessWeight(input: WeightInput!): FitnessWeight
    updateFitnessWeight(id: ID!, input: WeightInput!): FitnessWeight
    deleteFitnessWeight(id: ID!): Boolean
    setNutritionGoals(input: NutritionGoalsInput!): NutritionGoals
    addFitnessFood(input: FitnessFoodInput!): FitnessFood
    updateFitnessFood(id: ID!, input: FitnessFoodInput!): FitnessFood
    deleteFitnessFood(id: ID!): Boolean
    """
    'clientId' makes the write safe to send twice (contract C1): a second
    addFoodLog, logMeal or copyFitnessMeal from the same person with the same
    'clientId' writes nothing and returns what the first one made, as it stands
    now. A UUID made on the phone, one per tap, at most 100 characters. Without
    it, every call writes.
    """
    addFoodLog(input: FoodLogInput!, clientId: String): FoodLog
    updateFoodLog(id: ID!, input: FoodLogUpdateInput!): FoodLog
    deleteFoodLog(id: ID!): Boolean
    """
    Removes every row of one logged meal and returns them as they were, for
    Undo. An id that matches nothing of the caller's removes nothing and
    returns [], so it is safe to send twice.
    """
    removeMealLog(mealLogId: ID!): [FoodLog]
    """
    Moves every row of one logged meal to another day (YYYY-MM-DD), another
    meal, or both, and returns them. At least one of the two. Safe to send twice.
    """
    moveMealLog(mealLogId: ID!, date: String, mealType: String): [FoodLog]
    """
    Saves this device, or updates it: send it again whenever the app opens, so
    'timeZone' (IANA, as in Intl's resolvedOptions().timeZone) follows the
    phone. Reminders are timed by the device saved last and go to all of them.
    """
    saveFitnessPushSubscription(endpoint: String!, keys: FitnessPushKeysInput!, userAgent: String, timeZone: String!): FitnessPushSubscription
    "true when it was there to remove."
    removeFitnessPushSubscription(endpoint: String!): Boolean
    setFitnessReminders(input: FitnessRemindersInput!): FitnessReminders
    addFitnessMeal(input: FitnessMealInput!): FitnessMeal
    updateFitnessMeal(id: ID!, input: FitnessMealInput!): FitnessMeal
    deleteFitnessMeal(id: ID!): Boolean
    """
    Keep a meal somebody at home shares as your own: same name, meal type, foods
    and amounts, yours to change. A food you can't read is copied to your own
    foods. If you already have a meal of that name, that one comes back instead.
    """
    saveSharedFitnessMeal(id: ID!): FitnessMeal
    addFitnessMedication(input: FitnessMedicationInput!): FitnessMedication
    "as_of: the device's calendar day (YYYY-MM-DD), the day a changed schedule starts."
    updateFitnessMedication(id: ID!, input: FitnessMedicationInput!, as_of: String): FitnessMedication
    "Not due from 'date' (YYYY-MM-DD, the device's day) on. Keeps its dose history."
    stopFitnessMedication(id: ID!, date: String!): FitnessMedication
    restartFitnessMedication(id: ID!, date: String!): FitnessMedication
    "Undo of deleteFitnessMedication, for a day after it."
    restoreFitnessMedication(id: ID!): FitnessMedication
    deleteFitnessMedication(id: ID!): Boolean
    addBloodPressure(input: BloodPressureInput!): BloodPressure
    updateBloodPressure(id: ID!, input: BloodPressureInput!): BloodPressure
    deleteBloodPressure(id: ID!): Boolean
    # \`date\` is the CALLER'S local calendar day (YYYY-MM-DD). A server
    # cannot know which day it is for its user, and guessing reset the streak
    # on any evening login while crediting days the user skipped.
    recordLoginStreak(date: String): LoginStreak
    createFitnessHousehold(display_name: String!, name: String): Household
    joinFitnessHousehold(household_id: String!, display_name: String!): Household
    updateFitnessHouseholdSettings(input: FitnessJSON!): Household
    leaveFitnessHousehold: Boolean
    copyFitnessMeal(from_date: String!, to_date: String!, from_meal_type: String, to_meal_type: String, from_user_id: ID, clientId: String): [FoodLog]
    fitnessInsightsChat(message: String!, history: [ChatMessageInput]): FitnessInsight
    updateGarminWeight(date: String, weightLbs: Float!, timezone: String): FitnessJSON
    refreshDailySummary(date: String): FitnessDailySummary
    """
    'portion' scales every food in the meal: 0.5 is half of it. All of it when
    left out. Above 0, at most 20.
    """
    logMeal(mealId: ID!, date: String!, mealType: String, portion: Float, clientId: String): [FoodLog]
  }
`;

import { createApolloClient } from '@geeksuite/api-client';
import { gql } from '@apollo/client';
import { localDateString } from '@geeksuite/utils';
import logger from '../utils/logger.js';
import { reportOutcome } from '../offline/unreachable.js';

const apolloClient = createApolloClient('fitnessgeek');

// EVERY CALL ENDS. The shared client only times a request out when the call
// asks it to (`context.timeoutMs`, see packages/api-client `timeoutLink`), and
// nothing here asked: a request the network swallowed (a phone walking out of
// wifi, a gateway mid-restart holding the socket) never settled, so Today sat
// on its skeleton and a Save button stayed disabled until the app was killed.
// Now each call carries a deadline, the link aborts the fetch when it passes,
// and the caller gets a TimeoutError that `errorMessage()` already words as
// "That took too long. Try again."
//
// The race around it is a backstop for the paths the link cannot see: the
// link sits inside the client's auth handling, which on a second 401 parks
// the operation on purpose while it signs the person out.
export const REQUEST_TIMEOUT_MS = 30000;
// The AI reads (insights, coaching, chat) wait on a model.
export const SLOW_REQUEST_TIMEOUT_MS = 90000;
const BACKSTOP_GRACE_MS = 5000;

const timeoutFor = (url) => (String(url || '').startsWith('/insights') ? SLOW_REQUEST_TIMEOUT_MS : REQUEST_TIMEOUT_MS);

function timeoutError(ms) {
  const err = new Error(`The request timed out after ${Math.round(ms / 1000)} s`);
  err.name = 'TimeoutError';
  err.timeout = true;
  return err;
}

/** Run one Apollo call with a deadline. `run` receives the context to send. */
function withDeadline(run, ms) {
  let timer;
  const backstop = new Promise((_, reject) => {
    timer = setTimeout(() => reject(timeoutError(ms)), ms + BACKSTOP_GRACE_MS);
  });
  return Promise.race([Promise.resolve().then(() => run({ timeoutMs: ms })), backstop])
    .then(
      (res) => { reportOutcome(); return res; },
      (err) => { reportOutcome(err); throw err; },
    )
    .finally(() => clearTimeout(timer));
}

// Convert old REST patterns into Apollo Client operations.

// -------------------------------------------------------------
// Auto-generated GraphQL documents based on known old REST urls
// -------------------------------------------------------------

const GET_USER_SETTINGS = gql`
  query GetFitnessUserSettings { fitnessUserSettings { id theme influxEnabled dashboard { show_current_weight show_blood_pressure show_calories_today show_login_streak show_nutrition_today show_garmin_summary show_quick_actions show_weight_goal show_nutrition_goal card_order } garmin { enabled username last_connected_at } notifications { enabled daily_reminder goal_reminders } nutrition_goal { enabled start_date start_weight target_weight activity_level weight_change_rate plan_type calorie_target_mode auto_base_calories fixed_calories activity_eatback_fraction activity_eatback_cap_kcal protein_g_per_lb_goal fat_g_per_lb_goal goal_weight_lbs show_adjustment daily_calorie_target weekly_schedule day_overrides { date calories } min_safe_calories bmr tdee bmr_calc_version bmr_source lean_mass_lb protein_g_per_lb_lean calc_inputs { weight_lb height_in age gender activity_level active_kcal } timeline_weeks estimated_end_date mode keto { net_carb_limit_g track_net_carbs macro_split { preset fat_pct protein_pct carb_pct } } } weight_goal { enabled startWeight targetWeight startDate goalDate ratePerWeek lastRecalculated unit is_active } units { weight height } ai { enabled features { natural_language_food_logging meal_suggestions nutrition_analysis goal_recommendations } } household { household_id display_name share_food_logs share_weight share_meals } favorite_foods { id name brand } } }
`;

// Simple and Full (DOCS/SIMPLE_AND_FULL_PLAN.md). Its OWN document rather than
// four more fields on GetFitnessUserSettings, deliberately: fitnessgeek and
// basegeek deploy separately, and a field the gateway does not know yet fails
// validation for the WHOLE query. Kept apart, a frontend that lands before
// the gateway loses only this — and falls back to the default-mode rule —
// instead of losing every setting the app reads.
const GET_EXPERIENCE = gql`
  query GetFitnessExperience { fitnessUserSettings { id experience { mode larger_text first_run_done preferred_name goal } } }
`;

// The default-mode rule's cheapest question: the most recent logs (the
// gateway's no-argument form returns the newest 50), dates only.
const GET_FOOD_LOG_ACTIVITY = gql`
  query GetFoodLogActivity { foodLogs { id log_date } }
`;

const UPDATE_USER_SETTINGS = gql`
  mutation UpdateFitnessUserSettings($input: FitnessUserSettingsInput!) { updateFitnessUserSettings(input: $input) { id theme } }
`;

const GET_WEIGHTS = gql`
  query GetFitnessWeights { fitnessWeights { id weight_value log_date notes source formatted_date } }
`;

// The bounded forms (SUITE_REVIEW_2026-11 FitnessGeek #1): newest `limit`
// rows, or a `startDate`/`endDate` window. Their own documents, so a call
// with no bounds still sends the bare query every gateway knows.
const GET_WEIGHTS_BOUNDED = gql`
  query GetFitnessWeightsBounded($startDate: Date, $endDate: Date, $limit: Int) { fitnessWeights(startDate: $startDate, endDate: $endDate, limit: $limit) { id weight_value log_date notes source formatted_date } }
`;

const ADD_WEIGHT = gql`
  mutation AddFitnessWeight($input: WeightInput!) { addFitnessWeight(input: $input) { id weight_value log_date notes source formatted_date } }
`;

const UPDATE_WEIGHT = gql`
  mutation UpdateFitnessWeight($id: ID!, $input: WeightInput!) { updateFitnessWeight(id: $id, input: $input) { id weight_value log_date notes source formatted_date } }
`;

const DELETE_WEIGHT = gql`
  mutation DeleteFitnessWeight($id: ID!) { deleteFitnessWeight(id: $id) }
`;

const GET_NUTRITION_GOALS = gql`
  query GetActiveNutritionGoals { activeNutritionGoals { id calories protein_grams carbs_grams fat_grams fiber_grams sugar_grams sodium_mg start_date end_date is_active } }
`;

const SET_NUTRITION_GOALS = gql`
  mutation SetNutritionGoals($input: NutritionGoalsInput!) { setNutritionGoals(input: $input) { id } }
`;

// A recipe is a food that remembers its ingredients (DOCS/RECIPES_PLAN.md).
// Null on every non-recipe row.
const RECIPE_FIELDS = `recipe { yield_servings ingredients { food_item_id name amount unit servings serving_size serving_unit nutrition { calories_per_serving protein_grams carbs_grams fat_grams fiber_grams sugar_grams sodium_mg } estimated } }`;

const GET_FOOD_ITEMS = gql`
  query GetFitnessFoods($search: String, $mine: Boolean) { fitnessFoods(search: $search, mine: $mine) { id name brand serving_size serving_unit nutrition { calories_per_serving protein_grams carbs_grams fat_grams fiber_grams sugar_grams sodium_mg } barcode is_verified source ${RECIPE_FIELDS} } }
`;

const GET_FOOD_LOGS = gql`
  query GetFoodLogs($date: Date, $startDate: Date, $endDate: Date, $mealType: String) { foodLogs(date: $date, startDate: $startDate, endDate: $endDate, mealType: $mealType) { id log_date created_at meal_type servings notes estimated meal_log_id nutrition { calories_per_serving protein_grams carbs_grams fat_grams fiber_grams sugar_grams sodium_mg } calculatedNutrition { calories_per_serving protein_grams carbs_grams fat_grams fiber_grams sugar_grams sodium_mg } food_item_id { id name brand serving_size serving_unit barcode is_deleted } } }
`;

// The write half of the food log. Both return the populated log, matching what
// REST's POST/PUT /api/logs used to hand back, so callers that read the created
// row keep working. `UpdateFoodLog` takes `FoodLogUpdateInput` — every field
// nullable — because the edit dialog sends a partial patch.
const ADD_FOOD_LOG = gql`
  mutation AddFoodLog($input: FoodLogInput!, $clientId: String) { addFoodLog(input: $input, clientId: $clientId) { id log_date meal_type servings notes nutrition { calories_per_serving protein_grams carbs_grams fat_grams fiber_grams sugar_grams sodium_mg } food_item_id { id name brand serving_size serving_unit barcode } } }
`;

const UPDATE_FOOD_LOG = gql`
  mutation UpdateFoodLog($id: ID!, $input: FoodLogUpdateInput!) { updateFoodLog(id: $id, input: $input) { id log_date meal_type servings notes nutrition { calories_per_serving protein_grams carbs_grams fat_grams fiber_grams sugar_grams sodium_mg } food_item_id { id name brand serving_size serving_unit barcode } } }
`;

const DELETE_FOOD_LOG = gql`
  mutation DeleteFoodLog($id: ID!) { deleteFoodLog(id: $id) }
`;

// One logging of a saved meal, removed or moved whole. The removed rows come
// back with everything `/logs/restore` needs to put them back (Undo).
const REMOVE_MEAL_LOG = gql`
  mutation RemoveMealLog($mealLogId: ID!) { removeMealLog(mealLogId: $mealLogId) { id log_date meal_type servings notes estimated meal_log_id created_at nutrition { calories_per_serving protein_grams carbs_grams fat_grams fiber_grams sugar_grams sodium_mg } food_item_id { id } } }
`;

const MOVE_MEAL_LOG = gql`
  mutation MoveMealLog($mealLogId: ID!, $date: String, $mealType: String) { moveMealLog(mealLogId: $mealLogId, date: $date, mealType: $mealType) { id } }
`;

// ─── FitnessFood (food LIBRARY items, not log entries) ───────────
const GET_FOOD_ITEM = gql`
  query GetFitnessFood($id: ID!) { fitnessFood(id: $id) { id name brand serving_size serving_unit barcode nutrition { calories_per_serving protein_grams carbs_grams fat_grams fiber_grams sugar_grams sodium_mg } } }
`;

const ADD_FITNESS_FOOD = gql`
  mutation AddFitnessFood($input: FitnessFoodInput!) { addFitnessFood(input: $input) { id name brand serving_size serving_unit nutrition { calories_per_serving protein_grams carbs_grams fat_grams fiber_grams sugar_grams sodium_mg } ${RECIPE_FIELDS} } }
`;

const UPDATE_FITNESS_FOOD = gql`
  mutation UpdateFitnessFood($id: ID!, $input: FitnessFoodInput!) { updateFitnessFood(id: $id, input: $input) { id } }
`;

const DELETE_FITNESS_FOOD = gql`
  mutation DeleteFitnessFood($id: ID!) { deleteFitnessFood(id: $id) }
`;

const MEAL_FIELDS = 'id name meal_type shared_by food_items { servings food_item_id { id name brand serving_size serving_unit nutrition { calories_per_serving protein_grams carbs_grams fat_grams fiber_grams sugar_grams sodium_mg } } } totalNutrition { calories_per_serving protein_grams carbs_grams fat_grams fiber_grams sugar_grams sodium_mg }';

const GET_MEALS = gql`
  query GetFitnessMeals($mealType: String, $search: String) { fitnessMeals(mealType: $mealType, search: $search) { ${MEAL_FIELDS} } }
`;

const SAVE_SHARED_MEAL = gql`
  mutation SaveSharedFitnessMeal($id: ID!) { saveSharedFitnessMeal(id: $id) { ${MEAL_FIELDS} } }
`;

const ADD_MEAL = gql`
  mutation AddFitnessMeal($input: FitnessMealInput!) { addFitnessMeal(input: $input) { id } }
`;

const UPDATE_MEAL = gql`
  mutation UpdateFitnessMeal($id: ID!, $input: FitnessMealInput!) { updateFitnessMeal(id: $id, input: $input) { id } }
`;

const DELETE_MEAL = gql`
  mutation DeleteFitnessMeal($id: ID!) { deleteFitnessMeal(id: $id) }
`;

// One field list for the query and both mutations. The two mutations used to
// select `{ id }` alone, so Medications.jsx spliced a bare `{ id }` stub into
// its list after every add/edit and the row rendered blank until a reload.
const MEDICATION_FIELDS = 'id display_name is_supplement med_type rxcui ingredient_name brand_name form route strength dose_value dose_unit sig times_of_day schedule_kind schedule_days stopped_on past_schedules { until kind days times } suggested_indications user_indications supply_start_date days_supply notes created_at';

const GET_MEDICATIONS = gql`
  query GetFitnessMedications { fitnessMedications { ${MEDICATION_FIELDS} } }
`;

const ADD_MEDICATION = gql`
  mutation AddFitnessMedication($input: FitnessMedicationInput!) { addFitnessMedication(input: $input) { ${MEDICATION_FIELDS} } }
`;

const UPDATE_MEDICATION = gql`
  mutation UpdateFitnessMedication($id: ID!, $input: FitnessMedicationInput!, $as_of: String) { updateFitnessMedication(id: $id, input: $input, as_of: $as_of) { ${MEDICATION_FIELDS} } }
`;

const STOP_MEDICATION = gql`
  mutation StopFitnessMedication($id: ID!, $date: String!) { stopFitnessMedication(id: $id, date: $date) { ${MEDICATION_FIELDS} } }
`;

const RESTART_MEDICATION = gql`
  mutation RestartFitnessMedication($id: ID!, $date: String!) { restartFitnessMedication(id: $id, date: $date) { ${MEDICATION_FIELDS} } }
`;

const RESTORE_MEDICATION = gql`
  mutation RestoreFitnessMedication($id: ID!) { restoreFitnessMedication(id: $id) { ${MEDICATION_FIELDS} } }
`;

const DELETE_MEDICATION = gql`
  mutation DeleteFitnessMedication($id: ID!) { deleteFitnessMedication(id: $id) }
`;

// `measured_at` is selected on every BP document and accepted on both
// mutations. A selection set that omits it means the field exists in Mongo,
// is declared on the type, and still never reaches the browser — which is
// exactly how the per-reading times would have rendered blank while every
// backend test passed. UPDATE_BP previously selected only `id`, so an edit
// returned nothing the list could re-render from.
const GET_BPS = gql`
  query GetBps { bloodPressures { id systolic diastolic pulse measured_at log_date notes formatted_date status } }
`;

const GET_BPS_BOUNDED = gql`
  query GetBpsBounded($startDate: Date, $endDate: Date, $limit: Int) { bloodPressures(startDate: $startDate, endDate: $endDate, limit: $limit) { id systolic diastolic pulse measured_at log_date notes formatted_date status } }
`;

const ADD_BP = gql`
  mutation AddBp($input: BloodPressureInput!) { addBloodPressure(input: $input) { id systolic diastolic pulse measured_at log_date notes formatted_date status } }
`;

const UPDATE_BP = gql`
  mutation UpdateBp($id: ID!, $input: BloodPressureInput!) { updateBloodPressure(id: $id, input: $input) { id systolic diastolic pulse measured_at log_date notes formatted_date status } }
`;

const DELETE_BP = gql`
  mutation DeleteBp($id: ID!) { deleteBloodPressure(id: $id) }
`;

const GET_LOGIN_STREAK = gql`
  query GetLoginStreak { loginStreak { currentStreak longestStreak lastLoginDate streakStartDate } }
`;

const RECORD_LOGIN_STREAK = gql`
  mutation RecordLoginStreak($date: String) {
    recordLoginStreak(date: $date) { currentStreak longestStreak lastLoginDate streakStartDate }
  }
`;

const GET_DAILY_SUMMARY = gql`
  query GetDailySummary($date: String) {
    dailySummary(date: $date) {
      date
      calorieGoal
      totals { calories protein_grams carbs_grams fat_grams fiber_grams net_carbs_grams sugar_grams sodium_mg }
      meals {
        breakfast { calories protein_grams carbs_grams fat_grams }
        lunch { calories protein_grams carbs_grams fat_grams }
        dinner { calories protein_grams carbs_grams fat_grams }
        snack { calories protein_grams carbs_grams fat_grams }
      }
    }
  }
`;

const GET_WEEKLY_SUMMARY = gql`
  query GetWeeklySummary($startDate: String!) { weeklySummary(startDate: $startDate) }
`;

// Body composition — DOCS/FITNESSGEEK_BODY_DATA_PLAN.md §3.2. Every average
// and change arrives already smoothed by the gateway; the client never
// subtracts two scans itself.
const BODY_COMP_WINDOW = 'from to scans weight_lb fat_mass_lb lean_mass_lb body_fat_pct skeletal_muscle_lb body_water_pct visceral_fat_index bmr_kcal';

const GET_BODY_COMP_SUMMARY = gql`
  query GetBodyCompositionSummary($date: String) {
    bodyCompositionSummary(date: $date) {
      total_scans first_scan_at latest_scan_at
      current { ${BODY_COMP_WINDOW} }
      change { available available_from gap_days weight_change_lb fat_change_lb lean_change_lb baseline { ${BODY_COMP_WINDOW} } latest { ${BODY_COMP_WINDOW} } }
      bmr { bmr source lean_mass_lb scans scan_age_days }
    }
  }
`;

const GET_BODY_COMPOSITIONS = gql`
  query GetBodyCompositions($startDate: Date, $endDate: Date) {
    bodyCompositions(startDate: $startDate, endDate: $endDate) {
      id measured_at log_date source weight_value body_fat_mass_lb body_water_l skeletal_muscle_lb visceral_fat_index device_name
      derived { fat_free_mass_lb body_fat_pct body_water_pct skeletal_muscle_pct bmr_kcal }
    }
  }
`;

const GET_DERIVED_MACROS = gql`
  query GetDerivedMacros($date: String) {
    derivedMacros(date: $date) {
      todayIndex
      calories { daily weekly_schedule }
      fixed { protein_g fat_g protein_kcal fat_kcal }
      rules { goal_weight_lbs protein_g_per_lb fat_g_per_lb protein_basis protein_g_per_lb_lean lean_mass_lb keto net_carb_limit_g calorie_target_mode activity_eatback_fraction activity_eatback_cap_kcal }
      today { dayIndex base_calories activity_add_kcal target_calories protein_g fat_g carbs_g }
      weekly { dayIndex base_calories activity_add_kcal target_calories protein_g fat_g carbs_g }
      day_overrides { date dayIndex base_calories activity_add_kcal target_calories protein_g fat_g carbs_g }
    }
  }
`;

const GET_HOUSEHOLD = gql`
  query GetFitnessHousehold { fitnessHousehold { household_id name display_name share_food_logs share_weight share_meals members { user_id display_name shares_food_logs shares_meals } } }
`;

const JOIN_HOUSEHOLD = gql`
  mutation JoinFitnessHousehold($household_id: String!, $display_name: String!) {
    joinFitnessHousehold(household_id: $household_id, display_name: $display_name) { household_id }
  }
`;

const CREATE_HOUSEHOLD = gql`
  mutation CreateFitnessHousehold($display_name: String!, $name: String) {
    createFitnessHousehold(display_name: $display_name, name: $name) { household_id name }
  }
`;

const LEAVE_HOUSEHOLD = gql`
  mutation LeaveFitnessHousehold { leaveFitnessHousehold }
`;

const UPDATE_HOUSEHOLD_SETTINGS = gql`
  mutation UpdateFitnessHouseholdSettings($input: FitnessJSON!) {
    updateFitnessHouseholdSettings(input: $input) { household_id }
  }
`;

// copyFitnessMeal takes flat args (from_date, to_date, from_meal_type, to_meal_type, from_user_id)
// and returns [FoodLog], NOT a CopyMealInput + { success }. Query was wrong.
const COPY_MEAL = gql`
  mutation CopyFitnessMeal(
    $from_date: String!
    $to_date: String!
    $from_meal_type: String
    $to_meal_type: String
    $from_user_id: ID
    $clientId: String
  ) {
    copyFitnessMeal(
      from_date: $from_date
      to_date: $to_date
      from_meal_type: $from_meal_type
      to_meal_type: $to_meal_type
      from_user_id: $from_user_id
      clientId: $clientId
    ) { id meal_type }
  }
`;

// fitnessHouseholdMemberLogs(date: String!) — the gateway's typeDefs.js
// declares `date` as a plain String, not the `Date` scalar; sending `Date!`
// here was a validation error waiting on the routing bug above it.
const GET_HOUSEHOLD_MEMBER_LOGS = gql`
  query GetHouseholdMemberLogs($memberId: ID!, $date: String!) { fitnessHouseholdMemberLogs(memberId: $memberId, date: $date) { id log_date meal_type servings nutrition { calories_per_serving protein_grams carbs_grams fat_grams } calculatedNutrition { calories_per_serving protein_grams carbs_grams fat_grams fiber_grams sugar_grams sodium_mg } food_item_id { id name brand nutrition { calories_per_serving } } } }
`;

// Report types resolve to FitnessJSON scalars on the backend — select them
// as-is without sub-field selection or GraphQL rejects the query with 400.
const GET_FOOD_REPORT_OVERVIEW = gql`
  query GetFoodReportOverview($start: String, $days: Int) {
    fitnessFoodReportOverview(start: $start, days: $days) {
      range
      totals
      averages
      daily
      meals
      topFoods
      goalCompliance
      targets
      days_logged
    }
  }
`;

const GET_FOOD_REPORT_TRENDS = gql`
  query GetFoodReportTrends($start: String, $days: Int) {
    fitnessFoodReportTrends(start: $start, days: $days) {
      range
      daily
      rolling
      weights
      highlights
    }
  }
`;

// `ok reason message`: the gateway's governed insights (2026-11-06) answer a
// model outage or a spent daily cap with `{ ok: false, message }` instead of
// a GraphQL error; the Today card and its chat render that in place.
// DEPLOY ORDER: basegeek must serve these fields before this bundle ships.
const GET_WEEKLY_INSIGHT_REPORT = gql` query GetWeeklyInsightReport($start: String, $days: Int) { fitnessInsightsWeeklyReport(start: $start, days: $days) { type content generatedAt context ok reason message } } `;
const AI_CHAT = gql` mutation AiChat($message: String!, $history: [ChatMessageInput]) { fitnessInsightsChat(message: $message, history: $history) { type content generatedAt ok reason message } } `;

const GET_GARMIN_STATUS = gql`
  query GetGarminStatus { garminStatus { enabled hasCredentials hasTokens lastConnectedAt } }
`;

const GET_GARMIN_DAILY = gql`
  query GetGarminDaily($date: String) { garminDaily(date: $date) { date steps activeCalories restingHR weightLbs sleepMinutes fetchedAt lastSyncAt } }
`;

const GET_GARMIN_SLEEP = gql`
  query GetGarminSleep($date: String) { garminSleep(date: $date) { date totalSleepMinutes deepSleepMinutes lightSleepMinutes remSleepMinutes awakeSleepMinutes sleepStartTime sleepEndTime sleepScore sleepQuality sleepFeedback restingHeartRate avgOvernightHrv hrvStatus avgRespiration avgSleepStress bodyBatteryChange } }
`;

const GET_GARMIN_ACTIVITIES = gql`
  query GetGarminActivities($start: Int, $limit: Int) { garminActivities(start: $start, limit: $limit) { activityId activityName activityType startTimeLocal duration distance calories averageHR maxHR steps } }
`;

const UPDATE_GARMIN_WEIGHT = gql`
  mutation UpdateGarminWeight($date: String, $weightLbs: Float!, $timezone: String) { updateGarminWeight(date: $date, weightLbs: $weightLbs, timezone: $timezone) }
`;

const REFRESH_DAILY_SUMMARY = gql`
  mutation RefreshDailySummary($date: String) { refreshDailySummary(date: $date) { date totals { calories protein_grams carbs_grams fat_grams net_carbs_grams } } }
`;

const LOG_MEAL = gql`
  mutation LogMeal($mealId: ID!, $date: String!, $mealType: String, $clientId: String) { logMeal(mealId: $mealId, date: $date, mealType: $mealType, clientId: $clientId) { id log_date meal_type servings nutrition { calories_per_serving } food_item_id { id name } } }
`;

// Its own document, so logging a whole meal never names an argument an older
// gateway would refuse.
const LOG_MEAL_PART = gql`
  mutation LogMealPart($mealId: ID!, $date: String!, $mealType: String, $portion: Float, $clientId: String) { logMeal(mealId: $mealId, date: $date, mealType: $mealType, portion: $portion, clientId: $clientId) { id log_date meal_type servings nutrition { calories_per_serving } food_item_id { id name } } }
`;

// A Mongo ObjectId, i.e. a row that already exists in the food catalog.
// Food *search* results carry synthetic ids (`usda_<fdcId>`,
// `openfoodfacts_<code>`, `ai_...`) which do not match, and that is the signal
// the gateway uses to run `FoodItem.findOrCreate` instead of a lookup.
const OBJECT_ID_RE = /^[0-9a-f]{24}$/i;
const isObjectId = (value) => OBJECT_ID_RE.test(String(value ?? ''));

// The seven fields `NutritionDataInput` declares. A food-log body may carry a
// nutrition snapshot assembled by the UI (EditLogDialog sends four of them) or
// a whole object copied off a search result; anything not on this list would be
// rejected by GraphQL input coercion, which REST simply ignored.
const NUTRITION_FIELDS = [
  'calories_per_serving',
  'protein_grams',
  'carbs_grams',
  'fat_grams',
  'fiber_grams',
  'sugar_grams',
  'sodium_mg',
];

// Everything but the calories: "quesadilla, 450 cal" says nothing of protein.
const UNKNOWABLE_FIELDS = new Set(NUTRITION_FIELDS.slice(1));

// Returns undefined rather than an empty object when there is nothing to send:
// omitting `nutrition` is what makes the gateway snapshot the food's own
// nutrition onto the log, exactly as REST's `nutrition || foodItem.nutrition`.
const normalizeLogNutrition = (raw) => {
  if (!raw || typeof raw !== 'object') return undefined;
  const out = {};
  for (const key of NUTRITION_FIELDS) {
    // null means "not known" for these, and must arrive as null:
    // Number(null) is 0, and left out it would be stored as the default 0.
    if (raw[key] === null && UNKNOWABLE_FIELDS.has(key)) {
      out[key] = null;
      continue;
    }
    const value = Number(raw[key]);
    if (Number.isFinite(value)) out[key] = value;
  }
  return Object.keys(out).length ? out : undefined;
};

// Helper map to route Axios urls to GraphQL ops
/**
 * A history list read (`/weight`, `/blood-pressure`). `limit`, `startDate`
 * and `endDate` in the query string used to be dropped on the floor here, so
 * every caller got every row whatever it asked for. With any of them set the
 * bounded document is sent; `fallback` is the bare one, used if the gateway
 * is older than the arguments (it rejects the whole query as an unknown
 * argument) — every row is a bigger answer, never a wrong one.
 */
function historyOp(url, bare, bounded) {
  const sp = new URLSearchParams(url.split('?')[1] || '');
  const limit = parseInt(sp.get('limit'), 10);
  const variables = {
    startDate: sp.get('startDate') || null,
    endDate: sp.get('endDate') || null,
    limit: Number.isFinite(limit) && limit > 0 ? limit : null,
  };
  if (!variables.startDate && !variables.endDate && !variables.limit) return { query: bare };
  return { query: bounded, variables, _fallback: { query: bare } };
}

const isUnknownArgument = (err) =>
  (err?.graphQLErrors || err?.errors || []).some((e) => /Unknown argument/i.test(e?.message || ''))
  || /Unknown argument/i.test(err?.message || '');

function routeRequest(method, url, data) {
  // Normalize
  let base = url.split('?')[0];
  if (base.endsWith('/')) base = base.slice(0, -1);
  const parts = base.split('/').filter(Boolean);

  // Strip fields that don't belong in FitnessUserSettingsInput
  const sanitizeSettingsInput = (raw) => {
    const { id, _id, user_id, __typename, favorite_foods, created_at, updated_at, ...clean } = raw || {};
    return clean;
  };

  // Normalize a food payload into FitnessFoodInput shape.
  // Frontend sends { name, brand, nutrition, serving: { size, unit }, barcode, source, ... }
  // Backend wants  { name, brand, serving_size, serving_unit, barcode, nutrition: {...} }
  //
  // `id` / `source` / `source_id` are carried through because
  // `FoodLogInput.food_item` needs them: the gateway's findOrCreate dedupes on
  // `barcode`, then `(source, source_id)`, then `(name, brand)`, and `id` is how
  // it tells an existing catalog row from a search result. `addFitnessFood` /
  // `updateFitnessFood` drop all three server-side, so POST/PUT /foods still
  // mints a private `source: 'custom'` food — carrying them here is inert there.
  // `recipe` rides along on both food writes. The server recomputes the
  // food's nutrition from it, so only the ingredient snapshot matters here.
  // Synthetic ids ('usda_123') are fine to send — the server nulls them.
  const normalizeRecipeInput = (recipe) => {
    if (!recipe || typeof recipe !== 'object') return undefined;
    const num = (v) => (v === undefined || v === null || v === '' ? undefined : Number(v));
    return {
      yield_servings: Number(recipe.yield_servings),
      ingredients: (recipe.ingredients || []).map((ing) => {
        const n = ing.nutrition || {};
        const nutrition = {};
        for (const key of NUTRITION_FIELDS) nutrition[key] = Number(n[key]) || 0;
        return {
          ...(ing.food_item_id ? { food_item_id: String(ing.food_item_id) } : {}),
          name: ing.name,
          ...(num(ing.amount) !== undefined ? { amount: num(ing.amount) } : {}),
          ...(ing.unit ? { unit: String(ing.unit) } : {}),
          servings: Number(ing.servings),
          ...(num(ing.serving_size) !== undefined ? { serving_size: num(ing.serving_size) } : {}),
          ...(ing.serving_unit ? { serving_unit: String(ing.serving_unit) } : {}),
          nutrition,
          ...(ing.estimated ? { estimated: true } : {}),
        };
      }),
    };
  };

  const normalizeFoodInput = (raw = {}) => {
    const serving_size = raw.serving_size ?? raw.serving?.size ?? 100;
    const serving_unit = raw.serving_unit ?? raw.serving?.unit ?? 'g';
    const n = raw.nutrition || {};
    const id = raw.id ?? raw._id;
    return {
      ...(id != null && id !== '' ? { id: String(id) } : {}),
      name: raw.name,
      brand: raw.brand || undefined,
      serving_size: Number(serving_size) || 100,
      serving_unit: String(serving_unit || 'g'),
      ...(raw.barcode ? { barcode: String(raw.barcode) } : {}),
      nutrition: {
        calories_per_serving: Number(n.calories_per_serving) || 0,
        protein_grams: Number(n.protein_grams) || 0,
        carbs_grams: Number(n.carbs_grams) || 0,
        fat_grams: Number(n.fat_grams) || 0,
        // null is "not known" and stays that; anything else missing is 0.
        fiber_grams: n.fiber_grams === null ? null : Number(n.fiber_grams) || 0,
        sugar_grams: n.sugar_grams === null ? null : Number(n.sugar_grams) || 0,
        sodium_mg: n.sodium_mg === null ? null : Number(n.sodium_mg) || 0,
      },
      ...(raw.recipe ? { recipe: normalizeRecipeInput(raw.recipe) } : {}),
      ...(raw.source ? { source: String(raw.source) } : {}),
      ...(raw.source_id != null && raw.source_id !== '' ? { source_id: String(raw.source_id) } : {}),
    };
  };

  // PUT /foods/:id body -> FitnessFoodInput, but a genuine partial patch:
  // `updateFitnessFood`'s resolver merges nutrition as dot paths for exactly
  // the keys it receives (BURN_REVIEW #19). `normalizeFoodInput` above
  // zero-fills every nutrition macro because `addFitnessFood` is minting a
  // brand-new document that needs a real value for each one — reusing it
  // here would silently re-zero the six macros an edit didn't touch, the
  // same landmine BURN_REVIEW #19 already fixed once on the gateway side.
  // `name`/`serving_size`/`serving_unit` stay required (FitnessFoodInput
  // declares them non-null); MyFoods.jsx always sends the current value for
  // those three even when unchanged.
  const normalizeFoodUpdateInput = (raw = {}) => {
    const serving_size = raw.serving_size ?? raw.serving?.size ?? 100;
    const serving_unit = raw.serving_unit ?? raw.serving?.unit ?? 'g';
    const n = raw.nutrition || {};
    const nutrition = {};
    for (const key of NUTRITION_FIELDS) {
      if (n[key] === undefined) continue;
      const value = Number(n[key]);
      if (Number.isFinite(value)) nutrition[key] = value;
    }
    return {
      name: raw.name,
      brand: raw.brand || undefined,
      serving_size: Number(serving_size) || 100,
      serving_unit: String(serving_unit || 'g'),
      ...(raw.barcode ? { barcode: String(raw.barcode) } : {}),
      nutrition,
      ...(raw.recipe ? { recipe: normalizeRecipeInput(raw.recipe) } : {}),
    };
  };

  // POST /logs body -> FoodLogInput.
  // REST's body was { food_item, log_date, meal_type, servings, notes, nutrition }
  // where `food_item` was a whole object and the route decided between "look it
  // up" and "findOrCreate" on whether its id cast to an ObjectId. Same fork here,
  // expressed as the two mutually exclusive input fields the gateway exposes:
  // an existing row goes out as `food_item_id`, anything else as `food_item`.
  const normalizeFoodLogInput = (raw = {}) => {
    const food = raw.food_item || {};
    const foodId = food.id ?? food._id ?? raw.food_item_id;
    const input = {
      // A plain 'YYYY-MM-DD' calendar date; the gateway normalizes to UTC midnight.
      log_date: raw.log_date,
      meal_type: raw.meal_type,
      servings: Number(raw.servings) || 1,
    };
    if (isObjectId(foodId)) {
      input.food_item_id = String(foodId);
    } else {
      input.food_item = normalizeFoodInput(food);
    }
    if (raw.notes != null) input.notes = String(raw.notes);
    const nutrition = normalizeLogNutrition(raw.nutrition);
    if (nutrition) input.nutrition = nutrition;
    return input;
  };

  // PUT /logs/:id body -> FoodLogUpdateInput, a partial patch. Only the fields
  // actually present are sent; omitting `food_item_id` also skips the gateway's
  // catalog accessibility check, which is what lets a servings-only edit succeed
  // over a food that has since been soft-deleted (REST behaved the same way).
  const normalizeFoodLogUpdateInput = (raw = {}) => {
    const patch = {};
    if (raw.log_date != null) patch.log_date = raw.log_date;
    if (raw.meal_type != null) patch.meal_type = raw.meal_type;
    if (raw.servings != null) patch.servings = Number(raw.servings);
    if (raw.notes != null) patch.notes = String(raw.notes);
    const foodId = raw.food_item_id ?? raw.food_item?.id ?? raw.food_item?._id;
    if (isObjectId(foodId)) patch.food_item_id = String(foodId);
    const nutrition = normalizeLogNutrition(raw.nutrition);
    if (nutrition) patch.nutrition = nutrition;
    // Per-serving overrides on this log's snapshot (CONTRACTS C3). The
    // gateway validates the range and answers in plain words.
    for (const key of ['calories', 'protein_grams', 'carbs_grams', 'fat_grams']) {
      const value = Number(raw[key]);
      if (raw[key] != null && raw[key] !== '' && Number.isFinite(value)) patch[key] = value;
    }
    if (raw.remember === true) patch.remember = true;
    return patch;
  };

  if (method === 'GET') {
    if (base === '/settings') return { query: GET_USER_SETTINGS };
    if (base === '/settings/experience') return { query: GET_EXPERIENCE };
    // /user/settings is an alias — same underlying FitnessUserSettings document
    if (base === '/user/settings') return { query: GET_USER_SETTINGS };
    if (base === '/weight') return historyOp(url, GET_WEIGHTS, GET_WEIGHTS_BOUNDED);
    // The browser owns the calendar day — the summary ages the latest scan
    // against it to decide whether a scan-based BMR is still usable.
    if (base === '/body-comp/summary') return { query: GET_BODY_COMP_SUMMARY, variables: { date: localDateString() } };
    if (base === '/body-comp/scans') {
      const qp = new URLSearchParams(url.split('?')[1] || '');
      return { query: GET_BODY_COMPOSITIONS, variables: { startDate: qp.get('startDate') || null, endDate: qp.get('endDate') || null } };
    }
    // The browser owns the calendar day — same rule as /summary and
    // /summary above. Without it the weekly schedule picks the
    // server's UTC weekday and rolls over at 19:00 Central.
    if (base === '/goals/nutrition/macros' || base === '/goals/nutrition') {
      return { query: GET_DERIVED_MACROS, variables: { date: localDateString() } };
    }
    if (base === '/goals') return { query: GET_DERIVED_MACROS, variables: { date: localDateString() } };
    // `mine=true` is My Foods: the caller's own rows, not the shared catalog.
    if (base === '/foods') {
      const sp = new URLSearchParams(url.split('?')[1]);
      return { query: GET_FOOD_ITEMS, variables: { search: sp.get('search') || null, mine: sp.get('mine') === 'true' } };
    }
    // Single food item lookup: /foods/:id (24-char Mongo ObjectId)
    if (parts[0] === 'foods' && parts[1] && /^[0-9a-f]{24}$/i.test(parts[1])) {
      return { query: GET_FOOD_ITEM, variables: { id: parts[1] } };
    }
    if (base === '/logs') {
      const sp = new URLSearchParams(url.split('?')[1]);
      return { query: GET_FOOD_LOGS, variables: { date: sp.get('date'), startDate: sp.get('startDate'), endDate: sp.get('endDate'), mealType: sp.get('mealType') } };
    }
    // Both household branches must come before the generic '/logs/' branch
    // below — that pattern matches '/logs/household' and '/logs/household/…'
    // too and was swallowing both routes, sending "household"/a memberId as
    // a `Date` scalar and blowing up (BURN_REVIEW #16).
    if (base === '/logs/activity') return { query: GET_FOOD_LOG_ACTIVITY };
    if (base === '/logs/household') return { query: GET_HOUSEHOLD }; // household member list
    if (base.match(/^\/logs\/household\//)) {
      const sp = new URLSearchParams(url.split('?')[1]);
      return { query: GET_HOUSEHOLD_MEMBER_LOGS, variables: { memberId: parts[2], date: parts[3] || sp.get('date') } };
    }
    if (base.startsWith('/logs/')) return { query: GET_FOOD_LOGS, variables: { date: parts[1] } }; // /logs/YYYY-MM-DD
    if (base === '/meals') {
      // `getMeals(mealType, search)` sends both as query params, never as a
      // path segment — the branch below is for `/meals/:mealType`. Both used
      // to be dropped here (BURN_REVIEW_2 #13): meal search silently returned
      // every saved meal, and every one of `UnifiedFoodSearch.jsx`,
      // `FoodSearch.jsx` and `matcherService.js` hit this exact branch.
      const sp = new URLSearchParams(url.split('?')[1]);
      return { query: GET_MEALS, variables: { mealType: sp.get('meal_type'), search: sp.get('search') } };
    }
    if (base.startsWith('/meals/')) return { query: GET_MEALS, variables: { mealType: parts[1] } };
    if (base === '/medications' || base === '/meds') return { query: GET_MEDICATIONS };
    if (base === '/bp' || base === '/blood-pressure') return historyOp(url, GET_BPS, GET_BPS_BOUNDED);
    if (parts[0] === 'blood-pressure' && parts[1]) return { query: GET_BPS }; // Handle /blood-pressure/:id
    if (parts[0] === 'weight' && parts[1]) return { query: GET_WEIGHTS }; // Handle /weight/:id
    if (base === '/streaks/login') return { query: GET_LOGIN_STREAK };
    // "today" is the BROWSER's today. The gateway runs in UTC and now refuses
    // to guess (BURN_REVIEW #14): west of UTC it would have answered about
    // tomorrow all evening, which is how the insights card went blank after
    // 19:00 Central. Every one of these paths sends an explicit YYYY-MM-DD.
    if (base === '/summary/today') return { query: GET_DAILY_SUMMARY, variables: { date: localDateString() } };
    if (base.match(/^\/summary\/week\//)) return { query: GET_WEEKLY_SUMMARY, variables: { startDate: parts[2] } };
    if (base.match(/^\/summary\//)) return { query: GET_DAILY_SUMMARY, variables: { date: parts[1] === 'today' ? localDateString() : parts[1] } };
    if (base === '/summary') return { query: GET_DAILY_SUMMARY, variables: { date: localDateString() } };

    if (base === '/settings/household') return { query: GET_HOUSEHOLD };
    if (base === '/food-reports/overview') {
      const sp = new URLSearchParams(url.split('?')[1]);
      return { query: GET_FOOD_REPORT_OVERVIEW, variables: { start: sp.get('start'), days: parseInt(sp.get('days')) || 7 } };
    }
    if (base === '/food-reports/trends') {
      const sp = new URLSearchParams(url.split('?')[1]);
      return { query: GET_FOOD_REPORT_TRENDS, variables: { start: sp.get('start'), days: parseInt(sp.get('days')) || 30 } };
    }
    if (base === '/insights/weekly-report') {
      const sp = new URLSearchParams(url.split('?')[1]);
      return { query: GET_WEEKLY_INSIGHT_REPORT, variables: { start: sp.get('start'), days: parseInt(sp.get('days')) || 7 } };
    }

    if (base === '/fitness/garmin/status') return { query: GET_GARMIN_STATUS };
    if (base.match(/^\/fitness\/garmin\/daily/)) {
      const sp = new URLSearchParams(url.split('?')[1]);
      return { query: GET_GARMIN_DAILY, variables: { date: parts[3] || sp.get('date') } };
    }
    if (base.match(/^\/fitness\/garmin\/sleep/)) {
      const sp = new URLSearchParams(url.split('?')[1]);
      return { query: GET_GARMIN_SLEEP, variables: { date: parts[3] || sp.get('date') } };
    }
    if (base === '/fitness/garmin/activities') {
      const sp = new URLSearchParams(url.split('?')[1]);
      return { query: GET_GARMIN_ACTIVITIES, variables: { start: parseInt(sp.get('start')) || 0, limit: parseInt(sp.get('limit')) || 20 } };
    }

    // Fallbacks or unimplemented routes for mock REST
    logger.warn('GraphQL Migration: Unmapped GET route:', url);
    return null;
  }

  if (method === 'POST') {
    // The browser owns the calendar day. Deciding it server-side reset the
    // streak on any login after 19:00 Central and credited skipped days.
    if (base === '/streaks/login') {
      return { mutation: RECORD_LOGIN_STREAK, variables: { date: data?.date || localDateString() } };
    }
    if (base === '/settings/household/create') {
      return {
        mutation: CREATE_HOUSEHOLD,
        variables: { display_name: data.display_name || data.displayName || 'My Household', name: data.name || null },
      };
    }
    if (base === '/settings/household/join') {
      return {
        mutation: JOIN_HOUSEHOLD,
        variables: {
          household_id: data.household_id || data.householdId,
          display_name: data.display_name || data.displayName || 'Member',
        },
      };
    }
    if (base === '/logs/copy') {
      return {
        mutation: COPY_MEAL,
        variables: {
          from_date: data.from_date || data.fromDate,
          to_date: data.to_date || data.toDate,
          from_meal_type: data.from_meal_type || data.fromMealType || null,
          to_meal_type: data.to_meal_type || data.toMealType || null,
          from_user_id: data.from_user_id || data.fromUserId || null,
        },
      };
    }
    if (base === '/insights/chat') return { mutation: AI_CHAT, variables: { message: data.message, history: data.history } };
    if (base === '/fitness/garmin/weight') return { mutation: UPDATE_GARMIN_WEIGHT, variables: { date: data.date, weightLbs: data.weightLbs, timezone: data.timezone } };
    if (base.match(/^\/summary\//)) return { mutation: REFRESH_DAILY_SUMMARY, variables: { date: parts[1] === 'today' ? localDateString() : parts[1] } };
    // Body is REST's { log_date, meal_type }; the camelCase spellings are
    // accepted too so an older caller does not silently send undefined.
    if (base.match(/^\/meals\/.+\/add-to-log/)) {
      return {
        mutation: data?.portion != null ? LOG_MEAL_PART : LOG_MEAL,
        variables: {
          mealId: parts[1],
          date: data?.log_date ?? data?.date,
          mealType: data?.meal_type ?? data?.mealType ?? null,
          ...(data?.portion != null ? { portion: data.portion } : {}),
        },
      };
    }
    if (base === '/weight') return { mutation: ADD_WEIGHT, variables: { input: data } };
    if (base === '/goals') return { mutation: SET_NUTRITION_GOALS, variables: { input: data } };
    // /foods creates a library FoodItem (not a log entry)
    if (base === '/foods') return { mutation: ADD_FITNESS_FOOD, variables: { input: normalizeFoodInput(data) } };
    // Creates a food log. `FoodLogInput.food_item` accepts a whole search result
    // and the gateway findOrCreate()s the catalog row, so this is a like-for-like
    // replacement for the old REST POST /api/logs (gateway side landed 79b1b57).
    if (base === '/logs') return { mutation: ADD_FOOD_LOG, variables: { input: normalizeFoodLogInput(data) } };
    if (base.match(/^\/meals\/[^/]+\/save$/)) return { mutation: SAVE_SHARED_MEAL, variables: { id: parts[1] } };
    if (base === '/meals') return { mutation: ADD_MEAL, variables: { input: data } };
    if (base === '/medications' || base === '/meds') return { mutation: ADD_MEDICATION, variables: { input: data } };
    // POST /meds/:id/stop and /restart ({ date }), and /restore (Undo of a remove).
    if (parts[0] === 'meds' && parts[2] === 'stop') return { mutation: STOP_MEDICATION, variables: { id: parts[1], date: data.date } };
    if (parts[0] === 'meds' && parts[2] === 'restart') return { mutation: RESTART_MEDICATION, variables: { id: parts[1], date: data.date } };
    if (parts[0] === 'meds' && parts[2] === 'restore') return { mutation: RESTORE_MEDICATION, variables: { id: parts[1] } };
    if (base === '/bp' || base === '/blood-pressure') return { mutation: ADD_BP, variables: { input: data } };

    // App settings updates via PUT/POST mixed
    if (base.startsWith('/settings/')) {
      return { mutation: UPDATE_USER_SETTINGS, variables: { input: sanitizeSettingsInput(data) } };
    }
    return null;
  }

  if (method === 'PUT') {
    const id = parts[1]; // /resource/:id
    if (base === '/settings') return { mutation: UPDATE_USER_SETTINGS, variables: { input: sanitizeSettingsInput(data) } };
    // /user/settings is an alias for /settings (PATCH and PUT both hit this)
    if (base === '/user/settings') return { mutation: UPDATE_USER_SETTINGS, variables: { input: sanitizeSettingsInput(data) } };
    if (base === '/settings/household') return { mutation: UPDATE_HOUSEHOLD_SETTINGS, variables: { input: data } };
    // The sub-document routes take the sub-document ITSELF as their body
    // (`PUT /settings/dashboard` gets `{show_current_weight, card_order, …}`),
    // so they have to be nested back under their key before they can be a
    // `FitnessUserSettingsInput`. Sending the bare sub-document was a GraphQL
    // input-coercion error — "Field \"show_current_weight\" is not defined by
    // type FitnessUserSettingsInput" — i.e. the save could never succeed.
    if (base === '/settings/dashboard') return { mutation: UPDATE_USER_SETTINGS, variables: { input: { dashboard: sanitizeSettingsInput(data) } } };
    if (base === '/settings/ai') return { mutation: UPDATE_USER_SETTINGS, variables: { input: { ai: sanitizeSettingsInput(data) } } };
    // Partial, like every settings write: only the keys just touched.
    if (base === '/settings/experience') return { mutation: UPDATE_USER_SETTINGS, variables: { input: { experience: sanitizeSettingsInput(data) } } };
    if (parts[0] === 'settings') return { mutation: UPDATE_USER_SETTINGS, variables: { input: sanitizeSettingsInput(data) } };
    if (parts[0] === 'weight') return { mutation: UPDATE_WEIGHT, variables: { id, input: data } };
    // /foods/:id updates a library FoodItem (not a log entry) — partial
    // patch, see normalizeFoodUpdateInput.
    if (parts[0] === 'foods') return { mutation: UPDATE_FITNESS_FOOD, variables: { id, input: normalizeFoodUpdateInput(data) } };
    // Partial patch — see normalizeFoodLogUpdateInput. EditLogDialog sends only
    // servings / meal_type / notes / nutrition and FoodLogUpdateInput allows it.
    // Before the single entry: /logs/meal/:mealLogId is the whole logged meal.
    if (parts[0] === 'logs' && parts[1] === 'meal') return { mutation: MOVE_MEAL_LOG, variables: { mealLogId: parts[2], date: data?.date, mealType: data?.mealType } };
    if (parts[0] === 'logs') return { mutation: UPDATE_FOOD_LOG, variables: { id, input: normalizeFoodLogUpdateInput(data) } };
    if (parts[0] === 'meals') return { mutation: UPDATE_MEAL, variables: { id, input: data } };
    if (parts[0] === 'medications' || parts[0] === 'meds') return { mutation: UPDATE_MEDICATION, variables: { id, input: data, as_of: localDateString() } };
    if (parts[0] === 'bp' || parts[0] === 'blood-pressure') return { mutation: UPDATE_BP, variables: { id, input: data } };
    return null;
  }

  if (method === 'DELETE') {
    const id = parts[1];
    if (base === '/settings/household') return { mutation: LEAVE_HOUSEHOLD };
    if (parts[0] === 'weight') return { mutation: DELETE_WEIGHT, variables: { id } };
    // /foods/:id deletes a library FoodItem (not a log entry)
    if (parts[0] === 'foods') return { mutation: DELETE_FITNESS_FOOD, variables: { id } };
    if (parts[0] === 'logs' && parts[1] === 'meal') return { mutation: REMOVE_MEAL_LOG, variables: { mealLogId: parts[2] } };
    if (parts[0] === 'logs') return { mutation: DELETE_FOOD_LOG, variables: { id } };
    if (parts[0] === 'meals') return { mutation: DELETE_MEAL, variables: { id } };
    if (parts[0] === 'medications' || parts[0] === 'meds') return { mutation: DELETE_MEDICATION, variables: { id } };
    if (parts[0] === 'bp' || parts[0] === 'blood-pressure') return { mutation: DELETE_BP, variables: { id } };
    return null;
  }

  return null;
}

// Emulate old Axios API structure, but bridge it under the hood to Apollo
export const apiService = {
  get: async (url, config) => {
    let finalUrl = url;
    if (config?.params) {
      const q = new URLSearchParams(config.params).toString();
      if (q) finalUrl += (url.includes('?') ? '&' : '?') + q;
    }
    logger.debug('ApiService [Proxy] GET', finalUrl);
    const op = routeRequest('GET', finalUrl);
    if (!op) throw new Error(`Rest proxy gap: GET ${ finalUrl } not mapped to GraphQL.`);

    if (op._isMock) return { success: true, data: op.data };
    if (op._isMockInsight) {
      if (op.route === 'morning-brief' || op.route?.startsWith('daily-summary') || op.route?.startsWith('weekly-report') || op.route === 'trend-watch' || op.route === 'coaching' || op.route === 'correlations') {
        return { success: true, data: { type: op.route.split('?')[0].replace('-', '_'), content: "AI Insights coming soon.", generatedAt: new Date().toISOString() } };
      }
      return { success: true, data: null };
    }

    const { _fallback, ...queryOp } = op;
    const ms = timeoutFor(finalUrl);
    let res;
    try {
      res = await withDeadline((context) => apolloClient.query({ ...queryOp, fetchPolicy: 'no-cache', context }), ms);
    } catch (err) {
      if (!_fallback || !isUnknownArgument(err)) throw err;
      res = await withDeadline((context) => apolloClient.query({ ..._fallback, fetchPolicy: 'no-cache', context }), ms);
    }
    // Attempt to automatically extract the root field the caller expects
    const keys = Object.keys(res.data || {});
    if (keys.length === 1) return { success: true, data: res.data[keys[0]] };
    return { success: true, data: res.data };
  },

  // `config.clientId` makes a food write safe to send twice (the gateway
  // answers a repeat with the first one's rows); `config.timeoutMs` is how
  // long to wait for it.
  post: async (url, data, config) => {
    logger.debug('ApiService [Proxy] POST', url);
    const op = routeRequest('POST', url, data);
    if (op?.variables && config?.clientId) op.variables = { ...op.variables, clientId: config.clientId };
    if (!op) throw new Error(`Rest proxy gap: POST ${ url } not mapped.`);
    if (op._isMock) return { success: true, data: op.data };
    if (op._isMockInsight) return { success: true, data: { success: true } };
    const res = await withDeadline((context) => apolloClient.mutate({ ...op, context }), config?.timeoutMs || timeoutFor(url));
    const keys = Object.keys(res.data || {});
    if (keys.length === 1) return { success: true, data: res.data[keys[0]] };
    return { success: true, data: res.data };
  },

  put: async (url, data, config) => {
    logger.debug('ApiService [Proxy] PUT', url);
    const op = routeRequest('PUT', url, data);
    if (!op) throw new Error(`Rest proxy gap: PUT ${ url } not mapped.`);
    const res = await withDeadline((context) => apolloClient.mutate({ ...op, context }), timeoutFor(url));
    const keys = Object.keys(res.data || {});
    if (keys.length === 1) return { success: true, data: res.data[keys[0]] };
    return { success: true, data: res.data };
  },

  patch: async (url, data, config) => {
    return apiService.put(url, data, config); // Map patch to put
  },

  delete: async (url, config) => {
    logger.debug('ApiService [Proxy] DELETE', url);
    const op = routeRequest('DELETE', url);
    if (!op) throw new Error(`Rest proxy gap: DELETE ${ url } not mapped.`);
    const res = await withDeadline((context) => apolloClient.mutate({ ...op, context }), timeoutFor(url));
    const keys = Object.keys(res.data || {});
    if (keys.length === 1) return { success: true, data: res.data[keys[0]] };
    return { success: true, data: res.data };
  }
};
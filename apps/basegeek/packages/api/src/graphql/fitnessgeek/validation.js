import { z } from 'zod';
import userSettingsModule from '@geeksuite/schemas/fitnessgeek/userSettings';
import { validateInput } from '../shared/validation.js';

/**
 * fitnessgeek's own validation.js, alongside notegeek/todogeek/bookgeek/
 * flockgeek's — see `../shared/validation.js` for the shared machinery
 * (`validateInput`'s `GraphQLError`/`BAD_USER_INPUT` shape).
 *
 * Currently just the one schema: query-side search text, which reaches
 * mongod as regex source. `resolvers.js`'s `escapeRegex` (added for
 * `fitnessFoods` during tonight's ReDoS pass) neutralizes the regex
 * metacharacters; this schema puts a sane upper bound on the text itself
 * before it gets that far — same 200-char ceiling on `fitnessMeals(search:)`
 * as `fitnessFoods(search:)` gets from its own model-layer `.limit()` call.
 * (BURN_REVIEW_2 #13.)
 */
// No `.min(1)`: an empty string is exactly what an empty search box sends
// (`FoodSearch.jsx` et al. call `getMeals(null, searchQuery)` with whatever is
// currently typed), and it must mean "list everything", not "bad input" — the
// resolver's `if (args.search)` already treats '' the same as null/undefined.
const searchTextSchema = z.string().trim().max(200).nullable().optional();

export const fitnessMealsArgsSchema = z.object({
  mealType: z.string().trim().min(1).max(100).nullable().optional(),
  search: searchTextSchema,
});

export const validateFitnessMealsArgs = validateInput(fitnessMealsArgsSchema);

/**
 * `parseFoodEntry(text:, date:)` — natural-language quick-add (AI_IDEAS.md #2).
 *
 * `text` is the one thing in this module that reaches a *model*, so the bound
 * is a cost control as much as an input check: 500 characters is a generous
 * "what I ate" sentence and a cheap prompt. It is not a search string and
 * never reaches mongod as a regex — the fragments it produces are search
 * *queries* the frontend runs through the existing food search, which does its
 * own escaping.
 *
 * `date` is the caller's local wall clock (`YYYY-MM-DDTHH:mm`) and only the
 * hour is read from it, to pick a meal type — see `quickAddParser.js`'s hour
 * bands for why the server cannot infer that itself. A bare `YYYY-MM-DD` is
 * accepted and simply carries no hour. It is deliberately validated as a
 * bounded string rather than a date: an unparseable value degrades to the
 * documented UTC-hour fallback, and refusing the whole query over a clock hint
 * would be a worse trade than guessing "snack".
 */
export const parseFoodEntryArgsSchema = z.object({
  text: z.string().trim().min(1).max(500),
  date: z.string().trim().max(40).nullable().optional(),
});

export const validateParseFoodEntryArgs = validateInput(parseFoodEntryArgsSchema);

/**
 * `updateFitnessUserSettings(input: { experience })` — Simple and Full
 * (apps/fitnessgeek/DOCS/SIMPLE_AND_FULL_PLAN.md).
 *
 * The rest of `FitnessUserSettingsInput` is free-form `FitnessJSON` handed to
 * a strict-mode model, which DROPS an unknown path silently and — because
 * `updateSettings` does not run validators on update — would store an
 * out-of-enum `mode` as-is. This sub-document is small and new, so it gets a
 * real contract: known keys only (`.strict()` refuses a typo instead of
 * losing it), the two enums, a bounded name. `mode: null` is allowed and
 * means "I never chose" — the app then decides from the person's history.
 */
export const experienceInputSchema = z.object({
  mode: z.enum(['simple', 'full']).nullable().optional(),
  larger_text: z.boolean().optional(),
  first_run_done: z.boolean().optional(),
  preferred_name: z.string().trim().max(40).nullable().optional(),
  goal: z.enum(['lose', 'maintain', 'track']).nullable().optional(),
}).strict();

export const validateExperienceInput = validateInput(experienceInputSchema);

/**
 * `fitnessWeights(startDate:, endDate:, limit:)` / `bloodPressures(...)` —
 * a bounded read of a history list (SUITE_REVIEW_2026-11 FitnessGeek #1).
 *
 * Every argument is optional, and with none the read is exactly what it was:
 * every row. That is load-bearing — a frontend older than these arguments
 * still sends the bare query and must keep getting the whole history. Home
 * asks for the newest few (`limit`); the BP page asks for a window
 * (`startDate`) and only reads everything when "All" needs it.
 *
 * `limit` is capped so a caller cannot ask for an absurd page; `startDate`
 * and `endDate` arrive as Dates from the shared `Date` scalar and bound
 * `log_date` inclusively (both are UTC-midnight calendar days).
 */
export const HISTORY_LIMIT_MAX = 5000;

export const historyArgsSchema = z.object({
  startDate: z.date().nullable().optional(),
  endDate: z.date().nullable().optional(),
  limit: z.number().int().min(1).max(HISTORY_LIMIT_MAX).nullable().optional(),
});

export const validateHistoryArgs = validateInput(historyArgsSchema);

/**
 * The Mongo filter and limit for a bounded history read. `limit: 0` means
 * "no limit" to mongoose, which is what the no-argument form wants.
 */
export function historyQuery(userId, args = {}) {
  const { startDate, endDate, limit } = validateHistoryArgs(args || {});
  const filter = { userId };
  if (startDate || endDate) {
    filter.log_date = {};
    if (startDate) filter.log_date.$gte = startDate;
    if (endDate) filter.log_date.$lte = endDate;
  }
  return { filter, limit: limit || 0 };
}

/** `clientId` on the food-log writes: the same bound as `createTask`'s. */
const clientIdArgsSchema = z.object({ clientId: z.string().trim().min(1).max(100).nullable().optional() });
const validateClientIdArgs = validateInput(clientIdArgsSchema);
export const validateClientId = (clientId) => validateClientIdArgs({ clientId }).clientId || null;

/** A device asking for reminders. Its zone is what its reminders are timed by. */
const isTimeZone = (zone) => {
  try {
    return Boolean(new Intl.DateTimeFormat('en-US', { timeZone: zone }));
  } catch {
    return false;
  }
};
const pushKey = z.string().trim().min(1).max(300);
export const validatePushSubscription = validateInput(z.object({
  // This server posts to it, so nothing but a push service's https address.
  endpoint: z.string().trim().max(2000).url().startsWith('https://'),
  keys: z.object({ p256dh: pushKey, auth: pushKey }),
  userAgent: z.string().trim().max(500).nullable().optional(),
  timeZone: z.string().trim().min(1).max(100).refine(isTimeZone, 'Not a time zone'),
}));

const { REMINDER_DEFAULT_TIMES, REMINDER_TIME } = userSettingsModule;
const reminder = z.object({
  on: z.boolean().nullable().optional(),
  at: z.string().regex(REMINDER_TIME, 'Use a time like 08:30').nullable().optional(),
}).strict().nullable().optional();
const reminderGroup = (times) => z.object(
  Object.fromEntries(Object.keys(times).map((name) => [name, reminder]))
).strict().nullable().optional();
export const validateReminders = validateInput(z.object({
  meals: reminderGroup(REMINDER_DEFAULT_TIMES.meals),
  meds: reminderGroup(REMINDER_DEFAULT_TIMES.meds),
}).strict());

/** The most days one report, log range or insight may cover. */
export const RANGE_DAYS_MAX = 366;
const validateDaysArgs = validateInput(z.object({ days: z.number().int().min(1).max(RANGE_DAYS_MAX) }));
export const validateDays = (days) => validateDaysArgs({ days }).days;

/** A start and end day, both included, no further apart than RANGE_DAYS_MAX. */
export const validateLogRange = validateInput(z.object({ startDate: z.coerce.date(), endDate: z.coerce.date() }).refine(
  ({ startDate, endDate }) => (endDate - startDate) / 86400000 < RANGE_DAYS_MAX,
  { message: `at most ${RANGE_DAYS_MAX} days`, path: ['endDate'] }
));

/**
 * `fitnessInsightsChat`: what a person types is refused past the limit. An
 * earlier turn is cut to it instead, because the assistant's own answers can
 * run longer and one long answer must not end the conversation.
 */
export const CHAT_TEXT_MAX = 4000;
export const validateChat = validateInput(z.object({
  message: z.string().max(CHAT_TEXT_MAX),
  history: z.array(z.object({
    role: z.string(),
    content: z.string().transform((text) => text.slice(0, CHAT_TEXT_MAX)),
  })),
}));

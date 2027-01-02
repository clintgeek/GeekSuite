/**
 * errors.js — what a fitnessgeek resolver failure may say to the client.
 *
 * The gateway has no `formatError`, so whatever a resolver threw went to the
 * browser as-is. For BP that was MongoDB's E11000 text with Heather's user id
 * in it (review B13); a CastError, a ValidationError or a TypeError would
 * have gone the same way.
 *
 * The rule, applied by wrapping every fitnessgeek Query and Mutation:
 *
 *   - A `GraphQLError` is deliberate (validateInput's BAD_USER_INPUT,
 *     BP_DUPLICATE, NOT_FOUND) and passes through.
 *   - A plain `Error` (constructor exactly `Error`) is how these resolvers
 *     have always said "Food item not found", "Unauthorized", "You are not
 *     part of a household" — written for a person, and the frontend shows it.
 *     It passes through too, unless its text looks internal.
 *   - A mongoose ValidationError about a value the person sent is answered as
 *     BAD_USER_INPUT, in words (`badValue`). One about a path they never send
 *     (an owner id, say) is our bug and is masked like the rest.
 *   - Anything else — a mongoose CastError, a
 *     MongoServerError, an AxiosError from the model provider, a TypeError
 *     from a bug — is logged here, whole, and the client gets one plain
 *     sentence with code INTERNAL_SERVER_ERROR.
 *
 * Why a wrapper and not a gateway-wide `formatError`: the gateway serves
 * every app in the suite, and their frontends were written against today's
 * error text. A global mask would change what nine other apps see in one
 * stroke. This changes fitnessgeek's resolvers only, and nothing else.
 */

import { GraphQLError } from 'graphql';
import logger from '../../lib/logger.js';

export const INTERNAL_MESSAGE = 'Something went wrong on our side. Try again in a moment.';

// Text no person should read, even inside a plain Error. Kept in step with
// the frontend's own list (apps/fitnessgeek/frontend/src/utils/errorMessage.js).
const INTERNAL_TEXT = /E11000|duplicate key|Cast to|validation failed|ValidationError|MongoServerError|MongoNetworkError|buffering timed out|ECONN|ETIMEDOUT|socket hang up|status code \d{3}|Cannot read propert|is not defined|is not a function|Unexpected token/i;

/** True when `err` must not reach the client as written. */
export function isInternalError(err) {
  if (!err || typeof err !== 'object') return true;
  const text = String(err.message || '');
  if (err instanceof GraphQLError) return INTERNAL_TEXT.test(text);
  if (err.constructor !== Error) return true;
  // A numeric code is a driver's (11000), never one of ours.
  if (typeof err.code === 'number') return true;
  return INTERNAL_TEXT.test(text);
}

/** What a person calls each value they can send, by the last part of its path. */
const FIELD_NAMES = {
  weight_value: 'Weight',
  log_date: 'The date',
  measured_at: 'The time',
  notes: 'Notes',
  name: 'Name',
  display_name: 'Name',
  size: 'Serving size',
  unit: 'Serving unit',
  servings: 'Servings',
  calories_per_serving: 'Calories',
  protein_grams: 'Protein',
  carbs_grams: 'Carbs',
  fat_grams: 'Fat',
  fiber_grams: 'Fiber',
  sugar_grams: 'Sugar',
  sodium_mg: 'Sodium',
  meal_type: 'Meal',
  med_type: 'Type',
  times_of_day: 'Time of day',
  days_supply: 'Days of supply',
  supply_start_date: 'The start date',
  dose_value: 'Dose',
  systolic: 'The top number',
  diastolic: 'The bottom number',
  pulse: 'Pulse',
};

/** A ValidationError in words, or null when it isn't about a value the person sent. */
function badValue(err) {
  if (err?.name !== 'ValidationError') return null;
  for (const [path, { kind, properties = {} }] of Object.entries(err.errors || {})) {
    // 'food_items.0.servings' and 'times_of_day.0' both end in their name.
    const field = FIELD_NAMES[path.split('.').filter((part) => !/^\d+$/.test(part)).pop()];
    if (!field) continue;
    const limit = (n) => Number(n).toLocaleString('en-US');
    if (kind === 'min') return `${field} must be at least ${limit(properties.min)}.`;
    if (kind === 'max') return `${field} must be at most ${limit(properties.max)}.`;
    if (kind === 'maxlength') return `${field} can be at most ${limit(properties.maxlength)} characters.`;
    if (kind === 'required') return `${field} can’t be empty.`;
    if (kind === 'enum') return `That ${field.toLowerCase()} isn’t one of the choices.`;
    return `${field} doesn’t look right.`;
  }
  return null;
}

/** The error to throw in place of `err`: itself, what was wrong in words, or the masked sentence. */
export function maskError(err, where) {
  if (!isInternalError(err)) return err;
  const problem = badValue(err);
  if (problem) return new GraphQLError(problem, { extensions: { code: 'BAD_USER_INPUT' } });
  logger.error({ err, resolver: where }, '[fitnessgeek] resolver error (masked for the client)');
  return new GraphQLError(INTERNAL_MESSAGE, { extensions: { code: 'INTERNAL_SERVER_ERROR' } });
}

/**
 * Wrap each resolver function in `map` (a `Query` or `Mutation` object) so a
 * failure goes through `maskError`. Returns a new object; the functions keep
 * their names' behaviour otherwise.
 */
export function maskResolverErrors(map, typeName) {
  return Object.fromEntries(
    Object.entries(map).map(([name, fn]) => {
      if (typeof fn !== 'function') return [name, fn];
      const wrapped = async (...args) => {
        try {
          return await fn(...args);
        } catch (err) {
          throw maskError(err, `${typeName}.${name}`);
        }
      };
      return [name, wrapped];
    })
  );
}

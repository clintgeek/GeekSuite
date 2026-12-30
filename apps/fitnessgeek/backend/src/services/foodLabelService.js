// foodLabelService — a photo of a nutrition label, read into numbers.
//
// Two rules, the same ones bodyCompExtractionService.js lives by:
//
//   1. THE MODEL COPIES, IT NEVER WORKS ANYTHING OUT. The numbers are what is
//      printed for one serving.
//   2. WHAT IT CANNOT READ IS null, NEVER 0 AND NEVER A GUESS. The form shows
//      those empty and the person fills them in.
//
// Nothing here is saved, and the photo is not kept: the bytes live in memory
// for the length of one request.

import aiGeekClient, { imagePart } from './aiGeekClient.js';
import logger from '../config/logger.js';

export const UNREADABLE_MESSAGE =
  'I couldn’t read a nutrition label in that photo. Get close, hold it flat, and keep the light off the pack.';
export const FAILED_MESSAGE = 'The label reader isn’t answering right now. Your photo may be fine.';
export const TIMEOUT_MESSAGE = 'Reading the label took too long. Your photo may be fine.';
export const CAPPED_MESSAGE = 'That’s all the labels I can read for you today.';
export const MISMATCH_MESSAGE =
  'The calories don’t quite match the protein, carbs and fat. Check the numbers against the label.';

const SYSTEM_PROMPT =
  'You copy numbers from a photo of a food package\'s nutrition label into JSON. ' +
  'You copy what is printed. You never calculate, convert, estimate, or fill in what such a food usually has. ' +
  'Anything you cannot read clearly is null.';

const USER_PROMPT = `Copy this nutrition label.

- Every amount is for ONE serving. If there are two columns (per serving and per container, or as prepared), use the per-serving, as-packaged column.
- If the label gives amounts only per 100 g or per 100 ml, copy those, with that 100 as the serving.
- Copy amounts, not "% Daily Value".
- Calories are kcal, never kJ.
- Sodium is in mg. If only "salt" is printed, sodium_mg is null.
- "Less than 1 g" or "<1 g" is 0.5. A printed 0 is 0.
- serving_description is the household measure as printed, without the weight in brackets, for example "2/3 cup" or "1 bar".
- serving_amount and serving_unit are the metric size printed beside it, for example 55 and "g", or 240 and "ml".
- name and brand only if they are visible in the photo.
- null for anything missing, cut off, blurred or hidden by glare. Never guess.
- readable is false if this is not a nutrition label, or if you cannot make out the numbers.`;

const number = { type: ['number', 'null'] };
const text = { type: ['string', 'null'] };
const PROPERTIES = {
  readable: { type: 'boolean' },
  name: text,
  brand: text,
  serving_description: text,
  serving_amount: number,
  serving_unit: text,
  servings_per_container: number,
  calories: number,
  fat_grams: number,
  saturated_fat_grams: number,
  carbs_grams: number,
  fiber_grams: number,
  sugar_grams: number,
  protein_grams: number,
  sodium_mg: number,
};

export const LABEL_SCHEMA = {
  name: 'nutrition_label',
  description: 'What one nutrition label says for one serving',
  schema: {
    type: 'object',
    additionalProperties: false,
    properties: PROPERTIES,
    required: Object.keys(PROPERTIES),
  },
};

/** The most one serving can plausibly say; more is a misread. */
export const LIMITS = Object.freeze({
  calories_per_serving: 10000,
  protein_grams: 1000,
  carbs_grams: 1000,
  fat_grams: 1000,
  fiber_grams: 1000,
  sugar_grams: 1000,
  saturated_fat_grams: 1000,
  sodium_mg: 100000,
});

/** A clean, finite number from 0 to `max`, or null. "~140" and "140 cal" are null. */
function amount(value, max) {
  const n = typeof value === 'string' && /^\d+(\.\d+)?$/.test(value.trim()) ? Number(value) : value;
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= max ? n : null;
}

function words(value, max) {
  if (typeof value !== 'string') return null;
  const tidy = value.trim().replace(/\s+/g, ' ').slice(0, max);
  return tidy && !/^(null|n\/a|unknown|none)$/i.test(tidy) ? tidy : null;
}

/** "g" or "ml", the two metric units a label prints; anything else is null. */
export function metricUnit(value) {
  const unit = typeof value === 'string' ? value.trim().toLowerCase().replace(/\.$/, '') : '';
  if (/^(g|gr|grams?)$/.test(unit)) return 'g';
  if (/^(ml|millilit(er|re)s?)$/.test(unit)) return 'ml';
  return null;
}

/**
 * Do the calories fit the macros (4 per gram of carbs and protein, 9 of fat)?
 *
 * TOLERANCE: 25 calories or 20%, whichever is more. Labels round every line
 * (a gram each way is about 17 calories by itself, and calories go to the
 * nearest 10). Fiber gives fewer than 4 calories a gram, so calories may sit
 * lower still, by 4 for each gram of it. Sugar alcohols and alcohol are not
 * read, so a keto bar or a beer can be flagged wrongly; that is why this is a
 * note on the form and never a refusal.
 *
 * True when any of the four is missing: there is nothing to check.
 */
export function caloriesFitMacros({ calories_per_serving: calories, carbs_grams: carbs, protein_grams: protein, fat_grams: fat, fiber_grams: fiber }) {
  if ([calories, carbs, protein, fat].some((n) => typeof n !== 'number')) return true;
  const expected = 4 * carbs + 4 * protein + 9 * fat;
  const slack = Math.max(25, 0.2 * Math.max(expected, calories));
  return calories <= expected + slack && calories >= expected - slack - 4 * (fiber || 0);
}

const answerObject = (data) => {
  if (data && typeof data === 'object' && !Array.isArray(data)) return data;
  if (typeof data !== 'string') return null;
  const found = data.match(/\{[\s\S]*\}/);
  if (!found) return null;
  try {
    return JSON.parse(found[0]);
  } catch {
    return null;
  }
};

/** The model's answer, checked: `{ status, food, warnings, message? }`. */
export function parseLabelAnswer(data) {
  const raw = answerObject(data);
  if (!raw) return { status: 'failed', food: null, warnings: [], message: FAILED_MESSAGE };

  const nutrition = {
    calories_per_serving: amount(raw.calories, LIMITS.calories_per_serving),
    protein_grams: amount(raw.protein_grams, LIMITS.protein_grams),
    carbs_grams: amount(raw.carbs_grams, LIMITS.carbs_grams),
    fat_grams: amount(raw.fat_grams, LIMITS.fat_grams),
    fiber_grams: amount(raw.fiber_grams, LIMITS.fiber_grams),
    sugar_grams: amount(raw.sugar_grams, LIMITS.sugar_grams),
    saturated_fat_grams: amount(raw.saturated_fat_grams, LIMITS.saturated_fat_grams),
    sodium_mg: amount(raw.sodium_mg, LIMITS.sodium_mg),
  };
  if (raw.readable !== true || Object.values(nutrition).every((n) => n === null)) {
    return { status: 'unreadable', food: null, warnings: [], message: UNREADABLE_MESSAGE };
  }

  // An amount without its unit (or the other way round) says nothing.
  const unit = metricUnit(raw.serving_unit);
  const size = amount(raw.serving_amount, 5000);
  const metric = unit && size >= 0.1 ? { amount: size, unit } : { amount: null, unit: null };

  return {
    status: 'read',
    food: {
      name: words(raw.name, 200),
      brand: words(raw.brand, 100),
      serving: { description: words(raw.serving_description, 60), ...metric },
      servings_per_container: amount(raw.servings_per_container, 1000),
      nutrition,
    },
    warnings: caloriesFitMacros(nutrition) ? [] : [{ code: 'CALORIES_MISMATCH', message: MISMATCH_MESSAGE }],
  };
}

/**
 * Read one label photo. Never throws for a model's sake: every outcome is a
 * `status` the form can show.
 */
export async function readLabel({ buffer, mimeType, userId }) {
  const result = await aiGeekClient.feature('foodLabel', {
    messages: [
      { role: 'system', content: SYSTEM_PROMPT },
      {
        role: 'user',
        content: [
          { type: 'text', text: USER_PROMPT },
          imagePart(mimeType, buffer.toString('base64')),
        ],
      },
    ],
    schema: LABEL_SCHEMA,
    need: 'vision+structured:balanced',
    quotaKey: userId,
    maxTokens: 800,
    temperature: 0,
  }, { timeoutMs: 45000 });

  if (!result.ok) {
    logger.warn({ userId, reason: result.reason }, 'foodLabelService: the label could not be read');
    const message = { timeout: TIMEOUT_MESSAGE, cap: CAPPED_MESSAGE }[result.reason] || FAILED_MESSAGE;
    return { status: 'failed', food: null, warnings: [], message };
  }
  return parseLabelAnswer(result.data);
}

export default { readLabel, parseLabelAnswer };

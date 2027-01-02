/**
 * describeAndLogService — a sentence in, log rows out.
 *
 * The whole point is that Chef never searches, never picks and never confirms:
 * he says what he ate and it is written. See DOCS/THE_DESCRIBE_AND_LOG_PLAN.md.
 *
 * Resolution order per dish, cheapest and most trustworthy first:
 *
 *   0. SAVED     — the text names a meal (or a "homemade" food) he saved on
 *                  purpose. Chef, 2026-09-22: "if I have homemade quesadilla
 *                  saved as a meal/food, it should use that before guessing
 *                  at something else." A saved meal logs as its component
 *                  foods, exactly as logging it from the meals screen does.
 *                  Matching is deliberately strict — see savedItemMatcher.
 *      STATED    — he said the number ("quesadilla, 450 cal"). Before all of
 *                  these: it is used as said, and nothing is estimated.
 *   1. HISTORY   — he has logged this before. Reuse his own numbers exactly.
 *                  No model call, no latency, no cost, and his log stays
 *                  internally consistent instead of drifting every time a
 *                  model is asked to guess again. Most people rotate about
 *                  thirty meals, so within weeks this is the common path and
 *                  the AI becomes scaffolding. A number the AI made up and
 *                  nobody has let stand is the exception: see `isAccepted`.
 *   2. CATALOG   — it names a brand. Published facts beat estimates whenever
 *                  they exist, so this runs the existing search and takes a
 *                  confident match.
 *   3. ESTIMATE  — nobody publishes the nachos at the place he eats. One
 *                  batched model call judges the whole description at once.
 *
 * Then the rails (`foodSanityRails`) catch arithmetic nonsense, and anything
 * that survives is written immediately. Nothing blocks on a second opinion.
 */

import { randomUUID } from 'node:crypto';
import FoodItem from '../models/FoodItem.js';
import FoodLog from '../models/FoodLog.js';
import Meal from '../models/Meal.js';
import DailySummary from '../models/DailySummary.js';
import logger from '../config/logger.js';
import aiFoodService from './aiFoodService.js';
import unifiedFoodService from './unifiedFoodService.js';
import { checkEntry } from './foodSanityRails.js';
import { rankFoodResults, isConfidentMatch } from './foodRanker.js';
import { parseMealDescription, QUICK_ADD_NAME } from './mealDescriptionParser.js';
import {
  parseFoodQuery,
  normalizeQuery,
  tokenize,
  hasStatedAmount,
  isMeasuredUnit,
  amountWords,
  servingsForAmount
} from './foodQueryParser.js';
import { servingsOfBranded } from './brandedServings.js';
import { matchSavedItem, matchSavedMealSpans } from './savedItemMatcher.js';
import foodCorrections from '@geeksuite/schemas/fitnessgeek/foodCorrections';
import foodLogShared from '@geeksuite/schemas/fitnessgeek/foodLog';
import { householdMemberIds, mealSharers } from './householdAccess.js';
import foodCopiesModule from '@geeksuite/schemas/fitnessgeek/foodCopies';

/**
 * How wide the model's own calorie range must be before it is worth asking
 * Chef a question. Restaurant nachos (~1,200) versus a small home plate (~400)
 * moves a day meaningfully; regular versus large fries does not. Absolute, not
 * a percentage, because 20% of a snack is noise and 20% of a feast is not.
 */
const QUESTION_SPREAD_CALORIES = 400;

/**
 * How far the judge must disagree before its number replaces the estimate.
 *
 * Deliberately blunt. Chef's standard is that a nacho plate at 960 or 1,220 is
 * noise at the week level — that is 27% apart and must NOT trigger a rewrite,
 * or the log churns for no benefit. 40% catches the factor-of-two errors that
 * actually matter, and nothing else.
 */
const JUDGE_MATERIAL_RATIO = 0.4;

/** How many of his own foods to consider when looking for a repeat. */
const HISTORY_CANDIDATES = 200;

/**
 * The caption a log row written from a saved meal carries. Byte-identical to
 * the gateway's `logMeal` (and REST's add-to-log before it) on purpose:
 * FoodLogItem renders `notes` under the food name, so a describe-logged meal
 * reads exactly like one logged from the meals screen.
 */
export const savedMealNote = (mealName) => `Added from meal: ${mealName}`;

const scaled = (nutrition, factor) => Object.fromEntries(foodCorrections.NUTRITION_KEYS.map((key) => {
  const value = nutrition?.[key];
  return [key, typeof value === 'number' ? Math.round(value * factor * 10) / 10 : null];
}));

const UNKNOWN_NUTRITION = Object.freeze(Object.fromEntries(foodCorrections.NUTRITION_KEYS.map((key) => [key, null])));

const tokenKey = (text) => tokenize(text).slice().sort().join(' ');

/**
 * The name a described dish is filed under, and therefore the key his history
 * is matched on. The amount belongs IN it: "12 nachos with cheese" and
 * "6 nachos with cheese" are different amounts of food and must not collide.
 * Nor may "half bagel" and "bagel", or "6 oz chicken" and "6 chicken".
 */
export function entryKey(entry) {
  const base = entry?.description || entry?.dish || '';
  return base && hasStatedAmount(entry) ? `${amountWords(entry)} ${base}` : base;
}

/**
 * What an estimate is filed under. With an amount stated the row holds the
 * TOTAL for that amount, so its name has to say so. Filed under the model's
 * bare "Bagel", half a bagel would be found by the next plain "bagel" and log
 * half of one.
 */
function estimateName(entry, modelName) {
  if (modelName && !hasStatedAmount(entry)) return modelName;
  const key = entryKey(entry);
  return key.charAt(0).toUpperCase() + key.slice(1);
}

/** "12 nachos", "0.5 bagel": a serving that is itself a count of something. */
const COUNTED_SERVING = /^(\d+(?:\.\d+)?|\d+\/\d+)\s+(.+)$/;

/**
 * Is this an old estimate holding the TOTAL for an amount under a bare name?
 * Until 2026-12 "twelve nachos" was filed as "Nachos", 1 x "12 nachos", so a
 * plain "nachos" a week later logged twelve. Those rows are still there and
 * claim to be `custom`; a food made by hand keeps its count in `serving.size`,
 * and one whose number a person has since corrected is theirs.
 */
function isTotalForAnAmount(food) {
  if (food.source !== 'custom' || food.corrected_from?.length || Number(food.serving?.size) !== 1) return false;
  const [, count, of] = COUNTED_SERVING.exec(String(food.serving?.unit || '').trim()) || [];
  if (!count || count === '1') return false;
  const words = new Set([...tokenize(food.name), ...tokenize('piece slice item')]);
  return tokenize(of).some((word) => words.has(word));
}

/**
 * Has he taken this food's number as it is? Always, for a food whose numbers a
 * person or a catalog gave. For one the AI made up: only when an entry of his
 * still stands at that number, which covers one he logged and left alone and
 * one the judge corrected (it moves the entry and the food together). If every
 * entry was changed or deleted, nobody accepted it, and it is judged again.
 */
async function isAccepted(food, userId) {
  if (food.source !== 'ai') return true;
  try {
    return Boolean(await FoodLog.exists({
      user_id: userId,
      food_item_id: food._id,
      'nutrition.calories_per_serving': food.nutrition?.calories_per_serving
    }));
  } catch (error) {
    logger.warn({ err: error, userId }, 'Could not check whether a number was accepted');
    return false;
  }
}

/**
 * Has he logged this dish before? Exact description first, then the same words
 * in a different order, so "nachos with beef and cheese" finds the plate he
 * described as "nachos with cheese and beef" last Tuesday.
 *
 * With no amount in the description, a row holding an amount's total is not
 * the same dish and is passed over.
 */
export async function findInHistory(userId, description, { amountStated = false } = {}) {
  if (!userId || !description) return null;
  const normalized = normalizeQuery(description);
  const usable = (food) => amountStated || !isTotalForAnAmount(food);

  try {
    const exact = await FoodItem.findOne({
      user_id: userId,
      is_deleted: false,
      name: new RegExp(`^${normalized.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i')
    }).lean();
    if (exact && usable(exact)) return { food: exact, match: 'exact' };

    const wanted = tokenKey(normalized);
    if (!wanted) return null;

    const candidates = await FoodItem.find({ user_id: userId, is_deleted: false })
      .sort({ updated_at: -1 })
      .limit(HISTORY_CANDIDATES)
      .lean();

    const hit = candidates.find((food) => tokenKey(food.name) === wanted && usable(food));
    return hit ? { food: hit, match: 'tokens' } : null;

  } catch (error) {
    logger.warn({ err: error, userId }, 'History lookup failed');
    return null;
  }
}

const { standInsFor, copyFood } = foodCopiesModule;

/**
 * A saved meal's foods as this person may log them. One they cannot read (its
 * owner has left the household) is replaced by their copy of it, or marked to
 * be copied when the meal is written; the meal, which they may read, is the
 * permission (foodCopies.js). The gateway's `logMeal` does the same.
 */
async function openFoods(meals, userId, members) {
  const readers = new Set([userId, ...members].map(String));
  const closed = (food) => Boolean(food?.user_id) && !readers.has(String(food.user_id));
  const originals = meals.flatMap((m) => (m.food_items || []).map((i) => i?.food_item_id).filter(closed));
  const standIns = await standInsFor(FoodItem, userId, originals);
  return (meal) => ({
    ...meal,
    food_items: (meal.food_items || []).map((item) => {
      const food = item?.food_item_id;
      if (!closed(food)) return item;
      return { ...item, original: food, standIn: standIns.get(String(food._id)) || null };
    })
  });
}

/**
 * A saved meal whose foods carry the numbers it logs at, the same ones the
 * meals screen shows. A number that isn't the food's own isn't its guess.
 */
function withLoggedNumbers(meal, versions) {
  return {
    ...meal,
    food_items: (meal.food_items || []).map((item) => {
      const food = item?.food_item_id;
      if (!food?._id) return item;
      const logged = foodCorrections.mealItemNutrition(item, versions);
      const shown = item.standIn || food;
      const nutrition = item.standIn ? foodCorrections.currentNutrition(shown, logged) : logged;
      const same = foodCorrections.perServing(nutrition) === foodCorrections.perServing(shown.nutrition);
      return {
        ...item,
        food_item_id: { ...shown, nutrition, source: same ? shown.source : 'custom' },
        ...(item.original && !item.standIn ? { copyOf: { food: item.original, nutrition } } : {})
      };
    })
  };
}

/**
 * Everything he has saved on purpose that a description could name: his
 * meals, with their foods populated, and his own foods whose names carry a
 * "homemade" qualifier (the only saved foods `savedItemMatcher` trusts — see
 * its header for why the rest stay with `findInHistory`).
 *
 * Loaded once per description, not once per dish. Most-recently-updated first,
 * because that is the tiebreak the matcher applies.
 *
 * A failure here is not fatal: it returns nothing saved and every dish takes
 * the ordinary path. Chef loses the preference for one request; he does not
 * lose the log.
 */
export async function loadSavedItems(userId) {
  const none = { meals: [], foods: [] };
  if (!userId) return none;

  try {
    const [members, sharers] = await Promise.all([householdMemberIds(userId), mealSharers(userId)]);
    const [meals, foods] = await Promise.all([
      Meal.find({ user_id: { $in: [userId, ...sharers.keys()] }, is_deleted: false })
        .populate('food_items.food_item_id')
        .sort({ updated_at: -1 })
        .lean(),
      FoodItem.find({
        user_id: userId,
        is_deleted: false,
        name: /home-?made|house-?made/i
      })
        .sort({ updated_at: -1 })
        .limit(HISTORY_CANDIDATES)
        .lean()
    ]);
    const ids = (meals || []).flatMap((m) => (m.food_items || []).map((i) => i?.food_item_id?._id).filter(Boolean));
    const versions = await foodCorrections.versionsFor(FoodItem, userId, ids);
    // The matcher takes the first that fits: the person's own before anybody's.
    const theirs = (meal) => (sharers.has(String(meal.user_id)) ? 1 : 0);
    const ordered = [...(meals || [])].sort((a, b) => theirs(a) - theirs(b));
    const opened = await openFoods(ordered, userId, members);
    return { meals: ordered.map((meal) => withLoggedNumbers(opened(meal), versions)), foods: foods || [] };
  } catch (error) {
    logger.warn({ err: error, userId }, 'Saved meals/foods lookup failed');
    return none;
  }
}

/**
 * A saved meal, resolved into what will be written: one row per component
 * food, each at the meal's servings times the quantity he said. "2 homemade
 * quesadillas" is two of the meal, so every component doubles, and "half my
 * usual breakfast" is half of each.
 *
 * A component whose food no longer exists (deleted, or a dangling reference)
 * is carried as `missing` rather than dropped. The gateway's `logMeal` skips
 * those with a bare `continue`; here that would be a silent partial log,
 * which this path promises never to do.
 */
function resolveSavedMeal(entry, meal, portion = 1) {
  const quantity = (Number(entry.servings) > 0 ? Number(entry.servings) : 1) * portion;
  const components = [];
  const missing = [];

  for (const item of meal.food_items || []) {
    const food = item?.food_item_id;
    // Unpopulated (a bare ObjectId) or null both mean the food is gone.
    if (!food || typeof food !== 'object' || !food._id) {
      missing.push(item);
      continue;
    }
    components.push({
      foodId: String(food._id),
      name: food.name,
      foodSource: food.source,
      serving: food.serving,
      copyOf: item.copyOf || null,
      ...foodLogShared.portionOf(item.servings, food.nutrition || {}, quantity)
    });
  }

  return {
    entry,
    source: 'saved-meal',
    name: meal.name,
    savedMeal: { id: String(meal._id), name: meal.name },
    components,
    missing,
    foodId: null,
    spread: null
  };
}

/**
 * An entry whose calories he gave. The total is his; what it was made of he
 * didn't say, so protein, carbs and the rest are "not known" (null), never a
 * guess dressed up as part of his number — unless his own food has them.
 *
 * It is filed under the food he already has by that name, so it doesn't mint
 * a second one, and that food keeps its own number: this is what one plate
 * came to. `ensureFoodItem` corrects it only when it was an estimate.
 */
async function resolveStated(entry, userId) {
  let own = (await findInHistory(userId, entryKey(entry), { amountStated: true }))?.food;
  const ownCalories = Number(own?.nutrition?.calories_per_serving) || 0;
  // Zero of a food that has calories is a different food ("diet coke 0 cal").
  if (ownCalories > 0 && entry.statedCalories === 0) own = null;
  const same = own && foodCorrections.perServing(own.nutrition) === entry.statedCalories;
  // More or less of a food he has numbers for has more or less of everything
  // in it, as when he changes an entry's calories. "Quick add" is not a food.
  const known = own && own.source !== 'ai' && !entry.quickAdd && ownCalories > 0;
  const name = own?.name || (entry.quickAdd ? QUICK_ADD_NAME : estimateName(entry));
  return {
    entry,
    source: 'stated',
    servingsOverride: 1,
    name,
    nutrition: same
      ? own.nutrition
      : { ...(known ? scaled(own.nutrition, entry.statedCalories / ownCalories) : UNKNOWN_NUTRITION), calories_per_serving: entry.statedCalories },
    serving: own?.serving || { size: 1, unit: 'serving' },
    // An estimate he has now put a number on is corrected; see above.
    corrects: own?.source === 'ai' && !same ? own : null,
    foodId: own ? String(own._id) : null,
    spread: null
  };
}

/** Does this description name a brand? Synchronous — no model call. */
export function detectBrand(description) {
  try {
    const context = aiFoodService.prepareClassificationInput(description);
    return context?.detectedBrands?.length ? context.detectedBrands[0] : null;
  } catch {
    return null;
  }
}

/** A branded description resolves against published facts, not a guess. */
async function findInCatalog(entry, userId) {
  try {
    const results = await unifiedFoodService.search(entry.description, {
      userId,
      limit: 10,
      includeAI: false
    });
    if (!results?.length) return null;

    const [fragment] = parseFoodQuery(entry.dish).fragments;
    if (!fragment) return null;

    const [best] = rankFoodResults(results, fragment, { limit: 1 });
    return best && isConfidentMatch(best, fragment) ? best : null;

  } catch (error) {
    logger.warn({ err: error, dish: entry.dish }, 'Catalog lookup failed');
    return null;
  }
}

/**
 * Work out what each described dish actually was.
 *
 * @returns {Promise<Array<{entry: object, source: string, name: string,
 *          nutrition: object, foodId: string|null, spread: number|null}>>}
 */
export async function resolveEntries(entries, { userId, saved } = {}) {
  const resolved = new Array(entries.length).fill(null);
  const needsEstimate = [];
  const savedItems = saved || await loadSavedItems(userId);

  // Saved meals whose names the parser split on `and` ("Fat Boy's Burger and
  // Fries") are rejoined first, longest run first. The span resolves on its
  // FIRST entry — so the entry-by-reference bookkeeping in logDescription
  // still holds — and names the rest in `consumes`, which must be treated as
  // resolved too or they would be reported as dropped (or estimated twice).
  const consumed = new Set();
  for (let i = 0; i < entries.length; i += 1) {
    if (entries[i].statedCalories != null) resolved[i] = await resolveStated(entries[i], userId);
  }
  for (const span of matchSavedMealSpans(entries, savedItems)) {
    if (entries.slice(span.start, span.end + 1).some((e) => e.statedCalories != null)) continue;
    const first = entries[span.start];
    if (isMeasuredUnit(first.unit) && first.servings !== 1) continue;
    const run = entries.slice(span.start, span.end + 1);
    resolved[span.start] = { ...resolveSavedMeal(entries[span.start], span.meal), consumes: run };
    for (let k = span.start + 1; k <= span.end; k += 1) consumed.add(k);
  }

  for (let i = 0; i < entries.length; i += 1) {
    if (resolved[i] || consumed.has(i)) continue;
    const entry = entries[i];

    // Before history, because history cannot tell his saved "Homemade
    // Quesadilla" meal from any old row named "Quesadillas": it strips the
    // qualifier that is the whole difference, and it never reads meals.
    // A weight is not a count: "6 oz homemade quesadilla" is not six of them.
    // A saved meal has no weight to convert against, so it is left to the
    // estimate, which is told the amount. A bare "a cup of" still means one.
    const weighed = isMeasuredUnit(entry.unit) && entry.servings !== 1;
    const savedMatch = matchSavedItem(entry, savedItems);
    if (savedMatch?.kind === 'meal' && !weighed) {
      resolved[i] = resolveSavedMeal(entry, savedMatch.meal, savedMatch.portion);
      continue;
    }
    const savedServings = savedMatch?.kind === 'food'
      ? servingsForAmount(entry, savedMatch.food) ?? (weighed ? null : entry.servings)
      : null;
    if (savedServings != null) {
      const food = savedMatch.food;
      resolved[i] = {
        entry,
        source: 'saved-food',
        // Unlike a history row, a food he named himself is one unit, so
        // "2 homemade tamales" really is two servings of it. This is the case
        // the matcher's eligibility rule exists to make safe.
        servingsOverride: savedServings,
        name: food.name,
        nutrition: food.nutrition || {},
        serving: food.serving,
        foodSource: food.source,
        foodId: String(food._id),
        spread: null
      };
      continue;
    }

    const history = await findInHistory(userId, entryKey(entry), { amountStated: hasStatedAmount(entry) });
    if (history) {
      resolved[i] = {
        entry,
        source: 'history',
        needsReview: !(await isAccepted(history.food, userId)),
        // Matched on `entryKey`, which carries the quantity — so the stored
        // row IS the full amount already, exactly as the estimate that minted
        // it was. Multiplying by the quantity a second time is the same
        // double-count that turned one plate of nachos into 13,200 calories.
        servingsOverride: 1,
        name: history.food.name,
        nutrition: history.food.nutrition || {},
        serving: history.food.serving,
        foodSource: history.food.source,
        foodId: String(history.food._id),
        spread: null
      };
      continue;
    }

    if (detectBrand(entry.description)) {
      const branded = await findInCatalog(entry, userId);
      // Published facts are per serving, so a weight or a count is converted to
      // servings; one that can't be is estimated, by a model told the amount.
      const servings = branded ? servingsOfBranded(entry, branded) : null;
      if (servings != null) {
        resolved[i] = {
          entry,
          source: 'catalog',
          servingsOverride: servings,
          name: branded.name,
          nutrition: branded.nutrition || {},
          serving: branded.serving,
          foodSource: branded.source,
          foodId: branded.id || branded._id || null,
          brand: branded.brand,
          barcode: branded.barcode,
          sourceId: branded.source_id,
          spread: null
        };
        continue;
      }
    }

    needsEstimate.push(i);
  }

  if (needsEstimate.length > 0) {
    const estimate = await aiFoodService.estimateDishes(
      needsEstimate.map((i) => entries[i]),
      { userId }
    );

    if (estimate.ok) {
      for (const dish of estimate.dishes) {
        const target = needsEstimate[dish.index];
        if (target == null) continue;
        const spread =
          dish.lowCalories != null && dish.highCalories != null
            ? Math.max(0, dish.highCalories - dish.lowCalories)
            : null;

        resolved[target] = {
          entry: entries[target],
          source: 'estimate',
          // The model was asked for the TOTAL for the described amount, so this
          // is already twelve nachos' worth. Multiplying by twelve again is how
          // one plate became 13,800 calories in testing.
          servingsOverride: 1,
          name: estimateName(entries[target], dish.name),
          nutrition: dish.nutrition,
          // A weight he stated is the row's serving, so a later search can
          // convert against it.
          serving: isMeasuredUnit(entries[target].unit) && entries[target].servings >= 0.1
            ? { size: entries[target].servings, unit: entries[target].unit }
            : { size: 1, unit: dish.servingDescription || 'serving' },
          foodId: null,
          spread,
          // Carried so the one question we are allowed to ask can offer real
          // numbers. "Was it bigger or smaller?" is not answerable; "400 or
          // 1,200?" is one tap.
          lowCalories: dish.lowCalories ?? null,
          highCalories: dish.highCalories ?? null,
          provenance: estimate.provenance
        };
      }
    }
  }

  return resolved.filter(Boolean);
}

/**
 * Second-guess the estimates, after they are already logged.
 *
 * Runs detached from the request: Chef sees his food logged immediately and
 * this catches up behind him. Reviewed: entries that were ESTIMATED, and
 * repeats of an estimate nobody has accepted (`isAccepted`). Any other history
 * hit is a number he let stand and a catalog hit is published fact, and
 * spending a model call to doubt either would be worse than useless.
 *
 * When the judge disagrees materially it REWRITES the entry rather than
 * flagging it, and says so in `notes`. A flag would be work handed back to
 * him; his whole requirement is not having to think about this. The food the
 * estimate was filed as is corrected with it, so the next time starts there.
 *
 * @param {object[]} logged rows from `logDescription`
 * @param {{userId: string, date: any}} options
 * @returns {Promise<{reviewed: number, corrected: number}>}
 */
export async function reviewLoggedEntries(logged, { userId, date } = {}) {
  const estimates = (logged || []).filter((row) => (row.source === 'estimate' || row.beingChecked) && row.logId);
  if (estimates.length === 0) return { reviewed: 0, corrected: 0 };

  // What each row said when the judge was asked, taken BEFORE the judge is
  // awaited. The judge takes seconds; in that time she may answer the portion
  // question or edit the entry (`adjustLogCalories` → the gateway's
  // `updateFoodLog`, which rewrites `nutrition`). If the row no longer says
  // this, a person has decided, and the judge's opinion is about a number
  // that is gone. It must not rescale her answer.
  const startedFrom = estimates.map((row) => ({
    calories: Number(row.nutrition?.calories_per_serving),
    servings: Number(row.loggedServings ?? row.servings)
  }));

  const verdicts = await aiFoodService.judgeEntries(
    estimates.map((row) => ({
      name: row.name,
      servings: row.servings,
      calories: row.calories,
      nutrition: row.nutrition || {}
    })),
    { userId }
  );
  if (!verdicts.ok) return { reviewed: 0, corrected: 0 };

  let corrected = 0;

  for (const verdict of verdicts.verdicts) {
    const row = estimates[verdict.index];
    if (!row || verdict.reasonable || !verdict.betterCalories) continue;

    const was = Number(row.calories) || 0;
    if (was <= 0) continue;
    const drift = Math.abs(verdict.betterCalories - was) / was;
    if (drift <= JUDGE_MATERIAL_RATIO) continue;

    try {
      const log = await FoodLog.findOne({ _id: row.logId, user_id: userId });
      if (!log) continue;

      const before = startedFrom[verdict.index];
      const nowCalories = Number(log.nutrition?.calories_per_serving);
      const nowServings = Number(log.servings);
      const changed =
        (Number.isFinite(before.calories) && nowCalories !== before.calories) ||
        (Number.isFinite(before.servings) && Number.isFinite(nowServings) && nowServings !== before.servings);
      if (changed) {
        logger.info({
          logId: row.logId, name: row.name, judged: before.calories, now: nowCalories
        }, 'Judge correction skipped — the entry was already adjusted by the person');
        continue;
      }

      // Scale the macros by the same factor. If the total was twice what it
      // should be, the macros were too — and leaving them would fail the very
      // rails that let this entry through.
      const factor = verdict.betterCalories / was;
      const n = log.nutrition || {};
      log.nutrition = {
        ...n,
        calories_per_serving: Math.round((Number(n.calories_per_serving) || 0) * factor),
        protein_grams: Math.round(((Number(n.protein_grams) || 0) * factor) * 10) / 10,
        carbs_grams: Math.round(((Number(n.carbs_grams) || 0) * factor) * 10) / 10,
        fat_grams: Math.round(((Number(n.fat_grams) || 0) * factor) * 10) / 10,
        // Unknown stays unknown; half of "we don't know" is not 0.
        fiber_grams: n.fiber_grams == null ? null : Math.round(Number(n.fiber_grams) * factor * 10) / 10,
        sugar_grams: n.sugar_grams == null ? null : Math.round(Number(n.sugar_grams) * factor * 10) / 10,
        sodium_mg: n.sodium_mg == null ? null : Math.round(Number(n.sodium_mg) * factor)
      };
      const note = `Adjusted ${was} → ${verdict.betterCalories} cal on review${verdict.why ? `: ${verdict.why}` : ''}`;
      log.notes = log.notes ? `${log.notes} · ${note}`.slice(0, 500) : note.slice(0, 500);
      await log.save();
      corrected += 1;

      // Only while the food still says what was judged: a number a person has
      // given it since is not the judge's to change.
      await FoodItem.updateOne(
        {
          _id: log.food_item_id,
          user_id: userId,
          source: 'ai',
          'nutrition.calories_per_serving': before.calories
        },
        { $set: { nutrition: foodCorrections.plainNutrition(log.nutrition) }, $push: { corrected_from: before.calories } }
      );

      logger.info({
        logId: row.logId, name: row.name, was, now: verdict.betterCalories, why: verdict.why
      }, 'Judge corrected a logged estimate');

    } catch (error) {
      logger.warn({ err: error, logId: row.logId }, 'Could not apply judge correction');
    }
  }

  if (corrected > 0 && date) {
    await DailySummary.updateFromLogs(userId, date);
  }

  return { reviewed: estimates.length, corrected };
}

/**
 * Is this entry's number a guess? Yes when the model made it up just now, and
 * yes again when the food it reuses was minted from an earlier guess: a guess
 * does not become a fact by being logged twice.
 */
const isEstimated = (resolution) =>
  resolution.source === 'estimate' || resolution.foodSource === 'ai';

/**
 * A row id of ours. Not `isValidObjectId`: any twelve characters pass that,
 * and "usda_1234567" is twelve, so it cast to the id of a food nobody has.
 */
const ROW_ID = /^[0-9a-f]{24}$/i;

/** Mint (or reuse) the catalog row this log points at. */
async function ensureFoodItem(resolution, userId) {
  const { corrects } = resolution;
  if (corrects) {
    await FoodItem.updateOne(
      { _id: corrects._id, user_id: userId, source: 'ai' },
      {
        $set: { nutrition: resolution.nutrition, source: 'custom' },
        $push: { corrected_from: foodCorrections.perServing(corrects.nutrition) }
      }
    );
  }
  if (resolution.foodId && (resolution.source !== 'catalog' || ROW_ID.test(resolution.foodId))) return resolution.foodId;

  // Found only in an outside catalog, so its id ("usda_123") is that catalog's
  // and an entry can't point at it. Its row here is the shared one.
  if (resolution.source === 'catalog') {
    const row = await FoodItem.findOrCreate({
      name: resolution.name,
      brand: resolution.brand,
      barcode: resolution.barcode || undefined,
      source: resolution.foodSource,
      source_id: resolution.sourceId,
      nutrition: resolution.nutrition,
      serving: resolution.serving
    });
    // The lookup doesn't know who is asking; someone's private food by that
    // name isn't his to log, so he gets his own.
    if (!row.user_id || row.user_id === userId) return String(row._id);
  }

  const created = await FoodItem.create({
    name: resolution.name,
    user_id: userId,
    // 'ai' for a food whose numbers were invented; 'custom' says a person
    // made it, and until 2026-12 every estimate claimed that.
    source: resolution.source === 'estimate' ? 'ai' : 'custom',
    nutrition: resolution.nutrition,
    serving: {
      size: Number(resolution.serving?.size) || 1,
      unit: resolution.serving?.unit || 'serving'
    }
  });
  return String(created._id);
}

/**
 * Write a saved meal as its component foods — the same shape the gateway's
 * `logMeal` writes when he logs the meal from the meals screen: one FoodLog
 * per component, pointing at the component's own food row, at its servings,
 * with its own nutrition, captioned "Added from meal: <name>".
 *
 * Differences from `logMeal`, each on purpose:
 *   - the meal type is the one this description resolved (stated, or guessed
 *     from the hour) like every other described entry, not the meal's saved
 *     type — he is telling us when he ate it;
 *   - every component still goes through the rails, so one corrupt saved food
 *     cannot write nonsense just because it arrived inside a meal;
 *   - a component that is gone, rejected, or fails to write is SKIPPED BY
 *     NAME. `logMeal` drops a dangling component with a bare `continue`;
 *     here that would be a partial meal reported as a whole one.
 *
 * Numbers are never re-estimated and no model is asked anything: this is his
 * food, as he saved it.
 */
async function writeSavedMeal(resolution, { userId, date, entryIndex, entryIndexes = null, rowId = () => ({}) }) {
  const logged = [];
  const skipped = [];
  let repeated = false;
  // What makes these rows one meal, as in the gateway's `logMeal`.
  const mealLogId = randomUUID();
  const mealName = resolution.savedMeal.name;
  const from = (name) => `${name || 'an item'} (from ${mealName})`;
  // Carried on every row, logged or skipped, so a span's later entries are
  // accounted for even if only one component makes it into the log.
  const covers = entryIndexes ? { entryIndexes } : {};

  if (resolution.components.length === 0 && resolution.missing.length === 0) {
    skipped.push({ name: mealName, reason: 'saved-meal-empty', entryIndex, ...covers });
    return { logged, skipped, repeated };
  }

  for (let i = 0; i < resolution.missing.length; i += 1) {
    skipped.push({ name: from(null), reason: 'missing-from-saved-meal', entryIndex, ...covers });
  }

  for (const [place, component] of resolution.components.entries()) {
    const rails = checkEntry({
      name: component.name,
      servings: component.servings,
      nutrition: component.nutrition,
      serving: component.serving
    });
    if (rails.severity === 'reject') {
      logger.warn({ name: component.name, meal: mealName, flags: rails.flags }, 'Saved-meal component rejected by sanity rails');
      skipped.push({ name: from(component.name), reason: rails.flags[0] || 'failed-sanity-check', entryIndex, ...covers });
      continue;
    }

    // His saved row is written as it is. The rails may have a correction to
    // offer, but "correcting" a food he entered by hand would quietly
    // overrule him; a reject is the only thing allowed to stop it.
    const nutrition = component.nutrition;

    try {
      // Theirs to read only through this meal: log their own copy of it.
      const copy = component.copyOf
        && await copyFood(FoodItem, userId, component.copyOf.food, component.copyOf.nutrition);
      const foodId = String(copy ? copy._id : component.foodId);
      const log = await new FoodLog({
        user_id: userId,
        food_item_id: foodId,
        log_date: date,
        meal_type: resolution.entry.mealType,
        servings: component.servings,
        notes: savedMealNote(mealName),
        ...(component.foodSource === 'ai' ? { estimated: true } : {}),
        ...rowId(entryIndexes || [entryIndex], place),
        meal_log_id: mealLogId,
        nutrition
      }).save();

      logged.push({
        logId: String(log._id),
        foodId,
        name: component.name,
        servings: component.servings,
        loggedServings: component.servings,
        mealType: resolution.entry.mealType,
        calories: rails.totals.calories,
        nutrition,
        source: 'saved-meal',
        estimated: component.foodSource === 'ai',
        savedMeal: resolution.savedMeal,
        mealLogId,
        flags: rails.flags,
        needsJudge: false,
        entryIndex,
        ...covers
      });
    } catch (error) {
      if (foodLogShared.isRepeatedWrite(error)) { repeated = true; continue; }
      logger.error({ err: error, name: component.name, meal: mealName }, 'Failed to write saved-meal component');
      skipped.push({ name: from(component.name), reason: 'write-failed', entryIndex, ...covers });
    }
  }

  return { logged, skipped, repeated };
}

/**
 * Which part of the description a row came from, kept in its `client_id`:
 * `<key>:<entry>[+<entry>…]:<component>`. The key makes a repeat of the request
 * findable for good; the rest is what lets the answer be rebuilt.
 */
const rowIdsFor = (clientId) => (entryIndexes, place = 0) => (
  clientId ? { client_id: foodLogShared.clientRowId(clientId, `${entryIndexes.join('+')}:${place}`) } : {}
);

/** What the meal a row came from was called, from the caption it carries. */
const mealNameOf = (row) => (row.notes?.startsWith(savedMealNote(''))
  ? row.notes.slice(savedMealNote('').length).split(' · ')[0]
  : null);

/**
 * The answer to a description that was already logged under this id, or null
 * when none of it was. The route remembers an answer for ten minutes; this is
 * for the phone that comes back into signal tomorrow. Nothing is written, no
 * model is asked, and the background review is not run again.
 *
 * The rows are read as they stand, so anything changed since shows as changed.
 * A described food with no row, never logged or removed since, is in
 * `skipped`. Not stored, so not given back: why it was skipped, one food of a
 * saved meal that could not be logged, the portion questions, the rails'
 * flags, and where a number came from (`source` is 'saved-meal' or 'replayed').
 */
export async function replayDescription(text, { userId, hour, mealType, clientId } = {}) {
  if (!clientId) return null;
  const rows = await FoodLog.find({ user_id: userId, ...foodLogShared.clientRowsFilter(clientId) })
    .populate('food_item_id')
    .lean();
  if (!rows.length) return null;

  const parsed = parseMealDescription(text, { hour, mealType });
  const logged = rows
    .map((row) => {
      const [entries, place] = row.client_id.slice(clientId.length + 1).split(':');
      return { row, entryIndexes: entries.split('+').map(Number), place: Number(place) };
    })
    .sort((a, b) => a.entryIndexes[0] - b.entryIndexes[0] || a.place - b.place)
    .map(({ row, entryIndexes }) => {
      const food = row.food_item_id;
      const mealName = mealNameOf(row);
      const totals = foodLogShared.scaleLogNutrition(row.nutrition, null, row.servings);
      return {
        logId: String(row._id),
        foodId: food?._id ? String(food._id) : null,
        name: food?.name || 'that item',
        servings: (!mealName && parsed.entries[entryIndexes[0]]?.servings) || row.servings,
        loggedServings: row.servings,
        mealType: row.meal_type,
        calories: Math.round(totals.calories),
        nutrition: row.nutrition,
        source: mealName ? 'saved-meal' : 'replayed',
        estimated: row.estimated === true,
        ...(mealName ? { savedMeal: { id: null, name: mealName } } : {}),
        ...(row.meal_log_id ? { mealLogId: row.meal_log_id } : {}),
        flags: [],
        needsJudge: false,
        entryIndex: entryIndexes[0],
        ...(entryIndexes.length > 1 ? { entryIndexes } : {})
      };
    });

  const seen = new Set(logged.flatMap((row) => row.entryIndexes || [row.entryIndex]));
  const skipped = parsed.entries
    .map((entry, entryIndex) => ({ name: entryKey(entry) || 'that item', reason: 'not-in-log', entryIndex }))
    .filter((row) => !seen.has(row.entryIndex));

  // The first try may have died between writing the rows and this.
  const days = new Map(rows.map((row) => [new Date(row.log_date).toISOString().slice(0, 10), row.log_date]));
  for (const day of days.values()) await DailySummary.updateFromLogs(userId, day);

  return { logged, skipped, logIds: logged.map((row) => row.logId), questions: [], parsed, requested: parsed.entries.length };
}

/**
 * Is this estimate's range worth putting in front of a person?
 *
 * Both ends have to be real numbers, the low above zero, the high above the
 * low, and the logged value has to sit between them — otherwise the "range" is
 * the model padding rather than describing its own uncertainty.
 *
 * Models are bad at this. Asked for genuine uncertainty on 2026-09-16,
 * `allam-2-7b` returned 0-1000 for pancakes and 0-2400 for nachos: a lower
 * bound of zero, and an upper that is just twice the estimate. "Smaller, about
 * 0 cal" is not a choice, so an unusable range is treated as no opinion and
 * nothing is asked — the same as when a model declines to give a range at all.
 *
 * The spread must still be wide enough to move the day (plan §3.8).
 */
export function usableRange(resolution, loggedCalories) {
  const low = Number(resolution?.lowCalories);
  const high = Number(resolution?.highCalories);
  if (!Number.isFinite(low) || !Number.isFinite(high)) return false;
  if (low <= 0 || high <= low) return false;
  if (!Number.isFinite(loggedCalories) || loggedCalories < low || loggedCalories > high) return false;
  return (high - low) > QUESTION_SPREAD_CALORIES;
}

/**
 * The whole job: a sentence about food becomes rows in the log.
 *
 * @param {string} text
 * @param {{userId: string, date: string, hour?: number, mealType?: string, clientId?: string}} options
 *        `mealType` is the meal the person already chose, when they chose one.
 *        `clientId` is the phone's id for this request; see `replayDescription`.
 */
export async function logDescription(text, { userId, date, hour, mealType, clientId, ...options } = {}) {
  const rowId = rowIdsFor(clientId);
  let repeated = false;
  const parsed = parseMealDescription(text, { hour, mealType });
  if (parsed.entries.length === 0) {
    return { logged: [], skipped: [], logIds: [], questions: [], parsed, requested: 0 };
  }

  const resolutions = await resolveEntries(parsed.entries, { userId });

  // `resolveEntries` returns `resolved.filter(Boolean)` — every entry it could
  // not identify is simply absent from that array. An entry reaches that state
  // by missing history, missing the catalog, and then getting an AI estimate
  // that declined, timed out or returned unparseable JSON. `estimateDishes`
  // reports all three as a clean `{ ok: false }` rather than throwing, so this
  // is ordinary traffic, not a rare crash.
  //
  // Those entries used to vanish completely: not logged, not skipped, not
  // counted anywhere, while the route answered 200 `{success: true}`. Describe
  // "chicken sandwich, kombucha, diet coke", have the kombucha estimate time
  // out, and you were told everything worked — on the app's primary logging
  // path. The response carried no original-entry count either, so the frontend
  // could not have detected the loss even in principle.
  //
  // Recovered by difference: each resolution carries its source `entry` by
  // reference, so anything parsed but not resolved is a silent drop. They go
  // into `skipped`, which callers already render, rather than into a new field
  // nothing reads.
  const resolvedEntries = new Set(resolutions.flatMap((r) => r.consumes || [r.entry]));
  const unresolved = parsed.entries.filter((entry) => !resolvedEntries.has(entry));

  // Every logged and skipped row says which described entry it answers. One
  // entry is usually one row, but a saved meal is one entry and several rows,
  // so `logged.length + skipped.length === requested` stops being the check
  // the moment he names one. The check that survives is per entry: every
  // index from 0 to requested-1 appears on at least one row — in its
  // `entryIndex`, or in `entryIndexes` when a saved meal's name spanned
  // several entries ("fat boy's burger and fries" is entries 0 AND 1).
  const indexOf = (entry) => parsed.entries.indexOf(entry);

  const logged = [];
  const skipped = unresolved.map((entry) => ({
    name: entryKey(entry) || entry.description || 'that item',
    reason: 'could-not-identify',
    entryIndex: indexOf(entry)
  }));
  const logIds = [];
  const questions = [];

  for (const resolution of resolutions) {
    if (resolution.source === 'saved-meal') {
      const rows = await writeSavedMeal(resolution, {
        userId,
        date,
        entryIndex: indexOf(resolution.entry),
        entryIndexes: resolution.consumes ? resolution.consumes.map(indexOf) : null,
        rowId
      });
      repeated = repeated || rows.repeated;
      logged.push(...rows.logged);
      skipped.push(...rows.skipped);
      logIds.push(...rows.logged.map((row) => row.logId));
      continue;
    }

    const servings = resolution.servingsOverride ?? resolution.entry.servings;
    const candidate = {
      name: resolution.name,
      servings,
      unit: resolution.entry.unit,
      nutrition: resolution.nutrition,
      serving: resolution.serving
    };

    const rails = checkEntry(candidate);
    if (rails.severity === 'reject') {
      logger.warn({ name: resolution.name, flags: rails.flags }, 'Entry rejected by sanity rails');
      skipped.push({
        name: resolution.name,
        reason: rails.flags[0] || 'failed-sanity-check',
        entryIndex: indexOf(resolution.entry)
      });
      continue;
    }

    const nutrition = rails.corrected ? rails.corrected.nutrition : resolution.nutrition;

    try {
      const foodItemId = await ensureFoodItem({ ...resolution, nutrition }, userId);
      const log = await new FoodLog({
        user_id: userId,
        food_item_id: foodItemId,
        log_date: date,
        meal_type: resolution.entry.mealType,
        servings,
        // Left off, the entry makes no claim either way; `false` is a number
        // a person gave.
        ...(isEstimated(resolution) ? { estimated: true } : {}),
        ...(resolution.source === 'stated' ? { estimated: false } : {}),
        ...rowId([indexOf(resolution.entry)]),
        nutrition
      }).save();

      logIds.push(String(log._id));
      logged.push({
        logId: String(log._id),
        foodId: String(foodItemId),
        name: resolution.name,
        servings: resolution.entry.servings,
        loggedServings: servings,
        mealType: resolution.entry.mealType,
        calories: rails.totals.calories,
        nutrition,
        source: resolution.source,
        estimated: isEstimated(resolution),
        ...(resolution.needsReview ? { beingChecked: true } : {}),
        flags: rails.flags,
        needsJudge: rails.severity === 'suspect',
        entryIndex: indexOf(resolution.entry)
      });

      // Worth one question only when the answer moves the day AND the range
      // is one a person could actually pick from.
      //
      // Models are bad at this. Asked for genuine uncertainty, `allam-2-7b`
      // returned 0–1000 for pancakes and 0–2400 for nachos on 2026-09-16:
      // a lower bound of zero, and an upper that is just twice the estimate.
      // "Smaller · ~0 cal" is not a choice, so an unusable range is treated as
      // no opinion and nothing is asked — the estimate stands, which is the
      // behaviour when a model declines to express a range at all.
      if (usableRange(resolution, rails.totals.calories)) {
        questions.push({
          logId: String(log._id),
          name: resolution.name,
          spread: resolution.spread,
          low: resolution.lowCalories ?? null,
          high: resolution.highCalories ?? null,
          logged: rails.totals.calories
        });
      }

    } catch (error) {
      if (foodLogShared.isRepeatedWrite(error)) { repeated = true; continue; }
      logger.error({ err: error, name: resolution.name }, 'Failed to write described log');
      skipped.push({ name: resolution.name, reason: 'write-failed', entryIndex: indexOf(resolution.entry) });
    }
  }

  // Another copy of this same request got there first. What is in the log is
  // the answer, not this copy's half of it.
  if (repeated) {
    const first = await replayDescription(text, { userId, hour, mealType, clientId });
    if (first) return first;
  }

  if (logIds.length > 0) {
    await DailySummary.updateFromLogs(userId, date);
  }

  logger.info({
    userId,
    // What someone ate is theirs; the log gets its size.
    textLength: parsed.normalized.length,
    entries: parsed.entries.length,
    logged: logged.length,
    skipped: skipped.length,
    unresolved: unresolved.length,
    sources: [...new Set(logged.map((l) => l.source))]
  }, 'Described meal logged');

  // Detached on purpose: the response returns now, and the judge catches up.
  // Never awaited, and never allowed to reject into the request path.
  if (!options.skipReview) {
    reviewLoggedEntries(logged, { userId, date })
      .catch((error) => logger.warn({ err: error }, 'Background review failed'));
  }

  // `requested` is the count the user actually described. Every entry is now
  // accounted for — each index below `requested` is the `entryIndex` (or in
  // the `entryIndexes`) of at least one logged or skipped row — so a caller can assert that rather than
  // trust it. Without a saved meal in the text that is still exactly
  // `logged.length + skipped.length === requested`.
  return { logged, skipped, logIds, questions, parsed, requested: parsed.entries.length };
}

export default {
  logDescription,
  replayDescription,
  usableRange,
  resolveEntries,
  loadSavedItems,
  reviewLoggedEntries,
  findInHistory,
  detectBrand,
  entryKey,
  QUESTION_SPREAD_CALORIES,
  JUDGE_MATERIAL_RATIO
};

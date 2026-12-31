/**
 * Unified Food Service
 *
 * Single entry point for all food lookups with smart routing:
 *
 * NEW ARCHITECTURE (Phase 2):
 * 1. Classify input (branded vs generic vs composite)
 * 2. Route to appropriate data source based on classification
 * 3. Only use AI estimation as last resort
 *
 * Priority by type:
 * - Branded: FatSecret → Local DB → OpenFoodFacts
 * - Generic: USDA → Local DB → OpenFoodFacts
 * - Composite: Split items and recurse
 * - Unknown: Search all APIs → AI fallback
 *
 * Follows DRY and KISS principles.
 */

import axios from 'axios';
import logger from '../config/logger.js';
import FoodItem from '../models/FoodItem.js';
import FoodLog from '../models/FoodLog.js';
import Meal from '../models/Meal.js';
import { householdMemberIds, mealSharers } from './householdAccess.js';
import foodCopiesModule from '@geeksuite/schemas/fitnessgeek/foodCopies';
import mealModule from '@geeksuite/schemas/fitnessgeek/meal';
import UserSettings from '../models/UserSettings.js';
import aiFoodService from './aiFoodService.js';
import fatSecretService from './fatSecretService.js';
import foodApiService from './foodApiService.js';
import aiClassificationCacheService from './aiClassificationCacheService.js';
import unitConversion from './unitConversion.js';
import cacheService from './cacheService.js';
import { createBreaker } from '../lib/breakers.js';
import { foodCatalogVisibilityFilter } from '@geeksuite/schemas/fitnessgeek/foodItem';
import foodCorrections from '@geeksuite/schemas/fitnessgeek/foodCorrections';
import {
  parseFoodQuery,
  parseFragment,
  itemIsGroundedInQuery,
  normalizeQuery,
  tokenize,
  isMeasuredUnit,
  hasStatedAmount,
  amountWords,
  servingsForAmount
} from './foodQueryParser.js';
import { rankFoodResults, isConfidentMatch } from './foodRanker.js';
import { normalizeOpenFoodFactsNutrition } from './openFoodFactsNutrition.js';

const { standInsFor } = foodCopiesModule;
const { mealNameKey } = mealModule;

/**
 * Confidence levels for food lookup results
 * Higher = more reliable match
 */
const CONFIDENCE = {
  VERIFIED: 100,    // Exact barcode match from trusted source
  HIGH: 80,         // Exact name match from USDA/FatSecret
  MEDIUM: 60,       // Good partial match
  LOW: 40,          // Fuzzy match or less trusted source
  ESTIMATED: 20     // AI estimation (fallback)
};

/**
 * Below this many letters, the deep search stays local: no catalog APIs, no
 * model. Heather types word by word and every pause fired the deep search, so
 * "Ha" went to five upstreams and an AI estimate and came back with a food
 * called "Ha" (REVIEW_2026-10 §2). Two letters is a prefix, not a question.
 */
const MIN_DEEP_QUERY_LETTERS = 3;

/** How many saved meals suggest may put above the foods. */
const SUGGEST_MEAL_LIMIT = 3;

// The same 'openfoodfacts' breaker foodApiService uses (the registry is
// shared by name), so the barcode lookup fails fast with the search when
// OpenFoodFacts is down.
const openFoodFactsBreaker = createBreaker('openfoodfacts', (task) => task());

/**
 * "We could not look" is not "there is no such product". A barcode lookup
 * that failed (Mongo unreachable, OpenFoodFacts down or slow) used to answer
 * `null`, which the route sent as an empty result and the scanner read as
 * "that barcode isn't in the food databases". It is thrown instead, marked so
 * the route can say so in words.
 */
function barcodeLookupFailed(cause) {
  const err = new Error('Barcode lookup failed');
  err.code = 'BARCODE_LOOKUP_FAILED';
  err.cause = cause;
  return err;
}

/** The caption a log row written from a saved meal carries (see describeAndLogService). */
const MEAL_NOTE_PREFIX = 'Added from meal: ';

/** How many of the user's own foods to hold in the personal index. */
const PERSONAL_INDEX_LIMIT = Number.parseInt(process.env.PERSONAL_INDEX_LIMIT || '200', 10);

/**
 * How long `fetchCandidates` waits on any ONE leg before moving on without it.
 *
 * WHY THIS EXISTS — read before changing the number
 * ---------------------------------------------------
 * `fetchCandidates` fans four independent lookups out with `Promise.allSettled`,
 * which by definition waits for the slowest one. Under normal operation every
 * leg answers in well under a second (measured live, 2026-09-19: full search
 * including real network calls to FatSecret/USDA/OpenFoodFacts
 * ran 0.6–2.4s end to end). But each leg's OWN worst case is much larger and
 * is not, and should not be, this file's problem to fix:
 *   - `searchLocalDB` (Mongo): `serverSelectionTimeoutMS: 5000` is set in
 *     `config/database.js`. A `find()` issued while the driver cannot select a
 *     server pays that in full; confirmed live against a black-holed host
 *     (2026-09-19): a single stalled attempt takes ~5000ms, and the ~10s
 *     figure measured against production that night is consistent with two
 *     such stalls back to back (an initial attempt plus the driver's default
 *     one-time read retry) — a connectivity hiccup, not a slow query. The text
 *     index this function relies on (`{name:'text', brand:'text'}`,
 *     `packages/schemas/fitnessgeek/foodItem.js`) is confirmed present and
 *     confirmed to be what Mongo's planner actually uses
 *     (`planSummary: "IXSCAN {_fts:'text', _ftsx:1}"`, mongod's own slow-query
 *     log) — the index is not the problem, and this constant is not a
 *     substitute for one being missing.
 *   - `fatSecretService` and `foodApiService` are behind opossum breakers
 *     with a 6s timeout each (`lib/breakers.js`; FatSecret's was added
 *     2026-11-27, before that it was a bare 10s axios timeout). 6s is still
 *     above this deadline, so a slow upstream can outlast it until its
 *     breaker opens.
 *
 * So this is a CEILING on the fan-out, not a fix for any one leg: whichever
 * leg hasn't answered by the deadline is treated exactly like a leg that
 * already failed — `fetchCandidates` already tolerates that today (a
 * rejected/empty leg just contributes no candidates; see `foodRanker.js`,
 * which scores whatever candidate set it's handed and has no "all four
 * sources must answer" assumption). The slow call itself is NOT cancelled —
 * it keeps running in the background so its own `cacheService.wrap` (7-day
 * Redis TTL on every one of the three external services) still warms the
 * cache for the next person who asks, even though this request didn't wait
 * for it.
 *
 * 5000ms was picked to match the deliberate 5s "fail fast" contract already
 * expressed by `serverSelectionTimeoutMS` in `config/database.js`, and sits
 * comfortably above every normal-path timing measured live (see above) —
 * it should never fire for a healthy request.
 */
const FETCH_LEG_DEADLINE_MS = Number.parseInt(process.env.FOOD_SEARCH_LEG_DEADLINE_MS || '5000', 10);

/**
 * Race `promise` against a `ms` timer. If the timer wins, resolve to
 * `fallback` — the original promise is left running (not cancelled, Promises
 * can't be) so its side effects (notably, upstream services' own Redis
 * caching) still land. A `.catch` is attached to the original so a rejection
 * that arrives after the deadline doesn't surface as an unhandled rejection.
 *
 * @param {Promise<any>} promise
 * @param {number} ms
 * @param {any} fallback
 * @param {string} label - for the timeout log line, so a slow leg is visible
 *   in production without needing to reproduce it.
 * @returns {Promise<any>}
 */
function withDeadline(promise, ms, fallback, label) {
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => {
      logger.warn({ label, ms }, 'Food search leg missed its deadline — continuing without it');
      resolve(fallback);
    }, ms);
  });

  // However this resolves, the original promise's own errors are ours to
  // swallow once we've stopped waiting on it — it is still running for its
  // caching side effects, not for its return value.
  promise.catch(() => {});

  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** A person's corrected foods, when they have none or the lookup failed. */
const NO_CORRECTIONS = Object.freeze({ versions: new Map(), byKey: new Map() });

class UnifiedFoodService {
  constructor() {
    this.usdaApiKey = process.env.USDA_API_KEY;
    this.openFoodFactsBaseUrl = 'https://world.openfoodfacts.org';
  }

  // ============================================
  // MAIN SEARCH METHOD
  // ============================================

  /**
   * Smart search that routes to the best source based on AI classification
   * @param {string} query - Search query or natural language description
   * @param {Object} options - Search options
   * @returns {Promise<Array>} Array of food items
   */
  async search(query, options) {
    options = options || {};
    const limit = options.limit || 25;
    const includeAI = options.includeAI !== false;
    const userId = options.userId || null;

    const parsed = parseFoodQuery(query);
    if (parsed.fragments.length === 0) {
      return [];
    }

    try {
      const personal = await this.getPersonalIndex(userId);

      // ── A prefix, not a question: her own catalog only ───────────────
      if (this.isTooShortForDeepSearch(parsed.normalized)) {
        const [fragment] = parsed.fragments;
        const [local, corrections] = await Promise.all([
          this.searchLocalDB(fragment.searchText, limit * 3, userId),
          this.getCorrections(userId)
        ]);
        return this.withRequestedServings(
          rankFoodResults(this.withCorrections(local, corrections), fragment, { personal, limit }),
          fragment
        );
      }

      // ── The person separated their foods themselves ──────────────────
      if (parsed.explicitlySeparated) {
        return this.searchSeparatedFragments(parsed.fragments, { limit, personal, includeAI, userId });
      }

      // ── One dish. Search the whole phrase, as written ────────────────
      const [fragment] = parsed.fragments;
      const candidates = await this.fetchCandidates(fragment.searchText, limit, userId);
      const ranked = rankFoodResults(candidates, fragment, { personal, limit });

      logger.info({
        query: parsed.normalized,
        dish: fragment.searchText,
        servings: fragment.servings,
        candidates: candidates.length,
        topScore: ranked[0]?.relevanceScore ?? null,
        topName: ranked[0]?.name ?? null
      }, 'Dish search');

      if (ranked.length > 0 && isConfidentMatch(ranked[0], fragment)) {
        return this.withRequestedServings(ranked, fragment);
      }

      // ── Nothing convincing. Only NOW may we consider ingredients ─────
      // and the person is told, rather than silently handed a different
      // question's answer. See DOCS/THE_FOOD_SEARCH_PLAN.md §1.0.
      const ingredients = includeAI
        ? await this.proposeIngredients(fragment, parsed.normalized, userId)
        : [];

      if (ingredients.length > 1) {
        logger.info({
          query: parsed.normalized,
          ingredients: ingredients.map((f) => f.searchText)
        }, 'Dish did not resolve — offering ingredients');

        const decomposed = await this.searchSeparatedFragments(ingredients, {
          limit,
          personal,
          includeAI,
          userId
        });
        return decomposed.map((item) => ({
          ...item,
          decomposedFrom: fragment.searchText
        }));
      }

      // Weak matches beat no matches — hand back what we have, in order.
      if (ranked.length > 0) {
        return this.withRequestedServings(ranked, fragment);
      }

      if (includeAI) {
        const estimated = await this.estimateWithAI(parsed.normalized, userId, limit);
        if (estimated.length > 0) return estimated;
      }

      return [];

    } catch (error) {
      logger.error({ query, err: error }, 'Unified search failed');
      return [];
    }
  }

  /**
   * The typeahead: the person's own catalog, ranked, with nothing on the wire
   * but Mongo.
   *
   * This is what the search box calls on every keystroke. It touches no
   * external API and no model, so it answers in milliseconds and can run
   * while someone is still typing — which is the whole difference between a
   * search box that feels alive and one you have to submit to.
   *
   * With no query it returns the starting shelf: favourites, then what they
   * logged recently, then their own custom foods. That is the empty state of
   * the box, and it is the answer most of the time.
   *
   * Every food row carries `kind: 'food'`. With `includeMeals`, the person's
   * saved meals whose names match come first, as `kind: 'meal'` rows (with no
   * query: the meals they logged most recently). The shape is the C6 contract
   * — see `toMealSuggestion`.
   *
   * @param {string} query
   * @param {{userId?: string, limit?: number, includeMeals?: boolean}} [options]
   * @returns {Promise<Array>}
   */
  async suggest(query, options = {}) {
    const limit = options.limit || 15;
    const userId = options.userId || null;
    const parsed = parseFoodQuery(query);

    try {
      const [personal, meals] = await Promise.all([
        this.getPersonalIndex(userId),
        options.includeMeals ? this.suggestMealsFor(query, parsed, userId) : []
      ]);
      const asFood = (rows) => rows.map((row) => ({ ...row, kind: 'food' }));

      // "300 calories" names no food, so there is nothing to offer for it.
      if (parsed.fragments.length === 0 && parsed.normalized) return meals;

      if (parsed.fragments.length === 0) {
        return [...meals, ...asFood(await this.startingShelf(userId, personal, limit))];
      }

      const [fragment] = parsed.fragments;
      const [candidates, corrections] = await Promise.all([
        this.searchLocalDB(fragment.searchText, limit * 3, userId),
        this.getCorrections(userId)
      ]);
      const ranked = rankFoodResults(this.withCorrections(candidates, corrections), fragment, { personal, limit });

      return [...meals, ...asFood(this.withRequestedServings(ranked, fragment))];

    } catch (error) {
      logger.warn({ err: error, query }, 'Suggest failed');
      return [];
    }
  }

  /**
   * As typed first, so "3 bean chili" is a name; then "half my usual
   * breakfast" is the meal with `requestedQuantity` 0.5, which a pick logs.
   */
  async suggestMealsFor(query, parsed, userId) {
    const meals = await this.suggestMeals(query, userId);
    const [part] = parsed.fragments;
    if (meals.length || parsed.fragments.length !== 1 || part.unit) return meals;
    const named = part.searchText.replace(/^(?:of |my |our |the |a |an )+/, '');
    if (!named || named === parsed.normalized) return meals;
    const found = await this.suggestMeals(named, userId);
    return part.servings === 1 ? found : found.map((meal) => ({ ...meal, requestedQuantity: part.servings }));
  }

  /**
   * Saved meals for the suggest list: whose names contain every word typed,
   * or — with no query — the ones logged most recently.
   *
   * Mongo only, on the `user_id` index: a person has tens of meals, not
   * thousands, so the name test is cheap once the owner narrows it. A failure
   * here costs the meals, never the foods.
   */
  async suggestMeals(query, userId) {
    if (!userId) return [];
    const words = normalizeQuery(query).split(' ').filter(Boolean);

    try {
      const filter = { user_id: userId, is_deleted: false };
      if (words.length > 0) {
        filter.$and = words.map((word) => ({
          name: new RegExp(`(^|[^\\p{L}\\p{N}])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'iu')
        }));
      }

      const find = (owner) => Meal.find({ ...filter, user_id: owner })
        .populate({ path: 'food_items.food_item_id', select: 'nutrition corrected_from serving user_id' })
        .sort({ updated_at: -1 })
        .limit(words.length > 0 ? SUGGEST_MEAL_LIMIT : 50)
        .lean();
      // Their own first, then what the household shares (householdAccess).
      const sharers = await mealSharers(userId);
      const [own, shared, ownNames] = await Promise.all([
        find(userId),
        sharers.size ? find({ $in: [...sharers.keys()] }) : [],
        sharers.size ? Meal.find({ user_id: userId, is_deleted: false }).select('name').lean() : []
      ]);
      // Yours wins: theirs is not offered beside one of the same name, whether
      // or not that one matched what was typed.
      const taken = new Set((ownNames || []).map((meal) => mealNameKey(meal.name)));
      let meals = [...(own || []), ...(shared || []).filter((meal) => !taken.has(mealNameKey(meal.name)))];
      if (!meals.length) return [];
      const suggestion = (meal, versions) => {
        const sharedBy = sharers.get(String(meal.user_id));
        return { ...this.toMealSuggestion(meal, versions), ...(sharedBy ? { shared_by: sharedBy } : {}) };
      };
      const { versions } = await this.getCorrections(userId);
      meals = await this.withCopies(meals, userId, versions);

      if (words.length > 0) return meals.slice(0, SUGGEST_MEAL_LIMIT).map((meal) => suggestion(meal, versions));

      // The starting shelf: meals by when they were last LOGGED. A log row
      // written from a meal is captioned with its name, so that caption is
      // the record of use.
      const recentNotes = await FoodLog.find({
        user_id: userId,
        notes: { $regex: `^${MEAL_NOTE_PREFIX}` }
      })
        .sort({ created_at: -1 })
        .limit(100)
        .select('notes')
        .lean();
      const order = [];
      for (const log of recentNotes || []) {
        const name = String(log.notes || '').slice(MEAL_NOTE_PREFIX.length).trim().toLowerCase();
        if (name && !order.includes(name)) order.push(name);
      }

      return meals
        .map((meal) => ({ meal, rank: order.indexOf(String(meal.name || '').toLowerCase()) }))
        .filter(({ rank }) => rank !== -1)
        .sort((a, b) => a.rank - b.rank)
        .slice(0, SUGGEST_MEAL_LIMIT)
        .map(({ meal }) => ({ ...suggestion(meal, versions), shelf: 'recent' }));

    } catch (error) {
      logger.warn({ err: error, userId }, 'Suggest meals failed');
      return [];
    }
  }

  /**
   * Meals whose unreadable foods the person has a copy of, at the numbers that
   * copy logs at, so the row says what logging it will write (foodCopies.js).
   */
  async withCopies(meals, userId, versions) {
    const foodsOf = (meal) => (meal.food_items || []).map((item) => item?.food_item_id).filter((food) => food?.user_id);
    const others = meals.flatMap(foodsOf).filter((food) => String(food.user_id) !== String(userId));
    if (!others.length) return meals;
    const readers = new Set((await householdMemberIds(userId)).map(String));
    const standIns = await standInsFor(FoodItem, userId, others.filter((food) => !readers.has(String(food.user_id))));
    if (!standIns.size) return meals;
    return meals.map((meal) => ({
      ...meal,
      food_items: meal.food_items.map((item) => {
        const copy = standIns.get(String(item?.food_item_id?._id));
        if (!copy) return item;
        const nutrition = foodCorrections.currentNutrition(copy, foodCorrections.mealItemNutrition(item, versions));
        return { servings: item.servings, food_item_id: { _id: copy._id, nutrition } };
      })
    }));
  }

  /**
   * One saved meal as a suggest row (contract C6). `nutrition` is the WHOLE
   * meal — every component at its saved servings — in the same keys a food
   * row uses, so a row renders its calories the same way either kind.
   */
  toMealSuggestion(meal, versions = NO_CORRECTIONS.versions) {
    const keys = ['calories_per_serving', 'protein_grams', 'carbs_grams', 'fat_grams', 'fiber_grams', 'sugar_grams', 'sodium_mg'];
    const totals = Object.fromEntries(keys.map((k) => [k, 0]));
    const items = meal.food_items || [];
    for (const item of items) {
      if (!item?.food_item_id?.nutrition) continue;
      const n = foodCorrections.mealItemNutrition(item, versions);
      const servings = Number(item.servings) > 0 ? Number(item.servings) : 1;
      for (const k of keys) totals[k] += (Number(n[k]) || 0) * servings;
    }
    for (const k of keys) {
      totals[k] = k === 'calories_per_serving' || k === 'sodium_mg'
        ? Math.round(totals[k])
        : Math.round(totals[k] * 10) / 10;
    }

    return {
      kind: 'meal',
      id: String(meal._id),
      name: meal.name,
      meal_type: meal.meal_type,
      food_count: items.length,
      nutrition: totals,
      source: 'meal'
    };
  }

  /**
   * Favourites, then recents, then their own foods — the box's empty state.
   */
  async startingShelf(userId, personal, limit) {
    if (!userId) return [];

    const ids = [
      ...personal.favorites,
      ...personal.recent.keys(),
      ...personal.custom
    ];
    if (ids.length === 0) return [];

    const unique = [...new Set(ids)].slice(0, limit * 2);
    const foods = await FoodItem.find({ _id: { $in: unique }, is_deleted: false }).lean();
    const byId = new Map(foods.map((f) => [String(f._id), f]));

    const out = [];
    const seen = new Set();
    for (const id of unique) {
      const doc = byId.get(String(id));
      if (!doc || seen.has(String(id))) continue;
      seen.add(String(id));
      out.push({
        ...this.transformToStandardFormat(doc, doc.source || 'local'),
        isFavorite: personal.favorites.has(String(id)),
        shelf: personal.favorites.has(String(id))
          ? 'favorite'
          : (personal.recent.has(String(id)) ? 'recent' : 'custom')
      });
    }
    return this.withCorrections(out, await this.getCorrections(userId)).slice(0, limit);
  }

  /**
   * The foods this person has corrected (foodCorrections.js), indexed the ways
   * a result can name one: its id, its upstream id, its barcode. Never throws;
   * without it the catalog's own numbers show.
   */
  async getCorrections(userId) {
    if (!userId) return NO_CORRECTIONS;
    try {
      const versions = await foodCorrections.versionsFor(FoodItem, userId);
      if (versions.size === 0) return NO_CORRECTIONS;
      const originals = await FoodItem.find({ _id: { $in: [...versions.keys()] } })
        .select('source source_id barcode')
        .lean();
      const byKey = new Map();
      for (const food of originals) {
        const version = versions.get(String(food._id));
        if (food.source_id) byKey.set(`${food.source}:${food.source_id}`, version);
        if (food.barcode) byKey.set(`barcode:${food.barcode}`, version);
      }
      return { versions, byKey };
    } catch (error) {
      logger.warn({ err: error, userId }, 'Could not load corrected foods');
      return NO_CORRECTIONS;
    }
  }

  /**
   * Put this person's corrected numbers on the results, and drop the private
   * version's own row where the food it corrects is already listed.
   */
  withCorrections(rows, { versions, byKey }) {
    if (versions.size === 0) return rows;
    const shown = new Set();
    const corrected = rows.map((row) => {
      const version = versions.get(String(row.id))
        || byKey.get(`${row.source}:${row.source_id}`)
        || (row.barcode ? byKey.get(`barcode:${row.barcode}`) : null);
      if (!version) return row;
      shown.add(String(version._id));
      return { ...row, nutrition: version.nutrition, serving: version.serving };
    });
    return corrected.filter((row) => !shown.has(String(row.id)));
  }

  /**
   * Search fragments the person separated themselves, in parallel, tagging
   * each result with the fragment it answers so the UI can group them.
   *
   * Sequential `await` in a `for` loop is what made a four-item query cost
   * four round trips; these are independent questions and go out together.
   */
  async searchSeparatedFragments(fragments, { limit, personal, includeAI, userId = null }) {
    void includeAI;
    const perFragment = Math.max(4, Math.ceil(limit / Math.max(1, fragments.length)));

    // `userId` reaches the local leg: without it, the ownership filter shows
    // only global rows, and her own foods vanished from "a and b" searches.
    const settled = await Promise.allSettled(
      fragments.map((fragment) => this.fetchCandidates(fragment.searchText, perFragment * 2, userId))
    );

    const out = [];
    fragments.forEach((fragment, index) => {
      const candidates = settled[index].status === 'fulfilled' ? settled[index].value : [];
      const ranked = rankFoodResults(candidates, fragment, { personal, limit: perFragment });
      for (const item of ranked) {
        out.push({
          ...item,
          compositeItem: fragment.searchText,
          compositeIndex: index,
          ...this.requestedServings(item, fragment)
        });
      }
    });

    logger.info({
      fragments: fragments.map((f) => f.searchText),
      count: out.length
    }, 'Separated fragment search');

    return out;
  }

  /** Carry the quantity the person typed onto every result. */
  withRequestedServings(results, fragment) {
    if (!fragment || (fragment.servings === 1 && !isMeasuredUnit(fragment.unit))) return results;
    return results.map((item) => ({ ...item, ...this.requestedServings(item, fragment) }));
  }

  /**
   * The typed amount as SERVINGS of this food, which is what a pick logs.
   *
   * A count is already that ("2 eggs"). A weight or a volume has to be
   * converted against the food's own serving; the typed number used to be
   * logged as it stood, so 150 g of rice was 150 servings. Where it can't be
   * converted the row is one serving and carries `amountToConfirm`, the
   * amount as typed, so the list asks instead of guessing.
   */
  requestedServings(item, fragment) {
    // A row describe-and-log filed as "6 oz chicken breast" is that amount.
    if (hasStatedAmount(fragment)) {
      const filedAs = tokenize(`${amountWords(fragment)} ${fragment.searchText}`).sort().join(' ');
      if (tokenize(item.name).sort().join(' ') === filedAs) {
        return { requestedQuantity: 1, requestedUnit: 'serving' };
      }
    }
    if (!isMeasuredUnit(fragment.unit)) {
      return { requestedQuantity: fragment.servings, requestedUnit: fragment.unit || 'serving' };
    }
    const servings = servingsForAmount(fragment, item);
    return servings == null
      ? { requestedQuantity: 1, requestedUnit: 'serving', amountToConfirm: amountWords(fragment) }
      : { requestedQuantity: servings, requestedUnit: 'serving' };
  }

  /**
   * Ask the model whether an unresolved dish is really several foods — the
   * ONLY place decomposition may originate, and it is gated twice:
   *
   *   1. it runs only after the whole-phrase search failed to convince, and
   *   2. every item it proposes must be built from words the person actually
   *      typed (`itemIsGroundedInQuery`).
   *
   * Guard 2 is what stops "4 chocolate chip pancakes homemade" from acquiring
   * a "pancake mix" that appears nowhere in the query.
   */
  async proposeIngredients(fragment, normalizedQuery, userId) {
    try {
      const classification = await this.classifyInput(userId || 'anonymous', fragment.searchText);
      const items = Array.isArray(classification?.items) ? classification.items : [];
      if (items.length < 2) return [];

      const grounded = [];
      const seen = new Set();
      for (const item of items) {
        const name = String(item?.name || '').trim();
        if (!name) continue;
        if (!itemIsGroundedInQuery(name, normalizedQuery)) {
          logger.warn({ item: name, query: normalizedQuery }, 'Dropped ungrounded classifier item');
          continue;
        }
        const parsedItem = parseFragment(name);
        if (!parsedItem) continue;
        const key = parsedItem.tokens.join(' ');
        if (seen.has(key)) continue;
        seen.add(key);
        if (Number(item?.quantity) > 0) parsedItem.servings = Number(item.quantity);
        grounded.push(parsedItem);
      }

      // One surviving item is the dish we already searched — not a split.
      return grounded.length > 1 ? grounded : [];

    } catch (error) {
      logger.warn({ err: error }, 'Ingredient proposal failed');
      return [];
    }
  }

  /** Last resort: let the model estimate a food nobody's catalog has. */
  async estimateWithAI(query, userId, limit) {
    try {
      const results = await this.parseWithAI(query, userId);
      return (results || [])
        .map((r) => ({ ...r, confidence: 'estimated' }))
        .slice(0, limit);
    } catch (error) {
      logger.error({ err: error }, 'AI estimation fallback failed');
      return [];
    }
  }

  /**
   * Every source, in parallel, deduplicated. Ranking happens once, centrally,
   * in `foodRanker` — no source gets to decide the order any more.
   */
  async fetchCandidates(searchText, limit, userId = null) {
    if (!searchText) return [];

    const fetchLimit = Math.min(Math.max(limit, 10) * 2, 40);

    // USDA and OpenFoodFacts go through `foodApiService`, which is Redis-cached
    // (7 days) and wrapped in the shared 'usda' / 'openfoodfacts' circuit
    // breakers. The old generic path called those two upstreams directly over
    // axios instead — no cache, no breaker — which is most of why a
    // multi-word search cost 3–5 seconds every single time.
    //
    // Each leg is additionally raced against FETCH_LEG_DEADLINE_MS (see its
    // comment above) so that ONE stuck leg — a Mongo server-selection stall,
    // an upstream taking its breaker's full 6s — can no longer force every
    // search to wait for the worst case. `Promise.allSettled` still runs
    // underneath: a leg that misses its deadline just contributes `[]` here,
    // exactly as a leg that outright failed already did before this change.
    const settled = await Promise.allSettled([
      withDeadline(this.searchLocalDB(searchText, fetchLimit, userId), FETCH_LEG_DEADLINE_MS, [], 'searchLocalDB'),
      withDeadline(fatSecretService.searchFoods(searchText, fetchLimit), FETCH_LEG_DEADLINE_MS, [], 'fatSecret'),
      withDeadline(foodApiService.searchFoods(searchText, fetchLimit), FETCH_LEG_DEADLINE_MS, [], 'foodApi'),
      withDeadline(this.getCorrections(userId), FETCH_LEG_DEADLINE_MS, NO_CORRECTIONS, 'corrections'),
    ]);

    const corrections = settled.at(-1).value || NO_CORRECTIONS;
    const [local, fatsecret, external] = settled.slice(0, 3).map((r) =>
      (r.status === 'fulfilled' && Array.isArray(r.value)) ? r.value : []
    );

    logger.debug({
      query: searchText,
      local: local.length,
      fatsecret: fatsecret.length,
      external: external.length
    }, 'Candidate fetch');

    return this.deduplicateResults(this.withCorrections([...local, ...fatsecret, ...external], corrections), fetchLimit);
  }

  /**
   * Classify input using AI (with caching)
   */
  async classifyInput(userId, input) {
    var self = this;
    void self;
    // The person is the classifier's cap bucket (`quotaKey`); the
    // 'anonymous' sentinel the cache keys on is not a person.
    var quotaUser = userId && userId !== 'anonymous' ? String(userId) : null;
    return aiClassificationCacheService.getOrCompute(userId, input, function(inp) {
      return aiFoodService.classifyFoodInput(inp, { userId: quotaUser });
    });
  }

  // ============================================
  // BARCODE LOOKUP
  // ============================================

  /**
   * Look up food by barcode
   * @param {string} barcode - UPC/EAN barcode
   * @param {string|null} [userId] - the caller; their own rows plus global ones
   * @returns {Promise<Object|null>} Food item or null
   */
  async getByBarcode(barcode, userId = null) {
    if (!barcode) return null;

    // Step 1: Check local database — global rows and the caller's own,
    // never another person's private food that happens to carry the code.
    let localFood;
    try {
      localFood = await FoodItem.findOne({
        barcode,
        is_deleted: false,
        ...foodCatalogVisibilityFilter(userId)
      });
    } catch (error) {
      logger.error({ barcode, err: error }, 'Barcode lookup failed');
      throw barcodeLookupFailed(error);
    }

    if (localFood) {
      return this.withCorrections([this.transformToStandardFormat(localFood, 'local')], await this.getCorrections(userId))[0];
    }

    // Step 2: Try OpenFoodFacts (best for barcodes). It answers null for a
    // product it does not have, and throws when it could not be asked.
    const found = await this.getOpenFoodFactsByBarcode(barcode);
    return found ? this.withCorrections([found], await this.getCorrections(userId))[0] : null;
  }

  // ============================================
  // AI PARSING
  // ============================================

  /**
   * Parse natural language food description with AI.
   *
   * This is the last resort in `search()` — every catalog API came back empty.
   * When the model is unavailable, `parseFoodDescription` still answers, with
   * the deterministic comma-split and `nutrition: null`. That split is a fine
   * answer for a food *log* proposal but a bad one for a *search result*: an
   * item with no numbers would render as a 0-calorie food. So this path takes
   * only a model answer and otherwise returns nothing, exactly as it did when
   * a failure was a throw.
   *
   * @param {string} description - Natural language description
   * @param {string|null} userId - the per-day cap bucket (`quotaKey`)
   * @returns {Promise<Array>} Array of parsed food items
   */
  async parseWithAI(description, userId = null) {
    try {
      var envelope = await aiFoodService.parseFoodDescription(description, {}, { userId });
      if (!envelope.ok) {
        logger.info({
          reason: envelope.reason
        }, 'AI estimation unavailable — no estimated results to add');
        return [];
      }

      var result = envelope.data;
      if (!result || !result.food_items) {
        return [];
      }

      // Transform AI results to standard format.
      //
      // `source_id` is what the shared dedupe ladder's (source, source_id)
      // rung matches on, so it is built from who asked and what the food is
      // called: tapping "Ha" twice reuses the row the first tap made instead
      // of minting another (C5). The owner is in it so one person's estimate
      // is never resolved as somebody else's.
      var owner = userId ? String(userId) : 'global';
      return result.food_items.map(function(item) {
        var nutrition = item.nutrition || {};
        var key = normalizeQuery(item.name).replace(/\s+/g, '-');
        return {
          id: 'ai_' + key,
          name: item.name,
          brand: '',
          barcode: '',
          nutrition: {
            calories_per_serving: nutrition.calories_per_serving || 0,
            protein_grams: nutrition.protein_grams || 0,
            carbs_grams: nutrition.carbs_grams || 0,
            fat_grams: nutrition.fat_grams || 0,
            // An estimate that didn't say is unknown, not zero.
            fiber_grams: nutrition.fiber_grams ?? null,
            sugar_grams: nutrition.sugar_grams ?? null,
            sodium_mg: nutrition.sodium_mg ?? null
          },
          serving: {
            size: item.servings || 1,
            unit: item.estimated_serving_size || 'serving'
          },
          source: 'ai',
          source_id: 'ai:' + owner + ':' + key,
          confidence: result.confidence || 'medium',
          meal_type: result.meal_type
        };
      });

    } catch (error) {
      logger.error({ description, err: error }, 'AI parsing failed');
      throw error;
    }
  }

  // ============================================
  // INTERNAL: API SEARCHES
  // ============================================

  /**
   * Search local MongoDB database
   */
  async searchLocalDB(query, limit, userId = null) {
    if (!query) return [];

    // Ownership, not just liveness. This filter is the one definition of "a
    // catalog row this person may see"; searching without it put another
    // household member's private custom foods in your results.
    const visibility = foodCatalogVisibilityFilter(userId);

    try {
      // The `{name: 'text', brand: 'text'}` index has existed all along and
      // nothing used it — this path was an unanchored regex, i.e. a scan.
      const textHits = await FoodItem.find(
        { is_deleted: false, ...visibility, $text: { $search: query } },
        { score: { $meta: 'textScore' } }
      )
        .sort({ score: { $meta: 'textScore' } })
        .limit(limit)
        .lean();

      let foods = textHits;

      // A text index matches whole words, so a half-typed word ("ched") finds
      // nothing. Fall back to an ANCHORED, escaped prefix regex, which the
      // {name, brand} index can still serve.
      if (foods.length < Math.min(5, limit)) {
        const escaped = String(query).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const prefix = new RegExp(`^${escaped}`, 'i');
        // `$and`, not a second top-level `$or`: spreading `visibility` and
        // then writing `$or` replaced the ownership clause with the name
        // clause, so every prefix hit ignored who owned the row.
        const prefixHits = await FoodItem.find({
          is_deleted: false,
          $and: [visibility, { $or: [{ name: prefix }, { brand: prefix }] }]
        })
          .limit(limit)
          .lean();

        const seen = new Set(foods.map((f) => String(f._id)));
        foods = [...foods, ...prefixHits.filter((f) => !seen.has(String(f._id)))];
      }

      return foods.map((f) => this.transformToStandardFormat(f, f.source || 'local'));

    } catch (error) {
      logger.warn({ err: error, query }, 'Local DB search failed');
      return [];
    }
  }

  /**
   * What this person actually eats — favourites, recent logs, their own custom
   * foods, and what they picked the last time they typed this.
   *
   * This replaces `getUserPreferenceResults`, which ran a whole-phrase regex
   * (so "greek yogurt 0" never found their saved "Fage Total 0% Greek Yogurt")
   * and then PREPENDED its hits, letting up to 20 of 25 result slots go to the
   * personal list before the search was even consulted. Personalisation is a
   * ranking signal now, not a queue-jump.
   */
  async getPersonalIndex(userId) {
    const empty = {
      favorites: new Set(),
      recent: new Map(),
      custom: new Set(),
      chosenForQuery: new Set()
    };
    if (!userId) return empty;

    try {
      const [settings, recentLogs, customFoods] = await Promise.all([
        UserSettings.findOne({ user_id: userId }).lean(),
        FoodLog.aggregate([
          { $match: { user_id: userId } },
          { $sort: { created_at: -1 } },
          {
            $group: {
              _id: '$food_item_id',
              lastUsed: { $first: '$created_at' },
              usageCount: { $sum: 1 }
            }
          },
          { $sort: { lastUsed: -1 } },
          { $limit: PERSONAL_INDEX_LIMIT }
        ]),
        FoodItem.find({ user_id: userId, is_deleted: false })
          .select('_id')
          .limit(PERSONAL_INDEX_LIMIT)
          .lean()
      ]);

      const favorites = new Set(
        (settings?.favorite_foods || []).map((id) => String(id))
      );
      const recent = new Map(
        recentLogs
          .filter((log) => log._id)
          .map((log) => [String(log._id), { lastUsed: log.lastUsed, usageCount: log.usageCount }])
      );
      const custom = new Set(customFoods.map((f) => String(f._id)));

      return { favorites, recent, custom, chosenForQuery: empty.chosenForQuery };

    } catch (error) {
      logger.warn({ err: error, userId }, 'Failed to build personal index');
      return empty;
    }
  }

  /**
   * Get food by barcode from OpenFoodFacts
   */
  async getOpenFoodFactsByBarcode(barcode) {
    let response;
    try {
      response = await openFoodFactsBreaker.fire(() => axios.get(
        `${this.openFoodFactsBaseUrl}/api/v0/product/${encodeURIComponent(barcode)}.json`,
        { timeout: 8000 }
      ));
    } catch (error) {
      // OpenFoodFacts says "no such product" either way: a 404, or a 200
      // with `status: 0` below.
      if (error?.response?.status === 404) return null;
      logger.warn({ barcode, err: error }, 'OpenFoodFacts barcode lookup failed');
      throw barcodeLookupFailed(error);
    }

    if (!response?.data || response.data.status === 0 || !response.data.product) {
      return null;
    }

    return this.transformOpenFoodFacts(response.data.product);
  }

  // ============================================
  // INTERNAL: DATA TRANSFORMATION
  // ============================================

  /**
   * Transform local DB food to standard format
   */
  transformToStandardFormat(food, source) {
    return {
      id: food._id?.toString() || food.id,
      name: food.name || 'Unknown',
      brand: food.brand || '',
      barcode: food.barcode || '',
      // null is stored for "not known" (an estimate that didn't say, or a
      // food logged by its calories alone). Turning it into 0 here would log
      // a confident zero on the next pick.
      nutrition: {
        calories_per_serving: food.nutrition?.calories_per_serving || 0,
        protein_grams: food.nutrition?.protein_grams === null ? null : food.nutrition?.protein_grams || 0,
        carbs_grams: food.nutrition?.carbs_grams === null ? null : food.nutrition?.carbs_grams || 0,
        fat_grams: food.nutrition?.fat_grams === null ? null : food.nutrition?.fat_grams || 0,
        fiber_grams: food.nutrition?.fiber_grams === null ? null : food.nutrition?.fiber_grams || 0,
        sugar_grams: food.nutrition?.sugar_grams === null ? null : food.nutrition?.sugar_grams || 0,
        sodium_mg: food.nutrition?.sodium_mg === null ? null : food.nutrition?.sodium_mg || 0
      },
      serving: {
        size: food.serving?.size || 100,
        unit: food.serving?.unit || 'g'
      },
      source: source || food.source || 'unknown',
      source_id: food.source_id || food._id?.toString(),
      confidence: source === 'local' ? CONFIDENCE.HIGH : CONFIDENCE.MEDIUM
    };
  }

  /**
   * Transform OpenFoodFacts product to standard format
   */
  transformOpenFoodFacts(product) {
    const n = product.nutriments || {};

    // Get serving size, default to 100g
    const servingSize = this.parseServingSize(product.serving_size) || 100;
    const servingUnit = product.serving_unit || 'g';

    return {
      id: `off_${product.code || product._id}`,
      name: product.product_name || product.generic_name || 'Unknown',
      brand: product.brands || '',
      barcode: product.code || '',
      // Shared with foodApiService's text-search path; this one already had
      // the sodium conversion but, like the other, treated per-100g values as
      // per-serving amounts. See openFoodFactsNutrition.js.
      nutrition: normalizeOpenFoodFactsNutrition(n, servingSize),
      serving: {
        size: servingSize,
        unit: servingUnit
      },
      source: 'openfoodfacts',
      source_id: product.code,
      confidence: product.code ? CONFIDENCE.HIGH : CONFIDENCE.MEDIUM,
      image_url: product.image_front_small_url || product.image_url
    };
  }

  // ============================================
  // INTERNAL: UTILITIES
  // ============================================

  /** Too few letters to be worth anything beyond her own catalog. */
  isTooShortForDeepSearch(normalized) {
    const letters = String(normalized || '').match(/\p{L}/gu) || [];
    return letters.length < MIN_DEEP_QUERY_LETTERS;
  }

  /**
   * Parse serving size from various string formats
   */
  parseServingSize(size) {
    if (typeof size === 'number') return size;
    if (!size) return null;

    const match = String(size).match(/(\d+(?:\.\d+)?)/);
    return match ? parseFloat(match[1]) : null;
  }

  /**
   * Deduplicate results by name+brand
   */
  deduplicateResults(results, limit) {
    const seen = new Set();
    const unique = [];

    for (const item of results) {
      const key = `${(item.name || '').toLowerCase()}-${(item.brand || '').toLowerCase()}`;
      if (!seen.has(key)) {
        seen.add(key);
        unique.push(item);
        if (unique.length >= limit) break;
      }
    }

    return unique;
  }

  matchesQueryText(name, brand, regex) {
    if (!regex) return true;
    return regex.test(name || '') || regex.test(brand || '');
  }

  buildQueryRegex(query) {
    if (!query || query.length < 2) return null;
    const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    try {
      return new RegExp(escaped, 'i');
    } catch (error) {
      logger.warn({ query, err: error }, 'Failed to build query regex');
      return null;
    }
  }

  generateResultKey(item) {
    if (!item) return 'unknown';
    if (item.id) return item.id.toString();
    if (item._id) return item._id.toString();
    return `${(item.name || '').toLowerCase()}-${(item.brand || '').toLowerCase()}`;
  }
}

export default new UnifiedFoodService();

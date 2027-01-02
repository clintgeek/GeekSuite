/**
 * foodQueryParser — what the person actually typed, worked out without a model.
 *
 * The governing rule, and the reason this module exists:
 *
 *   **A query is ONE DISH until the text says otherwise.**
 *
 * Before this, `aiFoodService.classifyFoodInput` opened its prompt with
 * "CRITICAL: Extract EVERY distinct food item mentioned. Split on 'and',
 * commas, or implicit separators." — and so `4 chocolate chip pancakes
 * homemade` classified as `chocolate chip` ×4, `pancakes`, and an invented
 * `pancake mix`. Three ingredient searches for a query that names one food,
 * which is why that search returned a bag of chocolate chips and no pancakes.
 * See DOCS/THE_FOOD_SEARCH_PLAN.md §1.0 for the reproduction.
 *
 * So decomposition here is the exception. A query splits when the person wrote
 * a separator — a comma, "and", "with", "+", "w/" — and not otherwise; and
 * even then a fragment whose head noun names a dish ("peanut butter and jelly
 * SANDWICH") stays whole. Everything this module decides is deterministic,
 * testable, and costs no tokens; the model is left to handle only what's
 * genuinely ambiguous.
 */

import { normalizeUnit, toBase } from './unitConversion.js';
// The two files import each other; neither may use the other's exports while
// loading, only inside functions.
import { HALF_AND_HALF, joinAmounts, splitOnAnd } from './mealDescriptionParser.js';

/** Quantity words that can lead a fragment. */
const WORD_QUANTITIES = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6,
  seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  dozen: 12, couple: 2, few: 3, half: 0.5, quarter: 0.25
};

/** Units that may follow a quantity. Singular forms; a trailing "s" is trimmed. */
const UNIT_WORDS = new Set([
  'cup', 'cups', 'oz', 'ounce', 'ounces', 'g', 'gram', 'grams', 'kg',
  'ml', 'l', 'liter', 'liters', 'litre', 'litres', 'tbsp', 'tablespoon',
  'tablespoons', 'tsp', 'teaspoon', 'teaspoons', 'slice', 'slices',
  'piece', 'pieces', 'serving', 'servings', 'bottle', 'bottles', 'can',
  'cans', 'glass', 'glasses', 'bowl', 'bowls', 'plate', 'plates', 'bar',
  'bars', 'scoop', 'scoops', 'handful', 'handfuls', 'pack', 'packs',
  'packet', 'packets', 'stick', 'sticks', 'lb', 'lbs', 'pound', 'pounds'
]);

/**
 * Words that describe how food was made. They stay IN the search text — food
 * databases index them ("Chicken, breast, grilled") — but are also reported as
 * a hint so the ranker can prefer an entry that agrees.
 */
const PREPARATION_WORDS = new Set([
  'grilled', 'baked', 'fried', 'roasted', 'raw', 'boiled', 'steamed',
  'scrambled', 'poached', 'smoked', 'broiled', 'sauteed', 'sautéed',
  'toasted', 'breaded', 'stewed', 'braised'
]);

/**
 * Words that describe provenance rather than the food. No catalog indexes
 * these, so they are STRIPPED from the search text and kept only as a hint —
 * "homemade" is exactly the word that became a phantom "pancake mix".
 */
const NOISE_WORDS = new Set([
  'homemade', 'home-made', 'housemade', 'leftover', 'leftovers',
  'my', 'some', 'store-bought', 'storebought',
  'approx', 'approximately', 'about', 'roughly'
]);

/**
 * Grammar words. Dropped when tokenizing for comparison, but KEPT in the text
 * we send to a catalog — USDA really does index "Sandwich, peanut butter AND
 * jelly", and "plain"/"fresh" are catalog words, not noise, which is why they
 * are not in the set above.
 */
const STOP_TOKENS = new Set([
  'and', 'with', 'the', 'of', 'a', 'an', 'or', 'for', 'in', 'on', 'at',
  'to', 'plus', 'from'
]);

/**
 * Head nouns that name a composed dish. A fragment ending in one of these is
 * a single food no matter how many "and"s it contains — this is what keeps
 * "peanut butter and jelly sandwich" from becoming a shopping list.
 *
 * Deliberately small and curated. Grow it when a real query disappoints.
 */
const DISH_NOUNS = new Set([
  'sandwich', 'sandwiches', 'burger', 'burgers', 'cheeseburger',
  'cheeseburgers', 'wrap', 'wraps', 'burrito', 'burritos', 'taco', 'tacos',
  'quesadilla', 'quesadillas', 'pizza', 'pizzas', 'salad', 'salads',
  'soup', 'soups', 'stew', 'stews', 'chili', 'casserole', 'casseroles',
  'pie', 'pies', 'pot pie', 'bowl', 'bowls', 'smoothie', 'smoothies',
  'shake', 'shakes', 'milkshake', 'milkshakes', 'omelette', 'omelet',
  'omelettes', 'omelets', 'frittata', 'curry', 'curries', 'stirfry',
  'stir-fry', 'pancake', 'pancakes', 'waffle', 'waffles', 'crepe',
  'crepes', 'muffin', 'muffins', 'pasta', 'lasagna', 'risotto', 'paella',
  'sundae', 'sundaes', 'parfait', 'parfaits', 'cake', 'cakes', 'cookie',
  'cookies', 'brownie', 'brownies', 'roll', 'rolls', 'sub', 'subs',
  'hoagie', 'panini', 'melt', 'melts', 'hash', 'skillet', 'platter',
  'combo', 'meal', 'plate',
  // Added 2026-09-15 after "a dozen nachos" found no dish noun at all.
  'nacho', 'nachos', 'enchilada', 'enchiladas', 'flauta', 'flautas',
  'taquito', 'taquitos', 'tamale', 'tamales', 'fajita', 'fajitas',
  'gyro', 'gyros', 'kebab', 'kebabs', 'falafel', 'sushi', 'ramen', 'pho',
  'dumpling', 'dumplings', 'wonton', 'wontons', 'samosa', 'samosas',
  'chowder', 'bisque', 'poutine', 'wing', 'wings', 'nugget', 'nuggets',
  'tender', 'tenders', 'rib', 'ribs', 'fry', 'fries', 'gumbo', 'jambalaya'
]);

/** Separators the person wrote. Only these split a query. */
const COMMA_SPLIT = /\s*[,;]\s*|\s*\/\s*(?![0-9])/;
const WITH_SPLIT = /\s+(?:with|w\/)\s+/;

/** Lowercase, collapse whitespace, normalise the punctuation people type. */
export function normalizeQuery(raw) {
  return String(raw || '')
    // Before NFKC, which turns "1½" into "11⁄2": eleven halves.
    .replace(/(\d*)\s*([¼½¾⅐-⅞])\s*/g, (_, whole, part) =>
      `${whole ? `${whole} ` : ''}${part.normalize('NFKC').replace('\u2044', '/')} `)
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[“”"'`]/g, '')
    // "1,200 cal" is one number, not two foods.
    .replace(/(\d),(\d{3})(?=\s*(?:k?cals?|(?:kilo)?calories?)\b)/g, '$1$2')
    // "w/" is a conjunction people type; make it one before anything splits.
    .replace(/(^|\s)w\/(\s|$)/g, '$1with$2')
    .replace(/\s+/g, ' ')
    .replace(/\s*\.\s*$/, '')
    .trim();
}

const CALORIE_WORD = '(?:k?cals?|(?:kilo)?calories?)';
const IS_CALORIE_WORD = new RegExp(`^${CALORIE_WORD}$`);
const NUMBER = '(\\d+(?:\\.\\d+)?)';
/** "… 450 cal", "… (450 kcal)", "… about 450 calories total", "… 70 cal each". */
const CALORIES_AFTER = new RegExp(
  `(?:^|[\\s(:=~-]+)(?:(?:about|around|roughly|approx(?:imately)?|for|at|is|was)\\s+|~\\s*)?${NUMBER}\\s*${CALORIE_WORD}`
  + '(?:\\s+(total|altogether|in total|each|apiece|per \\w+))?\\s*\\)?$'
);
/** "300 calories of chips", "300 cal worth of chips". */
const CALORIES_BEFORE = new RegExp(`^(?:about\\s+|around\\s+|~\\s*)?${NUMBER}\\s*${CALORIE_WORD}\\s+(?:worth\\s+)?of\\s+(.+)$`);

/**
 * The calories a person stated for one fragment, and the food without them.
 *
 * Only a number that stands for the whole fragment counts: at its end, or
 * "300 calories of …" at its start. "100 calorie pack of almonds" and "zero
 * calorie soda" use the word to name the food, so they state nothing.
 *
 * @param {string} text one fragment, normalised
 * @returns {{text: string, calories: number|null, each: boolean}} `text` is
 *   empty when the fragment was only a number of calories
 */
export function takeCalories(text) {
  const whole = String(text || '').trim();
  const before = whole.match(CALORIES_BEFORE);
  if (before) return { text: before[2], calories: Number(before[1]), each: false };
  const after = whole.match(CALORIES_AFTER);
  if (!after) return { text: whole, calories: null, each: false };
  return {
    text: whole.slice(0, after.index).trim(),
    calories: Number(after[1]),
    each: /^(?:each|apiece|per)/.test(after[2] || '')
  };
}

/** Crude singular: enough to match a head noun, not a linguistics project. */
export function singularize(word) {
  const w = String(word || '');
  if (w.length > 3 && w.endsWith('ies')) return `${w.slice(0, -3)}y`;
  if (w.length > 3 && /(ch|sh|ss|x|z)es$/.test(w)) return w.slice(0, -2);
  if (w.length > 2 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  return w;
}

/** Meaningful tokens of a phrase, singularised, noise removed. */
export function tokenize(text) {
  return normalizeQuery(text)
    .replace(/[^\p{L}\p{N}\s%-]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .filter((t) => !NOISE_WORDS.has(t) && !STOP_TOKENS.has(t))
    .map((t) => singularize(t));
}

/**
 * The noun a fragment is *about* — its last meaningful word, singularised.
 * "chocolate chip pancakes" is about pancakes; a result that never mentions
 * one is not that dish, however many of the other words it matches.
 */
export function headNounOf(text) {
  const tokens = tokenize(text);
  return tokens.length ? tokens[tokens.length - 1] : null;
}

/**
 * Does this fragment end in a dish noun? Checks the last one and two words,
 * so "chicken pot pie" and "pot pie" both land.
 */
export function endsWithDishNoun(text) {
  const words = normalizeQuery(text).split(' ').filter(Boolean);
  if (words.length === 0) return false;
  const last = words[words.length - 1];
  if (DISH_NOUNS.has(last) || DISH_NOUNS.has(singularize(last))) return true;
  if (words.length >= 2) {
    const pair = `${words[words.length - 2]} ${last}`;
    if (DISH_NOUNS.has(pair) || DISH_NOUNS.has(singularize(pair))) return true;
  }
  return false;
}

/**
 * Split a normalised query into the fragments the person actually separated.
 * Commas first; then conjunctions, but never inside a fragment that names a
 * dish ("a turkey and cheese sandwich", "mac and cheese") or inside an amount
 * ("one and a half bagels"). Those last two are the describe box's own rules.
 */
function splitFragments(normalized) {
  const byComma = joinAmounts(normalized).split(COMMA_SPLIT).map((p) => p.trim()).filter(Boolean);
  const out = [];
  for (const piece of byComma) {
    if (endsWithDishNoun(piece)) {
      out.push(piece);
      continue;
    }
    const byConjunction = piece.split(WITH_SPLIT).flatMap(splitOnAnd).map((p) => p.trim()).filter(Boolean);
    out.push(...(byConjunction.length ? byConjunction : [piece]));
  }
  return out;
}

/**
 * Quantity words that MULTIPLY a preceding one rather than standing alone.
 * "a dozen" is twelve, not one — and reading only the first word left "dozen"
 * sitting in the search text, which is how "a dozen nachos with beef and
 * chicken and cheese" searched for the literal phrase "dozen nachos", found
 * nothing, and returned only its own toppings (Chef's screenshot, 2026-09-15).
 */
const GROUP_QUANTITIES = { dozen: 12, couple: 2, few: 3, pair: 2, handful: 1 };

/** "Quarter pounder" is a burger's name, not a quarter of a pounder. */
const isPounder = (word) => /^pounders?$/.test(word || '');

/** A leading numeral, fraction or quantity word. Returns [servings, rest]. */
function takeQuantity(words) {
  if (words.length === 0) return [null, words];
  const first = words[0];

  const fraction = !isPounder(words[1]) && first.match(/^(\d+)\/(\d+)$/);
  if (fraction) {
    const value = Number(fraction[1]) / Number(fraction[2]);
    if (Number.isFinite(value) && value > 0 && words.length > 1) return [value, words.slice(1)];
  }

  // "1 1/2 cups rice" is one and a half, not one of something called "1/2 cups rice".
  const part = /^\d+$/.test(first) && words.length > 2 && words[1].match(/^(\d+)\/(\d+)$/);
  if (part && Number(part[1]) < Number(part[2])) {
    return [Number(first) + Number(part[1]) / Number(part[2]), words.slice(2)];
  }

  const times = first.match(/^(\d+(?:\.\d+)?)x$/);
  if (times && words.length > 1) return [Number(times[1]), words.slice(1)];

  // Purely numeric only: "7up" and "5 hour energy" are names, not quantities,
  // and `parseFloat('7up')` is 7.
  if (/^\d+(?:\.\d+)?$/.test(first)) {
    const numeric = Number(first);
    // Over 200 is a name or a typo when it counts things, and ordinary when
    // it is a weight ("250 g rice").
    const weighed = words.length > 2 && isMeasuredUnit(takeUnit(words.slice(1))[0]);
    if (numeric > 0 && (numeric <= 200 || weighed) && words.length > 1) {
      // "2 dozen eggs"
      const group = GROUP_QUANTITIES[words[1]];
      if (group != null && words.length > 2) return [numeric * group, words.slice(2)];
      return [numeric, words.slice(1)];
    }
  }

  // Consume a RUN of quantity words and multiply them, so "a dozen" is 1x12,
  // "half a dozen" is 0.5x1x12 and "two dozen" is 2x12. Bare articles are the
  // identity, which is what makes the chain work.
  if (WORD_QUANTITIES[first] != null || GROUP_QUANTITIES[first] != null) {
    let value = 1;
    let index = 0;
    while (index < words.length) {
      const word = words[index];
      const factor = GROUP_QUANTITIES[word] ?? WORD_QUANTITIES[word];
      if (factor == null || isPounder(words[index + 1])) break;
      value *= factor;
      index += 1;
    }
    // Something has to be left over to be the food's name.
    if (index > 0 && index < words.length && value > 0) {
      return [Math.round(value * 100) / 100, words.slice(index)];
    }
  }

  return [null, words];
}

/** A unit immediately after the quantity. Returns [unit, rest]. */
function takeUnit(words) {
  if (words.length === 0) return [null, words];
  const first = words[0];
  // "12 fl oz milk": two words, one unit. Read as a bare 12 it logged twelve.
  if (words.length > 2 && /^(?:fl\.?|fluid)$/.test(first) && /^(?:oz\.?|ounces?)$/.test(words[1])) {
    return ['fl oz', words.slice(2)];
  }
  // "a cup of coffee" — only treat it as a unit when something follows it.
  if (UNIT_WORDS.has(first) && words.length > 1) {
    return [singularize(first), words.slice(1)];
  }
  return [null, words];
}

/**
 * Parse one fragment into a searchable dish.
 *
 * @returns {{text: string, searchText: string, servings: number, unit: string|null,
 *            preparation: string[], noise: string[], isDish: boolean, tokens: string[]}|null}
 */
export function parseFragment(fragment) {
  const normalized = normalizeQuery(fragment);
  if (!normalized) return null;

  let words = normalized.split(' ').filter(Boolean);

  // "6oz chicken": the number and its unit typed as one word.
  const joined = words.length > 1 && words[0].match(/^(\d+(?:\.\d+)?)(g|kg|oz|ml|l|lbs?)$/);
  if (joined) words = [joined[1], joined[2], ...words.slice(1)];

  // "100 calorie pack of almonds" is not a hundred of anything.
  const namesCalories = /^\d/.test(words[0]) && IS_CALORIE_WORD.test(words[1] || '');
  const [quantity, afterQuantity] = namesCalories ? [null, words] : takeQuantity(words);
  words = afterQuantity;
  const [unit, afterUnit] = takeUnit(words);
  words = afterUnit;

  // "of" only ever survives a unit ("a cup of coffee").
  if (words[0] === 'of') words = words.slice(1);

  const preparation = [];
  const noise = [];
  const kept = [];
  for (const word of words) {
    if (NOISE_WORDS.has(word)) {
      noise.push(word);
      continue;
    }
    if (PREPARATION_WORDS.has(word)) preparation.push(word);
    kept.push(word);
  }

  // Hyphenated by `joinAmounts` so its first word isn't read as an amount.
  const searchText = kept.join(' ').replaceAll(HALF_AND_HALF, 'half and half').trim();
  if (!searchText) return null;

  return {
    text: normalized,
    searchText,
    servings: quantity == null ? 1 : quantity,
    unit: unit || null,
    preparation,
    noise,
    isDish: endsWithDishNoun(searchText),
    headNoun: headNounOf(searchText),
    tokens: tokenize(searchText)
  };
}

// ── The amount, and what it means against a food's serving ─────────────

/** Spellings `unitConversion` doesn't carry, including USDA's own codes. */
const UNIT_ALIASES = { litre: 'l', grm: 'g', mlt: 'ml', 'fl oz': 'floz', 'fluid ounce': 'floz' };

/** `{kind: 'mass'|'volume', unit, factor}`, or null for "slice", "serving", nothing. */
function measureOf(unit) {
  const word = singularize(String(unit || '').trim().toLowerCase().replace(/\./g, '').replace(/\s+/g, ' '));
  return normalizeUnit(UNIT_ALIASES[word] || word);
}

/** Is this unit a weight or a volume, so that its number is not a count? */
export const isMeasuredUnit = (unit) => measureOf(unit) != null;

/** Did the person say how much? A bare "bagel" (one, no unit) did not. */
export function hasStatedAmount({ servings, unit } = {}) {
  const n = Number(servings) || 1;
  return n !== 1 || Boolean(unit && unit !== 'serving');
}

const tidyAmount = (n) => Math.round((Number(n) || 1) * 100) / 100;
const ABBREVIATED = new Set(['g', 'kg', 'oz', 'fl oz', 'ml', 'l', 'lb', 'tbsp', 'tsp']);

/** The stated amount in words: "6 oz", "2 cups", "half", "12". */
export function amountWords({ servings, unit } = {}) {
  const n = tidyAmount(servings);
  const number = n === 0.5 ? 'half' : n === 0.25 ? 'quarter' : String(n);
  if (!unit) return number;
  if (n <= 1 || ABBREVIATED.has(unit)) return `${number} ${unit}`;
  return `${number} ${unit}${/(?:s|sh|ch|x)$/.test(unit) ? 'es' : 's'}`;
}

/** Nothing edible is denser than pure fat; same bound as foodSanityRails. */
const MAX_CAL_PER_BASE_UNIT = 9.5;
/** A conversion past this says the food's serving is wrong, not that she ate it. */
const MAX_CONVERTED_SERVINGS = 50;

const MEASURE_IN_TEXT = /(?:(\d+)\s+)?(\d+(?:\.\d+)?)(?:\/(\d+))?\s*(fl\.?\s?oz|fluid ounces?|[a-z]+)/g;

/**
 * Every weight or volume a food states for ONE of its servings, as base units
 * (g or ml). FatSecret puts it in the unit's text, `{size: 1, unit: "3 oz"}`
 * or "1 cup (158 g)", so the text is read as well as the fields.
 */
function servingMeasures(serving) {
  const found = [];
  const add = (amount, unit) => {
    const measure = measureOf(unit);
    if (!measure || !(Number(amount) > 0)) return;
    found.push({ ...toBase(amount, measure.unit), unit: measure.unit });
  };
  if (!serving) return found;

  add(serving.metric_amount, serving.metric_unit);
  const size = Number(serving.size);
  add(size, serving.unit);
  if (measureOf(serving.unit)) return found;

  // The text describes the whole serving only when `size` doesn't multiply it.
  const text = String(serving.unit || '').toLowerCase();
  if (size === 1 || size === Number.parseFloat(text)) {
    for (const [, whole, top, bottom, unit] of text.matchAll(MEASURE_IN_TEXT)) {
      if (bottom) add(Number(whole || 0) + Number(top) / Number(bottom), unit);
      else add(top, unit);
    }
  }
  return found;
}

/**
 * How many of this food's servings a stated weight or volume is: 6 oz of a
 * food served by the 3 oz is 2.
 *
 * Null when it cannot be said honestly: the serving has no weight or volume,
 * it is the other kind (grams of something served by the cup), or its stated
 * size is impossible for its calories. Callers must not fall back to the
 * typed number: that is how 150 g of rice became 150 servings.
 *
 * @param {{servings: number, unit: string|null}} amount
 * @param {{serving?: object, nutrition?: object}} food
 * @returns {number|null}
 */
export function servingsForAmount({ servings, unit } = {}, food) {
  const typed = measureOf(unit);
  if (!typed || !(Number(servings) > 0)) return null;

  const calories = Number(food?.nutrition?.calories_per_serving) || 0;
  const measures = servingMeasures(food?.serving)
    .filter((m) => calories / m.value <= MAX_CAL_PER_BASE_UNIT);

  let match = measures.find((m) => m.kind === typed.kind);
  let measure = typed;
  // "12 oz latte" means fluid ounces when the food is served by volume.
  if (!match && typed.kind === 'mass' && /^(?:oz|ounce)$/.test(typed.unit)) {
    match = measures.find((m) => m.kind === 'volume');
    measure = measureOf('fl oz');
  }
  if (!match) return null;

  const count = Math.round((Number(servings) * measure.factor / match.value) * 100) / 100;
  return count > 0 && count <= MAX_CONVERTED_SERVINGS ? count : null;
}

/**
 * The whole job: a typed query in, the dishes the person named out.
 *
 * `explicitlySeparated` is the flag the search path cares about — when it is
 * false there is exactly one fragment and decomposition must not happen
 * behind the person's back.
 *
 * @param {string} raw
 * @returns {{raw: string, normalized: string, fragments: object[],
 *            explicitlySeparated: boolean, isSingleDish: boolean}}
 */
export function parseFoodQuery(raw) {
  const normalized = normalizeQuery(raw);
  if (!normalized) {
    return { raw: String(raw || ''), normalized: '', fragments: [], explicitlySeparated: false, isSingleDish: false };
  }

  const pieces = splitFragments(normalized);
  const fragments = pieces.map((piece) => parseFragment(takeCalories(piece).text)).filter(Boolean);

  // De-duplicate: the classifier used to return "granola" twice for one query.
  const seen = new Set();
  const unique = [];
  for (const fragment of fragments) {
    const key = fragment.tokens.join(' ');
    if (!key || seen.has(key)) continue;
    seen.add(key);
    unique.push(fragment);
  }

  return {
    raw: String(raw || ''),
    normalized,
    fragments: unique,
    explicitlySeparated: unique.length > 1,
    isSingleDish: unique.length === 1
  };
}

/**
 * The guard that would have caught the pancake bug on its own: an item a model
 * proposes must be made of words the person actually typed.
 *
 * `pancake mix` against "4 chocolate chip pancakes homemade" fails here —
 * "mix" appears nowhere in the query — so it never reaches a search.
 *
 * @param {string} itemName  a model-proposed item
 * @param {string} query     the original query
 * @returns {boolean}
 */
export function itemIsGroundedInQuery(itemName, query) {
  const itemTokens = tokenize(itemName);
  if (itemTokens.length === 0) return false;
  const queryTokens = new Set(tokenize(query));
  return itemTokens.every((token) => queryTokens.has(token));
}

export default {
  parseFoodQuery,
  takeCalories,
  parseFragment,
  itemIsGroundedInQuery,
  isMeasuredUnit,
  hasStatedAmount,
  amountWords,
  servingsForAmount,
  normalizeQuery,
  tokenize,
  singularize,
  endsWithDishNoun,
  headNounOf,
  DISH_NOUNS,
  PREPARATION_WORDS,
  NOISE_WORDS,
  STOP_TOKENS
};

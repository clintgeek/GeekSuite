/**
 * mealDescriptionParser — a sentence about food, turned into log entries.
 *
 * This is the front door for describe-and-log (DOCS/THE_DESCRIBE_AND_LOG_PLAN.md).
 * It is NOT the search parser: `foodQueryParser` answers "what is this person
 * looking for", and splits aggressively because a search wants candidates. This
 * answers "what did this person eat", and splits as little as possible because
 * a LOG wants one row per plate.
 *
 * The rule, and the whole reason this file exists:
 *
 *   **`with` binds to the dish before it, and any `and` inside that clause
 *   stays inside it.**
 *
 * "a dozen nachos with beef and chicken and cheese" is ONE plate of nachos with
 * three toppings — not four foods. Splitting it four ways is exactly what the
 * search parser did, and the result was a log offering beef, chicken and cheese
 * and no nachos at all.
 *
 * Entries separate on meal words, commas, and `and` at the TOP level only.
 */

import {
  normalizeQuery,
  parseFragment,
  headNounOf,
  endsWithDishNoun,
  takeCalories
} from './foodQueryParser.js';

/** What a number of calories with no food is filed as. */
export const QUICK_ADD_NAME = 'Quick add';

const MEAL_TYPES = new Set(['breakfast', 'lunch', 'dinner', 'snack']);

/** "supper" is dinner; everything else names itself. */
const MEAL_ALIASES = { supper: 'dinner', brunch: 'lunch' };

/** Splits ENTRIES. `and` is handled separately, because `with` outranks it. */
const SEGMENT_SPLIT = /\s*[,;]\s*|\s+then\s+/;

/** Inside one segment: what separates two standalone foods. */
const AND_SPLIT = /\s+(?:and|plus|&|\+)\s+/;

/**
 * Dishes whose own name has an "and" in it. Short on purpose: a pair belongs
 * here only when people order it as one thing. "bacon and eggs" is not here:
 * it is two foods with two amounts ("2 slices of turkey bacon and eggs").
 */
const COMPOUND_NAMES = [
  ['mac', 'cheese'], ['macaroni', 'cheese'], ['peanut butter', 'jelly'], ['pb', 'j'],
  ['fish', 'chips'], ['salt', 'pepper'], ['biscuits', 'gravy'], ['rice', 'beans'],
  ['chips', 'salsa'], ['surf', 'turf'], ['franks', 'beans'], ['cookies', 'cream'],
  ['pork', 'beans'], ['bread', 'butter'], ['sweet', 'sour'], ['chicken', 'waffles'],
  ['shrimp', 'grits'], ['ham', 'cheese'], ['beans', 'rice'], ['salt', 'vinegar'],
  ['oil', 'vinegar']
];
const COMPOUND = new RegExp(
  `(?<![\\w-])(?<!\\b(?:slices?|strips?|pieces?|rashers?)\\s(?:of\\s)?(?=bacon))(${
    COMPOUND_NAMES.map(([a, b]) => `${a}\\s(?:and|&)\\s${b}`).join('|')})(?![\\w-])`,
  'g'
);

/** Split on the "and"s between foods, never on one inside a dish's name. */
export function splitOnAnd(text) {
  return text
    .replace(COMPOUND, (name) => name.replace(/\s/g, '_'))
    .split(AND_SPLIT)
    .map((part) => part.replace(/_(and|&)_/g, ' $1 ').replace('peanut_butter', 'peanut butter'));
}

// ── Amounts said in words ──────────────────────────────────────────────

const WHOLE_WORDS = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6,
  seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12
};
const PART_WORDS = { half: 2, halve: 2, third: 3, quarter: 4, fourth: 4, eighth: 8 };
const WHOLE = `(?<![\\w./-])(\\d{1,3}|${Object.keys(WHOLE_WORDS).join('|')})`;
const wholeOf = (word) => (/^an?$/.test(word) ? 1 : WHOLE_WORDS[word] ?? Number(word));

/** "a half", "one third", "three quarters", "3/4"; never a quarter pounder. */
const PART = '((?:(?:an?|one)[\\s-])?(?:half|third|quarter|fourth|eighth)'
  + '|(?:two|three|five|seven|[2357])[\\s-](?:thirds|quarters|fourths|eighths)|\\d+\\/\\d+)(?![\\w-]|\\s+pounders?\\b)';

/** `PART` as "n/d". */
function partOf(said) {
  if (said.includes('/')) return said;
  const words = said.split(/[\s-]/);
  const top = words.length > 1 ? wholeOf(words[0]) : 1;
  return `${top}/${PART_WORDS[words.at(-1).replace(/s$/, '')]}`;
}

const COUNT = `an?|\\d{1,3}|${Object.keys(WHOLE_WORDS).join('|')}`;
/** Units that are amounts by themselves: "a cup and a half coffee". */
const MEASURE = '(?:cups?|tbsp|tablespoons?|tsp|teaspoons?|oz|ounces?|lbs?|pounds?|liters?|litres?)';
const PORTION = '(?:slices?|pieces?|servings?|bowls?|plates?|glass(?:es)?|cans?|bottles?|bars?|scoops?|handfuls?|packs?|sticks?)';
/** Where a food's words stop, so that "a bagel and a half" is known to be over. */
const FOOD_ENDS = '(?=\\s*(?:$|[,;])|\\s+(?:and|plus|&|with|then|for|at|as|on|from|last|this|today|tonight|yesterday|\\d+\\s*k?cal)\\b)';
/** "of a" after a fraction: "two thirds of a cup" is "2/3 cup". */
const OF_A = '(?:\\s+of)?(?:\\s+(?:an?|the))?(?=\\s)';

const AMOUNT_PHRASES = [
  // "a dozen and a half eggs", "two dozen and a half"
  [new RegExp(`(?<![\\w./-])(?:(${COUNT})\\s+)?dozen\\s+and\\s+a\\s+half(?:\\s+of)?(?=\\s)`, 'g'),
    (_, n) => String(12 * (wholeOf(n || 'a') + 0.5))],
  // "one and a half bagels", "2 and 1/2 cups rice"
  [new RegExp(`${WHOLE}\\s+(?:and|&)\\s+${PART}${OF_A}`, 'g'), (_, n, part) => `${wholeOf(n)} ${partOf(part)}`],
  // "a cup and a half of rice", "a slice and a half of pizza". Not "a coffee
  // and a half of a bagel", nor "coffee 12 oz and a half bagel".
  [new RegExp(`(?<![\\w./-])(${COUNT})\\s+(${MEASURE}|${PORTION})\\s+and\\s+a\\s+half(?=\\s+of\\s+(?!(?:an?|the|my)\\b))`, 'g'),
    (_, n, unit) => `${wholeOf(n)} 1/2 ${unit}`],
  [new RegExp(`(?<=^|[,;]\\s*|\\band\\s+)(${COUNT})\\s+(${MEASURE})\\s+and\\s+a\\s+half(?=\\s+(?!of\\b))`, 'g'),
    (_, n, unit) => `${wholeOf(n)} 1/2 ${unit}`],
  // "a bagel and a half", "a cup of rice and a half"
  [new RegExp(`(?<![\\w./-])(${COUNT})\\s+((?!and\\b|with\\b|half\\b)[a-z-]+(?:\\s+(?!and\\b|with\\b|plus\\b)[a-z-]+){0,3})\\s+and\\s+a\\s+half${FOOD_ENDS}`, 'g'),
    (_, n, food) => `${wholeOf(n)} 1/2 ${food}`],
  // "two thirds cup oats", "three-quarters of a cup", "one third cup"
  [new RegExp(`(?<![\\w./-])((?:two|three|five|seven|[2357])[\\s-](?:thirds|quarters|fourths|eighths)|one[\\s-](?:half|third|quarter|fourth|eighth))(?!-|\\s+pounders?\\b)${OF_A}`, 'g'),
    (_, part) => partOf(part)],
  // "a third of a pizza", "a third cup": "a third taco" is the one after two.
  [new RegExp(`(?<![\\w./-])a\\s+(third|fourth|eighth)(?=\\s+(?:of|${MEASURE})\\b)${OF_A}`, 'g'), (_, part) => partOf(part)]
];

export const HALF_AND_HALF = 'half-and-half';

/**
 * Put an amount said in several words into the one form `parseFragment` reads
 * ("one and a half" becomes "1 1/2"), before any "and" is taken for a
 * separator. "one and a half bagels" was logged as half a bagel and a food
 * called "one".
 */
export function joinAmounts(normalized) {
  // A cream, not two halves: hyphenated so its first word isn't an amount.
  let text = normalized.replace(/\bhalf (?:and|&) half\b/g, HALF_AND_HALF);
  for (const [phrase, amount] of AMOUNT_PHRASES) text = text.replace(phrase, amount);
  return text;
}

/** What introduces a component clause rather than another dish. */
const WITH_SPLIT = /\s+(?:with|w\/|topped\s+with|smothered\s+in|covered\s+in)\s+/;

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const WEEKDAY = `(${WEEKDAYS.join('|')})`;
const PART_OF_DAY = '(morning|afternoon|evening|night)';

/** What a part of the day says about the meal, when nothing else does. */
const MEAL_FROM_PART = { morning: 'breakfast', evening: 'dinner', night: 'dinner' };

/**
 * Words that say WHEN, not WHAT. Each pattern is stripped from the food text;
 * `day` is the hint handed back (null = today, which needs no question), and
 * `part` is the part of the day, if it names one.
 *
 * Order matters: longest first, so "the day before yesterday" is not read as
 * "the day before" plus "yesterday", and "yesterday morning" is one phrase.
 *
 * A bare weekday is NOT a day word. "Taco Tuesday" is a meal Chef has saved,
 * and "TGI Fridays" a place; a weekday only counts with "on", "last" or
 * "this past" in front of it, or a part of the day or a meal after it.
 */
const DAY_PATTERNS = [
  { re: /\b(?:on\s+|from\s+)?the\s+day\s+before\s+yesterday\b/, day: () => 'day_before_yesterday' },
  { re: new RegExp(`\\b(?:on\\s+|from\\s+)?yesterday(?:\\s+${PART_OF_DAY})?\\b`), day: () => 'yesterday', part: (m) => m[1] },
  { re: /\b(?:from\s+)?last\s+night\b/, day: () => 'yesterday', part: () => 'night' },
  { re: new RegExp(`\\b(?:on\\s+|from\\s+)?(?:last|this\\s+past)\\s+${WEEKDAY}(?:\\s+${PART_OF_DAY})?\\b`), day: (m) => m[1], part: (m) => m[2] },
  { re: new RegExp(`\\b(?:on\\s+|from\\s+)?${WEEKDAY}\\s+${PART_OF_DAY}\\b`), day: (m) => m[1], part: (m) => m[2] },
  { re: new RegExp(`\\bon\\s+${WEEKDAY}\\b`), day: (m) => m[1] },
  { re: new RegExp(`\\b${WEEKDAY}(?=\\s+(?:for|at)\\s+(?:breakfast|lunch|dinner|supper|brunch|snack)\\b)`), day: (m) => m[1] },
  { re: new RegExp(`\\b(?:earlier\\s+)?(?:this|today)\\s+${PART_OF_DAY}\\b`), day: () => null, part: (m) => m[1] },
  { re: /\btonight\b/, day: () => null, part: () => 'night' },
  { re: /\b(?:earlier\s+)?today\b/, day: () => null }
];

/**
 * Pull the day words out of a segment. "for dinner last night" leaves
 * "for dinner", so the meal word still counts; "last night" on its own
 * leaves an implied dinner, used only when nothing better says which meal.
 *
 * @returns {{text: string, day: string|null, impliedMeal: string|null, phrases: string[]}}
 */
export function extractDayWords(segment) {
  let text = String(segment || '');
  let day = null;
  let impliedMeal = null;
  const phrases = [];

  for (const pattern of DAY_PATTERNS) {
    let match = text.match(pattern.re);
    while (match) {
      phrases.push(match[0].trim());
      const said = pattern.day(match);
      if (said && !day) day = said;
      const part = pattern.part ? pattern.part(match) : null;
      if (part && !impliedMeal && MEAL_FROM_PART[part]) impliedMeal = MEAL_FROM_PART[part];
      text = `${text.slice(0, match.index)} ${text.slice(match.index + match[0].length)}`;
      match = text.match(pattern.re);
    }
  }

  return { text: text.replace(/\s+/g, ' ').trim(), day, impliedMeal, phrases };
}

/** The meal a log at this hour most likely belongs to. */
export function mealFromHour(hour) {
  const h = Number.isFinite(hour) ? hour : new Date().getHours();
  if (h < 10) return 'breakfast';
  if (h < 15) return 'lunch';
  if (h < 21) return 'dinner';
  return 'snack';
}

/**
 * Pull a stated meal out of a segment, returning it and the food text without it.
 * Handles "eggs for breakfast", "breakfast: eggs" and "at lunch".
 */
function extractMeal(segment) {
  let text = segment;
  let meal = null;

  const leading = text.match(/^(breakfast|lunch|dinner|supper|brunch|snack)\s*[:\-–]\s*/i);
  if (leading) {
    meal = leading[1].toLowerCase();
    text = text.slice(leading[0].length);
  }

  const phrase = text.match(/\s*\b(?:for|at|as)\s+(?:a\s+|my\s+)?(breakfast|lunch|dinner|supper|brunch|snack)\b/i);
  if (phrase) {
    meal = phrase[1].toLowerCase();
    text = (text.slice(0, phrase.index) + text.slice(phrase.index + phrase[0].length)).trim();
  }

  if (meal) meal = MEAL_ALIASES[meal] || meal;
  return { meal: MEAL_TYPES.has(meal) ? meal : null, text: text.trim() };
}

/** Split a component clause ("beef and chicken and cheese") into its parts. */
function splitComponents(text) {
  return text
    .split(SEGMENT_SPLIT)
    .flatMap((part) => splitOnAnd(part))
    .map((part) => normalizeQuery(part).replaceAll(HALF_AND_HALF, 'half and half'))
    .filter(Boolean);
}

/** The food words of a segment, without when it was or which meal. */
const foodWordsOf = (segment) => extractMeal(extractDayWords(segment).text).text;

/**
 * "quesadilla, 450 cal" is one food and its number, not two foods: a comma
 * segment holding nothing but calories goes back to the segment before it,
 * unless that one already has a number, or each names its own meal.
 */
function joinCalories(segments) {
  const out = [];
  for (const segment of segments) {
    const own = takeCalories(foodWordsOf(segment));
    const previous = out[out.length - 1];
    const before = previous && takeCalories(foodWordsOf(previous));
    const twoMeals = previous && extractMeal(previous).meal && extractMeal(segment).meal;
    if (own.calories != null && !own.text && before?.text && before.calories == null && !twoMeals) {
      out[out.length - 1] = `${previous} ${segment}`;
    } else {
      out.push(segment);
    }
  }
  return out;
}

/**
 * A segment's foods, cut after each stated number. A number covers what was
 * said in the same breath: "burger and fries 900 cal" is one entry at 900,
 * and "eggs 140 cal and toast" is eggs at 140 and a toast to work out.
 *
 * @returns {{text: string, stated: {calories: number, each: boolean}|null}[]}
 */
function cutAtCalories(text) {
  // "soup 200 cal with crackers": the number is still the dish's.
  const [, dish, clause, rest] = text.match(new RegExp(`^(.*?)(${WITH_SPLIT.source})(.*)$`)) || [];
  const said = dish ? takeCalories(dish) : null;
  if (said?.text && said.calories != null && takeCalories(rest).calories == null) {
    return [{ text: `${said.text}${clause}${rest}`, stated: said }];
  }

  const out = [];
  let open = [];
  const close = (stated) => {
    if (open.length) out.push({ text: open.join(' and '), stated });
    open = [];
  };
  for (const piece of splitOnAnd(text)) {
    const { text: food, calories, each } = takeCalories(piece);
    const stated = calories == null ? null : { calories, each };
    if (stated && (!food || !piece.startsWith(food))) {
      // Only a number, or "300 calories of chips": it says nothing about
      // the food before it.
      close(null);
      out.push({ text: food, stated });
      continue;
    }
    open.push(food);
    if (stated) close(stated);
  }
  close(null);
  return out;
}

/** A readable label for the log row. */
function describeEntry(dishText, components) {
  if (components.length === 0) return dishText;
  if (components.length === 1) return `${dishText} with ${components[0]}`;
  const last = components[components.length - 1];
  return `${dishText} with ${components.slice(0, -1).join(', ')} and ${last}`;
}

/**
 * Parse a description of what someone ate.
 *
 * @param {string} text  "a dozen nachos with beef and cheese", or a whole day
 * @param {{hour?: number, mealType?: string}} [options] local hour, for the
 *        meal guess; or `mealType`, the meal the person already picked (the
 *        meal card's "+ Add" — SIMPLE_AND_FULL_PLAN.md item 1), which beats
 *        the clock. A meal NAMED in the text ("eggs for breakfast") still
 *        wins over both: it is what he said.
 * @returns {{raw: string, normalized: string, entries: object[],
 *   dayHint: string|null, dayWords: string[]}} `dayHint` is 'yesterday',
 *   'day_before_yesterday', a weekday name, or null (today / not said).
 */
export function parseMealDescription(text, options = {}) {
  const normalized = normalizeQuery(text);
  const raw = String(text || '');
  if (!normalized) return { raw, normalized: '', entries: [], dayHint: null, dayWords: [] };

  const chosenMeal = MEAL_TYPES.has(options.mealType) ? options.mealType : null;
  const fallbackMeal = chosenMeal || mealFromHour(options.hour);
  const segments = joinCalories(joinAmounts(normalized).split(SEGMENT_SPLIT).map((s) => s.trim()).filter(Boolean));

  const entries = [];
  // A meal stated once carries forward: "breakfast: eggs, toast, coffee".
  let currentMeal = null;
  // "fried chicken, fries last night": a day word on one comma segment is
  // about the whole description. When no segment names a meal outright, the
  // first meal a day word implies covers every segment, so the plate is not
  // split across lunch and dinner. A stated meal still wins from its segment on.
  const whens = segments.map((s) => extractDayWords(s));
  const anyStatedMeal = whens.some((w) => w.text && extractMeal(w.text).meal);
  if (!anyStatedMeal) currentMeal = whens.map((w) => w.impliedMeal).find(Boolean) || null;
  // When, said in words ("last night", "on monday"). Never foods. The client
  // owns the date — it asks the person and sends one — so this is only a
  // hint about what to ask (Phase 3.17).
  let dayHint = null;
  const dayWords = [];

  for (const [segmentIndex, rawSegment] of segments.entries()) {
    const when = whens[segmentIndex];
    if (when.day && !dayHint) dayHint = when.day;
    dayWords.push(...when.phrases);
    const segment = when.text;
    if (!segment) continue;

    // A meal word in this segment wins; then what its day words imply ("last
    // night" is dinner), which carries forward the same way; then a meal
    // carried from earlier; then the meal the person picked; then the clock.
    const { meal, text: foodText } = extractMeal(segment);
    if (meal) currentMeal = meal;
    else if (when.impliedMeal) currentMeal = when.impliedMeal;
    if (!foodText) continue;

    const mealType = currentMeal || fallbackMeal;

    for (const { text: cutText, stated } of cutAtCalories(foodText)) {
      addEntries(cutText, stated, { mealType, segmentIndex });
    }
  }

  function addEntries(foodText, stated, { mealType, segmentIndex }) {
    if (!foodText) {
      entries.push({
        description: QUICK_ADD_NAME,
        dish: QUICK_ADD_NAME,
        components: [],
        servings: 1,
        unit: null,
        preparation: [],
        qualifiers: [],
        segmentIndex,
        mealType,
        isDish: false,
        headNoun: null,
        tokens: [],
        statedCalories: stated.calories,
        quickAdd: true
      });
      return;
    }

    // ── The rule: `with` outranks `and` ──────────────────────────────
    const withIndex = foodText.search(WITH_SPLIT);
    let dishText = foodText;
    let components = [];

    if (withIndex !== -1) {
      const match = foodText.match(WITH_SPLIT);
      dishText = foodText.slice(0, withIndex).trim();
      components = splitComponents(foodText.slice(withIndex + match[0].length));
    }

    // Anything before `with` may still be two standalone foods
    // ("eggs and toast with butter" — the butter is on the toast).
    // With a number for all of it, it stays one entry.
    const dishes = stated ? [dishText] : splitOnAnd(dishText).map((d) => d.trim()).filter(Boolean);

    dishes.forEach((dish, index) => {
      const fragment = parseFragment(dish);
      if (!fragment) return;
      const name = fragment.searchText.replaceAll(HALF_AND_HALF, 'half and half');

      // Components attach to the LAST dish before the `with`.
      const mine = index === dishes.length - 1 ? components : [];

      entries.push({
        description: describeEntry(name, mine),
        dish: name,
        components: mine,
        servings: fragment.servings,
        unit: fragment.unit,
        preparation: fragment.preparation,
        // "homemade", "my", "leftover" — stripped from `dish` because no
        // catalog indexes them, but kept here because they are exactly what
        // tells "homemade quesadilla" (his saved meal) apart from a
        // restaurant one. See savedItemMatcher.
        qualifiers: fragment.noise,
        // Which comma/meal-word segment this came from. Entries sharing one
        // were separated only by a top-level `and`, which is exactly the
        // split that tears a saved meal name like "Fat Boy's Burger and
        // Fries" in two; the saved-meal span check rejoins them.
        segmentIndex,
        mealType,
        isDish: fragment.isDish || endsWithDishNoun(fragment.searchText),
        headNoun: headNounOf(fragment.searchText),
        tokens: fragment.tokens,
        // The total for this entry, when the person gave it.
        ...(stated ? { statedCalories: Math.round(stated.calories * (stated.each ? fragment.servings : 1)) } : {})
      });
    });
  }

  return { raw, normalized, entries, dayHint, dayWords };
}

export default { parseMealDescription, mealFromHour, extractDayWords };

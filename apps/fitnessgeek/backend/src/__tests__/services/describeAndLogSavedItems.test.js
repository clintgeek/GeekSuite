/**
 * Saved meals and foods win — when the text really names them.
 *
 * Chef, 2026-09-22: "if I have homemade quesadilla saved as a meal/food, it
 * should use that before guessing at something else." He had a saved meal
 * called "Homemade Quesadilla" (seven component foods). Describing "homemade
 * quesadilla" never read it: meals were consulted by nothing on this path, and
 * the history lookup — which discards "homemade" as noise — would token-match
 * an old row called "Quesadillas" at 1,680 cal instead.
 *
 * The other half matters as much: matching must not be loose. "quesadilla"
 * alone is the restaurant one, and "chicken caesar salad" is not his saved
 * side of "chicken". A false saved match writes the wrong numbers under a
 * "this is yours" label, which is worse than the ordinary fallback.
 */
import { describe, test, expect, beforeEach, jest } from '@jest/globals';

const mod = (p) => new URL(p, import.meta.url).pathname;

const populateCalls = [];
const sharers = [];
const chain = (value) => {
  const self = {
    sort: () => self,
    limit: () => self,
    select: () => self,
    populate: (arg) => { populateCalls.push(arg); return self; },
    lean: async () => value,
    then: (resolve, reject) => Promise.resolve(value).then(resolve, reject)
  };
  return self;
};

const findOne = jest.fn(() => chain(null));
const find = jest.fn(() => chain([]));
const create = jest.fn(async (doc) => ({ ...doc, _id: 'food-new' }));
const mealFind = jest.fn(() => chain([]));
const savedLogs = [];
const estimateDishes = jest.fn(async () => ({ ok: false, dishes: [], reason: 'unavailable' }));

class FakeFoodLog {
  constructor(doc) { Object.assign(this, doc); }
  async save() {
    if (!this._id) { this._id = `log-${savedLogs.length + 1}`; savedLogs.push(this); }
    return this;
  }
}

// The household rule (C4) is unit-tested in householdAccess.test.js; here it
// only has to be the filter the meal's components are read through.
jest.unstable_mockModule(mod('../../services/householdAccess.js'), () => ({
  __esModule: true,
  householdMemberIds: async (userId) => (userId === 'u1' ? ['u-household'] : []),
  mealSharers: async () => new Map(sharers),
  foodReadableFilter: (userId, members) => ({ readableBy: [userId, ...members] }),
  default: {}
}));
jest.unstable_mockModule(mod('../../models/FoodItem.js'), () => ({
  __esModule: true,
  default: { findOne, find, create }
}));
jest.unstable_mockModule(mod('../../models/Meal.js'), () => ({
  __esModule: true,
  default: { find: mealFind }
}));
jest.unstable_mockModule(mod('../../models/FoodLog.js'), () => ({
  __esModule: true,
  default: FakeFoodLog
}));
jest.unstable_mockModule(mod('../../models/DailySummary.js'), () => ({
  __esModule: true,
  default: { updateFromLogs: async () => {} }
}));
jest.unstable_mockModule(mod('../../services/aiFoodService.js'), () => ({
  __esModule: true,
  default: {
    estimateDishes,
    judgeEntries: async () => ({ ok: false, verdicts: [] }),
    prepareClassificationInput: () => ({ detectedBrands: [] })
  }
}));
jest.unstable_mockModule(mod('../../services/unifiedFoodService.js'), () => ({
  __esModule: true,
  default: { search: async () => [] }
}));

const { logDescription } = await import('../../services/describeAndLogService.js');
const { matchSavedItem, matchSavedMealSpans } = await import('../../services/savedItemMatcher.js');
const { parseMealDescription } = await import('../../services/mealDescriptionParser.js');

const food = (id, name, calories, extra = {}) => ({
  _id: id,
  name,
  nutrition: { calories_per_serving: calories, protein_grams: 5, carbs_grams: 5, fat_grams: 5 },
  serving: { size: 1, unit: 'serving' },
  ...extra
});

// The real meal's shape, from Chef's data: components at fractional servings.
const quesadillaMeal = () => ({
  _id: 'meal-q',
  name: 'Homemade Quesadilla',
  meal_type: 'dinner',
  food_items: [
    { food_item_id: food('f-tortilla', 'Flour Tortillas BURRITO', 210), servings: 1 },
    { food_item_id: food('f-chicken', 'chicken', 220), servings: 1 },
    { food_item_id: food('f-cheese', 'cheese', 110), servings: 0.5 }
  ]
});

const estimated = (index, name, calories) => ({
  index,
  name,
  servingDescription: '1 plate',
  nutrition: { calories_per_serving: calories, protein_grams: 20, carbs_grams: 40, fat_grams: 20 },
  lowCalories: null,
  highCalories: null
});

const run = (text) => logDescription(text, { userId: 'u1', date: '2026-09-22', hour: 19, skipReview: true });
const entryOf = (text) => parseMealDescription(text, { hour: 19 }).entries[0];

/** Every described entry appears on at least one logged or skipped row. */
const everyEntryAccountedFor = (result) => {
  const seen = new Set([...result.logged, ...result.skipped].flatMap((row) => row.entryIndexes || [row.entryIndex]));
  for (let i = 0; i < result.requested; i += 1) {
    if (!seen.has(i)) return false;
  }
  return true;
};

beforeEach(() => {
  savedLogs.length = 0;
  populateCalls.length = 0;
  sharers.length = 0;
  findOne.mockReset().mockImplementation(() => chain(null));
  find.mockReset().mockImplementation(() => chain([]));
  create.mockClear();
  mealFind.mockReset().mockImplementation(() => chain([quesadillaMeal()]));
  estimateDishes.mockReset().mockImplementation(async () => ({ ok: false, dishes: [], reason: 'unavailable' }));
});

describe('whose food a saved meal may log (C4)', () => {
  // A meal he may read can hold a food of somebody who has left the household.
  const withDeparted = () => {
    const meal = quesadillaMeal();
    meal.food_items[2].food_item_id = food('f-cheese', 'cheese', 110, { user_id: 'u-gone', barcode: '12345', source: 'custom' });
    meal.food_items[0].food_item_id.user_id = 'u-household';
    return meal;
  };
  beforeEach(() => mealFind.mockImplementation(() => chain([withDeparted()])));

  test('a food he cannot read is logged as his own copy, and only that one is copied', async () => {
    const result = await run('homemade quesadilla');

    expect(create).toHaveBeenCalledTimes(1);
    const made = create.mock.calls[0][0];
    expect(made).toMatchObject({
      name: 'cheese', user_id: 'u1', copied_from: 'f-cheese', source: 'custom',
      serving: { size: 1, unit: 'serving' }, nutrition: expect.objectContaining({ calories_per_serving: 110 })
    });
    expect(made.barcode).toBeUndefined();
    expect(savedLogs.map((log) => log.food_item_id)).toEqual(['f-tortilla', 'f-chicken', 'food-new']);
    expect(savedLogs[2].servings).toBe(0.5);
    expect(result.skipped).toEqual([]);
  });

  test('an earlier copy is used, at the number he corrected on it', async () => {
    find.mockImplementation((filter) => chain(filter.$or ? [{
      _id: 'f-mine', user_id: 'u1', copied_from: 'f-cheese', name: 'cheese', source: 'custom',
      serving: { size: 1, unit: 'serving' }, nutrition: { calories_per_serving: 80 }, corrected_from: [110]
    }] : []));
    await run('homemade quesadilla');
    expect(create).not.toHaveBeenCalled();
    expect(savedLogs[2].food_item_id).toBe('f-mine');
    expect(savedLogs[2].nutrition.calories_per_serving).toBe(80);
  });

  test('a shared meal opens its foods the same way, and nothing else does', async () => {
    sharers.push(['u-household', 'Chef']);
    mealFind.mockImplementation(() => chain([{ ...withDeparted(), user_id: 'u-household' }]));
    await run('homemade quesadilla');
    expect(create).toHaveBeenCalledTimes(1);
    create.mockClear();
    await run('a bowl of soup');
    expect(create).not.toHaveBeenCalled();
  });
});

describe('a meal somebody in the household shares', () => {
  const theirs = () => ({ ...quesadillaMeal(), _id: 'meal-theirs', user_id: 'u-household' });
  const hers = () => ({ ...quesadillaMeal(), _id: 'meal-hers', user_id: 'u1' });

  test('is looked for only among the people who share', async () => {
    await run('homemade quesadilla');
    expect(mealFind).toHaveBeenLastCalledWith({ user_id: { $in: ['u1'] }, is_deleted: false });
    sharers.push(['u-household', 'Chef']);
    await run('homemade quesadilla');
    expect(mealFind).toHaveBeenLastCalledWith({ user_id: { $in: ['u1', 'u-household'] }, is_deleted: false });
  });

  test('logs as her own rows', async () => {
    sharers.push(['u-household', 'Chef']);
    mealFind.mockImplementation(() => chain([theirs()]));
    const result = await run('homemade quesadilla');
    expect(result.logged.map((row) => row.savedMeal.id)).toEqual(['meal-theirs', 'meal-theirs', 'meal-theirs']);
    expect(savedLogs.map((log) => log.user_id)).toEqual(['u1', 'u1', 'u1']);
  });

  test('loses to her own of the same name, however recently theirs was saved', async () => {
    sharers.push(['u-household', 'Chef']);
    mealFind.mockImplementation(() => chain([theirs(), hers()]));
    const result = await run('homemade quesadilla');
    expect(result.logged[0].savedMeal.id).toBe('meal-hers');
  });
});

describe('the matching rule', () => {
  const meals = [{ name: 'Homemade Quesadilla' }];

  test('the saved name, as said, matches', () => {
    expect(matchSavedItem(entryOf('a homemade quesadilla'), { meals })?.kind).toBe('meal');
    expect(matchSavedItem(entryOf('2 homemade quesadillas'), { meals })?.kind).toBe('meal');
  });

  test('"my" points at his own version and satisfies the qualifier', () => {
    expect(matchSavedItem(entryOf('my quesadilla'), { meals })?.kind).toBe('meal');
  });

  test('a bare "quesadilla" is NOT the homemade one — it may be a restaurant plate', () => {
    expect(matchSavedItem(entryOf('a quesadilla'), { meals })).toBeNull();
  });

  test('sharing a word is not naming it: "chicken caesar salad" is not his saved chicken', () => {
    const saved = {
      meals: [{ name: 'Chicken' }],
      foods: [{ name: 'Homemade Chicken' }]
    };
    expect(matchSavedItem(entryOf('chicken caesar salad'), saved)).toBeNull();
  });

  test('extra words fall through rather than guess (the trade-off, pinned)', () => {
    expect(matchSavedItem(entryOf('homemade quesadilla with extra guac'), { meals })).toBeNull();
  });

  test('a saved food is only eligible when a person named it "homemade"', () => {
    // A describe-minted row can hold a TOTAL ("a dozen nachos" → one row with
    // all twelve). Multiplying it by a new quantity is the double count, so
    // an unqualified custom food is left to the history lookup.
    const foods = [{ name: 'Nachos with beef' }];
    expect(matchSavedItem(entryOf('6 nachos with beef'), { foods })).toBeNull();
    expect(matchSavedItem(entryOf('homemade tamales'), { foods: [{ name: 'Homemade Tamales' }] })?.kind).toBe('food');
  });
});

describe('a saved meal in the text', () => {
  test('logs as its component foods, from his numbers, with no model call', async () => {
    const result = await run('a homemade quesadilla');

    expect(estimateDishes).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
    expect(result.skipped).toHaveLength(0);
    expect(result.logged.map((row) => row.name)).toEqual(['Flour Tortillas BURRITO', 'chicken', 'cheese']);
    for (const row of result.logged) {
      expect(row.source).toBe('saved-meal');
      expect(row.savedMeal).toEqual({ id: 'meal-q', name: 'Homemade Quesadilla' });
    }

    // Written exactly as logging the meal from the meals screen writes it.
    expect(savedLogs.map((log) => log.food_item_id)).toEqual(['f-tortilla', 'f-chicken', 'f-cheese']);
    expect(savedLogs.map((log) => log.servings)).toEqual([1, 1, 0.5]);
    expect(savedLogs.every((log) => log.notes === 'Added from meal: Homemade Quesadilla')).toBe(true);
    expect(savedLogs.every((log) => log.meal_type === 'dinner')).toBe(true);
    expect(savedLogs[1].nutrition.calories_per_serving).toBe(220);
  });

  test('a quantity scales every component', async () => {
    await run('2 homemade quesadillas');
    expect(savedLogs.map((log) => log.servings)).toEqual([2, 2, 1]);
  });

  test('beats an old history row the qualifier-blind lookup would have taken', async () => {
    // His real data: a "Quesadillas" row at 1,680 cal, which history's token
    // match finds for "homemade quesadilla" because it strips "homemade".
    find.mockImplementation(() => chain([food('f-old', 'Quesadillas', 1680)]));

    const result = await run('homemade quesadilla');

    expect(result.logged.every((row) => row.source === 'saved-meal')).toBe(true);
    expect(savedLogs.some((log) => log.food_item_id === 'f-old')).toBe(false);
  });

  test('a bare "quesadilla" does not use the saved meal', async () => {
    estimateDishes.mockImplementation(async () => ({ ok: true, dishes: [estimated(0, 'Quesadilla', 700)] }));

    const result = await run('quesadilla');

    expect(result.logged).toHaveLength(1);
    expect(result.logged[0].source).toBe('estimate');
    expect(savedLogs.some((log) => log.notes)).toBe(false);
  });

  test('a component that no longer exists is skipped by name, never dropped', async () => {
    const meal = quesadillaMeal();
    meal.food_items[2].food_item_id = null; // deleted food, dangling reference
    mealFind.mockImplementation(() => chain([meal]));

    const result = await run('homemade quesadilla and a coffee');

    expect(result.logged.filter((row) => row.source === 'saved-meal')).toHaveLength(2);
    expect(result.skipped).toContainEqual(expect.objectContaining({
      reason: 'missing-from-saved-meal',
      name: expect.stringContaining('Homemade Quesadilla')
    }));
    // The coffee's estimate declined, so it is skipped too — and every entry
    // he described is accounted for.
    expect(result.requested).toBe(2);
    expect(everyEntryAccountedFor(result)).toBe(true);
  });

  test('a saved meal sits alongside ordinary entries in one sentence', async () => {
    estimateDishes.mockImplementation(async () => ({ ok: true, dishes: [estimated(0, 'Coffee', 5)] }));

    const result = await run('homemade quesadilla and a coffee');

    // Only the coffee reached the model.
    expect(estimateDishes).toHaveBeenCalledTimes(1);
    expect(estimateDishes.mock.calls[0][0]).toHaveLength(1);
    expect(result.logged.map((row) => row.source)).toEqual(['saved-meal', 'saved-meal', 'saved-meal', 'estimate']);
    expect(everyEntryAccountedFor(result)).toBe(true);
  });
});

describe('part of a saved meal', () => {
  const said = async (text) => { await run(text); return savedLogs.map((l) => l.servings); };

  test.each([
    ['half my homemade quesadilla', [0.5, 0.5, 0.25]],
    ['a quarter of my homemade quesadilla', [0.25, 0.25, 0.125]],
    ['I had half of my homemade quesadilla', [0.5, 0.5, 0.25]],
    ['double my homemade quesadilla', [2, 2, 1]],
    ['1½ homemade quesadillas', [1.5, 1.5, 0.75]]
  ])('%s', async (text, servings) => {
    expect(await said(text)).toEqual(servings);
    expect(estimateDishes).not.toHaveBeenCalled();
  });

  test('a part under the smallest entry keeps what it comes to', async () => {
    const { logged } = await run('0.1 homemade quesadilla');
    expect(savedLogs.map((l) => l.servings)).toEqual([0.1, 0.1, 0.1]);
    expect(logged.map((r) => r.calories)).toEqual([21, 22, 6]);
    expect(savedLogs[2].nutrition.calories_per_serving).toBeCloseTo(55);
  });

  test('"double" in a name of its own, or on something not saved, is a name', async () => {
    mealFind.mockImplementation(() => chain([{ ...quesadillaMeal(), name: 'Double Quesadilla' }]));
    expect(await said('double quesadilla')).toEqual([1, 1, 0.5]);
    await run('double cheeseburger');
    expect(estimateDishes.mock.calls[0][0][0]).toMatchObject({ dish: 'double cheeseburger', servings: 1 });
  });
});

describe('a saved food in the text', () => {
  test('"2 homemade tamales" is two servings of his food, not a new estimate', async () => {
    mealFind.mockImplementation(() => chain([]));
    // loadSavedItems asks for his qualifier-named foods; history's own find
    // gets nothing.
    find.mockImplementation((query) => chain(
      query?.name instanceof RegExp ? [food('f-tamale', 'Homemade Tamales', 250)] : []
    ));

    const result = await run('2 homemade tamales');

    expect(estimateDishes).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
    expect(result.logged).toHaveLength(1);
    expect(result.logged[0]).toMatchObject({ source: 'saved-food', name: 'Homemade Tamales', loggedServings: 2 });
    expect(savedLogs[0].food_item_id).toBe('f-tamale');
  });
});

// Chef's real saved meal names, 2026-09-22. Half contain "and", which the
// parser splits into separate entries before any matching runs.
const REAL_MEALS = [
  'Home Breakfast Sandwich',
  "El P's Enchiladas Ranchera Plate and a Margarita",
  "Fat Boy's Burger and Fries",
  "Fat Boy's Burger and Fries",
  'Regular Home Breakfast',
  "El P's Rachero and Marg",
  'Shake Meal',
  'Homemade Quesadilla'
].map((name, i) => ({ _id: `meal-${i}`, name }));

/** What each entry of a sentence resolves to, by name ('-' for no saved meal). */
const whatMatches = (text) => {
  const entries = parseMealDescription(text, { hour: 12 }).entries;
  const out = entries.map(() => '-');
  const covered = new Set();
  for (const span of matchSavedMealSpans(entries, { meals: REAL_MEALS })) {
    for (let k = span.start; k <= span.end; k += 1) { out[k] = span.meal.name; covered.add(k); }
  }
  entries.forEach((entry, k) => {
    if (covered.has(k)) return;
    const hit = matchSavedItem(entry, { meals: REAL_MEALS });
    if (hit) out[k] = hit.meal.name;
  });
  return out;
};

describe('his real saved meals', () => {
  test.each([
    ["fat boy's burger and fries", ["Fat Boy's Burger and Fries", "Fat Boy's Burger and Fries"]],
    ["for lunch fat boy's burger and fries", ["Fat Boy's Burger and Fries", "Fat Boy's Burger and Fries"]],
    ["El P's Rachero and Marg", ["El P's Rachero and Marg", "El P's Rachero and Marg"]],
    ["el p's enchiladas ranchera plate and a margarita",
      ["El P's Enchiladas Ranchera Plate and a Margarita", "El P's Enchiladas Ranchera Plate and a Margarita"]]
  ])('a name with "and" in it is rejoined: %s', (text, expected) => {
    expect(whatMatches(text)).toEqual(expected);
  });

  test('a trailing extra item stays its own entry', () => {
    expect(whatMatches("fat boy's burger and fries and a coke"))
      .toEqual(["Fat Boy's Burger and Fries", "Fat Boy's Burger and Fries", '-']);
    expect(whatMatches("a coke and el p's rachero and marg"))
      .toEqual(['-', "El P's Rachero and Marg", "El P's Rachero and Marg"]);
  });

  test('eating verbs neither add nor block words', () => {
    expect(whatMatches('had my regular home breakfast')).toEqual(['Regular Home Breakfast']);
    expect(whatMatches('I ate a shake meal')).toEqual(['Shake Meal']);
  });

  test('what already worked still works', () => {
    expect(whatMatches('homemade quesadilla')).toEqual(['Homemade Quesadilla']);
    expect(whatMatches('2 homemade quesadillas')).toEqual(['Homemade Quesadilla']);
    expect(whatMatches('my quesadilla')).toEqual(['Homemade Quesadilla']);
    expect(whatMatches('home breakfast sandwich')).toEqual(['Home Breakfast Sandwich']);
    expect(whatMatches('a shake meal and a coffee')).toEqual(['Shake Meal', '-']);
  });

  test('regression: a bare quesadilla is still not the homemade one', () => {
    expect(whatMatches('a quesadilla')).toEqual(['-']);
    expect(whatMatches('had a quesadilla')).toEqual(['-']);
  });

  test('a span never forms across a comma, and a later quantity breaks it', () => {
    expect(whatMatches("fat boy's burger, fries")).toEqual(['-', '-']);
    expect(whatMatches("fat boy's burger and 3 fries")).toEqual(['-', '-']);
  });

  test('a span logs the meal once, accounts for BOTH entries, and estimates only the rest', async () => {
    const burger = {
      _id: 'meal-fb',
      name: "Fat Boy's Burger and Fries",
      meal_type: 'lunch',
      food_items: [
        { food_item_id: food('f-burger', 'Cheeseburger', 700), servings: 1 },
        { food_item_id: food('f-fries', 'French Fries', 400), servings: 1 }
      ]
    };
    mealFind.mockImplementation(() => chain([burger]));
    estimateDishes.mockImplementation(async () => ({ ok: true, dishes: [estimated(0, 'Coke', 140)] }));

    const result = await run("2 fat boy's burger and fries and a coke");

    expect(result.requested).toBe(3);
    // The model saw only the coke — "fries" was part of the meal's name.
    expect(estimateDishes).toHaveBeenCalledTimes(1);
    expect(estimateDishes.mock.calls[0][0].map((e) => e.dish)).toEqual(['coke']);
    expect(result.logged.map((row) => row.source)).toEqual(['saved-meal', 'saved-meal', 'estimate']);
    // The first entry's quantity is the meal's.
    expect(savedLogs.slice(0, 2).map((log) => log.servings)).toEqual([2, 2]);
    expect(savedLogs[0].notes).toBe("Added from meal: Fat Boy's Burger and Fries");
    expect(result.logged[0].entryIndexes).toEqual([0, 1]);
    expect(everyEntryAccountedFor(result)).toBe(true);
  });

  test('a span whose components all fail still accounts for every entry it consumed', async () => {
    mealFind.mockImplementation(() => chain([{
      _id: 'meal-fb',
      name: "Fat Boy's Burger and Fries",
      food_items: [{ food_item_id: null, servings: 1 }]
    }]));

    const result = await run("fat boy's burger and fries");

    expect(result.logged).toHaveLength(0);
    expect(result.skipped).toHaveLength(1);
    expect(result.skipped[0]).toMatchObject({ reason: 'missing-from-saved-meal', entryIndexes: [0, 1] });
    expect(everyEntryAccountedFor(result)).toBe(true);
    expect(estimateDishes).not.toHaveBeenCalled();
  });
});

describe('when the saved lookup fails', () => {
  test('the dish still logs by the ordinary path', async () => {
    mealFind.mockImplementation(() => { throw new Error('mongo down'); });
    estimateDishes.mockImplementation(async () => ({ ok: true, dishes: [estimated(0, 'Quesadilla', 700)] }));

    const result = await run('homemade quesadilla');

    expect(result.logged).toHaveLength(1);
    expect(result.logged[0].source).toBe('estimate');
  });
});

describe('a weight is not a number of saved meals or foods', () => {
  test('"6 oz homemade quesadilla" is not six quesadillas', async () => {
    estimateDishes.mockImplementation(async () => ({ ok: true, dishes: [estimated(0, 'Quesadilla', 480)] }));
    const result = await run('6 oz homemade quesadilla');
    expect(result.logged).toHaveLength(1);
    expect(result.logged[0]).toMatchObject({ source: 'estimate', calories: 480 });
  });

  test('a saved food with a weight is converted, and a count still multiplies', async () => {
    mealFind.mockImplementation(() => chain([]));
    find.mockImplementation(() => chain([food('f-chili', 'Homemade Chili', 200, { serving: { size: 8, unit: 'oz' } })]));

    expect((await run('12 oz homemade chili')).logged[0]).toMatchObject({ source: 'saved-food', loggedServings: 1.5, calories: 300 });
    expect((await run('2 homemade chili')).logged[0]).toMatchObject({ source: 'saved-food', loggedServings: 2 });
  });
});

/**
 * describeAndLogService — resolution order, and the rails that guard the log.
 *
 * The order is the design: his own history first (free, consistent, and the
 * common path within weeks), then published facts for anything branded, and
 * only then a model estimate. Getting that order wrong costs money, latency,
 * and the internal consistency of his log.
 *
 * Plan: DOCS/THE_DESCRIBE_AND_LOG_PLAN.md §3.
 */

import { describe, test, expect, beforeEach, jest } from '@jest/globals';

const mod = (p) => new URL(p, import.meta.url).pathname;

const chain = (value) => {
  const self = {
    sort: () => self,
    limit: () => self,
    select: () => self,
    lean: async () => value,
    then: (resolve, reject) => Promise.resolve(value).then(resolve, reject)
  };
  return self;
};

const findOne = jest.fn(() => chain(null));
const find = jest.fn(() => chain([]));
const create = jest.fn(async (doc) => ({ ...doc, _id: 'food-new' }));
const savedLogs = [];
const updateFromLogs = jest.fn(async () => {});
const estimateDishes = jest.fn(async () => ({ ok: false, dishes: [], reason: 'unavailable' }));
const judgeEntries = jest.fn(async () => ({ ok: false, verdicts: [], reason: 'unavailable' }));
const unifiedSearch = jest.fn(async () => []);

class FakeFoodLog {
  constructor(doc) { Object.assign(this, doc); }
  async save() {
    if (!this._id) { this._id = `log-${savedLogs.length + 1}`; savedLogs.push(this); }
    return this;
  }
}
FakeFoodLog.findOne = jest.fn(async ({ _id }) => savedLogs.find((l) => l._id === _id) || null);

// Household lookups hit UserSettings; none of these tests is about that.
jest.unstable_mockModule(mod('../../services/householdAccess.js'), () => ({
  __esModule: true,
  householdMemberIds: async () => [],
  mealSharers: async () => new Map(),
  foodReadableFilter: () => ({}),
  default: {}
}));
jest.unstable_mockModule(mod('../../models/FoodItem.js'), () => ({
  __esModule: true,
  default: { findOne, find, create, findOrCreate: async (doc) => ({ ...doc, _id: 'food-catalog' }) }
}));
jest.unstable_mockModule(mod('../../models/FoodLog.js'), () => ({
  __esModule: true,
  default: FakeFoodLog
}));
// No saved meals, so the saved step matches nothing and these tests exercise
// history → catalog → estimate. Saved items: describeAndLogSavedItems.test.js.
jest.unstable_mockModule(mod('../../models/Meal.js'), () => ({
  __esModule: true,
  default: { find: () => ({ ...chain([]), populate() { return this; } }) }
}));
jest.unstable_mockModule(mod('../../models/DailySummary.js'), () => ({
  __esModule: true,
  default: { updateFromLogs }
}));
jest.unstable_mockModule(mod('../../services/aiFoodService.js'), () => ({
  __esModule: true,
  default: {
    estimateDishes,
    judgeEntries,
    prepareClassificationInput: (input) => ({
      detectedBrands: /kroger|pure protein|mcdonald/i.test(input) ? ['Kroger'] : []
    })
  }
}));
jest.unstable_mockModule(mod('../../services/unifiedFoodService.js'), () => ({
  __esModule: true,
  default: { search: unifiedSearch }
}));

const { default: logger } = await import('../../config/logger.js');
const logInfo = jest.spyOn(logger, 'info');
const { logDescription, findInHistory, reviewLoggedEntries, usableRange } = await import('../../services/describeAndLogService.js');

const estimated = (index, name, calories, extra = {}) => ({
  index,
  name,
  servingDescription: '1 plate',
  nutrition: { calories_per_serving: calories, protein_grams: 20, carbs_grams: 40, fat_grams: 20 },
  lowCalories: null,
  highCalories: null,
  ...extra
});

const run = (text) => logDescription(text, { userId: 'u1', date: '2026-09-15', hour: 19, skipReview: true });

beforeEach(() => {
  savedLogs.length = 0;
  judgeEntries.mockImplementation(async () => ({ ok: false, verdicts: [], reason: 'unavailable' }));
  findOne.mockImplementation(() => chain(null));
  find.mockImplementation(() => chain([]));
  unifiedSearch.mockImplementation(async () => []);
  estimateDishes.mockImplementation(async () => ({ ok: false, dishes: [], reason: 'unavailable' }));
});

describe('the nachos plate', () => {
  test('is logged as ONE row, at the quantity he said', async () => {
    estimateDishes.mockImplementation(async () => ({
      ok: true,
      dishes: [estimated(0, 'Nachos with beef, chicken and cheese', 1150)]
    }));

    const result = await run('a dozen nachos with beef and chicken and cheese');

    expect(result.logged).toHaveLength(1);
    expect(result.logged[0]).toMatchObject({
      // Filed with its amount: the row holds all twelve nachos' worth.
      name: '12 nachos with beef, chicken and cheese',
      servings: 12,
      mealType: 'dinner',
      source: 'estimate'
    });
    // The model is asked about the dish, never about its toppings separately.
    expect(estimateDishes).toHaveBeenCalledTimes(1);
    expect(estimateDishes.mock.calls[0][0]).toHaveLength(1);
  });

  test('recomputes the daily summary once, not once per row', async () => {
    estimateDishes.mockImplementation(async () => ({
      ok: true,
      dishes: [estimated(0, 'Eggs', 140), estimated(1, 'Toast', 90)]
    }));

    await run('eggs and toast');
    expect(updateFromLogs).toHaveBeenCalledTimes(1);
  });
});

describe('resolution order', () => {
  test('his own history wins, and costs no model call', async () => {
    findOne.mockImplementation(() => chain({
      _id: 'food-history',
      name: 'nachos with beef, chicken and cheese',
      nutrition: { calories_per_serving: 1100, protein_grams: 50, carbs_grams: 90, fat_grams: 60 },
      serving: { size: 1, unit: 'plate' }
    }));

    const result = await run('a dozen nachos with beef and chicken and cheese');

    expect(result.logged[0].source).toBe('history');
    // Reused at face value: the stored row is already twelve nachos' worth.
    expect(result.logged[0].calories).toBe(1100);
    expect(result.logged[0].loggedServings).toBe(1);
    expect(estimateDishes).not.toHaveBeenCalled();
    // Reuses the existing catalog row rather than minting a duplicate.
    expect(create).not.toHaveBeenCalled();
  });

  test('a branded item resolves against published facts, not a guess', async () => {
    unifiedSearch.mockImplementation(async () => [{
      id: 'cat-1',
      name: 'Kroger Chicken Tenders',
      source: 'fatsecret',
      nutrition: { calories_per_serving: 220, protein_grams: 14, carbs_grams: 16, fat_grams: 11 }
    }]);

    const result = await run('kroger chicken tenders');

    expect(result.logged[0].source).toBe('catalog');
    expect(estimateDishes).not.toHaveBeenCalled();
  });

  test('an unbranded dish never bothers the catalog', async () => {
    estimateDishes.mockImplementation(async () => ({
      ok: true, dishes: [estimated(0, 'Nachos', 900)]
    }));

    await run('nachos');
    expect(unifiedSearch).not.toHaveBeenCalled();
  });
});

describe('the rails guard the log', () => {
  test('an absurd estimate is skipped, not written', async () => {
    // The model is asked for the TOTAL, so 41 flautas comes back as one
    // five-figure number rather than a sane per-item one.
    estimateDishes.mockImplementation(async () => ({
      ok: true,
      dishes: [estimated(0, 'Beef flautas', 9020)]
    }));

    const result = await logDescription('41 beef flautas', { userId: 'u1', date: '2026-09-15', hour: 19, skipReview: true });

    expect(result.logged).toHaveLength(0);
    expect(result.skipped[0].reason).toBe('absurd-total-calories');
    expect(savedLogs).toHaveLength(0);
  });

  test('a merely large plate is written, and marked for a second look', async () => {
    estimateDishes.mockImplementation(async () => ({
      ok: true, dishes: [estimated(0, 'Full rack of ribs', 2800)]
    }));

    const result = await run('a full rack of ribs');

    expect(result.logged).toHaveLength(1);
    expect(result.logged[0].needsJudge).toBe(true);
  });
});

describe('asking a question', () => {
  test('only when the spread actually moves the day', async () => {
    estimateDishes.mockImplementation(async () => ({
      ok: true,
      dishes: [
        estimated(0, 'Nachos', 900, { lowCalories: 400, highCalories: 1400 }),
        estimated(1, 'Fries', 400, { lowCalories: 380, highCalories: 510 })
      ]
    }));

    const result = await run('nachos, fries');

    expect(result.questions).toHaveLength(1);
    expect(result.questions[0].name).toBe('Nachos');
  });
});

describe('when the model is unavailable', () => {
  test('nothing is invented and nothing is written', async () => {
    const result = await run('some dish nobody has heard of');

    expect(result.logged).toHaveLength(0);
    expect(savedLogs).toHaveLength(0);
    expect(updateFromLogs).not.toHaveBeenCalled();
  });
});

describe('findInHistory', () => {
  test('matches the same words in a different order', async () => {
    findOne.mockImplementation(() => chain(null));
    find.mockImplementation(() => chain([
      { _id: 'f1', name: 'nachos with cheese and beef' }
    ]));

    const hit = await findInHistory('u1', 'nachos with beef and cheese');
    expect(hit?.match).toBe('tokens');
  });

  test('is null for a user with no history', async () => {
    expect(await findInHistory('u1', 'nachos')).toBeNull();
    expect(await findInHistory(null, 'nachos')).toBeNull();
  });
});


describe('the background judge', () => {
  const logOneEstimate = async (calories) => {
    estimateDishes.mockImplementation(async () => ({
      ok: true, dishes: [estimated(0, 'Pepperoni pizza', calories)]
    }));
    const result = await run('two slices of pepperoni pizza');
    return result.logged;
  };

  test('rewrites an entry the judge says is a factor out', async () => {
    const logged = await logOneEstimate(1200);
    judgeEntries.mockImplementation(async () => ({
      ok: true,
      verdicts: [{ index: 0, reasonable: false, betterCalories: 570, why: 'two slices is about 570' }]
    }));

    const out = await reviewLoggedEntries(logged, { userId: 'u1', date: '2026-09-15' });

    expect(out).toEqual({ reviewed: 1, corrected: 1 });
    const row = savedLogs[0];
    // 570/1200 = 0.475, applied to calories AND macros so they stay coherent.
    expect(row.nutrition.calories_per_serving).toBe(570);
    expect(row.nutrition.protein_grams).toBeCloseTo(9.5, 1);
    expect(row.notes).toMatch(/Adjusted 1200 → 570 cal on review: two slices is about 570/);
    expect(updateFromLogs).toHaveBeenCalled();
  });

  test('moves fiber, sugar and sodium too, and unknown stays unknown', async () => {
    estimateDishes.mockImplementation(async () => ({
      ok: true,
      dishes: [estimated(0, 'Ramen', 1400, {
        nutrition: { calories_per_serving: 1400, protein_grams: 40, carbs_grams: 160, fat_grams: 60, fiber_grams: 6, sugar_grams: null, sodium_mg: 3000 }
      })]
    }));
    const { logged } = await run('a big bowl of ramen');
    judgeEntries.mockImplementation(async () => ({
      ok: true, verdicts: [{ index: 0, reasonable: false, betterCalories: 700, why: '' }]
    }));
    await reviewLoggedEntries(logged, { userId: 'u1', date: '2026-09-15' });
    expect(savedLogs[0].nutrition).toMatchObject({ calories_per_serving: 700, fiber_grams: 3, sugar_grams: null, sodium_mg: 1500 });
  });

  test('never rescales an entry she already adjusted while the judge was thinking', async () => {
    const logged = await logOneEstimate(1200);
    judgeEntries.mockImplementation(async () => {
      // She answers the portion question ("Smaller · ~800") before the
      // judge comes back: the gateway rewrites the row's nutrition.
      savedLogs[0].nutrition = { ...savedLogs[0].nutrition, calories_per_serving: 800, protein_grams: 13.3 };
      return { ok: true, verdicts: [{ index: 0, reasonable: false, betterCalories: 570, why: 'two slices is about 570' }] };
    });

    const out = await reviewLoggedEntries(logged, { userId: 'u1', date: '2026-09-15' });

    expect(out.corrected).toBe(0);
    expect(savedLogs[0].nutrition.calories_per_serving).toBe(800);
    expect(savedLogs[0].nutrition.protein_grams).toBe(13.3);
    expect(savedLogs[0].notes).toBeUndefined();
  });

  test('never rescales an entry whose servings she changed', async () => {
    const logged = await logOneEstimate(1200);
    judgeEntries.mockImplementation(async () => {
      savedLogs[0].servings = 2;
      return { ok: true, verdicts: [{ index: 0, reasonable: false, betterCalories: 570, why: '' }] };
    });

    expect((await reviewLoggedEntries(logged, { userId: 'u1', date: '2026-09-15' })).corrected).toBe(0);
    expect(savedLogs[0].nutrition.calories_per_serving).toBe(1200);
  });

  test('leaves a merely imprecise entry alone', async () => {
    // 960 vs 1220 is 27% — Chef calls that noise at the week level.
    const logged = await logOneEstimate(1220);
    judgeEntries.mockImplementation(async () => ({
      ok: true, verdicts: [{ index: 0, reasonable: false, betterCalories: 960, why: 'a bit high' }]
    }));

    const out = await reviewLoggedEntries(logged, { userId: 'u1', date: '2026-09-15' });

    expect(out.corrected).toBe(0);
    expect(savedLogs[0].nutrition.calories_per_serving).toBe(1220);
    expect(savedLogs[0].notes).toBeUndefined();
  });

  test('never judges history or catalog entries', async () => {
    const out = await reviewLoggedEntries([
      { logId: 'a', source: 'history', name: 'Nachos', calories: 1100 },
      { logId: 'b', source: 'catalog', name: 'Kroger tenders', calories: 220 }
    ], { userId: 'u1', date: '2026-09-15' });

    expect(out).toEqual({ reviewed: 0, corrected: 0 });
    expect(judgeEntries).not.toHaveBeenCalled();
  });

  test('a verdict of reasonable changes nothing', async () => {
    const logged = await logOneEstimate(570);
    judgeEntries.mockImplementation(async () => ({
      ok: true, verdicts: [{ index: 0, reasonable: true, betterCalories: null, why: '' }]
    }));

    expect((await reviewLoggedEntries(logged, { userId: 'u1', date: '2026-09-15' })).corrected).toBe(0);
  });

  test('an unavailable judge is not an error', async () => {
    const logged = await logOneEstimate(1200);
    expect(await reviewLoggedEntries(logged, { userId: 'u1', date: '2026-09-15' }))
      .toEqual({ reviewed: 0, corrected: 0 });
    expect(savedLogs[0].nutrition.calories_per_serving).toBe(1200);
  });

  test('logging does not wait on the judge', async () => {
    let released;
    judgeEntries.mockImplementation(() => new Promise((r) => { released = r; }));
    estimateDishes.mockImplementation(async () => ({
      ok: true, dishes: [estimated(0, 'Pizza', 600)]
    }));

    // No skipReview: the detached review is left hanging and must not block.
    const result = await logDescription('pizza', { userId: 'u1', date: '2026-09-15', hour: 19 });

    expect(result.logged).toHaveLength(1);
    released?.({ ok: false, verdicts: [] });
  });
});

/**
 * The one question is only asked when it can be answered.
 *
 * Plan §3.8 gates on the spread being wide enough to move the day. That is
 * necessary and, as of 2026-09-16, not sufficient: asked for genuine
 * uncertainty, `allam-2-7b` returned 0–1000 for pancakes and 0–2400 for
 * nachos. The spread clears any threshold you like and the low end is zero,
 * so the question would have rendered "Smaller · ~0 cal" — not a choice
 * anybody can make.
 *
 * An unusable range is treated as no opinion: nothing is asked and the
 * estimate stands, exactly as when a model gives no range at all.
 */
describe('usableRange', () => {
  const range = (lowCalories, highCalories) => ({ lowCalories, highCalories });

  test('accepts a real range around the logged value', () => {
    expect(usableRange(range(400, 1200), 800)).toBe(true);
  });

  test('refuses a zero lower bound, however wide the spread', () => {
    // The live case. 0–1000 is padding, not uncertainty.
    expect(usableRange(range(0, 1000), 500)).toBe(false);
    expect(usableRange(range(0, 2400), 1200)).toBe(false);
  });

  test('refuses a negative or inverted range', () => {
    expect(usableRange(range(-100, 900), 500)).toBe(false);
    expect(usableRange(range(1200, 400), 800)).toBe(false);
  });

  test('refuses a range the logged value sits outside', () => {
    // If the number we wrote is not inside the model's own bounds, the bounds
    // are describing something else.
    expect(usableRange(range(400, 900), 1500)).toBe(false);
    expect(usableRange(range(400, 900), 100)).toBe(false);
  });

  test('refuses a spread too narrow to be worth a tap', () => {
    // Regular vs large fries is not a question (§3.8).
    expect(usableRange(range(500, 700), 600)).toBe(false);
  });

  test('refuses a missing or non-numeric range', () => {
    expect(usableRange(range(null, null), 500)).toBe(false);
    expect(usableRange(range(undefined, 1200), 500)).toBe(false);
    expect(usableRange({}, 500)).toBe(false);
    expect(usableRange(null, 500)).toBe(false);
  });
});

// SIMPLE_AND_FULL_PLAN.md item 1: a meal card's "+ Add" (and the voice button
// inside it) already knows which meal this is. The 7pm clock says dinner.
describe('a meal the caller already chose', () => {
  test('is the meal the rows are written to', async () => {
    estimateDishes.mockImplementation(async () => ({
      ok: true,
      dishes: [estimated(0, 'Eggs', 140), estimated(1, 'Toast', 90)]
    }));

    const result = await logDescription('eggs and toast', {
      userId: 'u1', date: '2026-09-15', hour: 19, mealType: 'breakfast', skipReview: true
    });

    expect(result.logged.map((row) => row.mealType)).toEqual(['breakfast', 'breakfast']);
    expect(savedLogs.map((row) => row.meal_type)).toEqual(['breakfast', 'breakfast']);
  });
});

describe('the amount he said', () => {
  const oneEstimate = (name, calories) => estimateDishes.mockImplementation(async () => ({
    ok: true, dishes: [estimated(0, name, calories)]
  }));
  /** A catalog of his own rows, found by exact name the way Mongo would. */
  const history = (...rows) => findOne.mockImplementation((filter) => chain(rows.find((r) => filter.name.test(r.name)) || null));
  const bagel = { _id: 'f-bagel', name: 'Bagel', nutrition: { calories_per_serving: 280 }, serving: { size: 1, unit: 'bagel' } };

  test('half a bagel does not reuse the row for a whole one', async () => {
    history(bagel);
    oneEstimate('Bagel', 140);

    const result = await run('half a bagel');

    expect(result.logged[0]).toMatchObject({ source: 'estimate', calories: 140, loggedServings: 1 });
  });

  test('a cup of oatmeal does not reuse the row for plain "oatmeal"', async () => {
    history({ ...bagel, _id: 'f-oat', name: 'Oatmeal' });
    oneEstimate('Oatmeal', 160);

    expect((await run('a cup of oatmeal')).logged[0].source).toBe('estimate');
  });

  test('an amount is filed under a name that says so, and is found again', async () => {
    oneEstimate('Bagel', 140);
    await run('half a bagel');
    const minted = create.mock.calls.at(-1)[0];
    expect(minted.name).toBe('Half bagel');

    history({ ...minted, _id: 'f-half' });
    estimateDishes.mockClear();
    const again = await run('half a bagel');
    expect(again.logged[0]).toMatchObject({ source: 'history', calories: 140, loggedServings: 1 });
    expect(estimateDishes).not.toHaveBeenCalled();

    // And a whole bagel must not find the half.
    oneEstimate('Bagel', 280);
    expect((await run('a bagel')).logged[0]).toMatchObject({ source: 'estimate', calories: 280 });
  });

  test('a weight becomes the serving of the row it mints, logged once', async () => {
    oneEstimate('Chicken breast', 280);
    const result = await run('6 oz chicken breast');

    expect(create.mock.calls.at(-1)[0]).toMatchObject({ name: '6 oz chicken breast', serving: { size: 6, unit: 'oz' } });
    expect(result.logged[0]).toMatchObject({ calories: 280, loggedServings: 1 });
  });

  const tenders = (serving) => unifiedSearch.mockImplementation(async () => [{
    id: 'cat-1', name: 'Kroger Chicken Tenders', source: 'fatsecret', serving,
    nutrition: { calories_per_serving: 220, protein_grams: 14, carbs_grams: 16, fat_grams: 11 }
  }]);

  test('6 oz of a branded food served by the 3 oz is two servings, not six', async () => {
    tenders({ size: 3, unit: 'oz' });
    const result = await run('6 oz kroger chicken tenders');
    expect(result.logged[0]).toMatchObject({ source: 'catalog', loggedServings: 2, calories: 440 });
  });

  test('a weight the brand cannot be measured in is estimated, not guessed', async () => {
    tenders({ size: 1, unit: 'serving' });
    oneEstimate('Kroger chicken tenders', 430);
    const result = await run('6 oz kroger chicken tenders');
    expect(result.logged[0]).toMatchObject({ source: 'estimate', loggedServings: 1, calories: 430 });
  });

  describe('a count of a branded food, against what the catalog calls a serving', () => {
    const catalogFood = (name, serving, calories) => unifiedSearch.mockImplementation(async () => [{
      id: 'cat-1', name, source: 'fatsecret', serving, nutrition: { calories_per_serving: calories }
    }]);

    test.each([
      // [said, catalog name, serving, kcal per serving, servings logged, kcal logged]
      ['10 mcdonalds nuggets', 'McDonalds Nuggets', { size: 4, unit: 'pieces' }, 170, 2.5, 425], // was 10 servings, 1,700
      ['10 mcdonalds nuggets', 'McDonalds Nuggets', { size: 1, unit: '4 pieces (64 g)' }, 170, 2.5, 425],
      ['8 mcdonalds nuggets', 'McDonalds Nuggets', { size: 4, unit: '4 nuggets' }, 170, 2, 340],
      ['2 mcdonalds cheeseburgers', 'McDonalds Cheeseburger', { size: 1, unit: '1 burger (119 g)' }, 300, 2, 600],
      ['2 kroger chicken tenders', 'Kroger Chicken Tenders', { size: 1, unit: 'serving' }, 220, 2, 440],
      ['half a mcdonalds cheeseburger', 'McDonalds Cheeseburger', { size: 1, unit: 'sandwich' }, 300, 0.5, 150],
      ['4 slices of kroger bread', 'Kroger Bread', { size: 2, unit: 'slices' }, 140, 2, 280],
      ['2 servings of kroger cereal', 'Kroger Cereal', { size: 30, unit: 'g' }, 110, 2, 220],
      ['mcdonalds nuggets', 'McDonalds Nuggets', { size: 4, unit: 'pieces' }, 170, 1, 170],
      ['kroger chicken tenders', 'Kroger Chicken Tenders', { size: 3, unit: 'oz' }, 220, 1, 220]
    ])('"%s" of %s by %j at %d kcal is %d servings, %d kcal', async (said, name, serving, each, servings, total) => {
      catalogFood(name, serving, each);
      expect((await run(said)).logged[0]).toMatchObject({ source: 'catalog', loggedServings: servings, calories: total });
    });

    test.each([
      // A weight says nothing about how much one of them is.
      ['2 mcdonalds big macs', 'McDonalds Big Macs', { size: 100, unit: 'g' }], // was 200 g
      ['a mcdonalds big mac', 'McDonalds Big Mac', { size: 100, unit: 'g' }], // was 100 g
      ['2 kroger chicken tenders', 'Kroger Chicken Tenders', { size: 3, unit: 'oz' }],
      ['2 kroger chicken tenders', 'Kroger Chicken Tenders', { size: 1, unit: '3 oz (85 g)' }],
      ['3 kroger burritos', 'Kroger Burritos', { size: 1, unit: '1/2 cup' }],
      // Nor do these.
      ['10 mcdonalds nuggets', 'McDonalds Nuggets', { size: 1, unit: 'package' }],
      ['10 mcdonalds nuggets', 'McDonalds 10 Piece Nuggets', { size: 1, unit: 'serving' }],
      ['2 kroger pizzas', 'Kroger Pizza', { size: 1, unit: 'slice' }],
      ['a bowl of kroger cereal', 'Kroger Cereal', { size: 30, unit: 'g' }]
    ])('"%s" of %s by %j is estimated, and says so', async (said, name, serving) => {
      catalogFood(name, serving, 250);
      oneEstimate(name, 777);
      expect((await run(said)).logged[0]).toMatchObject({ source: 'estimate', estimated: true, loggedServings: 1, calories: 777 });
    });
  });
});

test('the log line says how much was described, not what', async () => {
  logInfo.mockClear();
  await run('a very private milkshake');
  const [fields] = logInfo.mock.calls.find(([, message]) => message === 'Described meal logged');
  expect(fields).toMatchObject({ textLength: 'a very private milkshake'.length, entries: 1 });
  expect(JSON.stringify(logInfo.mock.calls)).not.toMatch(/milkshake/);
});

describe('a guess is stored as a guess', () => {
  test('an estimate marks its entry, its food and its reply', async () => {
    estimateDishes.mockImplementation(async () => ({ ok: true, dishes: [estimated(0, 'Ramen', 550)] }));
    const { logged } = await run('ramen');
    expect(create).toHaveBeenLastCalledWith(expect.objectContaining({ source: 'ai' }));
    expect(savedLogs[0].estimated).toBe(true);
    expect(logged[0].estimated).toBe(true);
  });

  const reuse = async (source) => {
    findOne.mockImplementation(() => chain({ _id: 'f1', name: 'Ramen', source, nutrition: { calories_per_serving: 550 } }));
    const { logged } = await run('ramen');
    expect(logged[0].source).toBe('history');
    return logged[0].estimated;
  };

  test('logging that food again is still a guess', async () => {
    expect(await reuse('ai')).toBe(true);
    expect(savedLogs[0].estimated).toBe(true);
  });

  test('a food a person made is not, and the entry makes no claim', async () => {
    expect(await reuse('custom')).toBe(false);
    expect(savedLogs[0]).not.toHaveProperty('estimated');
  });
});

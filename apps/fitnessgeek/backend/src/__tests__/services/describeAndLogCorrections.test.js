/**
 * Corrections that stick, on the describe path: log, correct, describe again.
 * The models are a small in-memory store that applies the filters and updates
 * it is given, so a second description really reads what the first one left.
 */
import { describe, test, expect, beforeEach, jest } from '@jest/globals';

const mod = (p) => new URL(p, import.meta.url).pathname;
const get = (doc, path) => path.split('.').reduce((o, k) => o?.[k], doc);
const matches = (doc, filter) => Object.entries(filter).every(([key, want]) => {
  const have = get(doc, key);
  if (want instanceof RegExp) return want.test(have || '');
  if (want?.$in) return want.$in.map(String).includes(String(have));
  if (want?.$type) return have != null;
  return want === null ? have == null : String(have) === String(want);
});
const chain = (value) => {
  const self = { sort: () => self, limit: () => self, select: () => self, populate: () => self, lean: async () => value };
  return self;
};

let foods = [];
let logs = [];
let meals = [];
const FoodItem = {
  findOne: (f) => chain(foods.find((d) => matches(d, f)) || null),
  find: (f) => chain(foods.filter((d) => matches(d, f))),
  create: async (doc) => {
    const row = { is_deleted: false, ...doc, _id: `food-${foods.length + 1}` };
    foods.push(row);
    return row;
  },
  updateOne: async (f, { $set, $push }) => {
    const row = foods.find((d) => matches(d, f));
    if (!row) return;
    Object.assign(row, $set);
    for (const [k, v] of Object.entries($push || {})) row[k] = [...(row[k] || []), v];
  }
};
class FoodLog {
  constructor(doc) { Object.assign(this, doc); }
  async save() {
    if (!this._id) { this._id = `log-${logs.length + 1}`; logs.push(this); }
    return this;
  }
  static async findOne(f) { return logs.find((d) => matches(d, f)) || null; }
  static async exists(f) { return logs.find((d) => matches(d, f)) || null; }
}
const estimateDishes = jest.fn();
const judgeEntries = jest.fn();

const mock = (path, value) => jest.unstable_mockModule(mod(path), () => ({ __esModule: true, ...value }));
mock('../../services/householdAccess.js', { householdMemberIds: async () => [], mealSharers: async () => new Map(), foodReadableFilter: () => ({}) });
mock('../../models/FoodItem.js', { default: FoodItem });
mock('../../models/FoodLog.js', { default: FoodLog });
mock('../../models/Meal.js', { default: { find: () => chain(meals) } });
mock('../../models/DailySummary.js', { default: { updateFromLogs: async () => {} } });
mock('../../services/aiFoodService.js', {
  default: { estimateDishes, judgeEntries, prepareClassificationInput: () => ({ detectedBrands: [] }) }
});
mock('../../services/unifiedFoodService.js', { default: { search: async () => [] } });

const { logDescription, reviewLoggedEntries } = await import('../../services/describeAndLogService.js');

const N = (calories) => ({
  calories_per_serving: calories, protein_grams: 20, carbs_grams: 40, fat_grams: 20, fiber_grams: 4, sugar_grams: null, sodium_mg: null
});
const describeIt = async (text) => {
  const { logged } = await logDescription(text, { userId: 'u1', date: '2026-10-15', hour: 12, skipReview: true });
  await reviewLoggedEntries(logged, { userId: 'u1' });
  return logged;
};
const own = (over) => ({ user_id: 'u1', is_deleted: false, source: 'custom', serving: { size: 1, unit: 'serving' }, ...over });

beforeEach(() => {
  foods = [];
  logs = [];
  meals = [];
  estimateDishes.mockReset().mockImplementation(async () => ({
    ok: true, dishes: [{ index: 0, name: 'Beef ramen', servingDescription: '1 bowl', nutrition: N(1000), lowCalories: null, highCalories: null }]
  }));
  judgeEntries.mockReset().mockImplementation(async () => ({ ok: true, verdicts: [] }));
});

describe('the judge corrects the food with the entry', () => {
  beforeEach(() => {
    judgeEntries.mockImplementationOnce(async () => ({ ok: true, verdicts: [{ index: 0, reasonable: false, betterCalories: 500, why: 'too high' }] }));
  });

  test('so the next describe starts from the judge\'s number, still an estimate, not judged twice', async () => {
    await describeIt('beef ramen');
    expect(foods[0]).toMatchObject({
      source: 'ai', corrected_from: [1000], nutrition: { calories_per_serving: 500, protein_grams: 10, fiber_grams: 2, sodium_mg: null }
    });
    const [again] = await describeIt('beef ramen');
    expect(again).toMatchObject({ source: 'history', calories: 500, estimated: true });
    expect(again.beingChecked).toBeUndefined();
    expect(logs[1].nutrition.calories_per_serving).toBe(500);
    expect(judgeEntries).toHaveBeenCalledTimes(1);
  });

  test('but not a food a person has given a number to since', async () => {
    const { logged } = await logDescription('beef ramen', { userId: 'u1', date: '2026-10-15', hour: 12, skipReview: true });
    Object.assign(foods[0], { source: 'custom', nutrition: N(800) });
    await reviewLoggedEntries(logged, { userId: 'u1' });
    expect(foods[0].nutrition).toEqual(N(800));
  });
});

describe('what counts as accepted', () => {
  test('an estimate he logged and left alone is not judged again', async () => {
    await describeIt('beef ramen');
    await describeIt('beef ramen');
    expect(estimateDishes).toHaveBeenCalledTimes(1);
    expect(judgeEntries).toHaveBeenCalledTimes(1);
  });

  test('one whose only entry he changed is judged again, and the judge can correct it', async () => {
    await describeIt('beef ramen');
    logs[0].nutrition = N(600);
    judgeEntries.mockImplementationOnce(async () => ({ ok: true, verdicts: [{ index: 0, reasonable: false, betterCalories: 550, why: '' }] }));
    const [again] = await describeIt('beef ramen');
    expect(again).toMatchObject({ source: 'history', beingChecked: true });
    expect(logs[1].nutrition.calories_per_serving).toBe(550);
    expect(foods[0].nutrition.calories_per_serving).toBe(550);
  });

  test('a corrected number (the food is his now) is used and never doubted', async () => {
    await describeIt('beef ramen');
    Object.assign(foods[0], { source: 'custom', nutrition: N(400), corrected_from: [1000] });
    const [again] = await describeIt('beef ramen');
    expect(again).toMatchObject({ calories: 400, estimated: false });
    expect(judgeEntries).toHaveBeenCalledTimes(1);
  });
});

describe('an old total filed under a bare name', () => {
  const total = (over) => own({ _id: 'old', name: 'Beef ramen', nutrition: N(3000), serving: { size: 1, unit: '3 bowls ramen' }, ...over });

  test('is passed over when no amount is said, and the new row is found after that', async () => {
    foods = [total()];
    expect((await describeIt('beef ramen'))[0]).toMatchObject({ source: 'estimate', calories: 1000 });
    expect((await describeIt('beef ramen'))[0]).toMatchObject({ source: 'history', calories: 1000 });
  });

  test.each([
    ['a person has corrected it', { corrected_from: [3500] }],
    ['it is one of something', { serving: { size: 1, unit: '1 bowl ramen' } }],
    ['the count is not of this food', { serving: { size: 1, unit: '16 oz bowl' } }],
    ['the count is in the size, as a person enters it', { serving: { size: 3, unit: 'bowls ramen' } }]
  ])('is still used when %s', async (_, over) => {
    foods = [total(over)];
    expect((await describeIt('beef ramen'))[0]).toMatchObject({ source: 'history', calories: 3000 });
  });
});

describe('a saved meal, named in a description', () => {
  test('logs its own numbers, the corrected ones, and otherwise the food\'s', async () => {
    const part = (id, over = {}) => own({ _id: id, name: id, source: 'ai', nutrition: N(500), ...over });
    foods = [own({ _id: 'mine', name: 'b', version_of: 'b', nutrition: N(420), corrected_from: [500] })];
    meals = [{
      _id: 'm', name: 'Usual lunch', meal_type: 'lunch', food_items: [
        { food_item_id: part('a'), servings: 1, nutrition: N(300) },
        { food_item_id: part('b'), servings: 2, nutrition: N(500) },
        { food_item_id: part('c'), servings: 1 }
      ]
    }];
    const rows = await describeIt('usual lunch');
    expect(rows.map((r) => [r.nutrition.calories_per_serving, r.estimated])).toEqual([[300, false], [420, false], [500, true]]);
    expect(logs.map((l) => l.food_item_id)).toEqual(['a', 'b', 'c']);
  });
});

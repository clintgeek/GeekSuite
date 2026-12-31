/**
 * A number of calories the person stated is the number that is logged: no
 * model, no second opinion, and it belongs to the food it was said with.
 */
import { describe, test, expect, beforeEach, jest } from '@jest/globals';

const mod = (p) => new URL(p, import.meta.url).pathname;
const chain = (value) => {
  const self = { sort: () => self, limit: () => self, select: () => self, populate: () => self, lean: async () => value };
  return self;
};

let foods = [];
let logs = [];
const FoodItem = {
  findOne: (f) => chain(foods.find((d) => f.name.test(d.name)) || null),
  find: (f) => chain(f.name || f.version_of ? [] : foods),
  create: async (doc) => { const row = { ...doc, _id: `food-${foods.length + 1}` }; foods.push(row); return row; },
  updateOne: async (f, { $set, $push }) => {
    const row = foods.find((d) => d._id === f._id && d.source === f.source);
    if (row) Object.assign(row, $set, { corrected_from: [$push.corrected_from] });
  }
};
class FoodLog {
  constructor(doc) { Object.assign(this, doc); }
  async save() { this._id = `log-${logs.length + 1}`; logs.push(this); return this; }
  static async exists() { return true; }
}
const estimateDishes = jest.fn();
const judgeEntries = jest.fn(async () => ({ ok: true, verdicts: [] }));
const mock = (path, value) => jest.unstable_mockModule(mod(path), () => ({ __esModule: true, ...value }));
mock('../../services/householdAccess.js', { householdMemberIds: async () => [], mealSharers: async () => new Map(), foodReadableFilter: () => ({}) });
mock('../../models/FoodItem.js', { default: FoodItem });
mock('../../models/FoodLog.js', { default: FoodLog });
mock('../../models/Meal.js', { default: { find: () => chain([]) } });
mock('../../models/DailySummary.js', { default: { updateFromLogs: async () => {} } });
mock('../../services/aiFoodService.js', { default: { estimateDishes, judgeEntries, prepareClassificationInput: () => ({ detectedBrands: [] }) } });
mock('../../services/unifiedFoodService.js', { default: { search: async () => [] } });

const { logDescription } = await import('../../services/describeAndLogService.js');
const { parseMealDescription } = await import('../../services/mealDescriptionParser.js');
const { parseFoodQuery } = await import('../../services/foodQueryParser.js');

const parsed = (text) => parseMealDescription(text, { hour: 12 }).entries
  .map((e) => [e.description, e.statedCalories ?? null]);
const say = (text) => logDescription(text, { userId: 'u1', date: '2026-10-15', hour: 12 });

beforeEach(() => {
  foods = [];
  logs = [];
  judgeEntries.mockClear();
  estimateDishes.mockReset().mockImplementation(async (entries) => ({
    ok: true,
    dishes: entries.map((e, index) => ({ index, name: e.dish, servingDescription: '1', nutrition: { calories_per_serving: 90, protein_grams: 6 }, lowCalories: null, highCalories: null }))
  }));
});

describe('which number belongs to what', () => {
  test.each([
    ['300 calories', [['Quick add', 300]]],
    ['300 cal', [['Quick add', 300]]],
    ['1,200 kcal', [['Quick add', 1200]]],
    ['quesadilla, 450 cal', [['quesadilla', 450]]],
    ['quesadilla 450 calories', [['quesadilla', 450]]],
    ['quesadilla (450 kcal)', [['quesadilla', 450]]],
    ['300 calories of chips', [['chips', 300]]],
    ['eggs, toast 200 cal', [['eggs', null], ['toast', 200]]],
    ['eggs 140 cal and toast', [['eggs', 140], ['toast', null]]],
    ['eggs and 300 calories', [['eggs', null], ['Quick add', 300]]],
    ['burger and fries 900 cal', [['burger and fries', 900]]],
    ['soup 200 cal with crackers', [['soup with crackers', 200]]],
    ['nachos with beef and cheese 800 cal', [['nachos with beef and cheese', 800]]],
    ['2 cookies 100 cal each', [['cookies', 200]]],
    ['2 slices pizza 600 cal', [['pizza', 600]]],
    ['eggs for breakfast, 500 cal for lunch', [['eggs', null], ['Quick add', 500]]]
  ])('%s', (text, want) => {
    expect(parsed(text)).toEqual(want);
  });

  test.each([
    '100 calorie pack of almonds', 'zero calorie soda', '0 calorie soda', '100 cal pack of almonds'
  ])('%s states nothing: the words name the food', (text) => {
    expect(parsed(text)).toEqual([[text, null]]);
    expect(parseMealDescription(text).entries[0].servings).toBe(1);
  });

  test('the list under the box looks for the food, not the number', () => {
    expect(parseFoodQuery('quesadilla, 450 cal').fragments.map((f) => f.searchText)).toEqual(['quesadilla']);
    expect(parseFoodQuery('300 calories').fragments).toEqual([]);
  });
});

describe('fractions written as one character', () => {
  test.each([['½ cup rice', 0.5], ['1½ cups rice', 1.5], ['1½cups rice', 1.5], ['2 ¼ cups rice', 2.25]])('%s', (text, servings) => {
    expect(parseMealDescription(text).entries[0]).toMatchObject({ servings, unit: 'cup', dish: 'rice' });
  });
});

describe('what is logged', () => {
  test('the number as said, no model asked, and the rest not known', async () => {
    const { logged } = await say('quesadilla, 450 cal');
    expect(estimateDishes).not.toHaveBeenCalled();
    expect(judgeEntries).not.toHaveBeenCalled();
    expect(logged).toEqual([expect.objectContaining({ name: 'Quesadilla', calories: 450, estimated: false, source: 'stated' })]);
    expect(logs[0]).toMatchObject({
      servings: 1, estimated: false,
      nutrition: { calories_per_serving: 450, protein_grams: null, carbs_grams: null, fat_grams: null, sodium_mg: null }
    });
    expect(foods[0].source).toBe('custom');
  });

  test('only the food it was said with skips the estimate', async () => {
    const { logged } = await say('eggs, toast 200 cal');
    expect(estimateDishes.mock.calls[0][0].map((e) => e.dish)).toEqual(['eggs']);
    expect(logged.map((r) => [r.name, r.calories, r.estimated])).toEqual([['eggs', 90, true], ['Toast', 200, false]]);
  });

  test('a bare number is one "Quick add" food, however often', async () => {
    await say('300 calories');
    await say('150 cal');
    expect(foods).toHaveLength(1);
    expect(logs.map((l) => [l.food_item_id, l.nutrition.calories_per_serving])).toEqual([['food-1', 300], ['food-1', 150]]);
  });

  test('it corrects an estimate of the same food, and leaves a number of his own alone', async () => {
    foods = [{ _id: 'q', name: 'Quesadilla', source: 'ai', nutrition: { calories_per_serving: 700 } }];
    await say('quesadilla 450 cal');
    expect(foods[0]).toMatchObject({ source: 'custom', corrected_from: [700], nutrition: { calories_per_serving: 450 } });
    await say('quesadilla 500 cal');
    expect(foods[0].nutrition.calories_per_serving).toBe(450);
    expect(logs.map((l) => l.nutrition.calories_per_serving)).toEqual([450, 500]);
  });

  test('more of a food he has numbers for has more of everything in it', async () => {
    foods = [{ _id: 'q', name: 'Quesadilla', source: 'custom', nutrition: { calories_per_serving: 300, protein_grams: 20, sodium_mg: null } }];
    await say('quesadilla 450 cal');
    expect(logs[0].nutrition).toMatchObject({ calories_per_serving: 450, protein_grams: 30, sodium_mg: null });
    await say('quesadilla 0 cal');
    expect(logs[1]).toMatchObject({ food_item_id: 'food-2', nutrition: { calories_per_serving: 0 } });
  });
});

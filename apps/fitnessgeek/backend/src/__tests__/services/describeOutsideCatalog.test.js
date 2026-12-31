/**
 * A branded food found only in an outside catalog comes back with that
 * catalog's id, which is not the id of anything here. The entry is checked by
 * the real FoodLog schema, because the id is what it used to trip on.
 */
import { test, expect, beforeEach, jest } from '@jest/globals';
import mongoose from 'mongoose';
import { createFoodLogSchema } from '@geeksuite/schemas/fitnessgeek/foodLog';

const mod = (p) => new URL(p, import.meta.url).pathname;
const chain = (value) => {
  const self = { sort: () => self, limit: () => self, select: () => self, populate: () => self, lean: async () => value };
  return self;
};
const ROW = '64b000000000000000000001';
const OWN = '64b000000000000000000002';

const saved = [];
const FoodLog = mongoose.model('OutsideCatalogLog', createFoodLogSchema(mongoose));
FoodLog.prototype.save = async function save() {
  const error = this.validateSync();
  if (error) throw error;
  saved.push(this);
  return this;
};
const findOrCreate = jest.fn();
const create = jest.fn(async (doc) => ({ ...doc, _id: OWN }));
const search = jest.fn();
const mock = (path, value) => jest.unstable_mockModule(mod(path), () => ({ __esModule: true, ...value }));
mock('../../services/householdAccess.js', { householdMemberIds: async () => [], mealSharers: async () => new Map(), foodReadableFilter: () => ({}) });
mock('../../models/FoodItem.js', { default: { findOne: () => chain(null), find: () => chain([]), findOrCreate, create } });
mock('../../models/FoodLog.js', { default: FoodLog });
mock('../../models/Meal.js', { default: { find: () => chain([]) } });
mock('../../models/DailySummary.js', { default: { updateFromLogs: async () => {} } });
mock('../../services/aiFoodService.js', { default: { estimateDishes: async () => ({ ok: false, dishes: [] }), judgeEntries: async () => ({ ok: true, verdicts: [] }), prepareClassificationInput: () => ({ detectedBrands: ['Kroger'] }) } });
mock('../../services/unifiedFoodService.js', { default: { search } });

const { logDescription } = await import('../../services/describeAndLogService.js');

const found = (id) => ({
  id, name: 'Chicken Tenders', brand: 'Kroger', source: 'usda', source_id: '555', barcode: '',
  serving: { size: 1, unit: 'serving' }, nutrition: { calories_per_serving: 220 }, relevanceScore: 900
});
const say = () => logDescription('kroger chicken tenders', { userId: 'u1', date: '2026-10-15', hour: 12 });

beforeEach(() => {
  saved.length = 0;
  create.mockClear();
  findOrCreate.mockReset().mockResolvedValue({ _id: ROW, user_id: null });
});

// "usda_1234567" is twelve characters, which an ObjectId accepts as one.
test.each(['usda_555', 'usda_1234567', 'fatsecret_9'])('%s is logged against a row of ours', async (id) => {
  search.mockResolvedValue([found(id)]);
  const { logged, skipped } = await say();
  expect(skipped).toEqual([]);
  expect(logged[0]).toMatchObject({ source: 'catalog', calories: 220 });
  expect(String(saved[0].food_item_id)).toBe(ROW);
  expect(findOrCreate.mock.calls[0][0]).toMatchObject({ name: 'Chicken Tenders', brand: 'Kroger', source: 'usda', source_id: '555' });
});

test('a row already here is used as it is', async () => {
  search.mockResolvedValue([found(ROW)]);
  await say();
  expect(String(saved[0].food_item_id)).toBe(ROW);
  expect(findOrCreate).not.toHaveBeenCalled();
});

test("another person's private food is not borrowed", async () => {
  search.mockResolvedValue([found('usda_555')]);
  findOrCreate.mockResolvedValue({ _id: ROW, user_id: 'someone-else' });
  await say();
  expect(String(saved[0].food_item_id)).toBe(OWN);
});

/**
 * A described meal sent again after the ten-minute memory is gone: a phone that
 * was out of signal overnight. The rows carry the request's key, so the repeat
 * finds them, writes nothing and asks no model anything.
 *
 * The real route, service, parser and FoodLog schema; the collection is an
 * array that enforces the one index this depends on.
 */
import { describe, test, expect, beforeEach, afterEach, jest } from '@jest/globals';
import express from 'express';
import request from 'supertest';
import mongoose from 'mongoose';

const mod = (p) => new URL(p, import.meta.url).pathname;
const oid = (n) => String(n).padStart(24, '0');

const updateFromLogs = jest.fn(async () => {});
const estimateDishes = jest.fn();
let foods = [];
let meals = [];
const chain = (value) => {
  const self = { sort: () => self, limit: () => self, select: () => self, populate: () => self, lean: async () => value };
  return self;
};

jest.unstable_mockModule(mod('../../middleware/auth.js'), () => ({
  authenticateToken: (req, _res, next) => { req.user = { id: req.header('x-test-user') || 'heather' }; next(); },
  optionalAuth: (_req, _res, next) => next()
}));
jest.unstable_mockModule(mod('../../models/DailySummary.js'), () => ({ __esModule: true, default: { updateFromLogs } }));
jest.unstable_mockModule(mod('../../models/UserSettings.js'), () => ({ __esModule: true, default: {} }));
jest.unstable_mockModule(mod('../../models/Meal.js'), () => ({ __esModule: true, default: { find: () => chain(meals) } }));
jest.unstable_mockModule(mod('../../models/FoodItem.js'), () => ({
  __esModule: true,
  default: {
    findOne: () => chain(null),
    find: () => chain([]),
    create: async (doc) => { const food = { ...doc, _id: new mongoose.Types.ObjectId() }; foods.push(food); return food; }
  }
}));
jest.unstable_mockModule(mod('../../services/householdAccess.js'), () => ({
  __esModule: true, householdMemberIds: async () => [], mealSharers: async () => new Map(), foodReadableFilter: (userId) => ({ owner: userId })
}));
jest.unstable_mockModule(mod('../../services/unifiedFoodService.js'), () => ({ __esModule: true, default: { search: async () => [] } }));
jest.unstable_mockModule(mod('../../services/aiFoodService.js'), () => ({
  __esModule: true,
  default: {
    estimateDishes,
    judgeEntries: async () => ({ ok: false, verdicts: [] }),
    prepareClassificationInput: () => ({ detectedBrands: [] })
  }
}));

const { default: FoodLog } = await import('../../models/FoodLog.js');
const { default: logRoutes } = await import('../../routes/logRoutes.js');

let rows = [];
let beforeInsert = null;
// The one lookup under test, read off the filter the service really sends.
FoodLog.find = ({ user_id: user, client_id: { $regex } }) => {
  const found = rows.filter((r) => r.user_id === user && new RegExp($regex).test(r.client_id || ''));
  return chain(found.map((r) => ({ ...r, food_item_id: foods.find((f) => String(f._id) === String(r.food_item_id)) || null })));
};
FoodLog.collection.insertOne = async (doc) => {
  if (beforeInsert) { const go = beforeInsert; beforeInsert = null; go(doc); }
  if (doc.client_id && rows.some((r) => r.user_id === doc.user_id && r.client_id === doc.client_id)) {
    throw Object.assign(new Error('E11000 duplicate key error index: user_id_1_client_id_1'), { code: 11000 });
  }
  rows.push({ ...doc });
  return { acknowledged: true, insertedId: doc._id };
};

const estimates = (known) => async (entries) => ({
  ok: true,
  dishes: entries.flatMap((entry, index) => (known[entry.dish] ? [{
    index, name: entry.dish, servingDescription: 'serving',
    nutrition: { calories_per_serving: known[entry.dish], protein_grams: 10, carbs_grams: 10, fat_grams: 10 },
    lowCalories: null, highCalories: null
  }] : []))
});

const app = express();
app.use(express.json());
app.use('/api/logs', logRoutes);
let n = 0;
const freshKey = () => `5f0c9a3e-2222-4222-8333-${String(++n).padStart(12, '0')}`;
const describeIt = (key, { text = 'eggs, toast', user } = {}) => {
  const req = request(app).post('/api/logs/describe').send({ text, date: '2026-12-28', hour: 8 });
  if (key) req.set('Idempotency-Key', key);
  if (user) req.set('x-test-user', user);
  return req;
};

let clock;
const elevenMinutesLater = () => {
  const now = Date.now();
  clock = jest.spyOn(Date, 'now').mockReturnValue(now + 11 * 60 * 1000);
};

beforeEach(() => {
  rows = [];
  foods = [];
  meals = [];
  beforeInsert = null;
  updateFromLogs.mockClear();
  estimateDishes.mockReset().mockImplementation(estimates({ eggs: 140, toast: 90 }));
});
afterEach(() => clock?.mockRestore());

describe('a description sent again after the memory of it has expired', () => {
  test('writes nothing, asks nothing, and answers with the same entries', async () => {
    const key = freshKey();
    const first = await describeIt(key);
    expect(first.status).toBe(200);
    expect(first.body.data.logged).toHaveLength(2);
    elevenMinutesLater();

    const again = await describeIt(key);
    expect(again.status).toBe(200);
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(rows).toHaveLength(2);
    expect(estimateDishes).toHaveBeenCalledTimes(1);

    const was = first.body.data;
    const now = again.body.data;
    expect(Object.keys(now).sort()).toEqual(Object.keys(was).sort());
    for (const same of ['logIds', 'skipped', 'totalCalories', 'dayHint', 'dayWords']) expect(now[same]).toEqual(was[same]);
    const kept = (row) => [row.logId, row.foodId, row.servings, row.loggedServings, row.mealType, row.calories, row.estimated, row.entryIndex];
    expect(now.logged.map(kept)).toEqual(was.logged.map(kept));
  });

  test('the food that never made it in is still named, not passed off as logged', async () => {
    estimateDishes.mockImplementation(estimates({ eggs: 140 }));
    const key = freshKey();
    const first = await describeIt(key, { text: 'eggs, kombucha' });
    expect(first.body.data.skipped.map((s) => s.name)).toEqual(['kombucha']);
    elevenMinutesLater();
    const again = await describeIt(key, { text: 'eggs, kombucha' });
    expect(again.body.data.logged).toHaveLength(1);
    expect(again.body.data.skipped.map((s) => s.name)).toEqual(['kombucha']);
  });

  test('a saved meal comes back as the same foods, under its name', async () => {
    const food = (id, name) => ({ _id: oid(id), name, nutrition: { calories_per_serving: 100, protein_grams: 5 }, serving: { size: 1, unit: 'serving' } });
    foods = [food(1, 'Tortilla'), food(2, 'Cheese')];
    meals = [{ _id: oid(9), name: 'Homemade Quesadilla', meal_type: 'dinner', food_items: foods.map((f) => ({ food_item_id: f, servings: 1 })) }];
    const key = freshKey();
    const first = await describeIt(key, { text: 'homemade quesadilla' });
    expect(first.body.data.logged).toHaveLength(2);
    elevenMinutesLater();
    const again = await describeIt(key, { text: 'homemade quesadilla' });
    expect(rows).toHaveLength(2);
    expect(again.body.data.logIds).toEqual(first.body.data.logIds);
    // One meal: the rows share an id, and a food described beside it doesn't.
    const [mealLogId] = first.body.data.logged.map((r) => r.mealLogId);
    expect(mealLogId).toBeTruthy();
    expect(rows.map((r) => r.meal_log_id)).toEqual([mealLogId, mealLogId]);
    expect(again.body.data.logged.map((r) => r.mealLogId)).toEqual([mealLogId, mealLogId]);
    await describeIt(freshKey(), { text: 'homemade quesadilla, eggs' });
    const later = rows.slice(2).map((r) => r.meal_log_id);
    expect(later).toEqual([later[0], later[0], undefined]);
    expect(later[0]).not.toBe(mealLogId);
    expect(again.body.data.logged.map((r) => r.savedMeal.name)).toEqual(['Homemade Quesadilla', 'Homemade Quesadilla']);
  });

  test("the same key is nothing to anybody else, and a new key logs again", async () => {
    const key = freshKey();
    await describeIt(key);
    elevenMinutesLater();
    await describeIt(key, { user: 'chef' });
    await describeIt(freshKey());
    expect(rows).toHaveLength(6);
  });

  test('without a key nothing is stored about it, and two presses are two logs', async () => {
    await describeIt(null);
    await describeIt(null);
    expect(rows).toHaveLength(4);
    expect(rows.every((r) => r.client_id === undefined)).toBe(true);
  });
});

test('another copy that lands while this one is working: the stored rows are the answer', async () => {
  // Another process wrote the first food between this one's lookup and its insert.
  beforeInsert = (doc) => rows.push({ ...doc, _id: new mongoose.Types.ObjectId(oid(77)) });
  const res = await describeIt(freshKey());
  expect(res.status).toBe(200);
  expect(rows).toHaveLength(2);
  expect(res.body.data.logIds).toEqual(rows.map((r) => String(r._id)));
  expect(res.body.data.skipped).toEqual([]);
});

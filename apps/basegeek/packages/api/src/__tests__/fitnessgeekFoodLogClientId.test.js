/**
 * A food log written twice is stored once. A phone with no signal keeps the
 * write and sends it until it hears back, so the same `clientId` arrives again
 * whenever an answer was lost. Against a real collection, because the unique
 * index is what decides when two copies arrive together.
 */
import { jest } from '@jest/globals';
import mongoose from 'mongoose';

const { default: FoodItem } = await import('../graphql/fitnessgeek/models/FoodItem.js');
const { default: FoodLog } = await import('../graphql/fitnessgeek/models/FoodLog.js');
const { default: Meal } = await import('../graphql/fitnessgeek/models/Meal.js');
const { default: DailySummary } = await import('../graphql/fitnessgeek/models/DailySummary.js');
const { default: UserSettings } = await import('../graphql/fitnessgeek/models/UserSettings.js');
const { resolvers } = await import('../graphql/fitnessgeek/resolvers.js');

const M = resolvers.Mutation;
const ALICE = String(new mongoose.Types.ObjectId());
const BOB = String(new mongoose.Types.ObjectId());
const ctx = (id = ALICE) => ({ user: { id } });
const DAY = '2026-12-28';
const KEY = '5f0c9a3e-1111-4222-8333-000000000001';
const ids = async (result) => (await Promise.all([result].flat())).map((l) => String(l._id));

let food;
let meal;

beforeAll(async () => {
  await FoodLog.db.asPromise();
  await FoodLog.init();
}, 60000);

beforeEach(async () => {
  const make = (name, calories) => FoodItem.create({
    name, user_id: ALICE, source: 'custom', serving: { size: 1, unit: 'serving' }, nutrition: { calories_per_serving: calories },
  });
  food = await make('Oats', 150);
  const milk = await make('Milk', 50);
  const honey = await make('Honey', 60);
  meal = await Meal.create({
    user_id: ALICE, name: 'Porridge', meal_type: 'breakfast',
    food_items: [food, milk, honey].map((f) => ({ food_item_id: f._id, servings: 1 })),
  });
});

afterEach(async () => {
  jest.restoreAllMocks();
  await Promise.all([FoodItem, FoodLog, Meal, DailySummary, UserSettings].map((m) => m.deleteMany({})));
});

afterAll(async () => {
  await FoodLog.db.close();
  try {
    const { getAIGeekConnection } = await import('../config/database.js');
    await getAIGeekConnection().close();
  } catch { /* not opened */ }
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
});

const input = () => ({ food_item_id: String(food._id), log_date: DAY, meal_type: 'breakfast', servings: 1 });
/** Each of the three writes, with how many rows one of them makes. */
const writes = [
  ['addFoodLog', 1, (clientId, user) => M.addFoodLog(null, { input: input(), clientId }, ctx(user))],
  ['logMeal', 3, (clientId, user) => M.logMeal(null, { mealId: String(meal._id), date: DAY, clientId }, ctx(user))],
  ['copyFitnessMeal', 3, (clientId, user) => M.copyFitnessMeal(null, { from_date: '2026-12-01', to_date: DAY, clientId }, ctx(user))],
];

describe.each(writes)('%s', (name, made, write) => {
  const onDay = () => FoodLog.countDocuments({ log_date: new Date(`${DAY}T00:00:00Z`) });
  beforeEach(async () => {
    if (name !== 'copyFitnessMeal') return;
    await M.logMeal(null, { mealId: String(meal._id), date: '2026-12-01' }, ctx());
  });

  test('a repeat returns the same rows and adds none', async () => {
    const first = await ids(await write(KEY));
    expect(first).toHaveLength(made);
    expect(await ids(await write(KEY))).toEqual(first);
    expect(await onDay()).toBe(made);
  });

  test('two copies at once make one set of rows, and both get it', async () => {
    // Both look before either writes, so only the index can tell them apart.
    const find = FoodLog.find.bind(FoodLog);
    let waiting = [];
    let looked = 0;
    jest.spyOn(FoodLog, 'find').mockImplementation((filter, ...rest) => {
      const query = find(filter, ...rest);
      if (!filter?.client_id || looked >= 2) return query;
      looked += 1;
      const exec = query.exec.bind(query);
      query.exec = async (...args) => {
        const rows = await exec(...args);
        await new Promise((go) => { waiting.push(go); if (waiting.length === 2) waiting.forEach((g) => g()); });
        return rows;
      };
      return query;
    });
    const [a, b] = await Promise.all([write(KEY), write(KEY)]);
    expect(looked).toBe(2);
    expect(await onDay()).toBe(made);
    expect(await ids(a)).toEqual(await ids(b));
    expect(await ids(a)).toHaveLength(made);
  });

  test('without a clientId, two calls are two writes', async () => {
    await write(undefined);
    await write(null);
    expect(await onDay()).toBe(made * 2);
    expect(await FoodLog.countDocuments({ client_id: { $exists: true } })).toBe(0);
  });

  test('a repeat brings back nothing that was removed since', async () => {
    if (made === 1) return;
    const [gone, ...left] = await ids(await write(KEY));
    await M.deleteFoodLog(null, { id: gone }, ctx());
    expect(await ids(await write(KEY))).toEqual(left);
  });
});

test('the same id from somebody else is their own write', async () => {
  await M.addFoodLog(null, { input: input(), clientId: KEY }, ctx());
  const theirs = await FoodItem.create({ name: 'Rice', user_id: BOB, source: 'custom', serving: { size: 1, unit: 'serving' }, nutrition: { calories_per_serving: 200 } });
  const log = await M.addFoodLog(null, { input: { ...input(), food_item_id: String(theirs._id) }, clientId: KEY }, ctx(BOB));
  expect(log.user_id).toBe(BOB);
  expect(await FoodLog.countDocuments({})).toBe(2);
});

test('a repeat answers after the meal itself was deleted, and the rows keep the meal’s order', async () => {
  const first = await M.logMeal(null, { mealId: String(meal._id), date: DAY, clientId: KEY }, ctx());
  await Meal.deleteMany({});
  const again = await M.logMeal(null, { mealId: String(meal._id), date: DAY, clientId: KEY }, ctx());
  expect(again.map((l) => l.food_item_id.name)).toEqual(['Oats', 'Milk', 'Honey']);
  expect(await ids(again)).toEqual(await ids(first));
  const listed = await FoodLog.getLogsForDate(ALICE, DAY);
  expect(listed.map((l) => l.food_item_id.name)).toEqual(['Honey', 'Milk', 'Oats']);
});

test('an id that is only spaces, or far too long, is refused', async () => {
  await expect(M.addFoodLog(null, { input: input(), clientId: '  ' }, ctx())).rejects.toMatchObject({ extensions: { code: 'BAD_USER_INPUT' } });
  await expect(M.addFoodLog(null, { input: input(), clientId: 'x'.repeat(101) }, ctx())).rejects.toThrow();
  expect(await FoodLog.countDocuments({})).toBe(0);
});

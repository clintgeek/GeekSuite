/**
 * `FoodLog.estimated`: is this entry's number a guess? It has to follow the
 * guess everywhere the guess goes, stop at the first number a person sets, and
 * say nothing at all about entries it knows nothing about.
 */
import mongoose from 'mongoose';
import { ApolloServer } from '@apollo/server';

const { typeDefs, resolvers } = await import('../graphql/index.js');
const { default: FoodItem } = await import('../graphql/fitnessgeek/models/FoodItem.js');
const { default: FoodLog } = await import('../graphql/fitnessgeek/models/FoodLog.js');
const { default: Meal } = await import('../graphql/fitnessgeek/models/Meal.js');
const { default: DailySummary } = await import('../graphql/fitnessgeek/models/DailySummary.js');

const ME = String(new mongoose.Types.ObjectId());
const DAY = '2026-10-15';
const RAMEN = { calories_per_serving: 550, protein_grams: 20, carbs_grams: 70, fat_grams: 20, fiber_grams: 3, sugar_grams: null, sodium_mg: null };

let server;
const ok = async (query, variables = {}) => {
  const res = await server.executeOperation({ query, variables }, { contextValue: { user: { id: ME } } });
  const { data, errors } = res.body.singleResult;
  if (errors) throw new Error(JSON.stringify(errors));
  return data;
};

const ADD = 'mutation ($input: FoodLogInput!) { addFoodLog(input: $input) { id estimated } }';
const UPDATE = `mutation ($id: ID!, $input: FoodLogUpdateInput!) {
  updateFoodLog(id: $id, input: $input) { estimated servings nutrition { calories_per_serving sodium_mg fiber_grams } }
}`;
const EDIT_FOOD = 'mutation ($id: ID!, $input: FitnessFoodInput!) { updateFitnessFood(id: $id, input: $input) { source } }';

const food = (source = 'ai') => FoodItem.create({ name: 'ramen', source, user_id: ME, serving: { size: 1, unit: 'bowl' }, nutrition: RAMEN });
const guess = async (over = {}) => FoodLog.create({
  user_id: ME, food_item_id: (await food())._id, log_date: new Date(`${DAY}T00:00:00Z`), meal_type: 'lunch',
  servings: 1, nutrition: RAMEN, estimated: true, ...over,
});
const add = async (input) => (await ok(ADD, { input: { log_date: DAY, meal_type: 'lunch', servings: 1, ...input } })).addFoodLog.estimated;
const edit = async (log, input) => (await ok(UPDATE, { id: String(log._id), input })).updateFoodLog;

beforeAll(async () => {
  await FoodLog.db.asPromise();
  server = new ApolloServer({ typeDefs, resolvers });
  await server.start();
}, 60000);
afterEach(() => Promise.all([FoodItem, FoodLog, Meal, DailySummary].map((m) => m.deleteMany({}))));
afterAll(async () => {
  await server.stop();
  await FoodLog.db.close();
  try {
    const { getAIGeekConnection } = await import('../config/database.js');
    await getAIGeekConnection().close();
  } catch { /* not opened */ }
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
});

describe('logging', () => {
  test('a guessed food is a guess again; any other food makes no claim', async () => {
    expect(await add({ food_item_id: String((await food())._id) })).toBe(true);
    expect(await add({ food_item_id: String((await food('custom'))._id) })).toBeNull();
  });

  test('with the calories already changed, it is not', async () => {
    const id = String((await food())._id);
    expect(await add({ food_item_id: id, nutrition: { ...RAMEN } })).toBe(true);
    expect(await add({ food_item_id: id, nutrition: { ...RAMEN, calories_per_serving: 400 } })).toBeNull();
  });

  test('a tapped estimate that resolves to an older saved row is still a guess', async () => {
    const result = (calories) => ({
      name: 'pho', serving_size: 1, serving_unit: 'bowl', source: 'ai', source_id: 'ai:me:pho', nutrition: { calories_per_serving: calories },
    });
    const tap = (calories) => add({ food_item: result(calories), nutrition: { calories_per_serving: calories } });
    expect(await tap(500)).toBe(true);
    expect(await tap(530)).toBe(true);
    expect(await FoodItem.countDocuments({ name: 'pho' })).toBe(1);
  });

  test('a saved meal marks only its guessed foods', async () => {
    const [ai, own] = [await food(), await food('custom')];
    const meal = await Meal.create({ name: 'Lunch', meal_type: 'lunch', user_id: ME, food_items: [{ food_item_id: ai._id, servings: 1 }, { food_item_id: own._id, servings: 1 }] });
    await ok('mutation ($id: ID!) { logMeal(mealId: $id, date: "2026-10-15") { id } }', { id: String(meal._id) });
    expect((await FoodLog.findOne({ food_item_id: ai._id })).estimated).toBe(true);
    expect((await FoodLog.findOne({ food_item_id: own._id })).estimated).toBeUndefined();
  });

  test('a copied entry keeps what it said, including nothing', async () => {
    await guess();
    await guess({ meal_type: 'dinner', estimated: false });
    await guess({ meal_type: 'snack', estimated: undefined });
    await ok('mutation { copyFitnessMeal(from_date: "2026-10-15", to_date: "2026-10-16") { id } }');
    const { foodLogs } = await ok('query { foodLogs(date: "2026-10-16") { meal_type estimated } }');
    expect(Object.fromEntries(foodLogs.map((l) => [l.meal_type, l.estimated]))).toEqual({ lunch: true, dinner: false, snack: null });
  });
});

describe('editing the entry', () => {
  test('new calories are the person\'s, either way they are sent', async () => {
    expect((await edit(await guess(), { calories: 400 })).estimated).toBe(false);
    expect((await edit(await guess(), { nutrition: { ...RAMEN, calories_per_serving: 400 } })).estimated).toBe(false);
  });

  test('edited to 0, it is 0 in the day\'s total too, not its food\'s calories', async () => {
    const log = await guess({ nutrition: { calories_per_serving: 90 } });
    expect(await edit(log, { calories: 0 })).toMatchObject({ estimated: false, nutrition: { calories_per_serving: 0 } });
    const { dailySummary } = await ok('query { dailySummary(date: "2026-10-15") { totals { calories } } }');
    expect(dailySummary.totals.calories).toBe(0);
  });

  test('servings, meal and notes, or the same calories, leave it a guess', async () => {
    const log = await guess();
    expect(await edit(log, { servings: 2, meal_type: 'dinner', notes: 'late' })).toMatchObject({ estimated: true, servings: 2 });
    expect((await edit(log, { calories: 550 })).estimated).toBe(true);
  });

  test('unknown sodium is still unknown after a calorie change', async () => {
    expect((await edit(await guess(), { calories: 400 })).nutrition).toEqual({ calories_per_serving: 400, sodium_mg: null, fiber_grams: 3 });
  });
});

describe('editing the food', () => {
  const save = async (f, input) => (await ok(EDIT_FOOD, { id: String(f._id), input: { name: 'ramen', serving_size: 1, serving_unit: 'bowl', nutrition: {}, ...input } })).updateFitnessFood.source;

  test('new numbers make it the person\'s own; a rename or the same numbers do not', async () => {
    const f = await food();
    expect(await save(f, { name: 'ramen bowl' })).toBe('ai');
    expect(await save(f, { nutrition: { calories_per_serving: 550 } })).toBe('ai');
    expect(await save(f, { nutrition: { calories_per_serving: 480 } })).toBe('custom');
  });

  test('a catalog-sourced food keeps its source', async () => {
    expect(await save(await food('usda'), { nutrition: { calories_per_serving: 480 } })).toBe('usda');
  });
});

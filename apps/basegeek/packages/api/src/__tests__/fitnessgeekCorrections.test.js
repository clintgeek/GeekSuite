/**
 * Corrections that stick (packages/schemas/fitnessgeek/foodCorrections.js): a
 * number a person fixed is the number they get next time, by every route, and
 * nobody else's food changes to make that so.
 */
import mongoose from 'mongoose';
import { ApolloServer } from '@apollo/server';

const { typeDefs, resolvers } = await import('../graphql/index.js');
const { default: FoodItem } = await import('../graphql/fitnessgeek/models/FoodItem.js');
const { default: FoodLog } = await import('../graphql/fitnessgeek/models/FoodLog.js');
const { default: Meal } = await import('../graphql/fitnessgeek/models/Meal.js');
const { default: DailySummary } = await import('../graphql/fitnessgeek/models/DailySummary.js');

const A = String(new mongoose.Types.ObjectId());
const B = String(new mongoose.Types.ObjectId());
const DAY = '2026-10-15';
const N = { calories_per_serving: 500, protein_grams: 20, carbs_grams: 50, fat_grams: 20, fiber_grams: 3, sugar_grams: null, sodium_mg: null };

let server;
const ok = async (query, variables = {}, id = A) => {
  const res = await server.executeOperation({ query, variables }, { contextValue: { user: { id } } });
  const { data, errors } = res.body.singleResult;
  if (errors) throw new Error(JSON.stringify(errors));
  return data;
};

const NUTRITION = 'nutrition { calories_per_serving protein_grams carbs_grams fat_grams fiber_grams sugar_grams sodium_mg }';
const LOG = `id estimated servings ${NUTRITION}`;
const add = async (input, who = A) => (await ok(
  `mutation ($input: FoodLogInput!) { addFoodLog(input: $input) { ${LOG} } }`,
  { input: { log_date: DAY, meal_type: 'lunch', servings: 1, ...input } }, who
)).addFoodLog;
const edit = async (log, input) => (await ok(
  `mutation ($id: ID!, $input: FoodLogUpdateInput!) { updateFoodLog(id: $id, input: $input) { ${LOG} } }`, { id: log.id, input }
)).updateFoodLog;
const kcal = (log) => log.nutrition.calories_per_serving;

const food = (over = {}) => FoodItem.create({ name: 'Ramen', source: 'ai', user_id: A, serving: { size: 1, unit: 'bowl' }, nutrition: N, ...over });
const shared = (over = {}) => food({ name: 'Big Mac', brand: 'McD', source: 'usda', source_id: '77', barcode: '0123', user_id: null, ...over });
const read = async (f) => (await FoodItem.findById(f._id)).toObject();
const idOf = (f) => String(f._id);

const MEAL = `id food_items { servings food_item_id { id ${NUTRITION} } }`;
const saveMeal = async (food_items) => (await ok(
  `mutation ($input: FitnessMealInput!) { addFitnessMeal(input: $input) { ${MEAL} } }`, { input: { name: 'Usual', meal_type: 'lunch', food_items } }
)).addFitnessMeal;
const listMeal = async () => (await ok(`query { fitnessMeals { ${MEAL} } }`)).fitnessMeals[0];
const logMeal = async (id) => (await ok(
  `mutation ($id: ID!) { logMeal(mealId: $id, date: "2026-10-16") { ${LOG} } }`, { id }
)).logMeal;
const shown = (meal) => meal.food_items.map((i) => [i.servings, { ...i.food_item_id.nutrition }]);
const logged = (logs) => logs.map((l) => [l.servings, { ...l.nutrition }]);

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

describe('the caller\'s own food', () => {
  test('is corrected in place, and stops being an estimate', async () => {
    const f = await food();
    const log = await add({ food_item_id: idOf(f) });
    await edit(log, { calories: 400, remember: true });
    expect(await read(f)).toMatchObject({ source: 'custom', corrected_from: [500], nutrition: { ...N, calories_per_serving: 400 } });
    const next = await add({ food_item_id: idOf(f), nutrition: N });
    expect([kcal(next), next.estimated]).toEqual([400, null]);
    expect(await FoodItem.countDocuments()).toBe(1);
  });

  test('is untouched by servings, or by a change nobody asked to keep', async () => {
    const f = await food();
    const log = await add({ food_item_id: idOf(f) });
    await edit(log, { servings: 2, remember: true });
    await edit(log, { calories: 400 });
    expect(await read(f)).toMatchObject({ source: 'ai', nutrition: N });
    expect(kcal(await add({ food_item_id: idOf(f) }))).toBe(500);
  });
});

describe('a food that is not the caller\'s', () => {
  test('is never rewritten: the next log is corrected for them and nobody else', async () => {
    const f = await shared();
    const before = await read(f);
    await edit(await add({ food_item_id: idOf(f) }), { calories: 400, remember: true });
    expect(await read(f)).toEqual(before);
    expect(kcal(await add({ food_item_id: idOf(f), nutrition: N }))).toBe(400);
    expect(kcal(await add({ food_item_id: idOf(f) }))).toBe(400);
    expect(kcal(await add({ food_item_id: idOf(f) }, B))).toBe(500);
  });

  test('a second correction updates the same private version', async () => {
    const f = await shared();
    await edit(await add({ food_item_id: idOf(f) }), { calories: 400, remember: true });
    await edit(await add({ food_item_id: idOf(f) }), { calories: 450, remember: true });
    expect(await FoodItem.countDocuments({ user_id: A })).toBe(1);
    expect(kcal(await add({ food_item_id: idOf(f) }))).toBe(450);
  });

  test('a tapped search result gets the corrected number, even one the catalog has since revised', async () => {
    const f = await shared();
    await edit(await add({ food_item_id: idOf(f) }), { calories: 400, remember: true });
    const tap = (n) => add({
      food_item: { name: 'Big Mac', brand: 'McD', serving_size: 1, serving_unit: 'bowl', source: 'usda', source_id: '77', nutrition: n },
      nutrition: n,
    });
    expect(kcal(await tap({ calories_per_serving: 510 }))).toBe(400);
  });

  test('another person tapping the same name does not land on the private version', async () => {
    const f = await shared();
    await edit(await add({ food_item_id: idOf(f) }), { calories: 400, remember: true });
    await FoodItem.updateOne({ _id: f._id }, { is_deleted: true }); // so only the private one carries the name
    const log = await add({
      food_item: { name: 'Big Mac', brand: 'McD', serving_size: 1, serving_unit: 'bowl', source: 'fatsecret', source_id: '9', nutrition: N },
    }, B);
    expect(kcal(log)).toBe(500);
  });

  test('deleting the private version goes back to the original', async () => {
    const f = await shared();
    await edit(await add({ food_item_id: idOf(f) }), { calories: 400, remember: true });
    await FoodItem.updateOne({ version_of: f._id }, { is_deleted: true });
    expect(kcal(await add({ food_item_id: idOf(f) }))).toBe(500);
  });
});

describe('copying a day', () => {
  test('brings the old number up to date and leaves a one-off change alone', async () => {
    const f = await food();
    const [old, oneOff, fixed] = [await add({ food_item_id: idOf(f) }), await add({ food_item_id: idOf(f) }), await add({ food_item_id: idOf(f) })];
    await edit(oneOff, { calories: 300 });
    await edit(fixed, { calories: 400, remember: true });
    await ok('mutation { copyFitnessMeal(from_date: "2026-10-15", to_date: "2026-10-16") { id } }');
    const copies = await FoodLog.find({ log_date: new Date('2026-10-16T00:00:00Z') });
    expect(copies.map((l) => l.nutrition.calories_per_serving).sort()).toEqual([300, 400, 400]);
    expect(copies.map((l) => l.estimated)).not.toContain(true);
    expect(old.estimated).toBe(true);
  });
});

describe('saved meals', () => {
  test('log exactly what they show, for one-off, corrected and plain items', async () => {
    const [mine, theirs, plain] = [await food(), await shared(), await food({ name: 'Rice', source: 'custom' })];
    await edit(await add({ food_item_id: idOf(theirs) }), { calories: 450, remember: true });
    const saved = await saveMeal([
      { food_item_id: idOf(mine), servings: 2, nutrition: { ...N, calories_per_serving: 300 } },
      { food_item_id: idOf(theirs), servings: 1, nutrition: N },
      { food_item_id: idOf(plain), servings: 0.5 },
    ]);
    const listed = await listMeal();
    expect(shown(saved).map(([, n]) => n.calories_per_serving)).toEqual([300, 450, 500]);
    expect(shown(listed)).toEqual(shown(saved));
    expect(logged(await logMeal(saved.id))).toEqual(shown(saved));
  });

  test('an item saved at its food\'s number follows a later correction', async () => {
    const f = await food();
    const saved = await saveMeal([{ food_item_id: idOf(f), servings: 1, nutrition: N }]);
    expect((await Meal.findById(saved.id).lean()).food_items[0].nutrition).toBeUndefined();
    await edit(await add({ food_item_id: idOf(f) }), { calories: 400, remember: true });
    expect(shown(await listMeal())[0][1].calories_per_serving).toBe(400);
    expect(kcal((await logMeal(saved.id))[0])).toBe(400);
  });

  test('an edit from a client that sends no numbers keeps the saved ones', async () => {
    const f = await food();
    const saved = await saveMeal([{ food_item_id: idOf(f), servings: 1, nutrition: { ...N, calories_per_serving: 300 } }]);
    await ok('mutation ($id: ID!, $input: FitnessMealInput!) { updateFitnessMeal(id: $id, input: $input) { id } }',
      { id: saved.id, input: { name: 'Usual', meal_type: 'lunch', food_items: [{ food_item_id: idOf(f), servings: 3 }] } });
    expect(shown(await listMeal())[0]).toMatchObject([3, { calories_per_serving: 300 }]);
  });
});

describe('part of a saved meal', () => {
  const part = (id, portion) => ok(
    `mutation ($id: ID!, $portion: Float) { logMeal(mealId: $id, date: "2026-10-16", portion: $portion) { ${LOG} } }`, { id, portion }
  ).then((d) => d.logMeal);
  const total = (logs) => logs.reduce((sum, l) => sum + l.servings * kcal(l), 0);

  test('scales every food in it; left out, it is all of it', async () => {
    const saved = await saveMeal([{ food_item_id: idOf(await food()), servings: 2 }, { food_item_id: idOf(await food({ name: 'Rice' })), servings: 0.5 }]);
    expect((await part(saved.id, 0.5)).map((l) => l.servings)).toEqual([1, 0.25]);
    expect((await part(saved.id, 2)).map((l) => l.servings)).toEqual([4, 1]);
    expect((await part(saved.id)).map((l) => l.servings)).toEqual([2, 0.5]);
  });

  test('a part too small or too big for one entry still comes to the right number', async () => {
    const saved = await saveMeal([{ food_item_id: idOf(await food()), servings: 0.2 }, { food_item_id: idOf(await food({ name: 'Rice' })), servings: 60 }]);
    const small = await part(saved.id, 0.25);
    expect(small.map((l) => l.servings)).toEqual([0.1, 15]);
    expect(kcal(small[0])).toBeCloseTo(250);
    expect(small[0].nutrition.sodium_mg).toBeNull();
    expect(total(await part(saved.id, 2))).toBeCloseTo(total(await part(saved.id)) * 2);
  });

  test('none of it, or a number that is not one, writes nothing', async () => {
    const saved = await saveMeal([{ food_item_id: idOf(await food()), servings: 1 }]);
    for (const portion of [0, -1, 21]) await expect(part(saved.id, portion)).rejects.toThrow('How much of the meal');
    expect(await FoodLog.countDocuments()).toBe(0);
  });
});

describe('editing the food itself', () => {
  const save = (f, input) => ok('mutation ($id: ID!, $input: FitnessFoodInput!) { updateFitnessFood(id: $id, input: $input) { id } }',
    { id: idOf(f), input: { name: f.name, serving_size: 1, serving_unit: 'bowl', nutrition: {}, ...input } });

  test('entries that repeat the old number follow; a new serving size starts over', async () => {
    const f = await food();
    await save(f, { nutrition: { calories_per_serving: 450 } });
    expect(kcal(await add({ food_item_id: idOf(f), nutrition: N }))).toBe(450);
    await save(f, { serving_size: 2, nutrition: { calories_per_serving: 900 } });
    expect((await read(f)).corrected_from).toBeUndefined();
  });
});

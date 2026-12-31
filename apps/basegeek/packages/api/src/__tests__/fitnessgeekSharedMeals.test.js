/**
 * Saved meals shared within a household. Reading and logging are shared;
 * changing is not. Everybody who may not see a meal gets exactly the answer a
 * meal that does not exist gets.
 */
import mongoose from 'mongoose';

const { default: FoodItem } = await import('../graphql/fitnessgeek/models/FoodItem.js');
const { default: FoodLog } = await import('../graphql/fitnessgeek/models/FoodLog.js');
const { default: Meal } = await import('../graphql/fitnessgeek/models/Meal.js');
const { default: DailySummary } = await import('../graphql/fitnessgeek/models/DailySummary.js');
const { default: UserSettings } = await import('../graphql/fitnessgeek/models/UserSettings.js');
const { resolvers } = await import('../graphql/fitnessgeek/resolvers.js');

const Q = resolvers.Query;
const M = resolvers.Mutation;
const id = () => String(new mongoose.Types.ObjectId());
const HEATHER = id();
const CHEF = id();
const KID = id();
const STRANGER = id();
const HOME = 'HOME00000001';
const DAY = '2026-12-28';
const ctx = (user = HEATHER) => ({ user: { id: user } });

let tortilla;
let tacos; // Chef's
let oats; // Heather's own meal

const member = (user_id, display_name, extra = {}, household_id = HOME) =>
  UserSettings.create({ user_id, household: { household_id, display_name, ...extra } });

const food = (user_id, name, calories) => FoodItem.create({
  name, user_id, source: 'custom', serving: { size: 1, unit: 'serving' }, nutrition: { calories_per_serving: calories },
});

beforeAll(async () => {
  await FoodLog.db.asPromise();
  await FoodLog.init();
}, 60000);

beforeEach(async () => {
  await member(HEATHER, 'Heather');
  await member(CHEF, 'Chef');
  tortilla = await food(CHEF, 'Tortilla', 120);
  const eggs = await food(HEATHER, 'Eggs', 70);
  tacos = await Meal.create({ user_id: CHEF, name: 'Taco night', meal_type: 'dinner', food_items: [{ food_item_id: tortilla._id, servings: 2 }] });
  oats = await Meal.create({ user_id: HEATHER, name: 'Zebra oats', meal_type: 'breakfast', food_items: [{ food_item_id: eggs._id, servings: 1 }] });
});

afterEach(async () => {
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

const list = (args = {}, user) => Q.fitnessMeals(null, args, ctx(user));
const seen = async (args, user) => (await list(args, user)).map((m) => [m.name, m.shared_by ?? null]);
const one = (meal, user) => Q.fitnessMeal(null, { id: String(meal._id ?? meal) }, ctx(user));
const log = (meal, user, extra = {}) => M.logMeal(null, { mealId: String(meal._id ?? meal), date: DAY, ...extra }, ctx(user));
const setChef = (patch) => UserSettings.updateOne({ user_id: CHEF }, patch);

describe('a shared meal', () => {
  test('is listed after her own, named for whose it is, without his user id', async () => {
    const meals = await list();
    expect(meals.map((m) => [m.name, m.shared_by ?? null])).toEqual([['Zebra oats', null], ['Taco night', 'Chef']]);
    expect(meals[1].user_id ?? null).toBeNull();
    expect(meals[1].food_items[0].food_item_id.name).toBe('Tortilla');
  });

  test('follows mealType, search, and both', async () => {
    await Meal.create({ user_id: CHEF, name: 'Taco salad', meal_type: 'lunch', food_items: [] });
    expect(await seen({ mealType: 'dinner' })).toEqual([['Taco night', 'Chef']]);
    expect(await seen({ search: 'taco' })).toEqual([['Taco night', 'Chef'], ['Taco salad', 'Chef']]);
    expect(await seen({ search: 'taco', mealType: 'lunch' })).toEqual([['Taco salad', 'Chef']]);
    expect(await seen({ search: 'oats' })).toEqual([['Zebra oats', null]]);
    expect(await seen({ mealType: 'breakfast' })).toEqual([['Zebra oats', null]]);
  });

  test('two people sharing are both listed, each by name', async () => {
    await member(KID, 'Sam');
    await Meal.create({ user_id: KID, name: 'Toast', meal_type: 'breakfast', food_items: [] });
    expect(await seen()).toEqual([['Zebra oats', null], ['Taco night', 'Chef'], ['Toast', 'Sam']]);
  });

  test('a deleted one is gone', async () => {
    await M.deleteFitnessMeal(null, { id: String(tacos._id) }, ctx(CHEF));
    expect(await seen()).toEqual([['Zebra oats', null]]);
    expect(await one(tacos)).toBeNull();
    await expect(log(tacos)).rejects.toThrow('Meal not found');
  });

  test('opens by id, and an own meal still does', async () => {
    expect(await one(tacos)).toMatchObject({ name: 'Taco night', shared_by: 'Chef' });
    const own = await one(oats);
    expect(own.name).toBe('Zebra oats');
    expect(own.shared_by ?? null).toBeNull();
  });

  test('logs as her own rows with her own numbers, and leaves his alone', async () => {
    await FoodItem.create({
      name: 'Tortilla', user_id: HEATHER, version_of: tortilla._id, source: 'custom',
      serving: { size: 1, unit: 'serving' }, nutrition: { calories_per_serving: 90 },
    });
    const rows = await log(tacos);
    expect(rows).toHaveLength(1);
    expect(rows[0].user_id).toBe(HEATHER);
    expect(rows[0].nutrition.calories_per_serving).toBe(90);
    expect(rows[0].servings).toBe(2);
    expect(rows[0].notes).toBe('Added from meal: Taco night');
    expect(await FoodLog.countDocuments({ user_id: CHEF })).toBe(0);
    expect((await one(tacos)).food_items[0].food_item_id.nutrition.calories_per_serving).toBe(90);
  });

  test('logs part of it, once however often it is sent, even after he stops sharing', async () => {
    const clientId = 'client-abc-123';
    const first = await log(tacos, HEATHER, { portion: 0.5, clientId });
    expect(first[0].servings).toBe(1);
    await setChef({ 'household.share_meals': false });
    const again = await log(tacos, HEATHER, { portion: 0.5, clientId });
    expect(again.map((r) => String(r._id))).toEqual(first.map((r) => String(r._id)));
    expect(await FoodLog.countDocuments({ user_id: HEATHER })).toBe(1);
  });
});

describe('changing stays with the owner', () => {
  test('she cannot update his meal', async () => {
    const input = { name: 'Mine now', meal_type: 'lunch', food_items: [] };
    await expect(M.updateFitnessMeal(null, { id: String(tacos._id), input }, ctx())).rejects.toThrow('Meal not found or unauthorized');
    const stored = await Meal.findById(tacos._id);
    expect([stored.name, stored.user_id, stored.food_items.length]).toEqual(['Taco night', CHEF, 1]);
  });

  test('she cannot delete his meal', async () => {
    expect(await M.deleteFitnessMeal(null, { id: String(tacos._id) }, ctx())).toBe(false);
    expect((await Meal.findById(tacos._id)).is_deleted).toBe(false);
  });
});

describe('who gets the same answer as for a meal that does not exist', () => {
  const cases = {
    'someone outside the household': async () => { await member(STRANGER, 'Stranger', {}, 'ELSE00000001'); return STRANGER; },
    'someone with no household': async () => STRANGER,
    'someone whose settings have no household': async () => { await UserSettings.create({ user_id: STRANGER }); return STRANGER; },
    'the owner left': async () => { await M.leaveFitnessHousehold(null, {}, ctx(CHEF)); return HEATHER; },
    'the caller left': async () => { await M.leaveFitnessHousehold(null, {}, ctx(HEATHER)); return HEATHER; },
    'the owner switched it off': async () => { await setChef({ 'household.share_meals': false }); return HEATHER; },
  };

  for (const [who, arrange] of Object.entries(cases)) {
    test(who, async () => {
      const caller = await arrange();
      const missing = id();
      expect((await list({}, caller)).map((m) => m.name)).not.toContain('Taco night');
      expect(await list({ search: 'taco' }, caller)).toEqual([]);
      expect(await list({ mealType: 'dinner' }, caller)).toEqual([]);
      expect(await one(tacos, caller)).toBeNull();
      expect(await one(missing, caller)).toBeNull();
      const refusal = (meal) => log(meal, caller).then(() => 'logged', (e) => [e.message, e.extensions?.code]);
      expect(await refusal(tacos)).toEqual(await refusal(missing));
      expect(await refusal(tacos)).toEqual(['Meal not found', undefined]);
      expect(await FoodLog.countDocuments({})).toBe(0);
    });
  }

  test('a member with the switch off still sees others who share', async () => {
    await UserSettings.updateOne({ user_id: HEATHER }, { 'household.share_meals': false });
    expect(await seen()).toEqual([['Zebra oats', null], ['Taco night', 'Chef']]);
    expect(await seen({}, CHEF)).toEqual([['Taco night', null]]);
  });

  test('two people with no household never share, though both have none', async () => {
    await UserSettings.create({ user_id: STRANGER });
    await UserSettings.create({ user_id: KID });
    await Meal.create({ user_id: KID, name: 'Toast', meal_type: 'breakfast', food_items: [] });
    expect(await seen({}, STRANGER)).toEqual([]);
  });
});

describe('the switch means what the person’s own page shows', () => {
  const sharing = async () => (await Q.fitnessHousehold(null, {}, ctx())).members[0].shares_meals;
  const own = async () => (await Q.fitnessHousehold(null, {}, ctx(CHEF))).share_meals;

  test.each([
    ['never set', { $unset: { 'household.share_meals': 1 } }, true],
    ['null', { $set: { 'household.share_meals': null } }, true],
    ['on', { $set: { 'household.share_meals': true } }, true],
    ['off', { $set: { 'household.share_meals': false } }, false],
  ])('%s', async (_, patch, on) => {
    await UserSettings.collection.updateOne({ user_id: CHEF }, patch);
    expect(await own()).toBe(on);
    expect(await sharing()).toBe(on);
    expect((await seen()).map(([name]) => name).includes('Taco night')).toBe(on);
  });
});

/**
 * A logged meal is one thing: its rows share a `meal_log_id`, and can be
 * removed or moved together.
 */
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

const log = (extra = {}, user) => M.logMeal(null, { mealId: String(meal._id), date: DAY, ...extra }, ctx(user));
const groups = (rows) => [...new Set(rows.map((r) => r.meal_log_id))];
const calories = async (day, user = ALICE) => (await DailySummary.findOne({ user_id: user, date: new Date(`${day}T00:00:00Z`) }))?.totals.calories;
const single = (extra = {}) => M.addFoodLog(null, {
  input: { food_item_id: String(food._id), log_date: DAY, meal_type: 'breakfast', servings: 1, ...extra },
}, ctx());

describe('what belongs together', () => {
  test('one logMeal is one group, the next is another, and a food by itself is in none', async () => {
    const [first] = groups(await log());
    const second = groups(await log());
    expect(first).toEqual(expect.any(String));
    expect(second).toHaveLength(1);
    expect(second[0]).not.toBe(first);
    expect((await single()).meal_log_id).toBeUndefined();
  });

  test('a copied meal is its own group; a copied day is one for each meal', async () => {
    const [source] = groups(await log());
    await log({ mealType: 'dinner' });
    const copied = await Promise.all(await M.copyFitnessMeal(null, { from_date: DAY, to_date: '2026-12-29' }, ctx()));
    expect(copied).toHaveLength(6);
    const of = (type) => groups(copied.filter((r) => r.meal_type === type));
    expect(of('breakfast')).toHaveLength(1);
    expect(of('dinner')).toHaveLength(1);
    expect(new Set([source, ...of('breakfast'), ...of('dinner')]).size).toBe(3);
  });

  test('an entry moved by itself leaves the meal; any other edit keeps it in', async () => {
    const [a, b, c] = await log();
    const [id] = groups([a]);
    await M.updateFoodLog(null, { id: String(a._id), input: { servings: 2, meal_type: 'breakfast', log_date: DAY } }, ctx());
    await M.updateFoodLog(null, { id: String(b._id), input: { meal_type: 'lunch' } }, ctx());
    await M.updateFoodLog(null, { id: String(c._id), input: { log_date: '2026-12-29' } }, ctx());
    expect((await FoodLog.find({ meal_log_id: id })).map((r) => String(r._id))).toEqual([String(a._id)]);
    await M.removeMealLog(null, { mealLogId: id }, ctx());
    expect(await FoodLog.countDocuments({ user_id: ALICE })).toBe(2);
  });
});

describe('removeMealLog', () => {
  test('takes all of it and nothing else, adds the day up again, and hands the rows back', async () => {
    const alone = await single();
    const [id] = groups(await log());
    const removed = await M.removeMealLog(null, { mealLogId: id }, ctx());
    expect(removed.map((r) => r.food_item_id.name)).toEqual(['Oats', 'Milk', 'Honey']);
    expect((await FoodLog.find({})).map((r) => String(r._id))).toEqual([String(alone._id)]);
    expect(await calories(DAY)).toBe(150);
    expect(await M.removeMealLog(null, { mealLogId: id }, ctx())).toEqual([]);
  });

  test('Undo adds the rows back as one meal', async () => {
    const [id] = groups(await log());
    for (const r of await M.removeMealLog(null, { mealLogId: id }, ctx())) {
      await single({ food_item_id: String(r.food_item_id._id), servings: r.servings, meal_log_id: r.meal_log_id });
    }
    expect(await M.removeMealLog(null, { mealLogId: id }, ctx())).toHaveLength(3);
  });
});

describe('moveMealLog', () => {
  test('to another day and meal, with both days added up again', async () => {
    const [id] = groups(await log());
    const moved = await M.moveMealLog(null, { mealLogId: id, date: '2026-12-27', mealType: 'dinner' }, ctx());
    expect(moved).toHaveLength(3);
    for (const r of moved) {
      expect(r.meal_type).toBe('dinner');
      expect(r.log_date.toISOString()).toBe('2026-12-27T00:00:00.000Z');
    }
    expect(await calories(DAY)).toBe(0);
    expect(await calories('2026-12-27')).toBe(260);
  });

  test('one of the two is enough; neither, or one that makes no sense, moves nothing', async () => {
    const [id] = groups(await log());
    const [first] = await M.moveMealLog(null, { mealLogId: id, mealType: 'lunch' }, ctx());
    expect(first.log_date.toISOString()).toBe(`${DAY}T00:00:00.000Z`);
    for (const bad of [{}, { mealType: 'brunch' }, { date: 'soon' }]) {
      await expect(M.moveMealLog(null, { mealLogId: id, ...bad }, ctx())).rejects.toMatchObject({ extensions: { code: 'BAD_USER_INPUT' } });
    }
    expect(await FoodLog.countDocuments({ meal_type: 'lunch', log_date: new Date(`${DAY}T00:00:00Z`) })).toBe(3);
  });
});

test('somebody else’s meal is not there to remove or move', async () => {
  const [id] = groups(await log());
  expect(await M.removeMealLog(null, { mealLogId: id }, ctx(BOB))).toEqual([]);
  await expect(M.moveMealLog(null, { mealLogId: id, mealType: 'dinner' }, ctx(BOB))).rejects.toThrow('Food log not found');
  await expect(M.removeMealLog(null, { mealLogId: id }, {})).rejects.toThrow('Unauthorized');
  expect(await FoodLog.countDocuments({ user_id: ALICE, meal_type: 'breakfast', meal_log_id: id })).toBe(3);
});

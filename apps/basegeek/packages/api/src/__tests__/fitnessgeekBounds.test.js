/**
 * What one request may ask for: at most 366 days of history, 4,000 characters
 * of chat, and a log on a day that is really a day near this one.
 */
import { jest } from '@jest/globals';
import mongoose from 'mongoose';

const chat = jest.fn();
jest.unstable_mockModule('../services/aiFeatureRunner.js', () => ({
  runAIFeature: async (args) => { chat(args.messages); return { data: 'ok', provenance: { source: 'model' } }; },
}));
const load = async (m) => (await import(`../graphql/fitnessgeek/models/${m}.js`)).default;
const FoodItem = await load('FoodItem');
const FoodLog = await load('FoodLog');
const Meal = await load('Meal');
const DailySummary = await load('DailySummary');
const UserSettings = await load('UserSettings');
const { resolvers } = await import('../graphql/fitnessgeek/resolvers.js');

const Q = resolvers.Query;
const M = resolvers.Mutation;
const ALICE = String(new mongoose.Types.ObjectId());
const ctx = { user: { id: ALICE } };
const REFUSED = { extensions: { code: 'BAD_USER_INPUT' } };
const food = () => FoodItem.create({
  name: 'oats', nutrition: { calories_per_serving: 100 }, serving: { size: 40, unit: 'g' }, source: 'custom', user_id: ALICE,
});

beforeAll(async () => { await FoodLog.db.asPromise(); }, 60000);
afterEach(async () => {
  chat.mockClear();
  await Promise.all([FoodItem, FoodLog, Meal, DailySummary, UserSettings].map((m) => m.deleteMany({})));
});
afterAll(async () => {
  await FoodLog.db.close();
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
});

test.each(['fitnessFoodReportOverview', 'fitnessFoodReportTrends', 'fitnessInsightsContext'])('%s covers at most 366 days', async (name) => {
  await expect(Q[name](null, { days: 367 }, ctx)).rejects.toMatchObject(REFUSED);
  await expect(Q[name](null, { days: 366 }, ctx)).resolves.toBeTruthy();
  await expect(Q[name](null, {}, ctx)).resolves.toBeTruthy();
});

test('foodLogs covers at most 366 days', async () => {
  const range = (endDate) => Q.foodLogs(null, { startDate: new Date('2026-01-01'), endDate: new Date(endDate) }, ctx);
  await expect(range('2027-01-01')).resolves.toEqual([]);
  await expect(range('2027-01-02')).rejects.toMatchObject(REFUSED);
});

test('a chat message past 4,000 characters is refused; a long earlier answer is cut', async () => {
  await expect(M.fitnessInsightsChat(null, { message: 'x'.repeat(4001) }, ctx)).rejects.toMatchObject(REFUSED);
  expect(chat).not.toHaveBeenCalled();
  await M.fitnessInsightsChat(null, { message: 'x'.repeat(4000), history: [{ role: 'assistant', content: 'y'.repeat(9000) }] }, ctx);
  expect(chat.mock.calls[0][0].slice(1).map((m) => m.content.length)).toEqual([4000, 4000]);
});

describe('a day that is not near this one', () => {
  test.each(['2206-01-01', '1926-01-01'])('%s is refused by every way of logging', async (day) => {
    const { _id } = await food();
    const meal = await Meal.create({ user_id: ALICE, name: 'Lunch', meal_type: 'lunch', food_items: [{ food_item_id: _id, servings: 1 }] });
    const log = (log_date) => M.addFoodLog(null, { input: { log_date, meal_type: 'lunch', servings: 1, food_item_id: String(_id) } }, ctx);
    await log(new Date('2026-12-28'));
    await expect(log(new Date(day))).rejects.toMatchObject(REFUSED);
    await expect(M.logMeal(null, { mealId: String(meal._id), date: day }, ctx)).rejects.toMatchObject(REFUSED);
    await expect(M.copyFitnessMeal(null, { from_date: '2026-12-28', to_date: day }, ctx)).rejects.toMatchObject(REFUSED);
    expect(await FoodLog.countDocuments({})).toBe(1);
  });

  test('copying takes calendar dates and nothing else', async () => {
    for (const args of [{ from_date: '2026-12-28', to_date: 'tomorrow' }, { from_date: 'yesterday', to_date: '2026-12-28' }]) {
      await expect(M.copyFitnessMeal(null, args, ctx)).rejects.toThrow('must be a YYYY-MM-DD calendar date');
    }
  });
});

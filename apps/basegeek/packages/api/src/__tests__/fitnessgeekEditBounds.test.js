/**
 * An edit keeps the same bounds and lists a create does, and says which value
 * was wrong in words. Each of the six edits, once with a bad value and once
 * with a good partial one.
 */
import mongoose from 'mongoose';

const load = async (m) => (await import(`../graphql/fitnessgeek/models/${m}.js`)).default;
const Weight = await load('Weight');
const FoodItem = await load('FoodItem');
const FoodLog = await load('FoodLog');
const Meal = await load('Meal');
const Medication = await load('Medication');
const BloodPressure = await load('BloodPressure');
const DailySummary = await load('DailySummary');
const { resolvers } = await import('../graphql/fitnessgeek/resolvers.js');

const M = resolvers.Mutation;
const ALICE = String(new mongoose.Types.ObjectId());
const ctx = { user: { id: ALICE } };
const NUTRITION = { calories_per_serving: 100, protein_grams: 1, carbs_grams: 2, fat_grams: 3 };

const food = () => FoodItem.create({ name: 'oats', nutrition: NUTRITION, serving: { size: 40, unit: 'g' }, source: 'custom', user_id: ALICE });
const medication = () => Medication.create({ user_id: ALICE, display_name: 'Lisinopril', times_of_day: ['morning'] });
const MAKE = {
  updateFitnessWeight: () => Weight.create({ userId: ALICE, weight_value: 150, log_date: new Date('2026-12-28') }),
  updateFitnessFood: food,
  updateFoodLog: async () => FoodLog.create({
    user_id: ALICE, food_item_id: (await food())._id, log_date: new Date('2026-12-28'), meal_type: 'lunch', servings: 1, nutrition: NUTRITION,
  }),
  updateFitnessMeal: async () => Meal.create({
    user_id: ALICE, name: 'Lunch', meal_type: 'lunch', food_items: [{ food_item_id: (await food())._id, servings: 1 }],
  }),
  updateFitnessMedication: medication,
  updateBloodPressure: () => BloodPressure.create({ userId: ALICE, systolic: 120, diastolic: 80 }),
};
const edit = async (name, input) => {
  const row = await MAKE[name]();
  return { row, saving: M[name](null, { id: String(row._id), input }, ctx) };
};

beforeAll(async () => { await Weight.db.asPromise(); }, 60000);
afterEach(async () => {
  await Promise.all([Weight, FoodItem, FoodLog, Meal, Medication, BloodPressure, DailySummary].map((m) => m.deleteMany({})));
});
afterAll(async () => {
  await Weight.db.close();
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
});

test.each([
  ['updateFitnessWeight', { weight_value: 5000 }, 'Weight must be at most 1,000.'],
  ['updateFitnessFood', { serving_size: 0.01 }, 'Serving size must be at least 0.1.'],
  ['updateFitnessFood', { nutrition: { protein_grams: -4 } }, 'Protein must be at least 0.'],
  ['updateFoodLog', { servings: -5 }, 'Servings must be at least 0.1.'],
  ['updateFoodLog', { meal_type: 'brunch' }, 'That meal isn’t one of the choices.'],
  ['updateFitnessMeal', { meal_type: 'brunch' }, 'That meal isn’t one of the choices.'],
  ['updateFitnessMedication', { med_type: 'potion' }, 'That type isn’t one of the choices.'],
  ['updateFitnessMedication', { notes: 'x'.repeat(501) }, 'Notes can be at most 500 characters.'],
  ['updateFitnessMedication', { display_name: '' }, 'Name can’t be empty.'],
  ['updateBloodPressure', { systolic: 20 }, 'The top number must be at least 60.'],
])('%s refuses %j, in words, and changes nothing', async (name, input, message) => {
  const { row, saving } = await edit(name, input);
  await expect(saving).rejects.toMatchObject({ message, extensions: { code: 'BAD_USER_INPUT' } });
  const key = Object.keys(row.toObject()).includes(Object.keys(input)[0]) ? Object.keys(input)[0] : 'name';
  const now = await row.constructor.findById(row._id);
  expect(JSON.stringify(now[key])).toBe(JSON.stringify(row[key]));
});

test.each([
  ['updateFitnessWeight', { notes: 'after a run' }, { notes: 'after a run', weight_value: 150 }],
  ['updateFitnessFood', { serving_unit: 'cup' }, { serving: { size: 40, unit: 'cup' } }],
  ['updateFitnessFood', { nutrition: { sodium_mg: null, fat_grams: 9 } }, { nutrition: { calories_per_serving: 100, sodium_mg: null, fat_grams: 9 } }],
  ['updateFoodLog', { servings: 2 }, { servings: 2, meal_type: 'lunch' }],
  ['updateFitnessMeal', { name: 'Supper' }, { name: 'Supper', meal_type: 'lunch' }],
  ['updateFitnessMedication', { days_supply: null, med_type: 'otc', notes: '' }, { med_type: 'otc', display_name: 'Lisinopril' }],
  ['updateFitnessMedication', { schedule_kind: null, schedule_days: [], strength: null }, { times_of_day: ['morning'] }],
  ['updateFitnessMedication', { schedule_kind: 'some_days', schedule_days: ['mon'] }, { past_schedules: [{ kind: 'daily', times: ['morning'] }] }],
  ['updateBloodPressure', { pulse: null, systolic: 200 }, { systolic: 200, diastolic: 80, pulse: null }],
])('%s takes %j', async (name, input, expected) => {
  const { row, saving } = await edit(name, input);
  await saving;
  expect((await row.constructor.findById(row._id)).toObject()).toMatchObject(expected);
});

test('a meal’s foods can be replaced', async () => {
  const row = await MAKE.updateFitnessMeal();
  const other = await food();
  await M.updateFitnessMeal(null, { id: String(row._id), input: { food_items: [{ food_item_id: String(other._id), servings: 3 }] } }, ctx);
  expect((await Meal.findById(row._id)).food_items[0]).toMatchObject({ servings: 3 });
});

test('a refused food edit keeps the correction made to that food', async () => {
  const row = await food();
  const version = await FoodItem.create({ name: 'oats', nutrition: NUTRITION, serving: { size: 40, unit: 'g' }, source: 'custom', user_id: ALICE, version_of: row._id });
  await expect(M.updateFitnessFood(null, { id: String(row._id), input: { nutrition: { calories_per_serving: -1 } } }, ctx)).rejects.toThrow('Calories');
  expect((await FoodItem.findById(version._id)).is_deleted).toBe(false);
});

test('a create says what was wrong too', async () => {
  await expect(M.addBloodPressure(null, { input: { systolic: 120, diastolic: 5 } }, ctx))
    .rejects.toMatchObject({ message: 'The bottom number must be at least 30.', extensions: { code: 'BAD_USER_INPUT' } });
});

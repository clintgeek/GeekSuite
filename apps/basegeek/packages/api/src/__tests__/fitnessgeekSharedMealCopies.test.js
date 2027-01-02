/**
 * A food on a saved meal that the caller cannot read, and keeping a shared
 * meal as your own.
 *
 * The limits come first: a copy is made only through a meal the caller may
 * read, a bare food id is refused as ever, and nothing is copied twice.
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
const SAM = id(); // was at home once; his foods are on other people's meals
const STRANGER = id();
const HOME = 'HOME00000001';
const DAY = '2026-12-28';
const ctx = (user = HEATHER) => ({ user: { id: user } });

let shake; // Sam's, private: nobody else can read it
let eggs; // Heather's
let tacos; // Chef's, holds Sam's food
let mine; // Heather's, holds Sam's food

const member = (user_id, display_name, extra = {}, household_id = HOME) =>
  UserSettings.create({ user_id, household: { household_id, display_name, ...extra } });

const food = (user_id, name, calories, extra = {}) => FoodItem.create({
  name, user_id, source: 'custom', serving: { size: 1, unit: 'cup' },
  nutrition: { calories_per_serving: calories, protein_grams: 7 }, ...extra,
});

const meal = (user_id, name, items, meal_type = 'dinner') => Meal.create({
  user_id, name, meal_type,
  food_items: items.map(([f, servings = 1, nutrition]) => ({ food_item_id: f._id, servings, ...(nutrition ? { nutrition } : {}) })),
});

beforeAll(async () => {
  await FoodLog.db.asPromise();
  await Promise.all([FoodLog.init(), FoodItem.init()]);
}, 60000);

beforeEach(async () => {
  await member(HEATHER, 'Heather');
  await member(CHEF, 'Chef');
  await member(SAM, 'Sam', {}, 'ELSE00000001');
  await member(STRANGER, 'Stranger', {}, 'ELSE00000002');
  shake = await food(SAM, 'Protein shake', 300, { brand: 'Acme', barcode: '0001112223334' });
  eggs = await food(HEATHER, 'Eggs', 70);
  tacos = await meal(CHEF, 'Taco night', [[shake, 2]]);
  mine = await meal(HEATHER, 'Gym breakfast', [[eggs], [shake, 1.5]], 'breakfast');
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

const log = (m, user, extra = {}) => M.logMeal(null, { mealId: String(m._id ?? m.id ?? m), date: DAY, ...extra }, ctx(user));
const save = (m, user) => M.saveSharedFitnessMeal(null, { id: String(m._id ?? m.id ?? m) }, ctx(user));
const list = (args = {}, user) => Q.fitnessMeals(null, args, ctx(user));
const one = (m, user) => Q.fitnessMeal(null, { id: String(m._id ?? m) }, ctx(user));
const copies = (user = HEATHER) => FoodItem.find({ user_id: user, copied_from: { $ne: null } });
const copyCount = () => FoodItem.countDocuments({ copied_from: { $ne: null } });
const addLog = (input, user = HEATHER) =>
  M.addFoodLog(null, { input: { log_date: DAY, meal_type: 'dinner', servings: 1, ...input } }, ctx(user));
const refusal = (promise) => promise.then(() => 'accepted', (e) => e.message);

describe('a food she cannot read, named by itself, is still refused', () => {
  test.each([
    ['addFoodLog by food_item_id', () => addLog({ food_item_id: String(shake._id) })],
    ['addFoodLog by food_item.id', () => addLog({ food_item: { id: String(shake._id), name: 'x', nutrition: { calories_per_serving: 1 } } })],
    ['addFitnessMeal', () => M.addFitnessMeal(null, { input: { name: 'Grab', meal_type: 'lunch', food_items: [{ food_item_id: String(shake._id), servings: 1 }] } }, ctx())],
    ['updateFitnessMeal', () => M.updateFitnessMeal(null, { id: String(mine._id), input: { name: 'Grab', meal_type: 'lunch', food_items: [{ food_item_id: String(shake._id), servings: 1 }] } }, ctx())],
  ])('%s', async (_, attempt) => {
    expect(await refusal(attempt())).toBe('Food item not found');
    expect(await FoodLog.countDocuments({})).toBe(0);
    expect(await copyCount()).toBe(0);
  });

  test('a catalog food with its name and brand is logged as the catalog food', async () => {
    const logged = await addLog({ food_item: { id: 'usda_1', name: 'Protein shake', brand: 'Acme', serving_size: 1, serving_unit: 'cup', nutrition: { calories_per_serving: 1 }, source: 'usda' } });
    expect(String(logged.food_item_id._id)).not.toBe(String(shake._id));
    expect(logged.food_item_id.user_id).toBeNull();
    expect(await copyCount()).toBe(0);
  });

  test('also after she has a copy of it from a meal', async () => {
    await log(tacos);
    expect(await refusal(addLog({ food_item_id: String(shake._id) }))).toBe('Food item not found');
  });

  test('fitnessFood does not show it', async () => {
    await log(tacos);
    expect(await Q.fitnessFood(null, { id: String(shake._id) }, ctx())).toBeNull();
  });
});

describe('only a meal she may read opens a food', () => {
  const cases = {
    'someone outside the household': async () => STRANGER,
    'the owner switched sharing off': async () => { await UserSettings.updateOne({ user_id: CHEF }, { 'household.share_meals': false }); return HEATHER; },
    'the owner left': async () => { await M.leaveFitnessHousehold(null, {}, ctx(CHEF)); return HEATHER; },
    'the caller left': async () => { await M.leaveFitnessHousehold(null, {}, ctx(HEATHER)); return HEATHER; },
    'the meal was deleted': async () => { await M.deleteFitnessMeal(null, { id: String(tacos._id) }, ctx(CHEF)); return HEATHER; },
  };
  for (const [who, arrange] of Object.entries(cases)) {
    test(`${who}: logging and saving answer "Meal not found"`, async () => {
      const caller = await arrange();
      expect(await refusal(log(tacos, caller))).toBe('Meal not found');
      expect(await refusal(save(tacos, caller))).toBe('Meal not found');
      expect(await refusal(save(id(), caller))).toBe('Meal not found');
      expect(await refusal(save({ _id: 'nope' }, caller))).toBe('Meal not found');
      expect(await copyCount()).toBe(0);
      expect(await FoodLog.countDocuments({})).toBe(0);
      expect(await Meal.countDocuments({ user_id: caller })).toBe(caller === HEATHER ? 1 : 0);
    });
  }

  test('signed out, saving is refused', async () => {
    await expect(M.saveSharedFitnessMeal(null, { id: String(tacos._id) }, {})).rejects.toThrow('Unauthorized');
  });
});

describe('logging a meal that holds it', () => {
  test('logs her own copy: same name, brand, serving and numbers, without the barcode', async () => {
    const [row] = await log(tacos);
    const [copy] = await copies();
    expect(String(row.food_item_id._id)).toBe(String(copy._id));
    expect(copy.toObject()).toMatchObject({ name: 'Protein shake', brand: 'Acme', source: 'custom', user_id: HEATHER, is_deleted: false });
    expect(copy.serving.toObject?.() ?? copy.serving).toMatchObject({ size: 1, unit: 'cup' });
    expect(copy.nutrition.calories_per_serving).toBe(300);
    expect(copy.nutrition.protein_grams).toBe(7);
    expect(copy.barcode).toBeUndefined();
    expect(copy.version_of).toBeUndefined();
    expect(String(copy.copied_from)).toBe(String(shake._id));
    expect(row.servings).toBe(2);
    expect(row.nutrition.calories_per_serving).toBe(300);
    expect(row.notes).toBe('Added from meal: Taco night');
    // Sam's is untouched.
    expect((await FoodItem.findById(shake._id)).user_id).toBe(SAM);
  });

  test('her own meal too', async () => {
    const rows = await log(mine);
    expect(rows.map((r) => [r.food_item_id.name, r.food_item_id.user_id, r.servings]))
      .toEqual([['Eggs', HEATHER, 1], ['Protein shake', HEATHER, 1.5]]);
    expect(await copyCount()).toBe(1);
    // A readable food is logged as ever.
    expect(String(rows[0].food_item_id._id)).toBe(String(eggs._id));
  });

  test('again, and from another meal, it is the same copy', async () => {
    const [first] = await log(tacos);
    const [second] = await log(tacos);
    const rows = await log(mine);
    expect(await copyCount()).toBe(1);
    expect(String(second.food_item_id._id)).toBe(String(first.food_item_id._id));
    expect(String(rows[1].food_item_id._id)).toBe(String(first.food_item_id._id));
  });

  test('twice on one meal, and two taps at once, is still one copy', async () => {
    const twice = await meal(HEATHER, 'Double', [[shake, 1], [shake, 2]]);
    await Promise.all([log(twice), log(tacos), log(mine)]);
    expect(await copyCount()).toBe(1);
  });

  test('a repeat with the same clientId makes nothing new', async () => {
    const clientId = 'client-copy-001';
    const first = await log(tacos, HEATHER, { clientId });
    const again = await log(tacos, HEATHER, { clientId });
    expect(again.map((r) => String(r._id))).toEqual(first.map((r) => String(r._id)));
    await Promise.all([log(mine, HEATHER, { clientId: 'client-copy-002' }), log(mine, HEATHER, { clientId: 'client-copy-002' })]);
    expect(await copyCount()).toBe(1);
    expect(await FoodLog.countDocuments({})).toBe(3);
  });

  test('another person gets their own', async () => {
    await log(tacos, HEATHER);
    await log(tacos, CHEF);
    expect(await copies(HEATHER)).toHaveLength(1);
    expect(await copies(CHEF)).toHaveLength(1);
  });

  test('a copy she removed is not brought back; a new one is made once', async () => {
    const [first] = await log(tacos);
    await M.deleteFitnessFood(null, { id: String(first.food_item_id._id) }, ctx());
    const [second] = await log(tacos);
    await log(tacos);
    expect(String(second.food_item_id._id)).not.toBe(String(first.food_item_id._id));
    expect(await copies()).toHaveLength(2);
    expect(await FoodItem.countDocuments({ user_id: HEATHER, copied_from: { $ne: null }, is_deleted: false })).toBe(1);
  });

  test('numbers are the meal\'s: its own snapshot, then what she has corrected on her copy', async () => {
    const changed = await meal(CHEF, 'Light tacos', [[shake, 1, { calories_per_serving: 250 }]]);
    const [row] = await log(changed);
    expect(row.nutrition.calories_per_serving).toBe(250);
    // The other meal says the food's own number, through the same copy.
    expect((await log(tacos))[0].nutrition.calories_per_serving).toBe(300);
    expect(await copyCount()).toBe(1);
    await M.updateFitnessFood(null, { id: String(row.food_item_id._id), input: { nutrition: { calories_per_serving: 200 } } }, ctx());
    const shown = (await list()).find((m) => m.name === 'Gym breakfast').food_items[1].food_item_id;
    const [, logged] = await log(mine);
    expect(logged.nutrition.calories_per_serving).toBe(shown.nutrition.calories_per_serving);
  });

  test('her own correction from before is the copy', async () => {
    const version = await food(HEATHER, 'Protein shake', 180, { brand: 'Acme', version_of: shake._id });
    const [row] = await log(tacos);
    expect(String(row.food_item_id._id)).toBe(String(version._id));
    expect(row.nutrition.calories_per_serving).toBe(180);
    expect(await copyCount()).toBe(0);
  });

  test('a guess stays marked as a guess', async () => {
    await FoodItem.updateOne({ _id: shake._id }, { source: 'ai' });
    const [first] = await log(tacos);
    const [second] = await log(tacos);
    expect([first.estimated, second.estimated]).toEqual([true, true]);
  });

  test('a food Sam deleted still copies; a food that is gone is skipped', async () => {
    await FoodItem.updateOne({ _id: shake._id }, { is_deleted: true });
    expect((await log(tacos))[0].food_item_id.is_deleted).toBe(false);
    await FoodItem.deleteOne({ _id: shake._id });
    expect(await log(tacos)).toEqual([]);
    expect((await log(mine)).map((r) => r.food_item_id.name)).toEqual(['Eggs']);
  });
});

describe('the lists show what logging will write', () => {
  const view = (m) => m.food_items.map((i) => [i.food_item_id.name, i.food_item_id.nutrition.calories_per_serving, i.servings]);

  test('before and after the copy exists, from the list and by id', async () => {
    const before = (await list()).find((m) => m.name === 'Gym breakfast');
    expect(view(before)).toEqual([['Eggs', 70, 1], ['Protein shake', 300, 1.5]]);
    expect(await copyCount()).toBe(0); // reading copies nothing
    const rows = await log(mine);
    expect(rows.map((r) => [r.food_item_id.name, r.nutrition.calories_per_serving, r.servings])).toEqual(view(before));
    const after = await one(mine);
    expect(view(after)).toEqual(view(before));
    // From here on the meal shows the food it logs.
    expect(String(after.food_items[1].food_item_id._id)).toBe(String(rows[1].food_item_id._id));
  });
});

describe('saveSharedFitnessMeal', () => {
  test('makes her own meal: same name, type, foods and amounts, unreadable ones copied', async () => {
    const salsa = await food(CHEF, 'Salsa', 20);
    const theirs = await meal(CHEF, 'Fiesta', [[salsa, 2], [shake, 0.5]], 'lunch');
    const saved = await save(theirs);
    expect(saved.name).toBe('Fiesta');
    expect(saved.meal_type).toBe('lunch');
    expect(saved.user_id).toBe(HEATHER);
    expect(saved.shared_by ?? null).toBeNull();
    const stored = await Meal.findById(saved._id);
    const [copy] = await copies();
    expect(stored.food_items.map((i) => [String(i.food_item_id), i.servings]))
      .toEqual([[String(salsa._id), 2], [String(copy._id), 0.5]]);
    // Readable food is pointed at, not copied.
    expect(await copyCount()).toBe(1);
    // Chef's is untouched.
    expect((await Meal.findById(theirs._id)).food_items.map((i) => String(i.food_item_id)))
      .toEqual([String(salsa._id), String(shake._id)]);
  });

  test('is hers to edit and remove', async () => {
    const saved = await save(tacos);
    const input = {
      name: 'My tacos', meal_type: 'lunch',
      food_items: saved.food_items.map((i) => ({ food_item_id: String(i.food_item_id._id), servings: 3 })),
    };
    const updated = await M.updateFitnessMeal(null, { id: String(saved._id), input }, ctx());
    expect(updated.name).toBe('My tacos');
    expect(await M.deleteFitnessMeal(null, { id: String(saved._id) }, ctx())).toBe(true);
  });

  test('keeps the numbers the shared meal showed her', async () => {
    const theirs = await meal(CHEF, 'Light tacos', [[shake, 1, { calories_per_serving: 250 }], [eggs, 2, { calories_per_serving: 60 }]]);
    await log(tacos); // the copy now exists at 300
    const shown = view(await one(theirs));
    const saved = await save(theirs);
    expect(view(saved)).toEqual(shown);
    expect((await log(saved)).map((r) => r.nutrition.calories_per_serving)).toEqual([250, 60]);
    expect(await copyCount()).toBe(1);
  });

  const view = (m) => m.food_items.map((i) => [i.food_item_id.name, i.food_item_id.nutrition.calories_per_serving, i.servings]);

  test('twice, or at once, is one meal and one copy', async () => {
    const [a, b] = await Promise.all([save(tacos), save(tacos)]);
    const c = await save(tacos);
    expect(new Set([a, b, c].map((m) => String(m._id))).size).toBe(1);
    expect(await Meal.countDocuments({ user_id: HEATHER, name: 'Taco night' })).toBe(1);
    expect(await copyCount()).toBe(1);
  });

  test('a meal of hers with that name, however it is typed, is returned instead', async () => {
    const hers = await meal(HEATHER, '  taco NIGHT ', [[eggs]]);
    const saved = await save(tacos);
    expect(String(saved._id)).toBe(String(hers._id));
    expect(await Meal.countDocuments({ user_id: HEATHER })).toBe(2);
    expect(await copyCount()).toBe(0);
  });

  test('on her own meal it changes nothing', async () => {
    const saved = await save(mine);
    expect(String(saved._id)).toBe(String(mine._id));
    expect(await Meal.countDocuments({ user_id: HEATHER })).toBe(1);
    expect(await copyCount()).toBe(0);
  });

  test('after she removes or renames hers, saving again makes one new one', async () => {
    const first = await save(tacos);
    await M.deleteFitnessMeal(null, { id: String(first._id) }, ctx());
    const second = await save(tacos);
    expect(String(second._id)).not.toBe(String(first._id));
    await Meal.updateOne({ _id: second._id }, { name: 'Renamed' });
    const third = await save(tacos);
    expect(third.name).toBe('Taco night');
    expect(String((await save(tacos))._id)).toBe(String(third._id));
    expect(await Meal.countDocuments({ user_id: HEATHER, is_deleted: false, name: 'Taco night' })).toBe(1);
    expect(await copyCount()).toBe(1);
  });

  test('a readable food the owner deleted is copied, so her meal can be edited', async () => {
    const salsa = await food(CHEF, 'Salsa', 20, { is_deleted: true });
    const theirs = await meal(CHEF, 'Old salsa', [[salsa, 1]]);
    const saved = await save(theirs);
    expect(saved.food_items[0].food_item_id.user_id).toBe(HEATHER);
    expect(saved.food_items[0].food_item_id.is_deleted).toBe(false);
  });

  test('a food that is gone is left out', async () => {
    const theirs = await meal(CHEF, 'Half gone', [[{ _id: id() }], [shake]]);
    const saved = await save(theirs);
    expect((await Meal.findById(saved._id)).food_items).toHaveLength(1);
  });
});

describe('yours wins', () => {
  const names = async (args, user) => (await list(args, user)).map((m) => [m.name, m.shared_by ?? null]);

  test('a shared meal is not listed beside one of hers with the same name', async () => {
    await meal(HEATHER, 'TACO night ', [[eggs]], 'lunch');
    const shared = async (args) => (await names(args)).filter(([, who]) => who);
    expect(await shared()).toEqual([]);
    expect(await shared({ search: 'taco' })).toEqual([]);
    // Also when the filter leaves hers out: hers is lunch, his is dinner.
    expect(await shared({ mealType: 'dinner' })).toEqual([]);
    expect((await names({}, CHEF)).map(([n]) => n)).toContain('Taco night');
  });

  test('saving one takes the shared one off her list; removing hers brings it back', async () => {
    expect((await names()).filter(([, who]) => who)).toEqual([['Taco night', 'Chef']]);
    const saved = await save(tacos);
    expect((await names()).filter(([n]) => n === 'Taco night')).toEqual([['Taco night', null]]);
    await M.deleteFitnessMeal(null, { id: String(saved._id) }, ctx());
    expect((await names()).filter(([n]) => n === 'Taco night')).toEqual([['Taco night', 'Chef']]);
  });
});

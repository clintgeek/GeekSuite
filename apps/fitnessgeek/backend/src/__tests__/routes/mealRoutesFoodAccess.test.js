/**
 * A meal is permission to have its foods copied (foodCopies.js), so the REST
 * meal writes may only put a food on a meal that its owner can read.
 */
import { describe, test, expect, jest, beforeEach } from '@jest/globals';
import express from 'express';
import request from 'supertest';

const mod = (p) => new URL(p, import.meta.url).pathname;

const ME = 'me';
const OWN = 'a'.repeat(24);
const THEIRS = 'b'.repeat(24); // a stranger's private food
const HELD = 'c'.repeat(24); // already on the meal, no longer readable

jest.unstable_mockModule(mod('../../middleware/auth.js'), () => ({
  authenticateToken: (req, res, next) => { req.user = { id: ME }; next(); }
}));
jest.unstable_mockModule(mod('../../services/householdAccess.js'), () => ({
  __esModule: true,
  householdMemberIds: async () => [],
  foodReadableFilter: (userId) => ({ owner: userId })
}));
const readable = jest.fn(async (filter) => [OWN].filter((id) => filter._id.$in.includes(id)).map((id) => ({ _id: id })));
jest.unstable_mockModule(mod('../../models/FoodItem.js'), () => ({
  __esModule: true,
  default: { find: (filter) => ({ select: () => ({ lean: () => readable(filter) }) }) }
}));

const saved = jest.fn(async function save() { return this; });
class FakeMeal {
  constructor(doc) { Object.assign(this, doc, { _id: 'meal-1' }); }
  save() { return saved.call(this); }
  static findById() { return { populate: async () => ({ _id: 'meal-1' }) }; }
  static findOne = jest.fn();
}
jest.unstable_mockModule(mod('../../models/Meal.js'), () => ({ __esModule: true, default: FakeMeal }));

const { default: mealRoutes } = await import('../../routes/mealRoutes.js');
const app = express();
app.use(express.json());
app.use('/api/meals', mealRoutes);

const items = (...ids) => ids.map((food_item_id) => ({ food_item_id, servings: 1 }));

beforeEach(() => {
  saved.mockClear();
  FakeMeal.findOne.mockReset().mockImplementation(async () =>
    new FakeMeal({ user_id: ME, name: 'Old', meal_type: 'lunch', food_items: items(HELD) }));
});

describe('REST meal writes', () => {
  test.each([
    ['a stranger\'s food', THEIRS],
    ['something that is not an id', 'nope']
  ])('cannot put %s on a new meal', async (_, id) => {
    const res = await request(app).post('/api/meals').send({ name: 'Grab', meal_type: 'lunch', food_items: items(OWN, id) });
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('FOOD_NOT_FOUND');
    expect(saved).not.toHaveBeenCalled();
  });

  test('cannot add one to a meal either', async () => {
    const res = await request(app).put('/api/meals/meal-1').send({ food_items: items(HELD, THEIRS) });
    expect(res.status).toBe(404);
    expect(saved).not.toHaveBeenCalled();
  });

  test('a readable food saves, and what was already on the meal may stay', async () => {
    expect((await request(app).post('/api/meals').send({ name: 'Mine', meal_type: 'lunch', food_items: items(OWN) })).status).toBe(201);
    expect((await request(app).put('/api/meals/meal-1').send({ food_items: items(HELD, OWN) })).status).toBe(200);
  });
});

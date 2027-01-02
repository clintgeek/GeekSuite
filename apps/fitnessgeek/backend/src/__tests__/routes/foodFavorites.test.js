// Favourites are limited to foods the person can read: an id is enough to ask,
// so without the check a favourite was a window onto somebody's private food.
const mod = (p) => new URL(p, import.meta.url).pathname;
import { describe, test, expect, jest, beforeEach } from '@jest/globals';
import express from 'express';
import request from 'supertest';

const ME = 'user-me';
const FOOD = '64b000000000000000000001';
const VISIBLE = { $or: [{ user_id: ME }, { user_id: null }, { user_id: { $exists: false } }] };

jest.unstable_mockModule(mod('../../middleware/auth.js'), () => ({
  authenticateToken: (req, _res, next) => { req.user = { id: ME }; next(); },
  optionalAuth: (_req, _res, next) => next(),
}));
jest.unstable_mockModule(mod('../../models/FoodLog.js'), () => ({ __esModule: true, default: {} }));
const UserSettings = { findOne: jest.fn(), findOneAndUpdate: jest.fn(async () => ({})) };
jest.unstable_mockModule(mod('../../models/UserSettings.js'), () => ({ __esModule: true, default: UserSettings }));
jest.unstable_mockModule(mod('../../services/unifiedFoodService.js'), () => ({ __esModule: true, default: {} }));
const FoodItem = { find: jest.fn(), exists: jest.fn() };
jest.unstable_mockModule(mod('../../models/FoodItem.js'), () => ({ __esModule: true, default: FoodItem }));

const { default: foodRoutes } = await import('../../routes/foodRoutes.js');
const app = express();
app.use('/api/foods', foodRoutes);

beforeEach(() => {
  UserSettings.findOneAndUpdate.mockClear();
  FoodItem.exists.mockReset();
});

describe('POST /api/foods/favorites/:foodId', () => {
  test('a food the person can read is saved', async () => {
    FoodItem.exists.mockResolvedValue({ _id: FOOD });
    const res = await request(app).post(`/api/foods/favorites/${FOOD}`);
    expect(res.status).toBe(200);
    expect(FoodItem.exists).toHaveBeenCalledWith({ _id: FOOD, is_deleted: false, ...VISIBLE });
    expect(UserSettings.findOneAndUpdate).toHaveBeenCalledTimes(1);
  });

  test('somebody else’s private food answers like a missing one, and nothing is saved', async () => {
    FoodItem.exists.mockResolvedValue(null);
    const res = await request(app).post(`/api/foods/favorites/${FOOD}`);
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('FOOD_NOT_FOUND');
    expect(UserSettings.findOneAndUpdate).not.toHaveBeenCalled();
  });

  test('an id that is not an id is a 404 too', async () => {
    const res = await request(app).post('/api/foods/favorites/nope');
    expect(res.status).toBe(404);
    expect(FoodItem.exists).not.toHaveBeenCalled();
    expect(UserSettings.findOneAndUpdate).not.toHaveBeenCalled();
  });
});

test('GET /api/foods/favorites reads only foods the person can see', async () => {
  UserSettings.findOne.mockResolvedValue({ favorite_foods: [FOOD] });
  FoodItem.find.mockReturnValue({ lean: async () => [] });
  await request(app).get('/api/foods/favorites');
  expect(FoodItem.find).toHaveBeenCalledWith({ _id: { $in: [FOOD] }, is_deleted: false, ...VISIBLE });
});

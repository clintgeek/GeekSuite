// jest resolves an `unstable_mockModule` specifier against the *setup* file
// rather than this one, so every relative mock target is made absolute first
// (same shape as weight.test.js).
const mod = (p) => new URL(p, import.meta.url).pathname;

// `POST /api/foods` is gone: its "does this food exist" lookup was not scoped
// to the caller, so it handed back other people's private foods. The app creates
// foods through the gateway.
//
// `GET /api/foods/:id` is also pinned here: it used to inline its own
// `{user_id: null}` visibility check; it now uses the shared
// `foodCatalogVisibilityFilter`, which additionally matches a legacy row
// with no `user_id` key at all.

import { describe, test, expect, jest } from '@jest/globals';
import express from 'express';
import request from 'supertest';

const OWNER = 'user-owner';

jest.unstable_mockModule(mod('../../middleware/auth.js'), () => ({
  authenticateToken: (req, res, next) => {
    req.user = { id: OWNER, _id: OWNER };
    next();
  },
  optionalAuth: (req, res, next) => next(),
}));

jest.unstable_mockModule(mod('../../models/FoodLog.js'), () => ({ __esModule: true, default: {} }));
jest.unstable_mockModule(mod('../../models/UserSettings.js'), () => ({
  __esModule: true,
  default: { findOne: jest.fn().mockResolvedValue(null) },
}));
jest.unstable_mockModule(mod('../../services/unifiedFoodService.js'), () => ({
  __esModule: true,
  default: { search: jest.fn(), getByBarcode: jest.fn() },
}));

jest.unstable_mockModule(mod('../../models/FoodItem.js'), () => {
  function FoodItem(attrs) {
    Object.assign(this, attrs);
    this.save = jest.fn().mockResolvedValue({ _id: 'new-food', ...attrs });
  }
  FoodItem.findOne = jest.fn();
  return { __esModule: true, default: FoodItem };
});

const { default: FoodItem } = await import('../../models/FoodItem.js');
const { default: foodRoutes } = await import('../../routes/foodRoutes.js');

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/foods', foodRoutes);
  return app;
}

describe('POST /api/foods', () => {
  test('no longer exists, and looks nothing up', async () => {
    FoodItem.findOne.mockResolvedValueOnce({ _id: 'private-1', user_id: 'somebody-else' });

    const res = await request(buildApp())
      .post('/api/foods')
      .send({ name: { $gte: '' }, brand: { $gte: '' }, nutrition: { calories_per_serving: 1 } });

    expect(res.status).toBe(404);
    expect(FoodItem.findOne).not.toHaveBeenCalled();
    FoodItem.findOne.mockReset();
  });
});

describe('GET /api/foods/:id — catalog visibility (Q41)', () => {
  test('the query now carries the shared foodCatalogVisibilityFilter shape', async () => {
    FoodItem.findOne.mockResolvedValueOnce({ _id: 'f1', name: 'Global Food', user_id: null });

    const res = await request(buildApp()).get('/api/foods/f1');

    expect(res.status).toBe(200);
    expect(FoodItem.findOne).toHaveBeenCalledWith(
      expect.objectContaining({
        _id: 'f1',
        is_deleted: false,
        $or: expect.arrayContaining([
          { user_id: OWNER },
          { user_id: null },
          { user_id: { $exists: false } },
        ]),
      })
    );
  });
});

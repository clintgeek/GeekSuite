// The server log must not hold what somebody weighs, what their blood pressure
// was, what they ate, or what they shared. Counts and lengths are enough.
const mod = (p) => new URL(p, import.meta.url).pathname;
import { describe, test, expect, jest, beforeEach } from '@jest/globals';
import express from 'express';
import request from 'supertest';

const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
const logged = () => JSON.stringify(Object.values(logger).flatMap((f) => f.mock.calls));

jest.unstable_mockModule(mod('../../config/logger.js'), () => ({ __esModule: true, default: logger }));
jest.unstable_mockModule(mod('../../middleware/auth.js'), () => ({
  authenticateToken: (req, _res, next) => { req.user = { id: 'u1' }; next(); },
  optionalAuth: (_req, _res, next) => next(),
}));
const row = () => {
  const Model = jest.fn(function Row(doc) { Object.assign(this, doc); this.save = async () => this; });
  Model.findOne = jest.fn(async () => null);
  return { __esModule: true, default: Model };
};
jest.unstable_mockModule(mod('../../models/Weight.js'), row);
jest.unstable_mockModule(mod('../../models/BloodPressure.js'), row);
jest.unstable_mockModule(mod('../../models/UserSettings.js'), () => ({ __esModule: true, default: { getOrCreate: async () => ({}) } }));
jest.unstable_mockModule(mod('../../services/cacheService.js'), () => ({ __esModule: true, default: { invalidateUserAI: async () => {}, invalidateUserReports: async () => {} } }));
jest.unstable_mockModule(mod('../../services/unifiedFoodService.js'), () => ({ __esModule: true, default: { search: async () => [], suggest: async () => [] } }));

const { default: weightRoutes } = await import('../../routes/weightRoutes.js');
const { default: bpRoutes } = await import('../../routes/bloodPressureRoutes.js');
const { default: foodRoutes } = await import('../../routes/foodRoutes.js');
const { default: shareTargetRoutes } = await import('../../routes/shareTargetRoutes.js');
const app = express();
app.use(express.json());
app.use('/weight', weightRoutes);
app.use('/bp', bpRoutes);
app.use('/foods', foodRoutes);
app.use('/share-target', shareTargetRoutes);

beforeEach(() => Object.values(logger).forEach((f) => f.mockClear()));

describe('nothing personal reaches the log', () => {
  test('a weight', async () => {
    expect((await request(app).post('/weight').send({ weight_value: 187.3, log_date: '2026-12-01' })).status).toBe(201);
    expect(logged()).toMatch(/Created weight log/);
    expect(logged()).not.toMatch(/187/);
  });

  test('a blood pressure reading', async () => {
    expect((await request(app).post('/bp').send({ systolic: 143, diastolic: 91, pulse: 77, log_date: '2026-12-01' })).status).toBe(201);
    expect(logged()).toMatch(/Created blood pressure log/);
    expect(logged()).not.toMatch(/143|91|77/);
  });

  test.each(['/foods?search=pickled%20herring', '/foods/suggest?q=pickled%20herring'])('the words of a food search: %s', async (url) => {
    expect((await request(app).get(url)).status).toBe(200);
    expect(logged()).not.toMatch(/herring/);
    expect(logged()).toMatch(/"queryLength":15/);
  });

  test('the text of a share that carried no file', async () => {
    await request(app).post('/share-target').field('text', 'my scan results');
    expect(logged()).not.toMatch(/scan results/);
    expect(logged()).toMatch(/"textFieldLengths":\{"text":15\}/);
  });
});

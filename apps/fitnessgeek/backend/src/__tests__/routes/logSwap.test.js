/**
 * "It was something else" puts new entries where an old one stood, and Undo
 * puts the same row back. The real FoodLog schema runs over an in-memory
 * collection, because the place in the list is `created_at`, which mongoose
 * refuses to change unless asked properly.
 */
import { describe, test, expect, beforeEach, jest } from '@jest/globals';
import express from 'express';
import request from 'supertest';
import mongoose from 'mongoose';

const mod = (p) => new URL(p, import.meta.url).pathname;
const oid = (n) => new mongoose.Types.ObjectId(String(n).padStart(24, '0'));
const id = (n) => String(oid(n));

const updateFromLogs = jest.fn(async () => {});
const foodFindOne = jest.fn();
jest.unstable_mockModule(mod('../../middleware/auth.js'), () => ({
  authenticateToken: (req, _res, next) => { req.user = { id: 'heather' }; next(); },
  optionalAuth: (_req, _res, next) => next()
}));
jest.unstable_mockModule(mod('../../models/DailySummary.js'), () => ({ __esModule: true, default: { updateFromLogs } }));
jest.unstable_mockModule(mod('../../models/UserSettings.js'), () => ({ __esModule: true, default: {} }));
jest.unstable_mockModule(mod('../../models/FoodItem.js'), () => ({ __esModule: true, default: { findOne: foodFindOne } }));
jest.unstable_mockModule(mod('../../services/householdAccess.js'), () => ({
  __esModule: true, householdMemberIds: async () => [], mealSharers: async () => new Map(), foodReadableFilter: (userId) => ({ owner: userId })
}));
jest.unstable_mockModule(mod('../../services/describeAndLogService.js'), () => ({ __esModule: true, default: {} }));

const { default: FoodLog } = await import('../../models/FoodLog.js');
const { default: logRoutes } = await import('../../routes/logRoutes.js');

let rows = [];
const matches = (row, f) => Object.entries(f).every(([key, want]) => (
  want?.$in ? want.$in.some((v) => String(v) === String(row[key])) : String(row[key]) === String(want)
));
const cursor = (found) => ({ toArray: async () => found.map((r) => ({ ...r })) });
Object.assign(FoodLog.collection, {
  find: (f) => cursor(rows.filter((r) => matches(r, f))),
  findOne: async (f) => rows.find((r) => matches(r, f)) || null,
  insertOne: async (doc) => { rows.push({ ...doc }); return { acknowledged: true, insertedId: doc._id }; },
  updateMany: async (f, { $set }) => { rows.filter((r) => matches(r, f)).forEach((r) => Object.assign(r, $set)); return { acknowledged: true }; },
  deleteOne: async (f) => { const i = rows.findIndex((r) => matches(r, f)); if (i >= 0) rows.splice(i, 1); return { deletedCount: i >= 0 ? 1 : 0 }; },
  deleteMany: async (f) => { rows = rows.filter((r) => !matches(r, f)); return { deletedCount: 1 }; }
});

const app = express();
app.use(express.json());
app.use('/api/logs', logRoutes);
const post = (path, body) => request(app).post(`/api/logs${path}`).send(body);

const row = (n, over = {}) => ({
  _id: oid(n), user_id: 'heather', food_item_id: oid(90 + n), log_date: new Date('2026-10-14T00:00:00Z'), meal_type: 'lunch',
  servings: 1, nutrition: { calories_per_serving: 220, protein_grams: null }, created_at: new Date(`2026-10-14T12:0${n}:00Z`), ...over
});

beforeEach(() => {
  rows = [
    row(1),
    row(2, { estimated: true, notes: 'with bread', servings: 1.5 }),
    row(3),
    // Just logged, today, and the words had put it in dinner.
    row(4, { log_date: new Date('2026-10-15T00:00:00Z'), meal_type: 'dinner', created_at: new Date('2026-10-15T09:00:00Z') })
  ];
  updateFromLogs.mockClear();
  foodFindOne.mockReset().mockReturnValue({ lean: async () => ({ _id: oid(92) }) });
});
const inOrder = () => [...rows].sort((a, b) => a.created_at - b.created_at).map((r) => String(r._id));

describe('replacing an entry', () => {
  test('the new one takes its day, meal and place, and both days are added up again', async () => {
    const res = await post(`/${id(2)}/replace`, { with: [id(4)] });
    expect(res.status).toBe(200);
    expect(inOrder()).toEqual([id(1), id(4), id(3)]);
    expect(rows.find((r) => String(r._id) === id(4))).toMatchObject({ meal_type: 'lunch', log_date: new Date('2026-10-14T00:00:00Z') });
    expect(updateFromLogs.mock.calls.map(([, d]) => new Date(d).toISOString().slice(0, 10)).sort()).toEqual(['2026-10-14', '2026-10-15']);
  });

  test('Undo puts the same row back: its number, its marker, its note, its place', async () => {
    const before = structuredClone({ ...rows[1], _id: id(2), food_item_id: id(92) });
    const { body } = await post(`/${id(2)}/replace`, { with: [id(4)] });
    for (let i = 0; i < 2; i += 1) { // a retry of the same Undo changes nothing more
      expect((await post('/restore', { log: body.data.replaced, remove: [id(4)] })).status).toBe(200);
    }
    expect(inOrder()).toEqual([id(1), id(2), id(3)]);
    const back = rows.find((r) => String(r._id) === id(2));
    expect({ ...back, _id: String(back._id), food_item_id: String(back.food_item_id) }).toMatchObject(before);
  });

  test("nothing goes when what replaces it isn't there, or isn't this person's", async () => {
    rows[3].user_id = 'chef';
    for (const other of [id(4), id(8), id(2)]) {
      expect((await post(`/${id(2)}/replace`, { with: [other] })).status).toBe(404);
    }
    rows[3].user_id = 'heather';
    rows[1].user_id = 'chef';
    expect((await post(`/${id(2)}/replace`, { with: [id(4)] })).status).toBe(404);
    expect(rows).toHaveLength(4);
    expect(rows[3].meal_type).toBe('dinner');
  });

  test('bad ids are a 400', async () => {
    for (const body of [{}, { with: [] }, { with: ['x'] }, { with: [{ $ne: null }] }]) {
      expect((await post(`/${id(2)}/replace`, body)).status).toBe(400);
    }
    expect((await post('/restore', { log: { _id: { $ne: 1 } }, remove: [id(4)] })).status).toBe(400);
  });
});

test('Undo will not log a food this person cannot read, nor write as anyone else', async () => {
  foodFindOne.mockReturnValue({ lean: async () => null });
  const log = { _id: id(7), food_item_id: id(9), log_date: '2026-10-14', meal_type: 'lunch', servings: 1, user_id: 'chef' };
  expect((await post('/restore', { log, remove: [id(4)] })).status).toBe(404);
  expect(rows).toHaveLength(4);
  foodFindOne.mockReturnValue({ lean: async () => ({}) });
  await post('/restore', { log, remove: [id(4)] });
  expect(rows.find((r) => String(r._id) === id(7)).user_id).toBe('heather');
});

test('Undo of a removed meal puts a row back with nothing to take out', async () => {
  const log = { _id: id(7), food_item_id: id(92), log_date: '2026-10-14', meal_type: 'lunch', servings: 1, meal_log_id: 'm-1' };
  for (let i = 0; i < 2; i += 1) {
    expect((await post('/restore', { log, remove: [] })).status).toBe(200);
  }
  expect(rows).toHaveLength(5);
  expect(rows.find((r) => String(r._id) === id(7))).toMatchObject({ meal_log_id: 'm-1', meal_type: 'lunch' });
});

describe('Undo, sent twice at once', () => {
  test('the second insert finding the row already back is not an error', async () => {
    const { body } = await post(`/${id(2)}/replace`, { with: [id(4)] });
    const insertOne = FoodLog.collection.insertOne;
    const exists = jest.spyOn(FoodLog, 'exists').mockImplementation(async ({ user_id: user, $or }) => (
      rows.some((r) => r.user_id === user && $or.some((f) => matches(r, f))) ? { _id: 1 } : null
    ));
    FoodLog.collection.insertOne = async (doc) => {
      rows.push({ ...doc }); // the other copy, a moment earlier
      throw Object.assign(new Error('E11000 duplicate key error'), { code: 11000 });
    };
    try {
      expect((await post('/restore', { log: body.data.replaced, remove: [id(4)] })).status).toBe(200);
      expect(inOrder()).toEqual([id(1), id(2), id(3)]);
    } finally {
      FoodLog.collection.insertOne = insertOne;
      exists.mockRestore();
    }
  });
});

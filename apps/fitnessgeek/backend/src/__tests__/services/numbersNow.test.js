/**
 * Saving a meal from an entry whose number was corrected since: the dialog
 * must show what the meal will log, which is the corrected number.
 */
import { test, expect, jest } from '@jest/globals';
import mongoose from 'mongoose';

jest.unstable_mockModule(new URL('../../models/DailySummary.js', import.meta.url).pathname, () => ({ __esModule: true, default: {} }));
const { default: FoodItem } = await import('../../models/FoodItem.js');
const { default: FoodLog } = await import('../../models/FoodLog.js');
const { numbersNow } = await import('../../services/foodLogSwap.js');

const oid = (n) => new mongoose.Types.ObjectId(String(n).padStart(24, '0'));
const has = (row, [key, want]) => (want?.$in ? want.$in.some((v) => String(v) === String(row[key])) : String(row[key]) === String(want));
const serve = (Model, rows) => {
  Model.collection.find = (f) => ({ toArray: async () => rows.filter((r) => Object.entries(f).every((e) => has(r, e))).map((r) => ({ ...r })) });
};
const n = (calories_per_serving) => ({ calories_per_serving });

test("an entry repeating a corrected number gets the new one; one changed on purpose keeps its own; nobody else's is read", async () => {
  serve(FoodItem, [
    { _id: oid(1), user_id: 'me', nutrition: n(400), corrected_from: [500], is_deleted: false },
    { _id: oid(2), user_id: null, nutrition: n(700), is_deleted: false },
    { _id: oid(3), user_id: 'me', version_of: oid(2), nutrition: n(650), corrected_from: [700], is_deleted: false }
  ]);
  serve(FoodLog, [
    { _id: oid(11), user_id: 'me', food_item_id: oid(1), nutrition: n(500) },
    { _id: oid(12), user_id: 'me', food_item_id: oid(1), nutrition: n(300) },
    { _id: oid(13), user_id: 'me', food_item_id: oid(2), nutrition: n(700) },
    { _id: oid(14), user_id: 'other', food_item_id: oid(2), nutrition: n(700) }
  ]);
  const now = await numbersNow('me', [11, 12, 13, 14].map((x) => String(oid(x))));
  expect(Object.values(now).map((x) => x.calories_per_serving)).toEqual([400, 300, 650]);
});

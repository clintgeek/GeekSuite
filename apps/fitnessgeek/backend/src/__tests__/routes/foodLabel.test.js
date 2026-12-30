// POST /api/foods/label, /from-label and /from-label/:id/logged, over the real
// router and the real FoodItem schema. The model and the database are stubs.
import { describe, test, expect, jest, beforeEach } from '@jest/globals';
import express from 'express';
import request from 'supertest';

const mod = (p) => new URL(p, import.meta.url).pathname;
const ME = 'user-me';

jest.unstable_mockModule(mod('../../middleware/auth.js'), () => ({
  authenticateToken: (req, res, next) => { req.user = { id: ME }; next(); },
  optionalAuth: (req, res, next) => next(),
}));
const feature = jest.fn();
jest.unstable_mockModule(mod('../../services/aiGeekClient.js'), () => ({
  __esModule: true,
  default: { feature, isConfigured: () => false },
  imagePart: (mediaType, data) => ({ type: 'image', mediaType, data }),
  UNAVAILABLE_MESSAGE: '',
}));

const { default: FoodItem } = await import('../../models/FoodItem.js');
const { default: FoodLog } = await import('../../models/FoodLog.js');
const { default: foodRoutes } = await import('../../routes/foodRoutes.js');

const app = express();
app.use(express.json());
app.use('/api/foods', foodRoutes);

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
const ANSWER = {
  readable: true, name: 'Oat Granola', brand: null, serving_description: '2/3 cup', serving_amount: 55,
  serving_unit: 'g', servings_per_container: 8, calories: 230, fat_grams: 8, saturated_fat_grams: 1,
  carbs_grams: 37, fiber_grams: 4, sugar_grams: 12, protein_grams: 3, sodium_mg: 160,
};
const CODE = '049000028904';
const FOOD = {
  barcode: CODE,
  name: 'Oat Granola',
  serving: { description: '2/3 cup', amount: 55, unit: 'g' },
  nutrition: { calories_per_serving: 230, protein_grams: null, carbs_grams: 37, fat_grams: 8, fiber_grams: 4, sugar_grams: 12, sodium_mg: 160 },
};

// The live rows a lookup can see. `findOne` answers both `.lean()` and await.
let rows;
let save;
const lean = (value) => ({ lean: async () => value, then: (...a) => Promise.resolve(value).then(...a) });
beforeEach(() => {
  jest.restoreAllMocks();
  feature.mockReset();
  rows = [];
  jest.spyOn(FoodItem, 'findOne').mockImplementation((q) => lean(
    rows.find((r) => (q.barcode ? r.barcode === q.barcode : String(r._id) === String(q._id))) || null
  ));
  jest.spyOn(FoodItem, 'find').mockReturnValue(lean([]));
  save = jest.spyOn(FoodItem.prototype, 'save').mockImplementation(async function store() {
    await this.validate();
    return this;
  });
});

const row = (extra) => ({
  _id: '64b000000000000000000001', name: 'Granola Bites', barcode: CODE, user_id: null, is_deleted: false,
  nutrition: { calories_per_serving: 200 }, serving: { size: 40, unit: 'g' }, source: 'custom', ...extra,
});

describe('POST /api/foods/label', () => {
  test('reads the photo and saves nothing', async () => {
    feature.mockResolvedValue({ ok: true, data: ANSWER });
    const res = await request(app).post('/api/foods/label').field('barcode', CODE).attach('file', JPEG, 'label.jpg');
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ status: 'read', warnings: [], food: { name: 'Oat Granola', nutrition: { calories_per_serving: 230 } } });
    expect(feature.mock.calls[0][1].quotaKey).toBe(ME);
    expect(save).not.toHaveBeenCalled();
  });

  test('goes by the bytes: text, a GIF and a PDF are refused before any model call', async () => {
    for (const bytes of ['not a photo', 'GIF89a......', '%PDF-1.7 ....']) {
      const res = await request(app).post('/api/foods/label')
        .attach('file', Buffer.from(bytes), { filename: 'label.jpg', contentType: 'image/jpeg' });
      expect(res.status).toBe(415);
      expect(res.body.error.message).toBe('That isn’t a photo I can read. Use a JPEG or PNG.');
    }
    expect(feature).not.toHaveBeenCalled();
  });

  test('over 1 MB, or no photo at all, is refused in words', async () => {
    const big = await request(app).post('/api/foods/label').attach('file', Buffer.concat([JPEG, Buffer.alloc(1024 * 1024)]), 'label.jpg');
    expect(big.status).toBe(413);
    expect(big.body.error.message).toBe('That photo is too big. Try taking it again.');
    expect((await request(app).post('/api/foods/label')).status).toBe(400);
    expect(feature).not.toHaveBeenCalled();
  });

  test('a model that is down is an answer, not a 500', async () => {
    feature.mockResolvedValue({ ok: false, reason: 'unavailable' });
    const res = await request(app).post('/api/foods/label').attach('file', JPEG, 'label.jpg');
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('failed');
  });
});

describe('POST /api/foods/from-label', () => {
  test('saves a shared row carrying the barcode, at the printed weight, unknowns as null', async () => {
    const res = await request(app).post('/api/foods/from-label').send(FOOD);
    expect(res.status).toBe(201);
    const stored = save.mock.contexts[0].toObject();
    expect(stored).toMatchObject({ name: 'Oat Granola', barcode: CODE, source: 'custom', source_id: `label:${CODE}`, serving: { size: 55, unit: 'g' } });
    expect(stored.user_id).toBeNull();
    expect(stored.nutrition.protein_grams).toBeNull();
    expect(res.body.data.food).toMatchObject({ id: String(stored._id), barcode: CODE, nutrition: { calories_per_serving: 230, protein_grams: null } });
  });

  test('a zero-calorie food is a food', async () => {
    const res = await request(app).post('/api/foods/from-label').send({ ...FOOD, nutrition: { calories_per_serving: 0 } });
    expect(res.status).toBe(201);
    expect(res.body.data.food.nutrition.calories_per_serving).toBe(0);
  });

  test('without a weight the serving is one serving, with the printed words beside it', async () => {
    await request(app).post('/api/foods/from-label').send({ ...FOOD, serving: { description: '2/3 cup', amount: null, unit: null } });
    expect(save.mock.contexts[0].toObject().serving).toEqual({ size: 1, unit: 'serving (2/3 cup)' });
  });

  test('without a barcode the row is the person’s own', async () => {
    const res = await request(app).post('/api/foods/from-label').send({ ...FOOD, barcode: undefined });
    expect(res.status).toBe(201);
    const stored = save.mock.contexts[0].toObject();
    expect(stored.user_id).toBe(ME);
    expect(stored.barcode).toBeUndefined();
  });

  test('a barcode somebody saved already is refused with that food, and nothing is written', async () => {
    rows = [row()];
    const res = await request(app).post('/api/foods/from-label').send(FOOD);
    expect(res.status).toBe(409);
    expect(res.body.error).toEqual({ code: 'BARCODE_TAKEN', message: 'This barcode is already saved as Granola Bites. Use that, or save yours without the barcode.' });
    expect(res.body.data.food).toMatchObject({ id: row()._id, name: 'Granola Bites' });
    expect(save).not.toHaveBeenCalled();
  });

  test('another person’s private food is not named', async () => {
    rows = [row({ user_id: 'someone-else', name: 'Secret Snack' })];
    const res = await request(app).post('/api/foods/from-label').send(FOOD);
    expect(res.status).toBe(409);
    expect(res.body.data.food).toBeNull();
    expect(JSON.stringify(res.body)).not.toContain('Secret Snack');
  });

  test('losing the race to the same barcode gives the same answer', async () => {
    save.mockImplementation(async () => {
      rows = [row()];
      throw Object.assign(new Error('E11000 duplicate key'), { code: 11000 });
    });
    const res = await request(app).post('/api/foods/from-label').send(FOOD);
    expect(res.status).toBe(409);
    expect(res.body.data.food.name).toBe('Granola Bites');
  });

  test('refuses what cannot be a food, in words, and writes nothing', async () => {
    const bad = [
      { ...FOOD, name: '  ' },
      { ...FOOD, barcode: '12ab' },
      { ...FOOD, barcode: { $ne: null } },
      { ...FOOD, nutrition: {} },
      { ...FOOD, nutrition: { calories_per_serving: -1 } },
      { ...FOOD, nutrition: { calories_per_serving: 100, fat_grams: '9' } },
      { ...FOOD, serving: { amount: 55, unit: 'cup' } },
    ];
    for (const body of bad) {
      const res = await request(app).post('/api/foods/from-label').send(body);
      expect([res.status, res.body.error.code]).toEqual([400, 'VALIDATION_ERROR']);
    }
    expect(save).not.toHaveBeenCalled();
  });
});

describe('POST /api/foods/from-label/:id/logged', () => {
  const LOG = '64b0000000000000000000aa';
  test('marks this person’s entries of that food as not an estimate', async () => {
    rows = [row()];
    const update = jest.spyOn(FoodLog, 'updateMany').mockResolvedValue({ modifiedCount: 1 });
    const res = await request(app).post(`/api/foods/from-label/${row()._id}/logged`).send({ logIds: [LOG] });
    expect(res.body.data).toEqual({ marked: 1 });
    expect(update).toHaveBeenCalledWith(
      { _id: { $in: [LOG] }, user_id: ME, food_item_id: row()._id },
      { $set: { estimated: false } }
    );
  });

  test('only for a food read from a label', async () => {
    const update = jest.spyOn(FoodLog, 'updateMany').mockResolvedValue({ modifiedCount: 0 });
    const res = await request(app).post(`/api/foods/from-label/${row()._id}/logged`).send({ logIds: [LOG] });
    expect(res.status).toBe(404);
    expect(FoodItem.findOne).toHaveBeenCalledWith(expect.objectContaining({ source_id: { $regex: '^label:' } }));
    expect((await request(app).post(`/api/foods/from-label/${row()._id}/logged`).send({ logIds: [{ $ne: 1 }] })).status).toBe(400);
    expect(update).not.toHaveBeenCalled();
  });
});

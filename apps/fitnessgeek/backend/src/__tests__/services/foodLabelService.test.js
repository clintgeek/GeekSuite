// Reading a nutrition label: what is asked of the model, and what is believed
// of its answer. The model is a stub; nothing here leaves the process.
import { describe, test, expect, jest, beforeEach } from '@jest/globals';

const mod = (p) => new URL(p, import.meta.url).pathname;
const feature = jest.fn();
jest.unstable_mockModule(mod('../../services/aiGeekClient.js'), () => ({
  __esModule: true,
  default: { feature },
  imagePart: (mediaType, data) => ({ type: 'image', mediaType, data }),
}));

const {
  readLabel, parseLabelAnswer, caloriesFitMacros, metricUnit, LABEL_SCHEMA,
  UNREADABLE_MESSAGE, FAILED_MESSAGE, TIMEOUT_MESSAGE, CAPPED_MESSAGE,
} = await import('../../services/foodLabelService.js');

const GRANOLA = {
  readable: true, name: 'Oat Granola', brand: 'Acme', serving_description: '2/3 cup',
  serving_amount: 55, serving_unit: 'g', servings_per_container: 8, calories: 230,
  fat_grams: 8, saturated_fat_grams: 1, carbs_grams: 37, fiber_grams: 4, sugar_grams: 12,
  protein_grams: 3, sodium_mg: 160,
};
const PHOTO = Buffer.from('photo bytes');

beforeEach(() => feature.mockReset());

describe('readLabel', () => {
  test('asks a vision model for the schema, on this person’s quota, once', async () => {
    feature.mockResolvedValue({ ok: true, data: GRANOLA });
    const result = await readLabel({ buffer: PHOTO, mimeType: 'image/jpeg', userId: 'u1' });

    expect(feature).toHaveBeenCalledTimes(1);
    const [name, payload, options] = feature.mock.calls[0];
    expect(name).toBe('foodLabel');
    expect(payload).toMatchObject({ need: 'vision+structured:balanced', quotaKey: 'u1', temperature: 0, schema: LABEL_SCHEMA });
    expect(options).toEqual({ timeoutMs: 45000 });
    expect(payload.messages[1].content[1]).toEqual({ type: 'image', mediaType: 'image/jpeg', data: PHOTO.toString('base64') });
    expect(result).toEqual({
      status: 'read',
      warnings: [],
      food: {
        name: 'Oat Granola',
        brand: 'Acme',
        serving: { description: '2/3 cup', amount: 55, unit: 'g' },
        servings_per_container: 8,
        nutrition: {
          calories_per_serving: 230, protein_grams: 3, carbs_grams: 37, fat_grams: 8,
          fiber_grams: 4, sugar_grams: 12, saturated_fat_grams: 1, sodium_mg: 160,
        },
      },
    });
  });

  test('a model that could not answer is "failed", never "unreadable", and says which kind', async () => {
    for (const [reason, message] of [['unavailable', FAILED_MESSAGE], ['timeout', TIMEOUT_MESSAGE], ['cap', CAPPED_MESSAGE], ['unparseable', FAILED_MESSAGE]]) {
      feature.mockResolvedValueOnce({ ok: false, reason });
      expect(await readLabel({ buffer: PHOTO, mimeType: 'image/png', userId: 'u1' })).toEqual({ status: 'failed', food: null, warnings: [], message });
    }
  });
});

describe('parseLabelAnswer', () => {
  test('what could not be read stays null; a printed 0 stays 0', () => {
    const { status, food } = parseLabelAnswer({ ...GRANOLA, protein_grams: null, sodium_mg: undefined, fiber_grams: 0 });
    expect(status).toBe('read');
    expect(food.nutrition.protein_grams).toBeNull();
    expect(food.nutrition.sodium_mg).toBeNull();
    expect(food.nutrition.fiber_grams).toBe(0);
  });

  test('a number that is not one is null: negative, a hedge, absurd, a boolean', () => {
    const { food } = parseLabelAnswer({ ...GRANOLA, fat_grams: -3, carbs_grams: '~37', calories: 230000, protein_grams: false, sugar_grams: '12' });
    expect(food.nutrition).toMatchObject({ fat_grams: null, carbs_grams: null, calories_per_serving: null, protein_grams: null, sugar_grams: 12 });
  });

  test('the printed serving is kept as words: "2/3 cup" is never turned into 2', () => {
    const { food } = parseLabelAnswer({ ...GRANOLA, serving_amount: null, serving_unit: null });
    expect(food.serving).toEqual({ description: '2/3 cup', amount: null, unit: null });
  });

  test('a serving amount with no metric unit says nothing', () => {
    expect(parseLabelAnswer({ ...GRANOLA, serving_unit: 'cup' }).food.serving).toEqual({ description: '2/3 cup', amount: null, unit: null });
    expect(metricUnit('mL')).toBe('ml');
  });

  test('not a label, or nothing legible on it, is "unreadable"', () => {
    const nothing = Object.fromEntries(Object.keys(GRANOLA).map((k) => [k, null]));
    for (const answer of [{ ...GRANOLA, readable: false }, { ...nothing, readable: true }]) {
      expect(parseLabelAnswer(answer)).toEqual({ status: 'unreadable', food: null, warnings: [], message: UNREADABLE_MESSAGE });
    }
  });

  test('JSON inside prose is still read; prose alone is a failure', () => {
    expect(parseLabelAnswer(`Here: ${JSON.stringify(GRANOLA)}`).status).toBe('read');
    expect(parseLabelAnswer('I see a cat.').status).toBe('failed');
  });

  test('calories that cannot come from the macros are flagged, not refused', () => {
    const misread = parseLabelAnswer({ ...GRANOLA, calories: 730 });
    expect(misread.status).toBe('read');
    expect(misread.food.nutrition.calories_per_serving).toBe(730);
    expect(misread.warnings.map((w) => w.code)).toEqual(['CALORIES_MISMATCH']);
  });
});

describe('caloriesFitMacros', () => {
  const fits = (calories, carbs, protein, fat, fiber) => caloriesFitMacros({
    calories_per_serving: calories, carbs_grams: carbs, protein_grams: protein, fat_grams: fat, fiber_grams: fiber,
  });
  test('allows label rounding: 25 calories, or 20%', () => {
    expect(fits(25, 0, 0, 0)).toBe(true);
    expect(fits(26, 0, 0, 0)).toBe(false);
    expect(fits(240, 50, 0, 0)).toBe(true); // 200 from the macros, 20% of 240 is 48
    expect(fits(260, 50, 0, 0)).toBe(false);
  });
  test('allows for fiber, which has fewer calories than other carbs', () => {
    expect(fits(70, 45, 2, 1, 38)).toBe(true);
    expect(fits(70, 45, 2, 1, 0)).toBe(false);
  });
  test('says nothing when one of the four is missing', () => {
    expect(fits(900, null, 1, 1)).toBe(true);
  });
});

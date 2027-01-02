/**
 * USDA lists a food's energy several times over: in kcal, in kJ, and for
 * Foundation foods only under the Atwater names.
 */
import { describe, test, expect, jest } from '@jest/globals';
import axios from 'axios';

const mod = (p) => new URL(p, import.meta.url).pathname;
jest.unstable_mockModule(mod('../../services/cacheService.js'), () => ({
  __esModule: true,
  default: { key: (...parts) => parts.join(':'), wrap: async (_, compute) => compute() }
}));
const { default: foodApiService } = await import('../../services/foodApiService.js');

const KCAL = { nutrientId: 1008, nutrientNumber: '208', nutrientName: 'Energy', unitName: 'KCAL' };
const KJ = { nutrientId: 1062, nutrientNumber: '268', nutrientName: 'Energy', unitName: 'kJ' };
const GENERAL = { nutrientId: 2047, nutrientNumber: '957', nutrientName: 'Energy (Atwater General Factors)', unitName: 'KCAL' };
const SPECIFIC = { nutrientId: 2048, nutrientNumber: '958', nutrientName: 'Energy (Atwater Specific Factors)', unitName: 'KCAL' };
const PROTEIN = { nutrientId: 1003, nutrientNumber: '203', nutrientName: 'Protein', unitName: 'G', value: 2 };

const nutritionOf = (...foodNutrients) =>
  foodApiService.transformUSDAFood({ fdcId: 1, description: 'Apple', foodNutrients: [...foodNutrients, PROTEIN] }).nutrition;

describe('calories of a USDA food', () => {
  test.each([
    ['25 kcal beside 105 kJ is 25, not 105 (kJ last)', [{ ...KCAL, value: 25 }, { ...KJ, value: 105 }], 25],
    ['25 kcal beside 105 kJ is 25 (kJ first)', [{ ...KJ, value: 105 }, { ...KCAL, value: 25 }], 25],
    ['a Foundation food at 61 kcal (general factors) is 61, not 0', [{ ...SPECIFIC, value: 58 }, { ...GENERAL, value: 61 }], 61],
    ['specific factors when that is all there is: 58, not 0', [{ ...SPECIFIC, value: 58 }], 58],
    ['105 kJ alone is 25 kcal, not 105', [{ ...KJ, value: 105 }], 25],
    ['the number identifies it when the id is missing', [{ ...KJ, nutrientId: undefined, value: 105 }, { ...KCAL, nutrientId: undefined, value: 25 }], 25],
    ['water really is 0', [{ ...KCAL, value: 0 }], 0]
  ])('%s', (_, nutrients, calories) => {
    const nutrition = nutritionOf(...nutrients);
    expect(nutrition.calories_per_serving).toBe(calories);
    expect(nutrition.nutritionMissing).toBeUndefined();
  });

  test('no energy at all is unknown, not 0', () => {
    expect(nutritionOf()).toMatchObject({ calories_per_serving: null, nutritionMissing: true, protein_grams: 2 });
  });
});

test('the FNDDS dataset is asked for by its name: %28FNDDS%29, not %2528FNDDS%2529', async () => {
  const sent = [];
  const get = jest.spyOn(axios, 'get').mockImplementation(async (url, config) => {
    sent.push(axios.getUri({ url, ...config }));
    return { data: { foods: [] } };
  });
  foodApiService.usdaApiKey = 'test-key';
  await foodApiService.searchUSDA('apple (raw)');
  get.mockRestore();

  expect(sent[0]).toContain('dataType=Foundation,SR+Legacy,Survey+%28FNDDS%29');
  // A raw parenthesis is a 400 from USDA's front end, wherever it is.
  expect(sent[0]).not.toMatch(/[()]/);
  expect(new URL(sent[0]).searchParams.get('dataType')).toBe('Foundation,SR Legacy,Survey (FNDDS)');
});

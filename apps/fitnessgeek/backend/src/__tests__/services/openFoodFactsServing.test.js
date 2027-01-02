/**
 * One serving of an OpenFoodFacts product, read the same way by text search
 * and by barcode. Both used to take the first number in the text.
 */
import { describe, test, expect, beforeEach, jest } from '@jest/globals';

const mod = (p) => new URL(p, import.meta.url).pathname;
const axiosGet = jest.fn();
const keys = [];
jest.unstable_mockModule('axios', () => ({ __esModule: true, default: { get: axiosGet, post: jest.fn() } }));
jest.unstable_mockModule(mod('../../services/cacheService.js'), () => ({
  __esModule: true,
  default: { key: (...parts) => parts.join(':'), wrap: async (key, compute) => { keys.push(key); return compute(); } }
}));

const { openFoodFactsServingSize } = await import('../../services/openFoodFactsNutrition.js');
const { default: foodApiService } = await import('../../services/foodApiService.js');
const { default: unifiedFoodService } = await import('../../services/unifiedFoodService.js');

const PEANUT_BUTTER = {
  code: '1', product_name: 'Peanut butter', quantity: '750 g', serving_size: '2 tbsp (32 g)',
  nutriments: { 'energy-kcal_100g': 588, proteins_100g: 25, fat_100g: 50, carbohydrates_100g: 20, sodium_100g: 0.4 }
};

beforeEach(() => { axiosGet.mockReset(); keys.length = 0; });

/** The same product as each path hands it over. */
const bothWays = async (product) => {
  axiosGet.mockResolvedValueOnce({ data: { products: [product] } });
  const [searched] = await foodApiService.searchOpenFoodFacts('x');
  axiosGet.mockResolvedValueOnce({ data: { status: 1, product } });
  const scanned = await unifiedFoodService.getOpenFoodFactsByBarcode('1');
  expect(scanned.serving).toEqual(searched.serving);
  expect(scanned.nutrition).toEqual(searched.nutrition);
  return searched;
};

describe('the size of one serving', () => {
  test.each([
    ['2 tbsp (32 g)', 32, 'g'],
    ['1 cup (240 ml)', 240, 'ml'],
    ['8 fl oz (240 mL)', 240, 'ml'],
    ['1 bar (40 g)', 40, 'g'],
    ['30g', 30, 'g'],
    ['1 pouch (49 g) (49 g)', 49, 'g'],
    ['3 oz (85 g)', 85, 'g'],
    ['12,5 g', 12.5, 'g'],
    ['2 x 15 g', 30, 'g'],
    ['33 cl', 330, 'ml'],
    ['1/4 l', 250, 'ml'],
    ['1 oz', 28.35, 'g'],
    ['1 1/2 oz', 42.53, 'g'],
    ['8 fl oz', 236.56, 'ml']
  ])('"%s" is %d %s, not its first number', (serving_size, size, unit) => {
    expect(openFoodFactsServingSize({ serving_size })).toEqual({ size, unit });
  });

  test.each(['1 cup', '2 biscuits', '0 g', '', undefined])('%p states no weight', (serving_size) => {
    expect(openFoodFactsServingSize({ serving_size })).toBeNull();
  });

  test("OpenFoodFacts' own number comes first, when it is one", () => {
    expect(openFoodFactsServingSize({ serving_size: '2 tbsp', serving_quantity: '32', serving_quantity_unit: 'g' })).toEqual({ size: 32, unit: 'g' });
    expect(openFoodFactsServingSize({ serving_size: '1 cup (240 ml)', serving_quantity: 240 })).toEqual({ size: 240, unit: 'ml' });
    expect(openFoodFactsServingSize({ serving_size: '30 g', serving_quantity: 0 })).toEqual({ size: 30, unit: 'g' });
  });
});

describe('search and barcode agree', () => {
  test('"2 tbsp (32 g)" peanut butter is 188 kcal, not 12', async () => {
    const food = await bothWays(PEANUT_BUTTER);
    expect(food.serving).toEqual({ size: 32, unit: 'g' });
    expect(food.nutrition).toMatchObject({ calories_per_serving: 188, protein_grams: 8, fat_grams: 16, sodium_mg: 128 });
  });

  test('188 kcal per serving comes with 8 g of protein, not 0.5', async () => {
    const food = await bothWays({
      ...PEANUT_BUTTER, nutriments: { ...PEANUT_BUTTER.nutriments, 'energy-kcal_serving': 188 }
    });
    expect(food.nutrition).toMatchObject({ calories_per_serving: 188, protein_grams: 8 });
  });

  test.each(['750 g', '6 x 330 ml'])('with no serving, a "%s" package is read per 100 g: 588 kcal, not 4,410', async (quantity) => {
    const food = await bothWays({ ...PEANUT_BUTTER, serving_size: undefined, quantity });
    expect(food.serving).toEqual({ size: 100, unit: 'g' });
    expect(food.nutrition.calories_per_serving).toBe(588);
  });

  test('a serving of unknown weight: every number is per 100 g, none per serving', async () => {
    const food = await bothWays({
      ...PEANUT_BUTTER, serving_size: '1 spoon', nutriments: { ...PEANUT_BUTTER.nutriments, 'energy-kcal_serving': 188 }
    });
    expect(food.serving).toEqual({ size: 100, unit: 'g' });
    expect(food.nutrition).toMatchObject({ calories_per_serving: 588, protein_grams: 25 });
  });

  test('only per-serving numbers, and no weight: one serving', async () => {
    const food = await bothWays({
      code: '2', product_name: 'Cookie', serving_size: '1 cookie', nutriments: { 'energy-kcal_serving': 150, proteins_serving: 2 }
    });
    expect(food.serving).toEqual({ size: 1, unit: 'serving' });
    expect(food.nutrition).toMatchObject({ calories_per_serving: 150, protein_grams: 2 });
  });
});

test('answers cached before the fix are not read again', async () => {
  axiosGet.mockResolvedValue({ data: { products: [] } });
  await foodApiService.searchFoods('Peanut butter', 20);
  expect(keys).toEqual(['food:search:v2:peanut butter:20']);
});

describe('a comma in the amount', () => {
  test('"1,000 g" is a thousand grams, not one', () => {
    expect(openFoodFactsServingSize({ serving_size: '1,000 g' })).toEqual({ size: 1000, unit: 'g' });
  });
  test('"12,5 g" is still twelve and a half', () => {
    expect(openFoodFactsServingSize({ serving_size: '12,5 g' })).toEqual({ size: 12.5, unit: 'g' });
  });
});

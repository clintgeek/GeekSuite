/**
 * mealDescriptionParser — one row per plate.
 *
 * The rule under test: `with` binds to the dish before it, and `and` inside
 * that clause stays inside it. Getting this backwards is what made "a dozen
 * nachos with beef and chicken and cheese" return beef, chicken and cheese —
 * and no nachos (Chef's screenshot, 2026-09-15).
 *
 * Plan: DOCS/THE_DESCRIBE_AND_LOG_PLAN.md §3.
 */

import { describe, test, expect } from '@jest/globals';
import { parseMealDescription, mealFromHour } from '../../services/mealDescriptionParser.js';

const parse = (text, hour = 19) => parseMealDescription(text, { hour }).entries;
const shape = (entries) => entries.map((e) => [e.description, e.servings, e.mealType]);

describe('the nachos case', () => {
  test('is ONE plate, not four foods', () => {
    const entries = parse('a dozen nachos with beef and chicken and cheese');

    expect(entries).toHaveLength(1);
    expect(entries[0].dish).toBe('nachos');
    expect(entries[0].components).toEqual(['beef', 'chicken', 'cheese']);
    expect(entries[0].servings).toBe(12);
    expect(entries[0].description).toBe('nachos with beef, chicken and cheese');
  });

  test('"a dozen" is twelve', () => {
    expect(parse('a dozen nachos')[0].servings).toBe(12);
    expect(parse('half a dozen eggs')[0].servings).toBe(6);
    expect(parse('2 dozen eggs')[0].servings).toBe(24);
    expect(parse('a couple tacos')[0].servings).toBe(2);
  });
});

describe('`with` outranks `and`', () => {
  test.each([
    ['nachos with beef and cheese', 1],
    ['greek yogurt with honey and granola', 1],
    ['a burger with fries', 1],
    ['pancakes topped with butter and syrup', 1]
  ])('%s is one entry', (text, count) => {
    expect(parse(text)).toHaveLength(count);
  });

  test('components attach to the dish immediately before them', () => {
    const entries = parse('eggs and toast with butter');
    expect(shape(entries)).toEqual([
      ['eggs', 1, 'dinner'],
      ['toast with butter', 1, 'dinner']
    ]);
    expect(entries[0].components).toEqual([]);
    expect(entries[1].components).toEqual(['butter']);
  });
});

describe('a whole day in one sentence', () => {
  test('lands each dish in the right meal', () => {
    const entries = parse('eggs and toast for breakfast, chicken caesar at lunch, nachos for dinner');
    expect(shape(entries)).toEqual([
      ['eggs', 1, 'breakfast'],
      ['toast', 1, 'breakfast'],
      ['chicken caesar', 1, 'lunch'],
      ['nachos', 1, 'dinner']
    ]);
  });

  test('a meal stated once carries forward', () => {
    const entries = parse('breakfast: eggs, toast, coffee');
    expect(entries.map((e) => e.mealType)).toEqual(['breakfast', 'breakfast', 'breakfast']);
  });

  test('the meal word never survives as a food', () => {
    for (const entry of parse('nachos for dinner')) {
      expect(entry.dish).not.toMatch(/dinner/);
    }
  });

  test('supper is dinner', () => {
    expect(parse('stew for supper')[0].mealType).toBe('dinner');
  });
});

describe('the clock decides when the sentence does not', () => {
  test.each([
    [8, 'breakfast'],
    [12, 'lunch'],
    [19, 'dinner'],
    [23, 'snack']
  ])('%i:00 -> %s', (hour, expected) => {
    expect(mealFromHour(hour)).toBe(expected);
    expect(parse('nachos', hour)[0].mealType).toBe(expected);
  });
});

describe('edges', () => {
  test.each([null, undefined, '', '   ', ',,,'])('%p yields no entries', (input) => {
    expect(parseMealDescription(input).entries).toEqual([]);
  });

  test('a trailing separator does not invent an empty entry', () => {
    expect(parse('nachos and')).toHaveLength(1);
    expect(parse('nachos with')).toHaveLength(1);
  });

  test('preparation words survive onto the entry', () => {
    const [entry] = parse('grilled chicken');
    expect(entry.dish).toBe('grilled chicken');
    expect(entry.preparation).toEqual(['grilled']);
  });

  test('provenance words are stripped from the dish', () => {
    expect(parse('homemade lasagna')[0].dish).toBe('lasagna');
  });
});

// SIMPLE_AND_FULL_PLAN.md item 1: a meal card's "+ Add" already knows the
// meal. That choice beats the clock, and what the person SAID beats both.
describe('a meal the person already picked', () => {
  test('beats the hour: Lunch\'s "+ Add" at 8am logs to lunch', () => {
    const entries = parseMealDescription('two eggs and toast', { hour: 8, mealType: 'lunch' }).entries;
    expect(entries.map((e) => e.mealType)).toEqual(['lunch', 'lunch']);
  });

  test('a meal named in the text still wins', () => {
    const entries = parseMealDescription('eggs for breakfast', { hour: 13, mealType: 'dinner' }).entries;
    expect(entries[0].mealType).toBe('breakfast');
  });

  test('an unknown meal falls back to the hour rather than inventing a slot', () => {
    const entries = parseMealDescription('nachos', { hour: 19, mealType: 'elevenses' }).entries;
    expect(entries[0].mealType).toBe('dinner');
  });
});

describe('day words (Phase 3.17)', () => {
  const full = (text, options = { hour: 13 }) => parseMealDescription(text, options);

  test('"yesterday" is not a food, and is handed back as the hint', () => {
    const result = full('eggs yesterday');
    expect(shape(result.entries)).toEqual([['eggs', 1, 'lunch']]);
    expect(result.dayHint).toBe('yesterday');
    expect(result.dayWords).toEqual(['yesterday']);
  });

  test('"for dinner last night": the meal word still counts', () => {
    const result = full('fried chicken and fries for dinner last night');
    expect(shape(result.entries)).toEqual([['fried chicken', 1, 'dinner'], ['fries', 1, 'dinner']]);
    expect(result.dayHint).toBe('yesterday');
  });

  test('"last night" on its own means dinner, yesterday', () => {
    const result = full('nachos last night');
    expect(shape(result.entries)).toEqual([['nachos', 1, 'dinner']]);
    expect(result.dayHint).toBe('yesterday');
  });

  test('"this morning" is breakfast today: stripped, and no day to ask about', () => {
    const result = full('pancakes this morning');
    expect(shape(result.entries)).toEqual([['pancakes', 1, 'breakfast']]);
    expect(result.dayHint).toBeNull();
    expect(result.dayWords).toEqual(['this morning']);
  });

  test('"on monday" names the day', () => {
    const result = full('pizza on monday');
    expect(shape(result.entries)).toEqual([['pizza', 1, 'lunch']]);
    expect(result.dayHint).toBe('monday');
  });

  test('"last tuesday night", "yesterday morning" — one phrase each', () => {
    expect(shape(full('last tuesday night nachos').entries)).toEqual([['nachos', 1, 'dinner']]);
    expect(full('last tuesday night nachos').dayHint).toBe('tuesday');
    expect(shape(full('yesterday morning oatmeal').entries)).toEqual([['oatmeal', 1, 'breakfast']]);
  });

  test('a phrase that is only a day word logs nothing', () => {
    const result = full('for dinner last night');
    expect(result.entries).toEqual([]);
    expect(result.dayHint).toBe('yesterday');
  });

  test('a bare weekday stays food: "Taco Tuesday" is a saved meal, TGI Fridays a place', () => {
    expect(full('taco tuesday').entries[0].description).toBe('taco tuesday');
    expect(full('taco tuesday').dayHint).toBeNull();
    expect(full('tgi fridays burger').entries[0].description).toBe('tgi fridays burger');
  });

  test('a stated meal in the text still beats the meal the person picked', () => {
    const result = parseMealDescription('eggs for breakfast yesterday, tacos last night, a beer', { hour: 13, mealType: 'lunch' });
    expect(shape(result.entries)).toEqual([['eggs', 1, 'breakfast'], ['tacos', 1, 'dinner'], ['beer', 1, 'dinner']]);
  });

  test('no day words: no hint, nothing changes', () => {
    const result = full('eggs and toast');
    expect(result.dayHint).toBeNull();
    expect(result.dayWords).toEqual([]);
  });
});

describe('a day word covers the whole description (L6)', () => {
  const meals = (text, hour = 12) => parse(text, hour).map((e) => e.mealType);

  test('"fried chicken, fries last night" at noon is all dinner, on yesterday', () => {
    expect(meals('fried chicken, fries last night')).toEqual(['dinner', 'dinner']);
    expect(parseMealDescription('fried chicken, fries last night', { hour: 12 }).dayHint).toBe('yesterday');
  });
  test('"toast, coffee this morning" is all breakfast', () => {
    expect(meals('toast, coffee this morning', 19)).toEqual(['breakfast', 'breakfast']);
  });
  test('stated meals still split as stated', () => {
    expect(meals('eggs for breakfast, a sandwich for lunch', 19)).toEqual(['breakfast', 'lunch']);
  });
  test('"pizza, salad yesterday" keeps both on the yesterday hint', () => {
    const r = parseMealDescription('pizza, salad yesterday', { hour: 12 });
    expect(r.dayHint).toBe('yesterday');
    expect(r.entries).toHaveLength(2);
    expect(r.entries[0].mealType).toBe(r.entries[1].mealType);
  });
});

// "and" inside an amount, or inside the name of one dish, is not a separator.
describe('"and" that does not separate foods', () => {
  const amounts = (text) => parse(text).map((e) => [e.dish, Math.round(e.servings * 1000) / 1000, e.unit]);

  test.each([
    // Amounts: before, "one" ×1 and "bagels" ×0.5.
    ['one and a half bagels', [['bagels', 1.5, null]]],
    ['2 and 1/2 cups rice', [['rice', 2.5, 'cup']]],
    ['two and a half cups of rice', [['rice', 2.5, 'cup']]],
    ['one and one half cups rice', [['rice', 1.5, 'cup']]],
    ['a cup and a half of rice', [['rice', 1.5, 'cup']]],
    ['2 cups and a half of rice', [['rice', 2.5, 'cup']]],
    ['a bagel and a half', [['bagel', 1.5, null]]],
    ['a slice and a half of pizza for lunch', [['pizza', 1.5, 'slice']]],
    ['three and a quarter cups oats', [['oats', 3.25, 'cup']]],
    ['one and a third cups milk', [['milk', 1.333, 'cup']]],
    ['one and three quarters cups milk', [['milk', 1.75, 'cup']]],
    ['a dozen and a half eggs', [['eggs', 18, null]]],
    ['two thirds cup oats', [['oats', 0.667, 'cup']]],
    ['two-thirds of a cup of oats', [['oats', 0.667, 'cup']]],
    ['three quarters cup oats', [['oats', 0.75, 'cup']]],
    ['one third cup oats', [['oats', 0.333, 'cup']]],
    ['a third of a pizza', [['pizza', 0.333, null]]],
    ['one and a half bagels and a coffee', [['bagels', 1.5, null], ['coffee', 1, null]]],
    // One dish whose name has an "and" in it.
    ['mac and cheese', [['mac and cheese', 1, null]]],
    ['2 cups mac & cheese', [['mac & cheese', 2, 'cup']]],
    ['half and half', [['half and half', 1, null]]],
    ['2 tbsp half and half', [['half and half', 2, 'tbsp']]],
    ['a peanut butter and jelly sandwich', [['peanut butter and jelly sandwich', 1, null]]],
    ['fish and chips and a coke', [['fish and chips', 1, null], ['coke', 1, null]]],
    ['a burger and mac and cheese', [['burger', 1, null], ['mac and cheese', 1, null]]],
    ['rice and beans', [['rice and beans', 1, null]]],
    ['sweet and sour chicken', [['sweet and sour chicken', 1, null]]],
    ['salt and vinegar chips', [['salt and vinegar chips', 1, null]]],
    ['oil and vinegar dressing', [['oil and vinegar dressing', 1, null]]],
    ['black beans and rice', [['black beans and rice', 1, null]]],
    // Still two foods.
    ['eggs and toast', [['eggs', 1, null], ['toast', 1, null]]],
    ['a burger and fries and a coke', [['burger', 1, null], ['fries', 1, null], ['coke', 1, null]]],
    ['two eggs and a half bagel', [['eggs', 2, null], ['bagel', 0.5, null]]],
    ['two slices of toast and a half avocado', [['toast', 2, 'slice'], ['avocado', 0.5, null]]],
    ['a coffee and a half of a bagel', [['coffee', 1, null], ['a bagel', 0.5, null]]],
    ['a cup and a half coffee', [['coffee', 1.5, 'cup']]],
    ['coffee 12 oz and a half bagel', [['coffee 12 oz', 1, null], ['bagel', 0.5, null]]],
    ['2 slices of bacon and eggs', [['bacon', 2, 'slice'], ['eggs', 1, null]]],
    ['bacon and eggs for breakfast', [['bacon', 1, null], ['eggs', 1, null]]],
    ['2 slices of turkey bacon and eggs', [['turkey bacon', 2, 'slice'], ['eggs', 1, null]]],
    ['2 eggs and 3 slices of bacon', [['eggs', 2, null], ['bacon', 3, 'slice']]],
    ['rice and chicken', [['rice', 1, null], ['chicken', 1, null]]],
    ['goldfish and chips', [['goldfish', 1, null], ['chips', 1, null]]],
    // Names and ordinals, not fractions.
    ['2 quarter pounders and fries', [['quarter pounders', 2, null], ['fries', 1, null]]],
    ['a quarter pounder', [['quarter pounder', 1, null]]],
    ['a third taco', [['third taco', 1, null]]]
  ])('%s', (text, expected) => {
    expect(amounts(text)).toEqual(expected);
  });

  test('a dish with "and" in its name can be a topping, and can carry its calories', () => {
    expect(parse('a burger with mac and cheese and bacon')[0].components).toEqual(['mac and cheese', 'bacon']);
    const [entry, ...rest] = parse('mac and cheese 450 cal');
    expect(rest).toEqual([]);
    expect(entry).toMatchObject({ dish: 'mac and cheese', statedCalories: 450 });
  });
});

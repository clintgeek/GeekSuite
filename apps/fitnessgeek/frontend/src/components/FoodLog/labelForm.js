/**
 * The nutrition-label form's fields, and what it sends.
 *
 * An empty box is "not known" and goes out as null, never 0: the label may
 * well have said something and the photo didn't show it.
 */
const PARTIAL = /^\d*[.,]?\d*$/;

/** What may be in a number box while it is being typed. */
export const isPartialNumber = (raw) => PARTIAL.test(raw);

/** The number typed, null for an empty box, NaN for "." and the like. */
export const typedNumber = (raw) => {
  const text = String(raw ?? '').trim().replace(',', '.');
  if (!text) return null;
  return /\d/.test(text) ? Number(text) : NaN;
};

export const NUTRIENTS = [
  { key: 'protein_grams', label: 'Protein', unit: 'g', max: 1000 },
  { key: 'carbs_grams', label: 'Carbs', unit: 'g', max: 1000 },
  { key: 'fat_grams', label: 'Fat', unit: 'g', max: 1000 },
];
export const MORE_NUTRIENTS = [
  { key: 'fiber_grams', label: 'Fiber', unit: 'g', max: 1000 },
  { key: 'sugar_grams', label: 'Sugars', unit: 'g', max: 1000 },
  { key: 'sodium_mg', label: 'Sodium', unit: 'mg', max: 100000 },
];
export const CALORIES = { key: 'calories_per_serving', label: 'Calories in one serving', max: 10000 };
const ALL = [CALORIES, ...NUTRIENTS, ...MORE_NUTRIENTS];

const asText = (value) => (value === null || value === undefined ? '' : String(value));

/** The boxes, filled from what was read. `hint` is what the barcode did tell us. */
export const formFromLabel = (food, hint) => ({
  name: food?.name || hint?.name || '',
  brand: food?.brand || hint?.brand || '',
  amount: asText(food?.serving?.amount),
  unit: food?.serving?.unit || 'g',
  ...Object.fromEntries(ALL.map(({ key }) => [key, asText(food?.nutrition?.[key])])),
});

const within = (raw, min, max) => {
  const n = typedNumber(raw);
  return n === null || (n >= min && n <= max);
};

/** The keys that can't be saved as they are. Empty is fine except for a name and calories. */
export const problemsIn = (form, servings) => {
  const bad = new Set(ALL.filter(({ key, max }) => !within(form[key], 0, max)).map(({ key }) => key));
  if (!within(form.amount, 0.1, 5000)) bad.add('amount');
  if (typedNumber(servings) === null || !within(servings, 0.1, 100)) bad.add('servings');
  return bad;
};

export const isComplete = (form, servings) =>
  Boolean(form.name.trim()) && typedNumber(form[CALORIES.key]) !== null && problemsIn(form, servings).size === 0;

/** The body of POST /api/foods/from-label, without the barcode. */
export const payloadFromForm = (form, description) => {
  const amount = typedNumber(form.amount);
  return {
    name: form.name.trim(),
    ...(form.brand.trim() ? { brand: form.brand.trim() } : {}),
    serving: { description: description || null, amount, unit: amount === null ? null : form.unit },
    nutrition: Object.fromEntries(ALL.map(({ key }) => [key, typedNumber(form[key])])),
  };
};

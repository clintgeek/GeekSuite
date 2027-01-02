/**
 * openFoodFactsNutrition.js — one normalizer for OpenFoodFacts `nutriments`.
 *
 * TWO BUGS THIS REPLACES, AND WHY THEY NEEDED THE SAME FIX
 * -------------------------------------------------------
 * OpenFoodFacts was transformed in two places — `foodApiService`
 * (`transformOpenFoodFacts`, reached by TEXT SEARCH) and `unifiedFoodService`
 * (reached by BARCODE SCAN) — and the two disagreed about the same product.
 *
 * 1. SODIUM WAS 1000x LOW ON THE SEARCH PATH. OFF reports `sodium_*` in
 *    GRAMS. `unifiedFoodService` multiplied by 1000 into its milligram field;
 *    `foodApiService` did not. A tin of soup at `sodium_100g: 0.89` (890 mg)
 *    logged as **0.9 mg** when found by typing and **890 mg** when found by
 *    scanning. Anyone watching sodium saw essentially zero for everything they
 *    reached by search.
 *
 * 2. PER-100g NUMBERS WERE STORED AS A PER-SERVING AMOUNT, IN BOTH. The
 *    `*_serving` fields are only populated when a contributor entered a serving
 *    size, which is often not the case; the `*_100g` fallback is per 100 g and
 *    has to be scaled. `foodApiService` computed `servingRatio = servingSize /
 *    100` and then never referenced it — the variable sat there unused while
 *    the record claimed "one serving = 15 g" and carried the numbers for 100 g.
 *    A hazelnut-spread-shaped product (539 kcal, 57.5 g carbs per 100 g, 15 g
 *    serving) logged as 539 kcal and 57.5 g carbs instead of 81 and 8.6 —
 *    6.7x over, and 57.5 g of net carbs against a 20 g keto cap.
 *
 * Both paths now call this, so a product cannot read differently depending on
 * how it was found.
 *
 * THE RULE, PER FIELD
 * -------------------
 * `X_serving` is already the amount in one serving: use it as-is. `X_100g` is
 * per 100 g: scale it by `servingSize / 100`. Mixing the two — taking
 * `X_serving` when present and an UNSCALED `X_100g` otherwise — is exactly the
 * bug above, and it is invisible whenever `serving_size` happens to be 100 g,
 * which is why it survived.
 */

const num = (v) => {
  // `Number(null)` and `Number('')` are 0, and a missing value is not a zero.
  if (v === null || v === undefined || String(v).trim() === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

const round1 = (n) => Math.round(n * 10) / 10;

/**
 * One nutrient, in per-serving terms.
 *
 * @param {*} servingValue the `X_serving` field (already per serving)
 * @param {*} per100gValue the `X_100g` field (per 100 g, needs scaling)
 * @param {number} ratio `servingSize / 100`
 * @returns {number} 0 when neither field is usable. Macros read "no data" as
 *   zero; calories do not (see `normalizeOpenFoodFactsNutrition`).
 */
export function perServing(servingValue, per100gValue, ratio) {
  const direct = num(servingValue);
  if (direct !== null) return direct;
  const per100 = num(per100gValue);
  if (per100 === null) return 0;
  return per100 * ratio;
}

/**
 * Normalize an OFF `nutriments` block to this app's per-serving shape.
 *
 * @param {Object} nutriments the product's `nutriments`
 * @param {number} servingSize grams in one serving (100 when unknown, which
 *   makes the scaling a no-op and matches the callers' existing default)
 * @returns {Object} `{calories_per_serving, protein_grams, carbs_grams,
 *   fat_grams, fiber_grams, sugar_grams, sodium_mg}`. When OFF has no energy
 *   value at all, `calories_per_serving` is null and `nutritionMissing` is
 *   true: unknown, which is not the same as a stated 0 (water, diet soda).
 */
export function normalizeOpenFoodFactsNutrition(nutriments = {}, servingSize = 100) {
  const size = num(servingSize);
  const ratio = size && size > 0 ? size / 100 : 1;

  // Energy: prefer the kcal fields, and fall back to the kJ one converted.
  // 1 kcal = 4.184 kJ. The kJ fallback is per 100 g like its neighbours, so it
  // is scaled too — it was not before.
  let calories = num(nutriments['energy-kcal_serving']);
  if (calories === null) {
    const kcal100 = num(nutriments['energy-kcal_100g']);
    const kjServing = num(nutriments.energy_serving);
    if (kcal100 !== null) {
      calories = kcal100 * ratio;
    } else if (kjServing !== null) {
      calories = kjServing / 4.184;
    } else {
      const kj100 = num(nutriments.energy_100g);
      calories = kj100 !== null ? (kj100 / 4.184) * ratio : null;
    }
  }

  return {
    calories_per_serving: calories === null ? null : Math.round(calories),
    ...(calories === null ? { nutritionMissing: true } : {}),
    protein_grams: round1(perServing(nutriments.proteins_serving, nutriments.proteins_100g, ratio)),
    carbs_grams: round1(perServing(nutriments.carbohydrates_serving, nutriments.carbohydrates_100g, ratio)),
    fat_grams: round1(perServing(nutriments.fat_serving, nutriments.fat_100g, ratio)),
    fiber_grams: round1(perServing(nutriments.fiber_serving, nutriments.fiber_100g, ratio)),
    sugar_grams: round1(perServing(nutriments.sugars_serving, nutriments.sugars_100g, ratio)),
    // GRAMS in the source, milligrams in our field. Both branches convert —
    // the search path used to convert neither.
    sodium_mg: round1(perServing(nutriments.sodium_serving, nutriments.sodium_100g, ratio) * 1000),
  };
}

/** Metric spellings found in `serving_size`, as grams or millilitres. */
const METRIC = {
  g: ['g', 1], gr: ['g', 1], gram: ['g', 1], grams: ['g', 1], gramme: ['g', 1], grammes: ['g', 1],
  kg: ['g', 1000], mg: ['g', 0.001],
  ml: ['ml', 1], cl: ['ml', 10], dl: ['ml', 100], l: ['ml', 1000]
};
/** "12.5", "12,5" and "1 1/2"; never the 4 of "1/4" or the tail of a longer number. */
const AMOUNT = '(?<![\\d.,/])(\\d+\\s+\\d+\\/\\d+|\\d+\\/\\d+|\\d{1,3}(?:,\\d{3})+(?:\\.\\d+)?(?!\\d)|\\d+(?:[.,]\\d+)?)';
const METRIC_AMOUNT = new RegExp(`(?:(?<![\\d.,/])(\\d+)\\s*[x×]\\s*)?${AMOUNT}\\s*(${Object.keys(METRIC).sort((a, b) => b.length - a.length).join('|')})(?![a-z])`, 'i');
const OUNCES = new RegExp(`${AMOUNT}\\s*(fl\\.?\\s*|fluid\\s+)?(?:oz|ounces?)(?![a-z])`, 'i');

/** "1,000" and "1,000.5" are thousands; "12,5" is a decimal comma. */
const THOUSANDS = /^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/;
const readAmount = (text) => (THOUSANDS.test(text) ? text.replace(/,/g, '') : text.replace(',', '.')).split(/\s+/)
  .reduce((sum, part) => {
    const [top, bottom] = part.split('/').map(Number);
    return sum + (bottom === undefined ? top : top / bottom);
  }, 0);

const tidy = (n) => Math.round(n * 100) / 100;
/** The smallest serving the food schema will store. */
const MIN_SERVING = 0.1;
const usable = (size, unit) => (Number.isFinite(size) && tidy(size) >= MIN_SERVING ? { size: tidy(size), unit } : null);

/** The weight or volume written in a serving's text, or null: "2 tbsp (32 g)" is 32 g. */
function servingFromText(text) {
  const metric = text.match(METRIC_AMOUNT);
  if (metric) {
    const [unit, factor] = METRIC[metric[3].toLowerCase()];
    return usable(Number(metric[1] || 1) * readAmount(metric[2]) * factor, unit);
  }
  const ounces = text.match(OUNCES);
  if (!ounces) return null;
  return ounces[2]
    ? usable(readAmount(ounces[1]) * 29.57, 'ml')
    : usable(readAmount(ounces[1]) * 28.35, 'g');
}

/**
 * How much one serving of a product is, in grams or millilitres, or null when
 * OpenFoodFacts doesn't say. Both paths used to take the first number in the
 * text, so "2 tbsp (32 g)" was 2 g, and search fell back to `quantity`, which
 * is the whole package.
 *
 * @returns {{size: number, unit: 'g'|'ml'}|null}
 */
export function openFoodFactsServingSize(product = {}) {
  const fromText = servingFromText(String(product.serving_size ?? ''));
  const stated = num(product.serving_quantity);
  if (stated !== null && stated > 0) {
    const said = String(product.serving_quantity_unit || '').trim().toLowerCase();
    // Without a unit it is OFF's own reading of the text, in grams or millilitres.
    const [unit, factor] = said ? METRIC[said] || [] : [fromText?.unit || 'g', 1];
    const serving = unit && usable(stated * factor, unit);
    if (serving) return serving;
  }
  return fromText;
}

/**
 * A product's serving and the nutrition in that serving, for both the search
 * and the barcode path. The two always describe the same amount of food.
 *
 * With no known serving weight the product is read per 100 g, and its
 * `*_serving` numbers are left alone: they are for an amount nobody stated. A
 * product with only those is one "serving".
 */
export function readOpenFoodFactsProduct(product = {}) {
  const nutriments = product.nutriments || {};
  const serving = openFoodFactsServingSize(product);
  if (serving) return { serving, nutrition: normalizeOpenFoodFactsNutrition(nutriments, serving.size) };

  const only = (suffix) => Object.fromEntries(Object.entries(nutriments).filter(([key]) => key.endsWith(suffix)));
  const per100 = normalizeOpenFoodFactsNutrition(only('_100g'), 100);
  const perOne = normalizeOpenFoodFactsNutrition(only('_serving'), 100);
  return per100.nutritionMissing && !perOne.nutritionMissing
    ? { serving: { size: 1, unit: 'serving' }, nutrition: perOne }
    : { serving: { size: 100, unit: 'g' }, nutrition: per100 };
}

export default { normalizeOpenFoodFactsNutrition, perServing, openFoodFactsServingSize, readOpenFoodFactsProduct };

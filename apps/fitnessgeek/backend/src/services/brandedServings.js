/**
 * brandedServings — how many of a catalog food's servings a described amount is.
 *
 * A published food's numbers are for what the catalog calls a serving, which
 * may be one burger, four nuggets, 3 oz, or just 100 g because that is how the
 * table is laid out. "10 nuggets" of a food served by the 4 pieces is 2.5
 * servings, not ten, and nothing says what ten of a food served by the gram is.
 */
import { isMeasuredUnit, servingsForAmount, singularize, tokenize } from './foodQueryParser.js';

/** Words for one of whatever the food is. */
const PIECE = new Set(['piece', 'pc', 'item', 'each', 'ea', 'unit', 'count', 'ct']);

/** One of these may hold several of the food, or be a part of one. */
const NOT_ONE_ITEM = new Set([
  'package', 'pkg', 'pack', 'packet', 'bag', 'box', 'order', 'container', 'tray', 'basket',
  'bucket', 'meal', 'bowl', 'plate', 'handful', 'scoop', 'slice', 'portion'
]);

/** "10 piece nuggets", "12 ct": the name sells several at once. */
const COUNT_IN_NAME = /\b\d+\s*-?\s*(?:pcs?|pieces?|ct|count|packs?)\b/i;

/** `{count, noun}` of one serving: `{size: 1, unit: "4 pieces (64 g)"}` is 4, "pieces". */
function readServing(serving) {
  const size = Number(serving?.size) || 1;
  const text = String(serving?.unit || 'serving').toLowerCase().replace(/\(.*?\)/g, ' ').replace(/\s+/g, ' ').trim();
  const [, top, bottom, noun] = text.match(/^(\d+(?:\.\d+)?)(?:\/(\d+))?\s*(.*)$/) || [];
  if (!top) return { count: size, noun: text };
  const inText = Number(top) / Number(bottom || 1);
  // FatSecret says the number twice, {size: 4, unit: "4 pieces"}. Two
  // different numbers say nothing certain.
  return { count: size === 1 || size === inText ? inText : null, noun };
}

/**
 * @param {{servings: number, unit: string|null, dish: string}} entry
 * @param {{name: string, serving?: {size: number, unit: string}}} food
 * @returns {number|null} null when it can't be said honestly; the caller
 *   estimates instead of writing a catalog fact times the wrong number
 */
export function servingsOfBranded(entry, food) {
  if (isMeasuredUnit(entry.unit)) return servingsForAmount(entry, food);

  const { count, noun } = readServing(food.serving);
  if (!(count > 0)) return null;
  const nounWords = noun.split(' ').map(singularize);
  const byMeasure = isMeasuredUnit(noun) || isMeasuredUnit(nounWords[0]);

  // Per 100 g is how the numbers are tabulated, not an amount anyone eats.
  if (byMeasure && count === 100) return null;
  // He counted in servings, or named the food and no amount: as published.
  if (entry.unit === 'serving' || (!entry.unit && entry.servings === 1)) return entry.servings;
  if (byMeasure) return null;

  const servings = Math.round((entry.servings / count) * 100) / 100;
  if (noun === 'serving') return count === 1 && !COUNT_IN_NAME.test(food.name || '') ? servings : null;

  // "4 slices" against "2 slices": the same unit, or no answer.
  if (entry.unit && entry.unit !== 'piece') return nounWords.includes(entry.unit) ? servings : null;

  if (nounWords.some((word) => PIECE.has(word))) return servings;
  if (nounWords.some((word) => NOT_ONE_ITEM.has(word))) return null;
  // One burger, one can. Several only when they are several of this food.
  const named = new Set([...tokenize(entry.dish), ...tokenize(food.name)]);
  return count === 1 || tokenize(noun).some((word) => named.has(word)) ? servings : null;
}

export default { servingsOfBranded };

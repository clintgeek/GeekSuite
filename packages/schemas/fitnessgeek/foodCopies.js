/**
 * A food on a saved meal that the person logging it cannot read.
 *
 * A meal they may read (their own, or one shared at home) can hold a custom
 * food of somebody who has since left the household. The meal is the
 * permission: whoever saved it put the food there while entitled to. So the
 * person gets their own copy, an ordinary custom food whose `copied_from` is
 * the original, and the copy is what gets logged. Nothing here grants reading
 * a food by its id: callers ask only about foods on a meal they have already
 * been allowed to read.
 *
 * Two writers log meals (the gateway, and fitnessgeek's describe path), so the
 * rule lives here once.
 *
 * NOT COPIED TWICE
 *   - A live food of theirs that already stands for the original is used: their
 *     own correction of it (`version_of`), else an earlier copy (`copied_from`),
 *     as long as a serving is still the same amount.
 *   - The `_id` of a new copy is made from (person, original, n), so two
 *     requests at once collide on `_id` and the second takes the first's row.
 */

const { createHash } = require('node:crypto');
const { plainNutrition, perServing } = require('./foodCorrections.js');

/** How many removed or since-changed copies are stepped past before giving up. */
const COPY_ATTEMPTS = 50;

/** A 24-hex id that is the same for the same parts. */
const stableId = (...parts) => createHash('sha256').update(parts.map(String).join(':')).digest('hex').slice(0, 24);

const servingOf = (food) => ({ size: Number(food?.serving?.size) || 100, unit: food?.serving?.unit || 'g' });

const sameServing = (a, b) => servingOf(a).size === servingOf(b).size && servingOf(a).unit === servingOf(b).unit;

/**
 * The person's own foods that already stand for these originals.
 *
 * @param {import('mongoose').Model} Model the caller's FoodItem model
 * @param {string} userId
 * @param {object[]} originals food rows the person cannot read
 * @returns {Promise<Map<string, object>>} original id -> their food
 */
async function standInsFor(Model, userId, originals) {
  if (!userId || !originals?.length) return new Map();
  const ids = originals.map((food) => food._id);
  const rows = (await Model.find({
    user_id: String(userId),
    is_deleted: false,
    $or: [{ version_of: { $in: ids } }, { copied_from: { $in: ids } }],
  }).lean()) || [];
  const out = new Map();
  for (const original of originals) {
    const fits = (field) => rows.find((row) => String(row[field]) === String(original._id) && sameServing(row, original));
    const found = fits('version_of') || fits('copied_from');
    if (found) out.set(String(original._id), found);
  }
  return out;
}

/**
 * The person's copy of `original` at these numbers, made now if they have none.
 * Barcode and catalog ids are left behind (the barcode is unique), and so is a
 * recipe (its ingredients may be foods they cannot read either).
 *
 * @returns {Promise<object>} a plain food row
 */
async function copyFood(Model, userId, original, nutrition) {
  for (let n = 0; n < COPY_ATTEMPTS; n += 1) {
    const _id = stableId('food-copy', userId, original._id, n);
    let row = await Model.findOne({ _id }).lean();
    if (!row) {
      try {
        const saved = await Model.create({
          _id,
          name: original.name,
          brand: original.brand,
          serving: servingOf(original),
          nutrition: plainNutrition(nutrition),
          // A made-up number stays marked as one; a number somebody gave the
          // meal in its place does not.
          source: original.source === 'ai' && perServing(nutrition) === perServing(original.nutrition) ? 'ai' : 'custom',
          user_id: String(userId),
          copied_from: original._id,
        });
        return saved.toObject?.() ?? saved;
      } catch (error) {
        if (error?.code !== 11000) throw error;
        row = await Model.findOne({ _id }).lean();
      }
    }
    if (row && !row.is_deleted && row.user_id === String(userId) && sameServing(row, original)) return row;
  }
  throw new Error('Could not copy that food');
}

module.exports = { stableId, standInsFor, copyFood };

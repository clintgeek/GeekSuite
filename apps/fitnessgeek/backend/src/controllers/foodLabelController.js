// A nutrition label, photographed because a barcode found nothing:
// read it (saves nothing), save what the person confirmed, and mark the entry
// it was logged as.
//
// THE BARCODE RULE. A food saved with its barcode is a SHARED catalog row:
// it is printed product data, and the next person to scan the pack should find
// it. Somebody's later correction becomes their own version of it
// (foodCorrections.js), so sharing takes nothing away from anyone. Barcodes
// are unique among live rows, and a row that already has one is never touched:
// the save is refused with that food, and the person either uses it or saves
// theirs without the barcode. Without a barcode there is nothing for anybody
// else to find it by, so that row is private to the person.

import multer from 'multer';
import mongoose from 'mongoose';
import FoodItem from '../models/FoodItem.js';
import FoodLog from '../models/FoodLog.js';
import logger from '../config/logger.js';
import unifiedFoodService from '../services/unifiedFoodService.js';
import { sniffContentType } from '../services/fileSniff.js';
import { readLabel, metricUnit, LIMITS } from '../services/foodLabelService.js';

export const MAX_LABEL_BYTES = 1024 * 1024;
// What the vision door accepts. The sniffer also knows GIF and PDF.
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const BARCODE = /^\d{8,14}$/;
/** `source_id` of a food read from a label. */
const LABEL_MARK = 'label:';

const refuse = (res, status, code, message, extra = {}) =>
  res.status(status).json({ success: false, error: { code, message }, ...extra });

export const labelPhotoMiddleware = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_LABEL_BYTES, files: 1, fields: 10, fieldNestingDepth: 0, fieldArrayIndexLimit: 0 },
}).single('file');

/** multer's own refusals, in words. */
export function handleLabelPhotoError(err, req, res, next) {
  if (!err) return next();
  if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
    return refuse(res, 413, 'FILE_TOO_LARGE', 'That photo is too big. Try taking it again.');
  }
  logger.warn({ code: err.code }, 'food label: upload refused');
  return refuse(res, 400, 'UPLOAD_ERROR', 'That photo didn’t come through. Try again.');
}

/** POST /api/foods/label */
export async function readFoodLabel(req, res) {
  try {
    if (!req.file?.buffer?.length) return refuse(res, 400, 'NO_FILE', 'No photo came through. Try again.');

    // The bytes, not what the client says they are.
    const mimeType = sniffContentType(req.file.buffer);
    if (!IMAGE_TYPES.includes(mimeType)) {
      return refuse(res, 415, 'NOT_AN_IMAGE', 'That isn’t a photo I can read. Use a JPEG or PNG.');
    }

    const started = Date.now();
    const result = await readLabel({ buffer: req.file.buffer, mimeType, userId: req.user.id });
    const barcode = BARCODE.test(req.body?.barcode || '') ? req.body.barcode : null;
    logger.info({
      userId: req.user.id, barcode, status: result.status, warnings: result.warnings.length, ms: Date.now() - started,
    }, 'Food label read');
    return res.json({ success: true, data: result });
  } catch (error) {
    logger.error({ err: error }, 'Food label read failed');
    return refuse(res, 500, 'LABEL_READ_ERROR', 'Couldn’t read that label. Try again.');
  }
}

/** null for "not given", a number in range, or undefined for neither. */
const amountOrNull = (value, max) => {
  if (value === null || value === undefined) return null;
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= max ? value : undefined;
};

/** What to store, or `{ problem }` in words. */
function foodFromBody(body = {}) {
  const name = typeof body.name === 'string' ? body.name.trim().slice(0, 200) : '';
  if (!name) return { problem: 'Give the food a name.' };
  if (body.barcode != null && !(typeof body.barcode === 'string' && BARCODE.test(body.barcode))) {
    return { problem: 'That barcode doesn’t look right.' };
  }

  const nutrition = {};
  for (const key of ['calories_per_serving', 'protein_grams', 'carbs_grams', 'fat_grams', 'fiber_grams', 'sugar_grams', 'sodium_mg']) {
    // null is stored as null: "not known", which the schema's default of 0 is not.
    nutrition[key] = amountOrNull(body.nutrition?.[key], LIMITS[key]);
    if (nutrition[key] === undefined) return { problem: 'One of those numbers doesn’t look right. Check them against the label.' };
  }
  if (nutrition.calories_per_serving === null) return { problem: 'Enter the calories for one serving.' };

  // The weight when the label gives one, since that is what amounts are worked
  // out from. Otherwise "1 serving (2/3 cup)": "1 2/3 cup" would read as more
  // than one cup.
  const { description, amount, unit } = body.serving || {};
  const metric = metricUnit(unit);
  const size = amountOrNull(amount, 5000);
  if (size === undefined || (size !== null && (size < 0.1 || !metric))) return { problem: 'Check the serving size.' };
  const said = typeof description === 'string' ? description.trim().slice(0, 60) : '';
  const serving = size !== null
    ? { size, unit: metric }
    : { size: 1, unit: said && !/^(1\s*)?servings?$/i.test(said) ? `serving (${said})` : 'serving' };

  return {
    food: {
      name,
      brand: typeof body.brand === 'string' && body.brand.trim() ? body.brand.trim().slice(0, 100) : undefined,
      nutrition,
      serving,
    },
    barcode: body.barcode || null,
  };
}

/** The live row holding this barcode, whoever's it is. */
const holderOf = (barcode) => FoodItem.findOne({ barcode, is_deleted: false }).lean();

async function refuseTaken(res, holder, barcode, userId) {
  const mine = !holder.user_id || String(holder.user_id) === String(userId);
  // Another person's private food is not this one's to see or name.
  if (!mine) {
    return refuse(res, 409, 'BARCODE_TAKEN',
      'This barcode is already saved in someone else’s foods. You can save yours without the barcode.', { data: { food: null } });
  }
  // The same answer a scan of it would give, this person's corrections included.
  const food = await unifiedFoodService.getByBarcode(barcode, userId);
  return refuse(res, 409, 'BARCODE_TAKEN',
    `This barcode is already saved as ${holder.name}. Use that, or save yours without the barcode.`, { data: { food } });
}

/** POST /api/foods/from-label */
export async function saveLabelFood(req, res) {
  try {
    const userId = req.user.id;
    const { problem, food, barcode } = foodFromBody(req.body);
    if (problem) return refuse(res, 400, 'VALIDATION_ERROR', problem);

    if (barcode) {
      const holder = await holderOf(barcode);
      if (holder) return await refuseTaken(res, holder, barcode, userId);
    }

    const _id = new mongoose.Types.ObjectId();
    let saved;
    try {
      saved = await new FoodItem({
        _id,
        ...food,
        ...(barcode ? { barcode, user_id: null } : { user_id: userId }),
        // Not 'ai': these are the label's numbers, confirmed by a person, and
        // 'ai' is what marks an entry as an estimate.
        source: 'custom',
        source_id: `${LABEL_MARK}${barcode || _id}`,
      }).save();
    } catch (error) {
      // Somebody saved the same pack between the look and the write.
      const holder = error?.code === 11000 && barcode ? await holderOf(barcode) : null;
      if (!holder) throw error;
      return await refuseTaken(res, holder, barcode, userId);
    }

    logger.info({ userId, foodId: String(_id), barcode, shared: Boolean(barcode) }, 'Food saved from a label');
    return res.status(201).json({
      success: true,
      data: { food: unifiedFoodService.transformToStandardFormat(saved, 'local') },
    });
  } catch (error) {
    logger.error({ err: error }, 'Saving a food from a label failed');
    return refuse(res, 500, 'LABEL_SAVE_ERROR', 'Couldn’t save that food. Try again.');
  }
}

/**
 * POST /api/foods/from-label/:id/logged  { logIds }
 *
 * Marks the entries just logged from a label as not an estimate. The gateway
 * writes the entry and only ever says "estimated" or nothing at all; a label
 * is exact, and this says so.
 */
export async function markLabelLogged(req, res) {
  try {
    const { logIds } = req.body || {};
    const isId = (id) => typeof id === 'string' && /^[0-9a-f]{24}$/i.test(id);
    if (!isId(req.params.id) || !Array.isArray(logIds) || !logIds.length || logIds.length > 10 || !logIds.every(isId)) {
      return refuse(res, 400, 'VALIDATION_ERROR', 'Nothing to mark.');
    }
    const food = await FoodItem.findOne({ _id: req.params.id, source_id: { $regex: `^${LABEL_MARK}` } }).lean();
    if (!food) return refuse(res, 404, 'FOOD_NOT_FOUND', 'Food item not found');

    const result = await FoodLog.updateMany(
      { _id: { $in: logIds }, user_id: req.user.id, food_item_id: food._id },
      { $set: { estimated: false } }
    );
    return res.json({ success: true, data: { marked: result.modifiedCount } });
  } catch (error) {
    logger.error({ err: error }, 'Marking a label entry failed');
    return refuse(res, 500, 'LABEL_MARK_ERROR', 'Couldn’t update that entry.');
  }
}

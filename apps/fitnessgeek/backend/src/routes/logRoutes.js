import express from 'express';
import { toUtcMidnight } from '@geeksuite/utils';
const router = express.Router();
import { authenticateToken } from '../middleware/auth.js';
import FoodLog from '../models/FoodLog.js';
import DailySummary from '../models/DailySummary.js';
import UserSettings from '../models/UserSettings.js';
import logger from '../config/logger.js';
import describeAndLogService from '../services/describeAndLogService.js';
import { areRowIds, isRowId, numbersNow, replaceLog, restoreLog } from '../services/foodLogSwap.js';
import { createIdempotencyStore, usableKey } from '../utils/idempotency.js';

// One per process: `POST /describe` retries share it (contract C2).
const describeIdempotency = createIdempotencyStore();

// Apply authentication to all routes
router.use(authenticateToken);

// GET /api/logs - Get food logs for a date
router.get('/', async (req, res) => {
  try {
    const { date, meal_type } = req.query;
    const userId = req.user.id;

    let logs;

    if (date) {
      logger.info({ userId, date, meal_type }, 'Querying logs for date');
      if (meal_type) {
        // Get logs for specific meal type on specific date
        logs = await FoodLog.getLogsByMealType(userId, meal_type, date);
      } else {
        // Get all logs for specific date
        logs = await FoodLog.getLogsForDate(userId, date);
      }
      logger.info({ count: logs.length, date }, 'Logs query result');
    } else {
      // Get recent logs (last 10)
      logs = await FoodLog.getRecentLogs(userId, 10);
    }

    logger.info({
      userId,
      count: logs.length,
      date: date || 'recent',
      mealType: meal_type || 'all'
    }, 'Food logs retrieved');

    res.json({
      success: true,
      data: logs
    });

  } catch (error) {
    logger.error({ err: error }, 'Error getting food logs:');
    res.status(500).json({
      success: false,
      error: {
        message: 'Failed to retrieve food logs',
        code: 'LOG_RETRIEVAL_ERROR'
      }
    });
  }
});

// GET /api/logs/household - Get household members and their sharing status
router.get('/household', async (req, res) => {
  try {
    const userId = req.user.id;

    // Get current user's settings
    const userSettings = await UserSettings.getOrCreate(userId);

    if (!userSettings.household?.household_id) {
      return res.json({
        success: true,
        data: {
          household_id: null,
          members: []
        }
      });
    }

    // Find all users in the same household
    const householdMembers = await UserSettings.find({
      'household.household_id': userSettings.household.household_id,
      user_id: { $ne: userId }
    }).select('user_id household.display_name household.share_food_logs household.share_meals');

    const members = householdMembers.map(m => ({
      user_id: m.user_id,
      display_name: m.household?.display_name || 'Household Member',
      shares_food_logs: m.household?.share_food_logs || false,
      shares_meals: m.household?.share_meals || false
    }));

    logger.info({
      userId,
      householdId: userSettings.household.household_id,
      memberCount: members.length
    }, 'Household members retrieved');

    res.json({
      success: true,
      data: {
        household_id: userSettings.household.household_id,
        members
      }
    });

  } catch (error) {
    logger.error({ err: error }, 'Error getting household members:');
    res.status(500).json({
      success: false,
      error: {
        message: 'Failed to retrieve household members',
        code: 'HOUSEHOLD_RETRIEVAL_ERROR'
      }
    });
  }
});

// GET /api/logs/household/:userId/:date - Get a household member's logs for a date
router.get('/household/:memberId/:date', async (req, res) => {
  try {
    const userId = req.user.id;
    const { memberId, date } = req.params;

    // Verify users are in the same household
    const [userSettings, memberSettings] = await Promise.all([
      UserSettings.getOrCreate(userId),
      UserSettings.findOne({ user_id: memberId })
    ]);

    if (!userSettings.household?.household_id) {
      return res.status(403).json({
        success: false,
        error: {
          message: 'You are not part of a household',
          code: 'NOT_IN_HOUSEHOLD'
        }
      });
    }

    if (!memberSettings?.household?.household_id ||
        memberSettings.household.household_id !== userSettings.household.household_id) {
      return res.status(403).json({
        success: false,
        error: {
          message: 'User is not in your household',
          code: 'NOT_SAME_HOUSEHOLD'
        }
      });
    }

    if (!memberSettings.household.share_food_logs) {
      return res.status(403).json({
        success: false,
        error: {
          message: 'This household member has not enabled food log sharing',
          code: 'SHARING_DISABLED'
        }
      });
    }

    // Get the member's logs for the date
    const logs = await FoodLog.getLogsForDate(memberId, date);

    logger.info({
      userId,
      memberId,
      date,
      count: logs.length
    }, 'Household member logs retrieved');

    res.json({
      success: true,
      data: {
        member_name: memberSettings.household.display_name || 'Household Member',
        logs
      }
    });

  } catch (error) {
    logger.error({ err: error }, 'Error getting household member logs:');
    res.status(500).json({
      success: false,
      error: {
        message: 'Failed to retrieve household member logs',
        code: 'HOUSEHOLD_LOG_RETRIEVAL_ERROR'
      }
    });
  }
});

// The two household routes MUST stay above `GET /:id`. `/logs/household` is a
// single path segment, so express matched it against `/:id` first and issued
// `FoodLog.findOne({ _id: 'household' })` — a CastError, answered as a 500.
// Same shadowing class as the frontend router bug in BURN_REVIEW #16, one
// layer down. `/logs/household/:memberId/:date` was never shadowed (three
// segments), but the pair belongs together.
// GET /api/logs/:id - Get single food log
router.get('/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;

    const log = await FoodLog.findOne({
      _id: id,
      user_id: userId
    }).populate('food_item_id');

    if (!log) {
      return res.status(404).json({
        success: false,
        error: {
          message: 'Food log not found',
          code: 'LOG_NOT_FOUND'
        }
      });
    }

    logger.info({ userId, logId: id }, 'Food log retrieved');

    res.json({
      success: true,
      data: log
    });

  } catch (error) {
    logger.error({ err: error }, 'Error getting food log:');
    res.status(500).json({
      success: false,
      error: {
        message: 'Failed to retrieve food log',
        code: 'LOG_RETRIEVAL_ERROR'
      }
    });
  }
});

// GET /api/logs/date/:date - Get logs for specific date (alternative endpoint)
router.get('/date/:date', async (req, res) => {
  try {
    const { date } = req.params;
    const userId = req.user.id;

    const logs = await FoodLog.getLogsForDate(userId, date);

    logger.info({
      userId,
      date,
      count: logs.length
    }, 'Food logs retrieved for date');

    res.json({
      success: true,
      data: logs
    });

  } catch (error) {
    logger.error({ err: error }, 'Error getting food logs for date:');
    res.status(500).json({
      success: false,
      error: {
        message: 'Failed to retrieve food logs',
        code: 'LOG_RETRIEVAL_ERROR'
      }
    });
  }
});

// POST /api/logs/copy - Copy meal(s) from one date/meal to another
// Supports copying from own logs or household member's logs
// POST /api/logs/describe — the front door for describe-and-log.
//
// Chef says what he ate; this writes it. No search, no picking, no confirm
// step: he is on record that he will simply not use anything that makes him
// the search operator (DOCS/THE_DESCRIBE_AND_LOG_PLAN.md §1).
//
// `hour` is the caller's LOCAL clock, because the server runs UTC and cannot
// otherwise guess which meal 8pm belongs to.
router.post('/describe', async (req, res) => {
  try {
    const userId = req.user.id;
    // C2: one key per Log-it press, reused on a retry of the same press. The
    // same user + key within ten minutes gets the first answer back and
    // nothing is written again — including when the retry lands while the
    // first is still running. After the ten minutes (a phone that was out of
    // signal overnight) the rows themselves are the memory: they carry the
    // key, and the answer is rebuilt from them. No header: exactly as before.
    const key = usableKey(req.get('Idempotency-Key'));
    const outcome = key
      ? await describeIdempotency.run(`describe:${userId}`, key, () => describeOnce(req, key))
      : await describeOnce(req);

    if (outcome.replayed) res.set('Idempotent-Replayed', 'true');
    res.status(outcome.status).json(outcome.body);

  } catch (error) {
    logger.error({ err: error }, 'Describe-and-log failed');
    res.status(500).json({
      success: false,
      error: { message: 'Could not log that. Try again.', code: 'DESCRIBE_LOG_ERROR' }
    });
  }
});

/** The longest description worth reading. */
const DESCRIBE_MAX_CHARS = 2000;

/** The describe itself, as `{status, body}` so a retry can be answered from memory. */
async function describeOnce(req, clientId = null) {
  const userId = req.user.id;
  // `mealType` is optional and additive: the meal card's "+ Add" already
  // knows which meal this is, and the hour is only a guess at it.
  const { text, date, hour, mealType } = req.body || {};

  const invalid = (message) => ({
    status: 400,
    body: { success: false, error: { message, code: 'VALIDATION_ERROR' } }
  });

  // Text only: an object or array here used to be stringified and sent on
  // ("[object Object]").
  if (typeof text !== 'string' || !text.trim()) return invalid('Tell me what you ate');
  // A meal is a sentence or two. Anything far past that is a paste gone
  // wrong, and it would all be sent to the model.
  if (text.length > DESCRIBE_MAX_CHARS) return invalid('That is too long to log in one go. Try one meal at a time.');
  if (!date) return invalid('A date is required');
  // An unreadable date used to reach Mongo as Invalid Date and come back as
  // a 500 "Could not log that. Try again.", which no retry could ever fix.
  const logDate = toUtcMidnight(date);
  // …and "2026-13-45" is not a day either: it rolls over into February 2027.
  const rolledOver = typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)
    && !Number.isNaN(logDate.getTime()) && logDate.toISOString().slice(0, 10) !== date;
  if (Number.isNaN(logDate.getTime()) || rolledOver) return invalid('That date is not one I can read');

  const started = Date.now();
  const options = {
    userId,
    date: logDate,
    hour: Number.isFinite(Number(hour)) ? Number(hour) : undefined,
    mealType: typeof mealType === 'string' ? mealType : undefined,
    ...(clientId ? { clientId } : {})
  };
  const earlier = clientId && await describeAndLogService.replayDescription(text, options);
  const result = earlier || await describeAndLogService.logDescription(text, options);

  // Day words ("last night", "on monday") were taken out of the food text.
  // The date is still the one the client sent — it asks the person — and
  // this only says what was heard (Phase 3.17).
  const dayHint = result.parsed?.dayHint ?? null;
  const dayWords = result.parsed?.dayWords ?? [];

  // Nothing recognisable as food. Say so plainly rather than logging nothing
  // and claiming success.
  if (result.logged.length === 0 && result.skipped.length === 0) {
    return {
      status: 422,
      body: {
        success: false,
        error: {
          message: "I couldn't find any food in that",
          code: 'NOTHING_TO_LOG'
        },
        data: { dayHint, dayWords }
      }
    };
  }

  logger.info({
    userId,
    logged: result.logged.length,
    skipped: result.skipped.length,
    dayHint: dayHint || undefined,
    ms: Date.now() - started
  }, 'Describe-and-log');

  return {
    status: 200,
    ...(earlier ? { replayed: true } : {}),
    body: {
      success: true,
      data: {
        logged: result.logged,
        skipped: result.skipped,
        logIds: result.logIds,
        questions: result.questions,
        totalCalories: result.logged.reduce((sum, item) => sum + (item.calories || 0), 0),
        dayHint,
        dayWords
      }
    }
  };
}

const swapFailed = (res, status, code, message) => res.status(status).json({ success: false, error: { message, code } });

// POST /api/logs/:id/replace { with: [ids] } - the entries just logged take
// this one's day, meal and place in the list, and it goes. Answers with the
// row it took out, which is what /restore takes back.
router.post('/:id/replace', async (req, res) => {
  const { id } = req.params;
  const withIds = req.body?.with;
  if (!isRowId(id) || !areRowIds(withIds)) return swapFailed(res, 400, 'VALIDATION_ERROR', 'Nothing to put in its place');
  try {
    const replaced = await replaceLog(req.user.id, id, withIds);
    if (!replaced) return swapFailed(res, 404, 'LOG_NOT_FOUND', 'Food log not found');
    return res.json({ success: true, data: { replaced } });
  } catch (error) {
    logger.error({ err: error }, 'Replacing a food log failed');
    return swapFailed(res, 500, 'LOG_REPLACE_ERROR', 'Couldn’t change that. Try again.');
  }
});

// POST /api/logs/numbers-now { ids } - see numbersNow.
router.post('/numbers-now', async (req, res) => {
  if (!areRowIds(req.body?.ids)) return swapFailed(res, 400, 'VALIDATION_ERROR', 'Which entries?');
  try {
    return res.json({ success: true, data: await numbersNow(req.user.id, req.body.ids) });
  } catch (error) {
    logger.error({ err: error }, 'Reading current numbers failed');
    return swapFailed(res, 500, 'LOG_RETRIEVAL_ERROR', 'Failed to retrieve food logs');
  }
});

// POST /api/logs/restore { log, remove: [ids] } - the Undo of the above, and
// (with an empty `remove`) of a removed logged meal, one row at a time.
router.post('/restore', async (req, res) => {
  const { log, remove } = req.body || {};
  if (!isRowId(log?._id) || !isRowId(log?.food_item_id) || !log.log_date || !(areRowIds(remove) || (Array.isArray(remove) && !remove.length))) {
    return swapFailed(res, 400, 'VALIDATION_ERROR', 'Nothing to put back');
  }
  try {
    if (!await restoreLog(req.user.id, log, remove)) return swapFailed(res, 404, 'FOOD_NOT_FOUND', 'Food item not found');
    return res.json({ success: true });
  } catch (error) {
    if (error?.name === 'ValidationError') return swapFailed(res, 400, 'VALIDATION_ERROR', 'That entry can’t be put back');
    logger.error({ err: error }, 'Restoring a food log failed');
    return swapFailed(res, 500, 'LOG_RESTORE_ERROR', 'Couldn’t undo that. Try again.');
  }
});

router.post('/copy', async (req, res) => {
  try {
    const userId = req.user.id;
    const {
      from_date,
      from_meal_type,
      from_user_id,  // Optional: copy from household member
      to_date,
      to_meal_type
    } = req.body;

    // Validate required fields
    if (!from_date || !to_date) {
      return res.status(400).json({
        success: false,
        error: {
          message: 'Source date and destination date are required',
          code: 'VALIDATION_ERROR'
        }
      });
    }

    // Determine source user (self or household member)
    let sourceUserId = userId;

    if (from_user_id && from_user_id !== userId) {
      // Verify household membership and sharing permissions
      const [userSettings, memberSettings] = await Promise.all([
        UserSettings.getOrCreate(userId),
        UserSettings.findOne({ user_id: from_user_id })
      ]);

      if (!userSettings.household?.household_id ||
          !memberSettings?.household?.household_id ||
          memberSettings.household.household_id !== userSettings.household.household_id) {
        return res.status(403).json({
          success: false,
          error: {
            message: 'Cannot copy from user outside your household',
            code: 'NOT_SAME_HOUSEHOLD'
          }
        });
      }

      if (!memberSettings.household.share_food_logs) {
        return res.status(403).json({
          success: false,
          error: {
            message: 'This household member has not enabled food log sharing',
            code: 'SHARING_DISABLED'
          }
        });
      }

      sourceUserId = from_user_id;
    }

    // Build query for source logs
    const query = {
      user_id: sourceUserId,
      log_date: toUtcMidnight(from_date)
    };

    // If specific meal type, only copy that meal
    if (from_meal_type) {
      query.meal_type = from_meal_type;
    }

    // Get source logs
    const sourceLogs = await FoodLog.find(query).populate('food_item_id');

    if (sourceLogs.length === 0) {
      return res.status(404).json({
        success: false,
        error: {
          message: 'No food logs found for the source date/meal',
          code: 'NO_LOGS_FOUND'
        }
      });
    }

    // Create new logs for destination
    const newLogs = [];
    const targetDate = toUtcMidnight(to_date);

    for (const sourceLog of sourceLogs) {
      // A log whose catalog row was hard-deleted populates to null. Reading
      // `._id` off it threw mid-loop, so one orphaned log turned the whole
      // copy into a 500 and left the already-created rows behind. Skip it.
      if (!sourceLog.food_item_id) continue;

      // Determine target meal type
      const targetMealType = to_meal_type || sourceLog.meal_type;

      const newLog = new FoodLog({
        user_id: userId,
        food_item_id: sourceLog.food_item_id._id,
        log_date: targetDate,
        meal_type: targetMealType,
        servings: sourceLog.servings,
        notes: sourceLog.notes ? `(Copied) ${sourceLog.notes}` : '',
        nutrition: sourceLog.nutrition
      });

      const savedLog = await newLog.save();
      newLogs.push(savedLog);
    }

    if (newLogs.length === 0) {
      return res.status(404).json({
        success: false,
        error: {
          message: 'No food logs found for the source date/meal',
          code: 'NO_LOGS_FOUND'
        }
      });
    }

    // Update daily summary for destination date
    await DailySummary.updateFromLogs(userId, to_date);

    // Get populated logs for response
    const populatedLogs = await FoodLog.find({
      _id: { $in: newLogs.map(l => l._id) }
    }).populate('food_item_id');

    logger.info({
      userId,
      fromDate: from_date,
      fromMeal: from_meal_type || 'all',
      toDate: to_date,
      toMeal: to_meal_type || 'same',
      count: newLogs.length
    }, 'Meal copied');

    res.status(201).json({
      success: true,
      data: populatedLogs,
      message: `Copied ${newLogs.length} food log(s) successfully`
    });

  } catch (error) {
    logger.error({ err: error }, 'Error copying meal:');
    res.status(500).json({
      success: false,
      error: {
        message: 'Failed to copy meal',
        code: 'MEAL_COPY_ERROR'
      }
    });
  }
});

export default router;
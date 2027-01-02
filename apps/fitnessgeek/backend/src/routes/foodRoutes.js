import express from 'express';
const router = express.Router();
import { authenticateToken } from '../middleware/auth.js';
import FoodItem from '../models/FoodItem.js';
import foodCorrections from '@geeksuite/schemas/fitnessgeek/foodCorrections';
import FoodLog from '../models/FoodLog.js';
import UserSettings from '../models/UserSettings.js';
import logger from '../config/logger.js';
import unifiedFoodService from '../services/unifiedFoodService.js';
import { isRowId } from '../services/foodLogSwap.js';
import recipeParseService, { MAX_RECIPE_TEXT } from '../services/recipeParseService.js';
import {
  labelPhotoMiddleware, handleLabelPhotoError, readFoodLabel, saveLabelFood, markLabelLogged
} from '../controllers/foodLabelController.js';
import { foodCatalogVisibilityFilter } from '@geeksuite/schemas/fitnessgeek/foodItem';

// Apply authentication to all routes
router.use(authenticateToken);

// GET /api/foods - Unified food search
// Supports: ?search=query, ?barcode=xxx, or no params for all foods
router.get('/', async (req, res) => {
  try {
    const { search, barcode, source, limit = 25, includeAI = 'true' } = req.query;
    const userId = req.user.id;

    let foods;

    if (barcode) {
      // Barcode lookup
      const food = await unifiedFoodService.getByBarcode(barcode, userId);
      foods = food ? [food] : [];

      logger.info({ userId, barcode, found: !!food }, 'Barcode lookup');

    } else if (search) {
      // The deep search: catalog APIs, and the model only where it earns its
      // place. `GET /suggest` is the instant local tier the box types into.
      const started = Date.now();
      foods = await unifiedFoodService.search(search, {
        limit: parseInt(limit),
        includeAI: includeAI === 'true',
        userId
      });

      // pino takes the object FIRST. Every structured field logged on this
      // route used to be silently discarded, which is why a search that
      // returned chocolate chips for "pancakes" left no trace to read.
      logger.info({
        userId,
        queryLength: String(search).length,
        count: foods.length,
        ms: Date.now() - started,
        decomposed: foods.some(f => f.decomposedFrom) || undefined,
        topName: foods[0]?.name,
        topScore: foods[0]?.relevanceScore,
        sources: [...new Set(foods.map(f => f.source))]
      }, 'Food search');

    } else {
      // Get all foods from local DB — the ones this person may see: global
      // rows and their own. Without the visibility filter this listed every
      // user's private custom foods.
      const filter = { is_deleted: false, ...foodCatalogVisibilityFilter(userId) };
      if (source) filter.source = source;

      const localFoods = await FoodItem.find(filter)
        .sort({ name: 1 })
        .limit(parseInt(limit))
        .lean();

      foods = localFoods.map(f => ({
        id: f._id.toString(),
        name: f.name,
        brand: f.brand || '',
        barcode: f.barcode || '',
        nutrition: f.nutrition,
        serving: f.serving,
        source: f.source || 'local'
      }));
      foods = unifiedFoodService.withCorrections(foods, await unifiedFoodService.getCorrections(userId));
    }

    res.json({
      success: true,
      data: foods
    });

  } catch (error) {
    // The lookup could not be made (database or OpenFoodFacts unreachable).
    // An empty answer here would read as "no such product".
    if (error?.code === 'BARCODE_LOOKUP_FAILED') {
      return res.status(500).json({
        success: false,
        error: {
          message: 'Couldn’t look that barcode up right now. Try again, or type the food.',
          code: 'BARCODE_LOOKUP_FAILED'
        }
      });
    }
    logger.error({ err: error }, 'Error getting food items:');
    res.status(500).json({
      success: false,
      error: {
        message: 'Failed to retrieve food items',
        code: 'FOOD_RETRIEVAL_ERROR'
      }
    });
  }
});

// GET /api/foods/favorites - Get user's favorite foods
router.get('/favorites', async (req, res) => {
  try {
    const userId = req.user.id;
    const settings = await UserSettings.findOne({ user_id: userId });

    if (!settings?.favorite_foods?.length) {
      return res.json({ success: true, data: [] });
    }

    const foods = await FoodItem.find({
      _id: { $in: settings.favorite_foods },
      is_deleted: false,
      ...foodCatalogVisibilityFilter(userId)
    }).lean();
    // This person's corrected numbers, where they have any.
    const versions = await foodCorrections.versionsFor(FoodItem, userId, foods.map(f => f._id));

    const result = foods.map(f => ({
      id: f._id.toString(),
      name: f.name,
      brand: f.brand || '',
      nutrition: (versions.get(f._id.toString()) || f).nutrition,
      serving: f.serving,
      source: f.source || 'local',
      isFavorite: true
    }));

    logger.info({ userId, count: result.length }, 'Favorites retrieved');
    res.json({ success: true, data: result });

  } catch (error) {
    logger.error({ err: error }, 'Error getting favorites:');
    res.status(500).json({
      success: false,
      error: { message: 'Failed to retrieve favorites', code: 'FAVORITES_ERROR' }
    });
  }
});

// POST /api/foods/favorites/:foodId - Add food to favorites
router.post('/favorites/:foodId', async (req, res) => {
  try {
    const userId = req.user.id;
    const { foodId } = req.params;

    // Only a food this person can read. One they can't answers as missing.
    const readable = isRowId(foodId) && await FoodItem.exists({
      _id: foodId,
      is_deleted: false,
      ...foodCatalogVisibilityFilter(userId)
    });
    if (!readable) {
      return res.status(404).json({
        success: false,
        error: { message: 'Food item not found', code: 'FOOD_NOT_FOUND' }
      });
    }

    await UserSettings.findOneAndUpdate(
      { user_id: userId },
      { $addToSet: { favorite_foods: foodId } },
      { upsert: true }
    );

    logger.info({ userId, foodId }, 'Food added to favorites');
    res.json({ success: true, message: 'Added to favorites' });

  } catch (error) {
    logger.error({ err: error }, 'Error adding favorite:');
    res.status(500).json({
      success: false,
      error: { message: 'Failed to add favorite', code: 'FAVORITE_ADD_ERROR' }
    });
  }
});

// DELETE /api/foods/favorites/:foodId - Remove food from favorites
router.delete('/favorites/:foodId', async (req, res) => {
  try {
    const userId = req.user.id;
    const { foodId } = req.params;

    await UserSettings.findOneAndUpdate(
      { user_id: userId },
      { $pull: { favorite_foods: foodId } }
    );

    logger.info({ userId, foodId }, 'Food removed from favorites');
    res.json({ success: true, message: 'Removed from favorites' });

  } catch (error) {
    logger.error({ err: error }, 'Error removing favorite:');
    res.status(500).json({
      success: false,
      error: { message: 'Failed to remove favorite', code: 'FAVORITE_REMOVE_ERROR' }
    });
  }
});

// GET /api/foods/suggest - the typeahead: local catalog only, no external
// API, no model. This is what the search box calls while the person is still
// typing; `GET /` remains the deeper search that also reaches the food APIs.
// Declared before `/:id` so "suggest" is never read as an id.
router.get('/suggest', async (req, res) => {
  try {
    const { q = '', limit = 15, meals } = req.query;
    const started = Date.now();

    // `meals=1` opts in to saved meals at the top (contract C6). Opt-in so a
    // tab still running the previous bundle — which would treat a meal row as
    // a food and fail to log it — never receives one.
    const foods = await unifiedFoodService.suggest(q, {
      userId: req.user.id,
      limit: Math.min(Number.parseInt(limit, 10) || 15, 50),
      includeMeals: meals === '1' || meals === 'true'
    });

    logger.info({
      userId: req.user.id,
      queryLength: String(q).length,
      count: foods.length,
      meals: foods.filter((f) => f.kind === 'meal').length || undefined,
      ms: Date.now() - started,
      path: 'local'
    }, 'Food suggest');

    res.json({ success: true, data: foods });

  } catch (error) {
    logger.error({ err: error }, 'Food suggest failed');
    res.status(500).json({
      success: false,
      error: { message: 'Failed to suggest foods', code: 'FOOD_SUGGEST_ERROR' }
    });
  }
});

// POST /api/foods/recipe/parse — a pasted ingredient list → recipe rows for
// the builder to REVIEW. Logs nothing, saves nothing (DOCS/RECIPES_PLAN.md §3).
router.post('/recipe/parse', async (req, res) => {
  try {
    const text = String(req.body?.text || '');
    if (!text.trim()) {
      return res.status(400).json({
        success: false,
        error: { message: 'Paste an ingredient list', code: 'VALIDATION_ERROR' }
      });
    }
    if (text.length > MAX_RECIPE_TEXT) {
      return res.status(400).json({
        success: false,
        error: { message: 'That list is too long — paste just the ingredients', code: 'VALIDATION_ERROR' }
      });
    }

    const started = Date.now();
    const result = await recipeParseService.parseRecipeText(text, { userId: req.user.id });
    logger.info({
      userId: req.user.id,
      lines: result.ingredients.length,
      unresolved: result.ingredients.filter((i) => i.unresolved).length,
      ms: Date.now() - started
    }, 'Recipe parse');

    res.json({ success: true, data: result });
  } catch (error) {
    logger.error({ err: error }, 'Recipe parse failed');
    res.status(500).json({
      success: false,
      error: { message: 'Could not read that ingredient list', code: 'RECIPE_PARSE_ERROR' }
    });
  }
});

// A photographed nutrition label (foodLabelController.js): read it, which saves
// nothing; save what the person confirmed; mark the entry as not an estimate.
router.post('/label', labelPhotoMiddleware, readFoodLabel, handleLabelPhotoError);
router.post('/from-label', saveLabelFood);
router.post('/from-label/:id/logged', markLabelLogged);

// GET /api/foods/recent - Get user's recently logged foods
router.get('/recent', async (req, res) => {
  try {
    const userId = req.user.id;
    const { limit = 20 } = req.query;

    // Get distinct food_item_ids from recent logs, ordered by most recent
    const recentLogs = await FoodLog.aggregate([
      { $match: { user_id: userId } },
      { $sort: { created_at: -1 } },
      { $group: {
        _id: '$food_item_id',
        lastUsed: { $first: '$created_at' },
        usageCount: { $sum: 1 }
      }},
      { $sort: { lastUsed: -1 } },
      { $limit: parseInt(limit) }
    ]);

    if (!recentLogs.length) {
      return res.json({ success: true, data: [] });
    }

    // Get the food items
    const foodIds = recentLogs.map(r => r._id);
    const foods = await FoodItem.find({
      _id: { $in: foodIds },
      is_deleted: false
    }).lean();
    // This person's corrected numbers, where they have any.
    const versions = await foodCorrections.versionsFor(FoodItem, userId, foods.map(f => f._id));

    // Get user's favorites for marking
    const settings = await UserSettings.findOne({ user_id: userId });
    const favoriteIds = new Set((settings?.favorite_foods || []).map(id => id.toString()));

    // Map and preserve order from aggregation
    const foodMap = new Map(foods.map(f => [f._id.toString(), f]));
    const result = recentLogs
      .filter(r => foodMap.has(r._id.toString()))
      .map(r => {
        const f = foodMap.get(r._id.toString());
        return {
          id: f._id.toString(),
          name: f.name,
          brand: f.brand || '',
          nutrition: (versions.get(f._id.toString()) || f).nutrition,
          serving: f.serving,
          source: f.source || 'local',
          lastUsed: r.lastUsed,
          usageCount: r.usageCount,
          isFavorite: favoriteIds.has(f._id.toString())
        };
      });

    logger.info({ userId, count: result.length }, 'Recent foods retrieved');
    res.json({ success: true, data: result });

  } catch (error) {
    logger.error({ err: error }, 'Error getting recent foods:');
    res.status(500).json({
      success: false,
      error: { message: 'Failed to retrieve recent foods', code: 'RECENT_FOODS_ERROR' }
    });
  }
});

// GET /api/foods/:id - Get single food item
router.get('/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;

    // Q41 (2026-09-06): was its own inline copy of the visibility filter,
    // matching only `{user_id: null}`; now the shared
    // `foodCatalogVisibilityFilter` (also matches a legacy row with no
    // `user_id` key at all — same shape the gateway's `foodCatalogFilter`
    // always used).
    const food = await FoodItem.findOne({
      _id: id,
      is_deleted: false,
      ...foodCatalogVisibilityFilter(userId)
    });

    if (!food) {
      return res.status(404).json({
        success: false,
        error: {
          message: 'Food item not found',
          code: 'FOOD_NOT_FOUND'
        }
      });
    }

    logger.info({ userId, foodId: id }, 'Food item retrieved');

    res.json({
      success: true,
      data: food
    });

  } catch (error) {
    logger.error({ err: error }, 'Error getting food item:');
    res.status(500).json({
      success: false,
      error: {
        message: 'Failed to retrieve food item',
        code: 'FOOD_RETRIEVAL_ERROR'
      }
    });
  }
});

// PUT /api/foods/:id - Update food item
router.put('/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;
    const updateData = req.body;

    // Allow users to edit any food they've saved locally (custom or API-sourced)
    const food = await FoodItem.findOne({
      _id: id,
      user_id: userId,
      is_deleted: false
    });

    if (!food) {
      return res.status(404).json({
        success: false,
        error: {
          message: 'Food item not found or not editable',
          code: 'FOOD_NOT_FOUND'
        }
      });
    }

    // Update allowed fields
    const allowedFields = ['name', 'brand', 'nutrition', 'serving'];
    allowedFields.forEach(field => {
      if (updateData[field] !== undefined) {
        food[field] = updateData[field];
      }
    });

    const updatedFood = await food.save();

    logger.info({
      userId,
      foodId: id,
      updatedFields: Object.keys(updateData)
    }, 'Food item updated');

    res.json({
      success: true,
      data: updatedFood,
      message: 'Food item updated successfully'
    });

  } catch (error) {
    logger.error({ err: error }, 'Error updating food item:');
    res.status(500).json({
      success: false,
      error: {
        message: 'Failed to update food item',
        code: 'FOOD_UPDATE_ERROR'
      }
    });
  }
});

// DELETE /api/foods/:id - Soft delete food item
router.delete('/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;

    // Allow users to delete any food they've saved locally (custom or API-sourced)
    const food = await FoodItem.findOne({
      _id: id,
      user_id: userId,
      is_deleted: false
    });

    if (!food) {
      return res.status(404).json({
        success: false,
        error: {
          message: 'Food item not found or not deletable',
          code: 'FOOD_NOT_FOUND'
        }
      });
    }

    // Soft delete
    food.is_deleted = true;
    await food.save();

    logger.info({
      userId,
      foodId: id,
      name: food.name
    }, 'Food item deleted');

    res.json({
      success: true,
      message: 'Food item deleted successfully'
    });

  } catch (error) {
    logger.error({ err: error }, 'Error deleting food item:');
    res.status(500).json({
      success: false,
      error: {
        message: 'Failed to delete food item',
        code: 'FOOD_DELETION_ERROR'
      }
    });
  }
});

export default router;

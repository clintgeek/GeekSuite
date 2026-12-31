import express from 'express';
const router = express.Router();
import { authenticateToken } from '../middleware/auth.js';
import Meal from '../models/Meal.js';
import { MEAL_TYPES } from '@geeksuite/schemas/fitnessgeek/meal';
import logger from '../config/logger.js';
import FoodItem from '../models/FoodItem.js';
import { householdMemberIds, foodReadableFilter } from '../services/householdAccess.js';

// Apply authentication to all routes
router.use(authenticateToken);

// A food may go on a meal only if its owner can read it: a meal is permission
// to have its foods copied (foodCopies.js). The gateway's meal writes check
// the same. `held` are ids already on the meal, which may stay.
const canReadAll = async (items, userId, held = []) => {
  const kept = new Set(held.map(String));
  const ids = [...new Set(items.map((item) => String(item.food_item_id)))].filter((id) => !kept.has(id));
  if (!ids.length) return true;
  if (!ids.every((id) => /^[0-9a-f]{24}$/i.test(id))) return false;
  const members = await householdMemberIds(userId);
  const found = await FoodItem.find({ _id: { $in: ids }, is_deleted: false, ...foodReadableFilter(userId, members) })
    .select('_id')
    .lean();
  return found.length === ids.length;
};

const foodNotFound = (res) => res.status(404).json({
  success: false,
  error: { message: 'Food item not found', code: 'FOOD_NOT_FOUND' }
});

// GET /api/meals - Get all user's meals
router.get('/', async (req, res) => {
  try {
    const userId = req.user.id;
    const { meal_type, search } = req.query;

    let meals;

    if (search) {
      meals = await Meal.searchMeals(search, userId);
    } else if (meal_type) {
      meals = await Meal.getMealsByType(meal_type, userId);
    } else {
      meals = await Meal.getActiveMeals(userId);
    }

    logger.info({
      userId,
      count: meals.length,
      mealType: meal_type || 'all',
      search: search || 'none'
    }, 'Meals retrieved');

    res.json({
      success: true,
      data: meals
    });

  } catch (error) {
    logger.error({ err: error }, 'Error getting meals:');
    res.status(500).json({
      success: false,
      error: {
        message: 'Failed to retrieve meals',
        code: 'MEALS_RETRIEVAL_ERROR'
      }
    });
  }
});

// GET /api/meals/:id - Get single meal
router.get('/:id', async (req, res) => {
  try {
    const { id } = req.params;
    // Owner only. This used to match any person's meal and was saved from
    // serving it only by a ReferenceError on `userId` further down.
    const userId = req.user.id;

    const meal = await Meal.findOne({
      _id: id,
      user_id: userId,
      is_deleted: false
    }).populate('food_items.food_item_id');

    if (!meal) {
      return res.status(404).json({
        success: false,
        error: {
          message: 'Meal not found',
          code: 'MEAL_NOT_FOUND'
        }
      });
    }

    logger.info({ userId, mealId: id }, 'Meal retrieved');

    res.json({
      success: true,
      data: meal
    });

  } catch (error) {
    logger.error({ err: error }, 'Error getting meal:');
    res.status(500).json({
      success: false,
      error: {
        message: 'Failed to retrieve meal',
        code: 'MEAL_RETRIEVAL_ERROR'
      }
    });
  }
});

// POST /api/meals - Create new meal
router.post('/', async (req, res) => {
  try {
    const userId = req.user.id;
    const { name, meal_type, food_items } = req.body;

    // Validate required fields
    if (!name || !meal_type || !food_items || !Array.isArray(food_items) || food_items.length === 0) {
      return res.status(400).json({
        success: false,
        error: {
          message: 'Name, meal type, and at least one food item are required',
          code: 'VALIDATION_ERROR'
        }
      });
    }

    // Validate meal type

    if (!MEAL_TYPES.includes(meal_type)) {
      return res.status(400).json({
        success: false,
        error: {
          message: 'Invalid meal type',
          code: 'VALIDATION_ERROR'
        }
      });
    }

    // Validate food items
    for (const item of food_items) {
      if (!item.food_item_id || !item.servings || item.servings <= 0) {
        return res.status(400).json({
          success: false,
          error: {
            message: 'Each food item must have a valid food_item_id and servings > 0',
            code: 'VALIDATION_ERROR'
          }
        });
      }
    }

    if (!await canReadAll(food_items, userId)) return foodNotFound(res);

    // Create meal
    const meal = new Meal({
      user_id: userId,
      name: name.trim(),
      meal_type,
      food_items
    });

    const savedMeal = await meal.save();

    // Get populated meal for response
    const populatedMeal = await Meal.findById(savedMeal._id)
      .populate('food_items.food_item_id');

    logger.info({
      userId,
      mealId: savedMeal._id,
      name: name,
      mealType: meal_type,
      itemCount: food_items.length
    }, 'Meal created');

    res.status(201).json({
      success: true,
      data: populatedMeal,
      message: 'Meal created successfully'
    });

  } catch (error) {
    logger.error({ err: error }, 'Error creating meal:');
    res.status(500).json({
      success: false,
      error: {
        message: 'Failed to create meal',
        code: 'MEAL_CREATION_ERROR'
      }
    });
  }
});

// PUT /api/meals/:id - Update meal
router.put('/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;
    const { name, meal_type, food_items } = req.body;

    const meal = await Meal.findOne({
      _id: id,
      user_id: userId,
      is_deleted: false
    });

    if (!meal) {
      return res.status(404).json({
        success: false,
        error: {
          message: 'Meal not found',
          code: 'MEAL_NOT_FOUND'
        }
      });
    }

    // Update fields if provided
    if (name !== undefined) {
      meal.name = name.trim();
    }

    if (meal_type !== undefined) {

      if (!MEAL_TYPES.includes(meal_type)) {
        return res.status(400).json({
          success: false,
          error: {
            message: 'Invalid meal type',
            code: 'VALIDATION_ERROR'
          }
        });
      }
      meal.meal_type = meal_type;
    }

    if (food_items !== undefined) {
      if (!Array.isArray(food_items) || food_items.length === 0) {
        return res.status(400).json({
          success: false,
          error: {
            message: 'Food items must be a non-empty array',
            code: 'VALIDATION_ERROR'
          }
        });
      }

      // Validate food items
      for (const item of food_items) {
        if (!item.food_item_id || !item.servings || item.servings <= 0) {
          return res.status(400).json({
            success: false,
            error: {
              message: 'Each food item must have a valid food_item_id and servings > 0',
              code: 'VALIDATION_ERROR'
            }
          });
        }
      }

      const held = (meal.food_items || []).map((item) => item.food_item_id);
      if (!await canReadAll(food_items, userId, held)) return foodNotFound(res);
      meal.food_items = food_items;
    }

    const updatedMeal = await meal.save();

    // Get populated meal for response
    const populatedMeal = await Meal.findById(updatedMeal._id)
      .populate('food_items.food_item_id');

    logger.info({
      userId,
      mealId: id,
      updatedFields: Object.keys(req.body)
    }, 'Meal updated');

    res.json({
      success: true,
      data: populatedMeal,
      message: 'Meal updated successfully'
    });

  } catch (error) {
    logger.error({ err: error }, 'Error updating meal:');
    res.status(500).json({
      success: false,
      error: {
        message: 'Failed to update meal',
        code: 'MEAL_UPDATE_ERROR'
      }
    });
  }
});

// DELETE /api/meals/:id - Delete meal (soft delete)
router.delete('/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;

    const meal = await Meal.findOne({
      _id: id,
      user_id: userId,
      is_deleted: false
    });

    if (!meal) {
      return res.status(404).json({
        success: false,
        error: {
          message: 'Meal not found',
          code: 'MEAL_NOT_FOUND'
        }
      });
    }

    // Soft delete
    meal.is_deleted = true;
    await meal.save();

    logger.info({
      userId,
      mealId: id,
      mealName: meal.name
    }, 'Meal deleted');

    res.json({
      success: true,
      message: 'Meal deleted successfully'
    });

  } catch (error) {
    logger.error({ err: error }, 'Error deleting meal:');
    res.status(500).json({
      success: false,
      error: {
        message: 'Failed to delete meal',
        code: 'MEAL_DELETION_ERROR'
      }
    });
  }
});

export default router;

import { apiService } from './apiService.js';
import { localDateString } from '@geeksuite/utils';
import logger from '../utils/logger.js';
import { restClient as restApi } from './restClient.js';
import { currentSource } from './healthSource.js';
import { mealLabel } from '../utils/plainWords.js';

// Calendar date as a plain 'YYYY-MM-DD' string — the wire format every food-log
// mutation takes, which the gateway normalizes to UTC midnight. Callers already
// hold one (FoodLog.jsx's `selectedDate`); a Date is folded to the *local*
// calendar day, never `toISOString()`, which would jump a day west of UTC.
const toApiDate = (value) => (typeof value === 'string' ? value : localDateString(value ?? new Date()));

// Left off entirely when there is nothing to say.
const given = (options) => (options ? [options] : []);

// FitnessGeek service for food logging and nutrition tracking
export const fitnessGeekService = {
  // ===== FOOD ITEMS =====

  // Search for foods
  searchFoods: async (query, limit = 25) => {
    try {
      const response = await apiService.get('/foods', {
        params: { search: query, limit }
      });
      return response.data.data || response.data;
    } catch (error) {
      logger.error('Error searching foods:', error);
      throw error;
    }
  },

  // Get food by barcode — REST, deliberately.
  //
  // The gateway's `fitnessFoods(search: String)` has no barcode argument, so
  // routing this through apiService dropped the barcode entirely and answered
  // with the unfiltered catalog: BarcodeScanner then took `[0]` and logged an
  // arbitrary food for every scan. `GET /api/foods?barcode=` is the real lookup
  // (unifiedFoodService.getByBarcode — local catalog, then OpenFoodFacts), and
  // barcode is on the REST side of the split by design. See
  // apps/fitnessgeek/DOCS/CONTEXT.md "Frontend — where the writes go".
  getFoodByBarcode: async (barcode) => {
    try {
      const response = await restApi.get('/foods', { params: { barcode } });
      const data = response.data?.data ?? response.data;
      return (Array.isArray(data) ? data[0] : data) || null;
    } catch (error) {
      logger.error('Error getting food by barcode:', error);
      throw error;
    }
  },

  // Create custom food
  createCustomFood: async (foodData) => {
    try {
      const response = await apiService.post('/foods', foodData);
      return response.data;
    } catch (error) {
      logger.error('Error creating custom food:', error);
      throw error;
    }
  },

  // Update food item
  updateFood: async (foodId, updateData) => {
    try {
      const response = await apiService.put(`/foods/${foodId}`, updateData);
      return response.data;
    } catch (error) {
      logger.error('Error updating food:', error);
      throw error;
    }
  },

  // Delete food item (soft delete)
  deleteFood: async (foodId) => {
    try {
      const response = await apiService.delete(`/foods/${foodId}`);
      return response;
    } catch (error) {
      logger.error('Error deleting food:', error);
      throw error;
    }
  },

  // Get all foods (global + custom)
  // The My Foods library — the caller's own foods only. Without `mine` the
  // gateway mixes in the shared catalog and caps the lot at 100.
  getAllFoods: async () => {
    try {
      const response = await apiService.get('/foods', {
        params: { mine: true }
      });
      return response.data.data || response.data;
    } catch (error) {
      logger.error('Error getting all foods:', error);
      throw error;
    }
  },

  // ===== FOOD LOGS =====

  // Get food logs for a date
  getLogsForDate: async (date) => {
    try {
      const response = await apiService.get('/logs', {
        params: { date }
      });
      return response.data.data || response.data;
    } catch (error) {
      logger.error('Error getting logs for date:', error);
      throw error;
    }
  },

  // Get recent logs
  getRecentLogs: async () => {
    try {
      const response = await apiService.get('/logs');
      return response.data.data || response.data;
    } catch (error) {
      logger.error('Error getting recent logs:', error);
      throw error;
    }
  },

  // Add food to log — GraphQL `addFoodLog` (basegeek gateway). The mutation takes
  // a whole `food_item` and findOrCreate()s the catalog row, which is how an
  // AI/API search result gets logged at all; it also recomputes the daily summary.
  // Return shape is REST's { success, data, message } so callers are unchanged.
  // `options` for this and the two below: `{ clientId, timeoutMs }`, see apiService.post.
  addFoodToLog: async (logData, options) => {
    try {
      const response = await apiService.post('/logs', {
        ...logData,
        log_date: toApiDate(logData?.log_date),
      }, ...given(options));
      return { success: true, data: response?.data, message: 'Food log created successfully' };
    } catch (error) {
      logger.error('Error adding food to log:', error.message);
      throw error;
    }
  },

  // Update food log — GraphQL `updateFoodLog`. Partial patch: only the fields
  // present in `updateData` are written.
  updateFoodLog: async (logId, updateData) => {
    try {
      const response = await apiService.put(`/logs/${logId}`, updateData);
      return { success: true, data: response?.data, message: 'Food log updated successfully' };
    } catch (error) {
      logger.error('Error updating food log:', error.message);
      throw error;
    }
  },

  // One entry as it is stored now, or null when it is gone. REST, because the
  // gateway only lists whole days; used once or twice after a describe to see
  // whether the background check changed the number (estimateReview.js).
  getFoodLogEntry: async (logId) => {
    try {
      const response = await restApi.get(`/logs/${logId}`);
      return response.data?.data || null;
    } catch (error) {
      logger.warn('Could not re-read a food log:', error.message);
      return null;
    }
  },

  // "It was something else": the entries just logged take this one's day, meal
  // and place in the list, and it goes. Resolves to the row taken out, whole,
  // which is what `restoreLog` (its Undo) puts back.
  replaceLog: async (logId, withIds) => {
    const response = await restApi.post(`/logs/${logId}/replace`, { with: withIds });
    return response.data?.data?.replaced || null;
  },
  restoreLog: async (log, removeIds) => {
    await restApi.post('/logs/restore', { log, remove: removeIds });
  },

  // What these entries' foods log at now: log id -> per-serving nutrition.
  // Differs from the entry only where its number was corrected since.
  getNumbersNow: async (logIds) => {
    const response = await restApi.post('/logs/numbers-now', { ids: logIds });
    return response.data?.data || {};
  },

  // Delete food log — GraphQL `deleteFoodLog`, which returns a Boolean rather
  // than a body. `false` means "no such log for this user", which REST answered
  // with a 404 and therefore a thrown axios error; throwing keeps both callers
  // (useFoodLog, DashboardNew) on the error path they already handle.
  deleteFoodLog: async (logId) => {
    try {
      const response = await apiService.delete(`/logs/${logId}`);
      if (response?.data !== true) throw new Error('Food log not found');
      return { success: true, message: 'Food log deleted successfully' };
    } catch (error) {
      logger.error('Error deleting food log:', error.message);
      throw error;
    }
  },

  // Every row of one logged meal (`meal_log_id`), in one call. Remove resolves
  // to the rows as they were ([] when they were already gone); both are safe to
  // send twice.
  removeMealLog: async (mealLogId) => {
    const response = await apiService.delete(`/logs/meal/${mealLogId}`);
    return response?.data || [];
  },
  moveMealLog: async (mealLogId, { date, mealType }) => {
    const response = await apiService.put(`/logs/meal/${mealLogId}`, { date, mealType });
    return response?.data || [];
  },

  // Copy meal from one date/meal to another
  copyMeal: async (fromDate, toDate, fromMealType = null, toMealType = null, fromUserId = null, options) => {
    try {
      const payload = {
        from_date: fromDate,
        to_date: toDate
      };
      if (fromMealType) payload.from_meal_type = fromMealType;
      if (toMealType) payload.to_meal_type = toMealType;
      if (fromUserId) payload.from_user_id = fromUserId;

      const response = await apiService.post('/logs/copy', payload, ...given(options));
      return response.data;
    } catch (error) {
      logger.error('Error copying meal:', error);
      throw error;
    }
  },

  // Get household members
  getHouseholdMembers: async () => {
    try {
      const response = await apiService.get('/logs/household');
      return response.data;
    } catch (error) {
      logger.error('Error getting household members:', error);
      throw error;
    }
  },

  // Get a household member's logs for a date
  getHouseholdMemberLogs: async (memberId, date) => {
    try {
      const response = await apiService.get(`/logs/household/${memberId}/${date}`);
      return response.data;
    } catch (error) {
      logger.error('Error getting household member logs:', error);
      throw error;
    }
  },

  // ===== DAILY SUMMARIES =====

  // Get daily summary
  getDailySummary: async (date) => {
    try {
      const response = await apiService.get(`/summary/${date}`);
      return response.data;
    } catch (error) {
      logger.error('Error getting daily summary:', error);
      throw error;
    }
  },

  // Get today's summary
  getTodaySummary: async () => {
    try {
      const response = await apiService.get('/summary/today');
      return response.data;
    } catch (error) {
      logger.error('Error getting today\'s summary:', error);
      throw error;
    }
  },

  // Get weekly summary
  getWeeklySummary: async (startDate) => {
    try {
      const response = await apiService.get(`/summary/week/${startDate}`);
      return response.data;
    } catch (error) {
      logger.error('Error getting weekly summary:', error);
      throw error;
    }
  },

  // Refresh daily summary
  refreshDailySummary: async (date) => {
    try {
      const response = await apiService.post(`/summary/${date}/refresh`);
      return response.data;
    } catch (error) {
      logger.error('Error refreshing daily summary:', error);
      throw error;
    }
  },

  // ===== GARMIN =====

  getGarminStatus: async () => {
    try {
      const response = await apiService.get('/fitness/garmin/status');
      return response.data || response;
    } catch (error) {
      logger.error('Error getting Garmin status:', error);
      throw error;
    }
  },

  // On a Google account these two read the fitnessgeek backend's REST seam,
  // which holds the garmin|google switch; the gateway resolvers call Garmin
  // directly and would never see it (Gemmy #3140 finding 1). On Garmin the
  // path is unchanged.
  getGarminDaily: async (date) => {
    try {
      if ((await currentSource()) === 'google') {
        const res = await restApi.get(`/fitness/garmin/daily/${date || ''}`);
        return res.data?.data ?? null;
      }
      const response = await apiService.get(`/fitness/garmin/daily/${date || ''}`);
      return response.data?.data || response.data;
    } catch (error) {
      logger.error('Error getting Garmin daily:', error);
      throw error;
    }
  },

  getGarminHeartRate: async (date) => {
    try {
      // No GraphQL equivalent — goes direct to REST on the fitnessgeek backend
      const response = await restApi.get(`/fitness/garmin/heart-rate/${date || ''}`);
      return response.data?.data || response.data || null;
    } catch (error) {
      logger.error('Error getting Garmin heart rate:', error.response?.data || error.message);
      throw error;
    }
  },

  getGarminSleep: async (date) => {
    try {
      if ((await currentSource()) === 'google') {
        const res = await restApi.get(`/fitness/garmin/sleep/${date || ''}`);
        return res.data?.data ?? null;
      }
      const response = await apiService.get(`/fitness/garmin/sleep/${date || ''}`);
      return response.data || response;
    } catch (error) {
      logger.error('Error getting Garmin sleep:', error);
      throw error;
    }
  },

  getGarminActivities: async (start = 0, limit = 20) => {
    try {
      const response = await apiService.get('/fitness/garmin/activities', { params: { start, limit } });
      return response.data || response;
    } catch (error) {
      logger.error('Error getting Garmin activities:', error);
      throw error;
    }
  },

  get: (path, config) => apiService.get(path, config),
  post: (path, data, config) => apiService.post(path, data, config),

  pushWeightToGarmin: async ({ date, weightLbs, timezone }) => {
    try {
      const response = await apiService.post('/fitness/garmin/weight', { date, weightLbs, timezone });
      return response;
    } catch (error) {
      logger.error('Error pushing weight to Garmin:', error);
      throw error;
    }
  },

  // ===== MEALS =====

  // Get all meals
  getMeals: async (mealType = null, search = null) => {
    try {
      const params = {};
      if (mealType) params.meal_type = mealType;
      if (search) params.search = search;

      const response = await apiService.get('/meals', { params });
      // apiService.get returns the response body directly.
      // Backend typically responds with { success: true, data: [...] }.
      // Be resilient to both shapes.
      return (response && (response.data ?? response.data?.data)) || response.data || response;
    } catch (error) {
      logger.error('Error getting meals:', error);
      throw error;
    }
  },

  // Get single meal
  getMeal: async (mealId) => {
    try {
      const response = await apiService.get(`/meals/${mealId}`);
      return response.data.data || response.data;
    } catch (error) {
      logger.error('Error getting meal:', error);
      throw error;
    }
  },

  // Create meal
  createMeal: async (mealData) => {
    try {
      const response = await apiService.post('/meals', mealData);
      return response; // Return full response, not response.data
    } catch (error) {
      logger.error('Error creating meal:', error);
      throw error;
    }
  },

  // Update meal
  updateMeal: async (mealId, updateData) => {
    try {
      const response = await apiService.put(`/meals/${mealId}`, updateData);
      return response.data;
    } catch (error) {
      logger.error('Error updating meal:', error);
      throw error;
    }
  },

  // Keep a meal somebody at home shares as your own; returns your meal.
  saveSharedMeal: async (mealId) => {
    try {
      const response = await apiService.post(`/meals/${mealId}/save`);
      return response.data;
    } catch (error) {
      logger.error('Error saving shared meal:', error);
      throw error;
    }
  },

  // Delete meal
  deleteMeal: async (mealId) => {
    try {
      const response = await apiService.delete(`/meals/${mealId}`);
      return response;
    } catch (error) {
      logger.error('Error deleting meal:', error);
      throw error;
    }
  },

  // Add meal to log — GraphQL `logMeal`, which returns the [FoodLog] it created
  // and stamps each with `notes: "Added from meal: <name>"`, the caption
  // FoodLogItem renders. Unlike the old REST route it lands on the correct UTC
  // day west of UTC. The `meal` object REST echoed back is gone; no caller read it.
  // `portion` is how much of it: 0.5 is half. Only sent when it isn't all.
  addMealToLog: async (mealId, logDate, mealType, portion = 1, options) => {
    try {
      const response = await apiService.post(`/meals/${mealId}/add-to-log`, {
        log_date: toApiDate(logDate),
        meal_type: mealType,
        ...(portion !== 1 ? { portion } : {})
      }, ...given(options));
      const logs = Array.isArray(response?.data) ? response.data : [];
      return {
        success: true,
        message: `Added ${logs.length} item${logs.length === 1 ? '' : 's'} to your ${mealType || 'log'}`,
        data: { logs, logsCreated: logs.length }
      };
    } catch (error) {
      logger.error('Error adding meal to log:', error);
      throw error;
    }
  },

  // ===== UTILITY FUNCTIONS =====

  // Calculate nutrition for a food item with servings
  calculateNutrition: (food, servings) => {
    const multiplier = parseFloat(servings) || 1;
    return {
      calories: Math.round(food.nutrition.calories_per_serving * multiplier),
      protein_grams: Math.round(food.nutrition.protein_grams * multiplier * 10) / 10,
      carbs_grams: Math.round(food.nutrition.carbs_grams * multiplier * 10) / 10,
      fat_grams: Math.round(food.nutrition.fat_grams * multiplier * 10) / 10,
      fiber_grams: Math.round(food.nutrition.fiber_grams * multiplier * 10) / 10,
      sugar_grams: Math.round(food.nutrition.sugar_grams * multiplier * 10) / 10,
      sodium_mg: Math.round(food.nutrition.sodium_mg * multiplier)
    };
  },

  // Format date for API
  formatDate: (date) => {
    if (typeof date === 'string') return date;
    return localDateString(date);
  },

  // Get meal type display name
  // "Snacks" as a name, like every other meal label (review C-5).
  getMealTypeName: (mealType) => mealLabel(mealType),

  // Get meal type icon
  getMealTypeIcon: (mealType) => {
    const icons = {
      breakfast: '🌅',
      lunch: '☀️',
      dinner: '🌙',
      snack: '🍎'
    };
    return icons[mealType] || '🍽️';
  }
};
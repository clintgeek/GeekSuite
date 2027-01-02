import axios from 'axios';
import cacheService from './cacheService.js';
import foodQualityService from './foodQualityService.js';
import logger from '../config/logger.js';
import { createBreaker } from '../lib/breakers.js';
import { readOpenFoodFactsProduct } from './openFoodFactsNutrition.js';

// One breaker per upstream, shared across every call site below (and, for
// 'openfoodfacts', with openFoodFactsService.js — same upstream, same
// circuit). See src/lib/breakers.js.
const usdaBreaker = createBreaker('usda', (task) => task());
const openFoodFactsBreaker = createBreaker('openfoodfacts', (task) => task());

/** Raise when a cached food would be wrong under the current transforms. */
const CACHE_VERSION = 'v2';

/** USDA's energy entries, best first: id, number. All are kcal but the last. */
const USDA_ENERGY = [
  [1008, '208'], // Energy
  [2047, '957'], // Energy (Atwater General Factors): Foundation foods
  [2048, '958'], // Energy (Atwater Specific Factors)
  [1062, '268'] // Energy, in kJ
];

/**
 * Calories per 100 g of a USDA food, or null when it states none. Two entries
 * are both named "Energy", one in kcal and one in kJ, so the name can't say
 * which is which.
 */
function usdaCalories(foodNutrients = []) {
  for (const [id, number] of USDA_ENERGY) {
    const entry = foodNutrients.find((n) => n.nutrientId === id || (n.nutrientId == null && String(n.nutrientNumber) === number));
    if (entry?.value == null || !Number.isFinite(Number(entry.value))) continue;
    const inKilojoules = entry.unitName ? /^kj$/i.test(entry.unitName) : id === 1062;
    return inKilojoules ? entry.value / 4.184 : Number(entry.value);
  }
  return null;
}

class FoodApiService {
  constructor() {
    this.usdaApiKey = process.env.USDA_API_KEY;
    this.openFoodFactsBaseUrl = 'https://world.openfoodfacts.org';
  }

    /**
   * Search for food items across multiple APIs
   * @param {string} query - Search query
   * @param {number} limit - Maximum number of results
   * @returns {Promise<Array>} Array of food items
   */
  async searchFoods(query, limit = 25) {
    try {
      // Normalize query for cache key (lowercase, trim)
      const normalizedQuery = query.toLowerCase().trim();
      const cacheKey = cacheService.key('food', 'search', CACHE_VERSION, normalizedQuery, limit);

      // Try cache first - 7 day TTL for food search results
      return cacheService.wrap(cacheKey, async () => {
        // Search across USDA and OpenFoodFacts APIs in parallel
        const [usdaResults, openFoodFactsResults] = await Promise.allSettled([
          this.searchUSDA(query, Math.ceil(limit / 2)),
          this.searchOpenFoodFacts(query, Math.ceil(limit / 2))
        ]);

        // Combine results from all APIs
        let allResults = [];

        if (usdaResults.status === 'fulfilled') {
          allResults = allResults.concat(usdaResults.value);
        }

        if (openFoodFactsResults.status === 'fulfilled') {
          allResults = allResults.concat(openFoodFactsResults.value);
        }

        // Process results using quality service
        const processedResults = foodQualityService.processResults(allResults, query);

        return processedResults.slice(0, limit);
      }, 7 * 24 * 3600); // 7 days

    } catch (error) {
      logger.error({ err: error }, 'Food search error');
      return [];
    }
  }

  /**
   * Search USDA Food Database
   */
  async searchUSDA(query, limit = 10) {
    if (!this.usdaApiKey) {
      return [];
    }

    try {
      const response = await usdaBreaker.fire(() => axios.get('https://api.nal.usda.gov/fdc/v1/foods/search', {
        params: {
          api_key: this.usdaApiKey,
          query: query,
          pageSize: limit,
          dataType: 'Foundation,SR Legacy,Survey %28FNDDS%29'
        },
        // MEASURED against the live API on 2027-01-01, and not what one would
        // guess. USDA's front door answers 400 to the whole list when the
        // parentheses arrive encoded once (`Survey%20%28FNDDS%29`) or raw, yet
        // 200 to `Survey%20%28FNDDS%29` alone, and 200 to the list when they
        // arrive encoded twice (`%2528FNDDS%2529`). The catch below turns a 400
        // into "no results", so the wrong form silently removes USDA from every
        // search. The value above is written encoded and the serializer encodes
        // it again: that is the form that answers. Whether that form still
        // includes the FNDDS foods was not measured (the test key ran out).
        // Do not "correct" this without asking the live API first.
        //
        // The serializer also encodes parentheses in the person's own search
        // words, which a raw `(` would otherwise get a 400 for.
        paramsSerializer: { encode: (value, strict) => strict(value).replace(/%2C/g, ',') },
        timeout: 10000
      }));

      if (!response.data || !response.data.foods) {
        return [];
      }

      return response.data.foods
        .filter(food => food.description && food.foodNutrients)
        .map(food => this.transformUSDAFood(food));

    } catch (error) {
      logger.error({ err: error }, 'USDA search error');
      return [];
    }
  }



  /**
   * Search OpenFoodFacts API
   */
  async searchOpenFoodFacts(query, limit = 10) {
    try {
      const response = await openFoodFactsBreaker.fire(() => axios.get(`${this.openFoodFactsBaseUrl}/cgi/search.pl`, {
        params: {
          search_terms: query,
          page_size: limit,
          json: 1
        },
        timeout: 10000
      }));

      if (!response.data || !response.data.products) {
        return [];
      }

      return response.data.products
        .filter(product => product.product_name && product.nutriments)
        .map(product => this.transformOpenFoodFactsProduct(product));

    } catch (error) {
      logger.error({ err: error }, 'OpenFoodFacts search error');
      return [];
    }
  }

  /**
   * Get food item by barcode
   */
  async getFoodByBarcode(barcode) {
    try {
      const cacheKey = cacheService.key('food', 'barcode', CACHE_VERSION, barcode);
      
      // Try cache first - 30 day TTL for barcode lookups (rarely change)
      return cacheService.wrap(cacheKey, async () => {
        // OpenFoodFacts is best for barcodes and it's free
        const openFoodFactsResult = await this.getOpenFoodFactsByBarcode(barcode);
        if (openFoodFactsResult) {
          return openFoodFactsResult;
        }

        return null;
      }, 30 * 24 * 3600); // 30 days

    } catch (error) {
      logger.error({ err: error }, 'Barcode lookup error');
      return null;
    }
  }

  /**
   * Get food by barcode from OpenFoodFacts
   */
  async getOpenFoodFactsByBarcode(barcode) {
    try {
      const response = await openFoodFactsBreaker.fire(() => axios.get(`${this.openFoodFactsBaseUrl}/api/v0/product/${barcode}`, {
        params: { json: 1 },
        timeout: 10000
      }));

      if (!response.data || response.data.status === 0) {
        return null;
      }

      return this.transformOpenFoodFactsProduct(response.data.product);

    } catch (error) {
      logger.error({ err: error }, 'OpenFoodFacts barcode lookup error');
      return null;
    }
  }



  /**
   * Transform USDA food to our format
   */
  transformUSDAFood(food) {
    const nutrients = {};
    if (food.foodNutrients) {
      food.foodNutrients.forEach(nutrient => {
        if (nutrient.nutrientName && nutrient.value) {
          nutrients[nutrient.nutrientName.toLowerCase()] = nutrient.value;
        }
      });
    }

    // Get serving size (default to 100g if not specified)
    const servingSize = food.servingSize || food.serving_size || 100;
    const servingUnit = food.servingUnit || food.serving_unit || 'g';

    // Calculate nutrition per actual serving (not per 100g)
    const servingRatio = servingSize / 100;
    const calories = usdaCalories(food.foodNutrients);

    return {
      id: `usda_${food.fdcId}`,
      name: food.description || 'Unknown Product',
      brand: food.brandOwner || food.brandName || '',
      barcode: food.gtinUpc || '',
      nutrition: {
        // null is "not known", as for OpenFoodFacts; a stated 0 (water) is 0.
        calories_per_serving: calories === null ? null : Math.round(calories * servingRatio),
        ...(calories === null ? { nutritionMissing: true } : {}),
        protein_grams: Math.round((nutrients['protein'] || 0) * servingRatio * 10) / 10,
        carbs_grams: Math.round((nutrients['carbohydrate, by difference'] || nutrients['carbohydrates'] || 0) * servingRatio * 10) / 10,
        fat_grams: Math.round((nutrients['total lipid (fat)'] || nutrients['fat'] || 0) * servingRatio * 10) / 10,
        fiber_grams: Math.round((nutrients['fiber, total dietary'] || nutrients['fiber'] || 0) * servingRatio * 10) / 10,
        sugar_grams: Math.round((nutrients['sugars, total including nlea'] || nutrients['sugar'] || 0) * servingRatio * 10) / 10,
        sodium_mg: Math.round((nutrients['sodium, na'] || nutrients['sodium'] || 0) * servingRatio * 10) / 10
      },
      serving: {
        size: servingSize,
        unit: servingUnit
      },
      source: 'usda',
      source_id: food.fdcId.toString(),
      dataType: food.dataType,
      publishedDate: food.publishedDate
    };
  }

  /**
   * Transform OpenFoodFacts product to our format
   */
  transformOpenFoodFactsProduct(product) {
    const nutriments = product.nutriments || {};

    // Log the product to see what serving data is available
    logger.debug({
      serving_size: product.serving_size,
      quantity: product.quantity,
      serving_unit: product.serving_unit,
      unit: product.unit,
      nutriments: nutriments
    }, 'OpenFoodFacts product serving data:');

    // Shared with unifiedFoodService's barcode path, so a product can't read
    // differently depending on how it was found.
    const { serving, nutrition } = readOpenFoodFactsProduct(product);

    return {
      id: `openfoodfacts_${product.code || product._id}`,
      name: product.product_name || product.generic_name || 'Unknown Product',
      brand: product.brands || product.brand_owner || '',
      barcode: product.code,
      nutrition,
      serving,
      source: 'openfoodfacts',
      source_id: product.code,
      image_url: product.image_front_url || product.image_url,
      ingredients: product.ingredients_text,
      allergens: product.allergens_tags,
      nutrition_grade: product.nutrition_grade_fr || product.nutrition_grade,
      nova_group: product.nova_group,
      ecoscore_grade: product.ecoscore_grade
    };
  }


}

export default new FoodApiService();
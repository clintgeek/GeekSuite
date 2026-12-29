import { useCallback, useEffect, useState } from 'react';
import { settingsService } from '../../services/settingsService.js';
import { bodyCompService } from '../../services/bodyCompService.js';

const safe = (fn) => Promise.resolve().then(fn);

/**
 * The saved calorie plan and the latest scan's BMR. The plan feeds the
 * plan-accuracy note and says whether the person eats keto (and their
 * net-carb limit); the scan BMR feeds the note's offer.
 */
export function usePlan() {
  const [nutritionGoal, setNutritionGoal] = useState(null);
  const [scanBmr, setScanBmr] = useState(null);

  const reload = useCallback(() => {
    safe(() => settingsService.getSettings()).then((resp) => {
      const d = resp?.data || resp;
      setNutritionGoal(d?.nutrition_goal || null);
    }).catch(() => {});
  }, []);

  useEffect(() => {
    reload();
    safe(() => bodyCompService.getSummary()).then((resp) => {
      const summary = resp?.data ?? resp;
      setScanBmr(summary?.bmr || null);
    }).catch(() => {});
  }, [reload]);

  // A removed plan keeps its numbers in the store with `enabled: false`. It is
  // no plan: its keto rows and net-carb limit go with it.
  const inForce = nutritionGoal && nutritionGoal.enabled !== false ? nutritionGoal : null;

  return {
    nutritionGoal: inForce,
    scanBmr,
    keto: inForce?.mode === 'keto',
    planMode: inForce?.mode || 'standard',
    netCarbLimit: inForce?.keto?.net_carb_limit_g ?? 20,
    reload,
  };
}

export default usePlan;

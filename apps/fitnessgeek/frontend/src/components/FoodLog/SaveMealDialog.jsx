import React, { useEffect, useState } from 'react';
import {
  Button,
  TextField,
  Box,
  Typography,
  Chip
} from '@mui/material';
import {
  Restaurant as FoodIcon
} from '@mui/icons-material';
import { useGeekDialogFullScreen } from '@geeksuite/ui';
import PremiumDialog from '../primitives/PremiumDialog.jsx';
import { thumbSaveProps } from '../BloodPressure/thumbSave.jsx';
import { fmt, mealWord } from '../../utils/plainWords.js';
import { fitnessGeekService } from '../../services/fitnessGeekService.js';

/** What the gateway takes: numbers and "not known", no Apollo `__typename`. */
const asInput = (nutrition) => Object.fromEntries(
  Object.entries(nutrition).filter(([key, value]) => key !== '__typename' && (value === null || typeof value === 'number'))
);

const SaveMealDialog = ({
  open,
  onClose,
  onSave,
  mealType,
  logs: givenLogs,
  loading = false
}) => {
  // A null row (or no list at all) is not a food: it used to throw on
  // `log.food_item` and take the page down with it.
  const logs = (Array.isArray(givenLogs) ? givenLogs : []).filter((log) => log && typeof log === 'object');
  const [mealName, setMealName] = useState('');
  // Each opening starts with an empty name: after a successful save the page
  // closes this without going through handleClose, and the last meal's name
  // was still in the box the next time.
  useEffect(() => { if (open) setMealName(''); }, [open]);
  // An entry logged before its food's number was corrected still shows the old
  // one on that day, but the meal will log the corrected one, so that is what
  // this adds up. Until it is known (or if it can't be), the entry's own.
  const [now, setNow] = useState({});
  const ids = logs.map((log) => log.id || log._id).filter(Boolean).join(',');
  useEffect(() => {
    setNow({});
    if (!open || !ids) return undefined;
    let cancelled = false;
    Promise.resolve()
      .then(() => fitnessGeekService.getNumbersNow(ids.split(',')))
      .then((numbers) => { if (!cancelled) setNow(numbers || {}); })
      .catch(() => { /* the entries' own numbers stand */ });
    return () => { cancelled = true; };
  }, [open, ids]);
  /** The entry's numbers, or null when it only has its food's. */
  const snapshotOf = (log) => now[log.id || log._id] || (log.nutrition && Object.keys(log.nutrition).length > 0 ? log.nutrition : null);
  // Save at the bottom on a phone, like Edit entry (UX review L9).
  const fullScreen = useGeekDialogFullScreen();

  // `log.food_item_id` is the gateway's populated FoodLog row — a flat
  // FitnessFood object with `id`, never `_id`. Without the `.id` read, a
  // logged item fell through to "no id".
  //
  // There used to be a fallback here that sent `food_item_payload` inside
  // `MealItemInput` for that case. The gateway's `MealItemInput` (see
  // `apps/basegeek/packages/api/src/graphql/fitnessgeek/typeDefs.js`) only
  // ever declared `food_item_id: ID!` / `servings: Float!` — no such field
  // exists to receive it, so graphql-js would reject the whole
  // `createFitnessMeal`/`updateFitnessMeal` call the moment that branch was
  // reached, losing every other item in the meal along with it. Today's
  // `addFoodLog` always resolves a real `food_item_id` via findOrCreate, so a
  // log row with no id should not exist — but if one ever does (stale data,
  // a soft-deleted catalog row), skip it and say so rather than sending a
  // field the gateway has no home for.
  const resolveFoodId = (log) => {
    const food = log.food_item || log.food_item_id || {};
    const rawId = log.food_item_id || food._id;
    return typeof rawId === 'object' ? (rawId?.id ?? rawId?._id) : rawId;
  };

  const unresolvedCount = logs.filter(log => !resolveFoodId(log)).length;

  const handleSave = () => {
    if (loading) return;
    if (mealName.trim() && logs.length > 0) {
      const food_items = logs
        .map(log => {
          const foodId = resolveFoodId(log);
          if (!foodId) return null;
          // The numbers go with it, so the meal logs what this dialog shows.
          // The gateway keeps them only where they differ from the food's.
          const nutrition = snapshotOf(log);
          return { food_item_id: foodId, servings: log.servings || 1, ...(nutrition ? { nutrition: asInput(nutrition) } : {}) };
        })
        .filter(Boolean);
      if (food_items.length === 0) return;
      const mealData = {
        name: mealName.trim(),
        meal_type: mealType,
        food_items
      };
      onSave(mealData);
    }
  };

  // The name is cleared when the dialog is closed on purpose, not while a
  // save is in flight: a failed save keeps what was typed.
  const handleClose = () => {
    if (loading) return;
    setMealName('');
    onClose();
  };

  // Calculate meal totals
  //
  // From the log's own per-serving snapshot (`log.nutrition`), which is what
  // the day's totals use. This used to read `food_item.nutrition`, which the
  // Food Log query never selects, so every preview said "0 cal".
  const mealTotals = logs.reduce(
    (totals, log) => {
      const { servings } = log;
      const nutrition = snapshotOf(log) || (log.food_item || log.food_item_id)?.nutrition;

      if (!nutrition) {
        return totals;
      }

      const servingsCount = typeof servings === 'string' ? parseFloat(servings) || 1 : (servings || 1);

      return {
        calories: totals.calories + ((nutrition.calories_per_serving || 0) * servingsCount),
        protein: totals.protein + ((nutrition.protein_grams || 0) * servingsCount),
        carbs: totals.carbs + ((nutrition.carbs_grams || 0) * servingsCount),
        fat: totals.fat + ((nutrition.fat_grams || 0) * servingsCount)
      };
    },
    { calories: 0, protein: 0, carbs: 0, fat: 0 }
  );

  return (
    <PremiumDialog
      open={open}
      onClose={handleClose}
      title={`Save ${mealWord(mealType)} as a meal`}
      icon={FoodIcon}
      maxWidth="sm"
      {...thumbSaveProps({
        fullScreen,
        save: (
          <Button
            onClick={handleSave}
            variant="contained"
            disabled={!mealName.trim() || loading || logs.length === 0 || unresolvedCount === logs.length}
          >
            {loading ? 'Saving…' : 'Save'}
          </Button>
        ),
        cancel: (
          <Button onClick={handleClose} disabled={loading}>
            Cancel
          </Button>
        ),
      })}
    >
        <Box
          component="form"
          onSubmit={(e) => { e.preventDefault(); handleSave(); }}
          // 4px theme unit: 8px clears the floating label under the header.
          sx={{ pt: 2 }}
        >
          <TextField
            autoFocus
            fullWidth
            label="Meal name"
            placeholder="For example, Taco night"
            value={mealName}
            onChange={(e) => setMealName(e.target.value)}
            inputProps={{ maxLength: 80, enterKeyHint: 'done' }}
            sx={{ mb: 5 }}
          />

          <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
            {logs.length === 0
              ? 'There is nothing in this meal to save yet.'
              : `This meal has ${logs.length} food${logs.length !== 1 ? 's' : ''}:`}
          </Typography>

          {unresolvedCount > 0 && (
            <Typography variant="body2" role="status" sx={{ mb: 2, color: 'text.primary', fontWeight: 600 }}>
              {unresolvedCount === 1
                ? '1 food can’t go in a saved meal — it isn’t in the food list.'
                : `${unresolvedCount} foods can’t go in a saved meal — they aren’t in the food list.`}
            </Typography>
          )}

          <Box sx={{ mb: 5 }}>
            {logs.map((log, index) => {
              const food_item = log.food_item || log.food_item_id;
              const servings = log.servings || 1;

              return (
                <Box
                  key={index}
                  sx={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 2,
                    minHeight: 44,
                    py: 1.5,
                    borderBottom: (t) => `1px solid ${t.palette.divider}`
                  }}
                >
                  <Typography sx={{ flex: 1, minWidth: 0, fontSize: '1rem', overflowWrap: 'anywhere' }}>
                    {food_item?.name || 'A food'}
                  </Typography>
                  <Chip
                    label={`${servings} serving${servings !== 1 ? 's' : ''}`}
                    size="small"
                    variant="tag"
                  />
                </Box>
              );
            })}
          </Box>

          <Typography variant="body2" fontWeight={600} sx={{ mb: 2 }}>
            Altogether
          </Typography>
          <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap' }}>
            <Chip label={`${fmt(mealTotals.calories)} cal`} size="small" variant="tag" />
            <Chip label={`Protein ${fmt(mealTotals.protein)}g`} size="small" variant="tag" />
            <Chip label={`Carbs ${fmt(mealTotals.carbs)}g`} size="small" variant="tag" />
            <Chip label={`Fat ${fmt(mealTotals.fat)}g`} size="small" variant="tag" />
          </Box>
        </Box>
    </PremiumDialog>
  );
};

export default SaveMealDialog;
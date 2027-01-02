import React, { useEffect, useState } from 'react';
import {
  Dialog, DialogTitle, DialogContent, DialogActions,
  Box, Typography, Button, IconButton, TextField, MenuItem,
  ToggleButtonGroup, ToggleButton
} from '@mui/material';
import { Remove as MinusIcon, Add as PlusIcon } from '@mui/icons-material';
import { useTheme } from '@mui/material/styles';
import { amountToServings } from '../../utils/recipeMath.js';
import { convertAmount, formatServing, usLogUnits } from '../../utils/units.js';
import { useBackToClose } from './useBackToClose.js';
import { bottomSheetProps } from './bottomSheet.js';
import { caloriesUnknown, displayName } from './entries.js';
import { cal, macroLine, mealLabel } from '../../utils/plainWords.js';

const MEAL_TYPES = ['breakfast', 'lunch', 'dinner', 'snack'];
const round = (v, p = 1) => Math.round((Number(v) || 0) * 10 ** p) / 10 ** p;
const STEP = { serving: 0.25, oz: 0.5, 'fl oz': 1, cup: 0.25 };
// What a person can be part-way through typing: "", "0", "0.", ".5", "1.25".
const PARTIAL_NUMBER = /^\d*[.,]?\d*$/;
const MAX_CALORIES = 10000;
const parseAmount = (raw) => Number.parseFloat(String(raw ?? '').replace(',', '.'));

/**
 * The second tap, for the adds that need one.
 *
 * Tapping a row logs it at the sensible default; this is where you go when the
 * default is wrong. It replaces `AddFoodModal` (446 lines, rendered behind a
 * `modalFood` state nothing ever set) with the two controls that actually get
 * used: how many, and which meal. "How many" can be servings or, when the
 * food has a weight or volume, oz / fl oz / cups.
 *
 * THE AMOUNT IS KEPT AS TYPED (REVIEW_2026-10 B11). It used to be parsed on
 * every keystroke, so the "0" of "0.5" parsed to nothing and blanked the
 * field — half a serving could not be typed — and an empty field then logged
 * one serving. Now the box holds exactly what was typed, the number is read
 * from it when it's used, and Log it waits for an amount above zero. It is a
 * text box with a decimal keypad rather than `type="number"`, because a
 * number input reports "" for a half-typed "0." and that is the same bug.
 *
 * A food with no calories on file is asked for them here, as the barcode
 * scanner does: Log it waits for a number, so it can't go in as 0.
 */
const ServingSheet = ({ open, food, defaultMealType = 'snack', editing = null, onClose, onConfirm }) => {
  const theme = useTheme();
  const [amount, setAmount] = useState('1');
  const [unit, setUnit] = useState('serving');
  const [mealType, setMealType] = useState(defaultMealType);
  const [calories, setCalories] = useState('');

  // EDITING (UX review 2026-11, B2): the food is already in the log this
  // sitting, so the sheet opens on what was logged, says "Change Egg", and
  // its button is Save — it changes that entry instead of adding another.
  const editingServings = editing ? Number(editing.servings) || 1 : null;

  useEffect(() => {
    if (!open) return;
    const requested = Number(food?.requestedQuantity);
    setAmount(String(editingServings ?? (requested > 0 ? requested : 1)));
    setUnit('serving');
    setMealType(defaultMealType);
    setCalories('');
  }, [open, food, defaultMealType, editingServings]);

  // Back closes this sheet, not the page (and not the add sheet under it).
  useBackToClose(Boolean(open && food), onClose);

  if (!food) return null;

  const asksCalories = caloriesUnknown(food);
  // A label may say 45.5: taken, and rounded like every other calorie here.
  const typedCalories = /^\d+([.,]\d+)?$/.test(calories.trim()) && Number(calories.trim().replace(',', '.')) <= MAX_CALORIES
    ? Math.round(Number(calories.trim().replace(',', '.')))
    : null;
  const { nutritionMissing: _, ...known } = food.nutrition || {};
  const nutrition = asksCalories ? { ...known, calories_per_serving: typedCalories } : (food.nutrition || {});
  const serving = {
    size: food.serving?.size ?? food.serving_size,
    unit: food.serving?.unit ?? food.serving_unit
  };
  const units = usLogUnits(serving);
  const servingText = formatServing(serving.size, serving.unit);
  const parsed = parseAmount(amount);
  const hasAmount = Number.isFinite(parsed) && parsed > 0;
  const servings = hasAmount ? (amountToServings(parsed, unit, serving) || 0) : 0;
  const canLog = hasAmount && servings > 0 && (!asksCalories || typedCalories !== null);
  const stepBy = STEP[unit] || 0.25;
  const step = (delta) => setAmount((prev) => {
    const current = parseAmount(prev);
    return String(Math.max(stepBy, round((Number.isFinite(current) ? current : 0) + delta, 2)));
  });
  const total = (key, places = 0) => round((nutrition[key] || 0) * servings, places);
  const switchUnit = (next) => {
    if (!next || next === unit) return;
    const converted = convertAmount(hasAmount ? parsed : 1, unit, next, serving);
    setAmount(String(converted ? round(converted, next === 'serving' ? 2 : 1) : 1));
    setUnit(next);
  };
  const amountLabel = unit === 'serving' ? 'Servings' : unit;

  return (
    // A bottom sheet on a phone, so Log it is under the thumb (bottomSheet.js).
    <Dialog open={open} onClose={onClose} maxWidth="xs" fullWidth data-testid="serving-sheet" {...bottomSheetProps}>
      <DialogTitle sx={{ pb: 0.5 }}>
        <Typography component="span" sx={{ display: 'block', fontSize: '1.0625rem', fontWeight: 700 }}>
          {`How much ${displayName(food.name)}?`}
        </Typography>
        {food.brand && (
          <Typography sx={{ fontSize: '0.8125rem', color: 'text.secondary' }}>{displayName(food.brand)}</Typography>
        )}
      </DialogTitle>

      <DialogContent>
        {/* An amount that was typed but doesn't fit this food's serving. */}
        {food.amountToConfirm && !editing && (
          <Typography data-testid="amount-to-confirm" sx={{ fontSize: '0.875rem', color: 'text.primary', mt: 1 }}>
            You typed {food.amountToConfirm}. {servingText && !/^servings?$/i.test(String(serving.unit).trim())
              ? `One serving of this is ${servingText}.`
              : 'This food doesn’t say how big a serving is.'}
          </Typography>
        )}
        {asksCalories && (
          <Box data-testid="needs-calories" sx={{ mt: 2, mb: 3 }}>
            <Typography sx={{ fontSize: '1rem', color: 'text.primary', mb: 3 }}>
              This one doesn’t list its calories. Type them here to log it.
            </Typography>
            <TextField
              fullWidth
              label="Calories per serving"
              value={calories}
              onChange={(e) => setCalories(e.target.value)}
              inputProps={{ inputMode: 'decimal', autoComplete: 'off' }}
              error={calories !== '' && typedCalories === null}
              helperText={calories !== '' && typedCalories === null
                ? 'Enter a number from 0 to 10,000.'
                : `For one serving${servingText ? ` (${servingText})` : ''}.`}
            />
          </Box>
        )}
        {units.length > 0 && (
          <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1.5, mt: 2 }}>
            <ToggleButtonGroup
              exclusive
              size="small"
              value={unit}
              onChange={(_, next) => switchUnit(next)}
              aria-label="Log by"
            >
              <ToggleButton value="serving" sx={{ px: 2 }}>Servings</ToggleButton>
              {units.map((u) => (
                <ToggleButton key={u} value={u} sx={{ px: 2 }}>{u}</ToggleButton>
              ))}
            </ToggleButtonGroup>
            {servingText && (
              <Typography sx={{ fontSize: '0.8125rem', color: 'text.secondary' }}>
                1 serving is about {servingText}
              </Typography>
            )}
          </Box>
        )}
        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 3, mt: 5, mb: 5 }}>
          <IconButton
            onClick={() => step(-stepBy)}
            disabled={!hasAmount || parsed <= stepBy}
            sx={{ width: 44, height: 44 }}
            aria-label={unit === 'serving' ? 'Fewer servings' : `Less (${unit})`}
          >
            <MinusIcon />
          </IconButton>
          <TextField
            value={amount}
            onChange={(e) => {
              const next = e.target.value.trim();
              if (PARTIAL_NUMBER.test(next)) setAmount(next);
            }}
            // Read on the way out: "0.50" becomes 0.5, "2." becomes 2. Left
            // empty (or 0) it stays that way, and Log it stays off.
            onBlur={() => { if (hasAmount) setAmount(String(round(parsed, 3))); }}
            inputProps={{
              inputMode: 'decimal',
              autoComplete: 'off',
              style: { textAlign: 'center', fontWeight: 700 }
            }}
            sx={{ width: 110 }}
            label={amountLabel}
          />
          <IconButton
            onClick={() => step(stepBy)}
            sx={{ width: 44, height: 44 }}
            aria-label={unit === 'serving' ? 'More servings' : `More (${unit})`}
          >
            <PlusIcon />
          </IconButton>
        </Box>

        <TextField
          select
          fullWidth
          label="Meal"
          value={mealType}
          onChange={(e) => setMealType(e.target.value)}
          sx={{ mb: 4 }}
        >
          {MEAL_TYPES.map((meal) => (
            <MenuItem key={meal} value={meal}>{mealLabel(meal)}</MenuItem>
          ))}
        </TextField>

        <Box
          sx={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'baseline',
            flexWrap: 'wrap',
            columnGap: 3,
            pt: 3,
            borderTop: `1px solid ${theme.palette.divider}`,
            fontFamily: "inherit"
          }}
        >
          <Typography sx={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{nutrition.calories_per_serving == null ? '' : cal(total('calories_per_serving'))}</Typography>
          <Typography sx={{ color: 'text.secondary', fontSize: '0.875rem' }}>
            {macroLine({ protein: total('protein_grams', 1), carbs: total('carbs_grams', 1), fat: total('fat_grams', 1) })}
          </Typography>
        </Box>
      </DialogContent>

      <DialogActions sx={{ px: 6, pb: 4, gap: 1 }}>
        <Button onClick={onClose} sx={{ color: 'text.secondary', minHeight: { xs: 52, sm: 44 } }}>Cancel</Button>
        <Button
          variant="contained"
          disabled={!canLog}
          // On a phone the action fills the rest of the row, under the thumb.
          sx={{ minHeight: { xs: 52, sm: 44 }, minWidth: 96, flex: { xs: 1, sm: 'none' }, fontWeight: 700, boxShadow: 'none' }}
          onClick={() => { if (canLog) onConfirm?.({ ...food, ...(asksCalories ? { nutrition } : {}), servings: round(servings, 3) }, mealType); }}
        >
          {editing ? 'Save' : 'Log it'}
        </Button>
      </DialogActions>
    </Dialog>
  );
};

export default ServingSheet;

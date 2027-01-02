import React, { useState, useEffect, useMemo } from 'react';
import {
  Alert,
  Button,
  TextField,
  Box,
  Typography,
  FormControl,
  InputLabel,
  Select,
  MenuItem,
  IconButton,
  Collapse,
  Link
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import NutritionInputs from './NutritionInputs.jsx';
import { useGeekDialogFullScreen } from '@geeksuite/ui';
import PremiumDialog from '../primitives/PremiumDialog.jsx';
import DateField from '../primitives/DateField.jsx';
import { thumbSaveProps } from '../BloodPressure/thumbSave.jsx';
import { rowDay } from '../../utils/experience.js';
import { fmt, mealLabel } from '../../utils/plainWords.js';
import { errorMessage } from '../../utils/errorMessage.js';
import { foodService } from '../../services/foodService.js';
import { forgetFavorites } from '../FoodSearch/useFavoriteFoods.js';
import UnifiedFoodSearch from '../FoodSearch/UnifiedFoodSearch.jsx';
import SignInButton, { isSignedOutMessage } from '../FoodSearch/SignInButton.jsx';
import { describeFailure, isSentence } from '../FoodSearch/composerText.js';
import { newIdempotencyKey } from '../FoodSearch/idempotency.js';
import {
  DeleteOutline as RemoveIcon,
  Star as StarIcon,
  StarBorder as StarBorderIcon,
  ExpandMore as ExpandIcon,
  Remove as MinusIcon,
  Add as PlusIcon
} from '@mui/icons-material';
import { caloriesUnknown, displayName, portionChoices } from '../FoodSearch/entries.js';
import { changedWords, entryCal, reviewOf } from './estimateWords.js';
import { personalNote } from './entryNote.js';
import RememberNumber from './RememberNumber.jsx';

const PARTIAL_NUMBER = /^\d*[.,]?\d*$/;
const toNumber = (raw) => Number.parseFloat(String(raw ?? '').replace(',', '.'));
const round = (v, p = 1) => Math.round((Number(v) || 0) * 10 ** p) / 10 ** p;
const MAX_CALORIES = 10000;
const MACROS = ['protein_grams', 'carbs_grams', 'fat_grams'];
// These have no override of their own; they go out as `nutrition`.
const TRACE = ['fiber_grams', 'sugar_grams', 'sodium_mg'];
const NO_NUTRITION = { calories_per_serving: 0, protein_grams: 0, carbs_grams: 0, fat_grams: 0 };
const SERVING_STEP = 0.25;
// The schema's limits. Saved outside them, an entry fails when its day is copied.
const MIN_SERVINGS = 0.1;
const MAX_SERVINGS = 100;
const MEAL_TYPES = ['breakfast', 'lunch', 'dinner', 'snack'];
const REAL_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Per serving at `per` calories: a bigger plate has more of everything in it. */
function nutritionAt(base, per) {
  const was = Number(base.calories_per_serving) || 0;
  const factor = was > 0 ? per / was : 1;
  return Object.fromEntries(Object.entries(base).map(([key, value]) => {
    if (key === 'calories_per_serving') return [key, round(per, 2)];
    // null is "not known", and more of it is still not known.
    return [key, typeof value === 'number' && factor !== 1 ? round(value * factor) : value];
  }));
}

/**
 * The one editor for a logged entry, whether it was opened from its row on
 * Today or from "Change" on what was just added. There were two (this and a
 * "Fix" sheet), each with half of it: the row's could not say "it was
 * something else", the sheet's could not say "two servings" or "yesterday".
 *
 * Top to bottom, most likely first: what it is and what it comes to (kept
 * live, so nothing has to explain that servings change calories); Smaller /
 * Bigger, servings, calories, which are three ways to the same number; "It
 * was something else" beside Remove; and "Wrong meal or day, and more",
 * closed, for everything done once in a while.
 *
 * WHAT GOES OUT is only what changed. Calories are the gateway's per-serving
 * overrides (CONTRACTS C3), and everything else in the food moves with them,
 * unless a number was typed for it. Changing the calories asks "Use this
 * number next time too": ticked for a number typed over an estimate or over
 * the per-serving number, since those mean the number was wrong; not for a
 * size, or a total on any other food, which may just be a bigger plate.
 *
 * SOMETHING ELSE: say it again, or tap a food in the list that appears as you
 * type. It goes out as `onSave(id, { instead: { text, key } | { food } })`,
 * and a rejection is said here with the words still in the box.
 *
 * @param {object} props.log a row of the day's log. `range` (a described
 *   food's low and high) sets the two sizes when it is there. Without a
 *   `notes` key the note isn't known here, and isn't offered.
 */
const EditLogDialog = ({
  open,
  onClose,
  onSave,
  log,
  loading = false,
  onRemove
}) => {
  const fullScreen = useGeekDialogFullScreen();
  const [servings, setServings] = useState('1');
  const [mealType, setMealType] = useState('dinner');
  const [notes, setNotes] = useState('');
  const [day, setDay] = useState('');
  // The whole entry's calories, as typed.
  const [totalCalories, setTotalCalories] = useState('');
  // Which number the person last set: the entry's total ('total', or 'size'
  // when Smaller / Bigger set it), the per-serving calories in the disclosure
  // ('serving'), or neither yet (null), when no calories go out at all.
  const [calorieSource, setCalorieSource] = useState(null);
  // null until she says; see `keep` below.
  const [remember, setRemember] = useState(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [nutrition, setNutrition] = useState(NO_NUTRITION);
  // The macros she typed; the rest follow the calories.
  const [typed, setTyped] = useState({});
  // "It was something else".
  const [instead, setInstead] = useState(false);
  const [actually, setActually] = useState('');
  const [attempt, setAttempt] = useState(null);
  const [replacing, setReplacing] = useState(false);
  const [error, setError] = useState(null);
  // null = not known yet (or couldn't be read): the button waits.
  const [favorite, setFavorite] = useState(null);
  const [favoriteBusy, setFavoriteBusy] = useState(false);
  const [favoriteError, setFavoriteError] = useState(false);

  const food = log?.food_item || log?.food_item_id;
  const name = displayName(food?.name || 'this entry');
  const foodId = food && typeof food === 'object' ? (food._id || food.id) : null;
  const busy = loading || replacing;

  useEffect(() => {
    setFavorite(null);
    setFavoriteError(false);
    if (!open || !foodId) return undefined;
    let cancelled = false;
    Promise.resolve()
      .then(() => foodService.getFavorites())
      .then((favorites) => {
        if (cancelled) return;
        const list = Array.isArray(favorites) ? favorites : (favorites?.data || []);
        setFavorite(list.some((f) => String(f?._id || f?.id) === String(foodId)));
      })
      .catch(() => { /* unknown: the button stays off */ });
    return () => { cancelled = true; };
  }, [open, foodId]);

  const toggleFavorite = async () => {
    if (favorite === null || favoriteBusy || !foodId) return;
    const next = !favorite;
    setFavorite(next);
    setFavoriteBusy(true);
    setFavoriteError(false);
    try {
      if (next) await foodService.addFavorite(foodId);
      else await foodService.removeFavorite(foodId);
      // The add sheet's Favorites chips are cached; they are wrong now.
      forgetFavorites();
    } catch {
      setFavorite(!next);
      setFavoriteError(true);
    } finally {
      setFavoriteBusy(false);
    }
  };

  const initialNutrition = useMemo(() => (
    (log?.nutrition && Object.keys(log.nutrition).length > 0 ? log.nutrition : null) || food?.nutrition || NO_NUTRITION
  ), [log, food]);
  const initialServings = Number(log?.servings) > 0 ? Number(log.servings) : 1;
  const initialPer = Number(initialNutrition.calories_per_serving) || 0;
  const initialDay = rowDay(log) || '';
  const initialMeal = log?.meal_type || 'dinner';
  const initialNotes = personalNote(log?.notes);
  // The entry's total at its own number, for this many servings.
  const totalFor = (n) => Math.round(initialPer * n);

  useEffect(() => {
    if (!log) return;
    setServings(String(initialServings));
    setMealType(initialMeal);
    setNotes(initialNotes);
    setNutrition(initialNutrition);
    setTyped({});
    setDay(initialDay);
    setTotalCalories(String(totalFor(initialServings)));
    setCalorieSource(null);
    setRemember(null);
    setInstead(false);
    setActually('');
    setAttempt(null);
    setError(null);
    // Closed, unless what it hides is something she must see: a note she
    // wrote, or a day that is missing (Save waits for one).
    setDetailOpen(Boolean(initialNotes) || !REAL_DAY.test(initialDay));
  }, [log]); // eslint-disable-line react-hooks/exhaustive-deps -- reset only when a different entry opens

  const servingsCount = toNumber(servings);
  const servingsOk = (servingsCount >= MIN_SERVINGS && servingsCount <= MAX_SERVINGS)
    // An older entry may be outside them; its meal or day can still be changed.
    || (servingsCount > 0 && servingsCount === initialServings);
  const typedTotal = toNumber(totalCalories);
  const totalOk = Number.isFinite(typedTotal) && typedTotal >= 0 && typedTotal <= MAX_CALORIES * (servingsOk ? servingsCount : 1);
  const perServingOk = Number(nutrition.calories_per_serving) >= 0 && Number(nutrition.calories_per_serving) <= MAX_CALORIES;
  const caloriesOk = calorieSource === 'serving' ? perServingOk : totalOk;
  const canSave = Boolean(log) && !busy && servingsOk && caloriesOk && REAL_DAY.test(day);

  const changed = (key) => (nutrition[key] ?? null) !== (initialNutrition[key] ?? null)
    && round(nutrition[key], 2) !== round(initialNutrition[key], 2);
  // Per serving, or null when she hasn't changed it (`changeTotal` holds a
  // typed total against the one on screen: 167 for half of 333 is no change).
  const newCalories = (() => {
    if (!servingsOk || !caloriesOk || calorieSource === null) return null;
    if (calorieSource === 'serving') return changed('calories_per_serving') ? Math.max(0, round(nutrition.calories_per_serving, 2)) : null;
    return round(typedTotal / servingsCount, 2);
  })();
  const keep = remember ?? (calorieSource === 'serving' || (calorieSource === 'total' && Boolean(log?.estimated)));

  const patch = {};
  if (servingsOk && servingsCount !== initialServings) patch.servings = servingsCount;
  if (mealType !== initialMeal) patch.meal_type = mealType;
  if (notes.trim() !== initialNotes) patch.notes = notes.trim();
  if (day !== initialDay) patch.log_date = day;
  if (newCalories != null) {
    patch.calories = newCalories;
    if (keep) patch.remember = true;
    const trace = TRACE.filter((key) => typeof nutrition[key] === 'number' && changed(key));
    if (trace.length) patch.nutrition = { ...initialNutrition, ...Object.fromEntries(trace.map((key) => [key, nutrition[key]])) };
  }
  for (const key of MACROS) {
    if (changed(key)) patch[key] = Math.max(0, round(nutrition[key], 2));
  }

  const handleSave = () => {
    if (!canSave) return;
    if (Object.keys(patch).length === 0) onClose();
    else onSave(log._id || log.id, patch);
  };

  const setPerServing = (per) => setNutrition({ ...nutritionAt(initialNutrition, per), ...typed });

  // The total is the entry's, so more servings means a bigger total — the
  // same food, more of it — unless she then types her own number.
  const changeServings = (next) => {
    const prev = toNumber(servings);
    const n = toNumber(next);
    if (n > 0) {
      if (calorieSource === null) setTotalCalories(String(totalFor(n)));
      else if (calorieSource === 'serving') setTotalCalories(String(Math.round((Number(nutrition.calories_per_serving) || 0) * n)));
      else if (totalOk && prev > 0) setTotalCalories(String(Math.round((typedTotal / prev) * n)));
    }
    setServings(next);
  };

  /** − / +: a quarter serving at a time, never below a quarter or above the most there can be. */
  const stepServings = (delta) => {
    changeServings(String(Math.min(MAX_SERVINGS, Math.max(SERVING_STEP, round((Number.isFinite(servingsCount) ? servingsCount : 0) + delta, 2)))));
  };

  const changeTotal = (next, source = 'total') => {
    setTotalCalories(next);
    const t = toNumber(next);
    // Back at the number it had: nothing was changed.
    const same = servingsOk && t === totalFor(servingsCount);
    setCalorieSource(same ? null : source);
    if (Number.isFinite(t) && servingsOk) setPerServing(same ? initialPer : t / servingsCount);
  };

  // The sizes are of what was logged, whatever is in the boxes now.
  const logged = totalFor(servingsOk ? servingsCount : initialServings);
  const choices = portionChoices({ calories: logged, range: servingsCount === initialServings ? log?.range : null });
  const sizes = logged > 0 ? [
    { key: 'smaller', word: 'Smaller', value: choices.smaller },
    { key: 'bigger', word: 'Bigger', value: choices.bigger }
  ] : [];

  const setNutritionField = (field, value) => {
    const v = parseFloat(value);
    const next = Number.isFinite(v) ? v : 0;
    if (field === 'calories_per_serving') {
      setCalorieSource('serving');
      if (servingsOk) setTotalCalories(String(Math.round(next * servingsCount)));
    } else {
      setTyped((prev) => ({ ...prev, [field]: next }));
    }
    setNutrition((prev) => ({ ...prev, [field]: next }));
  };

  const replaceWith = async (what) => {
    if (busy) return;
    setReplacing(true);
    setError(null);
    try {
      await onSave(log._id || log.id, { instead: what });
    } catch (err) {
      if (err?.spent) setAttempt(null);
      setError(err?.plain || (what.text ? describeFailure(err).message : errorMessage(err, 'Couldn’t change that. Try again.')));
    } finally {
      setReplacing(false);
    }
  };
  const sayInstead = () => {
    const text = actually.trim();
    if (!text) return;
    // A retry of the same words keeps its key (C2); new words, a new key.
    const key = attempt?.text === text ? attempt.key : newIdempotencyKey();
    setAttempt({ text, key });
    replaceWith({ text, key });
  };

  const review = log?.estimated ? (log.reviewed || reviewOf(log)) : null;
  const total = totalOk ? Math.round(typedTotal) : totalFor(initialServings);
  const outline = (t) => t.palette.outline || t.palette.divider;
  const stepButton = { width: 48, height: 48, flexShrink: 0, border: (t) => `1px solid ${outline(t)}` };
  const link = { minHeight: 44, display: 'inline-flex', alignItems: 'center', fontSize: '1rem', fontWeight: 700 };

  const sizeButton = (chosen) => ({
    flex: '1 1 0',
    minHeight: 56,
    flexDirection: 'column',
    lineHeight: 1.25,
    fontSize: '1rem',
    fontWeight: 700,
    color: 'text.primary',
    borderWidth: 1.5,
    borderColor: chosen ? 'primary.main' : outline,
    // Hover and focus must not look like "chosen": only `chosen` paints it.
    '&, &:hover, &:focus': {
      borderWidth: 1.5,
      bgcolor: (t) => (chosen ? alpha(t.palette.primary.main, t.palette.mode === 'dark' ? 0.2 : 0.1) : 'transparent')
    }
  });

  const amounts = (
    <>
      {sizes.length > 0 && (
        <Box role="group" aria-label="How big was it?" sx={{ display: 'flex', gap: 2, mb: 4 }}>
          {sizes.map((size) => {
            const chosen = calorieSource === 'size' && typedTotal === size.value;
            return (
              <Button
                key={size.key}
                variant="outlined"
                aria-pressed={chosen}
                aria-label={`${size.word}, about ${fmt(size.value)} calories`}
                data-testid={`edit-size-${size.key}`}
                disabled={busy}
                // Tapped again, it goes back to what was logged.
                onClick={() => (chosen ? changeTotal(String(logged)) : changeTotal(String(size.value), 'size'))}
                sx={sizeButton(chosen)}
              >
                {size.word}
                <Box component="span" sx={{ fontSize: '0.9375rem', fontWeight: 600, color: 'text.secondary', fontVariantNumeric: 'tabular-nums' }}>
                  ~{fmt(size.value)}
                </Box>
              </Button>
            );
          })}
        </Box>
      )}

      <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, mb: 4 }}>
        <IconButton
          onClick={() => stepServings(-SERVING_STEP)}
          disabled={busy || !servingsOk || servingsCount <= SERVING_STEP}
          aria-label="Fewer servings"
          sx={stepButton}
        >
          <MinusIcon />
        </IconButton>
        <TextField
          label="Servings"
          value={servings}
          onChange={(e) => {
            const next = e.target.value.trim();
            if (PARTIAL_NUMBER.test(next)) changeServings(next);
          }}
          error={servings !== '' && !servingsOk}
          helperText={servings !== '' && !servingsOk ? `Servings can be from ${MIN_SERVINGS} to ${MAX_SERVINGS}.` : undefined}
          disabled={busy}
          inputProps={{ inputMode: 'decimal', autoComplete: 'off', style: { textAlign: 'center', fontWeight: 700 } }}
          sx={{ flex: 1, minWidth: 0 }}
        />
        <IconButton onClick={() => stepServings(SERVING_STEP)} disabled={busy || servingsCount >= MAX_SERVINGS} aria-label="More servings" sx={stepButton}>
          <PlusIcon />
        </IconButton>
      </Box>

      <TextField
        fullWidth
        label="Calories"
        value={totalCalories}
        onChange={(e) => {
          const next = e.target.value.trim();
          if (PARTIAL_NUMBER.test(next)) changeTotal(next);
        }}
        disabled={busy}
        error={totalCalories !== '' && !caloriesOk}
        helperText={totalCalories !== '' && !caloriesOk ? 'That looks too high. Check the number.' : 'Or type the total, if you know it.'}
        inputProps={{ inputMode: 'decimal', autoComplete: 'off' }}
      />
      {newCalories != null && <RememberNumber checked={keep} onChange={setRemember} disabled={busy} sx={{ mt: 1 }} />}
    </>
  );

  const more = (
    <Box id="edit-log-detail" sx={{ mt: 3 }}>
      <FormControl fullWidth sx={{ mb: 4 }}>
        <InputLabel id="edit-log-meal-label">Meal</InputLabel>
        <Select labelId="edit-log-meal-label" value={mealType} label="Meal" onChange={(e) => setMealType(e.target.value)}>
          {MEAL_TYPES.map((meal) => <MenuItem key={meal} value={meal}>{mealLabel(meal)}</MenuItem>)}
        </Select>
      </FormControl>

      <DateField label="Day" value={day} onChange={setDay} fullWidth size="medium" sx={{ mb: foodId ? 2 : 4 }} />

      {foodId && (
        <Box sx={{ mx: -2, mb: 3 }}>
          <Button
            color="inherit"
            data-testid="edit-log-favorite"
            startIcon={favorite ? <StarIcon sx={{ color: 'warning.main' }} /> : <StarBorderIcon />}
            onClick={toggleFavorite}
            disabled={busy || favoriteBusy || favorite === null}
            aria-pressed={Boolean(favorite)}
            sx={{ minHeight: 44, px: 2, fontWeight: 600 }}
          >
            {favorite ? 'In your favorites' : 'Add to favorites'}
          </Button>
          {favoriteError && (
            <Typography role="alert" sx={{ mx: 2, fontSize: '0.9375rem', color: 'error.main' }}>
              Couldn’t change that just now. Try again.
            </Typography>
          )}
        </Box>
      )}

      {'notes' in (log || {}) && (
        <TextField
          fullWidth
          label="Notes (optional)"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          multiline
          minRows={1}
          maxRows={4}
          placeholder="Anything to remember about this food…"
          sx={{ mb: 4 }}
        />
      )}

      {/* PER-SERVING numbers, and each label says so: plain "Calories" here
          would read as the total, which is the box above. */}
      <NutritionInputs values={nutrition} onChange={setNutritionField} qualifier=" (per serving)" />
    </Box>
  );

  return (
    <PremiumDialog
      open={open}
      onClose={() => { if (!replacing) onClose(); }}
      title="Change this"
      maxWidth="sm"
      {...thumbSaveProps({
        fullScreen,
        save: instead ? (
          <Button onClick={sayInstead} variant="contained" disabled={!actually.trim() || busy}>
            {replacing ? 'Working it out…' : 'Log this instead'}
          </Button>
        ) : (
          <Button onClick={handleSave} variant="contained" disabled={!canSave}>
            {loading ? 'Saving…' : 'Save'}
          </Button>
        ),
        cancel: (
          <Button onClick={onClose} disabled={busy}>
            Cancel
          </Button>
        ),
      })}
    >
      {log && (
        <Box data-testid="entry-editor">
          <Box sx={{ mb: 4 }}>
            <Typography component="h3" sx={{ m: 0, fontSize: '1.25rem', fontWeight: 700, lineHeight: 1.3, overflowWrap: 'anywhere' }}>
              {name}
            </Typography>
            {food?.brand && (
              <Typography sx={{ fontSize: '0.9375rem', color: 'text.secondary', overflowWrap: 'anywhere' }}>
                {displayName(food.brand)}
              </Typography>
            )}
            <Typography data-testid="edit-log-total" sx={{ fontSize: '1.0625rem', fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
              {entryCal(total, Boolean(log.estimated) && newCalories == null)}
            </Typography>
            {review && (
              <Typography data-testid="edit-log-reviewed" sx={{ fontSize: '0.9375rem', color: 'text.secondary' }}>
                {changedWords(review)}
              </Typography>
            )}
          </Box>

          {instead ? (
            <>
              <TextField
                fullWidth
                autoFocus
                label="It was actually…"
                placeholder="e.g. a small bowl of tomato soup"
                helperText="It takes this one’s place."
                value={actually}
                onChange={(e) => { setActually(e.target.value); setError(null); }}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); sayInstead(); } }}
                disabled={busy}
                inputProps={{ enterKeyHint: 'send', autoComplete: 'off' }}
              />
              {actually.trim() && (
                <UnifiedFoodSearch
                  query={actually}
                  sentence={isSentence(actually)}
                  describeAvailable
                  busy={busy}
                  dense
                  onPick={(picked) => (caloriesUnknown(picked)
                    ? setError('That one doesn’t list its calories. Tap Log this instead and I’ll work them out, or pick another.')
                    : replaceWith({ food: picked }))}
                />
              )}
              <Link component="button" type="button" underline="hover" disabled={busy} onClick={() => { setInstead(false); setError(null); }} sx={{ ...link, mt: 2 }}>
                Back to the amount
              </Link>
            </>
          ) : (
            <>
              {amounts}
              {/* The two ways out of a wrong entry, in sight as it opens. Remove
                  has an Undo, so it doesn't ask; it is up here, away from Save. */}
              <Box data-testid="edit-log-actions" sx={{ mt: 2, display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', columnGap: 4 }}>
                <Link component="button" type="button" underline="hover" disabled={busy} onClick={() => { setInstead(true); setError(null); }} sx={link}>
                  It was something else
                </Link>
                {onRemove && (
                  <Button
                    color="error"
                    startIcon={<RemoveIcon />}
                    onClick={() => onRemove(log._id || log.id)}
                    disabled={busy}
                    aria-label={`Remove ${name}`}
                    sx={{ minWidth: 44, minHeight: 44, ml: 'auto', mr: -2, px: 2, fontWeight: 600 }}
                  >
                    Remove
                  </Button>
                )}
              </Box>
              <Button
                onClick={() => setDetailOpen((o) => !o)}
                aria-expanded={detailOpen}
                aria-controls="edit-log-detail"
                endIcon={<ExpandIcon sx={{ transform: detailOpen ? 'rotate(180deg)' : 'none', transition: 'transform 150ms' }} />}
                sx={{ mt: 1, minHeight: 44, px: 0, fontWeight: 700, justifyContent: 'flex-start' }}
              >
                Wrong meal or day, and more
              </Button>
              <Collapse in={detailOpen} unmountOnExit>{more}</Collapse>
            </>
          )}

          {error && (
            <Alert
              severity="warning"
              action={isSignedOutMessage(error) ? <SignInButton /> : undefined}
              sx={{ mt: 3, borderRadius: '12px', fontSize: '1rem', color: 'text.primary', alignItems: 'center' }}
            >
              {error}
            </Alert>
          )}
        </Box>
      )}
    </PremiumDialog>
  );
};

export default EditLogDialog;

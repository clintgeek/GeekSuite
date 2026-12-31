import React, { useState } from 'react';
import { Box, Button, FormControl, IconButton, InputLabel, MenuItem, Select, Typography } from '@mui/material';
import { Add as PlusIcon, DeleteOutline as RemoveIcon, Remove as MinusIcon } from '@mui/icons-material';
import { useGeekDialogFullScreen } from '@geeksuite/ui';
import PremiumDialog from '../primitives/PremiumDialog.jsx';
import DateField from '../primitives/DateField.jsx';
import { thumbSaveProps } from '../BloodPressure/thumbSave.jsx';
import { displayName } from '../FoodSearch/entries.js';
import { MEAL_ORDER } from '../../theme/theme.jsx';
import { mealLabel } from '../../utils/plainWords.js';
import { errorMessage } from '../../utils/errorMessage.js';

const STEP = 0.25;
const round = (n) => Math.round(n * 100) / 100;

/**
 * An entry still on the phone (offline/foodQueue.js): how much, which meal,
 * which day, or take it off. What is chosen here is what gets sent. The rest
 * of Edit (the calories, a note, "It was something else") is about a row the
 * server has, and comes with it.
 *
 * Words that nobody has worked out yet have no amount to change; neither does
 * a copy of somebody else's meal.
 *
 * @param {object} props.entry foodQueue's: `{ id, op, date, mealType, servings, words, rows }`
 */
export default function WaitingEntryDialog({ entry, onClose, onSave, onRemove }) {
  const fullScreen = useGeekDialogFullScreen();
  const [servings, setServings] = useState(entry.servings);
  const [mealType, setMealType] = useState(entry.mealType);
  const [date, setDate] = useState(entry.date);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const name = entry.words || entry.name || displayName(entry.rows[0]?.food_item_id?.name || 'This food');
  const hasAmount = entry.op === 'addFood' || entry.op === 'logMeal';
  const double = round(servings + 1);
  const patch = {
    ...(servings !== entry.servings ? { servings } : {}),
    ...(mealType !== entry.mealType ? { meal_type: mealType } : {}),
    ...(date !== entry.date ? { log_date: date } : {}),
  };
  const act = async (fn) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(errorMessage(err, 'Couldn’t change that. Try again.'));
      setBusy(false);
    }
  };
  const save = () => (Object.keys(patch).length ? act(() => onSave(patch)) : onClose());
  const stepButton = { width: 48, height: 48, flexShrink: 0, border: (t) => `1px solid ${t.palette.outline || t.palette.divider}` };

  return (
    <PremiumDialog
      open
      onClose={busy ? undefined : onClose}
      title={name}
      maxWidth="xs"
      {...thumbSaveProps({
        fullScreen,
        save: <Button variant="contained" onClick={save} disabled={busy || !date}>Save</Button>,
        cancel: <Button onClick={onClose} disabled={busy}>Cancel</Button>,
      })}
    >
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 4, pt: 1 }}>
        <Typography sx={{ fontSize: '0.9375rem', lineHeight: 1.45, color: 'text.secondary' }}>
          This hasn’t been sent yet. It’s kept on this phone and goes by itself when you’re back online.
          {entry.words ? ' I’ll work out the calories then.' : ''}
        </Typography>
        {hasAmount && (
          <Box>
            <Typography id="waiting-amount" sx={{ mb: 2, fontSize: '0.9375rem', fontWeight: 600 }}>
              {entry.op === 'logMeal' ? 'How much of the meal' : 'Servings'}
            </Typography>
            <Box role="group" aria-labelledby="waiting-amount" sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
              <IconButton aria-label="Less" sx={stepButton} disabled={busy || servings <= STEP} onClick={() => setServings((n) => Math.max(STEP, round(n - STEP)))}>
                <MinusIcon />
              </IconButton>
              <Typography aria-live="polite" sx={{ minWidth: 48, textAlign: 'center', fontSize: '1.125rem', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                {servings}
              </Typography>
              <IconButton aria-label="More" sx={stepButton} disabled={busy} onClick={() => setServings((n) => round(n + STEP))}>
                <PlusIcon />
              </IconButton>
              <Button variant="outlined" disabled={busy} onClick={() => setServings(double)} sx={{ minHeight: 48, ml: 'auto', fontWeight: 700 }}>
                Make it {double}
              </Button>
            </Box>
          </Box>
        )}
        <FormControl size="small" fullWidth>
          <InputLabel id="waiting-meal-label">Meal</InputLabel>
          <Select labelId="waiting-meal-label" label="Meal" value={mealType} disabled={busy} onChange={(e) => setMealType(e.target.value)}>
            {MEAL_ORDER.map((type) => <MenuItem key={type} value={type}>{mealLabel(type)}</MenuItem>)}
          </Select>
        </FormControl>
        <DateField label="Day" value={date} onChange={setDate} fullWidth />
        {error && <Typography role="alert" sx={{ fontSize: '0.9375rem', color: 'error.main' }}>{error}</Typography>}
        <Button color="error" startIcon={<RemoveIcon aria-hidden />} disabled={busy} onClick={() => act(onRemove)} sx={{ minHeight: 48, alignSelf: 'flex-start', fontWeight: 700 }}>
          Remove
        </Button>
      </Box>
    </PremiumDialog>
  );
}

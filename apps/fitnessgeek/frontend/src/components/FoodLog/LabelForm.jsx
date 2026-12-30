import React, { useState } from 'react';
import { Alert, Box, Button, Collapse, InputAdornment, MenuItem, TextField, Typography } from '@mui/material';
import { ExpandMore as ExpandIcon } from '@mui/icons-material';
import { fmt } from '../../utils/plainWords.js';
import {
  CALORIES, MORE_NUTRIENTS, NUTRIENTS, formFromLabel, isComplete, isPartialNumber, payloadFromForm, problemsIn, typedNumber,
} from './labelForm.js';

const UNREAD = 'Couldn’t read this';
const FITTED = new Set([CALORIES.key, ...NUTRIENTS.map(({ key }) => key)]);

/**
 * What a nutrition label says, to check and correct before it is saved.
 *
 * `food` is what the photo gave; null means it is being typed from the label
 * instead, and then nothing is marked as unread.
 *
 * @param {boolean} props.saved the food is saved and only the logging failed:
 *   its numbers are fixed now, and only the servings can still change.
 */
const LabelForm = ({ food, hint, warnings = [], busy, saved, problem, taken, onAdd, onUseTaken, onRetake }) => {
  const [form, setForm] = useState(() => formFromLabel(food, hint));
  const [servings, setServings] = useState('1');
  const [more, setMore] = useState(false);
  // The note about calories is about the numbers as read; once one of them has
  // been changed it may no longer be true.
  const [checked, setChecked] = useState(false);

  const locked = busy || saved;
  const bad = problemsIn(form, servings);
  const ready = isComplete(form, servings) && !busy;
  const description = food?.serving?.description;

  const set = (key, value) => {
    setForm((was) => ({ ...was, [key]: value }));
    if (FITTED.has(key)) setChecked(true);
  };
  const setNumber = (key) => (e) => {
    const next = e.target.value.trim();
    if (isPartialNumber(next)) set(key, next);
  };

  /** Under a box: what's wrong with it, or that the photo didn't show it. */
  const note = (key, empty = form[key] === '') => {
    if (bad.has(key)) return 'Check this number.';
    return food && empty ? UNREAD : undefined;
  };
  const unreadLook = (key) => (note(key) === UNREAD
    ? { '& .MuiOutlinedInput-notchedOutline': { borderColor: 'warning.main', borderWidth: 2 } }
    : undefined);

  const numberField = ({ key, label, unit }, props = {}) => (
    <TextField
      key={key}
      label={label}
      value={form[key]}
      onChange={setNumber(key)}
      disabled={locked}
      error={bad.has(key)}
      helperText={note(key)}
      fullWidth
      inputProps={{ inputMode: 'decimal', autoComplete: 'off' }}
      // Always above the box: an empty "Sodium" ran into its own "mg".
      InputLabelProps={{ shrink: true }}
      InputProps={unit ? { endAdornment: <InputAdornment position="end">{unit}</InputAdornment> } : undefined}
      sx={unreadLook(key)}
      {...props}
    />
  );
  const grid = { display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', columnGap: 2, rowGap: 4, alignItems: 'start' };

  const count = typedNumber(servings);
  const calories = typedNumber(form[CALORIES.key]);
  const saturated = food?.nutrition?.saturated_fat_grams;
  const add = (withoutBarcode = false) => onAdd(payloadFromForm(form, description), count, { withoutBarcode });

  return (
    <Box
      component="form"
      data-testid="label-form"
      noValidate
      onSubmit={(e) => { e.preventDefault(); if (ready && !taken) add(); }}
      sx={{ p: 4, display: 'flex', flexDirection: 'column', gap: 4 }}
    >
      <Typography role="status" sx={{ fontWeight: 700, fontSize: '1.125rem' }}>
        {food ? 'Is this what the label says?' : 'Type what the label says'}
      </Typography>

      {!checked && warnings.map((warning) => (
        <Alert key={warning.code} severity="warning">{warning.message}</Alert>
      ))}

      <TextField
        label="Name"
        value={form.name}
        onChange={(e) => set('name', e.target.value)}
        disabled={locked}
        fullWidth
        helperText={food && !form.name.trim() ? `${UNREAD}. What is it?` : undefined}
        inputProps={{ maxLength: 200, autoComplete: 'off' }}
        sx={food && !form.name.trim() ? { '& .MuiOutlinedInput-notchedOutline': { borderColor: 'warning.main', borderWidth: 2 } } : undefined}
      />

      {numberField(CALORIES, {
        inputProps: { inputMode: 'decimal', autoComplete: 'off', style: { fontSize: '1.75rem', fontWeight: 700 } },
      })}

      <Box sx={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 96px', columnGap: 2, alignItems: 'start' }}>
        <TextField
          label="One serving is"
          value={form.amount}
          onChange={setNumber('amount')}
          disabled={locked}
          error={bad.has('amount')}
          InputLabelProps={{ shrink: true }}
          helperText={[note('amount'), description && `The label says ${description}`].filter(Boolean).join('. ') || undefined}
          fullWidth
          inputProps={{ inputMode: 'decimal', autoComplete: 'off' }}
          sx={unreadLook('amount')}
        />
        <TextField
          select
          label="Unit"
          value={form.unit}
          onChange={(e) => set('unit', e.target.value)}
          disabled={locked}
          fullWidth
        >
          <MenuItem value="g">g</MenuItem>
          <MenuItem value="ml">ml</MenuItem>
        </TextField>
      </Box>

      <Box sx={grid}>{NUTRIENTS.map((n) => numberField(n))}</Box>

      <Box>
        <Button
          onClick={() => setMore((was) => !was)}
          aria-expanded={more}
          endIcon={<ExpandIcon sx={{ transform: more ? 'rotate(180deg)' : 'none' }} />}
          sx={{ minHeight: 44, px: 2, mx: -2 }}
        >
          More
        </Button>
        <Collapse in={more} unmountOnExit>
          <Box sx={{ pt: 3, display: 'flex', flexDirection: 'column', gap: 4 }}>
            <Box sx={grid}>{MORE_NUTRIENTS.map((n) => numberField(n))}</Box>
            {typeof saturated === 'number' && (
              <Typography variant="body2" sx={{ color: 'text.secondary' }}>
                Saturated fat: {saturated} g. FitnessGeek doesn’t keep track of this one.
              </Typography>
            )}
            <TextField
              label="Brand (optional)"
              value={form.brand}
              onChange={(e) => set('brand', e.target.value)}
              disabled={locked}
              fullWidth
              inputProps={{ maxLength: 100, autoComplete: 'off' }}
            />
          </Box>
        </Collapse>
      </Box>

      <TextField
        label="How many servings did you have?"
        value={servings}
        onChange={(e) => { const next = e.target.value.trim(); if (isPartialNumber(next)) setServings(next); }}
        disabled={busy}
        error={bad.has('servings')}
        helperText={bad.has('servings')
          ? 'Enter a number from 0.1 to 100.'
          : count !== 1 && calories !== null && !bad.has(CALORIES.key) ? `${fmt(calories * count)} calories in all` : undefined}
        fullWidth
        inputProps={{ inputMode: 'decimal', autoComplete: 'off', enterKeyHint: 'done' }}
      />

      {problem && <Alert severity="error">{problem}</Alert>}

      {taken ? (
        <>
          <Alert severity="info">{taken.message}</Alert>
          {taken.food && (
            <Button variant="contained" fullWidth disabled={busy || bad.has('servings')} onClick={() => onUseTaken(count)} sx={{ minHeight: 48 }}>
              Use {taken.food.name}
            </Button>
          )}
          <Button variant={taken.food ? 'outlined' : 'contained'} fullWidth disabled={!ready} onClick={() => add(true)} sx={{ minHeight: 48 }}>
            Save mine without the barcode
          </Button>
        </>
      ) : (
        <Button type="submit" variant="contained" fullWidth disabled={!ready} sx={{ minHeight: 48 }}>
          {busy ? 'Adding…' : 'Add it'}
        </Button>
      )}
      {!saved && (
        <Button onClick={onRetake} disabled={busy} fullWidth sx={{ minHeight: 44 }}>
          {food ? 'Take the photo again' : 'Take a photo of the label'}
        </Button>
      )}
    </Box>
  );
};

export default LabelForm;

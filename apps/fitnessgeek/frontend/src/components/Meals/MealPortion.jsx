import React, { useState } from 'react';
import { Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, TextField, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import { useBackToClose } from '../FoodSearch/useBackToClose.js';
import { bottomSheetProps } from '../FoodSearch/bottomSheet.js';
import { displayName } from '../FoodSearch/entries.js';
import { cal } from '../../utils/plainWords.js';

/** How much of a saved meal: the four that get said, and a box for the rest. */
const PORTIONS = [[1, 'All of it'], [0.5, 'Half'], [0.25, 'A quarter'], [2, 'Double']];
const PARTIAL_NUMBER = /^\d*[.,]?\d*$/;

/** The typed or tapped amount as a number, or null when it isn't one. */
export const portionOf = (text) => {
  const n = Number.parseFloat(String(text ?? '').replace(',', '.'));
  return Number.isFinite(n) && n > 0 && n <= 20 ? n : null;
};

/** "half", "a quarter", "1.5 of it"; nothing for all of it. */
export const portionWords = (portion) => {
  if (!portion || portion === 1) return '';
  const said = PORTIONS.find(([n]) => n === portion)?.[1];
  return said ? said.toLowerCase() : `×${portion}`;
};

/**
 * @param {string} props.value the amount as typed; "1" is all of it
 * @param {number} [props.calories] what all of it comes to
 */
export function PortionPicker({ value, onChange, onPreset, calories = 0, disabled = false }) {
  const portion = portionOf(value);
  return (
    <Box>
      <Typography id="meal-portion" sx={{ fontSize: '1rem', fontWeight: 700, mb: 2 }}>How much of it?</Typography>
      <Box role="group" aria-labelledby="meal-portion" sx={{ display: 'flex', flexWrap: 'wrap', gap: 2 }}>
        {PORTIONS.map(([n, words]) => (
          <Chip
            key={n}
            label={words}
            onClick={() => (onPreset ? onPreset(n) : onChange(String(n)))}
            aria-pressed={onPreset ? undefined : portion === n}
            variant="outlined"
            disabled={disabled}
            sx={{
              height: 44,
              borderRadius: 999,
              fontWeight: 700,
              fontSize: '0.9375rem',
              borderWidth: 1.5,
              borderColor: (t) => t.palette.outline || t.palette.divider,
              color: 'text.primary',
              '& .MuiChip-label': { px: 1.75 },
              ...(portion === n ? {
                bgcolor: (t) => alpha(t.palette.primary.main, t.palette.mode === 'dark' ? 0.2 : 0.1),
                borderColor: 'primary.main',
                '&&:hover, &&:focus': { bgcolor: (t) => alpha(t.palette.primary.main, t.palette.mode === 'dark' ? 0.28 : 0.16) },
              } : {}),
            }}
          />
        ))}
      </Box>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 3, mt: 4 }}>
        <TextField
          label="Or a number"
          value={value}
          onChange={(e) => {
            const next = e.target.value.trim();
            if (PARTIAL_NUMBER.test(next)) onChange(next);
          }}
          error={value !== '' && portion === null}
          disabled={disabled}
          inputProps={{ inputMode: 'decimal', autoComplete: 'off' }}
          sx={{ width: 128 }}
        />
        <Typography data-testid="portion-total" sx={{ fontSize: '1rem', fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
          {portion && calories > 0 ? cal(Math.round(calories * portion)) : '1 is all of it'}
        </Typography>
      </Box>
    </Box>
  );
}

/**
 * The same question on its own: for a saved meal already added this sitting
 * (change it, then Save), or one about to be (`logs`: tapping an amount logs
 * it, and only a typed number needs the button).
 */
export default function MealPortionSheet({ name, calories, portion = 1, logs = false, onClose, onConfirm }) {
  const [value, setValue] = useState(logs ? '' : String(portion));
  const chosen = portionOf(value);
  useBackToClose(true, onClose);
  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth data-testid="meal-portion-sheet" {...bottomSheetProps}>
      <DialogTitle sx={{ pb: 2, fontSize: '1.0625rem', fontWeight: 700, overflowWrap: 'anywhere' }}>{displayName(name)}</DialogTitle>
      <DialogContent>
        {logs && <Typography sx={{ fontSize: '0.875rem', color: 'text.secondary', mb: 2 }}>Tap an amount to log it.</Typography>}
        <PortionPicker value={value} onChange={setValue} onPreset={logs ? onConfirm : undefined} calories={calories} />
      </DialogContent>
      <DialogActions sx={{ px: 6, pb: 4, gap: 1 }}>
        <Button onClick={onClose} sx={{ color: 'text.secondary', minHeight: { xs: 52, sm: 44 } }}>Cancel</Button>
        <Button
          variant="contained"
          disabled={!chosen}
          onClick={() => onConfirm(chosen)}
          sx={{ minHeight: { xs: 52, sm: 44 }, minWidth: 96, flex: { xs: 1, sm: 'none' }, fontWeight: 700, boxShadow: 'none' }}
        >
          {logs ? 'Log it' : 'Save'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

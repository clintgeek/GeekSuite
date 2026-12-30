import React from 'react';
import { Box, ButtonBase, Typography } from '@mui/material';
import { useTheme } from '@mui/material/styles';
import { Check as CheckIcon } from '@mui/icons-material';

/**
 * One tick for a time of day's medication, on its meal card: "Morning
 * medication", with the names under it in small text. Ticking it ticks every
 * medication in `row` (hooks/useMedsToday.js). A real checkbox to a screen
 * reader.
 *
 * Quiet on purpose: smaller and lighter than a food row, no calories, and it
 * lines up with the food names, so it never reads as food.
 *
 * `unknown`: the day's ticks could not be read. No box is drawn (an empty one
 * would say "not taken"); the row says so, and a tap reads them again.
 */
export default function MedSlotRow({ row, onToggle, saving = false, error = null, unknown = false, onRetry }) {
  const theme = useTheme();
  const blue = theme.palette.primary.main;
  const { checked } = row;

  const rowSx = {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'flex-start',
    gap: 2,
    width: '100%',
    minHeight: 44,
    py: 1,
    textAlign: 'left',
    borderRadius: '8px',
    '&:focus-visible': { outline: `3px solid ${blue}`, outlineOffset: 2 },
    '@media (hover: hover)': { '&:hover': { bgcolor: theme.palette.action.hover } },
  };
  const labelSx = { fontSize: '0.875rem', fontWeight: 500, lineHeight: 1.3 };
  const namesSx = { fontSize: '0.75rem', lineHeight: 1.35, color: 'text.secondary', overflowWrap: 'anywhere' };

  if (unknown) {
    return (
      <ButtonBase onClick={onRetry} data-testid={`med-slot-${row.slot}`} data-unknown="true" sx={rowSx}>
        {/* The same 28px column the meal's picture sits in. */}
        <Box aria-hidden sx={{ width: 28, flexShrink: 0, textAlign: 'center', color: 'text.secondary', fontWeight: 700 }}>?</Box>
        <Box sx={{ minWidth: 0 }}>
          <Typography sx={{ ...labelSx, color: 'text.primary' }}>{row.label}</Typography>
          <Typography sx={namesSx}>Couldn’t check if this is ticked. Tap to try again.</Typography>
        </Box>
      </ButtonBase>
    );
  }

  return (
    <>
      <ButtonBase
        role="checkbox"
        aria-checked={checked}
        aria-busy={saving}
        aria-label={`${row.label}: ${row.names}`}
        onClick={() => onToggle?.(row.slot)}
        data-testid={`med-slot-${row.slot}`}
        sx={rowSx}
      >
        <Box aria-hidden sx={{ width: 28, flexShrink: 0, display: 'grid', placeItems: 'center' }}>
          <Box
            sx={{
              width: 20,
              height: 20,
              borderRadius: '6px',
              display: 'grid',
              placeItems: 'center',
              bgcolor: checked ? blue : 'transparent',
              color: theme.palette.primary.contrastText,
              border: `2px solid ${checked ? blue : theme.palette.text.secondary}`,
            }}
          >
            {checked && <CheckIcon sx={{ fontSize: 16 }} />}
          </Box>
        </Box>
        <Box sx={{ minWidth: 0 }}>
          <Typography sx={{ ...labelSx, color: checked ? 'text.secondary' : 'text.primary' }}>{row.label}</Typography>
          <Typography sx={namesSx}>{row.names}</Typography>
        </Box>
      </ButtonBase>
      {error && (
        <Typography role="alert" data-testid={`med-slot-error-${row.slot}`} sx={{ pl: 9, pb: 1, fontSize: '0.8125rem', color: 'error.main' }}>
          {error}
        </Typography>
      )}
    </>
  );
}

import React from 'react';
import { Box, ButtonBase, Typography } from '@mui/material';
import { useTheme } from '@mui/material/styles';
import { ChevronRight as ChevronIcon, Schedule as ClockIcon } from '@mui/icons-material';
import { amountLabel, caloriesOf } from './amount.js';
import { entryCal } from './estimateWords.js';

/** "Waiting to send": still on this phone (offline/foodQueue.js). */
export const WaitingMark = ({ sx }) => (
  <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 1, fontSize: '0.8125rem', fontWeight: 500, lineHeight: 1.35, color: 'text.secondary', whiteSpace: 'nowrap', ...sx }}>
    <ClockIcon aria-hidden sx={{ fontSize: 14 }} />
    Waiting to send
  </Box>
);

/**
 * One logged food, as a row in its meal (DOCS/ONE_APP_PLAN.md §1.5): the
 * name, the amount when it isn't one serving ("×2", "6 oz"), and what it
 * came to. The whole row is one button that opens Edit, which is where
 * servings, the meal, the day, the nutrition and Remove live — so there is
 * no star, pencil or trash to aim at, and nothing to swipe.
 *
 * Food logged with no signal says "Waiting to send" under its name. Words
 * nobody has worked out yet have no calories: "—", never 0.
 */
const FoodLogItem = ({ log, onEdit, saysWaiting = true }) => {
  const theme = useTheme();
  const food = log?.food_item || log?.food_item_id;
  if (!food) return null;

  // "about 450 cal" when we guessed it; plain when nothing says so.
  const calories = log.described ? '—' : entryCal(caloriesOf(log), log.estimated);
  const amount = amountLabel(log);

  return (
    <ButtonBase
      onClick={() => onEdit?.(log)}
      aria-label={`Edit ${food.name}${amount ? `, ${amount}` : ''}, ${log.described ? 'calories not known yet' : calories}${log.waiting ? ', waiting to send' : ''}`}
      data-testid="food-log-row"
      sx={{
        width: '100%',
        display: 'flex',
        alignItems: 'center',
        gap: 2,
        minHeight: 48,
        py: 1.5,
        textAlign: 'left',
        borderRadius: '10px',
        '&:focus-visible': { outline: `3px solid ${theme.palette.primary.main}`, outlineOffset: -3 },
        '@media (hover: hover)': { '&:hover': { backgroundColor: theme.palette.action.hover } },
      }}
    >
      <Typography
        component="span"
        sx={{ flex: 1, minWidth: 0, fontSize: '1rem', color: 'text.primary', lineHeight: 1.35, overflowWrap: 'anywhere' }}
      >
        {food.name}
        {amount && (
          <Box component="span" sx={{ color: 'text.secondary', ml: 1.5, whiteSpace: 'nowrap' }}>
            {amount}
          </Box>
        )}
        {log.waiting && saysWaiting && <WaitingMark sx={{ display: 'flex', mt: 0.5 }} />}
      </Typography>
      <Typography component="span" sx={{ fontSize: '0.9375rem', color: 'text.secondary', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
        {calories}
      </Typography>
      <ChevronIcon aria-hidden sx={{ fontSize: 20, color: 'text.secondary', flexShrink: 0, mr: -1 }} />
    </ButtonBase>
  );
};

export default FoodLogItem;

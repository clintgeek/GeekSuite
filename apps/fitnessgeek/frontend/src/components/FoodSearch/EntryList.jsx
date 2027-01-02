import React from 'react';
import { Box, Button, Typography } from '@mui/material';
import { withAmount } from './entries.js';
import { mealLabel } from '../../utils/plainWords.js';
import { entryCal, changedWords } from '../FoodLog/estimateWords.js';
import { TWO_LINES } from './clamp.js';

/**
 * What was just logged, one row per entry: the name with its calories under
 * it, and Change.
 * Shared by the composer's result card (Simple) and the "Just added" strip
 * on a meal card (Full), so the two can't drift apart.
 *
 * The name carries its amount when it isn't one ("Egg ×2", L4). `showMeal`
 * names each row's meal, for a sentence whose entries landed in different
 * meals (L6): one header naming one meal was wrong for the rest.
 */
export default function EntryList({ items = [], onFix, busy = false, showMeal = false }) {
  return (
    <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0, display: 'flex', flexDirection: 'column', gap: 0.5 }}>
      {items.map((item) => (
        <Box
          component="li"
          key={item.logId || item.name}
          data-testid="entry-row"
          sx={{ display: 'flex', alignItems: 'center', gap: 2, minHeight: 56, py: 0.5 }}
        >
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography title={item.name} sx={{ fontSize: '1.0625rem', fontWeight: 700, color: 'text.primary', lineHeight: 1.3, ...TWO_LINES }}>
              {withAmount(item.name, item.servings)}
            </Typography>
            {/* Under the name, not beside it: three things on one line left a
                phone 100px for the name, and "Chicken soup, 1 bowl" broke in two. */}
            <Typography data-testid="entry-cal" sx={{ fontSize: '1rem', color: 'text.secondary', lineHeight: 1.35 }}>
              {entryCal(item.calories, item.estimated)}
            </Typography>
            {showMeal && item.mealType && (
              <Typography data-testid="entry-meal" sx={{ fontSize: '0.9375rem', color: 'text.secondary', lineHeight: 1.3 }}>
                {mealLabel(item.mealType)}
              </Typography>
            )}
            {item.reviewed && (
              <Typography role="status" data-testid="entry-reviewed" sx={{ fontSize: '0.9375rem', color: 'text.secondary', lineHeight: 1.3 }}>
                {changedWords(item.reviewed)}
              </Typography>
            )}
            {item.veryLarge && (
              <Typography data-testid="entry-very-large" sx={{ fontSize: '0.9375rem', color: 'text.secondary', lineHeight: 1.3 }}>
                That is a lot for one entry. Is it right?
              </Typography>
            )}
          </Box>
          {onFix && item.logId && (
            <Button
              variant="outlined"
              onClick={() => onFix(item)}
              disabled={busy}
              aria-label={`Change ${item.name}`}
              sx={{ minHeight: 44, minWidth: 64, px: 2, fontWeight: 700, fontSize: '0.9375rem', flexShrink: 0 }}
            >
              Change
            </Button>
          )}
        </Box>
      ))}
    </Box>
  );
}

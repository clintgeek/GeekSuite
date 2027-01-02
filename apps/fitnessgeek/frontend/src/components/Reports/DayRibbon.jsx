import React from 'react';
import { Box, Typography } from '@mui/material';
import { useTheme, alpha } from '@mui/material/styles';
import { LabelPanel } from '../primitives';
import { dayKind, inBand } from './foodDays.js';

/**
 * DayRibbon — horizontal-scroll ribbon of day cards for Reports.
 *
 * Each day is a small card: the day and date, the calories, protein, carbs
 * and fat as three small labelled numbers (never "P 165 · C 141 · F 70 g":
 * initials are a code a new person has to crack) and, when there's a target
 * and the day landed on it, "On target". No other day is graded: "340 over",
 * "300 under" and an amber dot made a week of report cards, and the calories
 * are already on the card.
 *
 * Newest day first. The ribbon used to start scrolled to its right-hand end,
 * which on a phone left the first visible card cut in half at the left edge
 * (C10). Newest-first needs no scroll on open, so the card you see first is
 * whole, and the cut at the right is the hint that there's more.
 */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const formatDate = (dateStr) => {
  if (!dateStr) return { dayOfWeek: '', date: '' };
  // Parse YYYY-MM-DD as a local date (avoid timezone shift)
  const [y, m, d] = dateStr.split('-').map(Number);
  const date = new Date(y, (m || 1) - 1, d || 1);
  return { dayOfWeek: WEEKDAYS[date.getDay()], date: `${MONTHS[date.getMonth()]} ${date.getDate()}` };
};

const commas = (n) => Math.round(Number(n) || 0).toLocaleString('en-US');

const grams = (day, k) => Math.round(Number(day?.[k]) || 0);
const MACROS = [['protein', 'Protein'], ['carbs', 'Carbs'], ['fat', 'Fat']];

/** "165 g protein · 141 g carbs · 70 g fat": the day's macros as a sentence
 * (what a screen reader hears for the three small columns). */
export function macroLine(day) {
  return MACROS.map(([k, name]) => `${grams(day, k)} g ${name.toLowerCase()}`).join(' · ');
}

// A day the averages leave out says why it stands apart.
const NOT_GRADED = { today: 'So far today', short: 'Part of a day' };

const DayCard = ({ day, target, today }) => {
  const theme = useTheme();
  const ink = theme.palette.text.primary;
  const muted = theme.palette.text.secondary;

  const { dayOfWeek, date } = formatDate(day.date);
  const calories = Math.round(day.calories || 0);
  const status = target ? NOT_GRADED[dayKind(day, today)] || (inBand(calories, target) ? 'On target' : null) : null;

  return (
    <Box
      component="li"
      data-testid="day-card"
      sx={{
        listStyle: 'none',
        position: 'relative',
        // Wide enough for the three macro columns, and stretching to fill
        // the row when there are only a few days, so a desktop has no empty
        // third of a card row.
        flex: { xs: '0 0 172px', sm: '1 0 176px' },
        maxWidth: { sm: 240 },
        borderRadius: '12px',
        backgroundColor: theme.palette.background.paper,
        border: `1px solid ${theme.palette.divider}`,
        // 12px: the suite's spacing unit is 4px.
        p: 3,
      }}
    >
      <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 1.5, mb: 2 }}>
        <Typography sx={{ fontSize: '1rem', fontWeight: 700, color: ink, lineHeight: 1 }}>
          {dayOfWeek}
        </Typography>
        <Typography sx={{ fontVariantNumeric: 'tabular-nums', fontSize: '0.75rem', fontWeight: 600, color: muted }}>
          {date}
        </Typography>
      </Box>

      <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 1, mb: 2.5 }}>
        <Typography
          component="span"
          sx={{ fontVariantNumeric: 'tabular-nums', fontSize: '1.75rem', fontWeight: 700, lineHeight: 1, letterSpacing: '-0.02em', color: ink }}
        >
          {commas(calories)}
        </Typography>
        <Typography component="span" sx={{ fontSize: '0.75rem', fontWeight: 700, color: muted }}>
          cal
        </Typography>
      </Box>

      {/* Three small columns: the number over its name. */}
      <Box
        data-testid="day-macros"
        role="group"
        aria-label={macroLine(day)}
        sx={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', columnGap: 2 }}
      >
        {MACROS.map(([k, name]) => (
          <Box key={k} aria-hidden sx={{ minWidth: 0 }}>
            <Typography sx={{ fontVariantNumeric: 'tabular-nums', fontSize: '0.875rem', fontWeight: 600, color: ink, lineHeight: 1.3 }}>
              {`${grams(day, k)}g`}
            </Typography>
            <Typography sx={{ fontSize: '0.75rem', color: muted, lineHeight: 1.3 }}>
              {name}
            </Typography>
          </Box>
        ))}
      </Box>

      {status && (
        <Typography
          component="span"
          data-testid="day-status"
          sx={{
            display: 'block',
            mt: 2.5,
            fontSize: '0.8125rem',
            fontWeight: 600,
            lineHeight: 1.4,
            color: ink,
            whiteSpace: 'nowrap',
          }}
        >
          {status}
        </Typography>
      )}
    </Box>
  );
};

/** `targetFor(ymd)`: that day's own calorie target, or null. */
const DayRibbon = ({ daily = [], targetFor, today, rangeLabel }) => {
  const theme = useTheme();

  if (!daily || daily.length === 0) {
    return (
      <LabelPanel title="Each day">
        <Typography sx={{ color: 'text.secondary', fontSize: '0.875rem' }}>
          Nothing logged in these days yet. Log a meal on Today and it shows here.
        </Typography>
      </LabelPanel>
    );
  }

  const newestFirst = [...daily].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));

  return (
    <LabelPanel
      title={`Each day (${daily.length} logged)`}
      // The dates sit on the title's own row where there is room. As a line
      // of their own under it they were orphaned at the far right of a
      // desktop card; on a phone they pushed the title into "Each day (5 /
      // logged)", so there they take the line under it.
      action={rangeLabel ? (
        <Typography
          component="span"
          data-testid="day-ribbon-range"
          sx={{ display: { xs: 'none', sm: 'inline' }, color: 'text.secondary', fontSize: '0.875rem', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}
        >
          {rangeLabel}
        </Typography>
      ) : undefined}
    >
      {rangeLabel && (
        <Typography
          aria-hidden
          sx={{ display: { xs: 'block', sm: 'none' }, color: 'text.secondary', fontSize: '0.9375rem', fontVariantNumeric: 'tabular-nums', mt: -1, mb: 2 }}
        >
          {rangeLabel}
        </Typography>
      )}
      <Box
        component="ul"
        // A horizontally scrolling strip must be reachable by keyboard, or its
        // off-screen days are unreachable without a pointer (axe
        // scrollable-region-focusable; first checked 2026-09-23).
        tabIndex={0}
        aria-label="Each day, newest first, scrolls sideways"
        sx={{
          '&:focus-visible': { outline: `2px solid ${theme.palette.primary.main}`, outlineOffset: 2 },
          display: 'flex',
          gap: 3,
          m: 0,
          pt: 0,
          pb: 2,
          px: 0,
          overflowX: 'auto',
          overflowY: 'hidden',
          scrollSnapType: 'x proximity',
          '&::-webkit-scrollbar': { height: 6 },
          '&::-webkit-scrollbar-thumb': {
            background: alpha(theme.palette.text.primary, 0.3),
            borderRadius: 999,
          },
          '& > *': { scrollSnapAlign: 'start' },
        }}
      >
        {newestFirst.map((day) => (
          <DayCard key={day.date} day={day} target={targetFor?.(day.date)} today={today} />
        ))}
      </Box>
    </LabelPanel>
  );
};

export default DayRibbon;

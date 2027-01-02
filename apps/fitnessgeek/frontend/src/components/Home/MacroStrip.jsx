import React from 'react';
import { Box, Typography } from '@mui/material';
import { useTheme } from '@mui/material/styles';
import { FactColumnHead, FactRow, LabelBar } from '../primitives';
import NetCarbMeter from '../Dashboard/NetCarbMeter.jsx';
import { macroColors } from '../../theme/theme.jsx';

/**
 * The day's budget rows, behind Today's "Macros and details": for each of
 * calories, protein, carbs and fat, a
 * line of words — **Protein** 113 g of 156 ……… 72% — over a thin bar in that
 * macro's own colour. Past the target nothing is added: no "over" tag, no
 * percent above 100, a full bar in the same colour. "99 g of 78" says it.
 * Protein / carbs / fat, or fat / protein / net carbs in keto.
 *
 * `calories` ({ current, goal }) adds the "Eaten 1,680 cal" row first, in the
 * app's blue. `head` adds the "% of daily target" column heading.
 */
const fmt = (n) => Math.round(Number(n) || 0).toLocaleString('en-US');
// Nothing to say past 100: the amount beside it already does.
const percentOf = (cur, goal) => {
  if (!(goal > 0)) return '—';
  const pct = Math.round((cur / goal) * 100);
  return pct > 100 ? null : `${pct}%`;
};
const barValue = (cur, goal) => (goal > 0 ? Math.min(100, (cur / goal) * 100) : 0);

function BudgetRow({ label, current = 0, goal = 0, unit = 'g', note, testid, color }) {
  const cur = Math.round(current);
  const tgt = Math.round(goal);
  return (
    <Box>
      <FactRow
        first
        sx={{ py: 0, pb: 0.5 }}
        name={label}
        amount={`${fmt(cur)} ${unit}`}
        of={unit === 'g' && tgt > 0 ? `of ${fmt(tgt)}` : null}
        percent={percentOf(cur, tgt)}
      />
      <LabelBar
        segments={[{ value: barValue(cur, tgt), color }]}
        label={tgt > 0 ? `${label}: ${fmt(cur)} of ${fmt(tgt)} ${unit}` : `${label}: ${fmt(cur)} ${unit}`}
        height={6}
        sx={{ my: 0, mt: 1 }}
      />
      {/* Where the target came from, on a line of its own: beside the
          numbers it broke mid-phrase on a phone ("from your body / scans"). */}
      {note && (
        <Typography data-testid={testid} sx={{ fontSize: '0.875rem', color: 'text.secondary', lineHeight: 1.4, mt: 1.5 }}>
          Target {note}
        </Typography>
      )}
    </Box>
  );
}

export default function MacroStrip({ protein, carbs, fat, calories = null, mode = 'standard', netCarbsConsumed = 0, netCarbLimit = 20, proteinNote = null, head = true }) {
  const theme = useTheme();
  const colours = macroColors(theme.palette.mode);
  const rows = mode === 'keto'
    ? [
      { label: 'Fat', ...fat, color: colours.fat },
      { label: 'Protein', ...protein, note: proteinNote, testid: 'macro-note-protein', color: colours.protein },
    ]
    : [
      { label: 'Protein', ...protein, note: proteinNote, testid: 'macro-note-protein', color: colours.protein },
      { label: 'Carbs', ...carbs, color: colours.carbs },
      { label: 'Fat', ...fat, color: colours.fat },
    ];

  return (
    <Box data-testid="macro-strip" sx={{ display: 'flex', flexDirection: 'column', gap: 3.5 }}>
      {head && <FactColumnHead>% of daily target</FactColumnHead>}
      {calories && (
        <BudgetRow label="Eaten" current={calories.current} goal={calories.goal} unit="cal" color={theme.palette.primary.main} />
      )}
      {rows.map((row) => (
        <BudgetRow key={row.label} label={row.label} current={row.current} goal={row.goal} note={row.note} testid={row.testid} color={row.color} />
      ))}
      {mode === 'keto' && <NetCarbMeter consumed={netCarbsConsumed} limitG={netCarbLimit} />}
    </Box>
  );
}

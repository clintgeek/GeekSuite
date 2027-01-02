import React from 'react';
import { Box, Typography } from '@mui/material';
import { useTheme } from '@mui/material/styles';
import { MetricTile } from '../primitives';
import { neverTakenBP, newestReading } from '../../utils/checkIns.js';
import { rowDay } from '../../utils/experience.js';
import { BP_STAGES, categorizeBP } from '../../utils/bpUtils.js';
import { bpStageWords } from '../../utils/plainWords.js';

// Steps are drawn against the number Home always compared with. It is not a
// goal anyone set; the tile says "of 8,000 today", not "goal".
const STEP_MARK = 8000;
const BP_TONE = { success: 'success', warning: 'warning', tomato: 'warning', error: 'error' };

const byWhen = (row) => String(row?.measured_at ?? row?.log_date ?? row?.date ?? '');
const oldestFirst = (rows) => [...(Array.isArray(rows) ? rows : [])].sort((a, b) => byWhen(a).localeCompare(byWhen(b)));

/**
 * "Your numbers" (DOCS/ONE_APP_PLAN.md §1.7): the latest weight, blood
 * pressure, steps and streak, each a tile and (but for the streak) a link to
 * its page. They are the newest readings, whichever day is on screen.
 *
 * Sparklines come from the same newest-few rows the check-ins already read;
 * fewer than three points draws none. Blood pressure says its status in
 * words, never by colour alone. Somebody who has never logged a reading gets
 * no blood pressure tile; a read that failed keeps it, and says so.
 */
export default function YourNumbers({ stats, checkIns, today, titleSx }) {
  const theme = useTheme();
  const weightSpark = oldestFirst(checkIns?.weights).map((r) => Number(r?.weight_value)).filter((n) => Number.isFinite(n) && n > 0);
  const bpSpark = oldestFirst(checkIns?.bloodPressures).map((r) => Number(r?.systolic)).filter((n) => Number.isFinite(n) && n > 0);
  const bp = stats.bloodPressure;
  const bpNewest = newestReading(checkIns?.bloodPressures);
  const bpDay = bpNewest ? rowDay(bpNewest) : null;
  const bpWhen = !bpDay ? null : bpDay === today ? 'Today' : (() => {
    const [y, m, d] = bpDay.split('-').map(Number);
    return new Date(y, m - 1, d, 12).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  })();
  const bpCategory = bp.systolic ? categorizeBP(bp.systolic, bp.diastolic, theme.palette.mode) : null;
  // The word is the Blood pressure page's. "Low" only where that page would
  // say Normal: 138/58 is high, whatever its bottom number.
  const bpLow = bpCategory?.stage === BP_STAGES.NORMAL && (bp.systolic < 90 || bp.diastolic < 60);
  const bpStatus = !bp.systolic ? null
    : bpLow ? { label: 'Low', tone: 'warning' }
      : BP_TONE[bpCategory?.tone] ? { label: bpStageWords(bpCategory.stage).label, tone: BP_TONE[bpCategory.tone] } : null;
  const steps = stats.steps.value;
  const streak = Number.isFinite(stats.streak?.value) && stats.streak.value > 0 ? stats.streak.value : null;
  const showBp = !neverTakenBP(checkIns?.bloodPressures);
  const bpEmptyWords = checkIns?.bloodPressures === null ? 'Couldn’t load' : 'No readings yet';
  // A tile that would sit alone in its row takes the whole of it.
  const beforeStreak = 1 + (showBp ? 1 : 0) + (steps != null ? 1 : 0);
  const wide = { gridColumn: '1 / -1', minHeight: 0 };

  return (
    <Box component="section" aria-labelledby="your-numbers" data-testid="your-numbers">
      <Typography id="your-numbers" component="h2" sx={titleSx}>Your numbers</Typography>
      <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 3 }}>
        <MetricTile
          label="Weight"
          value={stats.weight.value ?? '—'}
          unit={stats.weight.unit}
          caption={stats.weight.caption}
          spark={weightSpark}
          to="/weight"
          sx={beforeStreak === 1 && streak == null ? wide : undefined}
        />
        {showBp && (
        <MetricTile
          label="Blood pressure"
          value={bp.systolic ? `${bp.systolic}/${bp.diastolic}` : '—'}
          unit="mmHg"
          status={bpStatus}
          caption={bp.systolic ? (bpWhen || '') : bpEmptyWords}
          spark={bpSpark}
          to="/blood-pressure"
        />
        )}
        {/* Steps come from a watch: no count, no tile (a person without a
            watch should not see an empty one every day). */}
        {steps != null && (
        <MetricTile
            label="Steps"
            value={steps != null ? steps.toLocaleString('en-US') : '—'}
            caption={steps != null ? `of ${STEP_MARK.toLocaleString('en-US')} today` : 'No step count yet today'}
            progress={steps != null ? Math.min(100, (steps / STEP_MARK) * 100) : undefined}
            progressLabel={steps != null ? `${steps.toLocaleString('en-US')} of ${STEP_MARK.toLocaleString('en-US')} steps` : undefined}
            to="/trends?tab=activity"
          />
        )}
        {/* The streak counts days the app was opened, and says so: "12 days
            in a row" alone read as twelve days of logging. An unknown streak
            is no tile, never "0 days", and neither is a streak of none: on a
            new account "0 days" read as a score. */}
        {streak != null && (
          <MetricTile
            label="Days in a row"
            value={streak}
            unit={streak === 1 ? 'day' : 'days'}
            caption="of opening the app"
            sx={beforeStreak % 2 === 0 ? wide : undefined}
          />
        )}
      </Box>
    </Box>
  );
}

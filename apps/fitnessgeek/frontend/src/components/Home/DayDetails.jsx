import React from 'react';
import { Box, Button, Typography } from '@mui/material';
import { Link as RouterLink } from 'react-router-dom';
import { DAY_OVERRIDE_KEEP_DAYS } from '@geeksuite/utils';
import MacroStrip from './MacroStrip.jsx';
import DayTargetEditor from './DayTargetEditor.jsx';
import { WIZARD_ROUTE } from '../Dashboard/PlanAccuracyBanner.jsx';

// The gateway drops a changed day once it is this old, so an older day can't be
// changed: the save would say "saved" and nothing would stick. One day short,
// because the gateway's day is UTC's and may be a day ahead of the phone's.
const canChange = (day, today) => (Date.parse(today) - Date.parse(day)) / 86400000 < DAY_OVERRIDE_KEEP_DAYS;

/**
 * What sits behind "Macros and details" on Today (DOCS/ONE_APP_PLAN.md §1.2):
 *
 *   - the day's totals against target, a row and a bar each: eaten, protein,
 *     carbs and fat (or fat, protein and net carbs in keto);
 *   - in keto, a note when a food listed no fiber;
 *   - today only: the activity add-back in a sentence;
 *   - with a plan, "Change today's target" (or this day's);
 *   - the way to the calorie plan, or, with none, to setting one up. There is
 *     no day to change without a plan: one day's number says nothing about the
 *     next, so the offer is the plan. A plan that couldn't be read is neither.
 *
 * `totals` is left out when the day's summary couldn't be read: a failed
 * read is never drawn as zeros.
 */
export default function DayDetails({
  isToday = true,
  day,
  today = day,
  totals = null,
  planMode = 'standard',
  netCarbLimit = 20,
  proteinNote = null,
  missingFiber = false,
  goal = 0,
  allowance = { base: 0, add: 0 },
  dayTarget = { changed: false, planGoal: 0 },
  planKnown = true,
  onTargetSaved,
}) {
  // No arithmetic in the label: the allowance is a sentence, and only when
  // there is one.
  const hasPlan = goal > 0 || dayTarget.planGoal > 0;
  const showAllowance = isToday && goal > 0 && allowance.base > 0 && allowance.add > 0;

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      {totals && (
        <MacroStrip
          head={false}
          calories={{ current: totals.calories, goal }}
          protein={totals.protein}
          carbs={totals.carbs}
          fat={totals.fat}
          mode={planMode}
          netCarbsConsumed={totals.netCarbs}
          netCarbLimit={netCarbLimit}
          proteinNote={proteinNote}
        />
      )}
      {planMode === 'keto' && missingFiber && (
        <Typography data-testid="missing-fiber-note" sx={{ color: 'text.secondary', fontSize: '0.875rem' }}>
          A food with no fiber listed counts all its carbs as net carbs.
        </Typography>
      )}
      {showAllowance && (
        <Typography data-testid="activity-allowance" sx={{ color: 'text.secondary', fontSize: '0.9375rem' }}>
          Includes {Math.round(allowance.add).toLocaleString('en-US')} extra for today’s activity.
        </Typography>
      )}
      {hasPlan && canChange(day, today) && (
        <DayTargetEditor
          key={day}
          day={day}
          isToday={isToday}
          goal={goal}
          planGoal={dayTarget.planGoal}
          changed={dayTarget.changed}
          onSaved={onTargetSaved}
        />
      )}
      <Box>
        <Button
          component={RouterLink}
          to={WIZARD_ROUTE}
          variant="text"
          data-testid="calorie-plan-link"
          sx={{ minHeight: 44, ml: -2, px: 2, fontWeight: 600, textTransform: 'none' }}
        >
          {!hasPlan && planKnown ? 'Set up a plan' : 'Calorie plan'}
        </Button>
      </Box>
    </Box>
  );
}

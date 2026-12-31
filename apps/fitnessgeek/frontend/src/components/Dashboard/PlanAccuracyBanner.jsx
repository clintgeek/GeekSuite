import React, { useState } from 'react';
import { Box, Button, Typography } from '@mui/material';
import { Link as RouterLink } from 'react-router-dom';
import { isPlanCalculationStale } from '@geeksuite/utils';
import { isPlanWeightStale, planWeightLb, targetAtBmr, weightMovesTarget } from '../FitnessGoals/planMath.js';
import { fmt } from '../../utils/plainWords.js';

/**
 * Home's note about the calorie target (DOCS/FITNESSGEEK_BODY_DATA_PLAN.md
 * D2). The plan is never rewritten for the person: a change to what they eat
 * is theirs to make. So this is ONE calm note that says what would change,
 * with "Update" (opens the calorie plan with the new target already worked
 * out, one Save) and "Not now".
 *
 * Three reasons, in precedence order (`data-kind`):
 *
 *   'stale' — the plan was worked out by an older calculation. The new
 *             number isn't known without recalculating, so it only asks.
 *   'weight' — the person's weight (the 7-day average) has moved far enough
 *             since the plan was made to move its target (planMath.js
 *             `isPlanWeightStale`). Both of these read the same: "Your
 *             calorie target may be a little out of date. Want me to work it
 *             out again?"
 *   'scan'  — a measured figure from body scans exists and the plan doesn't
 *             use it. The new target is estimated from what the plan itself
 *             stores (`scanTargetEstimate`), rounded to the nearest 10 and
 *             said as "about": the calorie plan page works out the real one.
 *
 * Today shows it on today only.
 *
 * "Not now" puts it away on this device for 30 days; the weight note stays
 * away until the weight has moved that far again. It never shows while the
 * day couldn't be loaded (`suppress`): a card that says "Can't reach
 * FitnessGeek" must not also be offering to change a target.
 */

export const WIZARD_ROUTE = '/calorie-wizard';
export const UPDATE_ROUTE = `${WIZARD_ROUTE}?update=1`;
// Versioned: the value is the time it was put away (ms), not a flag. The old
// per-plan 'fg.dashboard.scanBmrBanner.dismissed:*' keys are simply ignored.
export const DISMISS_KEY = 'fg.home.planNote.dismissedAt.v2';
export const DISMISS_DAYS = 30;
// The weights the weight note was put away at: "<plan's lb>:<lb then>".
export const WEIGHT_DISMISS_KEY = 'fg.home.planNote.weightDismissedAt.v1';
const DISMISS_MS = DISMISS_DAYS * 24 * 60 * 60 * 1000;

/** A saved, enabled plan with a target — anything else gets no banner. */
const hasPlan = (ng) => !!ng && ng.enabled !== false && Number(ng.daily_calorie_target) > 0;

/** Which banner, if any: 'stale' | 'weight' | 'scan' | null. Pure, for tests.
 * `weightLb` is the 7-day average; without it the weight is never a reason. */
export function planBannerKind(nutritionGoal, scanBmr, weightLb = null) {
  if (!hasPlan(nutritionGoal)) return null;
  if (isPlanCalculationStale(nutritionGoal)) return 'stale';
  if (isPlanWeightStale(nutritionGoal, weightLb, scanBmr)) return 'weight';
  if (scanBmr?.source === 'scan' && Number(scanBmr?.bmr) > 0 && nutritionGoal.bmr_source !== 'scan') return 'scan';
  return null;
}

// Every storage touch is wrapped: private windows, blocked site data and the
// harness can all throw on access. Failing closed means "not dismissed".
function dismissedRecently(now = Date.now()) {
  try {
    const at = Number(window.localStorage.getItem(DISMISS_KEY));
    // A time in the future (a clock that was wrong) is not a dismissal.
    return Number.isFinite(at) && at > 0 && at <= now && now - at < DISMISS_MS;
  } catch {
    return false;
  }
}
function writeDismissed(now = Date.now()) {
  try {
    window.localStorage.setItem(DISMISS_KEY, String(now));
  } catch {
    // The dismissal still holds for this page view via state.
  }
}

// Put away for this plan, and the weight hasn't moved far enough again since.
function weightDismissed(ng, weightLb) {
  try {
    const [planLb, atLb] = String(window.localStorage.getItem(WEIGHT_DISMISS_KEY) || '').split(':').map(Number);
    return atLb > 0 && planLb === planWeightLb(ng) && !weightMovesTarget(ng, atLb, weightLb);
  } catch {
    return false;
  }
}
function writeWeightDismissed(ng, weightLb) {
  try {
    window.localStorage.setItem(WEIGHT_DISMISS_KEY, `${planWeightLb(ng)}:${weightLb}`);
  } catch {
    // As above.
  }
}

/**
 * About what the target becomes once the plan uses the body scans' figure,
 * from what the plan already stores (planMath.js `targetAtBmr`). Rounded to
 * the nearest 10 because it is an estimate; null when the plan doesn't hold
 * enough to say, or when it would come out the same.
 */
export function scanTargetEstimate(nutritionGoal, scanBmr) {
  const current = Number(nutritionGoal?.daily_calorie_target);
  const target = targetAtBmr(nutritionGoal, scanBmr?.bmr);
  if (target === null || !(current > 0)) return null;
  const about = Math.round(target / 10) * 10;
  if (!(about > 0) || about === Math.round(current / 10) * 10) return null;
  return about;
}

/** The one line: what would change, with the numbers when they are known. */
export function planNoteWords(kind, nutritionGoal, scanBmr) {
  if (kind === 'stale' || kind === 'weight') return 'Your calorie target may be a little out of date. Want me to work it out again?';
  const about = scanTargetEstimate(nutritionGoal, scanBmr);
  return about
    ? `Your body scans suggest a target of about ${fmt(about)} calories.`
    : 'Your body scans can make your target more accurate.';
}

// Small buttons, full 44px tap height.
const actionSx = { minHeight: 44, px: 4, fontWeight: 700, textTransform: 'none' };

export default function PlanAccuracyBanner({ nutritionGoal, scanBmr, weightLb = null, suppress = false, sx }) {
  let kind = planBannerKind(nutritionGoal, scanBmr, weightLb);
  const [dismissed, setDismissed] = useState(false);

  if (kind === 'weight' && weightDismissed(nutritionGoal, weightLb)) kind = planBannerKind(nutritionGoal, scanBmr);
  if (!kind || suppress || dismissed || (kind !== 'weight' && dismissedRecently())) return null;

  return (
    <Box
      role="status"
      data-testid="plan-accuracy-banner"
      data-kind={kind}
      sx={{
        fontSize: '0.9375rem',
        lineHeight: 1.4,
        color: 'text.secondary',
        ...sx,
        // Its own layout, whatever the caller's sx says about padding: 16px
        // at the sides, 12px above and below (the spacing unit is 4px).
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'flex-start',
        gap: 2,
        px: 4,
        py: 3,
      }}
    >
      <Typography data-testid="plan-note-words" sx={{ fontSize: 'inherit', lineHeight: 'inherit', color: 'inherit', fontVariantNumeric: 'tabular-nums' }}>
        {planNoteWords(kind, nutritionGoal, scanBmr)}
      </Typography>
      <Box sx={{ display: 'flex', gap: 2, alignItems: 'center' }}>
        <Button component={RouterLink} to={UPDATE_ROUTE} variant="tonal" size="small" sx={actionSx}>
          Update
        </Button>
        {/* Put off with a word, never an unlabelled ✕. */}
        <Button
          variant="text"
          size="small"
          onClick={() => {
            // Putting the weight note away also rests the other one: one "Not
            // now" must not be answered with a second question.
            if (kind === 'weight') writeWeightDismissed(nutritionGoal, weightLb);
            writeDismissed();
            setDismissed(true);
          }}
          sx={{ ...actionSx, color: 'text.secondary' }}
        >
          Not now
        </Button>
      </Box>
    </Box>
  );
}

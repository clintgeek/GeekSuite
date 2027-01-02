import React from 'react';
import { Box, Button, ButtonBase, Collapse, Typography } from '@mui/material';
import { useTheme } from '@mui/material/styles';
import { ExpandMore as ExpandIcon } from '@mui/icons-material';
import { Link as RouterLink } from 'react-router-dom';
import { Surface, Ring } from '../primitives';
import { fmt } from '../../utils/plainWords.js';
import { leftTitle } from './leftWords.js';
import { useRememberedOpen } from './useRememberedOpen.js';
import { WIZARD_ROUTE } from '../Dashboard/PlanAccuracyBanner.jsx';

export const DETAILS_OPEN_KEY = 'fg.today.details.v1';

const DOT_WIDTH = '14px';

/**
 * "1,680 eaten of 2,340 · 2 meals logged", each part kept whole: one that
 * doesn't fit goes to its own line (a phone) instead of leaving "logged"
 * alone on one. Every dot hangs in a margin the parent clips at the left
 * edge, so a part that starts a line starts without its dot.
 */
function DetailParts({ parts }) {
  return (
    <Box sx={{ ml: `-${DOT_WIDTH}` }}>
      {parts.map((part, i) => (
        <Box component="span" key={part} data-testid="detail-part" sx={{ display: 'inline-block', maxWidth: '100%', position: 'relative', pl: DOT_WIDTH }}>
          {i > 0 && <Box component="span" sx={{ position: 'absolute', left: 0, whiteSpace: 'pre' }}>{' · '}</Box>}
          {part}
        </Box>
      ))}
    </Box>
  );
}

/**
 * "What is left" (DOCS/ONE_APP_PLAN.md §1.2): the calorie ring and the
 * sentence. The ring is the budget at a glance (how much of the target is
 * eaten) with the amount left in its middle; the sentence beside it says the
 * same in words. Over the target the ring is simply full, in its own colour,
 * with what was eaten in its middle: no warning, no amount over. A day gone
 * by has what was eaten in the middle too.
 *
 * Everything else about the day's numbers (protein, carbs, fat, keto net
 * carbs, the activity add-back, changing today's target) is `children`,
 * behind one "Macros and details" disclosure. It is closed until asked for,
 * and the choice is remembered on this device.
 *
 * `problem` replaces the ring and the sentence when the day couldn't be read:
 * a failed read is never drawn as an empty day (review L1). The target at the
 * top right is the way to the calorie plan.
 *
 * `detail` is the line under the sentence: a string, or its parts
 * (["1,680 eaten of 2,340", "2 meals logged"]).
 *
 * `targetNote` says the day's number was changed by hand, under the target it
 * is about.
 *
 * `wash` (today only) is the time-of-day sky colour from daylight.js: a faint
 * tint at the top of the card that fades into the paper.
 */
export default function WhatIsLeft({
  day,
  today,
  eaten = 0,
  goal = 0,
  headline,
  detail,
  problem = null,
  targetNote = null,
  offer = null,
  note = null,
  wash = null,
  children = null,
}) {
  const theme = useTheme();
  const [open, toggle] = useRememberedOpen(DETAILS_OPEN_KEY, false);
  const hasGoal = goal > 0;
  const over = hasGoal && eaten > goal;
  // A day gone by shows what was eaten: what was left of it can't be eaten.
  const past = Boolean(day && today && day < today);
  const ringValue = hasGoal ? (eaten / goal) * 100 : 0;

  return (
    <Surface
      component="section"
      aria-labelledby="home-nutrition"
      data-testid="home-hero"
      sx={wash ? { backgroundImage: `linear-gradient(180deg, ${wash} 0%, ${theme.palette.background.paper} 62%)` } : undefined}
    >
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 3, minHeight: 44, mb: 2 }}>
        <Typography id="home-nutrition" component="h2" sx={{ fontSize: '1.125rem', fontWeight: 700, letterSpacing: '-0.01em' }}>
          {leftTitle(day, today, hasGoal, over)}
        </Typography>
        {hasGoal && (
          <ButtonBase
            component={RouterLink}
            to={WIZARD_ROUTE}
            data-testid="target-link"
            aria-label={`Your target is ${fmt(goal)} calories. Open your calorie plan`}
            sx={{
              minHeight: 44,
              px: 2,
              mr: -2,
              borderRadius: '10px',
              fontSize: '0.9375rem',
              color: 'text.secondary',
              whiteSpace: 'nowrap',
              '@media (hover: hover)': { '&:hover': { bgcolor: 'action.hover' } },
              '&:focus-visible': { outline: `3px solid ${theme.palette.primary.main}`, outlineOffset: 2 },
            }}
          >
            Target&nbsp;<Box component="b" sx={{ fontWeight: 600, color: 'text.primary' }}>{fmt(goal)}</Box>&nbsp;cal
          </ButtonBase>
        )}
      </Box>

      {targetNote && !problem && (
        <Typography data-testid="target-changed-note" sx={{ mt: -1, mb: 3, fontSize: '0.875rem', lineHeight: 1.4, color: 'text.secondary', fontVariantNumeric: 'tabular-nums' }}>
          {targetNote}
        </Typography>
      )}

      {problem || (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: { xs: 4, sm: 6 } }}>
          <Ring value={ringValue} size={132}>
            <Box
              data-testid="plate-number"
              sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 0.5, fontSize: '1.875rem', fontWeight: 700, lineHeight: 1, letterSpacing: '-0.02em' }}
            >
              {fmt(!hasGoal || over || past ? eaten : goal - eaten)}
            </Box>
            <Typography component="span" sx={{ mt: 1, fontSize: '0.8125rem', color: 'text.secondary', lineHeight: 1.2 }}>
              calories
            </Typography>
          </Ring>
          <Box sx={{ minWidth: 0 }}>
            {/* With a target, the title and the sentence already say what the
                number is, and so does "Eaten today" with none. */}
            {!hasGoal && day && today && day !== today && (
              <Typography sx={{ mb: 0.5, fontSize: '0.875rem', fontWeight: 500, color: 'text.secondary' }}>
                Eaten
              </Typography>
            )}
            <Typography data-testid="calories-sentence" sx={{ fontSize: { xs: '1.0625rem', sm: '1.1875rem' }, fontWeight: 600, lineHeight: 1.3 }}>
              {headline}
            </Typography>
            <Typography component="div" sx={{ mt: 1, fontSize: '0.9375rem', color: 'text.secondary', lineHeight: 1.4, overflow: 'hidden' }}>
              <DetailParts parts={[detail].flat().filter(Boolean)} />
            </Typography>
          </Box>
        </Box>
      )}
      {offer}
      {note}

      {children && (
        <Box sx={{ mt: 3, mx: { xs: -2, sm: -2 } }}>
          <Button
            fullWidth
            onClick={toggle}
            aria-expanded={open}
            aria-controls="today-details"
            data-testid="macros-details-toggle"
            endIcon={(
              <ExpandIcon
                aria-hidden
                sx={{ transform: open ? 'rotate(180deg)' : 'none', transition: 'transform 150ms', '@media (prefers-reduced-motion: reduce)': { transition: 'none' } }}
              />
            )}
            sx={{ minHeight: 44, px: 2, justifyContent: 'space-between', color: 'text.primary', fontSize: '0.9375rem', fontWeight: 600, textTransform: 'none' }}
          >
            Protein, carbs and fat
          </Button>
          <Collapse in={open} unmountOnExit>
            <Box id="today-details" data-testid="today-details" sx={{ px: 2, pt: 3, pb: 1 }}>
              {children}
            </Box>
          </Collapse>
        </Box>
      )}
    </Surface>
  );
}

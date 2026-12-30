import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Box, Button, ButtonBase, Typography } from '@mui/material';
import { ExpandMore as ExpandIcon } from '@mui/icons-material';
import { localDateString } from '@geeksuite/utils';
import { Surface, SectionLabel, DisplayHeading, SurfaceSkeleton } from '../primitives';
import { influxService } from '../../services/influxService.js';
import logger from '../../utils/logger.js';
import { formatSpan } from '../BodyComposition/bodyCompFormat.js';
import { fitnessAgeModel, garminCards, sharedComparisonWindow, TREND_DAYS } from './bodyRecoveryModel.js';
import { FitnessAgeCard, IntensityCard, StressBatteryCard, TrendCard } from './BodyRecoveryCards.jsx';

const grid = {
  display: 'grid',
  gridTemplateColumns: { xs: 'minmax(0, 1fr)', sm: 'repeat(2, minmax(0, 1fr))', lg: 'repeat(3, minmax(0, 1fr))' },
  // 12px on a phone, 16px from md: the suite's spacing unit is 4px.
  gap: { xs: 3, md: 4 },
};

const Group = ({ label, children }) => (
  <Box component="section" aria-label={label} sx={{ mb: 6, '&:last-of-type': { mb: 0 } }}>
    <SectionLabel sx={{ mb: 2.5 }}>{label}</SectionLabel>
    {children}
  </Box>
);

const Skeletons = ({ n }) => (
  <Box sx={grid}>
    {Array.from({ length: n }).map((_, i) => <SurfaceSkeleton key={i} rows={2} />)}
  </Box>
);

/**
 * The watch's daily history. `end` is the viewer's local calendar day, sent
 * to the server (which never guesses "today") and used for every window here.
 *
 *   'ok'           the days arrived
 *   'not_enabled'  this person has no history to read (the switch in Settings)
 *   'unavailable'  the route answered, but the data server is down
 *   'error'        anything else
 */
function useWatchTrends() {
  const [state, setState] = useState(() => ({ status: 'loading', data: null, end: localDateString() }));
  const alive = useRef(true);

  const reload = useCallback(async () => {
    const end = localDateString();
    setState({ status: 'loading', data: null, end });
    let next;
    try {
      const data = await influxService.getTrends({ days: TREND_DAYS, end });
      if (data?.reason === 'not_enabled') next = { status: 'not_enabled', data: null };
      else if (data && data.available !== false && Array.isArray(data.days)) next = { status: 'ok', data };
      else next = { status: 'unavailable', data: null };
    } catch (err) {
      if (err?.response?.status === 403) next = { status: 'not_enabled', data: null };
      else {
        logger.error('[BodyRecoverySection] trends failed:', err);
        next = { status: 'error', data: null };
      }
    }
    if (alive.current) setState({ ...next, end });
  }, []);

  useEffect(() => {
    alive.current = true;
    reload();
    return () => { alive.current = false; };
  }, [reload]);

  return { ...state, reload };
}

/** Open or shut, for this visit to the app only (sessionStorage). */
export const MORE_TRENDS_KEY = 'fg.activity.moreTrends';

function useMoreTrendsOpen() {
  const [open, setOpen] = useState(() => {
    try { return window.sessionStorage.getItem(MORE_TRENDS_KEY) === '1'; } catch { return false; }
  });
  const toggle = () => {
    const next = !open;
    setOpen(next);
    try { window.sessionStorage.setItem(MORE_TRENDS_KEY, next ? '1' : '0'); } catch { /* blocked storage: not remembered */ }
  };
  return [open, toggle];
}

/**
 * Trends › Activity: what the watch recorded over the last 90 days
 * (DOCS/FITNESSGEEK_TRENDS_PLAN.md D1–D3).
 *
 * The comparison week is said once, in the header (D-6); a card names its
 * own dates only when its source forces a different window. The header's
 * week is the one the cards actually used (sharedComparisonWindow).
 *
 * Weight, body scans and blood pressure are not here: each has its own page.
 * Not shown, by decision (plan D3): SpO2 and breathing.
 *
 * All of it sits behind "More activity trends", closed until asked for: the
 * day's own cards above are what gets checked.
 */
const BodyRecoverySection = () => {
  const { status, data, end, reload } = useWatchTrends();
  const [open, toggle] = useMoreTrendsOpen();

  const cards = useMemo(() => (status === 'ok' ? garminCards(data, { end }) : null), [status, data, end]);
  const fitnessAge = useMemo(() => (status === 'ok' ? fitnessAgeModel(data) : null), [status, data]);
  const compareWindow = useMemo(() => sharedComparisonWindow(cards, end), [cards, end]);

  // No history to read: the day above is the whole page, with nothing said
  // about what is missing.
  if (status === 'not_enabled') return null;
  // Not yet known whether there is any history: no button that might vanish.
  if (status === 'loading' && !open) return null;

  const failed = status === 'unavailable' || status === 'error';
  const span = formatSpan(compareWindow.from, compareWindow.to);

  return (
    <Box id="body-recovery">
      <ButtonBase
        onClick={toggle}
        aria-expanded={open}
        aria-controls="body-recovery-more"
        data-testid="more-activity-trends"
        sx={{
          width: '100%',
          minHeight: 48,
          justifyContent: 'space-between',
          textAlign: 'left',
          gap: 2,
          px: 1,
          borderTop: (t) => `1px solid ${t.palette.divider}`,
          borderBottom: (t) => `1px solid ${t.palette.divider}`,
          fontFamily: 'inherit',
          fontSize: '1rem',
          fontWeight: 600,
          color: 'primary.main',
          '&:focus-visible': { outline: (t) => `3px solid ${t.palette.primary.main}`, outlineOffset: -3 },
        }}
      >
        More activity trends
        <ExpandIcon aria-hidden sx={{ transform: open ? 'rotate(180deg)' : 'none', transition: 'transform 150ms' }} />
      </ButtonBase>
      <Box id="body-recovery-more" hidden={!open}>
        {open && (
          <Box component="section" aria-labelledby="body-recovery-heading" sx={{ pt: 4 }}>
            <Box sx={{ mb: 4 }}>
              <DisplayHeading size="card" id="body-recovery-heading">Your last 90 days</DisplayHeading>
              {!failed && (
                <Typography data-testid="body-recovery-window" sx={{ color: 'text.secondary', fontSize: '0.875rem', lineHeight: 1.55, mt: 1.5, maxWidth: 720 }}>
                  {compareWindow.planned
                    ? `Each number is a 7-day average, compared with the same week a month ago (${span}).`
                    : `Each number is a 7-day average, compared with the week of ${span}.`}
                </Typography>
              )}
            </Box>

            {failed ? (
              <Surface data-testid="garmin-unavailable" sx={{ borderStyle: 'dashed', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 3 }}>
                <Typography sx={{ color: 'text.secondary', fontSize: '0.875rem', lineHeight: 1.5, flex: '1 1 240px' }}>
                  Couldn’t load your last 90 days. The rest of this page is up to date.
                </Typography>
                <Button onClick={reload} variant="tonal" sx={{ minHeight: 44 }}>
                  Try again
                </Button>
              </Surface>
            ) : (
              <>
                <Group label="Movement">
                  {!cards ? <Skeletons n={3} /> : (
                    <Box sx={grid}>
                      <TrendCard card={cards.steps} end={end} window={compareWindow} />
                      <IntensityCard card={cards.intensity} end={end} window={compareWindow} />
                      <FitnessAgeCard model={fitnessAge} />
                    </Box>
                  )}
                </Group>
                <Group label="Heart and sleep">
                  {!cards ? <Skeletons n={3} /> : (
                    <Box sx={grid}>
                      <TrendCard card={cards.restingHR} end={end} window={compareWindow} />
                      <TrendCard card={cards.hrv} end={end} window={compareWindow} />
                      <TrendCard card={cards.sleepScore} end={end} window={compareWindow} />
                      <TrendCard card={cards.sleepHours} end={end} window={compareWindow} />
                      <StressBatteryCard stress={cards.stress} high={cards.bodyBatteryHigh} low={cards.bodyBatteryLow} end={end} window={compareWindow} />
                    </Box>
                  )}
                </Group>
              </>
            )}
          </Box>
        )}
      </Box>
    </Box>
  );
};

export default BodyRecoverySection;

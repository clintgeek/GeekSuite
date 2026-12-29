import React, { lazy, Suspense } from 'react';
import { Box, Typography } from '@mui/material';
import { Surface, SectionLabel, StatNumber } from '../primitives';
import { formatDay } from '../BodyComposition/bodyCompFormat.js';
import {
  addDays,
  describeTrendChange,
  fitnessAgeGap,
  TREND_DAYS,
  WEEKLY_INTENSITY_GUIDELINE,
  windowCaption,
} from './bodyRecoveryModel.js';

const BodyRecoverySparkline = lazy(() => import('./BodyRecoverySparkline.jsx'));

const SPARK_HEIGHT = 56;

const caption = { color: 'text.secondary', fontSize: '0.8125rem', lineHeight: 1.45 };
const mono = { fontFamily: "inherit", fontVariantNumeric: 'tabular-nums', fontWeight: 600 };

/** The card shell: a named article, so each card is its own landmark for a screen reader. */
const Card = ({ label, children, testId }) => (
  <Surface
    component="article"
    aria-label={label}
    data-testid={testId}
    sx={{ height: '100%', display: 'flex', flexDirection: 'column', gap: 2.5, minWidth: 0 }}
  >
    {children}
  </Surface>
);

/**
 * The change line: a signed amount in the same ink as everything else, then
 * what it is measured against. No red or green — whether down is good depends
 * on the metric, and the card's meaning line says which.
 */
export const ChangeLine = ({ change }) => {
  if (!change) return null;
  return (
    <Typography sx={{ ...caption, color: 'text.primary' }} data-kind={change.kind} data-testid="trend-change">
      {(change.parts || (change.amount ? [{ amount: change.amount }] : [])).map((p, i) => (
        <React.Fragment key={i}>
          {i > 0 && <Box component="span" sx={{ color: 'text.secondary' }}>{' · '}</Box>}
          {p.label && <Box component="span">{p.label} </Box>}
          <Box component="span" sx={{ ...mono, mr: 1.5 }}>{p.amount}</Box>
        </React.Fragment>
      ))}
      <Box component="span" sx={{ color: change.kind === 'delta' ? 'text.secondary' : 'text.primary' }}>
        {change.text}
      </Box>
    </Typography>
  );
};

const Spark = ({ segments, end, minSpan, label }) => (
  <Suspense fallback={<Box sx={{ height: SPARK_HEIGHT }} />}>
    <BodyRecoverySparkline
      segments={segments}
      from={addDays(end, -(TREND_DAYS - 1))}
      to={end}
      minSpan={minSpan}
      label={label}
      height={SPARK_HEIGHT}
    />
  </Suspense>
);

/** Number on the left, 90-day shape on the right. */
const Headline = ({ label, value, decimals, unit, sub, segments, end, minSpan, sparkLabel }) => (
  <Box
    sx={{
      display: 'grid',
      gridTemplateColumns: 'minmax(0, 1fr) minmax(88px, 42%)',
      alignItems: 'end',
      columnGap: 4,
    }}
  >
    <Box sx={{ minWidth: 0 }}>
      <SectionLabel sx={{ mb: 2 }}>{label}</SectionLabel>
      <StatNumber value={value} decimals={decimals} unit={unit} size="display" />
      {sub && <Typography sx={{ ...caption, mt: 1.5 }}>{sub}</Typography>}
    </Box>
    {segments?.length ? (
      <Spark segments={segments} end={end} minSpan={minSpan} label={sparkLabel} />
    ) : <Box />}
  </Box>
);

const NoReadings = ({ label, children }) => (
  <Card label={label}>
    <SectionLabel>{label}</SectionLabel>
    <Typography sx={caption}>{children}</Typography>
  </Card>
);

const Meaning = ({ children }) =>
  children ? <Typography sx={{ ...caption, mt: 'auto' }}>{children}</Typography> : null;

/**
 * One Garmin metric: current 7-day mean, the change vs ~30 days earlier (or
 * the date it will exist), a 90-day sparkline and what the number means.
 */
export const TrendCard = ({ card, end, extra, window }) => {
  if (!card.current) {
    return <NoReadings label={card.label}>No readings in the last {TREND_DAYS} days.</NoReadings>;
  }
  const change = describeTrendChange(card.change, {
    decimals: card.decimals,
    unit: card.deltaUnit || '',
    steady: card.steady,
    window,
  });
  return (
    <Card label={card.label} testId={`trend-${card.key}`}>
      <Headline
        label={card.label}
        value={card.current.mean}
        decimals={card.decimals}
        unit={card.unit}
        sub={windowCaption(card.current, end, { lead: card.lead, staleLead: card.staleLead })}
        segments={card.segments}
        end={end}
        minSpan={card.minSpan}
        sparkLabel={`${card.label}, 7-day average over the last ${TREND_DAYS} days`}
      />
      {extra}
      <ChangeLine change={change} />
      <Meaning>{card.meaning}</Meaning>
    </Card>
  );
};

/** Intensity minutes over the last 7 days, with where that sits against the 150-minute guideline. */
export const IntensityCard = ({ card, end, window }) => {
  const weekly = card.current ? Math.round(card.current.mean) : null;
  const vsGuideline = weekly === null
    ? null
    : weekly >= WEEKLY_INTENSITY_GUIDELINE
      ? `At or above the ${WEEKLY_INTENSITY_GUIDELINE}-minute guideline`
      : `${WEEKLY_INTENSITY_GUIDELINE - weekly} minutes short of ${WEEKLY_INTENSITY_GUIDELINE}`;
  return (
    <TrendCard
      card={card}
      end={end}
      window={window}
      extra={vsGuideline ? <Typography sx={{ ...caption, color: 'text.primary' }}>{vsGuideline}</Typography> : null}
    />
  );
};

/** A small labelled figure for the compact cards. */
const Figure = ({ label, value, unit, decimals = 0, note }) => (
  <Box sx={{ minWidth: 0 }}>
    <Typography sx={{ color: 'text.secondary', fontSize: '0.75rem', fontWeight: 600, mb: 1 }}>{label}</Typography>
    {value === null || value === undefined
      ? <StatNumber value="—" size="body" />
      : <StatNumber value={value} decimals={decimals} unit={unit} size="body" />}
    {note && <Typography sx={{ ...caption, fontSize: '0.75rem', mt: 0.5 }}>{note}</Typography>}
  </Box>
);

/** Stress and Body Battery as daily means — one compact card, no sparkline. */
export const StressBatteryCard = ({ stress, high, low, end, window }) => {
  const label = 'Stress and Body Battery';
  if (!stress.current && !high.current && !low.current) {
    return <NoReadings label={label}>No readings in the last {TREND_DAYS} days.</NoReadings>;
  }
  const change = describeTrendChange(stress.change, { decimals: 0, unit: stress.deltaUnit, steady: stress.steady, window });
  return (
    <Card label={label} testId="trend-stress">
      <SectionLabel>{label}</SectionLabel>
      <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', columnGap: 4 }}>
        <Figure label="Stress" value={stress.current?.mean} unit="/ 100" />
        <Figure label="Battery high" value={high.current?.mean} />
        <Figure label="Battery low" value={low.current?.mean} />
      </Box>
      <Typography sx={caption}>{windowCaption(stress.current || high.current, end, { lead: 'Daily means, 7-day average' })}</Typography>
      {change && (
        <ChangeLine
          change={change.kind === 'delta'
            ? { ...change, text: change.text ? `in stress ${change.text}` : 'in stress' }
            : change.kind === 'level'
              ? { ...change, text: change.text.replace(/^About/, 'Stress about') }
              : change}
        />
      )}
      <Meaning>Stress is Garmin’s 0–100 estimate from your heart rate; lower is calmer. Body Battery is its 0–100 energy estimate: what you charge to overnight, and drain to by evening.</Meaning>
    </Card>
  );
};

/** Garmin's fitness age against the user's own. Sparse and slow, so no sparkline. */
export const FitnessAgeCard = ({ model }) => {
  const label = 'Fitness age';
  if (!model) {
    return <NoReadings label={label}>Garmin hasn’t estimated one yet.</NoReadings>;
  }
  const gap = fitnessAgeGap(model);
  return (
    <Card label={label} testId="trend-fitness-age">
      <SectionLabel>{label}</SectionLabel>
      <StatNumber value={model.current} decimals={0} unit="years" size="display" />
      {gap && <Typography sx={{ ...caption, color: 'text.primary' }}>{gap}{model.chronological !== null ? ` (${model.chronological})` : ''}</Typography>}
      <Typography sx={caption}>
        {model.achievable !== null ? `Garmin thinks you could reach ${model.achievable}` : ''}
        {model.achievable !== null && model.asOf ? ' · ' : ''}
        {model.asOf ? `as of ${formatDay(model.asOf)}` : ''}
      </Typography>
      <Meaning>Garmin’s estimate of how old your fitness looks, from how well your body uses oxygen (VO2 max). It moves over months, not weeks.</Meaning>
    </Card>
  );
};

import React, { useMemo } from 'react';
import { Alert, AlertTitle, Box, Typography } from '@mui/material';
import { useTheme } from '@mui/material/styles';
import {
  Favorite as HeartIcon,
  TrendingUp as TrendingUpIcon,
  TrendingDown as TrendingDownIcon,
  TrendingFlat as TrendingFlatIcon,
} from '@mui/icons-material';
import { newestReadingFirst, readingWhen } from './bpTimeUtils.js';
import { activeCrisis, bpAverage, bpTrend, inLastDays, MIN_AVERAGE_DAYS, readingsWord, TREND_STEADY_POINTS } from './bpStats.js';
import { BP_STAGES, bpGuidance, categorizeBP } from '../../utils/bpUtils.js';
import { bpStageWords } from '../../utils/plainWords.js';
import { LabelPanel, FactRow, Rule, Tag } from '../primitives';

/**
 * "Is my blood pressure OK?" — answered with the week, not one reading
 * (review D-1). The headline used to be the LAST reading's category, so one
 * good morning painted an elevated week "Normal". It leads with the 7-day
 * average and its category.
 *
 * ONE SENTENCE RECONCILES THE WEEK AND THE LATEST READING (round-two review).
 * The card said "A little high", then "Last reading… normal", then "Healthy
 * range 1 of 14" (a count over every reading ever, beside a 30-day average),
 * and left the person to work out which was true. Now: "Your average for the
 * last 7 days is a little high. Your last reading, today 7:42 AM, was
 * normal." The rows under it each name their window. (How many readings were
 * normal is "Readings by range", further down the page.)
 *
 * THE BIG NUMBER SAYS WHAT IT IS, AND ONE THING HAS ONE NAME (round three).
 * 126/79 stood unlabelled over a sentence about "this week" and a row called
 * "30-day average" that happened to hold the same figure. A small label now
 * sits directly above it (`BP_LABELS`): "Average, last 7 days" (today and the
 * six days before it, which is what is computed), or "Last reading" when the
 * week is empty and the number is that. The sentence and the rows use the
 * same words: "last 7 days", "last 30 days", "last reading".
 */

/** The names this card uses, each in one place. */
export const BP_LABELS = Object.freeze({
  week: 'Average, last 7 days',
  last: 'Last reading',
  month: 'Average, last 30 days',
  trend: 'Trend, last 30 days',
});

/** "a little high (elevated)" → "a little high": the stage name is on the tag. */
const plain = (stage) => bpStageWords(stage).phrase.replace(/ \(.*\)$/, '');

const daysWord = (n) => `${n} ${n === 1 ? 'day' : 'days'}`;

/** The one sentence under the big number. `week` is the 7-day `bpAverage`. */
export function bpSummarySentence({ week, weekStage, lastStage, lastWhen }) {
  const when = lastWhen ? `, ${lastWhen},` : '';
  if (!week) {
    return `No readings in the last 7 days. Your last one${when} was ${plain(lastStage)}.`;
  }
  if (!week.enough) {
    const need = MIN_AVERAGE_DAYS - week.days;
    const have = week.count > week.days ? `${readingsWord(week.count)} on ${daysWord(week.days)}` : readingsWord(week.count);
    return `Your last reading${when} was ${plain(lastStage)}. You have ${have} in the last 7 days, too few to call an average. `
      + `Take one on ${need} more ${need === 1 ? 'day' : 'days'} to see it.`;
  }
  const average = `Your average for the last 7 days is ${plain(weekStage)}.`;
  return weekStage === lastStage
    ? `${average} So was your last reading${lastWhen ? `, ${lastWhen}` : ''}.`
    : `${average} Your last reading${when} was ${plain(lastStage)}.`;
}

/** What the trend compared, so the word can be checked. */
export function bpTrendBasis({ newer, older }) {
  return `Top number: the newest ${readingsWord(newer.count)} average ${Math.round(newer.systolic)}, `
    + `the ${older.count} before them ${Math.round(older.systolic)}. Within ${TREND_STEADY_POINTS} counts as steady.`;
}

// The category itself — name, thresholds — comes from the one shared categoriser.
const getBPCategory = (systolic, diastolic) => {
  const c = categorizeBP(systolic, diastolic);
  return { name: c.stage, tone: c.tone };
};

const BPInsights = ({ bpLogs = [] }) => {
  const theme = useTheme();
  const insights = useMemo(() => {
    if (!bpLogs || bpLogs.length === 0) {
      return null;
    }

    // Newest by the instant it was taken, not by `log_date`: every reading on
    // one day shares a `log_date`, so the morning reading could stay
    // "latest" after the evening one was saved.
    const sortedLogs = bpLogs.filter((l) => l && Number.isFinite(Number(l.systolic)) && Number.isFinite(Number(l.diastolic))).sort(newestReadingFirst);
    if (sortedLogs.length === 0) return null;
    const latestReading = sortedLogs[0];
    // "Last 7 days" / "last 30 days" are CALENDAR days on the device's
    // calendar, so an average does not move with the hour (bpWeekAllDay).
    const week = bpAverage(inLastDays(sortedLogs, 7));
    const last30Days = inLastDays(sortedLogs, 30);

    return {
      latestReading,
      week,
      month: bpAverage(last30Days),
      trend: bpTrend(last30Days),
      currentCategory: getBPCategory(latestReading.systolic, latestReading.diastolic),
      // The week leads, once it has enough readings to be an average.
      weekCategory: week?.enough ? getBPCategory(week.systolic, week.diastolic) : null,
    };
  }, [bpLogs]);

  if (!insights) {
    return (
      <LabelPanel level={1} title="Your blood pressure">
        <Box sx={{ pt: 1.5 }}>
          <Typography sx={{ fontWeight: 700, fontSize: '1.0625rem', mb: 0.5 }}>
            No readings yet
          </Typography>
          <Typography variant="body2" sx={{ color: 'text.secondary' }}>
            Log a reading and this shows how your blood pressure is doing.
          </Typography>
        </Box>
      </LabelPanel>
    );
  }

  // The trend is a word with an arrow beside it, in the normal ink: "Going
  // up" in red was a second alarm on a card that already has a status tag.
  const { month, trend, week } = insights;
  const TrendIcon = { down: TrendingDownIcon, up: TrendingUpIcon, steady: TrendingFlatIcon }[trend?.direction];
  const trendText = { down: 'Coming down', up: 'Going up', steady: 'Steady' }[trend?.direction];

  const last = insights.latestReading;
  const lastWords = `${last.systolic}/${last.diastolic} · ${plain(insights.currentCategory.name)} · ${readingWhen(last)}`;
  const headCategory = insights.weekCategory || insights.currentCategory;
  const headWords = bpStageWords(headCategory.name);
  const headline = bpSummarySentence({
    week,
    weekStage: insights.weekCategory?.name || null,
    lastStage: insights.currentCategory.name,
    lastWhen: readingWhen(last),
  });
  // The status colour is the theme's one small set (bpUtils: normal =
  // success, a little high and stage 1 = warning, stage 2 and up = error),
  // drawn as a Tag's wash with the words in it, and the heart beside it takes
  // the same tone (UX review 2026-11, A5). The week's average is the page's
  // one big figure.
  const headTone = headCategory?.name === 'Normal'
    ? 'normal'
    : headCategory?.tone === 'error' ? 'high' : headCategory?.tone === 'muted' ? 'unknown' : 'raised';
  const headColor = categorizeBP(
    insights.weekCategory ? week.systolic : last.systolic,
    insights.weekCategory ? week.diastolic : last.diastolic,
    theme.palette.mode,
  ).color;
  const headValue = insights.weekCategory
    ? `${week.systolic}/${week.diastolic}`
    : `${last.systolic}/${last.diastolic}`;
  // Worked out at render, not memoised: it runs out by the clock.
  const crisis = activeCrisis(bpLogs);
  // One voice: while the very high reading's advice is up, the card adds none.
  const guidance = crisis ? null : bpGuidance(headCategory.name);

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: { xs: 4, md: 5 } }}>
    {crisis && (
      <Alert severity="error" role="alert" data-testid="bp-crisis" sx={{ fontSize: '1rem', lineHeight: 1.5 }}>
        <AlertTitle sx={{ fontWeight: 700 }}>
          {`Your reading of ${crisis.systolic}/${crisis.diastolic}, ${readingWhen(crisis)}`}
        </AlertTitle>
        {bpGuidance(BP_STAGES.CRISIS).text}
      </Alert>
    )}
    <LabelPanel level={1} title="Your blood pressure">
      {/* The number first, big, with its status beside it in words; then one
          sentence that says what the number is and squares it with the
          latest reading. */}
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', columnGap: 3, rowGap: 2 }}>
        <Box sx={{ minWidth: 0 }}>
          <Typography
            data-testid="bp-now-label"
            sx={{ m: 0, mb: 1, fontSize: '0.8125rem', fontWeight: 600, color: 'text.secondary', lineHeight: 1.3 }}
          >
            {insights.weekCategory ? BP_LABELS.week : BP_LABELS.last}
          </Typography>
          <Typography
            component="p"
            data-testid="bp-now"
            sx={{ m: 0, fontWeight: 700, fontSize: { xs: '2.5rem', sm: '2.75rem' }, lineHeight: 1.05, letterSpacing: '-0.02em', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}
          >
            {headValue}
          </Typography>
          {insights.weekCategory && (
            <Typography data-testid="bp-now-count" sx={{ m: 0, mt: 1, fontSize: '0.9375rem', color: 'text.secondary', lineHeight: 1.3 }}>
              from {readingsWord(week.count)}
            </Typography>
          )}
        </Box>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
          <HeartIcon data-testid="bp-heart" data-tone={headTone} aria-hidden sx={{ fontSize: 22, color: headColor }} />
          <Tag fill={headColor} sx={{ fontSize: '0.8125rem' }}>{headWords.label}</Tag>
        </Box>
      </Box>
      <Typography component="h3" data-testid="bp-headline" sx={{ m: 0, mt: 3, color: 'text.primary', fontWeight: 400, fontSize: '1rem', lineHeight: 1.5 }}>
        {headline}
      </Typography>
      {guidance && (
        <Typography
          data-testid="bp-guidance"
          role={guidance.serious ? 'alert' : undefined}
          sx={{ mt: 1, color: guidance.serious ? 'text.primary' : 'text.secondary', fontWeight: guidance.serious ? 600 : 400, fontSize: '0.9375rem', lineHeight: 1.5 }}
        >
          {guidance.text}
        </Typography>
      )}

      {month && <Rule weight="medium" sx={{ mt: 4 }} />}
      {/* When the week has readings the big number is the week's, so the last
          reading gets its own row; otherwise the big number IS the last one. */}
      <Box data-testid="bp-last-reading">
        {insights.weekCategory && <FactRow first name={BP_LABELS.last} amount={lastWords} />}
      </Box>
      {month?.enough && (
        <FactRow
          first={!insights.weekCategory}
          name={BP_LABELS.month}
          amount={`${month.systolic}/${month.diastolic}`}
          of={`· from ${readingsWord(month.count)}`}
        />
      )}
      {month && (
        <Box data-testid="bp-trend">
          <FactRow
            first={!insights.weekCategory && !month.enough}
            name={BP_LABELS.trend}
            amount={trend ? (
              <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 1, verticalAlign: 'middle' }}>
                <TrendIcon aria-hidden sx={{ fontSize: 20, color: 'text.secondary' }} />
                <Box component="span" sx={{ fontWeight: 600 }}>{trendText}</Box>
              </Box>
            ) : 'Not enough readings yet'}
          />
          {trend && (
            <Typography data-testid="bp-trend-basis" sx={{ mt: -1, pb: 1, fontSize: '0.8125rem', lineHeight: 1.5, color: 'text.secondary' }}>
              {bpTrendBasis(trend)}
            </Typography>
          )}
        </Box>
      )}
    </LabelPanel>
    </Box>
  );
};

export default BPInsights;

import React, { useEffect, useState, useMemo, useRef } from 'react';
import {
  Box,
  Typography,
  ToggleButtonGroup,
  ToggleButton,
  Button,
  CircularProgress
} from '@mui/material';
import { Link as RouterLink } from 'react-router-dom';
import { GeekErrorState, useToast } from '@geeksuite/ui';
import Shell from './embeddedShell.jsx';
import { Disclosure } from '../components/FitnessGoals/PlanResult.jsx';
import DayRibbon from '../components/Reports/DayRibbon.jsx';
import { rangeTitleOf } from '../components/Reports/rangeTitle.js';
import { formatSpan } from '../components/BodyComposition/bodyCompFormat.js';
import { SectionLabel, DisplayHeading, LabelPanel, LabelBar } from '../components/primitives';
import {
  Download as DownloadIcon,
  TrendingUp as TrendingUpIcon,
} from '@mui/icons-material';
import {
  averagesOf, daysOnTarget, fullDays, FULL_DAY_CALORIES, ON_TARGET_AVERAGE_WORDS, ON_TARGET_WORDS, targetLookup,
} from '../components/Reports/foodDays.js';
import { useToday } from '../hooks/useToday.js';
import { goalsService } from '../services/goalsService.js';
import { reportsService } from '../services/reportsService.js';
import { localDateString, localDateStringDaysAgo } from '@geeksuite/utils';
import { errorMessage } from '../utils/errorMessage.js';
import { MEAL_ORDER } from '../theme/theme.jsx';
import { mealLabel } from '../utils/plainWords.js';
import { saveBlob } from '../utils/exportCsv.js';

const RANGE_OPTIONS = ['7', '14', '30'];
const YEAR_DAYS = 365;

// The tile labels carry no unit: the unit rides on the number ("162g"),
// and the caption says it's per day (D-10).
const metricLabels = {
  calories: 'Calories',
  protein: 'Protein',
  carbs: 'Carbs',
  fat: 'Fat',
  fiber: 'Fiber',
  sugar: 'Sugar',
  // Joined 2026-09-23 (TRENDS_PLAN D6). Net carbs = carbs less fiber, per log.
  net_carbs: 'Net carbs',
  sodium: 'Sodium'
};
const METRICS = Object.keys(metricLabels);
const metricUnits = { protein: 'g', carbs: 'g', fat: 'g', fiber: 'g', sugar: 'g', net_carbs: 'g', sodium: 'mg' };

const commas = (n) => Math.round(Number(n) || 0).toLocaleString('en-US');

/** Trends › Food: food, and nothing else (the body has its own pages). */
const Reports = ({ embedded = false }) => {
  const { notify } = useToast();
  const [range, setRange] = useState('7');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  // The "what stands out" half failing on its own: said in its panel, never
  // drawn as "nothing stands out".
  const [trendsFailed, setTrendsFailed] = useState(false);
  const [overview, setOverview] = useState(null);
  const [trends, setTrends] = useState(null);
  // The plan's target for each date; and the same report without today, for
  // the by-meal averages (the report sums meals over its whole window).
  const [plan, setPlan] = useState(null);
  const [finished, setFinished] = useState(null);
  const today = useToday();
  const [exporting, setExporting] = useState(false);
  // Which of the two closed sections were opened. Held here because a change
  // of range redraws the card they sit in, and they should stay as they were.
  const opened = useRef({ more: false, close: false });
  // A range tap mid-load: only the newest request may write to the page.
  const requestRef = useRef(0);

  const days = parseInt(range, 10);

  useEffect(() => {
    fetchReports();
  }, [range]);

  const fetchReports = () => {
    const ticket = ++requestRef.current;
    const current = () => ticket === requestRef.current;
    // Every window is anchored on the LOCAL calendar day, sent as `start`.
    // Without it the server falls back to `subDays(new Date(), days - 1)` on
    // a UTC container, so a report opened at 20:00 Central anchored on
    // tomorrow: "the last 7 days" came out as 09-15 -> 09-21, dropping the
    // user's own 09-14 from every total, average, ribbon and compliance
    // percentage, and printing a range that ended tomorrow. The CSV sends
    // it too.
    const start = localDateStringDaysAgo(days - 1);
    const value = (result) => (result.status === 'fulfilled' ? (result.value?.data ?? result.value) : null);

    setLoading(true);
    setError(null);
    setTrendsFailed(false);

    // The food report: shown the moment its parts answer.
    Promise.allSettled([
      reportsService.getOverview({ days, start }),
      reportsService.getTrends({ days, start }),
      reportsService.getOverview({ days: days - 1, start }),
      goalsService.getDerivedMacros(),
    ]).then(([overviewData, trendsData, finishedData, planData]) => {
      if (!current()) return;
      setFinished(value(finishedData));
      setPlan(value(planData));
      setOverview(value(overviewData));
      setTrends(value(trendsData));
      // The overview IS the food report: averages, days, meals, targets and
      // top foods all come from it. Without it there is nothing true to draw,
      // so its failure is the report's failure. (It used to take both halves
      // failing; with only the overview down, the page drew "No food logs in
      // this range" and "No meals logged" over a week that had plenty.)
      if (overviewData.status === 'rejected') {
        setError(errorMessage(overviewData.reason, 'Couldn’t load your reports. Try again.'));
      }
      setTrendsFailed(trendsData.status === 'rejected');
      setLoading(false);
    });
  };

  const handleRangeChange = (_event, value) => {
    if (value) setRange(value);
  };

  // One request however long the range: a row per logged day.
  const handleExport = async (exportDays) => {
    if (exporting) return;
    try {
      setExporting(true);
      const blob = await reportsService.export({ days: exportDays, start: localDateStringDaysAgo(exportDays - 1) });
      saveBlob(blob, `fitnessgeek-food-last-${exportDays}-days-${localDateString()}.csv`);
    } catch (err) {
      console.error(err);
      notify(errorMessage(err, 'Couldn’t download the report. Try again.'), { tone: 'error' });
    } finally {
      setExporting(false);
    }
  };

  // Averages and "Days on target" count the same days (foodDays.js).
  const counted = useMemo(() => fullDays(overview?.daily, today), [overview, today]);
  const averageEntries = useMemo(() => averagesOf(counted, METRICS), [counted]);
  const caloriesAverage = averageEntries.find(([key]) => key === 'calories');
  const otherAverages = averageEntries.filter(([key]) => key !== 'calories');
  const targetFor = useMemo(() => targetLookup(plan, overview?.targets), [plan, overview]);
  const onTarget = useMemo(() => daysOnTarget(counted, targetFor), [counted, targetFor]);

  const loggedIn = (report) => report?.days_logged || report?.daily?.length || 0;
  const loggedDays = loggedIn(overview);
  // Meal totals arrive summed over the window, not day by day, so a short day
  // cannot be taken out of them. Today can: its window ends yesterday.
  const mealDays = loggedIn(finished);
  const rangeDays = overview?.range?.days ?? days;

  const hasTarget = Boolean(targetFor(today, 'calories'));

  const mealRows = useMemo(() => {
    if (!finished?.meals || !mealDays) return [];
    const known = MEAL_ORDER.filter((m) => finished.meals[m]);
    const others = Object.keys(finished.meals).filter((m) => !MEAL_ORDER.includes(m));
    return [...known, ...others].map((meal) => {
      const stats = finished.meals[meal] || {};
      const protein = Number(stats.protein);
      return {
        meal,
        label: mealLabel(meal),
        calories: commas((stats.calories || 0) / mealDays),
        // Only said when the report carries it — "protein 0g" for a missing
        // field would be a made-up number.
        protein: Number.isFinite(protein) ? Math.round(protein / mealDays) : null,
      };
    });
  }, [finished, mealDays]);

  // Nothing logged in the range: the summary panel says so in its own words
  // rather than showing what the server wrote about an empty week.
  const nothingLogged = !loading && !!overview && loggedDays === 0;

  const rangeTitle = rangeTitleOf(days);

  // 12px between cards on a phone, 16px from md: the suite's spacing unit is 4px.
  const gap = { xs: 3, md: 4 };
  const grid2 = { display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', md: 'repeat(2, minmax(0, 1fr))' }, gap, alignItems: 'start' };
  const rowSx = (i) => ({ py: 2.5, borderTop: i === 0 ? 0 : (t) => `1px solid ${t.palette.divider}` });
  const highlights = Array.isArray(trends?.highlights) ? trends.highlights.filter(Boolean) : [];

  return (
    <Shell embedded={embedded}>
      {/* Under Trends the Food tab already says what this is; the sentence
          would only push the numbers down the screen. */}
      {!embedded && (
        <Typography sx={{ color: 'text.secondary', fontSize: '1.0625rem' }}>
          How your eating went.
        </Typography>
      )}

      {/* Food — the range toggle lives in this section's own header, because
          it governs this section, and nothing
          else (D-5). */}
      <Box
        component="section"
        aria-label="Food"
        data-testid="reports-food"
        sx={{ display: 'flex', flexDirection: 'column', gap }}
      >
        {/* No "Food" under the title: the tab above already says Food. */}
        <LabelPanel title={rangeTitle} level={1} titleComponent="h2">
          {/* The range, in words ("7 days", not "7d"). The theme draws the
              group as one segmented control; only the 44px tap floor is set
              here. The download lives at the foot of the page: it is not
              the first thing anyone came for. */}
          <Box sx={{ pb: 3 }}>
            <ToggleButtonGroup
              value={range}
              exclusive
              onChange={handleRangeChange}
              aria-label="How many days"
              sx={{ '& .MuiToggleButtonGroup-grouped': { minHeight: 44, minWidth: 44 } }}
            >
              {RANGE_OPTIONS.map((option) => (
                <ToggleButton key={option} value={option} sx={{ whiteSpace: 'nowrap' }}>
                  {`${option} days`}
                </ToggleButton>
              ))}
            </ToggleButtonGroup>
          </Box>

          {loading ? (
            <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}>
              <CircularProgress />
            </Box>
          ) : error ? (
            <GeekErrorState
              title="Couldn’t load your reports"
              error={error}
              onRetry={fetchReports}
            />
          ) : nothingLogged ? (
            /* A new person, or a range with nothing in it: said ONCE, here,
               instead of five cards each saying they are empty. */
            <Box data-testid="reports-empty" sx={{ pt: 2, pb: 1 }}>
              <Typography sx={{ fontWeight: 700, fontSize: '1.0625rem', lineHeight: 1.3 }}>
                {`Nothing logged in the last ${rangeDays} days`}
              </Typography>
              <Typography sx={{ color: 'text.secondary', fontSize: '0.9375rem', lineHeight: 1.5, mt: 1, mb: 4 }}>
                Log a few days and you’ll see how they compare here.
              </Typography>
              <Button component={RouterLink} to="/dashboard" variant="tonal" sx={{ minHeight: 44 }}>
                Log food
              </Button>
            </Box>
          ) : (
            <>
              {/* Calories is the one number on show. The other averages and
                  "how close" sit behind a tap: eight numbers and a scorecard
                  were the first thing anyone saw. */}
              <Typography data-testid="report-days-logged" variant="body2" sx={{ color: 'text.secondary', lineHeight: 1.5 }}>
                {counted.length ? 'Based on the days you logged.' : 'No full days to average yet.'}
              </Typography>
              {caloriesAverage && (
                <Box data-testid="average-calories" sx={{ py: 3 }}>
                  <Typography sx={{ fontSize: '0.8125rem', fontWeight: 600, color: 'text.secondary', lineHeight: 1.2, mb: 1 }}>
                    {metricLabels.calories}
                  </Typography>
                  <Typography sx={{ fontVariantNumeric: 'tabular-nums', fontSize: { xs: '1.75rem', sm: '2rem' }, lineHeight: 1, letterSpacing: '-0.02em', fontWeight: 700 }}>
                    {commas(caloriesAverage[1])}
                  </Typography>
                  <Typography sx={{ fontSize: '0.8125rem', color: 'text.secondary', mt: 1 }}>
                    a day
                  </Typography>
                </Box>
              )}
              <Box sx={{ mt: counted.length ? 0 : 3 }}>
                {counted.length > 0 && (
                  <Disclosure
                    label="Protein, carbs and more"
                    testId="report-more-toggle"
                    defaultOpen={opened.current.more}
                    onToggle={(value) => { opened.current.more = value; }}
                  >
                    {otherAverages.map(([key, value], i) => (
                      <Box
                        key={key}
                        data-testid={`average-${key}`}
                        sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 3, ...rowSx(i) }}
                      >
                        <Typography sx={{ fontWeight: 700, fontSize: '1rem' }}>
                          {metricLabels[key]}
                        </Typography>
                        <Typography sx={{ fontVariantNumeric: 'tabular-nums', fontSize: '1rem', whiteSpace: 'nowrap' }}>
                          {`${commas(value)}${metricUnits[key] || ''}`}
                          <Box component="span" sx={{ color: 'text.secondary' }}>{' a day'}</Box>
                        </Typography>
                      </Box>
                    ))}
                    <Typography data-testid="report-days-counted" variant="body2" sx={{ color: 'text.secondary', lineHeight: 1.5, mt: 3 }}>
                      {`Average of ${counted.length} logged ${counted.length === 1 ? 'day' : 'days'}. Today, and days with under ${FULL_DAY_CALORIES} calories logged, don’t count.`}
                    </Typography>
                    <Typography data-testid="report-estimates-note" variant="body2" sx={{ color: 'text.secondary', lineHeight: 1.5, mt: 2 }}>
                      Some of these numbers are our estimates. Older entries may be missing sodium, sugar or fiber.
                    </Typography>
                  </Disclosure>
                )}
                <Disclosure
                  label="How close to your target"
                  testId="report-close-toggle"
                  defaultOpen={opened.current.close}
                  onToggle={(value) => { opened.current.close = value; }}
                >
                  <Box data-testid="days-on-target">
                    <Typography component="h3" sx={{ fontWeight: 700, fontSize: '1rem', mb: 1 }}>
                      Days on target
                    </Typography>
                    {onTarget.length ? onTarget.map(({ metric, hit, of }, i) => (
                      <Box key={metric} data-testid={`on-target-${metric}`} sx={rowSx(i)}>
                        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 3 }}>
                          <Typography sx={{ fontWeight: 700, fontSize: '1rem' }}>
                            {metricLabels[metric]}
                          </Typography>
                          <Typography sx={{ fontVariantNumeric: 'tabular-nums', fontSize: '0.875rem', color: 'text.secondary', whiteSpace: 'nowrap' }}>
                            {`${hit} of ${of} days`}
                          </Typography>
                        </Box>
                        <LabelBar
                          value={(hit / of) * 100}
                          label={`${metricLabels[metric]}: ${hit} of ${of} days on target`}
                          height={8}
                          sx={{ mt: 2, mb: 0 }}
                        />
                      </Box>
                    )) : (
                      <Typography variant="body2" color="text.secondary">
                        {hasTarget ? 'No full days to count yet.' : 'Set a daily target and I’ll count the days you hit it.'}
                      </Typography>
                    )}
                    {onTarget.length > 0 && (
                      <Typography data-testid="on-target-band" variant="body2" sx={{ color: 'text.secondary', lineHeight: 1.5, mt: 2 }}>
                        {`${plan ? ON_TARGET_WORDS : ON_TARGET_AVERAGE_WORDS} Today, and days with under ${FULL_DAY_CALORIES} calories logged, don’t count.`}
                      </Typography>
                    )}
                  </Box>
                </Disclosure>
              </Box>
            </>
          )}
        </LabelPanel>

        {!loading && !error && !nothingLogged && (
          <>
            <DayRibbon
              daily={overview?.daily || []}
              targetFor={(ymd) => targetFor(ymd, 'calories')}
              today={today}
              rangeLabel={overview?.range ? formatSpan(overview.range.start, overview.range.end) : null}
            />

            <Box sx={grid2}>
              {/* Calories by meal */}
              <LabelPanel title="Calories by meal, average per day" data-testid="meal-breakdown">
                {mealRows.length ? mealRows.map((row, i) => (
                  <Typography
                    key={row.meal}
                    data-testid="meal-row"
                    sx={{
                      fontVariantNumeric: 'tabular-nums',
                      fontSize: '1rem',
                      ...rowSx(i),
                    }}
                  >
                    <Box component="span" sx={{ fontWeight: 700 }}>{row.label}</Box>
                    {` · ${row.calories} cal a day`}
                    {row.protein !== null && (
                      <Box component="span" sx={{ color: 'text.secondary' }}>{` · protein ${row.protein}g`}</Box>
                    )}
                  </Typography>
                )) : (
                  <Typography variant="body2" color="text.secondary">
                    {finished ? 'No meals logged before today in this range.' : 'Couldn’t load this part. The rest of the report is up to date.'}
                  </Typography>
                )}
                {mealRows.length > 0 && (
                  <Typography data-testid="meal-days" variant="body2" sx={{ color: 'text.secondary', lineHeight: 1.5, mt: 1 }}>
                    Based on the days you logged.
                  </Typography>
                )}
              </LabelPanel>

              {/* Top foods */}
              <LabelPanel title="Your top foods">
                {overview?.topFoods?.length ? overview.topFoods.map((food, i) => (
                  <Box
                    key={food.name}
                    data-testid="top-food"
                    sx={{ ...rowSx(i), minWidth: 0 }}
                  >
                    <Typography sx={{ fontWeight: 700, fontSize: '1rem', overflowWrap: 'anywhere' }}>
                      {food.name}
                    </Typography>
                    <Typography sx={{ fontVariantNumeric: 'tabular-nums', fontSize: '0.875rem', color: 'text.secondary' }}>
                      {`${commas(food.calories)} cal over ${rangeDays} days · ${food.count} ${food.count === 1 ? 'time' : 'times'}`}
                    </Typography>
                  </Box>
                )) : (
                  <Typography variant="body2" color="text.secondary">
                    No repeated foods logged in this range.
                  </Typography>
                )}
              </LabelPanel>

              {/* What stands out: only when there is something to say (or
                  the read failed, which is said). An empty card saying
                  "nothing stands out" was one more thing to read past. */}
              {(trendsFailed || highlights.length > 0) && (
                <LabelPanel title="What stands out" data-testid="highlights">
                  {trendsFailed ? (
                    <Typography data-testid="highlights-failed" variant="body2" color="text.secondary">
                      Couldn’t load this part. The rest of the report is up to date.
                    </Typography>
                  ) : highlights.map((item, idx) => (
                    <Box key={idx} sx={{ display: 'flex', alignItems: 'flex-start', gap: 2, ...rowSx(idx) }}>
                      <TrendingUpIcon fontSize="small" sx={{ color: 'text.secondary', mt: 0.5 }} />
                      <Typography sx={{ fontSize: '1rem', lineHeight: 1.5 }}>
                        {item}
                      </Typography>
                    </Box>
                  ))}
                </LabelPanel>
              )}
            </Box>
          </>
        )}
      </Box>

      {/* The downloads, last and quiet: the days above, or a year of them. */}
      {!nothingLogged && !error && (
        <Box sx={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', columnGap: 4 }}>
          <Button
            variant="text"
            startIcon={<DownloadIcon />}
            onClick={() => handleExport(days)}
            disabled={exporting || loading}
            data-testid="reports-download"
            sx={{ minHeight: 44, fontWeight: 600, color: 'text.secondary' }}
          >
            {exporting ? 'Preparing your spreadsheet…' : 'Download as a spreadsheet'}
          </Button>
          <Button
            variant="text"
            onClick={() => handleExport(YEAR_DAYS)}
            disabled={exporting || loading}
            data-testid="reports-download-year"
            sx={{ minHeight: 44, fontWeight: 600, color: 'text.secondary' }}
          >
            Download the last year
          </Button>
        </Box>
      )}
    </Shell>
  );
};

export default Reports;

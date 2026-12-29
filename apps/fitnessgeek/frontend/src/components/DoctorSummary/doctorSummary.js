/**
 * What the doctor's summary says, as plain data: the page and the PDF both
 * draw this, so they cannot disagree. Facts the app holds and nothing else:
 * no advice, no AI, and a part that could not be read says so instead of
 * looking empty.
 */
import { localDateString } from '@geeksuite/utils';
import { bpAverage, inLastDays, MIN_AVERAGE_DAYS, readingDay, readingsWord } from '../BloodPressure/bpStats.js';
import { formatLocalTime, isDayResolutionInstant } from '../BloodPressure/bpTimeUtils.js';
import { currentAverage } from '../Weight/weightTrend.js';
import { BP_STAGES, categorizeBP } from '../../utils/bpUtils.js';
import { dayRange, shortDay } from '../../utils/dates.js';
import { stoppedMeds, tidyDrugName } from '../../utils/medExport.js';
import { medName, scheduleWords } from '../../utils/medSchedule.js';
import { bpStageWords } from '../../utils/plainWords.js';

const FAILED = 'Couldn’t be loaded, so it is missing from this summary.';

// ── Blood pressure ─────────────────────────────────────────────────────────

/** "5:42 AM", with an ordinary space (some browsers put a narrow one in). */
const timeOf = (log) => formatLocalTime(log.measured_at).replace(/\s/g, ' ');
const whenOf = (log) => [shortDay(readingDay(log)), timeOf(log)].filter(Boolean).join(', ');
const pair = (r) => `${r.systolic}/${r.diastolic}`;

/** "128/82 (from 14 readings)", or why there is no average. */
function averageText(logs) {
  const avg = bpAverage(logs);
  if (!avg) return 'No readings';
  return avg.enough
    ? `${pair(avg)}, from ${readingsWord(avg.count)}`
    : `Too few to average: ${readingsWord(avg.count)} on ${avg.days} ${avg.days === 1 ? 'day' : 'days'}`;
}

const hourOf = (log) => (log.measured_at && !isDayResolutionInstant(log.measured_at) ? new Date(log.measured_at).getHours() : null);
const between = (from, to) => (log) => { const h = hourOf(log); return h !== null && h >= from && h < to; };

function bloodPressureSection(logs) {
  const heading = 'Blood pressure';
  if (!logs) return { heading, lines: [], note: FAILED };
  if (!logs.length) return { heading, lines: [], note: 'No readings in these dates.' };
  const extreme = (sign) => logs.reduce((best, l) => {
    const by = sign * (l.systolic - best.systolic) || sign * (l.diastolic - best.diastolic);
    return by > 0 ? l : best;
  });
  const highest = extreme(1);
  const lowest = extreme(-1);
  return {
    heading,
    lines: [
      ['Average', averageText(logs)],
      ['Morning average (4 AM to noon)', averageText(logs.filter(between(4, 12)))],
      ['Evening average (5 PM to midnight)', averageText(logs.filter(between(17, 24)))],
      ['Highest', `${pair(highest)} on ${whenOf(highest)}`],
      ['Lowest', `${pair(lowest)} on ${whenOf(lowest)}`],
    ],
    note: `Home readings in mmHg. An average needs readings on at least ${MIN_AVERAGE_DAYS} days.`,
  };
}

const RANGES = {
  [BP_STAGES.NORMAL]: 'under 120 and under 80',
  [BP_STAGES.ELEVATED]: '120–129 and under 80',
  [BP_STAGES.STAGE_1]: '130–139 or 80–89',
  [BP_STAGES.STAGE_2]: '140 or more, or 90 or more',
  [BP_STAGES.CRISIS]: 'over 180, or over 120',
};
const stageOf = (l) => categorizeBP(l.systolic, l.diastolic).stage;

/** Every range with its count, zeros too: "none" is an answer. */
const rangesSection = (logs) => ({
  heading: 'Readings by range',
  lines: Object.entries(RANGES).map(([stage, range]) => [
    `${bpStageWords(stage).label}: ${range}`,
    readingsWord(logs.filter((l) => stageOf(l) === stage).length),
  ]),
});

const readingRow = (l) => ({
  when: whenOf(l),
  value: pair(l),
  pulse: Number(l.pulse) > 0 ? `pulse ${l.pulse}` : '',
  veryHigh: stageOf(l) === BP_STAGES.CRISIS,
});

// ── Medications ────────────────────────────────────────────────────────────

const squash = (s) => String(s).toLowerCase().replace(/\s/g, '');

/** The amount, unless the name already says it. The drug database stores a
 * whole product name as the strength ("Lisinopril 10 MG Oral Tablet"). */
function strengthOf(med, name) {
  const stored = med.strength || (med.dose_value ? `${med.dose_value} ${med.dose_unit || ''}`.trim() : '');
  const amount = /\d[\d.,]*\s*(?:mg|mcg|g|ml|meq|units?|iu|%)(?:\s*\/\s*[\d.]*\s*\w+)?/i.exec(stored)?.[0] || stored;
  return amount && !squash(name).includes(squash(amount)) ? tidyDrugName(amount) : '';
}

const nameAndStrength = (med) => [tidyDrugName(medName(med)), strengthOf(med, medName(med))].filter(Boolean).join(' ');

function medicationSection(meds) {
  const heading = 'Medications and supplements';
  if (!meds) return { heading, lines: [], note: FAILED };
  if (!meds.length) return { heading, lines: [], note: 'None listed in FitnessGeek.' };
  const stopped = stoppedMeds(meds);
  return {
    heading,
    lines: [
      ...meds.filter((m) => !m.stopped_on).map((m) => [nameAndStrength(m), scheduleWords(m)]),
      ...stopped.map((m) => [nameAndStrength(m), `Stopped ${shortDay(m.stopped_on, undefined, { withYear: true })}`]),
    ],
  };
}

// ── Weight ─────────────────────────────────────────────────────────────────

function weightSection(logs, first) {
  const heading = 'Weight';
  if (!logs) return { heading, lines: [], note: FAILED };
  const day = (l) => readingDay(l);
  const days = logs.filter((l) => Number(l?.weight_value) > 0).map(day).filter((d) => d >= first).sort();
  if (!days.length) return { heading, lines: [], note: 'No weigh-ins in these dates.' };
  // The Weight page's own number (weightTrend.js), as it stood on a day.
  const on = (ymd) => currentAverage(logs.filter((l) => l && day(l) <= ymd));
  const [from, to] = [days[0], days[days.length - 1]];
  const [start, end] = [on(from), on(to)];
  const note = '7-day averages, the same figure the Weight page shows.';
  if (from === to) return { heading, lines: [[shortDay(to), `${end.toFixed(1)} lb`]], note };
  // From the two printed figures, so the page always adds up.
  const change = Number(end.toFixed(1)) - Number(start.toFixed(1));
  return {
    heading,
    lines: [
      [`Start, ${shortDay(from)}`, `${start.toFixed(1)} lb`],
      [`End, ${shortDay(to)}`, `${end.toFixed(1)} lb`],
      ['Change', Math.abs(change) < 0.05 ? 'None' : `${change < 0 ? 'Down' : 'Up'} ${Math.abs(change).toFixed(1)} lb`],
    ],
    note,
  };
}

/**
 * @param {{days: number, today?: string, name?: string, details?: string,
 *   bp: object[]|null, meds: object[]|null, weights: object[]|null}} input
 *   `null` for a list means it could not be read.
 */
export function buildDoctorSummary({ days, today = localDateString(), name = '', details = '', bp, meds, weights }) {
  const first = localDateStringBefore(today, days - 1);
  const readings = bp && inLastDays(bp, days, today)
    .filter((l) => readingDay(l) <= today)
    .map((l) => ({ ...l, systolic: Number(l.systolic), diastolic: Number(l.diastolic) }));
  const period = dayRange(first, today, today);
  return {
    title: 'Health summary',
    name,
    details,
    period: /\d{4}/.test(period) ? period : `${period}, ${today.slice(0, 4)}`,
    made: `Made with FitnessGeek on ${shortDay(today, today, { withYear: true })}. Everything here was recorded at home.`,
    sections: [
      bloodPressureSection(readings),
      ...(readings?.length ? [rangesSection(readings)] : []),
      medicationSection(meds),
      weightSection(weights, first),
    ],
    readings: (readings || []).map(readingRow),
  };
}

/** `n` calendar days before a YYYY-MM-DD. */
export const localDateStringBefore = (ymd, n) => new Date(Date.parse(`${ymd}T00:00:00Z`) - n * 86400000).toISOString().slice(0, 10);

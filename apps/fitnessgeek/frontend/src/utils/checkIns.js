/**
 * The day's check-ins (DOCS/SIMPLE_AND_FULL_PLAN.md item 6): the Today strip,
 * "Weighed ✓ · Blood pressure +". Medications are not a check-in: their ticks
 * sit on the meal cards (utils/medSchedule.js).
 *
 * Pure, so the states can be pinned without a network.
 */
import { rowDay } from './experience.js';

const onDay = (rows, day) => (Array.isArray(rows) ? rows : []).some((row) => rowDay(row) === day);

/** The list was read and holds nothing. A failed or unknown read is not this. */
export const neverTakenBP = (bloodPressures) => Array.isArray(bloodPressures) && bloodPressures.length === 0;

/**
 * The Today strip's two check-ins.
 *
 * `weights: null` (or `bloodPressures: null`) means the read FAILED and there
 * was nothing from before to show: that check-in is left out rather than
 * offered as "Weigh in +" — a failed read is not an empty day (review L1).
 * An empty array, or no key at all, is a day with none. The one difference:
 * an empty blood pressure list is a person who has never logged one, and is
 * not asked every day (neverTakenBP). The Pressure tab is how to start.
 *
 * @param {{weights?: object[]|null, bloodPressures?: object[]|null, today: string}} input
 * @returns {{id: string, label: string, done: boolean, value: string, spoken: string, to: string}[]}
 */
export function todayStrip({ weights, bloodPressures, today }) {
  const weighed = onDay(weights, today);
  const bp = onDay(bloodPressures, today);
  // Not done yet is an action, not a status (review Phase 1.8): "Weigh in"
  // and "Log BP" open the quick-add directly; done reads "Weighed ✓".
  return [
    weights !== null && {
      id: 'weight',
      label: weighed ? 'Weighed' : 'Weigh in',
      done: weighed,
      value: weighed ? '✓' : '+',
      spoken: weighed ? 'Weighed today' : 'Weigh in. Not weighed yet today',
      to: weighed ? '/weight' : '/weight?add=1',
    },
    bloodPressures !== null && !neverTakenBP(bloodPressures) && {
      id: 'bp',
      // Never the abbreviation: a new person does not know "BP".
      label: 'Blood pressure',
      done: bp,
      value: bp ? '✓' : '+',
      spoken: bp ? 'Blood pressure taken today' : 'Log blood pressure. None yet today',
      to: bp ? '/blood-pressure' : '/blood-pressure?add=1',
    },
  ].filter(Boolean);
}

/** When a reading was taken: its own time, else its calendar day. */
const readingTime = (row) => {
  const raw = row?.measured_at ?? row?.log_date ?? row?.date ?? null;
  const t = raw ? new Date(raw).getTime() : NaN;
  return Number.isFinite(t) ? t : -Infinity;
};

/**
 * The newest blood pressure reading by when it was TAKEN (measured_at), not
 * by its calendar day: two readings on one day are sorted by time, so the
 * evening reading is "current", not the morning one.
 */
export function newestReading(rows) {
  const list = Array.isArray(rows) ? rows : [];
  let best = null;
  for (const row of list) {
    if (!row) continue;
    if (best === null || readingTime(row) > readingTime(best)) best = row;
  }
  return best;
}

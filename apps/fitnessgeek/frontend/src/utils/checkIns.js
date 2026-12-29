/**
 * The day's check-ins (DOCS/SIMPLE_AND_FULL_PLAN.md item 6): the Today strip
 * — "Weighed ✓ · BP — · Meds 2 of 3" — and the "Did you take your meds?"
 * checklist it counts.
 *
 * Pure, so the states can be pinned without a network.
 */
import { MED_TIME_OF_DAY_LABELS } from './medSlots.js';
import { rowDay } from './experience.js';
import { localDateString } from '@geeksuite/utils';
import { isDueOn, latestTicks, logMedId, medName, scheduleOn } from './medSchedule.js';

const onDay = (rows, day) => (Array.isArray(rows) ? rows : []).some((row) => rowDay(row) === day);

/**
 * What there is to tick on `day` (the device's calendar day, YYYY-MM-DD).
 *
 * One dose per (medication, time of day) due that day. A medication that is
 * not due, or was stopped by then, is left out. One taken only when needed is
 * in `items` with `asNeeded: true` and is never in `taken` or `total`.
 *
 * A medication with no times set is
 * one daily dose — written under 'morning', the first slot, because a dose
 * log must name one — and shown with no time label.
 *
 * Status is the NEWEST log for that dose today: a tick writes `taken: true`,
 * an untick writes `taken: false`. The backend has no delete for a dose log,
 * and does not need one — the latest answer is the answer.
 *
 * @returns {{items: object[], taken: number, total: number}}
 */
export function medsChecklist(meds = [], logs = [], day = localDateString()) {
  const latest = latestTicks(logs, (log) => `${logMedId(log)}|${log.time_of_day}`);

  const items = [];
  for (const med of Array.isArray(meds) ? meds : []) {
    const medId = String(med?.id || med?._id || '');
    if (!medId) continue;
    const schedule = scheduleOn(med, day);
    const asNeeded = schedule.kind === 'as_needed';
    if (!asNeeded && !isDueOn(schedule, day)) continue;
    const slots = !asNeeded && schedule.times.length ? schedule.times : [null];
    for (const slot of slots) {
      const stored = slot || 'morning';
      items.push({
        key: `${medId}|${stored}`,
        medId,
        name: medName(med),
        slot: stored,
        slotLabel: slot ? MED_TIME_OF_DAY_LABELS[slot] || slot : null,
        taken: latest.has(`${medId}|${stored}`) && latest.get(`${medId}|${stored}`).taken !== false,
        asNeeded,
      });
    }
  }
  const due = items.filter((i) => !i.asNeeded);
  return { items, taken: due.filter((i) => i.taken).length, total: due.length };
}

/**
 * The Today strip's three check-ins.
 *
 * `weights: null` (or `bloodPressures: null`) means the read FAILED and there
 * was nothing from before to show: that check-in is left out rather than
 * offered as "Weigh in +" — a failed read is not an empty day (review L1).
 * An empty array, or no key at all, is a day with none.
 *
 * @param {{weights?: object[]|null, bloodPressures?: object[]|null, meds?: {taken: number, total: number, unknown?: boolean}|null, today: string}} input
 * @returns {{id: string, label: string, done: boolean, value: string, spoken: string, to: string}[]}
 */
export function todayStrip({ weights, bloodPressures, meds, today }) {
  const weighed = onDay(weights, today);
  const bp = onDay(bloodPressures, today);
  // Not done yet is an action, not a status (review Phase 1.8): "Weigh in"
  // and "Log BP" open the quick-add directly; done reads "Weighed ✓".
  const items = [
    weights !== null && {
      id: 'weight',
      label: weighed ? 'Weighed' : 'Weigh in',
      done: weighed,
      value: weighed ? '✓' : '+',
      spoken: weighed ? 'Weighed today' : 'Weigh in. Not weighed yet today',
      to: weighed ? '/weight' : '/weight?add=1',
    },
    bloodPressures !== null && {
      id: 'bp',
      // Never the abbreviation: a new person does not know "BP".
      label: 'Blood pressure',
      done: bp,
      value: bp ? '✓' : '+',
      spoken: bp ? 'Blood pressure taken today' : 'Log blood pressure. None yet today',
      to: bp ? '/blood-pressure' : '/blood-pressure?add=1',
    },
  ].filter(Boolean);
  // No medications, no meds check-in: "Meds 0 of 0" is noise.
  if (meds && meds.total > 0 && meds.unknown) {
    // The dose logs could not be read: say so, never "0 of 3" — a count of
    // zero invites a second dose (SUITE_REVIEW_2026-11 FitnessGeek #3).
    items.push({
      id: 'meds',
      label: 'Meds',
      done: false,
      value: '?',
      spoken: 'Couldn’t check which medications are taken today',
      to: '/medications',
    });
  } else if (meds && meds.total > 0) {
    const all = meds.taken >= meds.total;
    items.push({
      id: 'meds',
      label: 'Meds',
      done: all,
      value: all ? '✓' : `${meds.taken} of ${meds.total}`,
      spoken: all ? 'All medications taken today' : `${meds.taken} of ${meds.total} medications taken today`,
      to: '/medications',
    });
  }
  return items;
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

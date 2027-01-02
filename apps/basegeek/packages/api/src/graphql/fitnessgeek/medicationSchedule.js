/**
 * The write side of a medication's schedule: what `updateFitnessMedication`,
 * `stopFitnessMedication` and `restartFitnessMedication` store. Pure; the
 * field shapes are in packages/schemas/fitnessgeek/medication.js, and the
 * read side ("is it due that day?") is the app's utils/medSchedule.js.
 *
 * Whenever the schedule changes, the old one is kept in `past_schedules` with
 * the first day it no longer applied. Without that, changing a pill from
 * daily to Mondays would rewrite last month, and changing it back would turn
 * every other day into a missed dose.
 */
import medicationSchemaModule from '@geeksuite/schemas/fitnessgeek/medication';

const { MED_SCHEDULE_KINDS, MED_WEEKDAYS } = medicationSchemaModule;

const YMD = /^\d{4}-\d{2}-\d{2}$/;

/** A real calendar day as 'YYYY-MM-DD'. '2026-02-31' is not one. */
export const isCalendarDay = (value) => {
  if (typeof value !== 'string' || !YMD.test(value)) return false;
  const d = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
};

/** What is wrong with the schedule fields being sent, in words, or null. */
export const scheduleProblem = (input = {}, stored = null) => {
  const kind = input.schedule_kind !== undefined ? input.schedule_kind : stored?.schedule_kind;
  const days = input.schedule_days !== undefined ? input.schedule_days : stored?.schedule_days;
  if (kind != null && !MED_SCHEDULE_KINDS.includes(kind)) return 'That schedule isn’t one of the choices.';
  if ((days || []).some((d) => !MED_WEEKDAYS.includes(d))) return 'Those days don’t look right. Pick them again.';
  if (kind === 'some_days' && !days?.length) return 'Pick at least one day of the week.';
  return null;
};

const scheduleOf = (med) => ({
  kind: med.schedule_kind || 'daily',
  // Only "some days" has days; a leftover list on another kind means nothing.
  days: med.schedule_kind === 'some_days' ? [...(med.schedule_days || [])] : [],
  times: [...(med.times_of_day || [])],
});

const sameSchedule = (a, b) => a.kind === b.kind
  && [...a.days].sort().join() === [...b.days].sort().join()
  && [...a.times].sort().join() === [...b.times].sort().join();

/** The same medication: name (however typed), strength and schedule. */
export const sameMedication = (a, b) => {
  const text = (value) => String(value ?? '').trim().toLowerCase();
  return text(a.display_name) === text(b.display_name)
    && text(a.strength) === text(b.strength)
    && sameSchedule(scheduleOf(a), scheduleOf(b));
};

/**
 * Add an entry that applied up to (not including) `until`. A second change on
 * the same day adds nothing: the days before it are already accounted for.
 */
const closeSchedule = (past, entry) => {
  const last = past[past.length - 1];
  return last && last.until >= entry.until ? past : [...past, entry];
};

const pastOf = (med) => (med.past_schedules || []).map((p) => ({
  until: p.until, kind: p.kind, days: [...(p.days || [])], times: [...(p.times || [])],
}));

/** `past_schedules` after `input` is saved over `med` on `day`, or null when the schedule is unchanged. */
export const pastSchedulesAfterEdit = (med, input, day) => {
  const before = scheduleOf(med);
  const after = scheduleOf({
    schedule_kind: input.schedule_kind !== undefined ? input.schedule_kind : med.schedule_kind,
    schedule_days: input.schedule_days ?? med.schedule_days,
    times_of_day: input.times_of_day ?? med.times_of_day,
  });
  if (sameSchedule(before, after)) return null;
  // Edited while stopped: the old schedule ended the day it was stopped.
  const until = med.stopped_on && med.stopped_on < day ? med.stopped_on : day;
  return closeSchedule(pastOf(med), { until, ...before });
};

/**
 * `past_schedules` after starting again on `day`: the schedule it had until
 * it was stopped, then the gap, so the gap is never counted as missed doses.
 */
export const pastSchedulesAfterRestart = (med, day) => {
  const past = pastOf(med);
  if (!med.stopped_on || day <= med.stopped_on) return past; // stopped and undone the same day
  return closeSchedule(
    closeSchedule(past, { until: med.stopped_on, ...scheduleOf(med) }),
    { until: day, kind: 'stopped', days: [], times: [] },
  );
};

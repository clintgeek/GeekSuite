/**
 * When a medication is due, and what its dose log says about past days.
 *
 * Every day here is the device's own calendar day, 'YYYY-MM-DD'. A weekday is
 * read from the day's parts at local noon, never from `new Date('YYYY-MM-DD')`,
 * which is UTC midnight: the evening before, in the US.
 *
 * Stored fields (packages/schemas/fitnessgeek/medication.js):
 *   schedule_kind   null or 'daily' | 'some_days' | 'as_needed'
 *   schedule_days   for some_days: ['mon', …]
 *   stopped_on      the first day it was no longer taken, or null
 *   past_schedules  what the schedule was before each change, oldest first,
 *                   so a change today does not rewrite last month
 */
import { localDateString, localDateStringDaysAgo, utcDateString } from '@geeksuite/utils';
import { MED_TIME_OF_DAY_LABELS } from './medSlots.js';

/** Sunday first, as JavaScript's getDay() and a US calendar count. */
export const WEEKDAYS = Object.freeze([
  { value: 'sun', short: 'Sun', name: 'Sunday' },
  { value: 'mon', short: 'Mon', name: 'Monday' },
  { value: 'tue', short: 'Tue', name: 'Tuesday' },
  { value: 'wed', short: 'Wed', name: 'Wednesday' },
  { value: 'thu', short: 'Thu', name: 'Thursday' },
  { value: 'fri', short: 'Fri', name: 'Friday' },
  { value: 'sat', short: 'Sat', name: 'Saturday' },
]);

export const HISTORY_DAYS = 30;

const localNoon = (day) => {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d, 12);
};

/** 0 (Sunday) to 6 for a calendar day. */
export const weekdayIndex = (day) => localNoon(day).getDay();

/** The `count` days ending at `day`, oldest first. */
export const daysUpTo = (day, count) =>
  Array.from({ length: count }, (_, i) => localDateStringDaysAgo(count - 1 - i, localNoon(day)));

export const medIdOf = (med) => String(med?.id || med?._id || '');
export const medName = (med) => med?.display_name || med?.brand_name || med?.ingredient_name || 'Medication';
export const logMedId = (log) => String(log?.medication_id?._id || log?.medication_id?.id || log?.medication_id || '');

/** The schedule `med` had on `day`: { kind, days, times }. kind can be 'stopped'. */
export function scheduleOn(med, day) {
  const past = (med.past_schedules || []).find((p) => day < p.until);
  if (past) return { kind: past.kind, days: past.days || [], times: past.times || [] };
  if (med.stopped_on && day >= med.stopped_on) return { kind: 'stopped', days: [], times: [] };
  return { kind: med.schedule_kind || 'daily', days: med.schedule_days || [], times: med.times_of_day || [] };
}

/** Is there a dose to take on `day` under this schedule? */
export function isDueOn(schedule, day) {
  if (schedule.kind === 'some_days') return schedule.days.includes(WEEKDAYS[weekdayIndex(day)].value);
  return schedule.kind === 'daily';
}

/** The newest log for each key: a tick then an untick is not taken. */
export function latestTicks(logs, keyOf) {
  const latest = new Map();
  const sorted = [...(Array.isArray(logs) ? logs : [])].sort((a, b) =>
    String(a?.created_at || '').localeCompare(String(b?.created_at || '')));
  for (const log of sorted) {
    if (logMedId(log) && log.time_of_day) latest.set(keyOf(log), log);
  }
  return latest;
}

const list = (words) => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`);

/** "Every day, morning and evening", "Mondays", "Mon, Wed, Thu and Fri", "When needed". */
export function scheduleWords(med) {
  if (med.schedule_kind === 'as_needed') return 'When needed';
  const times = Object.keys(MED_TIME_OF_DAY_LABELS)
    .filter((slot) => (med.times_of_day || []).includes(slot))
    .map((slot) => MED_TIME_OF_DAY_LABELS[slot].toLowerCase());
  let days = 'Every day';
  if (med.schedule_kind === 'some_days') {
    const picked = WEEKDAYS.filter((d) => (med.schedule_days || []).includes(d.value));
    days = list(picked.map((d) => (picked.length > 3 ? d.short : `${d.name}s`)));
  }
  return times.length ? `${days}, ${list(times)}` : days;
}

/** The day it was added, or '' when that is not known. */
const addedOn = (med) => localDateString(med.created_at);

const dayKey = (log) => `${logMedId(log)}|${utcDateString(log.log_date)}`;

/**
 * The last `count` days of one medication, oldest first:
 *   { day, state, due, taken, total }
 * state:
 *   taken    every dose that day was ticked (or a tick on a day it wasn't due)
 *   some     some of the day's doses were
 *   missed   due, and nothing ticked
 *   waiting  today, not all ticked yet: neither taken nor missed
 *   not_due  not one of its days, only when needed, or stopped
 *   before   before it was added
 * `due` is whether the day counts in "Taken 26 of 30 days it was due".
 */
export function doseHistory(med, logs, today, count = HISTORY_DAYS) {
  const mine = (Array.isArray(logs) ? logs : []).filter((log) => logMedId(log) === medIdOf(med));
  const latest = latestTicks(mine, (log) => `${dayKey(log)}|${log.time_of_day}`);
  const ticks = new Map();
  for (const log of latest.values()) {
    if (log.taken !== false) ticks.set(utcDateString(log.log_date), (ticks.get(utcDateString(log.log_date)) || 0) + 1);
  }
  const added = addedOn(med);
  return daysUpTo(today, count).map((day) => {
    const schedule = scheduleOn(med, day);
    const isDue = isDueOn(schedule, day);
    const total = isDue ? Math.max(1, schedule.times.length) : 0;
    // Any slot counts: moving a pill from morning to evening doesn't undo it.
    const ticked = ticks.get(day) || 0;
    const before = Boolean(added) && day < added;
    const done = ticked > 0 && ticked >= total;
    let state = 'missed';
    if (done) state = 'taken';
    else if (before) state = 'before';
    else if (!isDue) state = 'not_due';
    else if (day === today) state = 'waiting';
    else if (ticked > 0) state = 'some';
    return { day, state, due: isDue && !before && state !== 'waiting', taken: Math.min(ticked, total || ticked), total };
  });
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** One line for a history: "Taken 26 of the 30 days it was due." */
export function historySummary(history) {
  const due = history.filter((d) => d.due);
  const taken = due.filter((d) => d.state === 'taken').length;
  const some = due.filter((d) => d.state === 'some').length;
  const extra = history.filter((d) => d.state === 'taken' && d.total === 0).length;
  if (!due.length) {
    if (extra) return `Taken on ${plural(extra, 'day')} in the last ${history.length}.`;
    return `Nothing ticked in the last ${history.length} days, and nothing was due.`;
  }
  const parts = [due.length === 1
    ? `It was due on 1 day, and ${taken ? 'was taken' : 'wasn’t ticked as taken'}.`
    : `Taken ${taken} of the ${due.length} days it was due.`];
  if (some) parts.push(`Some of the doses on ${plural(some, 'other day')}.`);
  if (extra) parts.push(`Also taken on ${plural(extra, 'day')} it wasn’t due.`);
  return parts.join(' ');
}

/**
 * Every dose of `meds` over the last `count` days, for the CSV: one row for
 * each dose that was due, and one for each tick that wasn't.
 * { day, med, slot, due, taken: 'yes' | 'no' | 'not yet', tickedAt }
 */
export function doseRows(meds, logs, today, count) {
  const latest = latestTicks(logs, (log) => `${dayKey(log)}|${log.time_of_day}`);
  const rows = [];
  for (const day of daysUpTo(today, count)) {
    for (const med of meds) {
      const schedule = scheduleOn(med, day);
      const added = addedOn(med);
      const isDue = isDueOn(schedule, day) && !(added && day < added);
      const dueSlots = !isDue ? [] : schedule.times.length ? schedule.times : ['morning'];
      const timed = isDue && schedule.times.length > 0;
      for (const slot of Object.keys(MED_TIME_OF_DAY_LABELS)) {
        const log = latest.get(`${medIdOf(med)}|${day}|${slot}`);
        const ticked = Boolean(log) && log.taken !== false;
        const due = dueSlots.includes(slot);
        if (!due && !ticked) continue;
        rows.push({
          day,
          med,
          slot: timed ? MED_TIME_OF_DAY_LABELS[slot] : '',
          due,
          taken: ticked ? 'yes' : day === today ? 'not yet' : 'no',
          tickedAt: ticked ? log.created_at || null : null,
        });
      }
    }
  }
  return rows;
}

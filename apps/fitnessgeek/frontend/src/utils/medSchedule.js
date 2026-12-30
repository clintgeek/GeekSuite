/**
 * When a medication is taken, in words, and what there is to tick on a day.
 *
 * Every day here is the device's own calendar day, 'YYYY-MM-DD'. A weekday is
 * read from the day's parts at local noon, never from `new Date('YYYY-MM-DD')`,
 * which is UTC midnight: the evening before, in the US.
 *
 * Stored fields (packages/schemas/fitnessgeek/medication.js):
 *   times_of_day    some of 'morning' | 'afternoon' | 'evening' | 'bedtime'
 *   schedule_kind   null or 'daily' | 'some_days' | 'as_needed'
 *   schedule_days   for some_days: ['mon', …]
 *   stopped_on      the first day it was no longer taken, or null
 *   past_schedules  what the schedule was before each change, oldest first
 */
import { localDateStringDaysAgo } from '@geeksuite/utils';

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

/**
 * The four times of day, in order, and the meal each one's tick sits with on
 * Today. Bedtime has no meal: its tick comes after the last one.
 */
export const MED_SLOTS = Object.freeze([
  { slot: 'morning', label: 'Morning', meal: 'breakfast' },
  { slot: 'afternoon', label: 'Afternoon', meal: 'lunch' },
  { slot: 'evening', label: 'Evening', meal: 'dinner' },
  { slot: 'bedtime', label: 'Bedtime', meal: null },
]);

const localNoon = (day) => {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d, 12);
};

/** 0 (Sunday) to 6 for a calendar day. */
export const weekdayIndex = (day) => localNoon(day).getDay();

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

/** Is there a dose to take on `day` under this schedule? Never for "only when needed". */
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
const capital = (words) => words.charAt(0).toUpperCase() + words.slice(1);

/** "Morning and bedtime", "Mondays, morning", "Every day", "Only when needed". */
export function scheduleWords(med) {
  if (med.schedule_kind === 'as_needed') return 'Only when needed';
  const times = list(MED_SLOTS.filter(({ slot }) => (med.times_of_day || []).includes(slot)).map(({ label }) => label.toLowerCase()));
  if (med.schedule_kind === 'some_days') {
    const picked = WEEKDAYS.filter((d) => (med.schedule_days || []).includes(d.value));
    const days = list(picked.map((d) => (picked.length > 3 ? d.short : `${d.name}s`)));
    return times ? `${days}, ${times}` : days;
  }
  return times ? capital(times) : 'Every day';
}

/**
 * Ticks are written for today and yesterday only. Any other day shows no
 * medication row at all.
 */
export const canTickOn = (day, today) =>
  Boolean(day) && (day === today || day === localDateStringDaysAgo(1, localNoon(today)));

/**
 * What there is to tick on `day`, one entry for each time of day that has a
 * medication due, in order:
 *   { slot, label, meal, names, meds: [{ medId, name, taken }], checked }
 *
 * "Only when needed", stopped, and not-one-of-its-days medications are left
 * out, and a time of day with nothing due is not in the list at all.
 *
 * A medication with no time of day set (every one saved before times were
 * asked for) goes with the morning ones: its ticks were always stored under
 * 'morning', because a dose log must name a time.
 *
 * `checked` is true only when every one of them is ticked. Status is the
 * NEWEST log for that medication and time: a tick writes `taken: true`, an
 * untick writes `taken: false`.
 */
export function medSlotsOn(meds = [], logs = [], day) {
  const latest = latestTicks(logs, (log) => `${logMedId(log)}|${log.time_of_day}`);
  const due = new Map(MED_SLOTS.map(({ slot }) => [slot, []]));
  for (const med of Array.isArray(meds) ? meds : []) {
    const medId = medIdOf(med);
    if (!medId) continue;
    const schedule = scheduleOn(med, day);
    if (!isDueOn(schedule, day)) continue;
    const slots = schedule.times.filter((slot) => due.has(slot));
    for (const slot of slots.length ? slots : ['morning']) {
      const log = latest.get(`${medId}|${slot}`);
      due.get(slot).push({ medId, name: medName(med), taken: Boolean(log) && log.taken !== false });
    }
  }
  return MED_SLOTS
    .map(({ slot, label, meal }) => {
      const inSlot = due.get(slot).sort((a, b) => a.name.localeCompare(b.name));
      return {
        slot,
        label: `${label} medication`,
        meal,
        names: inSlot.map((m) => m.name).join(', '),
        meds: inSlot,
        checked: inSlot.length > 0 && inSlot.every((m) => m.taken),
      };
    })
    .filter((row) => row.meds.length > 0);
}

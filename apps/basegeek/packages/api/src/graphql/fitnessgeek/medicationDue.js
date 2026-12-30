/**
 * "Is there anything to take in this slot, and has it been ticked?" The read
 * side of a medication's schedule, for the reminders. Pure.
 *
 * The rule is the app's (frontend utils/medSchedule.js and checkIns.js), which
 * can't be imported from here. `fitnessgeekMedicationDue.test.js` runs both
 * over the same cases and fails when they disagree: change them together.
 *
 * Every day is a calendar day, 'YYYY-MM-DD', never an instant.
 */
const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const weekdayOf = (day) => WEEKDAYS[new Date(`${day}T00:00:00.000Z`).getUTCDay()];

/** The schedule `med` had on `day`: { kind, days, times }. kind can be 'stopped'. */
export function scheduleOn(med, day) {
  const past = (med.past_schedules || []).find((p) => day < p.until);
  if (past) return { kind: past.kind, days: past.days || [], times: past.times || [] };
  if (med.stopped_on && day >= med.stopped_on) return { kind: 'stopped', days: [], times: [] };
  return { kind: med.schedule_kind || 'daily', days: med.schedule_days || [], times: med.times_of_day || [] };
}

/**
 * The slots with a dose to take on `day`. None when it is not one of its days,
 * was stopped or removed, or is only taken when needed. One with no times set
 * is one daily dose, which the app shows and ticks under 'morning'.
 */
export function dueSlots(med, day) {
  if (med.deleted_at) return [];
  const { kind, days, times } = scheduleOn(med, day);
  const due = kind === 'daily' || (kind === 'some_days' && days.includes(weekdayOf(day)));
  if (!due) return [];
  return times.length ? [...times] : ['morning'];
}

/**
 * Is a dose due in `slot` on `day` still not ticked? `logs` are that day's.
 * The newest log for a dose is the answer: a tick then an untick is not taken.
 */
export function slotOutstanding(meds, logs, slot, day) {
  const taken = new Map();
  const inOrder = logs
    .filter((log) => log.time_of_day === slot)
    .sort((a, b) => new Date(a.created_at || 0) - new Date(b.created_at || 0));
  for (const log of inOrder) taken.set(String(log.medication_id), log.taken !== false);
  return meds.some((med) => dueSlots(med, day).includes(slot) && !taken.get(String(med._id)));
}

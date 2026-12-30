/**
 * The reminders' "is it due, is it ticked?" (medicationDue.js) against the
 * app's own (frontend utils/checkIns.js), over the same cases. They are two
 * copies of one rule; this fails when they part.
 */
import { dueSlots, slotOutstanding } from '../graphql/fitnessgeek/medicationDue.js';
import { medsChecklist } from '../../../../../fitnessgeek/frontend/src/utils/checkIns.js';

const MON = '2026-12-28';
const DAYS = ['2026-12-25', '2026-12-26', '2026-12-27', MON, '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01'];
const SLOTS = ['morning', 'afternoon', 'evening', 'bedtime'];
const med = (_id, extra = {}) => ({ _id, display_name: _id, times_of_day: [], schedule_days: [], past_schedules: [], ...extra });

const MEDS = [
  med('daily, no times'),
  med('daily, twice', { schedule_kind: 'daily', times_of_day: ['morning', 'bedtime'] }),
  med('kind null', { schedule_kind: null, times_of_day: ['evening'] }),
  med('mondays', { schedule_kind: 'some_days', schedule_days: ['mon'] }),
  med('weekend evenings', { schedule_kind: 'some_days', schedule_days: ['sat', 'sun'], times_of_day: ['evening'] }),
  med('when needed', { schedule_kind: 'as_needed', times_of_day: ['morning'] }),
  med('stopped on monday', { times_of_day: ['morning'], stopped_on: MON }),
  med('was daily, mondays since', {
    schedule_kind: 'some_days', schedule_days: ['mon'], times_of_day: ['evening'],
    past_schedules: [{ until: '2026-12-27', kind: 'daily', days: [], times: ['morning', 'evening'] }],
  }),
  med('stopped, then started again', {
    times_of_day: ['afternoon'],
    past_schedules: [
      { until: '2026-12-26', kind: 'daily', days: [], times: ['afternoon'] },
      { until: '2026-12-30', kind: 'stopped', days: [], times: [] },
    ],
  }),
];

const tick = (id, slot, taken = true, at = '08:00') =>
  ({ medication_id: id, time_of_day: slot, taken, created_at: `${MON}T${at}:00.000Z` });

test.each(MEDS.map((m) => [m._id, m]))('%s: due in the same slots as the app shows', (_id, m) => {
  for (const day of DAYS) {
    const shown = medsChecklist([m], [], day).items.filter((i) => !i.asNeeded).map((i) => i.slot);
    expect([day, dueSlots(m, day)]).toEqual([day, shown]);
  }
});

test.each([
  ['nothing ticked', []],
  ['one of the two ticked', [tick('daily, no times', 'morning')]],
  ['all of the morning ticked', [tick('daily, no times', 'morning'), tick('daily, twice', 'morning'), tick('mondays', 'morning')]],
  ['ticked, then unticked', [tick('daily, twice', 'bedtime', true, '09:00'), tick('daily, twice', 'bedtime', false, '09:05')]],
  ['unticked, then ticked, read back out of order', [tick('daily, twice', 'bedtime', true, '09:05'), tick('daily, twice', 'bedtime', false, '09:00')]],
  ['a tick on one only taken when needed', [tick('when needed', 'morning')]],
])('%s: outstanding in the same slots as the app shows', (_name, logs) => {
  const items = medsChecklist(MEDS, logs, MON).items.filter((i) => !i.asNeeded);
  for (const slot of SLOTS) {
    expect([slot, slotOutstanding(MEDS, logs, slot, MON)]).toEqual([slot, items.some((i) => i.slot === slot && !i.taken)]);
  }
});

test('the cases really cover both answers', () => {
  expect(dueSlots(MEDS[3], MON)).toEqual(['morning']);
  expect(dueSlots(MEDS[3], '2026-12-29')).toEqual([]);
  expect(slotOutstanding(MEDS, [], 'afternoon', MON)).toBe(false);
  expect(slotOutstanding(MEDS, [], 'bedtime', MON)).toBe(true);
});

test('one that was removed is never due (the app is not sent it at all)', () => {
  expect(dueSlots(med('gone', { deleted_at: new Date() }), MON)).toEqual([]);
});

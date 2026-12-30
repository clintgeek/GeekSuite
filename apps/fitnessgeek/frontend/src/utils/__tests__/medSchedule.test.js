/**
 * When a medication is due, which tick it belongs to on Today, and how its
 * schedule reads. Run in Chicago, late on a Monday evening, which is already
 * Tuesday in UTC.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { canTickOn, isDueOn, medSlotsOn, scheduleOn, scheduleWords } from '../medSchedule.js';
import { currentMeds, exportText, stoppedMeds, strengthWords } from '../medExport.js';

process.env.TZ = 'America/Chicago';

const MONDAY = '2026-12-28';
const TUESDAY = '2026-12-29';
const SUNDAY = '2026-12-27';
const med = (over = {}) => ({ id: 'm1', display_name: 'Lisinopril', times_of_day: ['morning'], created_at: '2026-01-01T12:00:00.000Z', ...over });
const tick = (id, slot, taken = true, at = '2026-12-28T14:00:00.000Z') => ({ medication_id: id, time_of_day: slot, taken, created_at: at });
const shape = (rows) => rows.map((r) => `${r.slot}:${r.names}:${r.checked}`);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  // Monday 28 December 2026, 21:30 in Chicago; Tuesday 03:30 in UTC.
  vi.setSystemTime(new Date('2026-12-29T03:30:00.000Z'));
});
afterEach(() => vi.useRealTimers());

describe('what is due', () => {
  it('a weekly medication is due on its weekday, on the device’s calendar, and on no other day', () => {
    const weekly = med({ schedule_kind: 'some_days', schedule_days: ['mon'] });
    expect(isDueOn(scheduleOn(weekly, MONDAY), MONDAY)).toBe(true);
    expect(isDueOn(scheduleOn(weekly, TUESDAY), TUESDAY)).toBe(false);
    expect(medSlotsOn([weekly], [], MONDAY)).toHaveLength(1);
    expect(medSlotsOn([weekly], [], TUESDAY)).toEqual([]);
  });

  it('a medication saved before schedules existed is due every day, null or absent', () => {
    for (const kind of [undefined, null, 'daily']) {
      expect(medSlotsOn([med({ schedule_kind: kind })], [], SUNDAY)).toHaveLength(1);
    }
  });

  it('a stopped one leaves on the stop day; the day before still has it', () => {
    const stopped = med({ stopped_on: MONDAY });
    expect(medSlotsOn([stopped], [], MONDAY)).toEqual([]);
    expect(medSlotsOn([stopped], [], SUNDAY)).toHaveLength(1);
  });

  it('yesterday is asked about under yesterday’s schedule, not today’s', () => {
    const moved = med({ times_of_day: ['evening'], past_schedules: [{ until: MONDAY, kind: 'daily', days: [], times: ['morning'] }] });
    expect(shape(medSlotsOn([moved], [], SUNDAY))).toEqual(['morning:Lisinopril:false']);
    expect(shape(medSlotsOn([moved], [], MONDAY))).toEqual(['evening:Lisinopril:false']);
  });
});

describe('one tick per time of day', () => {
  const lisinopril = med();
  const metformin = med({ id: 'm2', display_name: 'Metformin', times_of_day: ['morning', 'evening'] });
  const melatonin = med({ id: 'm3', display_name: 'Melatonin', times_of_day: ['bedtime'] });

  it('groups what is due by time of day, in the day’s order, each with its meal and its names', () => {
    const rows = medSlotsOn([melatonin, metformin, lisinopril], [], MONDAY);
    expect(rows.map((r) => [r.slot, r.label, r.meal, r.names])).toEqual([
      ['morning', 'Morning medication', 'breakfast', 'Lisinopril, Metformin'],
      ['evening', 'Evening medication', 'dinner', 'Metformin'],
      ['bedtime', 'Bedtime medication', null, 'Melatonin'],
    ]);
    expect(rows[0].meds.map((m) => m.medId)).toEqual(['m1', 'm2']);
  });

  it('a time of day with nothing due is not in the list at all', () => {
    expect(medSlotsOn([lisinopril], [], MONDAY).map((r) => r.slot)).toEqual(['morning']);
    expect(medSlotsOn([], [], MONDAY)).toEqual([]);
  });

  it('afternoon goes with lunch', () => {
    expect(medSlotsOn([med({ times_of_day: ['afternoon'] })], [], MONDAY)[0]).toMatchObject({ label: 'Afternoon medication', meal: 'lunch' });
  });

  it('one taken only when needed is never asked about', () => {
    const ibuprofen = med({ id: 'n', display_name: 'Ibuprofen', schedule_kind: 'as_needed', times_of_day: [] });
    expect(medSlotsOn([ibuprofen], [], MONDAY)).toEqual([]);
    expect(shape(medSlotsOn([lisinopril, ibuprofen], [], MONDAY))).toEqual(['morning:Lisinopril:false']);
    // Even one saved with a time by an older build.
    expect(medSlotsOn([{ ...ibuprofen, times_of_day: ['morning'] }], [tick('n', 'morning')], MONDAY)).toEqual([]);
  });

  it('one that is not due on the day is not in its row', () => {
    const weekly = med({ id: 'w', display_name: 'Ozempic', schedule_kind: 'some_days', schedule_days: ['tue'] });
    expect(shape(medSlotsOn([lisinopril, weekly], [], MONDAY))).toEqual(['morning:Lisinopril:false']);
    expect(shape(medSlotsOn([lisinopril, weekly], [], TUESDAY))).toEqual(['morning:Lisinopril, Ozempic:false']);
  });

  it('one with no time of day goes with the morning ones, where its ticks were always stored', () => {
    const vitamin = med({ id: 'v', display_name: 'Vitamin D', times_of_day: [] });
    expect(shape(medSlotsOn([vitamin], [tick('v', 'morning')], MONDAY))).toEqual(['morning:Vitamin D:true']);
  });

  it('is ticked only when every one in it is: some of them (older data) reads as not ticked', () => {
    expect(shape(medSlotsOn([lisinopril, metformin], [tick('m1', 'morning')], MONDAY))[0]).toBe('morning:Lisinopril, Metformin:false');
    const both = [tick('m1', 'morning'), tick('m2', 'morning')];
    expect(shape(medSlotsOn([lisinopril, metformin], both, MONDAY))).toEqual(['morning:Lisinopril, Metformin:true', 'evening:Metformin:false']);
  });

  it('a tick taken back is not ticked: the newest answer is the answer', () => {
    const logs = [tick('m1', 'morning', true, '2026-12-28T14:00:00.000Z'), tick('m1', 'morning', false, '2026-12-28T15:00:00.000Z')];
    expect(medSlotsOn([lisinopril], logs, MONDAY)[0].checked).toBe(false);
    expect(medSlotsOn([lisinopril], [...logs].reverse(), MONDAY)[0].checked).toBe(false);
  });

  it('reads a populated medication_id as well as a bare one', () => {
    expect(medSlotsOn([lisinopril], [{ ...tick('x', 'morning'), medication_id: { _id: 'm1' } }], MONDAY)[0].checked).toBe(true);
  });
});

describe('which days can be ticked', () => {
  it('today and yesterday, on the device’s calendar, and no other day', () => {
    expect(canTickOn(MONDAY, MONDAY)).toBe(true);
    expect(canTickOn(SUNDAY, MONDAY)).toBe(true);
    expect(canTickOn('2026-12-26', MONDAY)).toBe(false);
    expect(canTickOn(TUESDAY, MONDAY)).toBe(false);
    // Across a month and a year.
    expect(canTickOn('2026-12-31', '2027-01-01')).toBe(true);
    expect(canTickOn('2026-12-30', '2027-01-01')).toBe(false);
  });
});

describe('in words, and on paper', () => {
  it('says the schedule plainly', () => {
    expect(scheduleWords(med({ times_of_day: ['bedtime', 'morning'] }))).toBe('Morning and bedtime');
    expect(scheduleWords(med({ times_of_day: ['morning', 'afternoon', 'evening'] }))).toBe('Morning, afternoon and evening');
    expect(scheduleWords(med({ times_of_day: [] }))).toBe('Every day');
    expect(scheduleWords(med({ schedule_kind: 'some_days', schedule_days: ['mon'] }))).toBe('Mondays, morning');
    expect(scheduleWords(med({ schedule_kind: 'some_days', schedule_days: ['mon'], times_of_day: [] }))).toBe('Mondays');
    expect(scheduleWords(med({ schedule_kind: 'some_days', schedule_days: ['fri', 'mon', 'wed', 'thu'], times_of_day: [] }))).toBe('Mon, Wed, Thu and Fri');
    expect(scheduleWords(med({ schedule_kind: 'as_needed', times_of_day: [] }))).toBe('Only when needed');
  });

  it('leaves the strength out when the name already says it', () => {
    expect(strengthWords(med({ strength: '10 MG' }))).toBe('10 mg');
    expect(strengthWords(med({ display_name: 'Lisinopril 10 mg', strength: '10 MG' }))).toBe('');
    expect(strengthWords(med())).toBe('');
  });

  it('lists what is taken now once each, prescriptions first, and what was stopped apart', () => {
    const meds = [
      med({ id: 'v', display_name: 'Vitamin D', med_type: 'supplement', times_of_day: [] }),
      med({ id: 'm2', display_name: 'Metformin', strength: '500 MG', times_of_day: ['morning', 'evening'], stopped_on: '2026-12-03' }),
      med({ times_of_day: ['morning', 'bedtime'] }),
    ];
    expect(currentMeds(meds).map((m) => m.display_name)).toEqual(['Lisinopril', 'Vitamin D']);
    expect(stoppedMeds(meds).map((m) => m.display_name)).toEqual(['Metformin']);
    const text = exportText(meds);
    expect(text.split('STOPPED')[0]).toContain('- Lisinopril [RX] | Morning and bedtime');
    expect(text.match(/- Lisinopril/g)).toHaveLength(1);
    expect(text.split('STOPPED')[1]).toContain('- Metformin 500 mg [RX] | Stopped Dec 3, 2026');
    expect(text.split('STOPPED')[0]).not.toContain('Metformin');
  });
});

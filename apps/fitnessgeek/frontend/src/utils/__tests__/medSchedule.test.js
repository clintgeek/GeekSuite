/**
 * When a medication is due, and what its dose log says about past days
 * (REVIEW_2026-12 B5). Pinned at 9pm in Chicago, where UTC is already on
 * tomorrow: the hour this app has picked the wrong weekday before.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { localDateString } from '@geeksuite/utils';
import { medsChecklist, todayStrip } from '../checkIns.js';
import { doseHistory, doseRows, historySummary, scheduleWords } from '../medSchedule.js';
import { doseHistoryCsv, exportText } from '../medExport.js';

process.env.TZ = 'America/Chicago';

// Monday 28 December 2026, 9pm in Chicago; 03:00 on Tuesday in UTC.
const MONDAY_9PM = new Date('2026-12-29T03:00:00.000Z');
const MONDAY = '2026-12-28';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(MONDAY_9PM);
});
afterEach(() => vi.useRealTimers());

const WEEKLY = { id: 'w', display_name: 'Ozempic', times_of_day: [], schedule_kind: 'some_days', schedule_days: ['mon'] };
const NEEDED = { id: 'n', display_name: 'Ibuprofen', times_of_day: [], schedule_kind: 'as_needed', schedule_days: [] };
const DAILY = { id: 'd', display_name: 'Lisinopril', times_of_day: ['morning'] };
const OLD = '2026-01-01T18:00:00.000Z';
const tick = (id, day, { slot = 'morning', taken = true, at = `${day}T14:00:00.000Z` } = {}) =>
  ({ medication_id: id, log_date: `${day}T00:00:00.000Z`, time_of_day: slot, taken, created_at: at });
const names = (list) => list.items.map((i) => i.name);

describe('what is due', () => {
  it('the clock really is on Monday evening here and Tuesday in UTC', () => {
    expect(localDateString()).toBe(MONDAY);
    expect(new Date().toISOString().slice(0, 10)).toBe('2026-12-29');
  });

  it('a weekly medication is due on its weekday, on the device’s calendar, and on no other day', () => {
    expect(names(medsChecklist([WEEKLY], [], localDateString()))).toEqual(['Ozempic']);
    for (const day of ['2026-12-27', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03']) {
      expect(names(medsChecklist([WEEKLY], [], day))).toEqual([]);
    }
    expect(names(medsChecklist([WEEKLY], [], '2027-01-04'))).toEqual(['Ozempic']);
  });

  it('its times of day still make one dose each on a due day', () => {
    const med = { ...WEEKLY, times_of_day: ['morning', 'evening'] };
    expect(medsChecklist([med], [], MONDAY).total).toBe(2);
    expect(medsChecklist([med], [], '2026-12-29').total).toBe(0);
  });

  it('one taken when needed can be ticked, is never counted, and never blocks "all taken"', () => {
    const untouched = medsChecklist([DAILY, NEEDED], [tick('d', MONDAY)], MONDAY);
    expect(untouched.items.find((i) => i.asNeeded)).toMatchObject({ name: 'Ibuprofen', taken: false });
    expect(untouched).toMatchObject({ taken: 1, total: 1 });
    expect(todayStrip({ meds: untouched, today: MONDAY }).find((i) => i.id === 'meds').value).toBe('✓');
    const taken = medsChecklist([DAILY, NEEDED], [tick('n', MONDAY)], MONDAY);
    expect(taken.items.find((i) => i.asNeeded).taken).toBe(true);
    expect(taken).toMatchObject({ taken: 0, total: 1 });
  });

  it('a medication saved before schedules existed is due every day, null or absent', () => {
    for (const med of [DAILY, { ...DAILY, schedule_kind: null, schedule_days: [], stopped_on: null, past_schedules: [] }]) {
      for (const day of ['2026-12-27', MONDAY, '2026-12-29']) {
        expect(medsChecklist([med], [], day)).toMatchObject({ total: 1, items: [{ key: 'd|morning', slotLabel: 'Morning', taken: false }] });
      }
    }
  });

  it('a stopped one leaves on the stop day; the day before still has it', () => {
    const med = { ...DAILY, stopped_on: MONDAY };
    expect(names(medsChecklist([med], [], MONDAY))).toEqual([]);
    expect(names(medsChecklist([med], [], '2026-12-27'))).toEqual(['Lisinopril']);
  });
});

describe('history', () => {
  const states = (h) => Object.fromEntries(h.map((d) => [d.day, d.state]));

  it('days that were not due are neither taken nor missed', () => {
    const med = { ...WEEKLY, created_at: OLD };
    const h = doseHistory(med, [tick('w', '2026-12-21'), tick('w', '2026-12-14')], MONDAY);
    expect(h).toHaveLength(30);
    expect(h[0].day).toBe('2026-11-29');
    // Mondays: Nov 30, Dec 7, 14, 21, and today, which isn't over.
    expect(h.filter((d) => d.due).map((d) => d.day)).toEqual(['2026-11-30', '2026-12-07', '2026-12-14', '2026-12-21']);
    expect(states(h)).toMatchObject({ '2026-12-07': 'missed', '2026-12-14': 'taken', '2026-12-22': 'not_due', [MONDAY]: 'waiting' });
    expect(historySummary(h)).toBe('Taken 2 of the 4 days it was due.');
  });

  it('days before it was added are blank, by the device’s day, not UTC’s', () => {
    // Added at 9pm on Dec 20 in Chicago, which is Dec 21 in UTC.
    const med = { ...DAILY, created_at: '2026-12-21T03:00:00.000Z' };
    const h = doseHistory(med, [tick('d', '2026-12-20', { at: '2026-12-21T03:01:00.000Z' })], MONDAY);
    expect(states(h)).toMatchObject({ '2026-12-19': 'before', '2026-12-20': 'taken', '2026-12-21': 'missed' });
    expect(h.filter((d) => d.due)).toHaveLength(8);
    expect(historySummary(h)).toBe('Taken 1 of the 8 days it was due.');
  });

  it('a tick taken back is not taken, and part of a day is said as part', () => {
    const med = { ...DAILY, times_of_day: ['morning', 'evening'], created_at: '2026-12-25T18:00:00.000Z' };
    const h = doseHistory(med, [
      tick('d', '2026-12-25'), tick('d', '2026-12-25', { slot: 'evening' }),
      tick('d', '2026-12-26'),
      tick('d', '2026-12-27', { taken: false, at: '2026-12-27T15:00:00.000Z' }), tick('d', '2026-12-27'),
    ], MONDAY);
    expect(states(h)).toMatchObject({ '2026-12-25': 'taken', '2026-12-26': 'some', '2026-12-27': 'missed' });
    expect(historySummary(h)).toBe('Taken 1 of the 3 days it was due. Some of the doses on 1 other day.');
  });

  it('a schedule changed today does not rewrite the days before it', () => {
    const med = { ...DAILY, created_at: OLD, past_schedules: [{ until: MONDAY, kind: 'some_days', days: ['mon'], times: [] }] };
    expect(doseHistory(med, [], MONDAY).filter((d) => d.state === 'missed')).toHaveLength(4);
  });

  it('days between a stop and a start again are not missed', () => {
    const med = {
      ...DAILY,
      created_at: OLD,
      past_schedules: [
        { until: '2026-12-01', kind: 'daily', days: [], times: ['morning'] },
        { until: '2026-12-27', kind: 'stopped', days: [], times: [] },
      ],
    };
    expect(doseHistory(med, [], MONDAY).filter((d) => d.state === 'missed').map((d) => d.day)).toEqual(['2026-11-29', '2026-11-30', '2026-12-27']);
  });

  it('one taken when needed says how many days, with nothing missed', () => {
    const h = doseHistory({ ...NEEDED, created_at: OLD }, [tick('n', '2026-12-10'), tick('n', '2026-12-20')], MONDAY);
    expect(h.some((d) => d.state === 'missed')).toBe(false);
    expect(historySummary(h)).toBe('Taken on 2 days in the last 30.');
  });
});

describe('in words, and on paper', () => {
  it('says the schedule plainly', () => {
    expect(scheduleWords(DAILY)).toBe('Every day, morning');
    expect(scheduleWords({ ...DAILY, times_of_day: ['evening', 'morning'] })).toBe('Every day, morning and evening');
    expect(scheduleWords(WEEKLY)).toBe('Mondays');
    expect(scheduleWords({ ...WEEKLY, schedule_days: ['fri', 'mon', 'wed'] })).toBe('Mondays, Wednesdays and Fridays');
    expect(scheduleWords(NEEDED)).toBe('When needed');
  });

  it('the text lists each schedule, and what was stopped apart, with its date', () => {
    const text = exportText([DAILY, WEEKLY, NEEDED, { ...DAILY, id: 's', display_name: 'Metformin', strength: '500 MG', stopped_on: '2026-12-03' }]);
    expect(text).toContain('MORNING\n- Lisinopril [RX] | Every day, morning');
    expect(text).toContain('- Ozempic [RX] | Mondays');
    expect(text).toContain('- Ibuprofen [RX] | When needed');
    expect(text.split('STOPPED')[1]).toContain('- Metformin 500 mg [RX] | Stopped Dec 3, 2026');
    expect(text.split('STOPPED')[0]).not.toContain('Metformin');
  });

  it('the spreadsheet has a row per dose, and no row for a day that was not due', () => {
    const med = { ...WEEKLY, display_name: 'Ozempic, pen', strength: '1 MG', created_at: OLD };
    const logs = [tick('w', '2026-12-21', { at: '2026-12-22T03:05:00.000Z' }), tick('w', '2026-12-23')];
    expect(doseHistoryCsv([med], logs, MONDAY, 10).split('\r\n')).toEqual([
      'Date,Medication,Strength,When,Due,Taken,Time ticked',
      '2026-12-21,"Ozempic, pen",1 mg,,yes,yes,2026-12-21 9:05 PM',
      '2026-12-23,"Ozempic, pen",1 mg,,no,yes,2026-12-23 8:00 AM',
      '2026-12-28,"Ozempic, pen",1 mg,,yes,not yet,',
    ]);
    // Never a row for before it was added.
    expect(doseRows([{ ...DAILY, created_at: '2026-12-27T18:00:00.000Z' }], [], MONDAY, 10).map((r) => r.day)).toEqual(['2026-12-27', MONDAY]);
  });
});

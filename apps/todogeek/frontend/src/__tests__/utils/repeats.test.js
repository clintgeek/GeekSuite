/**
 * Repeats in plain words (2026-11-29, UX review §3): a rule to words, to the
 * editor's choice, and back; the add box's preview; the "Next:" lookup.
 */
import { describe, it, expect } from 'vitest';
import { describeRepeat, repeatChoiceOf, repeatOptions, ruleForChoice, ordinal } from '../../utils/repeats';
import { parseTaskInputDetailed } from '../../utils/parseTaskInput';
import { previewLine } from '../../components/pen/addPreview';
import { describeParse } from '../../utils/quickAdd';
import { nextOccurrence } from '../../context/PenContext';

process.env.TZ = 'America/Chicago';

const D = (s) => `DTSTART:20261128T000000Z\nRRULE:${s}`;
const sat = new Date(2026, 10, 28); // Saturday 28 November

describe('describeRepeat', () => {
  it('says each rule in plain words, from the task’s own day', () => {
    expect(describeRepeat(D('FREQ=DAILY'), sat)).toBe('every day');
    expect(describeRepeat(D('FREQ=DAILY;INTERVAL=3'), sat)).toBe('every 3 days');
    expect(describeRepeat(D('FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR'), sat)).toBe('every weekday');
    expect(describeRepeat(D('FREQ=WEEKLY'), sat)).toBe('every Saturday');
    expect(describeRepeat(D('FREQ=WEEKLY;INTERVAL=2'), sat)).toBe('every 2 weeks');
    expect(describeRepeat(D('FREQ=MONTHLY'), sat)).toBe('every month on the 28th');
    expect(describeRepeat(D('FREQ=WEEKLY;BYDAY=MO,TH'), sat)).toBe('every Monday and Thursday');
    expect(describeRepeat(null, sat)).toBe('');
    expect(describeRepeat(D('FREQ=WEEKLY'))).toBe('every week');
  });
  it('ordinals', () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 31].map(ordinal)).toEqual(['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '23rd', '31st']);
  });
});

describe('the editor’s Repeats choice', () => {
  it('reads a rule as a choice, and builds the same rule back', () => {
    const anchor = new Date('2026-11-28T00:00:00.000Z');
    for (const [rule, choice] of [
      ['FREQ=DAILY', { repeat: 'daily' }],
      ['FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR', { repeat: 'weekdays' }],
      ['FREQ=WEEKLY', { repeat: 'weekly' }],
      ['FREQ=MONTHLY', { repeat: 'monthly' }],
      ['FREQ=DAILY;INTERVAL=3', { repeat: 'days', every: '3' }],
      ['FREQ=WEEKLY;INTERVAL=2', { repeat: 'weeks', every: '2' }],
    ]) {
      const got = repeatChoiceOf(D(rule));
      expect(got, rule).toMatchObject(choice);
      expect(ruleForChoice(got.repeat, got.every, anchor), rule).toBe(D(rule));
    }
    expect(repeatChoiceOf(null).repeat).toBe('none');
    expect(ruleForChoice('none', '2', anchor)).toBeNull();
    // A rule written some other way is kept as it is.
    expect(repeatChoiceOf(D('FREQ=YEARLY')).repeat).toBe('custom');
    expect(ruleForChoice('custom', '2', anchor)).toBeUndefined();
  });
  it('names the week and month choices from the task’s day; no RRULE words', () => {
    const labels = repeatOptions(sat).map((o) => o.label);
    expect(labels).toEqual(['Never', 'Every day', 'Weekdays (Mon–Fri)', 'Every week on Saturday', 'Every month on the 28th', 'Every few days…', 'Every few weeks…']);
    expect(labels.join(' ')).not.toMatch(/RRULE|FREQ|BYDAY/);
  });
});

describe('the add box says the repeat', () => {
  const wed = new Date(2026, 10, 18, 10, 0);
  it('in the grey line and the screen reader’s sentence', () => {
    const p = (t) => parseTaskInputDetailed(t, { now: wed });
    expect(previewLine(p('call mum every monday'), wed)).toBe('Monday 23 November · every Monday');
    expect(previewLine(p('stand-up every weekday'), wed)).toBe('today · every weekday');
    expect(previewLine(p('payroll every 2 weeks #work'), wed)).toBe('today · every 2 weeks · #work');
    expect(previewLine(p('take meds every day 9pm'), wed)).toBe('today at 9 pm · every day');
    expect(describeParse(p('call mum every monday'), wed)).toBe('Task: call mum. Due Monday 23 November. Repeats every Monday.');
    // Not a repeat: plain words.
    expect(previewLine(p('notes for every team'), wed)).toBe('');
  });
  it('underlines the phrase as understood', () => {
    const line = 'call mum every monday';
    const { spans } = parseTaskInputDetailed(line, { now: wed });
    expect(spans.map((s) => [line.slice(s.start, s.end), s.kind])).toEqual([['every monday', 'recurrence']]);
  });
});

describe('nextOccurrence ("Done. Next: …")', () => {
  const occ = (day, over = {}) => ({ id: `virtual_m1_${day}`, seriesId: 'm1', status: 'pending', hasDueTime: false, dueDate: `2026-11-${day}T00:00:00.000Z`, recurrenceRule: D('FREQ=DAILY'), ...over });
  it('is the soonest open occurrence after this one, in the same series', () => {
    const list = [occ('29'), occ('30'), occ('28', { status: 'completed' }), occ('27', {}), { id: 'x', seriesId: 'other', status: 'pending', dueDate: '2026-11-30T00:00:00.000Z' }];
    expect(nextOccurrence(list, occ('29')).id).toBe('virtual_m1_30');
    expect(nextOccurrence(list, occ('27')).id).toBe('virtual_m1_29');
  });
  it('is null for a task that does not repeat, or the last one on hand', () => {
    expect(nextOccurrence([occ('29')], { id: 'p', status: 'pending', dueDate: null })).toBeNull();
    expect(nextOccurrence([occ('29')], occ('29'))).toBeNull();
  });
  it('finds a just-added series by the master’s id', () => {
    const master = { id: 'm1', recurrenceRule: D('FREQ=DAILY'), isSeriesMaster: true, status: 'pending', dueDate: '2026-11-29T00:00:00.000Z', hasDueTime: false };
    expect(nextOccurrence([occ('30')], master).id).toBe('virtual_m1_30');
  });
});

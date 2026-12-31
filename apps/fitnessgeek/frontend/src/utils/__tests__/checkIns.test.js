/**
 * The Today strip, "Weighed ✓ · Blood pressure +" (DOCS/SIMPLE_AND_FULL_PLAN.md
 * item 6). Medications are not on it: their ticks sit on the meal cards.
 */
import { describe, it, expect } from 'vitest';
import { newestReading, todayStrip } from '../checkIns.js';

const TODAY = '2026-09-27';
const at = (day) => ({ log_date: `${day}T00:00:00.000Z` });

describe('todayStrip', () => {
  const values = (items) => items.map((i) => `${i.label} ${i.value}`).join(' · ');

  it('weighed today, no blood pressure yet', () => {
    const items = todayStrip({ weights: [at(TODAY)], bloodPressures: [at('2026-09-20')], today: TODAY });
    expect(values(items)).toBe('Weighed ✓ · Blood pressure +');
    expect(items.map((i) => i.done)).toEqual([true, false]);
  });

  it('has no medication pill or count, whatever it is handed', () => {
    const items = todayStrip({ weights: [], bloodPressures: [at(TODAY)], meds: { taken: 1, total: 3 }, today: TODAY });
    expect(values(items)).toBe('Weigh in + · Blood pressure ✓');
    expect(items.map((i) => i.id)).toEqual(['weight', 'bp']);
  });

  it("yesterday's weigh-in is not today's", () => {
    const [weight] = todayStrip({ weights: [at('2026-09-26')], today: TODAY });
    expect(weight).toMatchObject({ done: false, label: 'Weigh in', value: '+', spoken: 'Weigh in. Not weighed yet today' });
  });

  it('not done yet opens the quick-add directly; done goes to the page', () => {
    expect(todayStrip({ today: TODAY }).map((i) => i.to)).toEqual(['/weight?add=1', '/blood-pressure?add=1']);
    expect(todayStrip({ weights: [at(TODAY)], bloodPressures: [at(TODAY)], today: TODAY }).map((i) => i.to)).toEqual(['/weight', '/blood-pressure']);
  });

  it('a read that failed (null) is left out, never offered as "Weigh in +" (review L1)', () => {
    expect(todayStrip({ weights: null, bloodPressures: [at('2026-09-20')], today: TODAY }).map((i) => i.id)).toEqual(['bp']);
    // Never taken one: not asked every day. (No key at all is unknown, and asks.)
    expect(todayStrip({ weights: [], bloodPressures: [], today: TODAY }).map((i) => i.id)).toEqual(['weight']);
    expect(todayStrip({ weights: [at(TODAY)], bloodPressures: null, today: TODAY }).map((i) => `${i.label} ${i.value}`)).toEqual(['Weighed ✓']);
  });
});

describe('newestReading', () => {
  it('two readings on one day: the later measured_at wins, whatever the order', () => {
    const morning = { id: 'am', log_date: `${TODAY}T00:00:00.000Z`, measured_at: `${TODAY}T12:05:00.000Z` };
    const evening = { id: 'pm', log_date: `${TODAY}T00:00:00.000Z`, measured_at: `${TODAY}T23:40:00.000Z` };
    expect(newestReading([morning, evening]).id).toBe('pm');
    expect(newestReading([evening, morning]).id).toBe('pm');
  });

  it('rows without a time fall back to the day, and nothing is null', () => {
    expect(newestReading([at('2026-09-25'), at(TODAY)]).log_date).toBe(`${TODAY}T00:00:00.000Z`);
    expect(newestReading([])).toBeNull();
  });
});

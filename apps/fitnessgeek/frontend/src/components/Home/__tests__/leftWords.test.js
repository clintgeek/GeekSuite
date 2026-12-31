/**
 * "What is left" in words (DOCS/ONE_APP_PLAN.md §1.2). Today says "today";
 * a day gone by is said in the past and a day ahead in the present, and
 * neither ever says "today".
 */
import { describe, it, expect } from 'vitest';
import { changedTargetWords, leftSentence, leftTitle } from '../leftWords.js';

const TODAY = '2026-10-16';
const PAST = '2026-10-15';
const AHEAD = '2026-10-17';

describe('leftSentence', () => {
  it('today is the plain sentence everybody knows', () => {
    expect(leftSentence({ eaten: 1680, goal: 2340, day: TODAY, today: TODAY }).headline).toBe('You have 660 calories left today');
    expect(leftSentence({ eaten: 2500, goal: 2340, day: TODAY, today: TODAY })).toEqual({ headline: 'You’ve had 2,500 calories today', detail: 'Your target is 2,340. One day doesn’t change much.', state: 'over' });
    expect(leftSentence({ eaten: 0, goal: 0, day: TODAY, today: TODAY }).headline).toBe('Nothing logged yet today');
    // No day given reads as today.
    expect(leftSentence({ eaten: 1680, goal: 2340 }).headline).toBe('You have 660 calories left today');
  });

  it('a day gone by is in the past', () => {
    expect(leftSentence({ eaten: 1680, goal: 2340, day: PAST, today: TODAY })).toEqual({ headline: 'You had 1,680 calories', detail: 'Your target is 2,340', state: 'left' });
    // Nothing logged is not "0 calories": nobody said nothing was eaten.
    expect(leftSentence({ eaten: 0, goal: 2340, day: PAST, today: TODAY })).toEqual({ headline: 'Nothing logged for this day', detail: 'Your target is 2,340', state: 'left' });
    expect(leftSentence({ eaten: 2500, goal: 2340, day: PAST, today: TODAY })).toEqual({ headline: 'You had 2,500 calories', detail: 'Your target is 2,340', state: 'over' });
    expect(leftSentence({ eaten: 2500, goal: 2340, day: PAST, today: TODAY, changed: true }).detail).toBe('Your target was 2,340');
    expect(leftSentence({ eaten: 2340, goal: 2340, day: PAST, today: TODAY }).headline).toBe('You hit your calories');
    expect(leftSentence({ eaten: 900, goal: 0, day: PAST, today: TODAY }).headline).toBe('You had 900 calories');
  });

  it('a past day with words still waiting is not "nothing logged"', () => {
    expect(leftSentence({ eaten: 0, goal: 2340, day: PAST, today: TODAY, uncounted: 1 }).headline).toBe('Nothing counted yet');
  });

  it('a day ahead is in the present', () => {
    expect(leftSentence({ eaten: 0, goal: 2340, day: AHEAD, today: TODAY })).toEqual({ headline: 'You have 2,340 calories left', detail: 'Your target is 2,340', state: 'left' });
    expect(leftSentence({ eaten: 2500, goal: 2340, day: AHEAD, today: TODAY })).toEqual({ headline: 'You’ve added 2,500 calories', detail: 'Your target is 2,340', state: 'over' });
  });

  it('an empty other day with no target says so without claiming "today"', () => {
    const s = leftSentence({ eaten: 0, goal: 0, day: PAST, today: TODAY });
    expect(s.headline).toBe('Nothing logged for this day');
    expect(s.state).toBe('nogoal');
  });

  it('another day never says "today", whatever the numbers', () => {
    for (const day of [PAST, AHEAD]) {
      for (const [eaten, goal] of [[0, 0], [500, 0], [0, 2000], [500, 2000], [2000, 2000], [2500, 2000]]) {
        const s = leftSentence({ eaten, goal, day, today: TODAY });
        expect(`${s.headline} ${s.detail}`).not.toMatch(/today/i);
      }
    }
  });
});

describe('a day whose number was changed by hand', () => {
  it('a past one says the target "was"', () => {
    expect(leftSentence({ eaten: 1680, goal: 2600, day: PAST, today: TODAY, changed: true }).detail).toBe('Your target was 2,600');
  });

  it('says so, with the plan\'s own number, and "today" only on today', () => {
    expect(changedTargetWords({ changed: true, planGoal: 2340, day: TODAY, today: TODAY })).toBe('You changed today’s target. Your plan says 2,340.');
    expect(changedTargetWords({ changed: true, planGoal: 2340, day: PAST, today: TODAY })).toBe('You changed this day’s target. Your plan says 2,340.');
    expect(changedTargetWords({ changed: true, planGoal: 0, day: AHEAD, today: TODAY })).toBe('You changed this day’s target.');
    expect(changedTargetWords({ changed: false, planGoal: 2340, day: TODAY, today: TODAY })).toBeNull();
  });
});

describe('the card title', () => {
  it('says "today" only on today, and "left" only while something is', () => {
    expect(leftTitle(TODAY, TODAY)).toBe('What’s left today');
    // No target: nothing is "left"; the number is what was eaten.
    expect(leftTitle(TODAY, TODAY, false)).toBe('Eaten today');
    // Over the target: the same.
    expect(leftTitle(TODAY, TODAY, true, true)).toBe('Eaten today');
    expect(leftTitle(PAST, TODAY)).toBe('Calories for this day');
    expect(leftTitle(PAST, TODAY, true, true)).toBe('Calories for this day');
  });
});

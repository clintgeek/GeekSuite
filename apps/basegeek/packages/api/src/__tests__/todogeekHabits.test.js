/**
 * todogeekHabits.test.js
 *
 * Covers what is still live of habit tracking: the HabitLog (habitId, date)
 * unique index, and habitService.getCurrentStreak (used by StartGeek's glance):
 * gaps break it, unscheduled days do not, today unlogged does not, an empty
 * history is zero, and another user's logs never feed it.
 * (Habit CRUD, toggleHabitLog and the Habit GraphQL type were removed.)
 */


import mongoose from 'mongoose';
// ESM: the `jest` object is not a global here the way describe/test are.
import { jest } from '@jest/globals';

const { default: Habit } = await import('../graphql/todogeek/models/Habit.js');
const { default: HabitLog } = await import('../graphql/todogeek/models/HabitLog.js');
const { default: habitService } = await import('../graphql/todogeek/services/habitService.js');

const ALICE = new mongoose.Types.ObjectId();
const BOB = new mongoose.Types.ObjectId();

const makeHabit = (overrides = {}) =>
  Habit.create({ name: 'Meditate', createdBy: ALICE, ...overrides });

/** Log a day directly, bypassing the toggle. */
const logDay = (habit, day, userId = ALICE) =>
  HabitLog.create({
    habitId: habit._id,
    createdBy: userId,
    date: habitService.toUtcMidnight(day),
  });

beforeAll(async () => {
  await Habit.db.asPromise();
  // The unique index is load-bearing for the toggle — make sure it is built
  // before anything races against it.
  await HabitLog.init();
}, 60000);

afterEach(async () => {
  await Habit.deleteMany({});
  await HabitLog.deleteMany({});
  jest.restoreAllMocks();
});

afterAll(async () => {
  await Habit.db.close();
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
});

describe('HabitLog index', () => {
  test('the (habitId, date) index rejects a second row for the same day', async () => {
    const habit = await makeHabit();
    await logDay(habit, '2026-01-05');
    await expect(logDay(habit, '2026-01-05')).rejects.toMatchObject({ code: 11000 });
  });
});

describe('currentStreak', () => {
  test('an every-day habit counts back to the first gap', async () => {
    const habit = await makeHabit();
    // Today = Thu 2026-01-08. Done the 8th, 7th, 6th; missed the 5th.
    for (const day of ['2026-01-08', '2026-01-07', '2026-01-06', '2026-01-03']) {
      await logDay(habit, day);
    }
    expect(await habitService.getCurrentStreak(habit, ALICE, '2026-01-08')).toBe(3);
  });

  test('today unlogged does not break the streak — it just does not count', async () => {
    const habit = await makeHabit();
    await logDay(habit, '2026-01-07');
    await logDay(habit, '2026-01-06');
    // Today (the 8th) is still open.
    expect(await habitService.getCurrentStreak(habit, ALICE, '2026-01-08')).toBe(2);
    // Logging it makes it count.
    await logDay(habit, '2026-01-08');
    expect(await habitService.getCurrentStreak(habit, ALICE, '2026-01-08')).toBe(3);
  });

  test('yesterday unlogged does break it', async () => {
    const habit = await makeHabit();
    await logDay(habit, '2026-01-06');
    expect(await habitService.getCurrentStreak(habit, ALICE, '2026-01-08')).toBe(0);
  });

  test('a weekday-only habit survives the weekend', async () => {
    // 2026-01-02 is a Friday; 3rd/4th are Sat/Sun; 5th Mon, 6th Tue.
    const habit = await makeHabit({ name: 'Standup', daysOfWeek: [1, 2, 3, 4, 5] });
    for (const day of ['2026-01-06', '2026-01-05', '2026-01-02', '2026-01-01']) {
      await logDay(habit, day);
    }
    // Tue, Mon, Fri, Thu — the untracked weekend is skipped, not a break.
    expect(await habitService.getCurrentStreak(habit, ALICE, '2026-01-06')).toBe(4);

    // Asked on the Sunday, the streak still stands at Fri+Thu — an unscheduled
    // "today" neither counts nor breaks.
    expect(await habitService.getCurrentStreak(habit, ALICE, '2026-01-04')).toBe(2);
  });

  test('a missed scheduled weekday breaks it even across a weekend', async () => {
    const habit = await makeHabit({ name: 'Standup', daysOfWeek: [1, 2, 3, 4, 5] });
    await logDay(habit, '2026-01-05'); // Mon
    // Friday the 2nd was missed, so the streak is just Monday.
    expect(await habitService.getCurrentStreak(habit, ALICE, '2026-01-05')).toBe(1);
  });

  test('a habit with no history has a zero streak', async () => {
    const habit = await makeHabit();
    expect(await habitService.getCurrentStreak(habit, ALICE, '2026-01-08')).toBe(0);
  });

  test('another user’s logs never feed a streak', async () => {
    const habit = await makeHabit();
    await logDay(habit, '2026-01-08');
    await logDay(habit, '2026-01-07');
    expect(await habitService.getCurrentStreak(habit, ALICE, '2026-01-08')).toBe(2);
    expect(await habitService.getCurrentStreak(habit, BOB, '2026-01-08')).toBe(0);
  });

});

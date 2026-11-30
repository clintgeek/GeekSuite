/**
 * Keeping this week on the device (DOCS/OFFLINE_PLAN.md A4): the other days'
 * tasks and ink pages are read quietly so "tomorrow" opens with the server
 * down. An ink page is megabytes, so it is fetched only when the cheap check
 * says the device's copy is not the current one.
 */
import { describe, expect, it } from 'vitest';
import { createSavedCopy } from '@geeksuite/offline';
import { MAX_AGE_MS, prefetchWeek } from '../../offline/prefetchWeek.js';
import { CHECK_DAY_NOTE, FIND_DAY_NOTE, GET_DAY_TASKS, GET_UNSCHEDULED_TASKS, GET_WEEK_TASKS } from '../../graphql/documents.js';
import { dayNoteKey, dayTasksKey, weekTasksKey } from '../../offline/savedCopy.js';

const TODAY = '2026-11-30'; // a Monday
const WEEK = ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06'];
const device = () => createSavedCopy({ app: 'geekday', userId: 'chef', factory: null });
const dayOf = (tag) => tag.replace('daily/', '');

/** A server with one ink page, on Tuesday. `failOn(n)` makes the nth request fail. */
function server({ noteDay = '2026-12-01', updatedAt = 'u1', failAt = Infinity } = {}) {
  const calls = [];
  let n = 0;
  return {
    calls,
    query: ({ query, variables }) => {
      n += 1;
      if (n >= failAt) return Promise.reject(new TypeError('Failed to fetch'));
      if (query === GET_WEEK_TASKS) {
        calls.push('week');
        return Promise.resolve({ data: { weeklyTasks: [{ id: 'w1', content: 'due this week' }] } });
      }
      if (query === GET_UNSCHEDULED_TASKS) {
        calls.push('unscheduled');
        return Promise.resolve({ data: { dailyTasks: [{ id: 'u1', content: 'no date' }] } });
      }
      if (query === GET_DAY_TASKS) {
        calls.push(`tasks ${variables.date}`);
        return Promise.resolve({ data: { dailyTasks: [{ id: `t-${variables.date}`, content: 'x' }] } });
      }
      const day = dayOf(variables.tag);
      const has = day === noteDay;
      const head = { id: 'n1', archived: false, deletedAt: null, createdAt: '2026-12-01T08:00:00.000Z', updatedAt };
      if (query === CHECK_DAY_NOTE) {
        calls.push(`check ${day}`);
        return Promise.resolve({ data: { notes: has ? [head] : [] } });
      }
      expect(query).toBe(FIND_DAY_NOTE);
      calls.push(`page ${day}`);
      return Promise.resolve({ data: { notes: has ? [{ ...head, content: 'INK' }] : [] } });
    },
  };
}

describe('prefetchWeek', () => {
  it('keeps every other day of the week: tasks, and the ink page where there is one', async () => {
    const copy = device();
    const client = server();
    const done = await prefetchWeek({ client, copy, today: TODAY, skip: TODAY });

    expect(done).toEqual({ week: 1, tasks: 6, notes: 6, stopped: false });
    // The week page's own list is kept too, so /week opens without ever having been opened while up.
    expect((await copy.get(weekTasksKey(TODAY))).value.tasks.map((t) => t.id).sort()).toEqual(['u1', 'w1']);
    for (const day of WEEK.slice(1)) {
      expect((await copy.get(dayTasksKey(day))).value.tasks).toEqual([{ id: `t-${day}`, content: 'x' }]);
    }
    expect((await copy.get(dayNoteKey('2026-12-01'))).value).toMatchObject({ noteId: 'n1', content: 'INK', updatedAt: 'u1' });
    expect((await copy.get(dayNoteKey('2026-12-02'))).value).toMatchObject({ noteId: null, content: null });
    // The day on screen is left to its own hooks.
    expect(await copy.get(dayTasksKey(TODAY))).toBeNull();
    // Megabytes are asked for once, for the one day that has a page.
    expect(client.calls.filter((c) => c.startsWith('page'))).toEqual(['page 2026-12-01']);
  });

  it('a second pass fetches nothing the device already has', async () => {
    const copy = device();
    await prefetchWeek({ client: server(), copy, today: TODAY, skip: TODAY });
    const client = server();
    const done = await prefetchWeek({ client, copy, today: TODAY, skip: TODAY });

    expect(done).toEqual({ week: 0, tasks: 0, notes: 0, stopped: false });
    expect(client.calls.some((c) => c.startsWith('tasks') || c.startsWith('page') || c === 'week')).toBe(false);
  });

  it('tasks older than the limit are read again; a changed ink page is fetched again', async () => {
    const copy = device();
    let clock = 1_000_000;
    await prefetchWeek({ client: server(), copy, today: TODAY, skip: TODAY, now: () => clock });
    clock += MAX_AGE_MS + 1;
    const client = server({ updatedAt: 'u2' });
    const done = await prefetchWeek({ client, copy, today: TODAY, skip: TODAY, now: () => clock });

    expect(done).toEqual({ week: 1, tasks: 6, notes: 1, stopped: false });
    expect((await copy.get(dayNoteKey('2026-12-01'))).value.updatedAt).toBe('u2');
  });

  it('the first failure stops the pass and keeps what was already saved', async () => {
    const copy = device();
    const done = await prefetchWeek({ client: server({ failAt: 6 }), copy, today: TODAY, skip: TODAY });

    expect(done.stopped).toBe(true);
    expect((await copy.get(dayTasksKey('2026-12-01'))).value.tasks).toHaveLength(1);
    expect(await copy.get(dayTasksKey('2026-12-03'))).toBeNull();
  });

  it('cancelled: stops between days', async () => {
    const copy = device();
    const client = server();
    let cancelled = false;
    const original = client.query;
    client.query = (args) => { const p = original(args); if (client.calls.length >= 4) cancelled = true; return p; };
    await prefetchWeek({ client, copy, today: TODAY, skip: TODAY, cancelled: () => cancelled });
    expect(await copy.get(dayTasksKey('2026-12-02'))).toBeNull();
  });

  it('no client, no copy, or no day: does nothing', async () => {
    expect(await prefetchWeek({ client: null, copy: device(), today: TODAY })).toEqual({ week: 0, tasks: 0, notes: 0, stopped: false });
    expect(await prefetchWeek({ client: server(), copy: null, today: TODAY })).toEqual({ week: 0, tasks: 0, notes: 0, stopped: false });
  });
});

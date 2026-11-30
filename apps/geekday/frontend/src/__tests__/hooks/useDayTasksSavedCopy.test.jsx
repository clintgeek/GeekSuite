/**
 * A day's tasks kept on this device (DOCS/OFFLINE_PLAN.md A4): with the
 * server down the day opens to the list it last read, marked stale with the
 * time; the server's answer replaces it when there is one.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';

const query = vi.fn();
// One client object for the whole file: the hooks key their effects on it.
const client = { query: (...a) => query(...a), mutate: vi.fn() };
vi.mock('@apollo/client', async () => ({
  ...(await vi.importActual('@apollo/client')),
  useApolloClient: () => client,
}));
vi.mock('@geeksuite/ui', () => ({ useRefetchOnResume: () => {} }));

const { useDayTasks } = await import('../../hooks/useDayTasks.js');
const { useWeekTasks } = await import('../../hooks/useWeekTasks.js');
const { savedCopyFor, dayTasksKey, weekTasksKey } = await import('../../offline/savedCopy.js');
const { makeTask } = await import('../helpers.jsx');

const DAY = '2026-11-30';
const down = () => Promise.reject(new TypeError('Failed to fetch'));
const answer = (list) => Promise.resolve({ data: { dailyTasks: list, weeklyTasks: list } });
const TASK = makeTask({ id: 't1', content: 'Call the vet', dueDate: `${DAY}T00:00:00.000Z` });
const all = (groups) => Object.values(groups).flat().map((t) => t.id);

let user = 0;
let copy;
beforeEach(() => {
  query.mockReset();
  user += 1;
  copy = savedCopyFor(`chef-${user}`);
});

describe('useDayTasks and the device copy', () => {
  it('a good read is written to the device', async () => {
    query.mockImplementation(() => answer([TASK]));
    const { result } = renderHook(() => useDayTasks(DAY, DAY));
    await waitFor(() => expect(result.current.status).toBe('ready'));
    await waitFor(async () => expect((await copy.get(dayTasksKey(DAY)))?.value.tasks.map((t) => t.id)).toEqual(['t1']));
    expect(result.current.stale).toBe(false);
    expect(result.current.asOf).toBeGreaterThan(0);
  });

  it('server down: the day opens from the device, stale, with the time it was read', async () => {
    await copy.put(dayTasksKey(DAY), { tasks: [TASK], readAt: 1_000 });
    query.mockImplementation(down);
    const { result } = renderHook(() => useDayTasks(DAY, DAY));
    await waitFor(() => expect(result.current.stale).toBe(true));
    expect(result.current.status).toBe('ready');
    expect(all(result.current.groups)).toEqual(['t1']);
    expect(result.current.asOf).toBe(1_000);
  });

  it('the read fails before the device has answered: no error is shown ahead of the kept tasks', async () => {
    // Airplane mode fails a request at once; IndexedDB takes longer than that.
    await copy.put(dayTasksKey(DAY), { tasks: [TASK], readAt: 1_000 });
    const get = copy.get.bind(copy);
    copy.get = (key) => new Promise((resolve) => setTimeout(() => resolve(get(key)), 150));
    query.mockImplementation(down);
    const seen = [];
    const { result } = renderHook(() => { const day = useDayTasks(DAY, DAY); seen.push(day.status); return day; });
    await waitFor(() => expect(result.current.stale).toBe(true));
    expect(seen).not.toContain('error');
    expect(all(result.current.groups)).toEqual(['t1']);
  });

  it('server down and nothing kept: the error, as before', async () => {
    query.mockImplementation(down);
    const { result } = renderHook(() => useDayTasks(DAY, DAY));
    await waitFor(() => expect(result.current.status).toBe('error'));
  });

  it('server up: its answer replaces the device copy and is not stale', async () => {
    await copy.put(dayTasksKey(DAY), { tasks: [TASK], readAt: 1_000 });
    const fresh = makeTask({ id: 't2', content: 'New', dueDate: `${DAY}T00:00:00.000Z` });
    query.mockImplementation(() => answer([fresh]));
    const { result } = renderHook(() => useDayTasks(DAY, DAY));
    await waitFor(() => expect(all(result.current.groups)).toEqual(['t2']));
    expect(result.current.stale).toBe(false);
    expect(result.current.asOf).toBeGreaterThan(1_000);
  });

  it('another day\'s copy is never shown under this day', async () => {
    await copy.put(dayTasksKey('2026-11-29'), { tasks: [TASK], readAt: 1_000 });
    query.mockImplementation(down);
    const { result } = renderHook(() => useDayTasks(DAY, DAY));
    await waitFor(() => expect(result.current.status).toBe('error'));
    expect(all(result.current.groups)).toEqual([]);
  });
});

describe('useWeekTasks and the device copy', () => {
  it('server down: the week opens from the device, stale', async () => {
    await copy.put(weekTasksKey(DAY), { tasks: [TASK], readAt: 2_000 });
    query.mockImplementation(down);
    const { result } = renderHook(() => useWeekTasks(DAY, DAY));
    await waitFor(() => expect(result.current.stale).toBe(true));
    expect(result.current.status).toBe('ready');
    expect(result.current.asOf).toBe(2_000);
  });

  it('a good read is written to the device', async () => {
    query.mockImplementation(() => answer([TASK]));
    const { result } = renderHook(() => useWeekTasks(DAY, DAY));
    await waitFor(() => expect(result.current.status).toBe('ready'));
    await waitFor(async () => expect((await copy.get(weekTasksKey(DAY)))?.value.tasks.length).toBeGreaterThan(0));
  });
});

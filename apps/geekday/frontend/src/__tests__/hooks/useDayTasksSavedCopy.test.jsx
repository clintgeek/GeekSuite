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
const { currentTaskQueue, ensureTaskQueue, signOutQuestion } = await import('../../offline/taskQueue.js');
const { reachability } = await import('@geeksuite/offline');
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

/** Changes made while the server can't be reached (DOCS/OFFLINE_PLAN.md B4). */
describe('writes with the server down', () => {
  const mutate = client.mutate;
  const sentOps = () => mutate.mock.calls.map((c) => Object.keys(c[0].variables).join(','));
  const up = ({ variables }) => {
    if ('content' in variables) return Promise.resolve({ data: { createTask: { id: 'srv-9', content: variables.content, status: 'pending', dueDate: `${DAY}T00:00:00.000Z` } } });
    if ('status' in variables) return Promise.resolve({ data: { updateTaskStatus: { id: variables.id, status: variables.status } } });
    return Promise.resolve({ data: { updateTask: { id: variables.id, ...variables.input } } });
  };

  beforeEach(() => { mutate.mockReset(); reachability.report(true); });

  it('a tick and a new task show at once, wait on the device, and survive a "reload"', async () => {
    await copy.put(dayTasksKey(DAY), { tasks: [TASK], readAt: 1_000 });
    query.mockImplementation(down);
    mutate.mockImplementation(down);
    const first = renderHook(() => useDayTasks(DAY, DAY));
    await waitFor(() => expect(all(first.result.current.groups)).toEqual(['t1']));

    await first.result.current.toggleDone(TASK);
    const made = await first.result.current.addTask({ content: 'Buy stamps', dueDate: DAY }, 'c-1');
    expect(made.id).toBe('local_c-1');
    await waitFor(() => expect(all(first.result.current.groups).sort()).toEqual(['local_c-1', 't1']));
    expect(first.result.current.groups.done.map((t) => t.id)).toEqual(['t1']);
    expect(currentTaskQueue().getState().waiting).toBe(2);
    first.unmount();

    // The page again, server still down: both changes are on it.
    const second = renderHook(() => useDayTasks(DAY, DAY));
    await waitFor(() => expect(all(second.result.current.groups).sort()).toEqual(['local_c-1', 't1']));
    expect(second.result.current.groups.done.map((t) => t.id)).toEqual(['t1']);
  });

  it('a refusal is not queued: the row goes back and the caller is told', async () => {
    query.mockImplementation(() => answer([TASK]));
    mutate.mockImplementation(() => Promise.reject({ message: 'Nope', graphQLErrors: [{ message: 'Nope' }] }));
    const { result } = renderHook(() => useDayTasks(DAY, DAY));
    await waitFor(() => expect(result.current.status).toBe('ready'));
    await expect(result.current.toggleDone(TASK)).rejects.toMatchObject({ message: 'Nope' });
    expect(ensureTaskQueue(client).getState().waiting).toBe(0);
    await waitFor(() => expect(result.current.groups.done).toEqual([]));
  });

  it('the server back: sent once each, in order, under real ids; then the day is read again', async () => {
    await copy.put(dayTasksKey(DAY), { tasks: [TASK], readAt: 1_000 });
    query.mockImplementation(down);
    mutate.mockImplementation(down);
    const { result } = renderHook(() => useDayTasks(DAY, DAY));
    await waitFor(() => expect(all(result.current.groups)).toEqual(['t1']));
    const made = await result.current.addTask({ content: 'Buy stamps', dueDate: DAY }, 'c-1');
    await waitFor(() => expect(all(result.current.groups)).toContain('local_c-1'));
    await result.current.toggleDone(made);
    await result.current.moveTo(TASK, '2026-12-01');

    mutate.mockReset();
    mutate.mockImplementation(up);
    query.mockReset();
    const after = [makeTask({ id: 'srv-9', content: 'Buy stamps', status: 'completed', dueDate: `${DAY}T00:00:00.000Z` })];
    query.mockImplementation(() => answer(after));
    await currentTaskQueue().flush();

    expect(sentOps()).toEqual(['content,dueDate,clientId', 'id,status', 'id,input']);
    expect(mutate.mock.calls[0][0].variables.clientId).toBe('c-1');
    expect(mutate.mock.calls[1][0].variables.id).toBe('srv-9');
    await waitFor(() => expect(all(result.current.groups)).toEqual(['srv-9']));
    expect(currentTaskQueue().getState().waiting).toBe(0);
  });

  it('a read that lands while changes wait does not undo them on screen', async () => {
    query.mockImplementation(() => answer([TASK]));
    mutate.mockImplementation(down);
    const { result } = renderHook(() => useDayTasks(DAY, DAY));
    await waitFor(() => expect(result.current.status).toBe('ready'));
    await result.current.toggleDone(TASK);
    await result.current.retry();
    await waitFor(() => expect(result.current.groups.done.map((t) => t.id)).toEqual(['t1']));
  });

  it('the week page shares the queue: a tick made there waits too, and is re-applied to its reads', async () => {
    const monday = '2026-11-30';
    query.mockImplementation(() => answer([TASK]));
    mutate.mockImplementation(down);
    const { result } = renderHook(() => useWeekTasks(monday, DAY));
    await waitFor(() => expect(result.current.status).toBe('ready'));
    await result.current.toggleDone(TASK);
    expect(currentTaskQueue().getState().waiting).toBe(1);
    await result.current.retry();
    const everything = JSON.stringify(result.current.groups);
    await waitFor(() => expect(JSON.stringify(result.current.groups)).toContain('"completed"'));
    expect(everything.length).toBeGreaterThan(0);
  });
});

describe('a server that hangs', () => {
  const mutate = client.mutate;
  beforeEach(() => { mutate.mockReset(); reachability.report(true); });

  it('a tick whose request is still out is on the device within two seconds, so a reload does not lose it', async () => {
    query.mockImplementation(() => answer([TASK]));
    // A powered-off box: the request never answers.
    mutate.mockImplementation(() => new Promise(() => {}));
    const { result } = renderHook(() => useDayTasks(DAY, DAY));
    await waitFor(() => expect(result.current.status).toBe('ready'));
    result.current.toggleDone(TASK);
    expect((await copy.outbox.all()).length).toBe(0);
    await waitFor(async () => expect((await copy.outbox.all()).map((e) => e.op)).toEqual(['updateTaskStatus']), { timeout: 3000 });
  });

  it('answered after all: the kept entry is removed, and the change is not sent twice', async () => {
    query.mockImplementation(() => answer([TASK]));
    let respond;
    mutate.mockImplementation(() => new Promise((resolve) => { respond = resolve; }));
    const { result } = renderHook(() => useDayTasks(DAY, DAY));
    await waitFor(() => expect(result.current.status).toBe('ready'));
    const ticking = result.current.toggleDone(TASK);
    await waitFor(async () => expect((await copy.outbox.all()).length).toBe(1), { timeout: 3000 });
    respond({ data: { updateTaskStatus: { id: 't1', status: 'completed' } } });
    await ticking;
    await waitFor(async () => expect((await copy.outbox.all()).length).toBe(0));
    await currentTaskQueue().flush();
    expect(mutate).toHaveBeenCalledTimes(1);
  });

  it('the server answering again re-reads a list that could not be read, without waiting for the poll', async () => {
    await copy.put(dayTasksKey(DAY), { tasks: [TASK], readAt: 1_000 });
    query.mockImplementation(down);
    const { result } = renderHook(() => useDayTasks(DAY, DAY));
    await waitFor(() => expect(result.current.stale).toBe(true));
    reachability.report(false);
    query.mockImplementation(() => answer([TASK]));
    reachability.report(true);
    await waitFor(() => expect(result.current.stale).toBe(false));
  });
});

describe('signing out with work not sent', () => {
  it('asks, naming what would be lost; and asks nothing when nothing waits', () => {
    expect(signOutQuestion(0, 0)).toBe('');
    expect(signOutQuestion(1, 0)).toBe('1 task change has not been sent to GeekDay yet. Signing out now loses it. Sign out anyway?');
    expect(signOutQuestion(2, 1)).toBe('2 task changes and ink on 1 page have not been sent to GeekDay yet. Signing out now loses them. Sign out anyway?');
  });
});


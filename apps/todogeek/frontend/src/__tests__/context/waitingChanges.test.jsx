/**
 * Changes made while the server can't be reached (DOCS/OFFLINE_PLAN.md B3).
 *
 * A write that cannot reach the server shows at once, is kept on the device,
 * survives a reload, and is sent in order, once, when the server answers
 * again. A write the server REFUSES is not queued: the person is told, as
 * before. "Reload" is a second mount handed the same device store.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, act, cleanup, waitFor } from '@testing-library/react';
import { createSavedCopy, reachability } from '@geeksuite/offline';

const mutate = vi.fn();
const query = vi.fn();

vi.mock('@apollo/client', async () => {
  const actual = await vi.importActual('@apollo/client');
  return {
    ...actual,
    useApolloClient: () => ({ mutate: (...a) => mutate(...a), query: (...a) => query(...a) }),
  };
});

const { TaskProvider, useTaskContext, applyWaiting, isQueueable, signOutQuestion } = await import('../../context/TaskContext');
const { CREATE_TASK, UPDATE_TASK, UPDATE_TASK_STATUS, DELETE_TASK, SAVE_DAILY_TASK_ORDER } = await import('../../graphql/mutations');

let api;
function Probe() {
  api = useTaskContext();
  return null;
}

const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const all = (list) => ({ data: { allTasks: list } });
const down = () => Promise.reject(new TypeError('Failed to fetch'));
const refusal = (message) => Promise.reject({ message, graphQLErrors: [{ message, extensions: { code: 'BAD_USER_INPUT' } }] });
const rows = () => api.tasks.map((t) => [t.id, t.content, t.status]);
const sentOps = () => mutate.mock.calls.map((c) => [CREATE_TASK, UPDATE_TASK, UPDATE_TASK_STATUS, DELETE_TASK].indexOf(c[0].mutation)).map((i) => ['create', 'update', 'status', 'delete'][i]);

const device = () => createSavedCopy({ app: 'todogeek', userId: 'chef', factory: null });
const mount = (savedCopy) => render(<TaskProvider userId="chef" savedCopy={savedCopy}><Probe /></TaskProvider>);
const reload = (savedCopy) => { cleanup(); return mount(savedCopy); };

const LIST = [
  { id: 't1', content: 'Call the vet', status: 'pending' },
  { id: 't2', content: 'Pay the water bill', status: 'pending' },
];

/** Mount on a device that has read LIST from the server once. */
async function opened() {
  const store = device();
  mount(store);
  await flush();
  query.mockResolvedValueOnce(all(LIST));
  await act(async () => { await api.fetchTasks(); });
  return store;
}

beforeEach(() => {
  mutate.mockReset();
  query.mockReset();
  query.mockImplementation(down);
  reachability.report(true);
});
afterEach(() => { cleanup(); reachability.report(true); });

describe('a write that cannot reach the server', () => {
  it('add: the task shows at once, waits on the device, and no error is raised', async () => {
    const store = await opened();
    mutate.mockImplementation(down);
    let made;
    await act(async () => { made = await api.createTask({ content: 'Buy stamps', clientId: 'c-1' }); });

    expect(made.id).toBe('local_c-1');
    expect(rows()).toContainEqual(['local_c-1', 'Buy stamps', 'pending']);
    expect(api.error).toBeNull();
    expect(api.waiting).toBe(1);
    const kept = await store.outbox.all();
    expect(kept.map((e) => [e.op, e.clientId, e.creates])).toEqual([['createTask', 'c-1', 'local_c-1']]);
  });

  it('tick, edit and delete: each shows at once and waits', async () => {
    await opened();
    mutate.mockImplementation(down);
    await act(async () => { await api.updateTaskStatus('t1', 'completed'); });
    await act(async () => { await api.updateTask('t2', { content: 'Pay the water bill today' }); });
    expect(rows()).toEqual(expect.arrayContaining([['t1', 'Call the vet', 'completed'], ['t2', 'Pay the water bill today', 'pending']]));
    let gone;
    await act(async () => { gone = await api.deleteTask('t2'); });
    expect(gone).toBe(true);
    expect(api.tasks.map((t) => t.id)).toEqual(['t1']);
    expect(api.error).toBeNull();
    expect(api.waiting).toBe(3);
  });

  it('once known to be down, nothing is even tried; and writes queue behind what is waiting', async () => {
    await opened();
    mutate.mockImplementation(down);
    await act(async () => { await api.updateTaskStatus('t1', 'completed'); });
    const tried = mutate.mock.calls.length;
    await act(async () => { await api.createTask({ content: 'Second', clientId: 'c-2' }); });
    await act(async () => { await api.updateTask('t2', { content: 'Edited' }); });
    expect(mutate.mock.calls.length).toBe(tried);
    expect(api.waiting).toBe(3);
  });

  it('a refusal is NOT queued: the row goes back and the person is told', async () => {
    await opened();
    mutate.mockImplementation(() => refusal('Content is too long'));
    await act(async () => { await api.updateTaskStatus('t1', 'completed'); });
    expect(rows()).toContainEqual(['t1', 'Call the vet', 'pending']);
    expect(api.error?.message).toBe('Content is too long');
    expect(api.waiting).toBe(0);
    expect(isQueueable({ networkError: { statusCode: 401 } })).toBe(false);
    expect(isQueueable({ networkError: { statusCode: 502 } })).toBe(true);
    expect(isQueueable(new Error('some bug'))).toBe(false);
  });

  it('after a reload with the server still down, the waiting changes are still on screen', async () => {
    const store = await opened();
    mutate.mockImplementation(down);
    await act(async () => { await api.createTask({ content: 'Buy stamps', clientId: 'c-1' }); });
    await act(async () => { await api.updateTaskStatus('t1', 'completed'); });
    await act(async () => { await api.deleteTask('t2'); });

    reload(store);
    await flush();
    await waitFor(() => expect(api.tasks.length).toBe(2));
    expect(rows()).toEqual(expect.arrayContaining([['t1', 'Call the vet', 'completed'], ['local_c-1', 'Buy stamps', 'pending']]));
    expect(api.waiting).toBe(3);
  });
});

describe('when the server answers again', () => {
  it('everything is sent in the order it was made, once, and the list is read again', async () => {
    await opened();
    mutate.mockImplementation(down);
    await act(async () => { await api.createTask({ content: 'Buy stamps', clientId: 'c-1' }); });
    await act(async () => { await api.updateTask('local_c-1', { content: 'Buy stamps and envelopes' }); });
    await act(async () => { await api.updateTaskStatus('t1', 'completed'); });
    await act(async () => { await api.deleteTask('t2'); });

    mutate.mockReset();
    mutate.mockImplementation(({ mutation, variables }) => {
      if (mutation === CREATE_TASK) return Promise.resolve({ data: { createTask: { id: 'srv-9', content: variables.content, status: 'pending' } } });
      if (mutation === UPDATE_TASK) return Promise.resolve({ data: { updateTask: { id: variables.id, ...variables.input } } });
      if (mutation === UPDATE_TASK_STATUS) return Promise.resolve({ data: { updateTaskStatus: { id: variables.id, status: variables.status } } });
      return Promise.resolve({ data: { deleteTask: { success: true } } });
    });
    const after = [{ id: 't1', content: 'Call the vet', status: 'completed' }, { id: 'srv-9', content: 'Buy stamps and envelopes', status: 'pending' }];
    query.mockReset();
    query.mockResolvedValue(all(after));

    await act(async () => { await api.sendWaiting(); });
    await waitFor(() => expect(api.waiting).toBe(0));

    expect(sentOps()).toEqual(['create', 'update', 'status', 'delete']);
    // The edit of the task made while down went out under the server's id.
    expect(mutate.mock.calls[1][0].variables.id).toBe('srv-9');
    expect(mutate.mock.calls[0][0].variables.clientId).toBe('c-1');
    await waitFor(() => expect(query).toHaveBeenCalled());
    await waitFor(() => expect(api.tasks.map((t) => t.id).sort()).toEqual(['srv-9', 't1']));
    expect(api.tasks.some((t) => String(t.id).startsWith('local_'))).toBe(false);
  });

  it('a change the server refuses on the way out is kept and named, not dropped; the rest go', async () => {
    await opened();
    mutate.mockImplementation(down);
    await act(async () => { await api.updateTask('t1', { content: 'x'.repeat(10) }); });
    await act(async () => { await api.updateTaskStatus('t2', 'completed'); });

    mutate.mockReset();
    mutate.mockImplementation(({ mutation, variables }) => (mutation === UPDATE_TASK
      ? refusal('Content is too long')
      : Promise.resolve({ data: { updateTaskStatus: { id: variables.id, status: variables.status } } })));
    query.mockReset();
    query.mockResolvedValue(all([{ ...LIST[0] }, { ...LIST[1], status: 'completed' }]));
    await act(async () => { await api.sendWaiting(); });

    await waitFor(() => expect(api.parked.length).toBe(1));
    expect(api.parked[0]).toMatchObject({ op: 'updateTask', label: 'Call the vet', error: 'Content is too long' });
    expect(api.waiting).toBe(0);
    // Discarding it puts the row back to what the server has.
    await act(async () => { await api.discardChange(api.parked[0].seq); });
    await waitFor(() => expect(api.parked.length).toBe(0));
    expect(rows()).toContainEqual(['t1', 'Call the vet', 'pending']);
  });

  it('a delete of a task already gone on the server counts as done', async () => {
    await opened();
    mutate.mockImplementation(down);
    await act(async () => { await api.deleteTask('t2'); });
    mutate.mockReset();
    mutate.mockImplementation(() => refusal('Task not found'));
    query.mockReset();
    query.mockResolvedValue(all([LIST[0]]));
    await act(async () => { await api.sendWaiting(); });
    await waitFor(() => expect(api.waiting).toBe(0));
    expect(api.parked.length).toBe(0);
  });

  it('a read that lands while changes are waiting does not undo them on screen', async () => {
    await opened();
    mutate.mockImplementation(down);
    await act(async () => { await api.createTask({ content: 'Buy stamps', clientId: 'c-1' }); });
    await act(async () => { await api.updateTaskStatus('t1', 'completed'); });
    // The server answers a read (it is back) before the queue has gone out.
    query.mockReset();
    query.mockResolvedValueOnce(all(LIST));
    await act(async () => { await api.fetchTasks(); });
    expect(rows()).toEqual(expect.arrayContaining([['t1', 'Call the vet', 'completed'], ['local_c-1', 'Buy stamps', 'pending']]));
  });
});

describe('a server that hangs', () => {
  it('a change whose request is still out is on the device within two seconds, so a reload does not lose it', async () => {
    const store = await opened();
    // A powered-off box: the request never answers.
    mutate.mockImplementation(() => new Promise(() => {}));
    act(() => { api.updateTaskStatus('t1', 'completed'); });
    act(() => { api.createTask({ content: 'Buy stamps', clientId: 'c-1' }); });
    expect((await store.outbox.all()).length).toBe(0);
    await waitFor(async () => expect((await store.outbox.all()).map((e) => e.op).sort()).toEqual(['createTask', 'updateTaskStatus']), { timeout: 3000 });

    // The page reloaded with both requests still out: both changes are on it.
    reload(store);
    await flush();
    await waitFor(() => expect(rows()).toEqual(expect.arrayContaining([['t1', 'Call the vet', 'completed'], ['local_c-1', 'Buy stamps', 'pending']])));
  });

  it('answered after all: nothing is left on the device and nothing is sent twice', async () => {
    const store = await opened();
    let respond;
    mutate.mockImplementation(() => new Promise((resolve) => { respond = resolve; }));
    let ticking;
    act(() => { ticking = api.updateTaskStatus('t1', 'completed'); });
    await waitFor(async () => expect((await store.outbox.all()).length).toBe(1), { timeout: 3000 });
    await act(async () => { respond({ data: { updateTaskStatus: { id: 't1', status: 'completed' } } }); await ticking; });
    await waitFor(async () => expect((await store.outbox.all()).length).toBe(0));
    await act(async () => { await api.sendWaiting(); });
    expect(mutate).toHaveBeenCalledTimes(1);
    expect(api.waiting).toBe(0);
  });
});

describe("Today's order, changed while down", () => {
  it('waits on the device, the newest replaces the older, and a task made while down goes out under its real id', async () => {
    await opened();
    mutate.mockImplementation(down);
    await act(async () => { await api.createTask({ content: 'Buy stamps', clientId: 'c-1' }); });
    await act(async () => { await api.queueOrder('2026-12-01', ['t2', 't1', 'local_c-1']); });
    await act(async () => { await api.queueOrder('2026-12-01', ['local_c-1', 't2', 't1']); });
    expect(api.waiting).toBe(2);

    mutate.mockReset();
    mutate.mockImplementation(({ mutation, variables }) => (mutation === CREATE_TASK
      ? Promise.resolve({ data: { createTask: { id: 'srv-9', content: variables.content, status: 'pending' } } })
      : Promise.resolve({ data: { saveDailyTaskOrder: { success: true } } })));
    query.mockReset();
    query.mockResolvedValue(all(LIST));
    await act(async () => { await api.sendWaiting(); });
    await waitFor(() => expect(api.waiting).toBe(0));
    const order = mutate.mock.calls.filter((c) => c[0].mutation === SAVE_DAILY_TASK_ORDER);
    expect(order.length).toBe(1);
    expect(order[0][0].variables).toEqual({ dateKey: '2026-12-01', orderedTaskIds: ['srv-9', 't2', 't1'] });
  });
});

describe('applyWaiting', () => {
  it('is safe to apply twice', () => {
    const entries = [
      { op: 'createTask', local: { task: { id: 'local_a', content: 'New', status: 'pending' } } },
      { op: 'updateTaskStatus', local: { id: 't1', rawId: 't1', patch: { status: 'completed' } } },
      { op: 'deleteTask', local: { id: 't2', rawId: 't2' } },
    ];
    const once = applyWaiting(LIST, entries);
    const twice = applyWaiting(once, entries);
    expect(twice.map((t) => [t.id, t.status])).toEqual(once.map((t) => [t.id, t.status]));
    expect(once.map((t) => t.id).sort()).toEqual(['local_a', 't1']);
  });
});

describe('signing out with changes waiting', () => {
  it('asks, in the count; and asks nothing when nothing waits', () => {
    expect(signOutQuestion(0)).toBe('');
    expect(signOutQuestion(1)).toBe('1 change has not been sent to TodoGeek yet. Signing out now loses it. Sign out anyway?');
    expect(signOutQuestion(3)).toMatch(/^3 changes have not been sent/);
  });
});


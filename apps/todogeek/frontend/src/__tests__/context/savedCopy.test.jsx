/**
 * The list kept on this device (DOCS/OFFLINE_PLAN.md A3, 2026-11-30).
 *
 * TodoGeek held its list in React state only: with the server down it opened
 * to "Couldn't reach your list". It now writes each good read to the device
 * and opens to that copy. "Reload" here is a second mount handed the same
 * store, which is what a reload is to IndexedDB.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, act, cleanup } from '@testing-library/react';
import { createSavedCopy } from '@geeksuite/offline';

const mutate = vi.fn();
const query = vi.fn();

vi.mock('@apollo/client', async () => {
  const actual = await vi.importActual('@apollo/client');
  return {
    ...actual,
    useApolloClient: () => ({ mutate: (...a) => mutate(...a), query: (...a) => query(...a) }),
  };
});

const { TaskProvider, useTaskContext, SAVE_COPY_AFTER_MS } = await import('../../context/TaskContext');
const { SAVED_LIST_KEY } = await import('../../offline/savedCopy.js');

let api;
function Probe() {
  api = useTaskContext();
  return null;
}

const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const all = (list) => ({ data: { allTasks: list } });
const serverDown = () => Promise.reject(new TypeError('Failed to fetch'));
const ids = () => api.tasks.map((t) => t.id);

/** A device store with no IndexedDB behind it: lasts as long as the object. */
const device = () => createSavedCopy({ app: 'todogeek', userId: 'chef', factory: null });

const mount = (savedCopy) => render(<TaskProvider userId="chef" savedCopy={savedCopy}><Probe /></TaskProvider>);
const reload = (savedCopy) => { cleanup(); return mount(savedCopy); };

const LIST = [
  { id: 't1', content: 'Call the vet', status: 'pending' },
  { id: 't2', content: 'Pay the water bill', status: 'pending' },
];

beforeEach(() => {
  mutate.mockReset();
  query.mockReset();
});
afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

describe('the saved copy of the list', () => {
  it('a good read is written to the device, with when it was read', async () => {
    const store = device();
    mount(store);
    await flush();
    query.mockResolvedValueOnce(all(LIST));
    const before = Date.now();
    await act(async () => { await api.fetchTasks(); });

    const saved = await store.get(SAVED_LIST_KEY);
    expect(saved.value.tasks.map((t) => t.id)).toEqual(['t1', 't2']);
    expect(saved.value.readAt).toBeGreaterThanOrEqual(before);
    expect(api.restored).toBe(false);
    expect(api.listAsOf).toBe(saved.value.readAt);
  });

  it('server down on the next open: the list is there, marked as the device copy', async () => {
    const store = device();
    await store.put(SAVED_LIST_KEY, { tasks: LIST, readAt: 1_000 });

    mount(store);
    await flush();
    expect(ids()).toEqual(['t1', 't2']);
    expect(api.restored).toBe(true);
    expect(api.listAsOf).toBe(1_000);

    query.mockImplementation(serverDown);
    let result;
    await act(async () => { result = await api.fetchTasks(); });
    expect(result.status).toBe('error');
    expect(ids()).toEqual(['t1', 't2']);
    expect(api.restored).toBe(true);
    expect(api.listAsOf).toBe(1_000);
  });

  it('server up on the next open: the fresh answer replaces the copy', async () => {
    const store = device();
    await store.put(SAVED_LIST_KEY, { tasks: LIST, readAt: 1_000 });
    mount(store);
    await flush();
    expect(api.restored).toBe(true);

    query.mockResolvedValue(all([{ id: 't2', content: 'Pay the water bill', status: 'pending' }, { id: 't3', content: 'New', status: 'pending' }]));
    await act(async () => { await api.fetchTasks(); });
    expect(ids()).toEqual(['t2', 't3']);
    expect(api.restored).toBe(false);
    expect(api.listAsOf).toBeGreaterThan(1_000);
    expect((await store.get(SAVED_LIST_KEY)).value.tasks.map((t) => t.id)).toEqual(['t2', 't3']);
  });

  it('a fresh answer that lands before the device copy is read is not replaced by it', async () => {
    const store = device();
    await store.put(SAVED_LIST_KEY, { tasks: LIST, readAt: 1_000 });
    // Hold the device read back until after the server has answered.
    let release;
    const slow = { ...store, get: (key) => new Promise((resolve) => { release = () => store.get(key).then(resolve); }) };
    mount(slow);
    query.mockResolvedValueOnce(all([{ id: 'fresh', content: 'From the server', status: 'pending' }]));
    await act(async () => { await api.fetchTasks(); });
    await act(async () => { release(); await new Promise((r) => setTimeout(r, 0)); });

    expect(ids()).toEqual(['fresh']);
    expect(api.restored).toBe(false);
  });

  it('nothing saved and server down: an empty list, not marked as a copy', async () => {
    mount(device());
    await flush();
    query.mockImplementation(serverDown);
    await act(async () => { await api.fetchTasks(); });
    expect(ids()).toEqual([]);
    expect(api.restored).toBe(false);
    expect(api.listAsOf).toBeNull();
  });

  it('a change made after a good read reaches the copy, keeping the read time', async () => {
    const store = device();
    mount(store);
    await flush();
    query.mockResolvedValueOnce(all(LIST));
    await act(async () => { await api.fetchTasks(); });
    const readAt = api.listAsOf;

    mutate.mockResolvedValueOnce({ data: { createTask: { id: 'new1', content: 'Typed just now', status: 'pending', isSeriesMaster: false } } });
    await act(async () => { await api.createTask({ content: 'Typed just now' }); });
    await act(async () => { await new Promise((r) => setTimeout(r, SAVE_COPY_AFTER_MS + 100)); });

    const saved = await store.get(SAVED_LIST_KEY);
    expect(saved.value.tasks.map((t) => t.id)).toContain('new1');
    expect(saved.value.readAt).toBe(readAt);

    // And it is there after a reload with the server down.
    query.mockImplementation(serverDown);
    reload(store);
    await flush();
    expect(ids()).toContain('new1');
  });

  it('the device copy is never written back over itself before a fresh read', async () => {
    const store = device();
    await store.put(SAVED_LIST_KEY, { tasks: LIST, readAt: 1_000 });
    const put = vi.spyOn(store, 'put');
    mount(store);
    await flush();
    await act(async () => { await new Promise((r) => setTimeout(r, SAVE_COPY_AFTER_MS + 100)); });
    expect(put).not.toHaveBeenCalled();
    expect((await store.get(SAVED_LIST_KEY)).value.readAt).toBe(1_000);
  });

  it('no signed-in user: nothing is kept', async () => {
    render(<TaskProvider><Probe /></TaskProvider>);
    await flush();
    query.mockResolvedValueOnce(all(LIST));
    await act(async () => { await api.fetchTasks(); });
    expect(ids()).toEqual(['t1', 't2']);
    expect(api.restored).toBe(false);
  });
});

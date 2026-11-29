/**
 * PenContext — every change offers an Undo that really undoes it; a delete is
 * deferred until the Undo window closes; the cross-off holds the row for the
 * strike, and not at all under reduced motion.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, act } from '@testing-library/react';

const fake = {};
const toasts = [];
let reduced = false;

vi.mock('../../context/TaskContext.jsx', () => ({ useTaskContext: () => fake }));
const USER = { id: 'u1' };
vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ user: { ...USER } }) }));
vi.mock('@apollo/client', async () => {
  const actual = await vi.importActual('@apollo/client');
  return { ...actual, useMutation: () => [vi.fn(() => Promise.resolve({}))] };
});
vi.mock('@geeksuite/ui', async () => ({
  // The real number: UNDO_MS is the suite's action-toast life.
  GEEK_TOAST_ACTION_DURATION: (await vi.importActual('@geeksuite/ui')).GEEK_TOAST_ACTION_DURATION,
  useToast: () => ({
    notify: (message, opts) => { toasts.push({ message, ...opts }); return toasts.length; },
    dismiss: vi.fn(),
  }),
  useReducedMotion: () => reduced,
}));

const { PenProvider, usePen, UNDO_MS, SETTLE_MS } = await import('../../context/PenContext.jsx');
const { dueDateOn } = await import('../../utils/penViews');

const task = (over = {}) => ({ id: 't1', content: 'Call Dana', status: 'pending', dueDate: '2026-09-29T00:00:00.000Z', ...over });

function mount(tasks = [task()], overrides = {}) {
  fake.tasks = tasks;
  fake.fetchTasks = vi.fn(() => Promise.resolve());
  fake.updateTaskStatus = vi.fn((id, status) => Promise.resolve({ id, status }));
  fake.updateTask = vi.fn((id, fields) => Promise.resolve({ id, ...fields }));
  fake.deleteTask = vi.fn(() => Promise.resolve(true));
  fake.createTask = vi.fn((input) => Promise.resolve({ id: 'new1', ...input }));
  Object.assign(fake, overrides);
  const ref = { current: null };
  const Probe = () => { ref.current = usePen(); return null; };
  const utils = render(<PenProvider><Probe /></PenProvider>);
  return { ref, ...utils };
}

const lastUndo = () => toasts[toasts.length - 1].action.props.onClick;

beforeEach(() => { toasts.length = 0; reduced = false; });
afterEach(() => { vi.useRealTimers(); });

describe('Undo', () => {
  it('ticking offers Undo, and Undo restores the previous status', async () => {
    const { ref } = mount([task({ status: 'migrated_future' })]);
    await act(async () => { await ref.current.toggleDone(task({ status: 'migrated_future' })); });
    expect(fake.updateTaskStatus).toHaveBeenCalledWith('t1', 'completed');
    expect(toasts.at(-1).message).toBe('Done.');
    expect(toasts.at(-1).duration).toBe(UNDO_MS);
    act(() => lastUndo()());
    expect(fake.updateTaskStatus).toHaveBeenLastCalledWith('t1', 'migrated_future');
  });

  it('Undo acts on the id the server gave a repeat occurrence', async () => {
    const { ref } = mount([task({ id: 'virtual_m1_123' })], {
      updateTaskStatus: vi.fn(() => Promise.resolve({ id: 'real9', status: 'completed' })),
    });
    await act(async () => { await ref.current.toggleDone(task({ id: 'virtual_m1_123' })); });
    act(() => lastUndo()());
    expect(fake.updateTaskStatus).toHaveBeenLastCalledWith('real9', 'pending');
  });

  it('ticking a repeat says when the next one is: "Done. Next: Mon 30 Nov" (2026-11-29)', async () => {
    const occ = (day) => task({ id: `virtual_m1_${day}`, seriesId: 'm1', hasDueTime: false, dueDate: `2026-11-${day}T00:00:00.000Z`, recurrenceRule: 'DTSTART:20261101T000000Z\nRRULE:FREQ=DAILY' });
    const { ref } = mount([occ('29'), occ('30'), occ('28')], { skipEarlierOccurrences: vi.fn() });
    await act(async () => { await ref.current.toggleDone(occ('29')); });
    expect(toasts.at(-1).message).toBe('Done. Next: Mon 30 Nov');
    // Undo is still the action.
    act(() => lastUndo()());
    expect(fake.updateTaskStatus).toHaveBeenLastCalledWith('virtual_m1_29', 'pending');
  });

  it('a change to a repeat, or to every one, reads the list again (the rows are the series)', async () => {
    const { ref } = mount();
    await act(async () => { await Promise.resolve(); });
    const reads = fake.fetchTasks.mock.calls.length;
    await act(async () => { await ref.current.save(task(), { content: 'x' }, 'THIS_INSTANCE'); });
    expect(fake.fetchTasks.mock.calls.length).toBe(reads);
    await act(async () => { await ref.current.save(task(), { recurrenceRule: 'DTSTART:20261129T000000Z\nRRULE:FREQ=DAILY', dueDate: '2026-11-29' }); });
    expect(fake.fetchTasks.mock.calls.length).toBe(reads + 1);
    await act(async () => { await ref.current.save(task({ id: 'virtual_m1_1' }), { dueDate: '2026-11-30' }, 'ALL_INSTANCES'); });
    expect(fake.fetchTasks.mock.calls.length).toBe(reads + 2);
  });

  it('un-ticking from Done puts it back, and Undo re-completes it', async () => {
    const { ref } = mount([task({ status: 'completed' })]);
    await act(async () => { await ref.current.toggleDone(task({ status: 'completed' })); });
    expect(fake.updateTaskStatus).toHaveBeenCalledWith('t1', 'pending');
    expect(toasts.at(-1).message).toBe('Back on the list.');
    act(() => lastUndo()());
    expect(fake.updateTaskStatus).toHaveBeenLastCalledWith('t1', 'completed');
  });

  it('moving offers Undo, and Undo puts the old due date back', async () => {
    const { ref } = mount();
    await act(async () => { await ref.current.moveTo(task(), '2026-10-02', { label: 'Moved.' }); });
    // Optimistic since 2026-11-15 (3.18).
    expect(fake.updateTask).toHaveBeenCalledWith('t1', { dueDate: '2026-10-02' }, 'THIS_INSTANCE', { optimistic: true });
    act(() => lastUndo()());
    // The old value goes back with its own flag: a legacy ISO midnight is date-only.
    expect(fake.updateTask).toHaveBeenLastCalledWith('t1', { dueDate: '2026-09-29T00:00:00.000Z', hasDueTime: false }, 'THIS_INSTANCE', { optimistic: true });
  });

  it('removing one task’s date says "Date removed." and Undo puts the date back', async () => {
    const { ref } = mount();
    await act(async () => { await ref.current.moveTo(task(), null); });
    expect(fake.updateTask).toHaveBeenCalledWith('t1', { dueDate: null }, 'THIS_INSTANCE', { optimistic: true });
    expect(toasts.at(-1).message).toBe('Date removed.');
    act(() => lastUndo()());
    expect(fake.updateTask).toHaveBeenLastCalledWith('t1', { dueDate: '2026-09-29T00:00:00.000Z', hasDueTime: false }, 'THIS_INSTANCE', { optimistic: true });
  });

  // 2026-11-29: "Remove dates" replaced "Move all to today" (which only made
  // the same tasks late again the next morning).
  it('"Remove dates" takes the date off each, with one toast, and one Undo restores each date', async () => {
    const a = task({ id: 'a', dueDate: '2026-09-20T00:00:00.000Z' });
    const b = task({ id: 'b', dueDate: new Date(2026, 8, 25, 14, 30).toISOString() });
    const { ref } = mount([a, b]);
    expect(ref.current.moveAllToToday).toBeUndefined();
    let n;
    await act(async () => { n = await ref.current.removeDates([a, b]); });
    expect(n).toBe(2);
    expect(fake.updateTask).toHaveBeenCalledTimes(2);
    expect(fake.updateTask).toHaveBeenCalledWith('a', { dueDate: null }, 'THIS_INSTANCE', { optimistic: true });
    expect(fake.updateTask).toHaveBeenCalledWith('b', { dueDate: null }, 'THIS_INSTANCE', { optimistic: true });
    expect(toasts).toHaveLength(1);
    expect(toasts.at(-1).message).toBe('Removed the date from 2 tasks.');
    expect(toasts.at(-1).duration).toBe(UNDO_MS);
    act(() => lastUndo()());
    expect(fake.updateTask).toHaveBeenCalledTimes(4);
    expect(fake.updateTask).toHaveBeenCalledWith('a', { dueDate: '2026-09-20T00:00:00.000Z', hasDueTime: false }, 'THIS_INSTANCE', { optimistic: true });
    // A timed task gets its time back too.
    expect(fake.updateTask).toHaveBeenCalledWith('b', { dueDate: b.dueDate, hasDueTime: true }, 'THIS_INSTANCE', { optimistic: true });
  });

  it('"Remove dates" on one task says "1 task"; a task the server refuses is left out of the count and the Undo', async () => {
    const a = task({ id: 'a', dueDate: '2026-09-20T00:00:00.000Z' });
    const b = task({ id: 'b', dueDate: '2026-09-25T00:00:00.000Z' });
    const { ref } = mount([a, b], {
      updateTask: vi.fn((id, fields) => (id === 'b' && fields.dueDate === null ? Promise.reject(new Error('no')) : Promise.resolve({ id, ...fields }))),
    });
    let n;
    await act(async () => { n = await ref.current.removeDates([a, b]); });
    expect(n).toBe(1);
    expect(toasts.at(-1).message).toBe('Removed the date from 1 task.');
    act(() => lastUndo()());
    expect(fake.updateTask).toHaveBeenCalledTimes(3);
    expect(fake.updateTask).toHaveBeenLastCalledWith('a', { dueDate: '2026-09-20T00:00:00.000Z', hasDueTime: false }, 'THIS_INSTANCE', { optimistic: true });
  });

  it('"Remove dates" with nothing changed offers nothing', async () => {
    const a = task({ id: 'a', dueDate: '2026-09-20T00:00:00.000Z' });
    const { ref } = mount([a], { updateTask: vi.fn(() => Promise.reject(new Error('no'))) });
    let n;
    await act(async () => { n = await ref.current.removeDates([a]); });
    expect(n).toBe(0);
    expect(toasts).toHaveLength(0);
  });
});

describe('deleting is deferred, so Undo loses nothing', () => {
  it('hides at once, and Undo inside the window means the server never hears of it', async () => {
    vi.useFakeTimers();
    const { ref } = mount();
    act(() => ref.current.remove(task()));
    expect(ref.current.corpus).toHaveLength(0);
    act(() => lastUndo()());
    expect(ref.current.corpus).toHaveLength(1);
    await act(async () => { vi.advanceTimersByTime(UNDO_MS + 10); });
    expect(fake.deleteTask).not.toHaveBeenCalled();
  });

  // Review 2026-11-19: TodoGeek's Undo ran 6 s while the suite's action
  // toasts run 8 s. The toast and the deferred delete both use the suite's.
  it('the window is the suite’s action-toast life, for the toast and the delete alike', async () => {
    const { GEEK_TOAST_ACTION_DURATION: life } = await vi.importActual('@geeksuite/ui');
    vi.useFakeTimers();
    const { ref } = mount();
    act(() => ref.current.remove(task()));
    expect(toasts.at(-1).duration).toBe(life);
    await act(async () => { vi.advanceTimersByTime(life - 10); });
    expect(fake.deleteTask).not.toHaveBeenCalled();
    await act(async () => { vi.advanceTimersByTime(20); });
    expect(fake.deleteTask).toHaveBeenCalledWith('t1', null);
  });

  it('sends the delete when the window closes', async () => {
    vi.useFakeTimers();
    const { ref } = mount();
    act(() => ref.current.remove(task()));
    expect(fake.deleteTask).not.toHaveBeenCalled();
    await act(async () => { vi.advanceTimersByTime(UNDO_MS + 10); });
    expect(fake.deleteTask).toHaveBeenCalledWith('t1', null);
  });
});

describe('the cross-off', () => {
  it('holds a ticked row in place for the strike, then lets it go', async () => {
    vi.useFakeTimers();
    const { ref } = mount();
    await act(async () => { await ref.current.toggleDone(task()); });
    expect(ref.current.settling.has('t1')).toBe(true);
    await act(async () => { vi.advanceTimersByTime(SETTLE_MS + 10); });
    expect(ref.current.settling.has('t1')).toBe(false);
  });

  it('is instant under prefers-reduced-motion: no hold at all', async () => {
    reduced = true;
    const { ref } = mount();
    await act(async () => { await ref.current.toggleDone(task()); });
    expect(ref.current.settling.size).toBe(0);
  });
});

describe('the tag filter', () => {
  it('a pinned tag filters every view\'s list, and clearing it brings everything back', () => {
    const { ref } = mount([task({ id: 'a', tags: ['work'] }), task({ id: 'b', tags: ['home'] }), task({ id: 'c', tags: ['Work'] })]);
    expect(ref.current.visible).toHaveLength(3);
    act(() => ref.current.setTagFilter('work'));
    expect(ref.current.visible.map((t) => t.id)).toEqual(['a', 'c']);
    expect(ref.current.corpus).toHaveLength(3);
    act(() => ref.current.setTagFilter(null));
    expect(ref.current.visible).toHaveLength(3);
  });
});

describe('dueDateOn', () => {
  it('keeps a date-only task date-only', () => {
    expect(dueDateOn(task(), '2026-10-01')).toBe('2026-10-01');
  });
  it('keeps a timed task\'s clock time on the new day', () => {
    const timed = task({ dueDate: new Date(2026, 8, 29, 14, 30).toISOString() });
    const moved = new Date(dueDateOn(timed, '2026-10-01'));
    expect([moved.getFullYear(), moved.getMonth(), moved.getDate(), moved.getHours(), moved.getMinutes()]).toEqual([2026, 9, 1, 14, 30]);
  });
});

describe('the day turns over on its own', () => {
  it('a page left open past midnight moves `now` to the new day', async () => {
    vi.useFakeTimers({ now: new Date(2026, 9, 29, 23, 59, 30), toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const { ref } = mount();
    await act(async () => {});
    expect(ref.current.now.getDate()).toBe(29);
    await act(async () => { vi.advanceTimersByTime(29 * 1000); });
    expect(ref.current.now.getDate()).toBe(29);
    await act(async () => { vi.advanceTimersByTime(3 * 1000); });
    expect(ref.current.now.getDate()).toBe(30);
    expect(ref.current.now.getMonth()).toBe(9);
  });
});

/**
 * Today's drag-to-reorder, on the page (DOCS/SORTING_RULES.md § "Manual
 * order (Today)"): a grip on every row of the list (not a late one, not a
 * row that is settling); the saved order is what the page shows; Alt+↑/↓ and
 * the grip's arrows move a task within the list and save the whole day's
 * order; a pinned tag filter moves only what it shows; each move is said in
 * a polite live region — never a private task's words.
 *
 * One list since 2026-11-29: tasks with no date are in it with today's
 * (there is no Anytime section), and what is late is shown in place above
 * it, in the j/k order, with no grip.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '@mui/material/styles';
import { createTodoTheme } from '../../theme/theme';
import { filterByTag } from '../../utils/penViews';

process.env.TZ = 'America/Chicago';

const pen = {};
const daily = { ids: [], loaded: true, save: vi.fn() };
let dailyKeys = [];
vi.mock('../../context/PenContext', () => ({ usePen: () => pen }));
vi.mock('../../hooks/usePinnedTags', () => ({ default: () => ({ pinned: ['work'], toggle: vi.fn(), setPinned: vi.fn(), loaded: true }) }));
vi.mock('../../hooks/useDailyOrder', () => ({ default: (key) => { dailyKeys.push(key); return daily; } }));

const { default: TodayPage } = await import('../../pages/TodayPage');

const now = new Date(2026, 9, 29, 10, 0);
const today = '2026-10-29T00:00:00.000Z';
const t = (id, over = {}) => ({ id, content: id, status: 'pending', tags: [], dueDate: today, createdAt: '2026-10-01T00:00:00.000Z', ...over });

// By the normal rule (important first, then oldest first; the old Medium is
// nothing): Call Dana, a1, Write notes, Buy milk, Fix the fence, a2.
// a1 and a2 have no date and are in the same list.
const created = (d) => ({ createdAt: `2026-10-0${d}T00:00:00.000Z` });
const CORPUS = [
  t('Late one', { dueDate: '2026-10-27T00:00:00.000Z' }),
  t('Buy milk', { ...created(3) }),
  t('Call Dana', { priority: 1, tags: ['work'], ...created(1) }),
  t('Write notes', { priority: 2, ...created(2) }),
  t('Fix the fence', { tags: ['work'], ...created(4) }),
  t('a1', { dueDate: null, priority: 1, ...created(5) }),
  t('a2', { dueDate: null, ...created(6) }),
];
const AUTO = ['Call Dana', 'a1', 'Write notes', 'Buy milk', 'Fix the fence', 'a2'];

function setPen({ tagFilter = null, corpus = CORPUS, settling = new Set() } = {}) {
  Object.assign(pen, {
    loaded: true, now, corpus, visible: filterByTag(corpus, tagFilter), settling, tagFilter,
    setTagFilter: vi.fn(), setHelpOpen: vi.fn(), toggleDone: vi.fn(), moveTo: vi.fn(),
    moveToTomorrow: vi.fn(), removeDates: vi.fn(), remove: vi.fn(), save: vi.fn(), add: vi.fn(),
  });
}

const mount = () => render(
  <MemoryRouter>
    <ThemeProvider theme={createTodoTheme('light')}><TodayPage /></ThemeProvider>
  </MemoryRouter>,
);

const rowsIn = (name) => within(screen.getByRole('region', { name }))
  .getAllByRole('listitem')
  .map((li) => li.getAttribute('data-row-id'));
const key = (k, extra = {}) => act(() => { fireEvent.keyDown(window, { key: k, ...extra }); });
const said = () => document.querySelector('[data-order-said]').textContent;

beforeEach(() => {
  setPen();
  daily.ids = [];
  daily.save = vi.fn();
  dailyKeys = [];
});

describe('the grip', () => {
  it('every row of the list has one — "Move <words>" — dated or not, and a late row has none', () => {
    mount();
    const today = screen.getByRole('region', { name: 'Today' });
    expect(within(today).getByRole('button', { name: 'Move Buy milk' })).toBeInTheDocument();
    expect(within(today).getByRole('button', { name: 'Move a2' })).toBeInTheDocument();
    expect(within(today).getAllByRole('button', { name: /^Move / })).toHaveLength(6);
    expect(screen.queryByRole('region', { name: 'Anytime' })).toBeNull();
    // Late is on the page without opening anything, and is not sortable.
    const late = screen.getByRole('region', { name: '1 late' });
    expect(late.querySelector('[data-drag-handle]')).toBeNull();
    expect(within(late).getByText('Late one')).toBeInTheDocument();
  });

  it('a row that is settling (ticked, about to leave) has no grip', () => {
    const ticked = { ...CORPUS[1], status: 'completed', completedAt: now.toISOString() };
    setPen({ corpus: CORPUS.map((x) => (x.id === ticked.id ? ticked : x)), settling: new Set([ticked.id]) });
    mount();
    expect(screen.getByText('Buy milk').closest('[data-row-id]')).toHaveAttribute('data-crossed', 'true');
    expect(screen.queryByRole('button', { name: 'Move Buy milk' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Move Call Dana' })).toBeInTheDocument();
  });

  it('tapping the words still opens the row', () => {
    mount();
    const words = screen.getByText('Buy milk').closest('button');
    fireEvent.click(words);
    expect(words).toHaveAttribute('aria-expanded', 'true');
    expect(daily.save).not.toHaveBeenCalled();
  });
});

describe('the saved order', () => {
  it('reads the order for the page’s local day', () => {
    mount();
    expect(dailyKeys.at(-1)).toBe('2026-10-29');
  });

  it('with none saved, the normal rule', () => {
    mount();
    expect(rowsIn('Today')).toEqual(AUTO);
    expect(rowsIn('1 late')).toEqual(['Late one']);
  });

  it('a saved order is what the page shows', () => {
    daily.ids = ['Fix the fence', 'Buy milk', 'Call Dana', 'Write notes', 'a2', 'a1'];
    mount();
    expect(rowsIn('Today')).toEqual(['Fix the fence', 'Buy milk', 'Call Dana', 'Write notes', 'a2', 'a1']);
  });

  it('a saved order mixes dated and undated tasks; a task not in it is placed by the rule', () => {
    // a1 (important, not saved) goes before the first saved task the rule puts after it.
    daily.ids = ['a2', 'Fix the fence', 'Call Dana', 'Buy milk', 'Write notes'];
    mount();
    expect(rowsIn('Today')).toEqual(['a1', 'a2', 'Fix the fence', 'Call Dana', 'Buy milk', 'Write notes']);
  });
});

describe('moving by keys', () => {
  it('Alt+↓ moves the selected task down one, saves the whole day, and says so', () => {
    mount();
    key('j'); // Late one: what is late is first in the j/k order
    key('j'); // Call Dana
    key('ArrowDown', { altKey: true });
    expect(daily.save).toHaveBeenCalledTimes(1);
    expect(daily.save).toHaveBeenCalledWith(['a1', 'Call Dana', 'Write notes', 'Buy milk', 'Fix the fence', 'a2']);
    expect(said()).toBe('Moved ‘Call Dana’ to position 2 of 6.');
  });

  it('Alt+↑ at the top of the list does nothing (it never crosses into what is late), nor Alt+↓ at the bottom', () => {
    mount();
    key('j'); key('j'); // Call Dana, first of the list, right under Late one
    key('ArrowUp', { altKey: true });
    expect(daily.save).not.toHaveBeenCalled();
    key('j'); key('j'); key('j'); key('j'); key('j'); // a2, last of the list
    key('ArrowDown', { altKey: true });
    expect(daily.save).not.toHaveBeenCalled();
    expect(rowsIn('1 late')).toEqual(['Late one']);
  });

  it('a task with no date moves among the dated ones: it is one list', () => {
    mount();
    for (let i = 0; i < 7; i += 1) key('j'); // a2, last of the list
    key('ArrowUp', { altKey: true });
    expect(daily.save).toHaveBeenLastCalledWith(['Call Dana', 'a1', 'Write notes', 'Buy milk', 'a2', 'Fix the fence']);
    expect(said()).toBe('Moved ‘a2’ to position 5 of 6.');
  });

  it('plain arrows on a focused grip move its task', () => {
    mount();
    fireEvent.keyDown(screen.getByRole('button', { name: 'Move Buy milk' }), { key: 'ArrowUp' });
    expect(daily.save).toHaveBeenCalledWith(['Call Dana', 'a1', 'Buy milk', 'Write notes', 'Fix the fence', 'a2']);
    expect(said()).toBe('Moved ‘Buy milk’ to position 3 of 6.');
  });

  it('a late task is in the j/k order without opening anything, and does not move', () => {
    mount();
    key('j'); // Late one
    key('ArrowDown', { altKey: true });
    expect(daily.save).not.toHaveBeenCalled();
    expect(said()).toBe('');
    // …but it is the selected row: its keys act on it.
    key('t');
    expect(pen.moveToTomorrow).toHaveBeenCalledTimes(1);
    expect(pen.moveToTomorrow.mock.calls[0][0]).toMatchObject({ id: 'Late one' });
  });

  it('a settling task does not move', () => {
    const ticked = { ...CORPUS[2], status: 'completed', completedAt: now.toISOString() };
    setPen({ corpus: CORPUS.map((x) => (x.id === ticked.id ? ticked : x)), settling: new Set([ticked.id]) });
    mount();
    key('j'); key('j'); // Late one, then Call Dana, crossed
    key('ArrowDown', { altKey: true });
    expect(daily.save).not.toHaveBeenCalled();
  });

  it('with a pinned tag on, only the shown tasks trade places; the hidden ones keep theirs', () => {
    setPen({ tagFilter: 'work' });
    mount();
    expect(rowsIn('Today')).toEqual(['Call Dana', 'Fix the fence']);
    key('j'); // Call Dana (Late one is not tagged #work, so it is not shown)
    key('ArrowDown', { altKey: true });
    // The whole list was: Call Dana, a1, Write notes, Buy milk, Fix the fence, a2.
    expect(daily.save).toHaveBeenCalledWith(['Fix the fence', 'a1', 'Write notes', 'Buy milk', 'Call Dana', 'a2']);
    expect(said()).toBe('Moved ‘Call Dana’ to position 2 of 2.');
  });

  it('a private task is announced as "Private task"', () => {
    setPen({ corpus: [...CORPUS, t('Fire Jane', { private: true, priority: 1, createdAt: '2026-09-01T00:00:00.000Z' })] });
    mount();
    key('j'); key('j'); // Late one, then Fire Jane: important and older than Call Dana
    key('ArrowDown', { altKey: true });
    expect(said()).toBe('Moved ‘Private task’ to position 2 of 7.');
    expect(said()).not.toContain('Jane');
  });

  it('the live region is polite', () => {
    mount();
    const region = document.querySelector('[data-order-said]');
    expect(region).toHaveAttribute('aria-live', 'polite');
    expect(region).toHaveAttribute('role', 'status');
  });
});

/**
 * The pages, wired: Today shows what is late in place under a count, with
 * "Remove dates", and tasks with no date in the same list as today's (one
 * list since 2026-11-29); Upcoming shows only days that have something; Done
 * un-completes in one tap and has no search box; a tag filters, and so does a tag inside a tag.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '@mui/material/styles';
import { createTodoTheme } from '../../theme/theme';
import { filterByTag } from '../../utils/penViews';

process.env.TZ = 'America/Chicago';

const pen = {};
vi.mock('../../context/PenContext', () => ({ usePen: () => pen }));
// Today's saved manual order (hooks/useDailyOrder.js): none here — the normal rule.
vi.mock('../../hooks/useDailyOrder', () => ({ default: () => ({ ids: [], loaded: true, save: vi.fn() }) }));

const { default: TodayPage } = await import('../../pages/TodayPage');
const { default: UpcomingPage } = await import('../../pages/UpcomingPage');
const { default: DonePage } = await import('../../pages/DonePage');
const { default: SearchPage } = await import('../../pages/SearchPage');

const now = new Date(2026, 8, 29, 10, 0);
const on = (m, d) => `2026-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}T00:00:00.000Z`;
let seq = 0;
const t = (over) => ({ id: `t${++seq}`, status: 'pending', tags: [], createdAt: on(9, 1), ...over });

const CORPUS = [
  t({ content: 'Late one', dueDate: on(9, 25) }),
  t({ content: 'Late two', dueDate: on(9, 27), tags: ['work'] }),
  t({ content: 'Due today', dueDate: on(9, 29), tags: ['work'] }),
  t({ content: 'Whenever', dueDate: null }),
  t({ content: 'Tomorrow thing', dueDate: on(9, 30) }),
  t({ content: 'Friday thing', dueDate: on(10, 2) }),
  t({ content: 'Finished', dueDate: on(9, 29), status: 'completed', completedAt: new Date(2026, 8, 29, 9).toISOString() }),
];

function setPen(tagFilter = null) {
  Object.assign(pen, {
    loaded: true,
    now,
    corpus: CORPUS,
    visible: filterByTag(CORPUS, tagFilter),
    settling: new Set(),
    tagFilter,
    setTagFilter: vi.fn(),
    setHelpOpen: vi.fn(),
    toggleDone: vi.fn(),
    moveTo: vi.fn(),
    moveToTomorrow: vi.fn(),
    removeDates: vi.fn(),
    remove: vi.fn(),
    save: vi.fn(),
    add: vi.fn(),
  });
}

const mount = (page) => render(
  <MemoryRouter>
    <ThemeProvider theme={createTodoTheme('light')}>{React.createElement(page)}</ThemeProvider>
  </MemoryRouter>,
);

beforeEach(() => setPen());

describe('Today', () => {
  it('shows late tasks in place under a count: nothing to open, no "carried over" line', () => {
    mount(TodayPage);
    expect(screen.queryByRole('button', { name: /carried over/i })).toBeNull();
    const late = screen.getByRole('region', { name: '2 late' });
    expect(within(late).getByText('Late one')).toBeInTheDocument();
    expect(within(late).getByText('Late two')).toBeInTheDocument();
    expect(within(late).getByText('4 days late')).toBeInTheDocument();
    expect(within(late).queryByText('Due today')).toBeNull();
  });

  it('"Remove dates" hands every late task over at once', () => {
    mount(TodayPage);
    expect(screen.queryByRole('button', { name: /move all to today/i })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Remove dates' }));
    expect(pen.removeDates).toHaveBeenCalledTimes(1);
    expect(pen.removeDates.mock.calls[0][0].map((x) => x.content)).toEqual(['Late one', 'Late two']);
  });

  it('"Remove dates" is only offered for two or more: one late task has its own row actions', () => {
    pen.visible = CORPUS.filter((x) => x.content !== 'Late one');
    mount(TodayPage);
    expect(within(screen.getByRole('region', { name: '1 late' })).getByText('Late two')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remove dates' })).toBeNull();
  });

  it('shows today’s tasks and the ones with no date as one list, and the desk-calendar counts', () => {
    mount(TodayPage);
    const today = screen.getByRole('region', { name: 'Today' });
    expect(within(today).getByText('Due today')).toBeInTheDocument();
    expect(within(today).getByText('Whenever')).toBeInTheDocument();
    expect(within(today).queryByText('Late one')).toBeNull();
    expect(screen.queryByRole('region', { name: 'Anytime' })).toBeNull();
    expect(screen.queryByText('Anytime')).toBeNull();
    expect(screen.getByText('4 to do · 1 done')).toBeInTheDocument();
    expect(screen.queryByText('Tomorrow thing')).toBeNull();
  });

  it('keeps a ticked row in place, crossed, while it settles', () => {
    const done = { ...CORPUS[2], status: 'completed', completedAt: now.toISOString() };
    pen.visible = CORPUS.map((x) => (x.id === done.id ? done : x));
    pen.settling = new Set([done.id]);
    const { container } = mount(TodayPage);
    const row = container.querySelector(`[data-row-id="${done.id}"]`);
    expect(row).toHaveAttribute('data-crossed', 'true');
    expect(within(row).getByRole('checkbox')).toHaveAttribute('aria-checked', 'true');
  });

  it('a tag filters the list', () => {
    setPen('work');
    mount(TodayPage);
    expect(screen.getByText('Due today')).toBeInTheDocument();
    expect(screen.queryByText('Whenever')).toBeNull();
    expect(screen.getByRole('button', { name: '#work' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('tapping a tag sets the filter; nothing is pinned first', () => {
    mount(TodayPage);
    fireEvent.click(screen.getByRole('button', { name: '#work' }));
    expect(pen.setTagFilter).toHaveBeenCalledWith('work');
    expect(screen.queryByRole('button', { name: /pin/i })).toBeNull();
  });

  describe('a tag inside a tag', () => {
    const NESTED = [
      t({ content: 'Sweep the garage', dueDate: on(9, 29), tags: ['home/garage'] }),
      t({ content: 'Fix the tap', dueDate: on(9, 29), tags: ['home/kitchen'] }),
      t({ content: 'Pay the rates', dueDate: on(9, 29), tags: ['home'] }),
      t({ content: 'Standup', dueDate: on(9, 29), tags: ['work'] }),
    ];
    const nested = (tagFilter) => {
      setPen(tagFilter);
      Object.assign(pen, { corpus: NESTED, visible: filterByTag(NESTED, tagFilter) });
    };

    it('the parent shows its own tasks and the ones beneath it, and offers the tags inside', () => {
      nested('home');
      mount(TodayPage);
      ['Sweep the garage', 'Fix the tap', 'Pay the rates'].forEach((words) => expect(screen.getByText(words)).toBeInTheDocument());
      expect(screen.queryByText('Standup')).toBeNull();
      expect(screen.getByRole('button', { name: '#home' })).toHaveAttribute('aria-pressed', 'true');
      fireEvent.click(screen.getByRole('button', { name: '#home/garage' }));
      expect(pen.setTagFilter).toHaveBeenCalledWith('home/garage');
    });

    it('inside: the path is one chip a level; the level that is on goes back up, "All" clears', () => {
      nested('home/garage');
      mount(TodayPage);
      expect(screen.getByText('Sweep the garage')).toBeInTheDocument();
      expect(screen.queryByText('Pay the rates')).toBeNull();
      expect(screen.getByRole('button', { name: '#home/garage' })).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByRole('button', { name: '#home' })).toHaveAttribute('aria-pressed', 'false');
      fireEvent.click(screen.getByRole('button', { name: '#home/garage' }));
      expect(pen.setTagFilter).toHaveBeenLastCalledWith('home');
      fireEvent.click(screen.getByRole('button', { name: 'All' }));
      expect(pen.setTagFilter).toHaveBeenLastCalledWith(null);
    });

    it('"All tags…" opens every tag as a tree; a line in it filters', () => {
      nested(null);
      mount(TodayPage);
      fireEvent.click(screen.getByRole('button', { name: 'All tags…' }));
      const sheet = screen.getByRole('dialog');
      expect(within(sheet).getByRole('button', { name: '#home, 3 to do' })).toBeInTheDocument();
      fireEvent.click(within(sheet).getByRole('button', { name: '#home/kitchen, 1 to do' }));
      expect(pen.setTagFilter).toHaveBeenCalledWith('home/kitchen');
    });
  });
});

describe('Upcoming', () => {
  it('lists only the days that have tasks', () => {
    mount(UpcomingPage);
    const days = screen.getAllByRole('heading', { level: 2 }).map((h) => h.getAttribute('aria-label'));
    expect(days).toEqual(['Tomorrow, Wednesday 30 September', 'Friday 2 October']);
  });
});

describe('Done', () => {
  it('one tap on the square puts a task back on the list', () => {
    mount(DonePage);
    fireEvent.click(screen.getByRole('checkbox', { name: /not done: finished/i }));
    expect(pen.toggleDone).toHaveBeenCalledWith(expect.objectContaining({ content: 'Finished' }));
  });

  // 2026-11-29: the search box went from Done (Search lists finished tasks too).
  it('has no search box and no tag chips: the list only (2026-11-29 §7, §8)', () => {
    mount(DonePage);
    expect(screen.queryByRole('searchbox')).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByPlaceholderText(/search/i)).toBeNull();
    expect(screen.getByText('Finished')).toBeInTheDocument();
    expect(screen.getByText('1 crossed off')).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Filter by tag' })).toBeNull();
  });

  it('shows every finished task and clears a tag filter left on from Today (§8)', () => {
    setPen('home');
    mount(DonePage);
    expect(screen.getByText('Finished')).toBeInTheDocument();
    expect(pen.setTagFilter).toHaveBeenCalledWith(null);
  });
});

describe('Search and the tag filter (2026-11-29, §8)', () => {
  it('has no chips, searches everything, and clears a filter left on from Today', () => {
    setPen('home');
    mount(SearchPage);
    expect(screen.queryByRole('navigation', { name: 'Filter by tag' })).toBeNull();
    expect(pen.setTagFilter).toHaveBeenCalledWith(null);
  });
  it('Upcoming keeps the filter and its chips', () => {
    setPen('work');
    mount(UpcomingPage);
    expect(screen.getByRole('navigation', { name: 'Filter by tag' })).toBeInTheDocument();
    expect(pen.setTagFilter).not.toHaveBeenCalled();
  });
});

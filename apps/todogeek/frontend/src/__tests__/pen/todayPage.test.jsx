/**
 * Today's page, wave 2: loading counts, add-box focus, phone Reorder mode, a failed load;
 * and one list (2026-11-29): what is late in place, no Anytime, the phone's one-line header.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '@mui/material/styles';
import { createTodoTheme } from '../../theme/theme';
import { filterByTag } from '../../utils/penViews';

process.env.TZ = 'America/Chicago';
const pen = {};
vi.mock('../../context/PenContext', () => ({ usePen: () => pen }));
vi.mock('../../hooks/useDailyOrder', () => ({ default: () => ({ ids: [], loaded: true, save: vi.fn() }) }));
const { default: TodayPage } = await import('../../pages/TodayPage');

const now = new Date(2026, 9, 29, 10, 0);
const today = '2026-10-29T00:00:00.000Z';
const t = (id, over = {}) => ({ id, content: id, status: 'pending', tags: [], dueDate: today, createdAt: '2026-10-01T00:00:00.000Z', ...over });

function setPen(corpus, extra = {}) {
  Object.keys(pen).forEach((k) => delete pen[k]);
  Object.assign(pen, {
    loaded: true, now, corpus, visible: filterByTag(corpus, null), settling: new Set(), tagFilter: null,
    setTagFilter: vi.fn(), setHelpOpen: vi.fn(), toggleDone: vi.fn(), moveTo: vi.fn(), moveToTomorrow: vi.fn(),
    removeDates: vi.fn(), remove: vi.fn(), save: vi.fn(), add: vi.fn(), refresh: vi.fn(), ...extra,
  });
}
const ui = () => (
  <MemoryRouter><ThemeProvider theme={createTodoTheme('light')}><TodayPage /></ThemeProvider></MemoryRouter>
);

const realMatchMedia = window.matchMedia;
/** `desktop`: wide + hover + fine pointer; otherwise a phone. */
const device = (kind) => {
  // The suite's useFormFactor reads the window size too (tablet wave 3).
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: kind === 'desktop' ? 1280 : 390 });
  Object.defineProperty(window, 'innerHeight', { configurable: true, writable: true, value: kind === 'desktop' ? 900 : 844 });
  window.matchMedia = (query) => {
    const wide = kind === 'desktop';
    const matches = /max-width/.test(query) ? !wide : /any-hover|any-pointer: fine|pointer: fine/.test(query) ? wide : false;
    return { matches, media: query, onchange: null, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false };
  };
};
beforeEach(() => { device('desktop'); });
afterEach(() => { window.matchMedia = realMatchMedia; });

describe('the counts', () => {
  it('say nothing while the list is loading (not "0 to do · 0 done")', () => {
    setPen([], { loaded: false });
    render(ui());
    expect(document.querySelector('[data-desk-counts]').textContent.trim()).toBe('');
    expect(screen.queryByText(/0 to do/)).toBeNull();
  });
  it('count to-dos only: a note and an event are not to do', () => {
    setPen([t('a'), t('b', { signifier: '-' }), t('c', { signifier: '@' })]);
    render(ui());
    expect(screen.getByText('1 to do · 0 done')).toBeInTheDocument();
  });
});

describe('a failed load', () => {
  it('is said with a Retry, not drawn as "Nothing to do"', () => {
    const refresh = vi.fn();
    setPen([], { loadError: new Error('503'), refresh });
    render(ui());
    expect(screen.queryByText(/nothing to do/i)).toBeNull();
    expect(document.querySelector('[data-today-empty]')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(refresh).toHaveBeenCalled();
  });
});

describe('the add box takes focus once, not every time Today empties (4.13)', () => {
  it('does not steal focus when the last task is ticked off', () => {
    setPen([t('a')]);
    const { rerender } = render(ui());
    expect(document.activeElement).not.toBe(screen.getByRole('textbox', { name: 'New task' }));
    setPen([t('a', { status: 'completed', completedAt: new Date(2026, 9, 29, 9).toISOString() })]);
    rerender(ui());
    expect(screen.getByText('0 to do · 1 done')).toBeInTheDocument();
    expect(document.activeElement).not.toBe(screen.getByRole('textbox', { name: 'New task' }));
  });
  it('still focuses on opening an empty Today on a desktop', () => {
    setPen([]);
    render(ui());
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'New task' }));
  });
  it('is sticky on a desktop', () => {
    setPen([t('a')]);
    render(ui());
    expect(document.querySelector('[data-add-sticky]')).not.toBeNull();
  });
});

describe('phone: grips behind Reorder (3.16)', () => {
  it('has none until Reorder is pressed', () => {
    device('phone');
    setPen([t('a'), t('b')]);
    render(ui());
    const today = screen.getByRole('region', { name: 'Today' });
    expect(today.querySelector('[data-drag-handle]')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Reorder' }));
    expect(within(today).getAllByRole('button', { name: /^Move / })).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Done reordering' }));
    expect(today.querySelector('[data-drag-handle]')).toBeNull();
  });
  it('Reorder sits at the end of the tag chip row, not on a line of its own (review 2026-11-18 #1)', () => {
    device('phone');
    setPen([t('a', { tags: ['work'] }), t('b')]);
    render(ui());
    const toggle = screen.getByRole('button', { name: 'Reorder' });
    const chipRow = toggle.closest('[data-chip-row]');
    expect(chipRow).not.toBeNull();
    expect(within(chipRow).getByRole('navigation', { name: 'Filter by tag' })).toBeInTheDocument();
  });
  it('with no tags at all there is no tag row, and Reorder is still there', () => {
    device('phone');
    setPen([t('a'), t('b')]);
    render(ui());
    expect(screen.queryByRole('navigation', { name: 'Filter by tag' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Reorder' })).toBeInTheDocument();
  });
  it('the add box is docked and stays when an editor is open', () => {
    device('phone');
    setPen([t('a')]);
    render(ui());
    fireEvent.click(screen.getByRole('button', { name: /^a$/ }));
    expect(document.querySelector('[data-add-dock]')).not.toBeNull();
  });
});

describe('an empty Today is not a dead end (review 2026-11-18 #11)', () => {
  it('names the next dated task and opens Upcoming', () => {
    setPen([t('Draft the offsite agenda', { dueDate: '2026-10-31T00:00:00.000Z' })]);
    render(ui());
    expect(screen.getByText('Nothing to do.')).toBeInTheDocument();
    const next = screen.getByRole('link', { name: /^Next: Sat 31 · Draft the offsite agenda$/ });
    expect(next.getAttribute('href')).toBe('/upcoming');
  });
  it('keeps a private task’s words out of it', () => {
    setPen([t('Call the lawyer', { dueDate: '2026-10-31T00:00:00.000Z', private: true })]);
    render(ui());
    expect(screen.getByRole('link', { name: /Next: Sat 31 · Private task/ })).toBeInTheDocument();
    expect(screen.queryByText(/Call the lawyer/)).toBeNull();
  });
  it('with nothing ahead, points at the add box: above it on a desktop, below on a phone', () => {
    setPen([]);
    const { unmount } = render(ui());
    expect(screen.getByText('Type in the box above to add one.')).toBeInTheDocument();
    unmount();
    device('phone');
    setPen([]);
    render(ui());
    expect(screen.getByText('Type below to add one.')).toBeInTheDocument();
  });
});

describe('one list: what is late is shown in place, and a task with no date is on Today (2026-11-29)', () => {
  const late1 = () => t('Renew the passport', { dueDate: '2026-10-26T00:00:00.000Z' });
  const late2 = () => t('Call the plumber', { dueDate: '2026-10-28T00:00:00.000Z' });

  it('late rows are on the page under "2 late" without clicking anything; there is no "carried over" fold', () => {
    setPen([late2(), late1(), t('Buy milk'), t('Someday', { dueDate: null })]);
    render(ui());
    expect(screen.queryByRole('button', { name: /carried over/i })).toBeNull();
    expect(screen.queryByText(/carried over/i)).toBeNull();
    expect(screen.getByRole('heading', { level: 2, name: '2 late' })).toBeInTheDocument();
    const late = screen.getByRole('region', { name: '2 late' });
    expect(late).toHaveAttribute('data-late');
    expect(within(late).getAllByRole('listitem').map((li) => li.getAttribute('data-row-id')))
      .toEqual(['Renew the passport', 'Call the plumber']);
    expect(within(late).getByText('3 days late')).toBeInTheDocument();
    expect(within(late).getByText('1 day late')).toBeInTheDocument();
    // Late comes before the list on the page.
    const today = screen.getByRole('region', { name: 'Today' });
    expect(late.compareDocumentPosition(today) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // What the header counts is what is on the screen.
    expect(screen.getByText('4 to do · 0 done')).toBeInTheDocument();
    expect(screen.getAllByRole('checkbox', { name: /^Done: / })).toHaveLength(4);
  });

  it('"Remove dates" hands every late task over at once, and only those', () => {
    setPen([late2(), late1(), t('Buy milk'), t('Someday', { dueDate: null })]);
    render(ui());
    const button = screen.getByRole('button', { name: 'Remove dates' });
    expect(button).toHaveAttribute('data-remove-dates');
    expect(screen.queryByRole('button', { name: /move all to today/i })).toBeNull();
    fireEvent.click(button);
    expect(pen.removeDates).toHaveBeenCalledTimes(1);
    expect(pen.removeDates.mock.calls[0][0].map((x) => x.id)).toEqual(['Renew the passport', 'Call the plumber']);
  });

  it('one late task is "1 late" with no "Remove dates"; none late, no late section at all', () => {
    setPen([late1(), t('Buy milk')]);
    const { unmount } = render(ui());
    expect(screen.getByRole('region', { name: '1 late' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remove dates' })).toBeNull();
    expect(document.querySelector('[data-remove-dates]')).toBeNull();
    unmount();
    setPen([t('Buy milk')]);
    render(ui());
    expect(document.querySelector('[data-late]')).toBeNull();
    expect(screen.queryByText(/\blate\b/)).toBeNull();
  });

  it('a task with no date is in the Today region, with today’s; there is no Anytime region', () => {
    setPen([t('Buy milk'), t('Someday', { dueDate: null }), t('No date field', { dueDate: undefined })]);
    render(ui());
    const today = screen.getByRole('region', { name: 'Today' });
    expect(within(today).getAllByRole('listitem').map((li) => li.getAttribute('data-row-id')).sort())
      .toEqual(['Buy milk', 'No date field', 'Someday']);
    expect(screen.queryByRole('region', { name: 'Anytime' })).toBeNull();
    expect(screen.queryByText('Anytime')).toBeNull();
    expect(document.querySelector('[data-late]')).toBeNull();
    expect(screen.getByText('3 to do · 0 done')).toBeInTheDocument();
  });

  it('with only late tasks, the page does not also say "Nothing to do."', () => {
    setPen([late1()]);
    render(ui());
    expect(screen.getByRole('region', { name: '1 late' })).toBeInTheDocument();
    expect(screen.queryByText('Nothing to do.')).toBeNull();
    expect(document.querySelector('[data-today-empty]')).toBeNull();
  });

  it('an empty list under a tag filter names the tag', () => {
    setPen([t('Buy milk')], { tagFilter: 'work', visible: [] });
    render(ui());
    expect(screen.getByText('Nothing tagged #work to do.')).toBeInTheDocument();
  });
});

describe('the header: one line on a phone, the desk calendar where there is room (2026-11-29)', () => {
  it('phone: "Thu 29 Oct" and the counts on one line', () => {
    device('phone');
    setPen([t('a'), t('b', { dueDate: null })]);
    render(ui());
    const header = document.querySelector('[data-desk-date="compact"]');
    expect(header).not.toBeNull();
    expect(within(header).getByRole('heading', { level: 1, name: 'Today, Thursday 29 October' })).toBeInTheDocument();
    expect(within(header).getByText('Thu 29 Oct')).toBeInTheDocument();
    expect(header.querySelector('[data-desk-counts]').textContent).toBe('2 to do · 0 done');
  });
  it('desktop: not compact', () => {
    setPen([t('a')]);
    render(ui());
    expect(document.querySelector('[data-desk-date="compact"]')).toBeNull();
    expect(document.querySelector('[data-desk-counts]').textContent).toBe('1 to do · 0 done');
  });
});

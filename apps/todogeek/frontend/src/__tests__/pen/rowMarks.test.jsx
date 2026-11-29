/**
 * What a row shows and does, wave 2: notes and events are not to-dos (D4),
 * done is neutral ink (D7), a passed time is marked, row actions follow ANY
 * hover-capable pointer (4.3), a finished row has no left swipe (3.21), a
 * private task's words stay out of the date sheet (D5 / 1.21).
 */
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { createTodoTheme } from '../../theme/theme';
import { penOf } from '../../theme/pen';
import PenRow, { timePassed } from '../../components/pen/PenRow';
import DatePickSheet from '../../components/pen/DatePickSheet';
import { PrivacyProvider } from '../../context/PrivacyContext';
import { applyKinds, isCheckable } from '../../components/pen/penKinds';
import { swipeOutcome } from '../../hooks/useSwipe';
import { todaySections } from '../../utils/penViews';

process.env.TZ = 'America/Chicago';
const now = new Date(2026, 8, 29, 10, 0);
const theme = createTodoTheme('light');
const p = penOf(theme);
const t = (over = {}) => ({
  id: 't1', content: 'Water the plants', status: 'pending', priority: null, note: null, tags: [],
  dueDate: '2026-09-29T00:00:00.000Z', ...over,
});
const row = (task, props = {}) => render(
  <ThemeProvider theme={theme}><PrivacyProvider><ul><PenRow task={task} now={now} {...props} /></ul></PrivacyProvider></ThemeProvider>,
);

const realMatchMedia = window.matchMedia;
const media = (re) => {
  window.matchMedia = (query) => ({
    matches: re.test(query), media: query, onchange: null,
    addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {},
    dispatchEvent: () => false,
  });
};
afterEach(() => { window.matchMedia = realMatchMedia; });

describe('notes and events are written down, not ticked (D4)', () => {
  it('a note and an event have no checkbox, and show their glyph where it would be', () => {
    const { unmount } = row(t({ signifier: '-', content: 'Gate code is 4471' }));
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(document.querySelector('[data-record-glyph="-"]')).not.toBeNull();
    unmount();
    row(t({ signifier: '@', content: 'Standup' }));
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(document.querySelector('[data-record-glyph="@"]')).not.toBeNull();
  });

  // 2026-11-29: the ? ! > < glyphs are no longer drawn. The old kinds are
  // still to-dos; `!` is the Important flag (the red bar), the rest are plain.
  it('a question, an important task, a migrated and a scheduled one are still to-dos, with no kind glyph', () => {
    for (const signifier of ['?', '!', '>', '<']) {
      const { unmount } = row(t({ signifier }));
      expect(screen.getByRole('checkbox'), signifier).toBeInTheDocument();
      expect(document.querySelector('[data-kind-glyph]'), signifier).toBeNull();
      expect(document.querySelector('[data-record-glyph]'), signifier).toBeNull();
      expect(Boolean(document.querySelector('[data-priority-mark="1"]')), signifier).toBe(signifier === '!');
      unmount();
    }
  });

  it('they do not count as to-dos and do not carry over', () => {
    const tasks = [
      t({ id: 'todo' }),
      t({ id: 'note', signifier: '-' }),
      t({ id: 'event', signifier: '@' }),
      t({ id: 'old-todo', dueDate: '2026-09-25T00:00:00.000Z' }),
      t({ id: 'old-event', signifier: '@', dueDate: '2026-09-25T00:00:00.000Z' }),
      t({ id: 'old-note', signifier: '-', dueDate: '2026-09-25T00:00:00.000Z' }),
      t({ id: 'undated-note', signifier: '-', dueDate: null }),
    ];
    const s = applyKinds(todaySections(tasks, now));
    expect(s.overdue.map((x) => x.id)).toEqual(['old-todo']);
    // Still shown today; a note with no date is on the one list too (there is no Anytime).
    expect(s.today.map((x) => x.id).sort()).toEqual(['event', 'note', 'todo', 'undated-note']);
    expect(s.anytime).toEqual([]);
    expect(s.counts.toDo).toBe(2); // todo + old-todo
    expect(isCheckable(t())).toBe(true);
  });

  it('a swipe right on a note does not promise done', () => {
    expect(swipeOutcome(120, 360, { right: false })).toBeNull();
    expect(swipeOutcome(120, 360)).toBe('done');
  });
});

describe('priority is one flag: one red bar, or nothing (2026-11-29)', () => {
  const mark = () => document.querySelector('[data-priority-mark]');
  it('priority 1 draws the red bar and is read out as "important"', () => {
    row(t({ priority: 1 }));
    expect(mark()).toHaveAttribute('data-priority-mark', '1');
    expect(mark()).toHaveAttribute('aria-hidden');
    expect(screen.getByRole('button', { name: /^Water the plants, important$/ })).toBeInTheDocument();
  });
  it('the old ! kind is the same flag', () => {
    row(t({ signifier: '!' }));
    expect(mark()).toHaveAttribute('data-priority-mark', '1');
    expect(screen.getByRole('button', { name: /^Water the plants, important$/ })).toBeInTheDocument();
  });
  it.each([2, 3, null])('priority %s draws nothing and says nothing', (priority) => {
    row(t({ priority }));
    expect(mark()).toBeNull();
    expect(screen.getByRole('button', { name: /^Water the plants$/ })).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/priority|important/i);
  });
});

describe('a finished row has no left swipe (3.21)', () => {
  it('left is off, right (not done) is on', () => {
    expect(swipeOutcome(-100, 360, { left: false })).toBeNull();
    expect(swipeOutcome(-300, 360, { left: false })).toBeNull();
    expect(swipeOutcome(-100, 360)).toBe('tomorrow');
    expect(swipeOutcome(100, 360, { left: false })).toBe('done');
  });
});

describe('done is neutral ink, not red (D7)', () => {
  it('the ticked square is filled grey-ink, never the red of high and late', () => {
    row(t({ status: 'completed' }));
    const square = screen.getByRole('checkbox').firstElementChild;
    const bg = getComputedStyle(square).backgroundColor;
    expect(bg).not.toBe('');
    const hex = (c) => c.replace('#', '').toLowerCase();
    const rgb = (h) => `rgb(${[0, 2, 4].map((i) => parseInt(hex(h).slice(i, i + 2), 16)).join(', ')})`;
    expect(bg).toBe(rgb(p.grey));
    expect(bg).not.toBe(rgb(p.red));
  });
});

describe('a passed time is marked', () => {
  const when = { text: '9am' };
  const rgb = (h) => `rgb(${[0, 2, 4].map((i) => parseInt(h.replace('#', '').slice(i, i + 2), 16)).join(', ')})`;
  it('an open task timed earlier today', () => {
    expect(timePassed(t({ dueDate: new Date(2026, 8, 29, 9).toISOString() }), when, now)).toBe(true);
  });
  it('not a later time, a done task, a date-only task or another day', () => {
    expect(timePassed(t({ dueDate: new Date(2026, 8, 29, 15).toISOString() }), { text: '3pm' }, now)).toBe(false);
    expect(timePassed(t({ status: 'completed', dueDate: new Date(2026, 8, 29, 9).toISOString() }), when, now)).toBe(false);
    expect(timePassed(t(), { text: '' }, now)).toBe(false);
    expect(timePassed(t({ dueDate: new Date(2026, 8, 28, 9).toISOString() }), { text: '1 day late', late: true }, now)).toBe(false);
  });
  it('the row says so, in grey: red is for late and important (2026-11-29, §6)', () => {
    const { unmount } = row(t({ dueDate: new Date(2026, 8, 29, 9).toISOString() }));
    const passed = screen.getByText('9am · passed');
    expect(getComputedStyle(passed).color).toBe(rgb(p.grey));
    expect(getComputedStyle(passed).color).not.toBe(rgb(p.red));
    unmount();
    // Late stays red.
    row(t({ dueDate: new Date(2026, 8, 27, 9).toISOString() }));
    expect(getComputedStyle(screen.getByText('2 days late')).color).toBe(rgb(p.red));
  });
});

describe('row actions follow any hover-capable pointer (4.3)', () => {
  it('a tablet whose PRIMARY pointer is a finger, with a trackpad attached, gets them', () => {
    media(/any-hover:\s*hover|any-pointer:\s*fine/);
    row(t());
    expect(document.querySelector('[data-row-actions]')).not.toBeNull();
  });
  it('the time is gone, not fading, while the actions show (no icons over "2pm", review 2026-11-18 #6)', () => {
    media(/any-hover:\s*hover|any-pointer:\s*fine/);
    row(t({ dueDate: new Date(2026, 8, 29, 14).toISOString() }));
    const when = document.querySelector('[data-row-when="column"]');
    const actions = document.querySelector('[data-row-actions]');
    expect(getComputedStyle(when).transition || '').not.toMatch(/opacity/);
    expect(getComputedStyle(actions).transition || '').not.toMatch(/opacity/);
    const css = [...document.querySelectorAll('style')].map((s) => s.textContent).join('\n');
    expect(css).toMatch(/:focus-within \[data-row-when="column"\]\{opacity:0;visibility:hidden;\}/);
  });
  it('a touch-only device does not', () => {
    media(/^$/);
    row(t());
    expect(document.querySelector('[data-row-actions]')).toBeNull();
  });
});

describe('the date sheet does not repeat a private task’s words', () => {
  it('names it "Private task"', () => {
    render(
      <ThemeProvider theme={theme}>
        <DatePickSheet task={t({ private: true, content: 'Fire Jane' })} now={now} onPick={vi.fn()} onClose={vi.fn()} />
      </ThemeProvider>,
    );
    expect(document.body.textContent).not.toContain('Fire Jane');
    expect(screen.getByText('Private task')).toBeInTheDocument();
  });
  it('still names an ordinary task', () => {
    render(
      <ThemeProvider theme={theme}>
        <DatePickSheet task={t({ content: 'Water the plants' })} now={now} onPick={vi.fn()} onClose={vi.fn()} />
      </ThemeProvider>,
    );
    expect(screen.getByText('Water the plants')).toBeInTheDocument();
  });
});

describe('the date sheet: "No date", and not the day it is already on (2026-11-29)', () => {
  const sheet = (task, onPick = vi.fn(), onClose = vi.fn()) => {
    render(<ThemeProvider theme={theme}><DatePickSheet task={task} now={now} onPick={onPick} onClose={onClose} /></ThemeProvider>);
    return { onPick, onClose };
  };
  it('"No date" takes the date off and says "Date removed."', () => {
    const task = t({ dueDate: '2026-09-27T00:00:00.000Z' });
    const { onPick, onClose } = sheet(task);
    expect(screen.queryByRole('button', { name: /anytime/i })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'No date' }));
    expect(onPick).toHaveBeenCalledWith(task, null, 'Date removed.');
    expect(onClose).toHaveBeenCalled();
  });
  it('a task with no date is not offered "No date"', () => {
    sheet(t({ dueDate: null }));
    expect(screen.queryByRole('button', { name: 'No date' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Today' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tomorrow' })).toBeInTheDocument();
  });
  it('a task due today is not offered "Today"; one due tomorrow is not offered "Tomorrow"', () => {
    const { unmount } = render(<ThemeProvider theme={theme}><DatePickSheet task={t()} now={now} onPick={vi.fn()} onClose={vi.fn()} /></ThemeProvider>);
    expect(screen.queryByRole('button', { name: 'Today' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Tomorrow' })).toBeInTheDocument();
    unmount();
    sheet(t({ dueDate: '2026-09-30T00:00:00.000Z' }));
    expect(screen.getByRole('button', { name: 'Today' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Tomorrow' })).toBeNull();
  });
  it('a late task is offered every quick date', () => {
    const task = t({ dueDate: '2026-09-27T00:00:00.000Z' });
    const { onPick } = sheet(task);
    fireEvent.click(screen.getByRole('button', { name: 'Today' }));
    expect(onPick).toHaveBeenCalledWith(task, '2026-09-29', 'Moved to today.');
  });
});

describe('the date sheet is ruled paper, like the editor (2026-11-29, §13)', () => {
  it('has no outlined boxes or floating labels; "Another day" is a label above a line', () => {
    const onPick = vi.fn();
    render(<ThemeProvider theme={theme}><DatePickSheet task={t()} now={now} onPick={onPick} onClose={vi.fn()} /></ThemeProvider>);
    const sheet = screen.getByRole('dialog');
    expect(sheet.querySelector('.MuiOutlinedInput-root, fieldset, .MuiInputLabel-root, .MuiButton-outlined')).toBeNull();
    const field = screen.getByLabelText('Another day');
    const label = sheet.querySelector(`label[for="${field.id}"]`);
    expect(label.compareDocumentPosition(field) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.change(field, { target: { value: '2026-10-14' } });
    fireEvent.click(screen.getByRole('button', { name: 'Move' }));
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ id: 't1' }), '2026-10-14', 'Moved to Wed 14 Oct.');
  });
});

describe('a repeat shows ↻ (2026-11-29, UX review §3)', () => {
  const rule = 'DTSTART:20260929T000000Z\nRRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR';
  it('beside the date, named for a screen reader', () => {
    row(t({ id: 'virtual_m1_1', seriesId: 'm1', recurrenceRule: rule, dueDate: '2026-09-30T00:00:00.000Z', hasDueTime: false }));
    const mark = screen.getByRole('img', { name: 'Repeats every weekday' });
    expect(mark.closest('[data-row-when]')).not.toBeNull();
  });
  it('after the words when there is no date to say (today, no time)', () => {
    row(t({ id: 'virtual_m1_1', seriesId: 'm1', recurrenceRule: 'DTSTART:20260929T000000Z\nRRULE:FREQ=DAILY', hasDueTime: false }));
    expect(screen.getByRole('img', { name: 'Repeats every day' })).toBeInTheDocument();
  });
  it('not on a task that does not repeat, nor on Done', () => {
    const { unmount } = row(t());
    expect(document.querySelector('[data-repeat-mark]')).toBeNull();
    unmount();
    row(t({ id: 'virtual_m1_1', seriesId: 'm1', recurrenceRule: rule, status: 'completed' }), { context: 'done' });
    expect(document.querySelector('[data-repeat-mark]')).toBeNull();
  });
});

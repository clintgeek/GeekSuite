/**
 * The add box: parts understood are underlined in the sentence as you type;
 * a screen reader gets the same as a sentence; Enter adds and keeps focus.
 */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { format } from 'date-fns';
import { createTodoTheme } from '../../theme/theme';
import AddBox from '../../components/pen/AddBox';
import { segmentLine } from '../../utils/quickAdd';

process.env.TZ = 'America/Chicago';
const now = new Date(2026, 8, 29, 10, 0);

const mount = (props = {}) => render(
  <ThemeProvider theme={createTodoTheme('light')}>
    <AddBox now={now} onAdd={vi.fn(() => Promise.resolve({ id: 'n1' }))} onHelp={vi.fn()} {...props} />
  </ThemeProvider>,
);

const type = (text) => {
  const box = screen.getByRole('textbox', { name: 'New task' });
  fireEvent.change(box, { target: { value: text } });
  return box;
};

describe('segmentLine', () => {
  it('splits a line into plain and understood runs, in order', () => {
    expect(segmentLine('call Dana tomorrow #work', [
      { start: 19, end: 24, kind: 'tag' },
      { start: 10, end: 18, kind: 'date' },
    ])).toEqual([
      { text: 'call Dana ', kind: null },
      { text: 'tomorrow', kind: 'date' },
      { text: ' ', kind: null },
      { text: '#work', kind: 'tag' },
    ]);
  });
});

describe('AddBox', () => {
  it('underlines what it understood, in place, and leaves the rest plain', () => {
    const { container } = mount();
    type('call Dana tomorrow 2pm #work !high');
    const kinds = [...container.querySelectorAll('[data-add-overlay] [data-kind]')].map((el) => [el.dataset.kind, el.textContent]);
    expect(kinds).toEqual([['date', 'tomorrow 2pm'], ['tag', '#work'], ['priority', '!high']]);
    const overlay = container.querySelector('[data-add-overlay]');
    expect(overlay.textContent).toBe('call Dana tomorrow 2pm #work !high');
    // Dates in red, tags grey.
    const date = container.querySelector('[data-kind="date"]');
    expect(getComputedStyle(date).textDecorationColor.replace(/\s/g, '')).toMatch(/rgb\(200,32,42\)|#c8202a/i);
  });

  it('leaves what will not parse plain: a misspelt date, a half-typed priority', () => {
    const { container } = mount();
    type('call Dana tomorow !hig #work');
    const kinds = [...container.querySelectorAll('[data-add-overlay] [data-kind]')].map((el) => el.dataset.kind);
    expect(kinds).toEqual(['tag']);
  });

  it('raises the priority mark in the margin', () => {
    const { container } = mount();
    type('ship it !high');
    expect(container.querySelector('[data-add-priority="1"]')).not.toBeNull();
    type('ship it');
    expect(container.querySelector('[data-add-priority]')).toBeNull();
  });

  it('one flag (2026-11-29): a leading ! raises the same mark and is underlined as a priority; !medium and !low raise nothing', () => {
    const { container } = mount();
    const kinds = () => [...container.querySelectorAll('[data-add-overlay] [data-kind]')].map((el) => [el.dataset.kind, el.textContent]);
    type('!ship it');
    expect(container.querySelector('[data-add-priority="1"]')).not.toBeNull();
    expect(kinds()).toEqual([['priority', '!']]);
    for (const token of ['!medium', '!low']) {
      type(`ship it ${token}`);
      expect(container.querySelector('[data-add-priority]'), token).toBeNull();
      expect(kinds(), token).toEqual([]);
    }
  });

  it('the placeholder is short, so the empty box is one line on a phone', () => {
    mount();
    expect(screen.getByRole('textbox', { name: 'New task' })).toHaveAttribute('placeholder', 'Add a task');
  });

  it('tells a screen reader what it understood, via aria-describedby', () => {
    mount();
    const box = type('call Dana tomorrow 2pm #work !high');
    const id = box.getAttribute('aria-describedby');
    expect(document.getElementById(id).textContent)
      .toBe('Task: call Dana. Due tomorrow at 2 pm. Important. Tagged work.');
  });

  it('Enter adds, clears the box, keeps focus in it, and says what was added', async () => {
    const onAdd = vi.fn(() => Promise.resolve({ id: 'n1' }));
    mount({ onAdd });
    const box = type('buy milk #house');
    box.focus();
    await act(async () => { fireEvent.submit(box.closest('form')); });
    expect(onAdd).toHaveBeenCalledTimes(1);
    const [input] = onAdd.mock.calls[0];
    expect(input).toMatchObject({ content: 'buy milk', tags: ['house'], signifier: '*' });
    expect(box).toHaveValue('');
    expect(document.activeElement).toBe(box);
    expect(screen.getByRole('status')).toHaveTextContent('Added: buy milk.');
  });

  describe('no date typed means no date (2026-11-29)', () => {
    const add = async (line) => {
      const onAdd = vi.fn(() => Promise.resolve({ id: 'n1' }));
      mount({ onAdd });
      const box = type(line);
      await act(async () => { fireEvent.submit(box.closest('form')); });
      expect(onAdd).toHaveBeenCalledTimes(1);
      return onAdd.mock.calls[0];
    };
    // The box stamps with the wall clock, not the `now` prop.
    const todayKey = () => format(new Date(), 'yyyy-MM-dd');

    it('a task with no date is created with dueDate null, and is still said to be on today', async () => {
      const [input, extra] = await add('buy milk #house !high');
      expect(input).toHaveProperty('dueDate', null);
      expect(input).toMatchObject({ content: 'buy milk', priority: 1 });
      expect(extra.where).toBe('today');
    });

    it('a note typed without a date still gets today', async () => {
      const [note] = await add('- the plumber was here');
      expect(note).toMatchObject({ signifier: '-', dueDate: todayKey() });
    });

    it('an event typed without a date still gets today', async () => {
      const [event] = await add('@standup');
      expect(event).toMatchObject({ signifier: '@', dueDate: todayKey() });
    });

    it('a repeat typed without a date still starts today', async () => {
      const [repeat] = await add('water the plants (daily)');
      expect(repeat.dueDate).toBe(todayKey());
      expect(repeat.recurrenceRule).toMatch(/RRULE:FREQ=DAILY/);
    });

    it('a typed date is still sent', async () => {
      const [input] = await add('call Dana tomorrow');
      expect(input.dueDate).toBe(format(new Date(Date.now() + 86400000), 'yyyy-MM-dd'));
    });
  });

  it('keeps the text when the add fails', async () => {
    mount({ onAdd: vi.fn(() => Promise.resolve(null)) });
    const box = type('buy milk');
    await act(async () => { fireEvent.submit(box.closest('form')); });
    expect(box).toHaveValue('buy milk');
  });
});

describe('under a tag filter: one line under the box, not two (review 2026-11-18 #1)', () => {
  it('the tag to be added and what was understood share a line; the tag stays a 44px target', () => {
    const onDismissTag = vi.fn();
    mount({ pendingTag: 'work', onDismissTag });
    type('call Dana tomorrow');
    const line = document.querySelector('[data-add-tag-line]');
    expect(line).not.toBeNull();
    expect(line.querySelector('[data-add-preview]')).not.toBeNull();
    expect(document.querySelectorAll('[data-add-preview]')).toHaveLength(1);
    const chip = screen.getByRole('button', { name: 'Tagged #work. Remove' });
    expect(getComputedStyle(chip).minHeight).toBe('44px');
    fireEvent.click(chip);
    expect(onDismissTag).toHaveBeenCalled();
  });
});

describe('AddBox: completing a tag', () => {
  const TAGS = ['work', 'house', 'house/roof', 'recipes'];
  const offered = () => screen.queryAllByRole('button', { name: /^Use #/ }).map((b) => b.getAttribute('aria-label'));

  it('offers nothing until a # is typed, then the tags, narrowing as you type', () => {
    mount({ tagOptions: TAGS });
    type('call the roofer');
    expect(offered()).toEqual([]);
    type('call the roofer #');
    expect(offered()).toEqual(['Use #work', 'Use #house', 'Use #house/roof', 'Use #recipes']);
    type('call the roofer #ro');
    expect(offered()).toEqual(['Use #house/roof']);
    type('call the roofer #zzz');
    expect(offered()).toEqual([]);
  });

  it('a tap puts the tag in, with a space, and the offer goes', () => {
    mount({ tagOptions: TAGS });
    const box = type('call the roofer #ho');
    fireEvent.click(screen.getByRole('button', { name: 'Use #house/roof' }));
    expect(box).toHaveValue('call the roofer #house/roof ');
    expect(offered()).toEqual([]);
  });

  it('Tab takes the first; Enter still adds what was typed', async () => {
    const onAdd = vi.fn(() => Promise.resolve({ id: 'n1' }));
    mount({ tagOptions: TAGS, onAdd });
    const box = type('milk #rec');
    fireEvent.keyDown(box, { key: 'Tab' });
    expect(box).toHaveValue('milk #recipes ');
    await act(async () => { fireEvent.keyDown(box, { key: 'Enter' }); });
    expect(onAdd.mock.calls[0][0]).toMatchObject({ content: 'milk', tags: ['recipes'] });
  });

  it('Escape puts the offer away until the line changes', () => {
    mount({ tagOptions: TAGS });
    const box = type('milk #');
    fireEvent.keyDown(box, { key: 'Escape' });
    expect(offered()).toEqual([]);
    expect(box).toHaveValue('milk #');
    type('milk #w');
    expect(offered()).toEqual(['Use #work']);
  });

  it('with no tags to offer, Tab is left alone', () => {
    mount();
    const box = type('milk #w');
    expect(fireEvent.keyDown(box, { key: 'Tab' })).toBe(true);
    expect(box).toHaveValue('milk #w');
  });
});


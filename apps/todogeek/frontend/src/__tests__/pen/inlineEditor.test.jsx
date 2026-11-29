/**
 * The inline editor: opens in place under the row (no dialog), sends only
 * what changed, and offers Repeats on every task (2026-11-29).
 */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { createTodoTheme } from '../../theme/theme';
import InlineEditor from '../../components/pen/InlineEditor';
import { changedFields, formDueDate, initialForm, parseTagText } from '../../components/pen/editorForm';
import PenRow from '../../components/pen/PenRow';
import { tagSuggestions } from '../../utils/penViews';

process.env.TZ = 'America/Chicago';

const task = (over = {}) => ({
  id: 't1', content: 'Write the retro notes', status: 'pending', priority: null, note: null,
  tags: ['work'], dueDate: '2026-09-29T00:00:00.000Z', recurrenceRule: null, ...over,
});
const wrap = (ui) => render(<ThemeProvider theme={createTodoTheme('light')}>{ui}</ThemeProvider>);

describe('the form model', () => {
  it('reads a date-only task as a date with no time', () => {
    expect(initialForm(task())).toMatchObject({ date: '2026-09-29', time: '', tags: '#work', important: false });
    expect(initialForm(task())).not.toHaveProperty('priority');
  });
  it('turns date + time back into a due date the gateway understands', () => {
    expect(formDueDate({ date: '', time: '' })).toBeNull();
    expect(formDueDate({ date: '2026-10-01', time: '' })).toBe('2026-10-01');
    const d = new Date(formDueDate({ date: '2026-10-01', time: '14:30' }));
    expect([d.getDate(), d.getHours(), d.getMinutes()]).toEqual([1, 14, 30]);
  });
  it('sends only what changed', () => {
    const t = task();
    expect(changedFields(t, { ...initialForm(t), important: true })).toEqual({ priority: 1 });
    expect(changedFields(t, { ...initialForm(t), tags: '#work #fd' })).toEqual({ tags: ['work', 'fd'] });
    expect(changedFields(t, { ...initialForm(t), date: '' })).toEqual({ dueDate: null });
    expect(changedFields(t, initialForm(t))).toEqual({});
  });
  it('one flag (2026-11-29): Important is priority 1 or the old ! kind; Medium and Low read as not important', () => {
    expect(initialForm(task({ priority: 1 })).important).toBe(true);
    expect(initialForm(task({ signifier: '!' })).important).toBe(true);
    expect(initialForm(task({ priority: 2 })).important).toBe(false);
    expect(initialForm(task({ priority: 3 })).important).toBe(false);
  });
  it('unticking Important clears the priority, and the old ! kind with it', () => {
    const high = task({ priority: 1 });
    expect(changedFields(high, { ...initialForm(high), important: false })).toEqual({ priority: null });
    const bang = task({ signifier: '!' });
    expect(changedFields(bang, { ...initialForm(bang), important: false })).toEqual({ priority: null, signifier: '*' });
    const both = task({ priority: 1, signifier: '!' });
    expect(changedFields(both, { ...initialForm(both), important: false })).toEqual({ priority: null, signifier: '*' });
  });
  it('ticking Important on an old Medium task makes it priority 1; leaving it alone sends nothing', () => {
    const medium = task({ priority: 2 });
    expect(changedFields(medium, { ...initialForm(medium), important: true })).toEqual({ priority: 1 });
    expect(changedFields(medium, initialForm(medium))).toEqual({});
  });
  it('re-anchors a date-only repeat on its day, not at a phantom 9am (the day goes with it)', () => {
    const t = task({ id: 'virtual_m1_1790000000000', recurrenceRule: 'DTSTART:20260929T000000Z\nRRULE:FREQ=DAILY', hasDueTime: false });
    expect(changedFields(t, { ...initialForm(t), repeat: 'weekly' })).toEqual({
      recurrenceRule: 'DTSTART:20260929T000000Z\nRRULE:FREQ=WEEKLY',
      dueDate: '2026-09-29',
    });
  });
  it('any task can be made to repeat; one with no date starts today (2026-11-29)', () => {
    const plain = task();
    expect(changedFields(plain, { ...initialForm(plain), repeat: 'weekdays' })).toEqual({
      recurrenceRule: 'DTSTART:20260929T000000Z\nRRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR',
      dueDate: '2026-09-29',
    });
    const undated = task({ dueDate: null });
    const today = new Date(2026, 10, 29, 10, 0);
    expect(changedFields(undated, { ...initialForm(undated), repeat: 'daily' }, { today })).toEqual({
      recurrenceRule: 'DTSTART:20261129T000000Z\nRRULE:FREQ=DAILY',
      dueDate: '2026-11-29',
    });
    // Every N days / weeks.
    expect(changedFields(plain, { ...initialForm(plain), repeat: 'weeks', every: '3' }).recurrenceRule)
      .toBe('DTSTART:20260929T000000Z\nRRULE:FREQ=WEEKLY;INTERVAL=3');
  });
  it('a timed repeat is anchored on its instant', () => {
    const timed = task({ dueDate: '2026-09-29T19:00:00.000Z', hasDueTime: true });
    const out = changedFields(timed, { ...initialForm(timed), repeat: 'daily' });
    expect(out.recurrenceRule).toBe('DTSTART:20260929T190000Z\nRRULE:FREQ=DAILY');
    expect(new Date(out.dueDate).toISOString()).toBe('2026-09-29T19:00:00.000Z');
  });
  it('"Never" stops a series on the day shown, not on its first day', () => {
    const occ = task({ id: 'virtual_m1_1790000000000', dueDate: '2026-11-29T00:00:00.000Z', hasDueTime: false, recurrenceRule: 'DTSTART:20260701T000000Z\nRRULE:FREQ=DAILY' });
    expect(changedFields(occ, { ...initialForm(occ), repeat: 'none' })).toEqual({ recurrenceRule: null, dueDate: '2026-11-29' });
  });
  it('clearing the time makes a phantom-9am repeat date-only: the day, no time (REMINDERS.md)', () => {
    // A repeat typed before 2026-11-28 without a time is stored at 09:00 local.
    const old = task({ id: 'virtual_m1_1796050800000', dueDate: '2026-11-30T15:00:00.000Z', hasDueTime: true, recurrenceRule: 'DTSTART:20260701T140000Z\nRRULE:FREQ=DAILY' });
    expect(initialForm(old).time).toBe('09:00');
    expect(changedFields(old, { ...initialForm(old), time: '' })).toEqual({ dueDate: '2026-11-30' });
  });
  it('reads tags however they are typed', () => {
    // The suite tag standard: case folds, punctuation is dropped, / nests.
    expect(parseTagText('#work fd, #Work #bad!tag #GeekSuite #Home/Garage')).toEqual(['work', 'fd', 'badtag', 'geek-suite', 'home/garage']);
  });
});

describe('InlineEditor', () => {
  it('ticking Important saves priority 1 and closes', async () => {
    const onSave = vi.fn(() => Promise.resolve(true));
    const onCancel = vi.fn();
    wrap(<InlineEditor task={task()} onSave={onSave} onCancel={onCancel} onDelete={vi.fn()} />);
    const box = screen.getByRole('checkbox', { name: 'Important' });
    expect(box).not.toBeChecked();
    fireEvent.click(box);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })); });
    expect(onSave).toHaveBeenCalledWith({ priority: 1 }, 'THIS_INSTANCE');
    expect(onCancel).toHaveBeenCalled();
  });

  it('unticking Important on a task of the old ! kind saves no priority and a plain kind', async () => {
    const onSave = vi.fn(() => Promise.resolve(true));
    wrap(<InlineEditor task={task({ signifier: '!' })} onSave={onSave} onCancel={vi.fn()} onDelete={vi.fn()} />);
    const box = screen.getByRole('checkbox', { name: 'Important' });
    expect(box).toBeChecked();
    fireEvent.click(box);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })); });
    expect(onSave).toHaveBeenCalledWith({ priority: null, signifier: '*' }, 'THIS_INSTANCE');
  });

  it('priority is one tick box: no None / Low / Medium / High buttons', () => {
    wrap(<InlineEditor task={task({ priority: 1 })} onSave={vi.fn()} onCancel={vi.fn()} />);
    expect(screen.getByRole('checkbox', { name: 'Important' })).toBeChecked();
    for (const name of ['None', 'Low', 'Medium', 'High']) {
      expect(screen.queryByRole('button', { name }), name).toBeNull();
    }
  });

  it('"Remove date" clears the date (it was "Make it Anytime"); a task with no date does not offer it', async () => {
    const onSave = vi.fn(() => Promise.resolve(true));
    const { unmount } = wrap(<InlineEditor task={task()} onSave={onSave} onCancel={vi.fn()} />);
    expect(screen.queryByRole('button', { name: /anytime/i })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Remove date' }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })); });
    expect(onSave).toHaveBeenCalledWith({ dueDate: null }, 'THIS_INSTANCE');
    unmount();
    wrap(<InlineEditor task={task({ dueDate: null })} onSave={vi.fn()} onCancel={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Remove date' })).toBeNull();
  });

  it('is ruled paper: every label sits above its line, none floats on an outlined box (review 2026-11-18 #3)', () => {
    const { container } = wrap(<InlineEditor task={task()} onSave={vi.fn()} onCancel={vi.fn()} layout="sheet" />);
    expect(container.querySelector('.MuiOutlinedInput-root, fieldset, .MuiInputLabel-root')).toBeNull();
    for (const name of ['Task', 'Date', 'Time', 'Tags', 'Note']) {
      const input = screen.getByLabelText(name);
      const label = container.querySelector(`label[for="${input.id}"]`);
      expect(label, name).not.toBeNull();
      // The label comes before its field in the page, not inside its border.
      expect(label.compareDocumentPosition(input) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      // The input itself is the 44px tap target (harness tap-target rule).
      if (input.tagName === 'INPUT') expect(getComputedStyle(input).minHeight, name).toBe('44px');
    }
  });

  it('offers Repeats on every task (2026-11-29), in plain words', () => {
    wrap(<InlineEditor task={task()} onSave={vi.fn()} onCancel={vi.fn()} />);
    const select = screen.getByLabelText('Repeats');
    expect(select).toHaveTextContent('Never');
    fireEvent.mouseDown(select);
    const options = screen.getAllByRole('option').map((o) => o.textContent);
    // 29 Sep 2026 is a Tuesday.
    expect(options).toEqual(['Never', 'Every day', 'Weekdays (Mon–Fri)', 'Every week on Tuesday', 'Every month on the 29th', 'Every few days…', 'Every few weeks…']);
  });

  it('giving a task with no date a repeat fills in today, and Save sends the rule', async () => {
    const onSave = vi.fn(() => Promise.resolve(true));
    wrap(<InlineEditor task={task({ dueDate: null })} onSave={onSave} onCancel={vi.fn()} />);
    expect(screen.getByLabelText('Date')).toHaveValue('');
    fireEvent.mouseDown(screen.getByLabelText('Repeats'));
    fireEvent.click(screen.getByRole('option', { name: 'Every day' }));
    const today = new Date();
    const key = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    expect(screen.getByLabelText('Date')).toHaveValue(key);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })); });
    expect(onSave).toHaveBeenCalledWith({ dueDate: key, recurrenceRule: `DTSTART:${key.replace(/-/g, '')}T000000Z\nRRULE:FREQ=DAILY` }, 'THIS_INSTANCE');
  });

  it('"Weekdays" on a weekend task moves it to Monday; "every few weeks" asks how many', async () => {
    const onSave = vi.fn(() => Promise.resolve(true));
    // Saturday 3 October 2026.
    const { unmount } = wrap(<InlineEditor task={task({ dueDate: '2026-10-03T00:00:00.000Z', hasDueTime: false })} onSave={onSave} onCancel={vi.fn()} />);
    fireEvent.mouseDown(screen.getByLabelText('Repeats'));
    fireEvent.click(screen.getByRole('option', { name: 'Weekdays (Mon–Fri)' }));
    expect(screen.getByLabelText('Date')).toHaveValue('2026-10-05');
    unmount();
    wrap(<InlineEditor task={task()} onSave={onSave} onCancel={vi.fn()} />);
    expect(screen.queryByLabelText('Weeks apart')).toBeNull();
    fireEvent.mouseDown(screen.getByLabelText('Repeats'));
    fireEvent.click(screen.getByRole('option', { name: 'Every few weeks…' }));
    fireEvent.change(screen.getByLabelText('Weeks apart'), { target: { value: '3' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })); });
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ recurrenceRule: 'DTSTART:20260929T000000Z\nRRULE:FREQ=WEEKLY;INTERVAL=3' }), 'THIS_INSTANCE');
  });

  it('changing the repeat of a repeating task saves every one, without asking', async () => {
    const onSave = vi.fn(() => Promise.resolve(true));
    const occ = task({ id: 'virtual_m1_1790000000000', hasDueTime: false, recurrenceRule: 'DTSTART:20260929T000000Z\nRRULE:FREQ=DAILY' });
    wrap(<InlineEditor task={occ} onSave={onSave} onCancel={vi.fn()} />);
    expect(screen.getByLabelText('Repeats')).toHaveTextContent('Every day');
    fireEvent.mouseDown(screen.getByLabelText('Repeats'));
    fireEvent.click(screen.getByRole('option', { name: 'Never' }));
    expect(screen.queryByRole('button', { name: 'Save this one' })).toBeNull();
    expect(screen.getByText('A change to the repeat changes every one.')).toBeInTheDocument();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })); });
    expect(onSave).toHaveBeenCalledWith({ recurrenceRule: null, dueDate: '2026-09-29' }, 'ALL_INSTANCES');
  });

  it('clearing the time of an old 9am repeat, for every one, sends the day alone (REMINDERS.md fix)', async () => {
    const onSave = vi.fn(() => Promise.resolve(true));
    const old = task({ id: 'virtual_m1_1796050800000', dueDate: '2026-11-30T15:00:00.000Z', hasDueTime: true, recurrenceRule: 'DTSTART:20260701T140000Z\nRRULE:FREQ=DAILY' });
    wrap(<InlineEditor task={old} onSave={onSave} onCancel={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('Time'), { target: { value: '' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save every one' })); });
    expect(onSave).toHaveBeenCalledWith({ dueDate: '2026-11-30' }, 'ALL_INSTANCES');
  });

  it('an occurrence with its own row shows no Repeats menu', () => {
    wrap(<InlineEditor task={task({ id: 'ov1', seriesId: 'm1', recurrenceRule: null })} onSave={vi.fn()} onCancel={vi.fn()} />);
    expect(screen.queryByLabelText('Repeats')).toBeNull();
  });

  it('offers your tags to tap: pinned, then most used, minus the ones on the task (§12)', async () => {
    const onSave = vi.fn(() => Promise.resolve(true));
    wrap(<InlineEditor task={task()} tagSuggestions={['work', 'home', 'fd']} onSave={onSave} onCancel={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Add #work' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Add #home' }));
    expect(screen.getByLabelText('Tags')).toHaveValue('#work #home');
    expect(screen.queryByRole('button', { name: 'Add #home' })).toBeNull();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })); });
    expect(onSave).toHaveBeenCalledWith({ tags: ['work', 'home'] }, 'THIS_INSTANCE');
  });

  it('tagSuggestions: pinned first, then by use, each once, at most eight', () => {
    const tasks = [{ tags: ['fd', 'work'] }, { tags: ['fd'] }, { tags: ['house'] }];
    expect(tagSuggestions(['Work'], tasks)).toEqual(['work', 'fd', 'house']);
    const many = Array.from({ length: 12 }, (_, i) => ({ tags: [`t${i}`] }));
    expect(tagSuggestions([], many)).toHaveLength(8);
  });

  it('opens in place under its row — no dialog', () => {
    const editor = <InlineEditor task={task()} onSave={vi.fn()} onCancel={vi.fn()} />;
    wrap(<ul><PenRow task={task()} now={new Date(2026, 8, 29)} expanded editor={editor} onToggleExpand={vi.fn()} /></ul>);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('form', { name: /edit write the retro notes/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /write the retro notes/i })).toHaveAttribute('aria-expanded', 'true');
  });

  it('Delete hands the task back to the page (which offers Undo)', () => {
    const onDelete = vi.fn();
    wrap(<InlineEditor task={task()} onSave={vi.fn()} onCancel={vi.fn()} onDelete={onDelete} />);
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(onDelete).toHaveBeenCalledWith(expect.objectContaining({ id: 't1' }));
  });
});

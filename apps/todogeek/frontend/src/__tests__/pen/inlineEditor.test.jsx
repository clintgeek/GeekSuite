/**
 * The inline editor: opens in place under the row (no dialog), sends only
 * what changed, and keeps an existing repeat's field as it was.
 */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { createTodoTheme } from '../../theme/theme';
import InlineEditor from '../../components/pen/InlineEditor';
import { changedFields, formDueDate, initialForm, parseTagText } from '../../components/pen/editorForm';
import PenRow from '../../components/pen/PenRow';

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
  it('re-anchors a date-only repeat on its day, not at a phantom 9am', () => {
    const t = task({ id: 'virtual_m1_1790000000000', recurrenceRule: 'DTSTART:20260929T000000Z\nRRULE:FREQ=DAILY', hasDueTime: false });
    expect(changedFields(t, { ...initialForm(t), repeat: 'weekly' })).toEqual({
      recurrenceRule: 'DTSTART:20260929T000000Z\nRRULE:FREQ=WEEKLY',
    });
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

  it('shows Repeats only on a task that already repeats', () => {
    const { unmount } = wrap(<InlineEditor task={task()} onSave={vi.fn()} onCancel={vi.fn()} />);
    expect(screen.queryByLabelText('Repeats')).toBeNull();
    unmount();
    wrap(<InlineEditor task={task({ recurrenceRule: 'DTSTART:20260929T140000Z\nRRULE:FREQ=WEEKLY' })} onSave={vi.fn()} onCancel={vi.fn()} />);
    expect(screen.getByLabelText('Repeats')).toBeInTheDocument();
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

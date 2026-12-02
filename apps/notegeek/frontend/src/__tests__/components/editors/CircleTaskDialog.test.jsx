/**
 * CircleTaskDialog — the confirm step of "Circle to make a task".
 */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ThemeProvider } from '@mui/material/styles';
import { createNoteTheme } from '../../../theme/createAppTheme';
import CircleTaskDialog from '../../../components/editors/CircleTaskDialog';

const CROP = { image: { base64: 'QUJD', mediaType: 'image/png' } };
const circle = (over = {}) => ({ crop: CROP, phase: 'ready', text: 'call Bob', message: '', creating: false, createError: '', ...over });

const show = (props = {}) => {
  const handlers = { onTextChange: vi.fn(), onCreate: vi.fn(), onClose: vi.fn(), onRetry: vi.fn() };
  const utils = render(
    <ThemeProvider theme={createNoteTheme('light')}>
      <CircleTaskDialog circle={circle()} {...handlers} {...props} />
    </ThemeProvider>
  );
  return { ...utils, ...handlers };
};

describe('CircleTaskDialog', () => {
  it('nothing circled, no dialog', () => {
    show({ circle: null });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('while the ink is being read: the crop, a status, and nothing to add yet', () => {
    show({ circle: circle({ phase: 'reading', text: '' }) });
    expect(screen.getByRole('dialog', { name: /Make this a task\?/ })).toBeInTheDocument();
    expect(screen.getByAltText('The handwriting you circled')).toHaveAttribute('src', 'data:image/png;base64,QUJD');
    expect(screen.getByTestId('circle-task-reading')).toHaveTextContent('Reading the handwriting');
    expect(screen.getByRole('button', { name: 'Add to TodoGeek' })).toBeDisabled();
    expect(screen.queryByTestId('circle-task-text')).not.toBeInTheDocument();
  });

  it('the reading is editable, and the line under it says what TodoGeek will understand', async () => {
    const user = userEvent.setup();
    const { onTextChange, rerender, ...handlers } = show({ circle: circle({ text: 'call Bob' }) });
    expect(screen.getByTestId('circle-task-text')).toHaveValue('call Bob');
    expect(screen.getByTestId('circle-task-summary')).toHaveTextContent('Due today');
    await user.type(screen.getByTestId('circle-task-text'), '!');
    expect(onTextChange).toHaveBeenLastCalledWith('call Bob!');

    rerender(
      <ThemeProvider theme={createNoteTheme('light')}>
        <CircleTaskDialog circle={circle({ text: 'call Bob !high #house' })} onTextChange={onTextChange} {...handlers} />
      </ThemeProvider>
    );
    expect(screen.getByTestId('circle-task-summary')).toHaveTextContent(/High priority · #house/);
  });

  it('Add to TodoGeek and Enter both add; nothing is added before that', async () => {
    const user = userEvent.setup();
    const { onCreate } = show();
    expect(onCreate).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Add to TodoGeek' }));
    expect(onCreate).toHaveBeenCalledTimes(1);
    await user.type(screen.getByTestId('circle-task-text'), '{Enter}');
    expect(onCreate).toHaveBeenCalledTimes(2);
  });

  it('words that leave no task cannot be added', async () => {
    const user = userEvent.setup();
    const { onCreate } = show({ circle: circle({ text: '   ' }) });
    expect(screen.getByRole('button', { name: 'Add to TodoGeek' })).toBeDisabled();
    await user.type(screen.getByTestId('circle-task-text'), '{Enter}');
    expect(onCreate).not.toHaveBeenCalled();
  });

  it('a reading that failed says why, says no task was made, and offers another try', async () => {
    const user = userEvent.setup();
    const { onRetry, onClose, onCreate } = show({ circle: circle({ phase: 'failed', text: '', message: 'No writing was found in what you circled.' }) });
    expect(screen.getByTestId('circle-task-failed')).toHaveTextContent('No writing was found in what you circled. No task was made.');
    expect(screen.queryByRole('button', { name: 'Add to TodoGeek' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onCreate).not.toHaveBeenCalled();
  });

  it('while the task is being added nothing can be pressed twice or closed; a failure is shown with the words kept', async () => {
    const user = userEvent.setup();
    const { onClose, onCreate, rerender, ...handlers } = show({ circle: circle({ creating: true }) });
    expect(screen.getByRole('button', { name: 'Adding…' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    await user.keyboard('{Escape}');
    expect(onClose).not.toHaveBeenCalled();

    rerender(
      <ThemeProvider theme={createNoteTheme('light')}>
        <CircleTaskDialog circle={circle({ createError: 'The task wasn’t added to TodoGeek.' })} onClose={onClose} onCreate={onCreate} {...handlers} />
      </ThemeProvider>
    );
    expect(screen.getByTestId('circle-task-create-error')).toHaveTextContent('The task wasn’t added to TodoGeek.');
    expect(screen.getByTestId('circle-task-text')).toHaveValue('call Bob');
    expect(screen.getByRole('button', { name: 'Add to TodoGeek' })).toBeEnabled();
  });

  it('Cancel and Escape close without adding', async () => {
    const user = userEvent.setup();
    const { onClose, onCreate } = show();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(onCreate).not.toHaveBeenCalled();
  });
});

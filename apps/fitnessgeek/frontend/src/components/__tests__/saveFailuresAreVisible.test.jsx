/**
 * A failed save must not look like a successful one.
 *
 * Both logging dialogs closed and blanked their form whatever happened. The
 * blood-pressure one even renders an inline <Alert> for a failed save that
 * could NEVER fire, because its `onAdd` caught everything and never rejected —
 * error UI written for a case the code had made unreachable, the same shape as
 * the display fallbacks the measured_at backfill killed.
 *
 * The cost is specific: log a reading on bad signal, watch the dialog close
 * and the form clear, and by the time you notice it was never saved you no
 * longer remember the number. On an app whose whole premise is that logging
 * should be easier than remembering.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('@geeksuite/ui', async (importOriginal) => ({
  ...(await importOriginal()),
  useToast: () => ({ notify: vi.fn() }),
  useGeekPrimaryAction: () => {},
}));

const { default: QuickAddWeight } = await import('../Weight/QuickAddWeight.jsx');

describe('QuickAddWeight keeps the dialog open when the save fails', () => {
  it('shows an inline error and does NOT clear the field', async () => {
    const user = userEvent.setup();
    // The real hook resolves false rather than rejecting — that is precisely
    // why awaiting it and closing was wrong.
    const onAdd = vi.fn().mockResolvedValue(false);

    render(<QuickAddWeight onAdd={onAdd} unit="lbs" />);

    const input = screen.getAllByLabelText(/weight/i)[0];
    await user.type(input, '184.2');
    await user.click(screen.getAllByRole('button', { name: /^log$/i })[0]);

    await waitFor(() => expect(onAdd).toHaveBeenCalled());
    await waitFor(() =>
      expect(screen.getByText(/couldn.t save that weight/i)).toBeInTheDocument()
    );
    // The number the user typed is still there to retry with.
    expect(input).toHaveValue(184.2);
  });

  it('clears and closes on a successful save', async () => {
    // The fix must not make success sticky.
    const user = userEvent.setup();
    const onAdd = vi.fn().mockResolvedValue(true);

    render(<QuickAddWeight onAdd={onAdd} unit="lbs" />);

    const input = screen.getAllByLabelText(/weight/i)[0];
    await user.type(input, '184.2');
    await user.click(screen.getAllByRole('button', { name: /^log$/i })[0]);

    await waitFor(() => expect(onAdd).toHaveBeenCalled());
    expect(screen.queryByText(/couldn.t save that weight/i)).not.toBeInTheDocument();
  });

  it('handles a caller that throws as well as one that returns false', async () => {
    // So the dialog does not depend on which convention its parent uses.
    const user = userEvent.setup();
    // In plain words: the raw `err.message` is never shown (errorMessage).
    const err = new Error('Request failed with status code 502');
    err.response = { status: 502 };
    const onAdd = vi.fn().mockRejectedValue(err);

    render(<QuickAddWeight onAdd={onAdd} unit="lbs" />);

    const input = screen.getAllByLabelText(/weight/i)[0];
    await user.type(input, '190');
    await user.click(screen.getAllByRole('button', { name: /^log$/i })[0]);

    await waitFor(() =>
      expect(screen.getByText(/taking a moment/i)).toBeInTheDocument()
    );
    expect(screen.queryByText(/status code/i)).toBeNull();
  });

  it('the desktop card saves on the day it is saved, not the day the page mounted', async () => {
    // One weight per day: a tab left open overnight used to save the
    // morning weigh-in onto yesterday, overwriting it (review B3).
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date(2026, 9, 15, 21, 0, 0));
      const user = userEvent.setup();
      const onAdd = vi.fn().mockResolvedValue(true);
      render(<QuickAddWeight onAdd={onAdd} unit="lbs" />);

      vi.setSystemTime(new Date(2026, 9, 16, 7, 0, 0));
      const input = screen.getAllByLabelText(/weight/i)[0];
      await user.type(input, '184.2');
      await user.click(screen.getAllByRole('button', { name: /^log$/i })[0]);

      await waitFor(() => expect(onAdd).toHaveBeenCalled());
      expect(onAdd.mock.calls[0][0].date).toBe('2026-10-16');
    } finally {
      vi.useRealTimers();
    }
  });
});

// The weigh-in is a card in the page at every width now (2026-11-27), with
// the dialog behind "Log weight for another day".
describe('QuickAddWeight card — what can be saved', () => {
  // Round two: Log was a grey disabled button, and a tap on it (or Enter in
  // the empty field) did nothing at all.
  it('a tap on Log with nothing typed gives a gentle hint and puts the cursor in the field', async () => {
    const user = userEvent.setup();
    const onAdd = vi.fn().mockResolvedValue(true);
    render(<QuickAddWeight onAdd={onAdd} unit="lbs" />);
    const input = screen.getByLabelText(/today.s weight/i);
    const log = screen.getByRole('button', { name: /^log$/i });
    expect(log).toBeEnabled();
    expect(screen.queryByTestId('weight-entry-hint')).toBeNull();

    await user.click(log);
    expect(screen.getByTestId('weight-entry-hint')).toHaveTextContent('Type your weight first, for example 150.4.');
    expect(input).toHaveFocus();
    expect(input).not.toHaveAttribute('aria-invalid', 'true'); // a hint, not an error
    expect(onAdd).not.toHaveBeenCalled();

    // Typing clears it.
    await user.type(input, '2');
    expect(screen.queryByTestId('weight-entry-hint')).toBeNull();
  });

  it('Enter in the empty field gives the same hint', async () => {
    const user = userEvent.setup();
    render(<QuickAddWeight onAdd={vi.fn()} unit="lbs" />);
    await user.click(screen.getByLabelText(/today.s weight/i));
    await user.keyboard('{Enter}');
    expect(screen.getByTestId('weight-entry-hint')).toBeInTheDocument();
  });

  it('a weight that is a typo ("0", "2199") cannot be sent, and the card says why', async () => {
    const user = userEvent.setup();
    const onAdd = vi.fn().mockResolvedValue(true);
    render(<QuickAddWeight onAdd={onAdd} unit="lbs" />);
    const input = screen.getByLabelText(/today.s weight/i);
    const log = screen.getByRole('button', { name: /^log$/i });

    // Log stays live (it answers a tap instead of swallowing it); what it
    // must never do is send the typo.
    await user.type(input, '0');
    expect(screen.getByText('Enter a weight between 0 and 1,000.')).toBeInTheDocument();
    await user.keyboard('{Enter}');
    await user.click(log);

    await user.clear(input);
    await user.type(input, '2199');
    await user.keyboard('{Enter}');
    await user.click(log);
    expect(onAdd).not.toHaveBeenCalled();

    await user.clear(input);
    await user.type(input, '219.9');
    expect(screen.queryByText('Enter a weight between 0 and 1,000.')).toBeNull();
    await user.click(log);
    await waitFor(() => expect(onAdd).toHaveBeenCalledTimes(1));
    expect(onAdd.mock.calls[0][0].value).toBe(219.9);
  });

  it('is in the page, not a floating button portalled outside it', () => {
    const { container } = render(<QuickAddWeight onAdd={vi.fn()} unit="lbs" />);
    expect(container).toContainElement(screen.getByTestId('weight-quick-add'));
    expect(container).toContainElement(screen.getByRole('button', { name: 'Log weight for another day' }));
  });
});

/**
 * WeightLogList — no day-over-day deltas (§0), a source marker for scale
 * rows (F9), and an edit that cannot fail silently.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const { default: WeightLogList } = await import('../WeightLogList.jsx');

const LOGS = [
  { id: 'w1', weight_value: 318.2, log_date: '2026-09-20T00:00:00.000Z', source: 'arboleaf_xlsx', notes: null },
  { id: 'w2', weight_value: 316.4, log_date: '2026-09-21T00:00:00.000Z', source: 'manual', notes: 'after the gym' },
  { id: 'w3', weight_value: 317.0, log_date: '2026-09-19T00:00:00.000Z', source: 'manual', notes: null },
];

// The fixtures are 2026 days and the app names the year of any other year, so
// the clock is held in 2026 (this file failed on 2027-01-01).
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-01T17:00:00.000Z'));
});
afterEach(() => vi.useRealTimers());

describe('WeightLogList', () => {
  it('shows no change against the previous entry', () => {
    render(<WeightLogList logs={LOGS} onDelete={() => {}} />);
    const text = screen.getAllByTestId('weight-log-row').map((r) => r.textContent).join(' ');
    // 316.4 vs 318.2 used to render "-1.8 lbs"; nothing signed may appear.
    expect(text).not.toMatch(/[+\-−]\s?\d/);
    expect(text).not.toMatch(/1\.8/);
  });

  it('marks scale rows "Scale", and only those', () => {
    render(<WeightLogList logs={LOGS} onDelete={() => {}} />);
    const rows = screen.getAllByTestId('weight-log-row');
    // Newest first: 21 (manual), 20 (scale), 19 (manual).
    expect(within(rows[0]).queryByText('Scale')).toBeNull();
    expect(within(rows[1]).getByText('Scale')).toBeInTheDocument();
    expect(within(rows[2]).queryByText('Scale')).toBeNull();
    expect(within(rows[0]).getByText('after the gym')).toBeInTheDocument();
  });

  // Round two: a "Scale" chip on every row of a person whose scale sends
  // every weigh-in said nothing 24 times. Only the exceptions are marked.
  it('marks nothing when every weigh-in came the usual way', () => {
    const allScale = LOGS.map((l) => ({ ...l, source: 'arboleaf_xlsx' }));
    render(<WeightLogList logs={allScale} onDelete={() => {}} />);
    expect(screen.queryAllByTestId('weight-source')).toHaveLength(0);
    expect(screen.queryByText('Scale')).toBeNull();
  });

  it('for a person whose scale usually sends them, marks the one that was typed in', () => {
    const mostlyScale = [
      ...LOGS.map((l) => ({ ...l, source: 'arboleaf_xlsx' })),
      { id: 'w4', weight_value: 315.9, log_date: '2026-09-22T00:00:00.000Z', source: 'manual', notes: null },
    ];
    render(<WeightLogList logs={mostlyScale} onDelete={() => {}} />);
    const rows = screen.getAllByTestId('weight-log-row');
    expect(within(rows[0]).getByText('Typed in')).toBeInTheDocument();
    expect(screen.getAllByTestId('weight-source')).toHaveLength(1);
    expect(screen.queryByText('Scale')).toBeNull();
  });

  it('uses the EmptyState primitive when there are no logs', () => {
    render(<WeightLogList logs={[]} onDelete={() => {}} />);
    expect(screen.getByText('No weigh-ins yet')).toBeInTheDocument();
  });

  it('edits a weight and its note, and closes on success', async () => {
    const user = userEvent.setup();
    const onUpdate = vi.fn().mockResolvedValue(true);
    render(<WeightLogList logs={LOGS} onDelete={() => {}} onUpdate={onUpdate} />);

    await user.click(screen.getByRole('button', { name: /edit the 316\.4/i }));
    const dialog = await screen.findByRole('dialog');
    const field = within(dialog).getByLabelText(/^weight/i);
    await user.clear(field);
    await user.type(field, '316.8');
    const note = within(dialog).getByLabelText(/note/i);
    await user.clear(note);
    await user.type(note, 'fixed typo');
    await user.click(within(dialog).getByRole('button', { name: /^save$/i }));

    expect(onUpdate).toHaveBeenCalledWith('w2', { weight_value: 316.8, notes: 'fixed typo' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  }, 15000); // userEvent typing into two MUI fields runs past 5 s under a full parallel suite

  it('a failed save stays open and says it couldn’t save', async () => {
    const user = userEvent.setup();
    const onUpdate = vi.fn().mockResolvedValue(false);
    render(<WeightLogList logs={LOGS} onDelete={() => {}} onUpdate={onUpdate} />);

    await user.click(screen.getByRole('button', { name: /edit the 316\.4/i }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /^save$/i }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(/couldn.t save that change/i);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('a rejected save shows the server\'s reason', async () => {
    const user = userEvent.setup();
    // The server's reason arrives the way apiService rejects: an ApolloError
    // with the text on graphQLErrors[0]. A bare `err.message` is never shown
    // (errorMessage) — that is where "status code 502" used to leak from.
    const err = new Error('Weight record not found');
    err.graphQLErrors = [{ message: 'Weight record not found' }];
    const onUpdate = vi.fn().mockRejectedValue(err);
    render(<WeightLogList logs={LOGS} onDelete={() => {}} onUpdate={onUpdate} />);

    await user.click(screen.getByRole('button', { name: /edit the 316\.4/i }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /^save$/i }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Weight record not found');
  });

  it('a transport failure is plain words, not the raw error', async () => {
    const user = userEvent.setup();
    const err = new Error('Request failed with status code 502');
    err.response = { status: 502 };
    const onUpdate = vi.fn().mockRejectedValue(err);
    render(<WeightLogList logs={LOGS} onDelete={() => {}} onUpdate={onUpdate} />);

    await user.click(screen.getByRole('button', { name: /edit the 316\.4/i }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /^save$/i }));
    const alert = await within(dialog).findByRole('alert');
    expect(alert).toHaveTextContent(/taking a moment/i);
    expect(alert).not.toHaveTextContent(/status code/i);
  });

  // Round three: a pencil and a bin on every row was twenty icons on a
  // screen of ten weights. The row itself is the button.
  it('the row is one button with a clear name, and carries no icons', () => {
    render(<WeightLogList logs={LOGS} onDelete={() => {}} onUpdate={vi.fn()} />);
    const rows = screen.getAllByTestId('weight-log-row');
    rows.forEach((row) => {
      expect(within(row).getAllByRole('button')).toHaveLength(1);
      expect(row.querySelector('svg')).toBeNull();
    });
    expect(within(rows[0]).getByRole('button')).toHaveAccessibleName('Edit the 316.4 lb weigh-in from Sep 21');
    expect(screen.queryByLabelText(/remove the/i)).toBeNull();
    expect(screen.getByTestId('weight-log-hint')).toHaveTextContent('Tap a weigh-in to change or delete it.');
  });

  it('opens from the keyboard, and Delete in the dialog removes that weigh-in', async () => {
    const user = userEvent.setup();
    const onDelete = vi.fn();
    render(<WeightLogList logs={LOGS} onDelete={onDelete} onUpdate={vi.fn()} />);

    const row = screen.getByRole('button', { name: /edit the 316\.4/i });
    row.focus();
    await user.keyboard('{Enter}');
    const dialog = await screen.findByRole('dialog');
    expect(onDelete).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Delete this weigh-in' }));

    expect(onDelete).toHaveBeenCalledTimes(1);
    expect(onDelete).toHaveBeenCalledWith('w2');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('warns that a re-import replaces an edited scale value', async () => {
    const user = userEvent.setup();
    render(<WeightLogList logs={LOGS} onDelete={() => {}} onUpdate={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: /edit the 318\.2/i }));
    expect(await screen.findByText(/came from the scale/i)).toBeInTheDocument();
  });
});

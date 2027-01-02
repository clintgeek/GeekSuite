/**
 * Weight page (review B3, B18, Phase 1.8, Phase 2.14):
 *   - the quick-add dialog opens on TODAY at open time, not on the day the
 *     page mounted (one weight per day, so yesterday's got overwritten);
 *   - `?add=1` opens it straight away, and the phone button says "Log weight";
 *   - a delete says "Removed … · Undo", and Undo re-creates the row;
 *   - a delete answered `false` is not reported as done;
 *   - "lose a little" from the first run gets one sentence and a button.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent, act, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const LOGS = [
  { id: 'w1', weight_value: 218.7, log_date: '2026-10-15T00:00:00.000Z', source: 'manual', notes: 'after run' },
];

const getWeightLogs = vi.fn();
const createWeightLog = vi.fn();
const deleteWeightLog = vi.fn();
const notify = vi.fn();
let experience = { goal: null };

vi.mock('../../services/weightService', () => ({
  weightService: {
    getWeightLogs: (...a) => getWeightLogs(...a),
    updateWeightLog: vi.fn(),
    createWeightLog: (...a) => createWeightLog(...a),
    deleteWeightLog: (...a) => deleteWeightLog(...a),
  },
}));
vi.mock('../../services/settingsService.js', () => ({
  settingsService: { getSettings: async () => ({ success: true, data: {} }) },
}));
vi.mock('../../hooks/useBodyComp.js', () => ({
  useBodyComp: () => ({ summary: null, scans: [], loading: false, error: null, scansError: null, reload: () => {} }),
}));
vi.mock('../../contexts/ExperienceContext.jsx', () => ({
  useExperience: () => experience,
}));
vi.mock('@geeksuite/ui', async (importOriginal) => ({
  ...(await importOriginal()),
  useToast: () => ({ notify }),
  useGeekPrimaryAction: () => {},
}));
vi.mock('../../components/Weight/WeightTimeline.jsx', () => ({ default: () => <div data-testid="weight-chart" /> }));

const { default: Weight } = await import('../Weight.jsx');

const renderAt = (url = '/weight') => render(<MemoryRouter initialEntries={[url]}><Weight /></MemoryRouter>);

// The fixtures are 2026 days and the app names the year of any other year, so
// the clock is held in 2026 (this file failed on 2027-01-01).
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 9, 17, 12, 0, 0));
  experience = { goal: null };
  notify.mockReset();
  getWeightLogs.mockReset().mockResolvedValue({ success: true, data: LOGS });
  createWeightLog.mockReset().mockResolvedValue({ success: true, data: { ...LOGS[0], id: 'w2' } });
  deleteWeightLog.mockReset();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('Weight page — logging', () => {
  it('the phone button reads "Log weight", and the dialog opens on today after a resume', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 9, 15, 21, 0, 0));
    renderAt();
    const fab = await screen.findByTestId('log-weight-fab');
    expect(fab).toHaveTextContent('Log weight');

    // The PWA sat in recents overnight.
    vi.setSystemTime(new Date(2026, 9, 16, 7, 0, 0));
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });

    fireEvent.click(fab);
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/^weight/i), { target: { value: '217.9' } });
    fireEvent.click(within(dialog).getByRole('button', { name: /^save$/i, hidden: true }));

    await waitFor(() => expect(createWeightLog).toHaveBeenCalledTimes(1));
    expect(createWeightLog.mock.calls[0][0]).toMatchObject({ weight_value: 217.9, log_date: '2026-10-16' });
  });

  it('a day that already has a weight says so, and the button says what it will replace (review L5)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 9, 15, 19, 0, 0));
    renderAt();
    fireEvent.click(await screen.findByTestId('log-weight-fab'));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByTestId('weight-replace-note')).toHaveTextContent('You already have 218.7 for today. Saving replaces it.');
    // Round three: nothing typed yet, so nothing can be replaced yet. The
    // button is the plain Save every dialog has, waiting for a number, not a
    // greyed-out "Replace".
    expect(within(dialog).getByRole('button', { name: 'Save', hidden: true })).toBeDisabled();
    expect(within(dialog).queryByRole('button', { name: /replace/i, hidden: true })).toBeNull();
    fireEvent.change(within(dialog).getByLabelText(/^weight/i), { target: { value: '219.4' } });
    const replace = within(dialog).getByRole('button', { name: 'Replace today’s weight', hidden: true });
    expect(replace).toBeEnabled();
    expect(replace.querySelector('svg')).toBeNull();

    // The common case never shows a date input (round two): Today and
    // Yesterday are one tap each.
    expect(within(dialog).queryByLabelText('Date')).toBeNull();

    // Backfilling the day before, which has none: an ordinary Save.
    fireEvent.click(within(dialog).getByRole('button', { name: 'Yesterday', hidden: true }));
    expect(within(dialog).queryByTestId('weight-replace-note')).toBeNull();
    expect(within(dialog).getByRole('button', { name: 'Save', hidden: true })).toBeInTheDocument();

    // The next day, it names the day it would replace.
    fireEvent.click(within(dialog).getByRole('button', { name: 'Today', hidden: true }));
    vi.setSystemTime(new Date(2026, 9, 16, 7, 0, 0));
    fireEvent.change(within(dialog).getByLabelText(/^weight/i), { target: { value: '219.5' } });
    expect(within(dialog).getByTestId('weight-replace-note')).toHaveTextContent('You already have 218.7 for yesterday. Saving replaces it.');
    expect(within(dialog).getByRole('button', { name: 'Replace yesterday’s weight', hidden: true })).toBeEnabled();
  });

  it('"Another day" reveals the date field, and the weight saves on the day picked', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 9, 15, 19, 0, 0));
    renderAt();
    fireEvent.click(await screen.findByTestId('log-weight-fab'));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Another day', hidden: true }));
    fireEvent.change(within(dialog).getByLabelText('Date'), { target: { value: '2026-10-09' } });
    fireEvent.change(within(dialog).getByLabelText(/^weight/i), { target: { value: '220.2' } });
    fireEvent.click(within(dialog).getByRole('button', { name: /^save$/i, hidden: true }));
    await waitFor(() => expect(createWeightLog).toHaveBeenCalled());
    expect(createWeightLog.mock.calls.at(-1)[0]).toMatchObject({ weight_value: 220.2, log_date: '2026-10-09' });
  });

  it('?add=1 opens the weight dialog directly', async () => {
    renderAt('/weight?add=1');
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText(/^weight/i)).toBeInTheDocument();
  });
});

// Round three: the row is the button (no pencil, no bin); it opens the edit
// dialog, and Delete is in there.
const deleteFromRow = async () => {
  expect(screen.queryByLabelText(/remove the/i)).toBeNull();
  fireEvent.click(await screen.findByRole('button', { name: /edit the 218.7 lb weigh-in from/i }));
  const dialog = await screen.findByRole('dialog');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Delete this weigh-in', hidden: true }));
};

describe('Weight page — delete', () => {
  it('says "Removed …" with an Undo that re-creates the row', async () => {
    deleteWeightLog.mockResolvedValue({ success: true, data: true });
    renderAt();
    await deleteFromRow();

    await waitFor(() => expect(notify).toHaveBeenCalledWith(
      'Removed 218.7 lb from Oct 15',
      expect.objectContaining({ action: expect.anything() }),
    ));
    const [, opts] = notify.mock.calls.find(([m]) => /^Removed/.test(m));
    render(opts.action);
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));

    await waitFor(() => expect(createWeightLog).toHaveBeenCalledWith({
      weight_value: 218.7,
      log_date: '2026-10-15',
      notes: 'after run',
    }));
  });

  it('a delete answered false shows no success', async () => {
    deleteWeightLog.mockResolvedValue({ success: true, data: false });
    renderAt();
    await deleteFromRow();

    await waitFor(() => expect(notify).toHaveBeenCalled());
    const messages = notify.mock.calls.map(([m]) => m);
    expect(messages.some((m) => /removed 218|deleted successfully/i.test(m))).toBe(false);
    expect(messages.some((m) => /couldn.t remove that weight/i.test(m))).toBe(true);
  });
});

describe('Weight page — the first-run goal is used', () => {
  it('"lose a little" with no goal gets one sentence and a button to set it', async () => {
    experience = { goal: 'lose' };
    renderAt();
    expect(await screen.findByText(/you said you.d like to lose a little/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /set your goal/i })).toBeInTheDocument();
    expect(screen.queryByText(/no weight goal set/i)).toBeNull();
  });
});

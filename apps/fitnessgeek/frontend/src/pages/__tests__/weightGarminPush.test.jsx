/**
 * A typed weigh-in goes to Garmin for someone who has it connected (the rule
 * the old REST weight controller had), and never blocks or fails the save.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const LOGS = [
  { id: 'w1', weight_value: 218.7, log_date: '2026-10-15T00:00:00.000Z', source: 'manual', notes: '' },
];

const createWeightLog = vi.fn();
const updateWeightLog = vi.fn();
const pushWeightToGarmin = vi.fn();
const getSettings = vi.fn();
const notify = vi.fn();

vi.mock('../../services/weightService', () => ({
  weightService: {
    getWeightLogs: async () => ({ success: true, data: LOGS }),
    updateWeightLog: (...a) => updateWeightLog(...a),
    createWeightLog: (...a) => createWeightLog(...a),
    deleteWeightLog: vi.fn(),
  },
}));
vi.mock('../../services/fitnessGeekService', () => ({
  fitnessGeekService: { pushWeightToGarmin: (...a) => pushWeightToGarmin(...a) },
}));
vi.mock('../../services/settingsService.js', () => ({
  settingsService: { getSettings: (...a) => getSettings(...a) },
}));
vi.mock('../../hooks/useBodyComp.js', () => ({
  useBodyComp: () => ({ summary: null, scans: [], loading: false, error: null, scansError: null, reload: () => {} }),
}));
vi.mock('../../contexts/ExperienceContext.jsx', () => ({ useExperience: () => ({ goal: null }) }));
vi.mock('@geeksuite/ui', async (importOriginal) => ({
  ...(await importOriginal()),
  useToast: () => ({ notify }),
  useGeekPrimaryAction: () => {},
}));
vi.mock('../../components/Weight/WeightTimeline.jsx', () => ({ default: () => <div /> }));

const { default: Weight } = await import('../Weight.jsx');

const garmin = (enabled) => getSettings.mockResolvedValue({ success: true, data: { garmin: { enabled } } });

const weighIn = async (value) => {
  render(<MemoryRouter initialEntries={['/weight']}><Weight /></MemoryRouter>);
  const card = await screen.findByTestId('weight-quick-add');
  const field = within(card).getByLabelText(/weight/i, { selector: 'input' });
  fireEvent.change(field, { target: { value } });
  fireEvent.keyDown(field, { key: 'Enter' });
  return field;
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 9, 16, 7, 30, 0));
  vi.clearAllMocks();
  createWeightLog.mockResolvedValue({ success: true, data: { ...LOGS[0], id: 'w2' } });
  updateWeightLog.mockResolvedValue({ success: true, data: { ...LOGS[0], weight_value: 217 } });
  pushWeightToGarmin.mockResolvedValue({ success: true });
});
afterEach(() => vi.useRealTimers());

describe('Weight page — Garmin', () => {
  it('sends a typed weigh-in once, with the day, pounds and timezone', async () => {
    garmin(true);
    await weighIn('217.9');
    await waitFor(() => expect(pushWeightToGarmin).toHaveBeenCalledTimes(1));
    expect(pushWeightToGarmin).toHaveBeenCalledWith({
      date: new Date(2026, 9, 16, 7, 30, 0).toISOString(),
      weightLbs: 217.9,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    });
  });

  it('sends nothing without Garmin', async () => {
    garmin(false);
    await weighIn('217.9');
    await waitFor(() => expect(getSettings.mock.calls.length).toBeGreaterThan(1));
    await waitFor(() => expect(notify).toHaveBeenCalledWith('Saved. Thanks for checking in.', { tone: 'success' }));
    expect(pushWeightToGarmin).not.toHaveBeenCalled();
    expect(notify.mock.calls.filter(([m]) => /garmin/i.test(m))).toEqual([]);
  });

  it('a failed push leaves the weigh-in saved, with a quiet note', async () => {
    garmin(true);
    pushWeightToGarmin.mockRejectedValue(new Error('Garmin down'));
    const field = await weighIn('217.9');
    await waitFor(() => expect(notify).toHaveBeenCalledWith('Saved here, but it didn’t reach Garmin.', { tone: 'info' }));
    expect(notify).toHaveBeenCalledWith('Saved. Thanks for checking in.', { tone: 'success' });
    expect(notify.mock.calls.some(([, o]) => o?.tone === 'error')).toBe(false);
    expect(field).toHaveValue(null);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('a failed save sends nothing', async () => {
    garmin(true);
    createWeightLog.mockRejectedValue(new Error('offline'));
    await weighIn('217.9');
    await screen.findByRole('alert');
    expect(pushWeightToGarmin).not.toHaveBeenCalled();
  });

  it('an edited weight is sent for its own day, at local noon', async () => {
    garmin(true);
    render(<MemoryRouter initialEntries={['/weight']}><Weight /></MemoryRouter>);
    fireEvent.click((await screen.findAllByRole('button', { name: /edit/i }))[0]);
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/^weight/i), { target: { value: '217' } });
    fireEvent.click(within(dialog).getByRole('button', { name: /^save/i, hidden: true }));
    await waitFor(() => expect(pushWeightToGarmin).toHaveBeenCalledTimes(1));
    expect(pushWeightToGarmin.mock.calls[0][0]).toMatchObject({
      date: new Date(2026, 9, 15, 12).toISOString(),
      weightLbs: 217,
    });
  });
});

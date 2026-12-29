/**
 * Medications: schedules, the 30-day history, stopping, and the exports
 * (REVIEW_2026-12 B5), through the page.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render as rtlRender, screen, waitFor, fireEvent, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { GeekToastProvider } from '@geeksuite/ui';

process.env.TZ = 'America/Chicago';

vi.mock('../../services/medsService.js', () => {
  const medsService = Object.fromEntries(
    ['list', 'search', 'getDetails', 'save', 'update', 'remove', 'log', 'getLogsByDate', 'getLogsRange', 'stop', 'restart', 'restore'].map((k) => [k, vi.fn()]),
  );
  return { medsService, default: medsService };
});
const pdfText = vi.fn();
vi.mock('jspdf', () => ({
  default: class {
    text(t) { pdfText([].concat(t).join(' ')); }
    splitTextToSize(t) { return [t]; }
    getNumberOfPages() { return 1; }
    setFont() {} setFontSize() {} setFillColor() {} rect() {} addPage() {} setPage() {} save() {}
  },
}));

const { default: medsService } = await import('../../services/medsService.js');
const { default: Medications } = await import('../Medications.jsx');

const render = () => rtlRender(<MemoryRouter><GeekToastProvider><Medications /></GeekToastProvider></MemoryRouter>);

const base = { med_type: 'rx', strength: null, rxcui: null, times_of_day: [], user_indications: [], created_at: '2026-01-01T18:00:00.000Z', schedule_kind: null, schedule_days: [], stopped_on: null, past_schedules: [] };
const DAILY = { ...base, id: 'd', display_name: 'Lisinopril', strength: '10 MG', times_of_day: ['morning'] };
const WEEKLY = { ...base, id: 'w', display_name: 'Ozempic', schedule_kind: 'some_days', schedule_days: ['mon'] };
const NEEDED = { ...base, id: 'n', display_name: 'Ibuprofen', schedule_kind: 'as_needed' };
const STOPPED = { ...base, id: 's', display_name: 'Metformin', stopped_on: '2026-12-03' };

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ['Date'] });
  // Tuesday 29 December 2026, 9pm in Chicago; Wednesday in UTC.
  vi.setSystemTime(new Date('2026-12-30T03:00:00.000Z'));
  medsService.list.mockResolvedValue([DAILY]);
  medsService.getLogsByDate.mockResolvedValue([]);
  medsService.getLogsRange.mockResolvedValue([]);
  medsService.search.mockResolvedValue([]);
  medsService.save.mockImplementation(async (p) => ({ ...base, id: 'new', ...p }));
  medsService.update.mockImplementation(async (id, p) => ({ ...base, id, ...p }));
});
afterEach(() => vi.useRealTimers());

const press = (name, within_ = screen) => fireEvent.click(within_.getByRole('button', { name }));
const openAdd = async (name) => {
  fireEvent.click(await screen.findByRole('button', { name: 'Add a medication' }));
  fireEvent.change(await screen.findByRole('textbox', { name: /What.s it called\?/ }), { target: { value: name } });
};
const openMed = async (name) => {
  fireEvent.click(await screen.findByRole('button', { name: `Edit ${name}` }));
  return screen.findByRole('dialog');
};

describe('the schedule question', () => {
  it('starts on Every day, with no weekdays in sight, and saves that', async () => {
    render();
    await openAdd('Vitamin D');
    expect(screen.getByRole('button', { name: 'Every day' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('button', { name: 'Monday' })).toBeNull();
    press('Save');
    await waitFor(() => expect(medsService.save).toHaveBeenCalled());
    expect(medsService.save.mock.calls[0][0]).toMatchObject({ schedule_kind: 'daily', schedule_days: [] });
  });

  it('Some days asks which, and will not save with none picked', async () => {
    render();
    await openAdd('Ozempic');
    press('Some days');
    expect(screen.getByText('Pick at least one day.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    press('Monday');
    press('Save');
    await waitFor(() => expect(medsService.save).toHaveBeenCalled());
    expect(medsService.save.mock.calls[0][0]).toMatchObject({ schedule_kind: 'some_days', schedule_days: ['mon'], times_of_day: [] });
  });

  it('Only when I need it drops the times, and never says PRN', async () => {
    render();
    await openAdd('Ibuprofen');
    press('Morning');
    press('Only when I need it');
    expect(screen.queryByText('When do you take it?')).toBeNull();
    expect(document.body.textContent).not.toMatch(/\bPRN\b/i);
    press('Save');
    await waitFor(() => expect(medsService.save).toHaveBeenCalled());
    expect(medsService.save.mock.calls[0][0]).toMatchObject({ schedule_kind: 'as_needed', schedule_days: [], times_of_day: [] });
  });

  it('editing shows the saved schedule', async () => {
    medsService.list.mockResolvedValue([WEEKLY]);
    render();
    await openMed('Ozempic');
    expect(screen.getByRole('button', { name: 'Some days' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Monday' })).toHaveAttribute('aria-pressed', 'true');
  });
});

describe('the day’s doses', () => {
  it('on a Tuesday a Monday injection is not listed, and nothing due is said plainly', async () => {
    medsService.list.mockResolvedValue([WEEKLY, NEEDED]);
    render();
    const list = await screen.findByTestId('meds-checklist');
    expect(list).toHaveTextContent('Nothing due today.');
    expect(within(list).queryByRole('checkbox', { name: /Ozempic/ })).toBeNull();
    expect(within(list).getByRole('heading', { name: 'When you need it' })).toBeInTheDocument();
    fireEvent.click(within(list).getByRole('checkbox', { name: 'Ibuprofen' }));
    await waitFor(() => expect(medsService.log).toHaveBeenCalledWith('n', { date: '2026-12-29', time_of_day: 'morning', taken: true }));
    // Yesterday was Monday.
    press('Yesterday');
    expect(await screen.findByRole('checkbox', { name: 'Ozempic' })).toBeInTheDocument();
  });
});

describe('the last 30 days', () => {
  it('reads that medication’s 30 local days and says what they show', async () => {
    medsService.getLogsRange.mockResolvedValue([{ medication_id: 'd', log_date: '2026-12-28T00:00:00.000Z', time_of_day: 'morning', taken: true, created_at: '2026-12-28T14:00:00.000Z' }]);
    render();
    press('See the last 30 days', within(await openMed('Lisinopril')));
    expect(await screen.findByTestId('med-history-summary')).toHaveTextContent('Taken 1 of the 29 days it was due.');
    expect(medsService.getLogsRange).toHaveBeenCalledWith('2026-11-30', '2026-12-29', 'd');
    expect(screen.getByText('Mon, Dec 28: taken')).toBeInTheDocument();
    expect(screen.getByText('Sun, Dec 27: not ticked')).toBeInTheDocument();
  });

  it('a failed read says it couldn’t check, and draws no missed days', async () => {
    medsService.getLogsRange.mockRejectedValueOnce(new Error('offline'));
    render();
    press('See the last 30 days', within(await openMed('Lisinopril')));
    expect(await screen.findByTestId('med-history-failed')).toHaveTextContent('Couldn’t check the last 30 days');
    expect(screen.queryByTestId('med-history-days')).toBeNull();
    expect(screen.queryByText(/not ticked/i)).toBeNull();
    press('Try again');
    expect(await screen.findByTestId('med-history-days')).toBeInTheDocument();
  });
});

describe('stopping', () => {
  it('leaves today’s doses, moves to Stopped, and Start again brings it back', async () => {
    const stopped = { ...DAILY, stopped_on: '2026-12-29' };
    medsService.stop.mockImplementation(async () => { medsService.list.mockResolvedValue([stopped]); return stopped; });
    medsService.restart.mockImplementation(async () => { medsService.list.mockResolvedValue([DAILY]); return DAILY; });
    render();
    await screen.findByRole('checkbox', { name: 'Lisinopril, morning' });
    press('I’ve stopped taking this', within(await openMed('Lisinopril')));
    await waitFor(() => expect(medsService.stop).toHaveBeenCalledWith('d', '2026-12-29'));
    const section = await screen.findByTestId('meds-stopped');
    expect(section).toHaveTextContent('Lisinopril');
    expect(section).toHaveTextContent('Stopped Dec 29');
    await waitFor(() => expect(screen.queryByRole('checkbox')).toBeNull());
    expect(medsService.remove).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    press('Start Lisinopril again');
    await waitFor(() => expect(medsService.restart).toHaveBeenCalledWith('d', '2026-12-29'));
    expect(await screen.findByRole('checkbox', { name: 'Lisinopril, morning' })).toBeInTheDocument();
    expect(screen.queryByTestId('meds-stopped')).toBeNull();
  });

  it('Remove says it deletes the history', async () => {
    render();
    expect(await openMed('Lisinopril')).toHaveTextContent('This deletes its history too.');
  });
});

describe('the exports', () => {
  it('the PDF has the strength, the schedule in words, and the stopped ones with their date', async () => {
    medsService.list.mockResolvedValue([DAILY, WEEKLY, STOPPED]);
    render();
    fireEvent.click(await screen.findByRole('button', { name: 'Download PDF' }));
    await waitFor(() => expect(pdfText).toHaveBeenCalledWith('Page 1 of 1'));
    const said = pdfText.mock.calls.map(([t]) => t);
    expect(said).toEqual(expect.arrayContaining(['Strength', '10 mg', 'Every day, morning', 'Mondays', 'STOPPED', 'Stopped Dec 3, 2026']));
  });

  it('a dose history that could not be read saves no file', async () => {
    const createObjectURL = vi.fn(() => 'blob:x');
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() }));
    medsService.getLogsRange.mockRejectedValueOnce(new Error('offline'));
    render();
    fireEvent.click(await screen.findByRole('button', { name: 'Dose history (spreadsheet)' }));
    expect(await screen.findByText(/Couldn’t read the dose history, so nothing was saved/)).toBeInTheDocument();
    expect(createObjectURL).not.toHaveBeenCalled();
    press('Dose history (spreadsheet)');
    await waitFor(() => expect(createObjectURL).toHaveBeenCalled());
    // 90 days, every medication.
    expect(medsService.getLogsRange).toHaveBeenLastCalledWith('2026-10-01', '2026-12-29');
    vi.unstubAllGlobals();
  });
});

/**
 * Medications is a list (2026-12-29): the name, the strength and when it is
 * taken, in words; what was stopped, under it; and nothing to tick. Chef: "A
 * list of Rx is nice, but a tracker is more trouble than useful."
 *
 * Also pinned here, from earlier reviews: `medsService.list()` resolves to the
 * array itself; a failed read is not "No medications yet"; Remove has Undo and
 * restores the same record; refill tracking stays gone.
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
const DAILY = { ...base, id: 'd', display_name: 'Lisinopril', strength: '10 MG', times_of_day: ['morning', 'bedtime'] };
const WEEKLY = { ...base, id: 'w', display_name: 'Ozempic', schedule_kind: 'some_days', schedule_days: ['mon'], times_of_day: ['morning'] };
const NEEDED = { ...base, id: 'n', display_name: 'Ibuprofen', med_type: 'otc', schedule_kind: 'as_needed' };
const NO_TIME = { ...base, id: 'v', display_name: 'Vitamin D', med_type: 'supplement' };
const STOPPED = { ...base, id: 's', display_name: 'Metformin', stopped_on: '2026-12-03' };

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ['Date'] });
  // Tuesday 29 December 2026, 9pm in Chicago; Wednesday in UTC.
  vi.setSystemTime(new Date('2026-12-30T03:00:00.000Z'));
  medsService.list.mockResolvedValue([DAILY]);
  medsService.search.mockResolvedValue([]);
  medsService.getDetails.mockResolvedValue({ strengths: [], suggested: [] });
  medsService.update.mockImplementation(async (id, p) => ({ ...base, id, ...p }));
});
afterEach(() => vi.useRealTimers());

const rowOf = async (name) => screen.findByRole('button', { name: `Edit ${name}` });
const openMed = async (name) => {
  fireEvent.click(await rowOf(name));
  return screen.findByRole('dialog');
};

describe('the list', () => {
  it('says each one’s name, strength and when it is taken, in words, each once', async () => {
    medsService.list.mockResolvedValue([NO_TIME, NEEDED, WEEKLY, DAILY]);
    render();
    const said = async (name) => (await rowOf(name)).textContent;
    expect(await said('Lisinopril')).toBe('Lisinopril 10 mgMorning and bedtime');
    expect(await said('Ozempic')).toBe('OzempicMondays, morning');
    expect(await said('Ibuprofen')).toBe('IbuprofenOnly when needed');
    // No time of day set (REVIEW B14): still on the list, not lost.
    expect(await said('Vitamin D')).toBe('Vitamin DEvery day');
    // Twice a day is one row, not one under each time.
    expect(screen.getAllByTestId('med-row')).toHaveLength(4);
    // Prescriptions first, then by name.
    expect(screen.getAllByTestId('med-row').map((r) => r.getAttribute('aria-label'))).toEqual(['Edit Lisinopril', 'Edit Ozempic', 'Edit Ibuprofen', 'Edit Vitamin D']);
  });

  it('does not repeat a strength the name already says', async () => {
    medsService.list.mockResolvedValue([{ ...DAILY, display_name: 'Lisinopril 10 mg' }]);
    render();
    expect((await rowOf('Lisinopril 10 mg')).textContent).toBe('Lisinopril 10 mgMorning and bedtime');
  });

  it('has nothing to tick, no history and no dose export: the ticks are on Today', async () => {
    medsService.list.mockResolvedValue([DAILY, NEEDED]);
    render();
    await rowOf('Lisinopril');
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByText(/doses/i)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Yesterday' })).toBeNull();
    expect(screen.queryByRole('button', { name: /dose history/i })).toBeNull();
    expect(medsService.getLogsByDate).not.toHaveBeenCalled();
    expect(medsService.getLogsRange).not.toHaveBeenCalled();
    const dialog = await openMed('Lisinopril');
    expect(within(dialog).queryByRole('button', { name: /30 days/ })).toBeNull();
    expect(dialog).not.toHaveTextContent(/history/i);
  });

  it('shows the empty state only when there really are none, with nothing about ticking', async () => {
    medsService.list.mockResolvedValue([]);
    render();
    expect(await screen.findByText('No medications yet')).toBeInTheDocument();
    expect(screen.getByText('Keep a list of what you take, to show a doctor or a pharmacist.')).toBeInTheDocument();
    expect(screen.queryByText(/tick/i)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Copy text' })).toBeNull();
  });

  it("a failed read says it couldn't load, not \"No medications yet\"", async () => {
    medsService.list.mockRejectedValue(Object.assign(new Error('Request failed with status code 503'), { response: { status: 503 } }));
    render();
    expect(await screen.findByText(/Couldn.t load your medications/)).toBeInTheDocument();
    expect(screen.queryByText('No medications yet')).toBeNull();
    expect(screen.queryByText(/status code/)).toBeNull();
  });

  it('puts the one Add above the list and the printable list after it', async () => {
    render();
    const row = await rowOf('Lisinopril');
    const add = screen.getByRole('button', { name: 'Add a medication' });
    expect(add.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    for (const name of ['Download PDF', 'Copy text']) {
      expect(row.compareDocumentPosition(screen.getByRole('button', { name })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });
});

describe('stopping, and starting again', () => {
  it('moves it to a quiet Stopped section, and Start again brings it back', async () => {
    const stopped = { ...DAILY, stopped_on: '2026-12-29' };
    medsService.stop.mockResolvedValue(stopped);
    medsService.restart.mockResolvedValue(DAILY);
    render();
    fireEvent.click(within(await openMed('Lisinopril')).getByRole('button', { name: 'I’ve stopped taking this' }));
    await waitFor(() => expect(medsService.stop).toHaveBeenCalledWith('d', '2026-12-29'));
    const section = await screen.findByTestId('meds-stopped');
    expect(section).toHaveTextContent('Lisinopril');
    expect(section).toHaveTextContent('Stopped Dec 29');
    expect(screen.queryByRole('button', { name: 'Edit Lisinopril' })).toBeNull();
    expect(medsService.remove).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    fireEvent.click(screen.getByRole('button', { name: 'Start Lisinopril again' }));
    await waitFor(() => expect(medsService.restart).toHaveBeenCalledWith('d', '2026-12-29'));
    expect(await rowOf('Lisinopril')).toBeInTheDocument();
    expect(screen.queryByTestId('meds-stopped')).toBeNull();
  });

  it('Stopped comes after what she takes now', async () => {
    medsService.list.mockResolvedValue([STOPPED, DAILY]);
    render();
    const row = await rowOf('Lisinopril');
    expect(row.compareDocumentPosition(screen.getByTestId('meds-stopped')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(screen.getByTestId('meds-current')).queryByText('Metformin')).toBeNull();
  });
});

describe('Remove has Undo (B18)', () => {
  it('a row is one button; Remove is only inside the dialog, and not when adding', async () => {
    render();
    await rowOf('Lisinopril');
    expect(screen.queryByRole('button', { name: 'Remove Lisinopril' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Add a medication' }));
    await screen.findByRole('textbox', { name: /What.s it called\?/ });
    expect(screen.queryByTestId('med-remove')).toBeNull();
  });

  it('says "Removed Lisinopril" with Undo, and Undo restores the same medication', async () => {
    medsService.remove.mockResolvedValue(true);
    medsService.restore.mockResolvedValue(DAILY);
    render();
    fireEvent.click(within(await openMed('Lisinopril')).getByRole('button', { name: 'Remove Lisinopril' }));
    expect(await screen.findByText('Removed Lisinopril')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.queryByRole('button', { name: 'Edit Lisinopril' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    // The same id; never a second copy.
    await waitFor(() => expect(medsService.restore).toHaveBeenCalledWith('d'));
    expect(medsService.save).not.toHaveBeenCalled();
    expect(await rowOf('Lisinopril')).toBeInTheDocument();
  });

  it('a remove that failed keeps the row and says so', async () => {
    medsService.remove.mockRejectedValue(new Error('Medication was not removed'));
    render();
    fireEvent.click(within(await openMed('Lisinopril')).getByRole('button', { name: 'Remove Lisinopril' }));
    expect(await screen.findByText('Couldn’t remove that. Try again.')).toBeInTheDocument();
    expect(screen.queryByText('Removed Lisinopril')).toBeNull();
    expect(await rowOf('Lisinopril')).toBeInTheDocument();
  });
});

describe('the printable list', () => {
  it('the PDF has the strength, when in words, and the stopped ones with their date', async () => {
    medsService.list.mockResolvedValue([DAILY, WEEKLY, NEEDED, STOPPED]);
    render();
    fireEvent.click(await screen.findByRole('button', { name: 'Download PDF' }));
    await waitFor(() => expect(pdfText).toHaveBeenCalledWith('Page 1 of 1'));
    const said = pdfText.mock.calls.map(([t]) => t);
    expect(said).toEqual(expect.arrayContaining(['TAKING NOW', 'Strength', '10 mg', 'Morning and bedtime', 'Mondays, morning', 'Only when needed', 'STOPPED', 'Stopped Dec 3, 2026']));
    // One row each: twice a day is not two rows.
    expect(said.filter((t) => t === 'Lisinopril')).toHaveLength(1);
  });

  it('"Copy text" says it copied, or that it could not', async () => {
    const writeText = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('denied'));
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    render();
    const copy = await screen.findByRole('button', { name: 'Copy text' });
    fireEvent.click(copy);
    expect(await screen.findByText('Copied. Paste it into a message or a note.')).toBeInTheDocument();
    expect(writeText.mock.calls[0][0]).toContain('- Lisinopril 10 mg [RX] | Morning and bedtime');
    fireEvent.click(copy);
    expect(await screen.findByText('Couldn’t copy. Try Download PDF instead.')).toBeInTheDocument();
  });
});

describe('refill tracking is gone (Chef, 2026-09-27)', () => {
  const SUPPLIED = { ...DAILY, supply_start_date: '2026-12-20T00:00:00.000Z', days_supply: 3 };

  it('shows no days left, and a save sends no supply keys', async () => {
    medsService.list.mockResolvedValue([SUPPLIED]);
    render();
    const dialog = await openMed('Lisinopril');
    expect(screen.queryByText(/days left/i)).toBeNull();
    expect(within(dialog).queryByLabelText(/days supply/i)).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: /^Save$/ }));
    await waitFor(() => expect(medsService.update).toHaveBeenCalled());
    const payload = medsService.update.mock.calls[0][1];
    expect(payload).not.toHaveProperty('days_supply');
    expect(payload).not.toHaveProperty('supply_start_date');
  });
});

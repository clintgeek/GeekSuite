/**
 * One tick per time of day, on the meal card (2026-12-29). Ticking "Morning
 * medication" writes a dose log for every medication due that morning,
 * together; unticking writes `taken: false` for each. If any write fails the
 * row is unticked, says so, and the day is read again: never half a tick.
 *
 * Through the hook and the real meal cards, with the service mocked.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render as rtlRender, screen, fireEvent, waitFor, act, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../../services/medsService.js', () => {
  const medsService = { list: vi.fn(), getLogsByDate: vi.fn(), log: vi.fn() };
  return { medsService, default: medsService };
});
const TODAY = '2026-09-27'; // a Sunday
vi.mock('../useToday.js', () => ({ useToday: () => TODAY, default: () => TODAY }));

const { medsService } = await import('../../services/medsService.js');
const { useMedsToday } = await import('../useMedsToday.js');
const { default: MealCards } = await import('../../components/Home/MealCards.jsx');

function Harness({ date }) {
  const meds = useMedsToday(date);
  return <MealCards logs={[]} date={date || TODAY} meds={meds} />;
}
const render = (date) => rtlRender(<MemoryRouter><Harness date={date} /></MemoryRouter>);

const LISINOPRIL = { id: 'm1', display_name: 'Lisinopril', times_of_day: ['morning'] };
const METFORMIN = { id: 'm2', display_name: 'Metformin', times_of_day: ['morning', 'evening'] };
const tick = (id, slot, taken = true) => ({ medication_id: id, time_of_day: slot, taken, created_at: `${TODAY}T13:00:00Z` });
const morning = () => screen.findByRole('checkbox', { name: 'Morning medication: Lisinopril, Metformin' });
const tap = (el) => act(async () => { fireEvent.click(el); });
const deferred = () => { let resolve; let reject; const promise = new Promise((res, rej) => { resolve = res; reject = rej; }); return { promise, resolve, reject }; };

beforeEach(() => {
  vi.clearAllMocks();
  medsService.list.mockResolvedValue([LISINOPRIL, METFORMIN]);
  medsService.getLogsByDate.mockResolvedValue([]);
  medsService.log.mockResolvedValue({ _id: 'new' });
});

describe('where the rows are', () => {
  it('morning is on Breakfast and evening on Dinner, with the names under the label; Lunch has none', async () => {
    render();
    const box = await morning();
    expect(within(screen.getByTestId('meal-card-breakfast')).getByRole('checkbox')).toBe(box);
    expect(box).toHaveTextContent('Morning medicationLisinopril, Metformin');
    expect(within(screen.getByTestId('meal-card-dinner')).getByRole('checkbox', { name: 'Evening medication: Metformin' })).toBeInTheDocument();
    expect(within(screen.getByTestId('meal-card-lunch')).queryByRole('checkbox')).toBeNull();
    expect(within(screen.getByTestId('meal-card-snack')).queryByRole('checkbox')).toBeNull();
    expect(screen.queryByTestId('meds-after-meals')).toBeNull();
  });

  it('bedtime is one row after the last meal', async () => {
    medsService.list.mockResolvedValue([{ id: 'm3', display_name: 'Melatonin', times_of_day: ['bedtime'] }]);
    render();
    const box = await screen.findByRole('checkbox', { name: 'Bedtime medication: Melatonin' });
    expect(screen.getByTestId('meds-after-meals')).toContainElement(box);
    expect(screen.getByTestId('meal-card-snack').compareDocumentPosition(box) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    for (const meal of ['breakfast', 'lunch', 'dinner', 'snack']) expect(within(screen.getByTestId(`meal-card-${meal}`)).queryByRole('checkbox')).toBeNull();
  });

  it('a meal with only a medication row still reads as empty for food', async () => {
    render();
    await morning();
    expect(screen.getByTestId('meal-total-breakfast')).toHaveTextContent('Nothing yet');
  });

  it('nothing due, only-when-needed, and not-today draw nothing at all', async () => {
    medsService.list.mockResolvedValue([
      { id: 'n', display_name: 'Ibuprofen', times_of_day: [], schedule_kind: 'as_needed' },
      { id: 'w', display_name: 'Ozempic', times_of_day: ['morning'], schedule_kind: 'some_days', schedule_days: ['mon'] },
      { id: 's', display_name: 'Amlodipine', times_of_day: ['morning'], stopped_on: '2026-09-01' },
    ]);
    render();
    await waitFor(() => expect(medsService.getLogsByDate).toHaveBeenCalled());
    await act(async () => {});
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByText(/medication/i)).toBeNull();
  });
});

describe('ticking', () => {
  it('one tap ticks every medication due in that time of day, for the shown day', async () => {
    render();
    const box = await morning();
    expect(box).toHaveAttribute('aria-checked', 'false');
    await act(async () => { fireEvent.click(box); });
    expect(medsService.log).toHaveBeenCalledTimes(2);
    expect(medsService.log).toHaveBeenCalledWith('m1', { date: TODAY, time_of_day: 'morning', taken: true });
    expect(medsService.log).toHaveBeenCalledWith('m2', { date: TODAY, time_of_day: 'morning', taken: true });
    expect(await morning()).toHaveAttribute('aria-checked', 'true');
    // The evening one is its own tick.
    expect(screen.getByRole('checkbox', { name: 'Evening medication: Metformin' })).toHaveAttribute('aria-checked', 'false');
  });

  it('shows the tick at once, before the writes answer, and ignores a second tap until they do', async () => {
    const writes = [deferred(), deferred()];
    medsService.log.mockImplementationOnce(() => writes[0].promise).mockImplementationOnce(() => writes[1].promise);
    render();
    await tap(await morning());
    expect(await morning()).toHaveAttribute('aria-checked', 'true');
    await tap(await morning());
    expect(medsService.log).toHaveBeenCalledTimes(2);
    await act(async () => { writes[0].resolve({ _id: 'a' }); writes[1].resolve({ _id: 'b' }); });
    expect(await morning()).toHaveAttribute('aria-checked', 'true');
  });

  it('unticking unticks them all', async () => {
    medsService.getLogsByDate.mockResolvedValue([tick('m1', 'morning'), tick('m2', 'morning')]);
    render();
    const box = await morning();
    expect(box).toHaveAttribute('aria-checked', 'true');
    await act(async () => { fireEvent.click(box); });
    expect(medsService.log).toHaveBeenCalledWith('m1', { date: TODAY, time_of_day: 'morning', taken: false });
    expect(medsService.log).toHaveBeenCalledWith('m2', { date: TODAY, time_of_day: 'morning', taken: false });
    expect(await morning()).toHaveAttribute('aria-checked', 'false');
  });

  it('some already ticked (older data) shows unticked, and a tap ticks the rest', async () => {
    medsService.getLogsByDate.mockResolvedValue([tick('m1', 'morning')]);
    render();
    const box = await morning();
    expect(box).toHaveAttribute('aria-checked', 'false');
    await act(async () => { fireEvent.click(box); });
    expect(medsService.log).toHaveBeenCalledTimes(1);
    expect(medsService.log).toHaveBeenCalledWith('m2', { date: TODAY, time_of_day: 'morning', taken: true });
    expect(await morning()).toHaveAttribute('aria-checked', 'true');
  });

  it('with no signal it says it needs a connection: a tick is never kept for later', async () => {
    medsService.log.mockRejectedValue(Object.assign(new Error('x'), { networkError: new TypeError('Failed to fetch') }));
    render();
    await tap(await morning());
    expect(await screen.findByRole('alert')).toHaveTextContent('No signal right now, and this needs a connection. Try again when you’re back online.');
    expect(await morning()).toHaveAttribute('aria-checked', 'false');
  });

  it('if one of the writes fails: unticked, a plain error, and the day read again', async () => {
    medsService.log.mockImplementation((id) => (id === 'm2' ? Promise.reject(new Error('Request failed with status code 502')) : Promise.resolve({ _id: 'ok' })));
    render();
    await morning();
    expect(medsService.getLogsByDate).toHaveBeenCalledTimes(1);
    // What the server now holds: one of the two.
    medsService.getLogsByDate.mockResolvedValue([tick('m1', 'morning')]);
    await tap(await morning());
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t save your morning medication. Try again.');
    expect(screen.queryByText(/502/)).toBeNull();
    await waitFor(() => expect(medsService.getLogsByDate).toHaveBeenCalledTimes(2));
    expect(await morning()).toHaveAttribute('aria-checked', 'false');
    // Trying again writes only the one that did not save, and clears the error.
    medsService.log.mockReset().mockResolvedValue({ _id: 'ok' });
    await tap(await morning());
    expect(medsService.log).toHaveBeenCalledTimes(1);
    expect(medsService.log).toHaveBeenCalledWith('m2', { date: TODAY, time_of_day: 'morning', taken: true });
    expect(await morning()).toHaveAttribute('aria-checked', 'true');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('the error sits under its own row, not the other one', async () => {
    medsService.log.mockRejectedValue(new Error('offline'));
    render();
    await tap(await morning());
    await screen.findByTestId('med-slot-error-morning');
    expect(screen.queryByTestId('med-slot-error-evening')).toBeNull();
  });
});

describe('which days', () => {
  it('yesterday can be ticked, and is written for yesterday', async () => {
    render('2026-09-26');
    await tap(await morning());
    expect(medsService.getLogsByDate).toHaveBeenCalledWith('2026-09-26');
    expect(medsService.log).toHaveBeenCalledWith('m1', { date: '2026-09-26', time_of_day: 'morning', taken: true });
  });

  it('an older day, and tomorrow, show no medication row and read nothing', async () => {
    for (const day of ['2026-09-25', '2026-09-28']) {
      const { unmount } = render(day);
      await act(async () => {});
      expect(screen.getByTestId('meal-card-breakfast')).toBeInTheDocument();
      expect(screen.queryByRole('checkbox')).toBeNull();
      expect(screen.queryByText(/medication/i)).toBeNull();
      unmount();
    }
    expect(medsService.list).not.toHaveBeenCalled();
    expect(medsService.getLogsByDate).not.toHaveBeenCalled();
  });
});

// SUITE_REVIEW_2026-11 FitnessGeek #3: a failed dose-log read must never look
// like "nothing taken": she could take a dose a second time.
describe('ticks that could not be read', () => {
  it('no box: the row says it couldn’t check, and a tap reads again', async () => {
    medsService.getLogsByDate.mockRejectedValueOnce(new Error('offline'));
    render();
    const row = await screen.findByTestId('med-slot-morning');
    expect(row).toHaveTextContent('Couldn’t check if this is ticked. Tap to try again.');
    expect(screen.queryByRole('checkbox')).toBeNull();
    medsService.getLogsByDate.mockResolvedValueOnce([tick('m1', 'morning'), tick('m2', 'morning')]);
    await act(async () => { fireEvent.click(row); });
    expect(await morning()).toHaveAttribute('aria-checked', 'true');
    expect(medsService.log).not.toHaveBeenCalled();
  });

  // Was "keeps the ticks already read": the untick may have been saved with
  // its answer lost, so what was read before it is no longer known to be true.
  it('a failed re-read on the same day is unknown too, never the earlier ticks', async () => {
    medsService.getLogsByDate.mockResolvedValueOnce([]);
    medsService.log.mockRejectedValue(new Error('offline'));
    render();
    await morning();
    medsService.getLogsByDate.mockRejectedValueOnce(new Error('offline'));
    await tap(await morning());
    const row = await screen.findByText('Couldn’t check if this is ticked. Tap to try again.', { selector: '[data-testid="med-slot-morning"] *' });
    expect(screen.queryByRole('checkbox')).toBeNull();
    // Read again: it had been saved, and the old complaint is gone.
    medsService.getLogsByDate.mockResolvedValueOnce([tick('m1', 'morning'), tick('m2', 'morning')]);
    await tap(row);
    expect(await morning()).toHaveAttribute('aria-checked', 'true');
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

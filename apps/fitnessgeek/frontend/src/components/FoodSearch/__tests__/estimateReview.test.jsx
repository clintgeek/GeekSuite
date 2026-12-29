/**
 * A described food's number is a guess, and the server may correct it up to
 * 45 seconds after answering. The strip has to say both things: that it is a
 * guess, and that it changed.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act, within, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { GeekToastProvider } from '@geeksuite/ui';

const getFoodLogEntry = vi.fn();
const updateFoodLog = vi.fn();
const describeApi = vi.fn();
vi.mock('../../../services/fitnessGeekService.js', () => ({
  fitnessGeekService: {
    getFoodLogEntry: (...a) => getFoodLogEntry(...a),
    updateFoodLog: (...a) => updateFoodLog(...a),
    deleteFoodLog: vi.fn(),
  },
}));
vi.mock('../../../services/foodService.js', () => ({ foodService: { describe: (...a) => describeApi(...a), getFavorites: async () => [] } }));

const { default: MealCards } = await import('../../Home/MealCards.jsx');
const { useJustAdded } = await import('../useJustAdded.jsx');
const { useFoodLogging } = await import('../../../hooks/useFoodLogging.js');
const { entryFromLogged } = await import('../entries.js');

const DAY = '2026-10-14';
const onChanged = vi.fn();
let logging = null;
let strip = null;

function Page() {
  logging = useFoodLogging({ date: DAY, onChanged });
  strip = useJustAdded(logging);
  return <MealCards meals={{}} date={DAY} onAdd={vi.fn()} justAdded={strip} />;
}

const row = (over = {}) => ({
  logId: 'r1', name: 'Ramen', calories: 1400, mealType: 'lunch', source: 'estimate', estimated: true,
  nutrition: { calories_per_serving: 1400, sodium_mg: 3000 }, loggedServings: 1, flags: [], ...over,
});
const stored = (calories, notes = '') => ({ servings: 1, notes, nutrition: { calories_per_serving: calories, sodium_mg: 1500 } });
const NOTE = 'Adjusted 1400 \u2192 700 cal on review: a normal bowl';

const logRamen = async (over) => {
  describeApi.mockResolvedValue({ logged: [row(over)], skipped: [], logIds: ['r1'], questions: [] });
  render(<GeekToastProvider><MemoryRouter><Page /></MemoryRouter></GeekToastProvider>);
  await act(async () => {
    const result = await logging.describeMeal('ramen', { mealType: 'lunch' });
    strip.show({ mealType: 'lunch', date: DAY, items: result.logged.map((r) => entryFromLogged(r, { mealType: 'lunch', date: DAY })) });
  });
};
const wait = (ms) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const entry = () => within(screen.getByTestId('just-added')).getByTestId('entry-row');

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  getFoodLogEntry.mockResolvedValue(stored(1400));
  updateFoodLog.mockResolvedValue({ success: true });
});
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.clearAllMocks(); });

describe('a reused food', () => {
  it('is read again only when the server says it is being checked', async () => {
    await logRamen({ source: 'history' });
    await wait(60000);
    expect(getFoodLogEntry).not.toHaveBeenCalled();
    await logRamen({ source: 'history', beingChecked: true });
    await wait(13000);
    expect(getFoodLogEntry).toHaveBeenCalledWith('r1');
  });
});

describe('a guess on the strip', () => {
  it('reads "about", and a food that is not one does not', async () => {
    await logRamen();
    expect(entry()).toHaveTextContent('about 1,400 cal');
    act(() => strip.show({ mealType: 'lunch', date: DAY, items: [entryFromLogged(row({ source: 'catalog', estimated: false }), { mealType: 'lunch', date: DAY })] }));
    expect(entry()).toHaveTextContent('1,400 cal');
    expect(entry()).not.toHaveTextContent('about');
  });

  it('asks about a very large one, until she gives her own number', async () => {
    await logRamen({ flags: ['high-total-calories'] });
    expect(entry()).toHaveTextContent('That is a lot for one entry. Is it right?');
    fireEvent.click(screen.getByRole('button', { name: 'Change Ramen' }));
    fireEvent.change(await screen.findByLabelText('Calories'), { target: { value: '900' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(entry()).toHaveTextContent('900 cal'));
    expect(entry()).not.toHaveTextContent('about');
    expect(entry()).not.toHaveTextContent('That is a lot');
  });
});

describe('the number the server changed afterwards', () => {
  it('reaches the row, says so, and reloads the day', async () => {
    await logRamen();
    onChanged.mockClear();
    getFoodLogEntry.mockResolvedValue(stored(700, NOTE));
    await wait(12500);
    expect(entry()).toHaveTextContent('about 700 cal');
    expect(entry()).toHaveTextContent('We checked this and changed it from 1,400 to 700.');
    expect(within(entry()).getByRole('button', { name: 'Change Ramen' })).toBeEnabled();
    expect(onChanged).toHaveBeenCalledTimes(1);
    // Found it: no second read.
    await wait(60000);
    expect(getFoodLogEntry).toHaveBeenCalledTimes(1);
  });

  it('a slow check is caught by the second read, and there is no third', async () => {
    await logRamen();
    await wait(12500);
    expect(entry()).toHaveTextContent('about 1,400 cal');
    getFoodLogEntry.mockResolvedValue(stored(700, NOTE));
    await wait(38000);
    expect(entry()).toHaveTextContent('about 700 cal');
    await wait(120000);
    expect(getFoodLogEntry).toHaveBeenCalledTimes(2);
  });

  it('is said in a toast when the strip has been put away', async () => {
    await logRamen();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    getFoodLogEntry.mockResolvedValue(stored(700, NOTE));
    await wait(12500);
    expect(screen.getByText('Ramen: We checked this and changed it from 1,400 to 700.')).toBeInTheDocument();
  });

  it('says nothing over a number she has set since', async () => {
    await logRamen();
    getFoodLogEntry.mockResolvedValue(stored(1200, NOTE));
    await wait(60000);
    expect(screen.queryByText(/We checked this/)).toBeNull();
    expect(entry()).toHaveTextContent('about 1,400 cal');
  });

  it('is never looked for on a food the server did not guess', async () => {
    await logRamen({ source: 'history' });
    await wait(60000);
    expect(getFoodLogEntry).not.toHaveBeenCalled();
  });
});

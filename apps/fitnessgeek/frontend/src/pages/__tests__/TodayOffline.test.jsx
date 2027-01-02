/**
 * Today with no signal: what was saved is shown, and says from when; food
 * logged meanwhile is there, marked as waiting, and can be changed or taken
 * back; and the ring adds up the rows that are on screen.
 */
import 'fake-indexeddb/auto';
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within, act, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { GeekToastProvider } from '@geeksuite/ui';
import { foodLog } from './todayHarness.js';

const TODAY = '2026-10-16';
const down = () => Promise.reject(Object.assign(new Error('x'), { networkError: new TypeError('Failed to fetch') }));
const getMe = vi.fn();
vi.mock('@geeksuite/auth', () => ({ getMe: (...a) => getMe(...a), loginRedirect: vi.fn(), useAuth: () => ({ user: { id: 'u1' } }), csrfHeaders: () => ({}) }));
vi.mock('../../offline/sessionOwner.js', () => ({ gatewayUser: async () => (await getMe())?.id ?? null }));
vi.mock('../../services/foodService.js', () => ({ foodService: { describe: vi.fn(), getFavorites: vi.fn(() => Promise.resolve([])) } }));
vi.mock('../../services/apiService.js', () => ({ apiService: { get: vi.fn(() => Promise.resolve({ data: [] })) } }));
vi.mock('../../services/fitnessGeekService.js', () => ({
  fitnessGeekService: {
    formatDate: (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`,
    getDailySummary: vi.fn(), getLogsForDate: vi.fn(), getGarminDaily: vi.fn(() => Promise.resolve(null)),
    addFoodToLog: vi.fn(), addMealToLog: vi.fn(), updateFoodLog: vi.fn(() => Promise.resolve({ success: true })), deleteFoodLog: vi.fn(() => Promise.resolve({ success: true })),
    removeMealLog: vi.fn(), moveMealLog: vi.fn(),
  },
}));
vi.mock('../../services/goalsService.js', () => ({ goalsService: { getDerivedMacros: vi.fn() } }));
vi.mock('../../services/weightService.js', () => ({ weightService: { getWeightStats: vi.fn(() => Promise.resolve(null)), getWeightLogs: vi.fn(() => Promise.resolve({ data: [] })) } }));
vi.mock('../../services/bpService.js', () => ({ bpService: { getBPLogs: vi.fn(() => Promise.resolve({ data: [] })) } }));
vi.mock('../../services/streakService.js', () => ({ streakService: { getLoginStreak: vi.fn(() => Promise.resolve(null)) } }));
vi.mock('../../services/settingsService.js', () => ({ settingsService: { getSettings: vi.fn(() => Promise.resolve({ data: {} })), updateSettings: vi.fn() } }));
vi.mock('../../services/bodyCompService.js', () => ({ bodyCompService: { getSummary: vi.fn(() => Promise.resolve(null)) } }));
vi.mock('../../services/medsService.js', () => ({ medsService: { list: vi.fn(() => Promise.resolve([])), getLogsByDate: vi.fn(() => Promise.resolve([])), log: vi.fn() } }));
vi.mock('../../hooks/useToday.js', () => ({ useToday: () => '2026-10-16', default: () => '2026-10-16' }));
vi.mock('../../components/Dashboard/AIInsightsCard.jsx', () => ({ default: () => null }));
vi.mock('../../components/FoodLog/AddFoodDialog.jsx', () => ({
  default: ({ open, initialQuery, mealType }) => (open ? <div role="dialog" aria-label="Add">{`${mealType}: ${initialQuery || ''}`}</div> : null),
}));

const { fitnessGeekService: svc } = await import('../../services/fitnessGeekService.js');
const { foodService } = await import('../../services/foodService.js');
const { goalsService } = await import('../../services/goalsService.js');
const { openDevice, forgetDevice } = await import('../../offline/device.js');
const { savedDay } = await import('../../offline/savedDay.js');
const { reach } = await import('../../offline/unreachable.js');
const queue = await import('../../offline/foodQueue.js');
const { default: Today } = await import('../Today.jsx');

const EGG = { id: 'egg', name: 'Egg', nutrition: { calories_per_serving: 72, protein_grams: 6, carbs_grams: 3, fiber_grams: 1 } };
const TOAST = { id: 'toast', name: 'Toast', nutrition: { calories_per_serving: 100 } };
const setOnline = (on) => Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => on });
const logs = [foodLog('y1', 'Greek yogurt', 'breakfast', 190)];
const good = () => {
  svc.getLogsForDate.mockImplementation((day) => Promise.resolve(day === TODAY ? logs : []));
  svc.getDailySummary.mockImplementation((day) => Promise.resolve({ data: { totals: day === TODAY ? { calories: 190, protein_grams: 10 } : {} } }));
  goalsService.getDerivedMacros.mockImplementation(() => Promise.resolve({ data: { today: { target_calories: 1650 }, weekly: Array(7).fill({ target_calories: 1650 }) } }));
};
const cut = () => {
  setOnline(false); reach.report(false);
  svc.getLogsForDate.mockImplementation(down); svc.getDailySummary.mockImplementation(down); goalsService.getDerivedMacros.mockImplementation(down);
};
const back = async () => { good(); setOnline(true); await act(async () => { reach.report(true); window.dispatchEvent(new Event('online')); await queue.sendNow(); }); };
const page = () => render(<GeekToastProvider><MemoryRouter><Today /></MemoryRouter></GeekToastProvider>);
/** A cold start: a new page over the same phone. */
const openCold = async () => { cleanup(); openDevice(null); queue.getView(); openDevice('u1'); queue.getView(); page(); };
const keepEgg = (clientId = 'c1', over = {}) => act(() => queue.logOrKeep({
  op: 'addFood', clientId, vars: { food_item: EGG, meal_type: 'lunch', servings: 1, log_date: TODAY, nutrition: EGG.nutrition },
  show: { date: TODAY, mealType: 'lunch', servings: 1, item: EGG }, ...over,
}));
const keepWords = (text = 'a bowl of soup') => act(() => queue.logOrKeep({
  op: 'describe', clientId: 'd1', vars: { text, date: TODAY, hour: 12, mealType: 'lunch' }, show: { date: TODAY, mealType: 'lunch', words: text },
}));
const keepMeal = () => act(() => queue.logOrKeep({
  op: 'logMeal', clientId: 'm1', vars: { mealId: 'meal', date: TODAY, mealType: 'lunch', portion: 1 },
  show: { date: TODAY, mealType: 'lunch', servings: 1, item: { id: 'meal', name: 'Usual lunch', food_items: [{ servings: 1, food_item_id: EGG }, { servings: 1, food_item_id: TOAST }] } },
}));
const sentence = () => screen.findByTestId('calories-sentence');

beforeEach(async () => {
  getMe.mockResolvedValue({ id: 'u1' });
  svc.addFoodToLog.mockImplementation(async (input) => ({ success: true, data: { id: 's1', meal_type: input.meal_type, servings: input.servings } }));
  setOnline(true); reach.report(true); good();
  openDevice('u1');
  page();
  expect(await sentence()).toHaveTextContent('1,460 calories left');
  await waitFor(async () => expect(await savedDay(TODAY)).toBeTruthy());
  cut();
});
afterEach(async () => { cleanup(); openDevice('u1'); await forgetDevice(); vi.clearAllMocks(); });

describe('opened with no signal', () => {
  it('shows the last copy of the day, and says from when', async () => {
    await openCold();
    expect(await sentence()).toHaveTextContent('1,460 calories left');
    expect(screen.getByText('Greek yogurt')).toBeInTheDocument();
    expect(await screen.findByTestId('saved-copy-line')).toHaveTextContent(/Can’t reach FitnessGeek\. Showing your day from \d/);
    expect(screen.queryByTestId('home-load-problem')).toBeNull();
  });

  it('a day it has no copy of is unknown, not empty', async () => {
    await openCold();
    await sentence();
    fireEvent.click(screen.getByRole('button', { name: /previous day/i }));
    expect(await screen.findByTestId('home-load-problem')).toBeInTheDocument();
    expect(screen.getByTestId('meal-total-lunch')).toHaveTextContent('—');
    expect(screen.queryByText('Greek yogurt')).toBeNull();
  });

  it('reads the day again by itself when there is a signal', async () => {
    await openCold();
    await screen.findByTestId('saved-copy-line');
    await back();
    await waitFor(() => expect(screen.queryByTestId('saved-copy-line')).toBeNull());
  });
});

describe('waiting to send', () => {
  it('a food counts: its row, its meal and what is left all agree', async () => {
    await keepEgg();
    const card = screen.getByTestId('meal-card-lunch');
    expect(await within(card).findByText('Egg')).toBeInTheDocument();
    expect(within(card).getByText('Waiting to send')).toBeInTheDocument();
    expect(screen.getByTestId('meal-total-lunch')).toHaveTextContent('72 cal');
    expect(await sentence()).toHaveTextContent('1,388 calories left');
    fireEvent.click(screen.getByTestId('macros-details-toggle'));
    expect(screen.getByTestId('today-details')).toHaveTextContent(/16\s*(g|of|\/)/);
  });

  it('typed words count nothing and are never "0 cal"', async () => {
    await keepWords();
    const card = screen.getByTestId('meal-card-lunch');
    const row = await within(card).findByTestId('food-log-row');
    expect(row).toHaveTextContent('a bowl of soup');
    expect(row).toHaveTextContent('—');
    expect(card).not.toHaveTextContent('0 cal');
    expect(row).toHaveAccessibleName(/calories not known yet/);
    expect(screen.getByTestId('meal-total-lunch')).toHaveTextContent('—');
    expect(await sentence()).toHaveTextContent('1,460 calories left');
    expect(screen.getByTestId('home-hero')).toHaveTextContent('1 not counted yet');
  });

  it('is still there after a cold start, then becomes the real row once', async () => {
    await keepEgg();
    await openCold();
    expect(await screen.findByText('Egg')).toBeInTheDocument();
    logs.push(foodLog('s1', 'Egg', 'lunch', 72));
    try {
      await back();
      await waitFor(() => expect(screen.queryByText('Waiting to send')).toBeNull());
      expect(screen.getAllByText('Egg')).toHaveLength(1);
      expect(svc.addFoodToLog).toHaveBeenCalledTimes(1);
    } finally { logs.pop(); }
  });

  it('its amount and meal can be changed, and that is what is sent', async () => {
    await keepEgg();
    fireEvent.click(await screen.findByRole('button', { name: /Edit Egg/ }));
    const sheet = await screen.findByRole('dialog');
    expect(sheet).toHaveTextContent(/hasn’t been sent yet/i);
    fireEvent.click(within(sheet).getByRole('button', { name: 'Make it 2' }));
    await act(async () => { fireEvent.click(within(sheet).getByRole('button', { name: 'Save' })); });
    expect(await screen.findByRole('button', { name: /Edit Egg, ×2, 144 cal/ }, { timeout: 5000 })).toBeInTheDocument();
    await back();
    await waitFor(() => expect(svc.addFoodToLog).toHaveBeenCalledTimes(1));
    expect(svc.addFoodToLog.mock.calls[0][0].servings).toBe(2);
  });

  it('Remove drops it, so it is never sent; Undo puts it back', async () => {
    // The queue keeps trying on a timer while it waits. With no signal those
    // tries fail; a mock that answered them let a slow run send the egg.
    svc.addFoodToLog.mockImplementation(down);
    await keepEgg();
    const remove = async () => {
      fireEvent.click(await screen.findByRole('button', { name: /Edit Egg/ }));
      await act(async () => { fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Remove' })); });
      await waitFor(() => expect(within(screen.getByTestId('meal-cards')).queryByText('Egg')).toBeNull());
    };
    await remove();
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(within(screen.getByTestId('meal-cards')).getByText('Egg')).toBeInTheDocument());
    await remove();
    // The row leaves the screen before the entry has left the list. If the
    // signal came back in that instant it would go and then be deleted, which
    // is right, but is not what this test is about.
    await waitFor(() => expect(queue.waitingCount()).toBe(0));
    const tries = svc.addFoodToLog.mock.calls.length;
    await back();
    expect(svc.addFoodToLog.mock.calls).toHaveLength(tries);
    expect(svc.deleteFoodLog).not.toHaveBeenCalled();
  });

  it('a saved meal is one lot: said once, moved or removed together on the phone', async () => {
    await keepMeal();
    const group = await screen.findByTestId('meal-log-group');
    expect(within(group).getAllByText(/Waiting to send/)).toHaveLength(1);
    fireEvent.click(within(group).getByTestId('meal-log-more'));
    await act(async () => { fireEvent.click(await screen.findByRole('menuitem', { name: 'Move to dinner' })); });
    expect(await within(screen.getByTestId('meal-card-dinner')).findByText('Toast')).toBeInTheDocument();
    fireEvent.click(within(screen.getByTestId('meal-card-dinner')).getByTestId('meal-log-more'));
    await act(async () => { fireEvent.click(await screen.findByRole('menuitem', { name: 'Remove all 2 foods' })); });
    await waitFor(() => expect(screen.queryByTestId('meal-log-group')).toBeNull());
    expect(queue.waitingCount()).toBe(0);
    expect(svc.moveMealLog).not.toHaveBeenCalled();
    expect(svc.removeMealLog).not.toHaveBeenCalled();
  });
});

describe('one that can never be sent', () => {
  it('leaves the list, says so in plain words, and hands her words back', async () => {
    await keepWords('the thing from the place');
    foodService.describe.mockRejectedValue({ response: { status: 422, data: {} } });
    await back();
    const notice = await screen.findByTestId('not-logged');
    expect(notice).toHaveTextContent('I couldn’t find a food in “the thing from the place”, so nothing was added to lunch.');
    expect(screen.queryByText('Waiting to send')).toBeNull();
    fireEvent.click(within(notice).getByRole('button', { name: 'Say it another way' }));
    expect(await screen.findByRole('dialog', { name: 'Add' })).toHaveTextContent('lunch: the thing from the place');
    expect(screen.queryByTestId('not-logged')).toBeNull();
  });

  it('a food says which one, and OK puts it away for good', async () => {
    await keepEgg();
    svc.addFoodToLog.mockRejectedValue(Object.assign(new Error('Food not found'), { graphQLErrors: [{ message: 'Food not found', extensions: { code: 'NOT_FOUND' } }] }));
    await back();
    const notice = await screen.findByTestId('not-logged');
    expect(notice).toHaveTextContent('Egg couldn’t be added to lunch.');
    await act(async () => { fireEvent.click(within(notice).getByRole('button', { name: 'OK' })); });
    await openCold();
    await sentence();
    expect(screen.queryByTestId('not-logged')).toBeNull();
  });
});

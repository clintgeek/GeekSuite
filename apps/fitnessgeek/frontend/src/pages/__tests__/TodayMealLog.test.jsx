/**
 * A whole logged meal on Today: one action removes or moves every row of it,
 * with an Undo that puts them all back as they were.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { GeekToastProvider } from '@geeksuite/ui';
import { MemoryRouter } from 'react-router-dom';
import { foodLog } from './todayHarness.js';

const TODAY = '2026-10-16';
const part = (id, name, cal, extra = {}) => ({
  ...foodLog(id, name, 'breakfast', cal), meal_log_id: 'm1', notes: 'Added from meal: Usual breakfast', ...extra,
});
const YOGURT = part('log-yogurt', 'Greek yogurt', 190);
const BERRIES = part('log-berries', 'Blueberries', 40);
let LOGS = [];

const removed = (row) => ({
  id: row.id,
  log_date: `${TODAY}T00:00:00.000Z`,
  meal_type: 'breakfast',
  servings: 1,
  notes: row.notes,
  estimated: null,
  meal_log_id: 'm1',
  created_at: '2026-10-16T13:00:00.000Z',
  nutrition: { __typename: 'NutritionData', calories_per_serving: row.nutrition.calories_per_serving, fiber_grams: null },
  food_item_id: { __typename: 'FitnessFood', id: row.food_item_id._id },
});

vi.mock('../../services/fitnessGeekService.js', () => ({
  fitnessGeekService: {
    formatDate: (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`,
    getDailySummary: vi.fn(() => Promise.resolve({ data: { totals: { calories: 230 } } })),
    getGarminDaily: vi.fn(() => Promise.resolve(null)),
    getLogsForDate: vi.fn(),
    deleteFoodLog: vi.fn(() => Promise.resolve({ success: true })),
    restoreLog: vi.fn(),
    removeMealLog: vi.fn(),
    moveMealLog: vi.fn(),
  },
}));
vi.mock('../../services/goalsService.js', () => ({ goalsService: { getDerivedMacros: vi.fn(() => Promise.resolve({ data: {} })) } }));
vi.mock('../../services/weightService.js', () => ({
  weightService: { getWeightStats: vi.fn(() => Promise.resolve(null)), getWeightLogs: vi.fn(() => Promise.resolve({ data: [] })) },
}));
vi.mock('../../services/bpService.js', () => ({ bpService: { getBPLogs: vi.fn(() => Promise.resolve({ data: [] })) } }));
vi.mock('../../services/streakService.js', () => ({ streakService: { getLoginStreak: vi.fn(() => Promise.resolve(null)) } }));
vi.mock('../../services/settingsService.js', () => ({
  settingsService: { getSettings: vi.fn(() => Promise.resolve({ data: {} })), updateSettings: vi.fn(() => Promise.resolve({})) },
}));
vi.mock('../../services/bodyCompService.js', () => ({ bodyCompService: { getSummary: vi.fn(() => Promise.resolve(null)) } }));
vi.mock('../../services/medsService.js', () => ({
  medsService: { list: vi.fn(() => Promise.resolve([])), getLogsByDate: vi.fn(() => Promise.resolve([])), log: vi.fn() },
}));
const logItems = vi.fn();
vi.mock('../../hooks/useFoodLogging.js', () => ({
  useFoodLogging: () => ({ logItems, undoLogs: vi.fn(), describeMeal: vi.fn(), adjustLogCalories: vi.fn(), createFood: vi.fn() }),
}));
vi.mock('../../hooks/useToday.js', () => ({ useToday: () => '2026-10-16', default: () => '2026-10-16' }));
vi.mock('../../components/Dashboard/AIInsightsCard.jsx', () => ({ default: () => null }));
vi.mock('../../components/FoodLog/AddFoodDialog.jsx', () => ({ default: () => null }));
vi.mock('../../components/MyFoods/FoodEditDialog.jsx', () => ({ default: () => null }));
vi.mock('../../components/FoodLog/EditLogDialog.jsx', () => ({
  default: ({ open, log, onRemove }) => (open ? (
    <div role="dialog" aria-label="Edit"><button type="button" onClick={() => onRemove(log.id)}>Remove it</button></div>
  ) : null),
}));

const { fitnessGeekService: svc } = await import('../../services/fitnessGeekService.js');
const { default: Today } = await import('../Today.jsx');

const renderPage = () => render(
  <GeekToastProvider>
    <MemoryRouter initialEntries={['/dashboard']}><Today /></MemoryRouter>
  </GeekToastProvider>
);
const choose = async (item) => {
  fireEvent.click(await screen.findByRole('button', { name: 'More for Usual breakfast in breakfast' }));
  fireEvent.click(screen.getByRole('menuitem', { name: item }));
};
const undo = async () => fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));

beforeEach(() => {
  LOGS = [YOGURT, BERRIES];
  try { window.localStorage.clear(); } catch { /* jsdom */ }
  svc.getLogsForDate.mockImplementation(() => Promise.resolve(LOGS));
  svc.removeMealLog.mockImplementation(async () => { LOGS = []; return [removed(YOGURT), removed(BERRIES)]; });
  svc.restoreLog.mockImplementation(async () => { LOGS = [YOGURT, BERRIES]; });
  svc.moveMealLog.mockResolvedValue([{ id: 'log-yogurt' }, { id: 'log-berries' }]);
});
afterEach(() => { vi.clearAllMocks(); });

describe('removing a whole logged meal', () => {
  it('takes every row in one call, and Undo puts each back exactly', async () => {
    renderPage();
    await choose('Remove all 2 foods');
    expect(await screen.findByText('Removed Usual breakfast')).toBeInTheDocument();
    expect(svc.removeMealLog).toHaveBeenCalledWith('m1');
    expect(svc.deleteFoodLog).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByTestId('food-log-row')).toBeNull());

    await undo();
    expect(await screen.findByText('Undone ✓')).toBeInTheDocument();
    expect(svc.restoreLog.mock.calls).toEqual([YOGURT, BERRIES].map((row) => [{
      _id: row.id,
      food_item_id: row.food_item_id._id,
      log_date: '2026-10-16T00:00:00.000Z',
      meal_type: 'breakfast',
      servings: 1,
      notes: 'Added from meal: Usual breakfast',
      meal_log_id: 'm1',
      created_at: '2026-10-16T13:00:00.000Z',
      nutrition: { calories_per_serving: row.nutrition.calories_per_serving, fiber_grams: null },
    }, []]));
    expect(logItems).not.toHaveBeenCalled();
    expect(await screen.findAllByTestId('food-log-row')).toHaveLength(2);
  });

  it('an Undo that fails says so, and Try again sends the rows again', async () => {
    svc.restoreLog.mockRejectedValueOnce(new Error('offline'));
    renderPage();
    await choose('Remove all 2 foods');
    await undo();
    expect(await screen.findByText(/Couldn’t undo/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Undone ✓')).toBeInTheDocument();
    expect(svc.restoreLog).toHaveBeenCalledTimes(3); // stopped at the first, then both
  });

  it('a removal that fails says so and keeps the rows', async () => {
    svc.removeMealLog.mockRejectedValue(new Error('nope'));
    renderPage();
    await choose('Remove all 2 foods');
    expect(await screen.findByText(/Couldn’t remove that/)).toBeInTheDocument();
    expect(screen.getAllByTestId('food-log-row')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
  });
});

describe('moving a whole logged meal', () => {
  it('to another meal, and Undo moves it back', async () => {
    renderPage();
    await choose('Move to dinner');
    expect(await screen.findByText('Moved to dinner')).toBeInTheDocument();
    expect(svc.moveMealLog).toHaveBeenLastCalledWith('m1', { date: TODAY, mealType: 'dinner' });
    await undo();
    expect(await screen.findByText('Undone ✓')).toBeInTheDocument();
    expect(svc.moveMealLog).toHaveBeenLastCalledWith('m1', { date: TODAY, mealType: 'breakfast' });
  });

  it('to another day, picked in a small dialog, and Undo brings it back', async () => {
    renderPage();
    await choose('Move to another day');
    const dialog = await screen.findByRole('dialog', { name: /Move Usual breakfast/ });
    const move = within(dialog).getByRole('button', { name: 'Move' });
    expect(move).toBeDisabled(); // where it already is
    fireEvent.change(within(dialog).getByLabelText('Day'), { target: { value: '2026-10-15' } });
    fireEvent.click(move);
    expect(await screen.findByText('Moved to Thursday’s breakfast')).toBeInTheDocument();
    expect(svc.moveMealLog).toHaveBeenLastCalledWith('m1', { date: '2026-10-15', mealType: 'breakfast' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await undo();
    await waitFor(() => expect(svc.moveMealLog).toHaveBeenLastCalledWith('m1', { date: TODAY, mealType: 'breakfast' }));
  });
});

describe('one row of a logged meal', () => {
  it('removed by itself, its Undo puts it back into the meal', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /^Edit Blueberries/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Remove it' }));
    await undo();
    expect(await screen.findByText('Undone ✓')).toBeInTheDocument();
    expect(svc.restoreLog).toHaveBeenCalledWith(expect.objectContaining({ _id: 'log-berries', meal_log_id: 'm1' }), []);
    expect(logItems).not.toHaveBeenCalled();
  });
});

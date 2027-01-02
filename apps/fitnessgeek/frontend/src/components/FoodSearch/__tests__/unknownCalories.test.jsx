/**
 * A food found with no calories on file (USDA and Open Food Facts both have
 * some) is not a food with 0 calories: no "0 cal" on its row, and nothing
 * logged until somebody has typed a number.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { GeekToastProvider } from '@geeksuite/ui';

const suggest = vi.fn();
const search = vi.fn();
vi.mock('../../../services/foodService', () => ({
  foodService: { suggest: (...a) => suggest(...a), search: (...a) => search(...a) },
}));

import FoodComposer from '../FoodComposer.jsx';
import FoodResultRow from '../FoodResultRow.jsx';
import { forgetDrafts } from '../composerDraft.js';
import EditLogDialog from '../../FoodLog/EditLogDialog.jsx';
import IngredientPicker from '../../MyFoods/IngredientPicker.jsx';

const CRACKERS = {
  id: 'usda-1',
  name: 'Seed crackers',
  source: 'usda',
  serving: { size: 30, unit: 'g' },
  nutrition: { calories_per_serving: null, nutritionMissing: true, protein_grams: 3, carbs_grams: 0, fat_grams: 0 },
};

beforeEach(() => {
  suggest.mockReset().mockResolvedValue([CRACKERS]);
  search.mockReset().mockResolvedValue([]);
  forgetDrafts();
});
afterEach(() => vi.clearAllMocks());

describe('the row', () => {
  it.each([
    ['nutritionMissing', { nutritionMissing: true }],
    ['a null', { calories_per_serving: null }],
  ])('with %s shows no number', (_, nutrition) => {
    render(<FoodResultRow food={{ ...CRACKERS, nutrition }} />);
    expect(screen.getByTestId('food-row')).not.toHaveTextContent(/\d+ cal|Protein/);
    expect(screen.getByTestId('food-row-subtitle')).toHaveTextContent('calories not listed');
    expect(screen.getByRole('button', { name: 'Add Seed crackers, calories not listed' })).toBeInTheDocument();
  });

  it('a stated 0 is still 0', () => {
    render(<FoodResultRow food={{ ...CRACKERS, name: 'Water', nutrition: { calories_per_serving: 0 } }} />);
    expect(screen.getByTestId('food-row-calories')).toHaveTextContent('0 cal');
  });
});

it('a tap asks for the calories, logs what was typed, and the next tap is one more', async () => {
  const onLogItems = vi.fn().mockResolvedValue({ ok: 1, fail: 0, logIds: ['log-1'], perItem: [['log-1']] });
  const onUpdateLog = vi.fn().mockResolvedValue(true);
  render(<GeekToastProvider><FoodComposer onLogItems={onLogItems} onUpdateLog={onUpdateLog} mealType="lunch" /></GeekToastProvider>, { wrapper: MemoryRouter });
  fireEvent.change(screen.getByLabelText('Tell me what you ate'), { target: { value: 'crackers' } });
  fireEvent.click(await screen.findByRole('button', { name: /^Add Seed crackers/ }));

  const sheet = await screen.findByTestId('serving-sheet');
  const logIt = within(sheet).getByRole('button', { name: 'Log it' });
  expect(sheet).not.toHaveTextContent(/\b0 cal/);
  expect(logIt).toBeDisabled();
  expect(onLogItems).not.toHaveBeenCalled();

  // A label's 139.6 is taken, and rounded like every calorie here.
  fireEvent.change(within(sheet).getByLabelText('Calories per serving'), { target: { value: 'lots' } });
  expect(logIt).toBeDisabled();
  fireEvent.change(within(sheet).getByLabelText('Calories per serving'), { target: { value: '139.6' } });
  fireEvent.click(logIt);
  await waitFor(() => expect(onLogItems).toHaveBeenCalledTimes(1));
  expect(onLogItems.mock.calls[0][0][0].nutrition).toEqual({ calories_per_serving: 140, protein_grams: 3, carbs_grams: 0, fat_grams: 0 });

  const again = await screen.findByRole('button', { name: 'Add another Seed crackers, 140 cal' });
  await waitFor(() => expect(again).not.toHaveAttribute('aria-disabled'));
  fireEvent.click(again);
  await waitFor(() => expect(onUpdateLog).toHaveBeenCalledWith('log-1', { servings: 2 }));
  expect(onLogItems).toHaveBeenCalledTimes(1);
});

it('does not take another entry’s place as 0', async () => {
  const onSave = vi.fn();
  const log = { _id: 'l1', servings: 1, meal_type: 'lunch', log_date: '2026-12-30', food_item_id: { _id: 'f1', name: 'Soup' }, nutrition: { calories_per_serving: 200 } };
  render(<GeekToastProvider><EditLogDialog open log={log} onSave={onSave} onClose={vi.fn()} /></GeekToastProvider>, { wrapper: MemoryRouter });
  fireEvent.click(screen.getByRole('button', { name: 'It was something else' }));
  fireEvent.change(screen.getByLabelText('It was actually…'), { target: { value: 'crackers' } });
  fireEvent.click(await screen.findByRole('button', { name: /^Add Seed crackers/ }));
  expect(await screen.findByText(/doesn’t list its calories/)).toBeInTheDocument();
  expect(onSave).not.toHaveBeenCalled();
});

it('does not go into a recipe as 0', async () => {
  render(<IngredientPicker open onClose={vi.fn()} onPick={vi.fn()} />);
  const row = await screen.findByRole('button', { name: /Seed crackers/ });
  expect(row).toHaveTextContent('calories not listed');
  expect(row).toBeDisabled();
});

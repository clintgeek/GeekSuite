/**
 * Meals somebody else in the household saved: listed under their name after
 * her own, logged the same way, and never edited or removed from here.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { GeekToastProvider } from '@geeksuite/ui';
import { localDateString } from '@geeksuite/utils';

const addMealToLog = vi.fn();
const getMeals = vi.fn();
vi.mock('../../services/fitnessGeekService.js', () => ({
  fitnessGeekService: {
    getMeals: (...a) => getMeals(...a),
    addMealToLog: (...a) => addMealToLog(...a),
    deleteFoodLog: vi.fn(),
    deleteMeal: vi.fn(),
    updateMeal: vi.fn()
  }
}));
vi.mock('../../services/foodService.js', () => ({ foodService: { describe: vi.fn(), create: vi.fn() } }));
vi.mock('../../hooks/useRecentLogs.js', () => ({ forgetRecentLogs: vi.fn() }));

const { default: MyMeals } = await import('../MyMeals.jsx');

const meal = (id, name, shared_by = null) => ({ id, name, meal_type: 'dinner', food_items: [], shared_by });

beforeEach(() => {
  vi.clearAllMocks();
  getMeals.mockResolvedValue([meal('mine', 'Porridge'), meal('c1', 'Taco night', 'Chef'), meal('s1', 'Toast', 'Sam'), meal('c2', 'Soup', 'Chef')]);
  addMealToLog.mockResolvedValue({ success: true, data: { logs: [{ id: 'l1' }] } });
});

const renderPage = () => render(<GeekToastProvider><MyMeals /></GeekToastProvider>);
const names = (list) => within(list).getAllByTestId('saved-meal-row').map((row) => row.querySelector('p').textContent);

describe('My Meals: meals the household shares', () => {
  it('her own first, then one heading for each person', async () => {
    renderPage();
    await screen.findByText('Porridge');
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(['Chef’s meals', 'Sam’s meals']);
    expect(names(screen.getByRole('list', { name: 'Your saved meals' }))).toEqual(['Porridge']);
    expect(names(screen.getByRole('list', { name: 'Chef’s meals' }))).toEqual(['Taco night', 'Soup']);
    expect(names(screen.getByRole('list', { name: 'Sam’s meals' }))).toEqual(['Toast']);
  });

  it('counts only while searching, so the number never sits wrong over her own list', async () => {
    renderPage();
    await screen.findByText('Porridge');
    expect(screen.queryByText('4 meals')).toBeNull();
    fireEvent.change(screen.getByRole('textbox', { name: 'Search meals' }), { target: { value: 'so' } });
    expect(screen.getByText('1 of 4 meals')).toBeInTheDocument();
  });

  it('a shared meal has no Edit and no Delete; her own keeps both', async () => {
    renderPage();
    await screen.findByText('Porridge');
    expect(screen.getAllByRole('button', { name: /^(Edit|Delete) / }).map((b) => b.getAttribute('aria-label'))).toEqual(['Edit Porridge', 'Delete Porridge']);
  });

  it('logs a shared meal, whole or some of it', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Log Taco night, from Chef' }));
    fireEvent.click(screen.getByRole('button', { name: 'Half' }));
    fireEvent.click(screen.getByRole('button', { name: 'Log it' }));
    await waitFor(() => expect(addMealToLog).toHaveBeenCalledWith('c1', localDateString(), 'dinner', 0.5, expect.objectContaining({ clientId: expect.any(String) })));
  });

  it('with none of her own, the shared ones are the page, not the empty state', async () => {
    getMeals.mockResolvedValue([meal('c1', 'Taco night', 'Chef')]);
    renderPage();
    expect(await screen.findByRole('heading', { name: 'Chef’s meals' })).toBeInTheDocument();
    expect(screen.queryByText('No meals saved yet')).toBeNull();
    expect(screen.queryByRole('list', { name: 'Your saved meals' })).toBeNull();
  });

  it('search covers both, and drops a person with nothing that matches', async () => {
    renderPage();
    await screen.findByText('Porridge');
    fireEvent.change(screen.getByRole('textbox', { name: 'Search meals' }), { target: { value: 'so' } });
    expect(screen.getAllByTestId('saved-meal-row')).toHaveLength(1);
    expect(screen.queryByRole('heading', { name: 'Sam’s meals' })).toBeNull();
    expect(screen.queryByRole('list', { name: 'Your saved meals' })).toBeNull();
  });
});

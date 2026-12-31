/**
 * One logging of a saved meal shows as one thing (`meal_log_id`): its rows sit
 * together under a quiet header with a "more" menu. Rows without one, and a
 * lone row, look as they always did.
 */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import MealCards from '../MealCards.jsx';
import { mealRuns } from '../mealGroups.js';

const log = (id, name, extra = {}) => ({
  id, meal_type: 'breakfast', servings: 1, nutrition: { calories_per_serving: 100 }, food_item_id: { id: `f-${id}`, name }, ...extra,
});
const part = (id, name, group = 'm1', notes = 'Added from meal: Usual breakfast') => log(id, name, { meal_log_id: group, notes });

describe('mealRuns', () => {
  it('gathers rows that share a meal_log_id where the first of them sits', () => {
    const runs = mealRuns([part('a', 'Yogurt'), log('x', 'Coffee'), part('b', 'Berries')]);
    expect(runs.map((r) => r.logs.map((l) => l.id))).toEqual([['a', 'b'], ['x']]);
    expect(runs[0]).toMatchObject({ mealLogId: 'm1', mealType: 'breakfast', name: 'Usual breakfast' });
    expect(runs[1].mealLogId).toBeNull();
  });

  it('a lone row of a meal is just a row', () => {
    expect(mealRuns([part('a', 'Yogurt'), log('x', 'Coffee')]).map((r) => r.mealLogId)).toEqual([null, null]);
  });

  it.each([
    ['(Copied) Added from meal: Usual breakfast', 'Usual breakfast'],
    ['Added from meal: Usual breakfast · Adjusted 900 → 400 cal on review', 'Usual breakfast'],
    ['Added from meal: Eggs · toast', 'Eggs · toast'],
  ])('reads the name from %j', (notes, name) => {
    expect(mealRuns([part('a', 'A', 'm', notes), part('b', 'B', 'm', notes)])[0].name).toBe(name);
  });

  it('gives no name unless every row carries the same one', () => {
    const name = (a, b) => mealRuns([part('a', 'A', 'm', a), part('b', 'B', 'm', b)])[0].name;
    expect(name('', '')).toBeNull();
    expect(name('Added from meal: One', '')).toBeNull();
    expect(name('Added from meal: One', 'Added from meal: Two')).toBeNull();
    expect(name(null, 'extra hot')).toBeNull();
  });
});

const mount = (logs, props = {}) => {
  const mealActions = { remove: vi.fn(), move: vi.fn(), pickDay: vi.fn(), busy: false };
  const onEdit = vi.fn();
  render(<MemoryRouter><MealCards logs={logs} date="2026-10-16" onEdit={onEdit} mealActions={mealActions} {...props} /></MemoryRouter>);
  return { mealActions, onEdit };
};

describe('a logged meal on the card', () => {
  it('has the saved meal’s name over its rows, and each row still opens Edit', () => {
    const { onEdit } = mount([part('a', 'Yogurt'), part('b', 'Berries'), log('x', 'Coffee')]);
    const group = screen.getByTestId('meal-log-group');
    expect(group).toHaveTextContent('Usual breakfast');
    expect(within(group).getAllByTestId('food-log-row')).toHaveLength(2);
    expect(screen.getAllByTestId('food-log-row')).toHaveLength(3);
    fireEvent.click(within(group).getByRole('button', { name: /Edit Berries/ }));
    expect(onEdit).toHaveBeenCalledWith(expect.objectContaining({ id: 'b' }));
  });

  it('says "Logged together" when the rows carry no name', () => {
    mount([part('a', 'Yogurt', 'm1', ''), part('b', 'Berries', 'm1', '')]);
    expect(screen.getByTestId('meal-log-group')).toHaveTextContent('Logged together');
  });

  it('draws no group for rows without a meal_log_id', () => {
    mount([log('a', 'Yogurt', { notes: 'Added from meal: Usual breakfast' }), log('b', 'Berries')]);
    expect(screen.queryByTestId('meal-log-group')).toBeNull();
    expect(screen.queryByText('Usual breakfast')).toBeNull();
  });

  it('its menu moves it to another meal or day, or removes all of it', () => {
    const { mealActions } = mount([part('a', 'Yogurt'), part('b', 'Berries')]);
    const open = () => fireEvent.click(screen.getByRole('button', { name: 'More for Usual breakfast in breakfast' }));
    open();
    expect(screen.getAllByRole('menuitem').map((i) => i.textContent)).toEqual([
      'Move to lunch', 'Move to dinner', 'Move to snacks', 'Move to another day', 'Remove all 2 foods',
    ]);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Move to dinner' }));
    expect(mealActions.move).toHaveBeenCalledWith(expect.objectContaining({ mealLogId: 'm1' }), { mealType: 'dinner' });
    open();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Move to another day' }));
    expect(mealActions.pickDay).toHaveBeenCalledWith(expect.objectContaining({ mealLogId: 'm1' }));
    open();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove all 2 foods' }));
    expect(mealActions.remove).toHaveBeenCalledWith(expect.objectContaining({ mealLogId: 'm1' }));
  });

  it('the menu waits while an action is on its way', () => {
    mount([part('a', 'Yogurt'), part('b', 'Berries')], { mealActions: { busy: true } });
    expect(screen.getByRole('button', { name: /More for Usual breakfast/ })).toBeDisabled();
  });
});

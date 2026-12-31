/**
 * Changing servings means "I ate more"; changing the calories may mean "that
 * number was wrong", and then the next one should start from the new number.
 */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import EditLogDialog from '../EditLogDialog.jsx';

vi.mock('../../../services/foodService.js', () => ({ foodService: { getFavorites: vi.fn().mockResolvedValue([]) } }));

// Half of a 333 is 166.5: the total on screen is rounded, the number is not.
const LOG = {
  id: 'l1', servings: 0.5, meal_type: 'lunch', log_date: '2026-10-15T00:00:00.000Z', estimated: true,
  food_item: { name: 'Ramen' }, nutrition: { calories_per_serving: 333, protein_grams: 10, carbs_grams: 30, fat_grams: 9 },
};
const open = (over = {}) => {
  const onSave = vi.fn();
  render(<EditLogDialog open onClose={vi.fn()} onSave={onSave} log={{ ...LOG, ...over }} />);
  return () => {
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    return onSave.mock.calls[0][1];
  };
};
const box = () => screen.queryByRole('checkbox', { name: 'Use this number next time too' });
const set = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe('EditLogDialog: for next time too?', () => {
  it('servings alone send no calories and ask nothing', () => {
    const save = open();
    fireEvent.click(screen.getByRole('button', { name: 'More servings' }));
    set('Servings', '1');
    expect(screen.getByLabelText('Calories')).toHaveValue('333');
    expect(box()).toBeNull();
    const sent = save();
    expect(sent.servings).toBe(1);
    expect(sent).not.toHaveProperty('calories');
    expect(sent).not.toHaveProperty('remember');
  });

  it('typing the total back to what it was is no change', () => {
    const save = open();
    set('Calories', '200');
    set('Calories', '167');
    expect(box()).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'More servings' }));
    expect(save()).toEqual({ servings: 0.75 });
  });

  it('a new total on an estimate is kept, unless she unticks it', () => {
    const save = open();
    set('Calories', '200');
    expect(box()).toBeChecked();
    fireEvent.click(box());
    expect(save()).toMatchObject({ calories: 400 });
    expect(box()).not.toBeChecked();
  });

  it('sends the answer it shows', () => {
    const save = open();
    set('Calories', '200');
    expect(save()).toMatchObject({ calories: 400, remember: true });
  });

  it('a new total on any other food may be a bigger plate, a new per-serving number is not', () => {
    const save = open({ estimated: false });
    set('Calories', '200');
    expect(box()).not.toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'Wrong meal or day, and more' }));
    set('Calories (per serving)', '300');
    expect(box()).toBeChecked();
    expect(save()).toMatchObject({ calories: 300, remember: true });
  });
});

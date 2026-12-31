/** A shared meal in the typed-search list says whose it is, seen and spoken. */
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import FoodResultRow from '../FoodResultRow.jsx';

const meal = { kind: 'meal', type: 'meal', id: 'm', name: 'Taco night', food_count: 3, nutrition: { calories_per_serving: 400 } };

describe('a saved meal row', () => {
  it('somebody else’s', () => {
    render(<FoodResultRow food={{ ...meal, shared_by: 'Chef' }} />);
    expect(screen.getByRole('button', { name: 'Add Taco night, from Chef, 400 cal' })).toBeInTheDocument();
    expect(screen.getByTestId('food-row-subtitle')).toHaveTextContent('From Chef · 3 foods');
  });

  it('her own reads as before', () => {
    render(<FoodResultRow food={meal} />);
    expect(screen.getByRole('button', { name: 'Add Taco night, 400 cal' })).toBeInTheDocument();
    expect(screen.getByTestId('food-row-subtitle')).toHaveTextContent('Saved meal · 3 foods');
  });
});

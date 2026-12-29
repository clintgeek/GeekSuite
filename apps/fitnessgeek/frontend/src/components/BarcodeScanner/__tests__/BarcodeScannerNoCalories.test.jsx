/**
 * A product Open Food Facts knows but has no energy value for must not be
 * logged as 0 calories: the scanner asks for them first.
 */
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('../../../services/fitnessGeekService', () => ({
  fitnessGeekService: { getFoodByBarcode: vi.fn() },
}));

import { fitnessGeekService } from '../../../services/fitnessGeekService';
import BarcodeScanner from '../BarcodeScanner.jsx';

const FOOD = {
  id: 'off_123',
  name: 'Mystery Crackers',
  serving: { size: 30, unit: 'g' },
  nutrition: { calories_per_serving: null, nutritionMissing: true, protein_grams: 3 },
};

const scan = async (user) => {
  await user.type(await screen.findByPlaceholderText('8–14 digits'), '01234567890');
  await user.click(await screen.findByRole('button', { name: /look up barcode/i }));
};

const setup = (food, onBarcodeScanned = vi.fn().mockResolvedValue(true)) => {
  fitnessGeekService.getFoodByBarcode.mockResolvedValue(food);
  const onClose = vi.fn();
  render(<BarcodeScanner open onClose={onClose} onBarcodeScanned={onBarcodeScanned} />);
  return { onBarcodeScanned, onClose, user: userEvent.setup() };
};

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
});

describe('a scanned product with no calories', () => {
  test('is not logged until the calories are typed, then logs what was typed', async () => {
    const { onBarcodeScanned, onClose, user } = setup(FOOD);
    await scan(user);

    expect(await screen.findByText('We found this product, but not its calories')).toBeInTheDocument();
    expect(onBarcodeScanned).not.toHaveBeenCalled();
    const add = screen.getByRole('button', { name: 'Add it' });
    expect(add).toBeDisabled();

    const field = screen.getByLabelText('Calories per serving');
    expect(field).toHaveAttribute('inputmode', 'numeric');
    await user.type(field, '140');
    await user.click(add);

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(onBarcodeScanned).toHaveBeenCalledTimes(1);
    expect(onBarcodeScanned.mock.calls[0][0].nutrition).toEqual({ calories_per_serving: 140, protein_grams: 3 });
  });

  test('can be declined, logging nothing', async () => {
    const { onBarcodeScanned, onClose, user } = setup(FOOD);
    await scan(user);
    await user.click(await screen.findByRole('button', { name: 'Don’t add it' }));
    expect(onClose).toHaveBeenCalled();
    expect(onBarcodeScanned).not.toHaveBeenCalled();
  });

  test('a failed log keeps the typed number on screen', async () => {
    const { onClose, user } = setup(FOOD, vi.fn().mockResolvedValue(false));
    await scan(user);
    await user.type(await screen.findByLabelText('Calories per serving'), '90');
    await user.click(screen.getByRole('button', { name: 'Add it' }));
    expect(await screen.findByText('Couldn’t add that. Try again.')).toBeInTheDocument();
    expect(screen.getByLabelText('Calories per serving')).toHaveValue('90');
    expect(onClose).not.toHaveBeenCalled();
  });

  test('a product that states 0 calories logs straight away', async () => {
    const water = { ...FOOD, name: 'Water', nutrition: { calories_per_serving: 0 } };
    const { onBarcodeScanned, user } = setup(water);
    await scan(user);
    await waitFor(() => expect(onBarcodeScanned).toHaveBeenCalledWith(water));
    expect(screen.queryByTestId('scanner-needs-calories')).not.toBeInTheDocument();
  });
});

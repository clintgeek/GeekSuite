/**
 * Barcode scanning through the meal-slot sheet.
 *
 * Chef: "on the one-tap or barcode scan, the modal should close to show it
 * completed successfully." A scan used to close the scanner the instant a
 * product was *found* — before the log write even started — so a failed
 * write closed silently with nothing to see. These pin the fix: the whole
 * "Add Food" sheet closes only once the write actually succeeds, and a
 * failure leaves everything open with the error visible in the scanner.
 *
 * `FoodComposer` is stubbed — its own barcode-adjacent behaviour (the
 * describe-and-log close) is covered in its own test file. This file drives
 * the real `BarcodeScanner` through its jsdom-camera-less manual-entry path
 * (see BarcodeScanner.test.jsx for why that's the hermetic way in).
 */
import React, { useState } from 'react';
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { GeekToastProvider } from '@geeksuite/ui';

vi.mock('../../FoodSearch', () => ({
  FoodComposer: () => <div data-testid="unified-food-search" />
}));

vi.mock('../../../services/fitnessGeekService', () => ({
  fitnessGeekService: {
    getFoodByBarcode: vi.fn()
  }
}));

vi.mock('../../../services/labelService.js', () => ({
  readLabel: vi.fn(),
  saveLabelFood: vi.fn(),
  markLabelLogged: vi.fn()
}));
vi.mock('../../../utils/labelPhoto.js', () => ({ prepareLabelPhoto: vi.fn() }));

import { fitnessGeekService } from '../../../services/fitnessGeekService';
import { readLabel, saveLabelFood, markLabelLogged } from '../../../services/labelService.js';
import AddFoodDialog from '../AddFoodDialog.jsx';

// A thin harness owning `showBarcodeScanner` the way FoodLog.jsx does, so the
// scanner starts open without going through a click on the (stubbed) box.
const Harness = ({ onLogItems, onUndo, onClose }) => {
  const [showBarcodeScanner, setShowBarcodeScanner] = useState(true);
  return (
    <AddFoodDialog
      open={false}
      onClose={onClose}
      mealType="breakfast"
      onLogItems={onLogItems}
      onUndo={onUndo}
      showBarcodeScanner={showBarcodeScanner}
      onShowBarcodeScanner={setShowBarcodeScanner}
    />
  );
};

const renderHarness = (props = {}) =>
  render(
    <GeekToastProvider>
      <Harness onClose={vi.fn()} {...props} />
    </GeekToastProvider>
  );

const scan = async (user, barcode = '01234567890') => {
  const input = await screen.findByPlaceholderText('8–14 digits');
  await user.type(input, barcode);
  await user.click(await screen.findByRole('button', { name: /look up barcode/i }));
};

beforeEach(() => {
  vi.clearAllMocks();
  // Same fallback BarcodeScanner.test.jsx relies on: no real camera in
  // jsdom, so the component drops straight to manual entry.
  window.BarcodeDetector = class {
    static getSupportedFormats() { return Promise.resolve(['ean_13']); }
    detect() { return Promise.resolve([]); }
  };
});

afterEach(() => {
  delete window.BarcodeDetector;
  localStorage.clear();
});

describe('scanning a barcode from the meal-slot sheet', () => {
  test('a successful log closes the whole sheet and toasts the result, with undo', async () => {
    const food = { id: 'usda_1', name: 'Test Food' };
    fitnessGeekService.getFoodByBarcode.mockResolvedValue(food);
    const onLogItems = vi.fn().mockResolvedValue({ ok: 1, fail: 0, logIds: ['log-1'] });
    const onUndo = vi.fn();
    const onClose = vi.fn();
    const user = userEvent.setup();

    renderHarness({ onLogItems, onUndo, onClose });
    await scan(user);

    await waitFor(() => expect(onLogItems).toHaveBeenCalledWith(
      [{ ...food, servings: 1 }],
      'breakfast'
    ));
    expect(await screen.findByText(/^Added to .* ✓ · Test Food$/)).toBeInTheDocument();
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  test('a failed log keeps the sheet open, with the error visible, and never closes it', async () => {
    const food = { id: 'usda_1', name: 'Test Food' };
    fitnessGeekService.getFoodByBarcode.mockResolvedValue(food);
    const onLogItems = vi.fn().mockResolvedValue({ ok: 0, fail: 1, logIds: [] });
    const onClose = vi.fn();
    const user = userEvent.setup();

    renderHarness({ onLogItems, onClose });
    await scan(user);

    await waitFor(() => expect(onLogItems).toHaveBeenCalled());
    expect(await screen.findByText('Couldn’t add that. Try again.')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    // The scanner itself is still mounted/open — its own "look up" field is
    // still on screen, not swapped for the (stubbed) search box.
    expect(screen.getByPlaceholderText('8–14 digits')).toBeInTheDocument();
  });

  test('a thrown log error keeps the sheet open the same way a reported failure does', async () => {
    const food = { id: 'usda_1', name: 'Test Food' };
    fitnessGeekService.getFoodByBarcode.mockResolvedValue(food);
    const onLogItems = vi.fn().mockRejectedValue(new Error('network down'));
    const onClose = vi.fn();
    const user = userEvent.setup();

    renderHarness({ onLogItems, onClose });
    await scan(user);

    expect(await screen.findByText('Couldn’t add that. Try again.')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('a food read from its label', () => {
  const FOOD = { id: '64b000000000000000000001', name: 'Oat Granola' };
  const addFromLabel = async (user) => {
    fitnessGeekService.getFoodByBarcode.mockResolvedValue(null);
    readLabel.mockResolvedValue({ status: 'read', warnings: [], food: { name: 'Oat Granola', nutrition: { calories_per_serving: 230 } } });
    saveLabelFood.mockResolvedValue({ food: FOOD });
    await scan(user);
    await screen.findByRole('button', { name: 'Photograph the nutrition label' });
    fireEvent.change(screen.getByTestId('scanner-label-input'), { target: { files: [new File(['x'], 'l.jpg')] } });
    const servings = await screen.findByLabelText('How many servings did you have?');
    await user.clear(servings);
    await user.type(servings, '2');
    await user.click(screen.getByRole('button', { name: 'Add it' }));
  };

  test('logs the servings chosen, marks the entry as not an estimate, and closes like any scan', async () => {
    markLabelLogged.mockResolvedValue();
    const onLogItems = vi.fn().mockResolvedValue({ ok: 1, fail: 0, logIds: ['log-1'] });
    const onClose = vi.fn();
    renderHarness({ onLogItems, onUndo: vi.fn(), onClose });
    await addFromLabel(userEvent.setup());
    await waitFor(() => expect(onLogItems).toHaveBeenCalledWith([{ ...FOOD, servings: 2 }], 'breakfast'));
    expect(await screen.findByText(/^Added to .* ✓ · Oat Granola$/)).toBeInTheDocument();
    expect(markLabelLogged).toHaveBeenCalledWith(FOOD.id, ['log-1']);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test('failing to mark it does not undo the log', async () => {
    markLabelLogged.mockRejectedValue(new Error('down'));
    const onClose = vi.fn();
    renderHarness({ onLogItems: vi.fn().mockResolvedValue({ ok: 1, fail: 0, logIds: ['log-1'] }), onClose });
    await addFromLabel(userEvent.setup());
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  test('an ordinary scan marks nothing', async () => {
    fitnessGeekService.getFoodByBarcode.mockResolvedValue({ id: 'usda_1', name: 'Test Food' });
    const onClose = vi.fn();
    renderHarness({ onLogItems: vi.fn().mockResolvedValue({ ok: 1, fail: 0, logIds: ['log-1'] }), onClose });
    await scan(userEvent.setup());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(markLabelLogged).not.toHaveBeenCalled();
  });
});

/** P2: Android's back gesture closes the add sheet instead of leaving the page. */
describe('the back gesture', () => {
  test('closes the open sheet', () => {
    const onClose = vi.fn();
    render(
      <GeekToastProvider>
        <AddFoodDialog open onClose={onClose} mealType="lunch" onLogItems={vi.fn()} />
      </GeekToastProvider>
    );
    expect(window.history.state?.__geekBack?.length).toBeGreaterThan(0);
    window.dispatchEvent(new PopStateEvent('popstate', { state: {} }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test('a back that lands on the sheet\'s own entry (a nested sheet closing) leaves it open', () => {
    const onClose = vi.fn();
    render(
      <GeekToastProvider>
        <AddFoodDialog open onClose={onClose} mealType="lunch" onLogItems={vi.fn()} />
      </GeekToastProvider>
    );
    window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
    expect(onClose).not.toHaveBeenCalled();
  });
});

/**
 * A barcode that finds nothing leads to a photo of the nutrition label: the
 * scanned code is kept, the numbers are checked by the person, and only then
 * is anything saved or logged.
 */
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('../../../services/fitnessGeekService', () => ({ fitnessGeekService: { getFoodByBarcode: vi.fn() } }));
vi.mock('../../../services/labelService.js', () => ({ readLabel: vi.fn(), saveLabelFood: vi.fn() }));
vi.mock('../../../utils/labelPhoto.js', () => ({ prepareLabelPhoto: vi.fn() }));

import { fitnessGeekService } from '../../../services/fitnessGeekService';
import { readLabel, saveLabelFood } from '../../../services/labelService.js';
import { prepareLabelPhoto } from '../../../utils/labelPhoto.js';
import BarcodeScanner from '../BarcodeScanner.jsx';

const CODE = '049000028904';
const PHOTOGRAPH = 'Photograph the nutrition label';
const FOOD = {
  name: 'Oat Granola',
  brand: null,
  serving: { description: '2/3 cup', amount: 55, unit: 'g' },
  servings_per_container: 8,
  nutrition: {
    calories_per_serving: 230, protein_grams: null, carbs_grams: 37, fat_grams: 8,
    fiber_grams: 4, sugar_grams: 12, saturated_fat_grams: 1, sodium_mg: 160,
  },
};
const SAVED = { id: '64b000000000000000000001', name: 'Oat Granola' };
const WARNING = { code: 'CALORIES_MISMATCH', message: 'The calories don’t quite match.' };

const setup = (props = {}) => {
  const onClose = vi.fn();
  const onBarcodeScanned = vi.fn().mockResolvedValue(true);
  render(<BarcodeScanner open onClose={onClose} onBarcodeScanned={onBarcodeScanned} {...props} />);
  return { user: userEvent.setup(), onClose, onBarcodeScanned: props.onBarcodeScanned || onBarcodeScanned };
};
const scan = async (user, code = CODE) => {
  await user.type(await screen.findByPlaceholderText('8–14 digits'), code);
  await user.click(screen.getByRole('button', { name: /look up barcode/i }));
};
const photograph = () => fireEvent.change(screen.getByTestId('scanner-label-input'), {
  target: { files: [new File(['x'], 'label.jpg', { type: 'image/jpeg' })] },
});
const toForm = async (user) => {
  await scan(user);
  await screen.findByRole('button', { name: PHOTOGRAPH });
  photograph();
  await screen.findByTestId('label-form');
};
const addIt = () => screen.getByRole('button', { name: 'Add it' });

beforeEach(() => {
  localStorage.clear();
  vi.resetAllMocks();
  fitnessGeekService.getFoodByBarcode.mockResolvedValue(null);
  prepareLabelPhoto.mockResolvedValue(new Blob(['small']));
  readLabel.mockResolvedValue({ status: 'read', food: FOOD, warnings: [] });
  saveLabelFood.mockResolvedValue({ food: SAVED });
});

describe('when a barcode finds nothing', () => {
  test('offers the label photo, on an input of its own', async () => {
    const { user } = setup();
    await scan(user);
    const clicked = vi.spyOn(screen.getByTestId('scanner-label-input'), 'click');
    await user.click(await screen.findByRole('button', { name: PHOTOGRAPH }));
    expect(clicked).toHaveBeenCalled();
    expect(screen.getByTestId('scanner-label-input')).toHaveAttribute('capture', 'environment');
    expect(screen.getByText(CODE)).toBeInTheDocument();
  });

  test('a lookup that failed is not a miss: no label photo is asked for', async () => {
    fitnessGeekService.getFoodByBarcode.mockRejectedValue(new Error('boom'));
    const { user } = setup();
    await scan(user);
    expect(await screen.findByText('Couldn’t look up that barcode. Try again, or type the food.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: PHOTOGRAPH })).not.toBeInTheDocument();
  });

  test('"Scan another" starts over; "Type the food" goes back to the search box', async () => {
    const { user, onClose } = setup();
    await scan(user);
    await user.click(await screen.findByRole('button', { name: 'Scan another' }));
    expect(screen.getByPlaceholderText('8–14 digits')).toHaveValue('');
    await scan(user);
    await user.click(await screen.findByRole('button', { name: 'Type the food' }));
    expect(onClose).toHaveBeenCalled();
  });

  test('the 13 digits typed off a pack are looked up as the 12 a camera reads', async () => {
    const { user } = setup();
    await scan(user, `0${CODE}`);
    await waitFor(() => expect(fitnessGeekService.getFoodByBarcode).toHaveBeenCalledWith(CODE));
  });
});

describe('reading the label', () => {
  test('Cancel stops the request and goes back, with the code still there', async () => {
    readLabel.mockReturnValue(new Promise(() => {}));
    const { user } = setup();
    await scan(user);
    await screen.findByRole('button', { name: PHOTOGRAPH });
    photograph();
    expect(await screen.findByText('Reading the label…')).toBeInTheDocument();
    await waitFor(() => expect(readLabel).toHaveBeenCalled());
    const { signal, barcode } = readLabel.mock.calls[0][1];
    expect(barcode).toBe(CODE);
    // The dialog's own Cancel is in its footer; this is the one beside the spinner.
    await user.click(screen.getAllByRole('button', { name: 'Cancel' })[0]);
    expect(signal.aborted).toBe(true);
    expect(await screen.findByText(CODE)).toBeInTheDocument();
  });

  test('a photo that could not be read asks for another photo', async () => {
    readLabel.mockResolvedValue({ status: 'unreadable', food: null, warnings: [], message: 'No label there.' });
    const { user } = setup();
    await scan(user);
    await screen.findByRole('button', { name: PHOTOGRAPH });
    photograph();
    expect(await screen.findByText('No label there.')).toBeInTheDocument();
    const clicked = vi.spyOn(screen.getByTestId('scanner-label-input'), 'click');
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(clicked).toHaveBeenCalled();
    expect(readLabel).toHaveBeenCalledTimes(1);
  });

  test('a reader that is down is sent the same photo again', async () => {
    readLabel.mockResolvedValueOnce({ status: 'failed', food: null, warnings: [], message: 'Not answering.' });
    const { user } = setup();
    await scan(user);
    await screen.findByRole('button', { name: PHOTOGRAPH });
    photograph();
    expect(await screen.findByText('Not answering.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByTestId('label-form')).toBeInTheDocument();
    expect(readLabel).toHaveBeenCalledTimes(2);
  });

  test('a photo too big to send says so and is not sent', async () => {
    prepareLabelPhoto.mockRejectedValue(Object.assign(new Error('x'), { plain: 'Too big to send.' }));
    const { user } = setup();
    await scan(user);
    await screen.findByRole('button', { name: PHOTOGRAPH });
    photograph();
    expect(await screen.findByText('Too big to send.')).toBeInTheDocument();
    expect(readLabel).not.toHaveBeenCalled();
  });

  test('"Type it instead" opens the same form, empty, and keeps the barcode', async () => {
    readLabel.mockResolvedValue({ status: 'failed', food: null, warnings: [], message: 'Not answering.' });
    const { user } = setup();
    await scan(user);
    await screen.findByRole('button', { name: PHOTOGRAPH });
    photograph();
    await user.click(await screen.findByRole('button', { name: 'Type it instead' }));
    expect(screen.queryByText(/Couldn’t read this/)).not.toBeInTheDocument();
    await user.type(screen.getByLabelText('Name'), 'Crackers');
    await user.type(screen.getByLabelText('Calories in one serving'), '140');
    await user.click(addIt());
    await waitFor(() => expect(saveLabelFood).toHaveBeenCalledWith(expect.objectContaining({
      barcode: CODE, name: 'Crackers', serving: { description: null, amount: null, unit: null },
    })));
  });
});

describe('checking and adding it', () => {
  test('an unread number is empty and marked, and is saved as unknown, not 0', async () => {
    const { user, onBarcodeScanned, onClose } = setup();
    await toForm(user);
    expect(screen.getByLabelText('Protein')).toHaveValue('');
    expect(screen.getAllByText('Couldn’t read this')).toHaveLength(1);
    expect(screen.getByText('The label says 2/3 cup')).toBeInTheDocument();
    expect(saveLabelFood).not.toHaveBeenCalled();

    await user.click(addIt());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(saveLabelFood).toHaveBeenCalledWith({
      barcode: CODE,
      name: 'Oat Granola',
      serving: { description: '2/3 cup', amount: 55, unit: 'g' },
      nutrition: { calories_per_serving: 230, protein_grams: null, carbs_grams: 37, fat_grams: 8, fiber_grams: 4, sugar_grams: 12, sodium_mg: 160 },
    });
    expect(onBarcodeScanned).toHaveBeenCalledWith(SAVED, { servings: 1, exact: true });
  });

  test('corrections and the number of servings go through', async () => {
    const { user, onBarcodeScanned } = setup();
    await toForm(user);
    await user.type(screen.getByLabelText('Protein'), '3,5');
    const servings = screen.getByLabelText('How many servings did you have?');
    await user.clear(servings);
    await user.type(servings, '1.5');
    expect(screen.getByText('345 calories in all')).toBeInTheDocument();
    await user.click(addIt());
    await waitFor(() => expect(onBarcodeScanned).toHaveBeenCalledWith(SAVED, { servings: 1.5, exact: true }));
    expect(saveLabelFood.mock.calls[0][0].nutrition.protein_grams).toBe(3.5);
  });

  test('no calories, no name or no servings: nothing to add yet', async () => {
    readLabel.mockResolvedValue({ status: 'read', warnings: [], food: { ...FOOD, name: null, nutrition: { ...FOOD.nutrition, calories_per_serving: null } } });
    const { user } = setup();
    await toForm(user);
    expect(addIt()).toBeDisabled();
    await user.type(screen.getByLabelText('Name'), 'Granola');
    expect(addIt()).toBeDisabled();
    await user.type(screen.getByLabelText('Calories in one serving'), '0');
    expect(addIt()).toBeEnabled();
    await user.clear(screen.getByLabelText('Name'));
    expect(addIt()).toBeDisabled();
    await user.type(screen.getByLabelText('Name'), 'Granola');
    expect(addIt()).toBeEnabled();
    await user.clear(screen.getByLabelText('How many servings did you have?'));
    expect(addIt()).toBeDisabled();
  });

  test('a warning is shown until one of its numbers is changed', async () => {
    readLabel.mockResolvedValue({ status: 'read', food: FOOD, warnings: [WARNING] });
    const { user } = setup();
    await toForm(user);
    expect(screen.getByText(WARNING.message)).toBeInTheDocument();
    await user.type(screen.getByLabelText('Name'), '!');
    expect(screen.getByText(WARNING.message)).toBeInTheDocument();
    await user.type(screen.getByLabelText('Protein'), '3');
    expect(screen.queryByText(WARNING.message)).not.toBeInTheDocument();
  });

  test('fiber, sugars and sodium are behind "More", closed', async () => {
    const { user } = setup();
    await toForm(user);
    expect(screen.queryByLabelText('Sodium')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'More' }));
    expect(screen.getByLabelText('Sodium')).toHaveValue('160');
    expect(screen.getByText(/Saturated fat: 1 g/)).toBeInTheDocument();
  });

  test('a log that fails keeps the form, and trying again does not save the food twice', async () => {
    const onBarcodeScanned = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const { user, onClose } = setup({ onBarcodeScanned });
    await toForm(user);
    await user.click(addIt());
    expect(await screen.findByText(/The food is saved, but it didn’t get added/)).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    await user.click(addIt());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(saveLabelFood).toHaveBeenCalledTimes(1);
  });

  test('a barcode already taken: use that food', async () => {
    const other = { id: 'f9', name: 'Granola Bites' };
    saveLabelFood.mockResolvedValue({ taken: { message: 'Already saved as Granola Bites.', food: other } });
    const { user, onBarcodeScanned } = setup();
    await toForm(user);
    await user.click(addIt());
    expect(await screen.findByText('Already saved as Granola Bites.')).toBeInTheDocument();
    expect(onBarcodeScanned).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Use Granola Bites' }));
    await waitFor(() => expect(onBarcodeScanned).toHaveBeenCalledWith(other, { servings: 1 }));
  });

  test('a barcode already taken: save this one without it', async () => {
    saveLabelFood.mockResolvedValueOnce({ taken: { message: 'Taken.', food: null } });
    const { user, onBarcodeScanned } = setup();
    await toForm(user);
    await user.click(addIt());
    await user.click(await screen.findByRole('button', { name: 'Save mine without the barcode' }));
    await waitFor(() => expect(onBarcodeScanned).toHaveBeenCalledWith(SAVED, { servings: 1, exact: true }));
    expect(saveLabelFood.mock.calls[1][0]).not.toHaveProperty('barcode');
  });
});

describe('a product found without its calories', () => {
  test('offers the label too, and keeps the name the barcode gave', async () => {
    fitnessGeekService.getFoodByBarcode.mockResolvedValue({
      id: 'off_1', name: 'Mystery Crackers', brand: 'Acme', nutrition: { calories_per_serving: null },
    });
    readLabel.mockResolvedValue({ status: 'read', warnings: [], food: { ...FOOD, name: null } });
    const { user } = setup();
    await scan(user);
    expect(await screen.findByTestId('scanner-needs-calories')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: PHOTOGRAPH })).toBeInTheDocument();
    photograph();
    await screen.findByTestId('label-form');
    expect(screen.getByLabelText('Name')).toHaveValue('Mystery Crackers');
    await user.click(addIt());
    await waitFor(() => expect(saveLabelFood).toHaveBeenCalledWith(expect.objectContaining({ barcode: CODE, brand: 'Acme' })));
  });
});

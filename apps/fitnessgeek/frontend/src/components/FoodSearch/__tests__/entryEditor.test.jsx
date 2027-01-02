/**
 * The one entry editor, from both places it opens: a row on Today, and
 * "Change" on what was just added. "It was something else" has to leave the
 * day as it was when it fails, and one Undo has to put back the entry itself.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { GeekToastProvider } from '@geeksuite/ui';

const calls = [];
const api = {};
const track = (name, result) => { api[name] = vi.fn(async (...args) => { calls.push(name); return typeof result === 'function' ? result(...args) : result; }); };
vi.mock('../../../services/fitnessGeekService.js', () => ({ fitnessGeekService: new Proxy({}, { get: (_, name) => (...a) => api[name](...a) }) }));
vi.mock('../../../services/foodService.js', () => ({ foodService: new Proxy({}, { get: (_, name) => (...a) => api[name](...a) }) }));

const { default: MealCards } = await import('../../Home/MealCards.jsx');
const { default: EditLogDialog } = await import('../../FoodLog/EditLogDialog.jsx');
const { useJustAdded } = await import('../useJustAdded.jsx');
const { useLogEditing } = await import('../../Home/useLogEditing.jsx');
const { onEstimateReviewed } = await import('../estimateReview.js');

const DAY = '2026-10-14';
const OLD = { _id: 'old', food_item_id: 'f1', notes: 'hers', created_at: 'then' };
const LOGS = [{ id: 'soup', servings: 2, meal_type: 'lunch', log_date: `${DAY}T00:00:00.000Z`, nutrition: { calories_per_serving: 110 }, food_item_id: { id: 'f1', name: 'Chicken soup' } }];
const STRIP = {
  mealType: 'lunch', date: DAY,
  items: [
    { logId: 'soup', foodId: 'f1', name: 'Chicken soup', calories: 220, nutrition: { calories_per_serving: 110 }, servings: 2, mealType: 'lunch', date: DAY },
    { logId: 'crk', name: 'Crackers', calories: 130, nutrition: { calories_per_serving: 130 }, servings: 1, mealType: 'lunch', date: DAY },
  ],
};
let strip = null;
const reload = vi.fn();
const undoLogs = vi.fn(async (ids) => ({ deleted: ids, failed: [] }));

function Page() {
  strip = useJustAdded({ undoLogs });
  const editing = useLogEditing({ logs: LOGS, day: DAY, today: DAY, reloadFood: reload, logItems: vi.fn(), onRemoved: strip.forget });
  return (
    <>
      <MealCards logs={LOGS} date={DAY} onAdd={vi.fn()} onEdit={editing.openEdit} justAdded={strip} />
      {/* The props Today passes. */}
      {editing.editingLog && (
        <EditLogDialog open onClose={editing.closeEdit} onSave={editing.saveEdit} onRemove={editing.removeFromEdit} log={editing.editingLog} loading={editing.updating} />
      )}
    </>
  );
}

beforeEach(() => {
  calls.length = 0;
  track('getFavorites', []);
  track('suggest', []);
  track('search', []);
  track('updateFoodLog', { success: true });
  track('deleteFoodLog', { success: true });
  track('describe', { logged: [{ logId: 'tom', name: 'Tomato soup', calories: 180, loggedServings: 1, mealType: 'dinner', nutrition: { calories_per_serving: 180 }, estimated: true }], skipped: [] });
  track('addFoodToLog', { data: { id: 'pick' } });
  track('addMealToLog', { data: { logs: [{ id: 'm1', servings: 1, nutrition: { calories_per_serving: 90 }, food_item_id: { name: 'Bun' } }, { id: 'm2', servings: 2, nutrition: { calories_per_serving: 50 }, food_item_id: { name: 'Patty' } }] } });
  track('replaceLog', OLD);
  track('restoreLog');
  reload.mockClear();
});
// The page's own reload, as useFoodLogging registers it.
onEstimateReviewed({ refresh: reload });

const start = async (from) => {
  render(<GeekToastProvider><MemoryRouter><Page /></MemoryRouter></GeekToastProvider>);
  if (from === 'strip') {
    await act(async () => { strip.show(STRIP); });
    fireEvent.click(screen.getByRole('button', { name: 'Change Chicken soup' }));
  } else {
    fireEvent.click(screen.getByRole('button', { name: /^Edit Chicken soup/ }));
  }
  return within(await screen.findByRole('dialog'));
};
const somethingElse = (dialog, words) => {
  fireEvent.click(dialog.getByRole('button', { name: 'It was something else' }));
  fireEvent.change(dialog.getByLabelText('It was actually…'), { target: { value: words } });
};
const insteadButton = (dialog) => dialog.getByRole('button', { name: 'Log this instead' });
const stripRows = () => within(screen.getByTestId('just-added')).getAllByTestId('entry-row').map((r) => r.textContent);

describe.each(['strip', 'row'])('opened from the %s', (from) => {
  it('something else: new one first, then it takes the place; one Undo puts the old one back', async () => {
    const dialog = await start(from);
    somethingElse(dialog, 'tomato soup');
    fireEvent.click(insteadButton(dialog));

    const undo = await screen.findByRole('button', { name: 'Undo', hidden: true }).then(() => screen.getByText('Changed to Tomato soup'));
    expect(undo).toBeInTheDocument();
    expect(api.describe).toHaveBeenCalledWith('tomato soup', expect.objectContaining({ mealType: 'lunch', date: DAY }));
    expect(api.replaceLog).toHaveBeenCalledWith('soup', ['tom']);
    expect(calls.filter((c) => ['describe', 'replaceLog', 'deleteFoodLog'].includes(c))).toEqual(['describe', 'replaceLog']);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(reload).toHaveBeenCalled();

    const toast = screen.getByText('Changed to Tomato soup').closest('[role="alert"], .MuiSnackbar-root, .MuiPaper-root');
    fireEvent.click(within(toast).getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(api.restoreLog).toHaveBeenCalledWith(OLD, ['tom']));
    expect(await screen.findByText('Undone ✓')).toBeInTheDocument();
  });

  it('a refused swap takes the new one out again, says so, and the words are a new press', async () => {
    api.replaceLog.mockRejectedValueOnce(Object.assign(new Error('no'), { response: { status: 500 } }));
    const dialog = await start(from);
    somethingElse(dialog, 'tomato soup');
    fireEvent.click(insteadButton(dialog));
    expect(await dialog.findByRole('alert')).toBeInTheDocument();
    expect(api.deleteFoodLog).toHaveBeenCalledWith('tom');
    expect(dialog.getByLabelText('It was actually…')).toHaveValue('tomato soup');
    fireEvent.click(insteadButton(dialog));
    await waitFor(() => expect(api.describe).toHaveBeenCalledTimes(2));
    expect(api.describe.mock.calls[0][1].idempotencyKey).not.toBe(api.describe.mock.calls[1][1].idempotencyKey);
  });

  it('no answer to the swap: it may have happened, so nothing is deleted', async () => {
    api.replaceLog.mockRejectedValueOnce(new Error('timeout'));
    const dialog = await start(from);
    somethingElse(dialog, 'tomato soup');
    fireEvent.click(insteadButton(dialog));
    expect(await dialog.findByRole('alert')).toHaveTextContent('the old one may still be there');
    expect(api.deleteFoodLog).not.toHaveBeenCalled();
  });

  it('words with no food in them change nothing', async () => {
    api.describe.mockResolvedValueOnce({ logged: [], skipped: [] });
    const dialog = await start(from);
    somethingElse(dialog, 'hmm');
    fireEvent.click(insteadButton(dialog));
    expect(await dialog.findByRole('alert')).toBeInTheDocument();
    expect(api.replaceLog).not.toHaveBeenCalled();
  });

  it('a food tapped in the list takes the place too', async () => {
    api.suggest.mockResolvedValue([{ id: 'f9', name: 'Bisque', nutrition: { calories_per_serving: 300 } }]);
    const dialog = await start(from);
    somethingElse(dialog, 'bisque');
    fireEvent.click(await dialog.findByRole('button', { name: /^Add Bisque|Bisque/ }));
    await waitFor(() => expect(api.replaceLog).toHaveBeenCalledWith('soup', ['pick']));
    expect(api.addFoodToLog).toHaveBeenCalledWith(expect.objectContaining({ meal_type: 'lunch', log_date: DAY, servings: 1 }), { clientId: expect.any(String) });
    expect(api.describe).not.toHaveBeenCalled();
  });

  it('a new number is saved to that entry', async () => {
    const dialog = await start(from);
    fireEvent.change(dialog.getByLabelText('Calories'), { target: { value: '300' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.updateFoodLog).toHaveBeenCalledWith('soup', { calories: 150 }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(reload).toHaveBeenCalled();
  });
});

describe('Remove, when the answer to it was lost', () => {
  const remove = async () => {
    const dialog = await start('row');
    await act(async () => { fireEvent.click(dialog.getByRole('button', { name: 'Remove Chicken soup' })); });
  };

  it('a food that is already gone is removed', async () => {
    api.deleteFoodLog.mockRejectedValue(new Error('Food log not found'));
    await remove();
    expect(await screen.findByText('Removed Chicken soup')).toBeInTheDocument();
    expect(screen.queryByText(/Couldn’t remove|not found/)).toBeNull();
    expect(reload).toHaveBeenCalled();
  });

  it('any other failure says so, and the day is read again to show which it was', async () => {
    api.deleteFoodLog.mockRejectedValue(Object.assign(new Error('timed out'), { name: 'TimeoutError' }));
    await remove();
    expect(await screen.findByText('That took too long. Try again.')).toBeInTheDocument();
    expect(screen.queryByText('Removed Chicken soup')).toBeNull();
    expect(reload).toHaveBeenCalled();
  });
});

describe('a tapped food or meal whose answer was lost', () => {
  it.each([
    ['food', 'addFoodToLog', { id: 'f9', name: 'Bisque', nutrition: { calories_per_serving: 300 } }],
    ['saved meal', 'addMealToLog', { kind: 'meal', id: 'b9', name: 'Bisque night', nutrition: { calories_per_serving: 190 } }],
  ])('%s: tapped again it goes under the same id, and after a swap under a new one', async (_, call, hit) => {
    api.suggest.mockResolvedValue([hit, { id: 'f8', name: 'Bisque lite', nutrition: { calories_per_serving: 100 } }]);
    const ids = (name) => api[name].mock.calls.map((c) => c[name === 'addMealToLog' ? 4 : 1]?.clientId);
    api[call].mockRejectedValueOnce(Object.assign(new Error('timed out'), { timeout: true }));
    const dialog = await start('row');
    somethingElse(dialog, 'bisque');
    const pick = async (name) => fireEvent.click(await dialog.findByRole('button', { name }));
    await pick(new RegExp(`${hit.name}(?! lite)`));
    expect(await dialog.findByRole('alert')).toBeInTheDocument();
    // The swap is refused, so what was added is out again: that id is used up.
    api.replaceLog.mockRejectedValueOnce(Object.assign(new Error('no'), { response: { status: 500 } }));
    await pick(new RegExp(`${hit.name}(?! lite)`));
    await waitFor(() => expect(api.deleteFoodLog).toHaveBeenCalled());
    await waitFor(() => expect(dialog.getByRole('alert')).toBeInTheDocument());
    await pick(new RegExp(`${hit.name}(?! lite)`));
    await waitFor(() => expect(ids(call)).toHaveLength(3));
    const [first, second, third] = ids(call);
    expect(first).toBeTruthy();
    expect(second).toBe(first);
    expect(third).not.toBe(first);
  });
});

describe('the strip keeps up', () => {
  it('with a swap, in place, and with its Undo', async () => {
    const dialog = await start('strip');
    somethingElse(dialog, 'tomato soup');
    fireEvent.click(insteadButton(dialog));
    await waitFor(() => expect(stripRows()).toEqual(['Tomato soupabout 180 calChange', 'Crackers130 calChange']));
    const toast = screen.getByText('Changed to Tomato soup').closest('.MuiSnackbar-root, .MuiPaper-root');
    fireEvent.click(within(toast).getByRole('button', { name: 'Undo', hidden: true }));
    await waitFor(() => expect(stripRows()).toEqual(['Chicken soup ×2220 calChange', 'Crackers130 calChange']));
  });

  it('with a saved meal, which is several entries', async () => {
    api.suggest.mockResolvedValue([{ kind: 'meal', id: 'burger', name: 'Burger night', nutrition: { calories_per_serving: 190 } }]);
    const dialog = await start('strip');
    somethingElse(dialog, 'burger');
    fireEvent.click(await dialog.findByRole('button', { name: /Burger night/ }));
    await waitFor(() => expect(api.replaceLog).toHaveBeenCalledWith('soup', ['m1', 'm2']));
    expect(stripRows()).toEqual(['Bun90 calChange', 'Patty ×2100 calChange', 'Crackers130 calChange']);
  });

  it('with servings, and a move to another meal', async () => {
    const dialog = await start('strip');
    fireEvent.change(dialog.getByLabelText('Servings'), { target: { value: '3' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(stripRows()[0]).toBe('Chicken soup ×3330 calChange'));
    expect(api.updateFoodLog).toHaveBeenCalledWith('soup', { servings: 3 });
  });

  it('offers no note it has not read', async () => {
    const dialog = await start('strip');
    fireEvent.click(dialog.getByRole('button', { name: 'Wrong meal or day, and more' }));
    expect(dialog.getByLabelText('Day')).toBeInTheDocument();
    expect(dialog.queryByLabelText('Notes (optional)')).toBeNull();
    fireEvent.click(dialog.getByRole('button', { name: 'Remove Chicken soup' }));
    await waitFor(() => expect(undoLogs).toHaveBeenCalledWith(['soup']));
    await waitFor(() => expect(stripRows()).toEqual(['Crackers130 calChange']));
  });
});

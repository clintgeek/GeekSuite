/**
 * Long catalog names must not push everything else off a phone: one line with
 * an ellipsis in a chip, two lines at most in a row. The whole name stays in
 * the page for a screen reader, and in `title`.
 */
import { describe, it, expect, vi } from 'vitest';
import { render as rtlRender, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const render = (ui) => rtlRender(ui, { wrapper: MemoryRouter });

const LONG = 'Breaded Southern Fried Chicken Breast';
const SOUPS = 'Slow Simmered Homestyle Chicken Noodle Soup';
const logs = ['2026-09-26', '2026-09-24'].flatMap((day) => [
  ['chicken', LONG, 2],
  ['soup', SOUPS, 1],
].map(([id, name, servings]) => ({
  id: `${id}-${day}`, meal_type: 'lunch', servings, log_date: `${day}T00:00:00.000Z`,
  nutrition: { calories_per_serving: 100 }, food_item_id: { id, name },
})));

vi.mock('../../../hooks/useRecentLogs.js', () => ({ useRecentLogs: () => ({ logs, meals: [], loading: false }) }));
vi.mock('../useFavoriteFoods.js', () => ({ useFavoriteFoods: () => [] }));
vi.mock('../useHouseholdMeals.js', () => ({ useHouseholdMeals: () => [{ userId: 'u2', name: 'Sarah', calories: 500, foods: [LONG, SOUPS] }] }));
vi.mock('../../../hooks/useToday.js', () => ({ useToday: () => '2026-09-27' }));

const { default: QuickPicks } = await import('../QuickPicks.jsx');
const { default: EntryList } = await import('../EntryList.jsx');

const picks = (props = {}) => render(<QuickPicks date="2026-09-27" mealType="lunch" onPick={vi.fn()} {...props} />);

describe('long names on the add sheet', () => {
  it('a chip is one line with an ellipsis, and its amount is never what gets cut', () => {
    picks();
    const chip = screen.getByRole('button', { name: `Add ${LONG} ×2 to lunch again` });
    const name = screen.getByTitle(LONG);
    expect(chip).toContainElement(name);
    expect(name).toHaveStyle({ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' });
    expect(chip).toHaveTextContent(`${LONG} ×2`);
    // The amount is outside the part that is cut.
    expect(name.textContent).toBe(LONG);
  });

  it('a long chip takes half a row at most, so two can share one', () => {
    picks();
    const wrapper = screen.getByRole('button', { name: `Add ${SOUPS} to lunch again` }).parentElement;
    expect(wrapper).toHaveStyle({ maxWidth: 'calc(50% - 4px)' });
  });

  it('once added it has the whole row, for "Make it 2" beside it', () => {
    picks({ added: { 'quick:id:soup': { logIds: ['1'], servings: 1 } }, onMore: vi.fn() });
    const wrapper = screen.getByRole('button', { name: `Add another ${SOUPS} to lunch` }).parentElement;
    expect(wrapper).toHaveStyle({ maxWidth: '100%' });
    expect(wrapper.firstChild).toHaveTextContent(`${SOUPS} · Added`);
  });

  it('the foods under a "Same as" row stop at two lines', () => {
    picks();
    for (const row of [screen.getByTestId('same-as-household'), screen.getByTestId('same-as-yesterday')]) {
      const list = row.querySelector('[title]');
      expect(list.title).toContain(LONG);
      expect(list.title).toContain(SOUPS);
      expect(list).toHaveStyle({ display: '-webkit-box', overflow: 'hidden' });
      expect(list).toHaveStyle('-webkit-line-clamp: 2');
    }
  });

  it('a just-added entry stops at two lines', () => {
    render(<EntryList items={[{ logId: 'a', name: SOUPS, calories: 100, servings: 1 }]} />);
    const name = screen.getByText(SOUPS);
    expect(name).toHaveAttribute('title', SOUPS);
    expect(name).toHaveStyle('-webkit-line-clamp: 2');
  });
});

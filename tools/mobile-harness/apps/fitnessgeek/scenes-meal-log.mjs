// A whole logged meal on Today: the rows of one logging of a saved meal under
// its name, the "more" menu, the move dialog, and a removal with Undo. Every
// scene loads the page with its own day, so none leans on another.
import { OPS, FOOD_LOGS } from './fixtures.mjs';
import { must, withPageOps } from './helpers.mjs';

const NAME = 'Usual breakfast';
// Breakfast's two rows logged as one saved meal; two of dinner's with no name.
const together = (row) => {
  if (row.meal_type === 'breakfast') return { ...row, meal_log_id: 'ml-1', notes: `Added from meal: ${NAME}` };
  if (row.meal_type === 'dinner') return { ...row, meal_log_id: 'ml-2', notes: '' };
  return row;
};

function day() {
  let removed = false;
  const rows = () => FOOD_LOGS.map(together).filter((row) => !(removed && row.meal_log_id === 'ml-1'));
  return {
    GetFoodLogs: (vars = {}) => (vars.startDate ? OPS.GetFoodLogs(vars) : { foodLogs: rows() }),
    RemoveMealLog: () => {
      const gone = rows().filter((row) => row.meal_log_id === 'ml-1');
      removed = true;
      return { removeMealLog: gone.map((row) => ({ ...row, estimated: null, created_at: row.log_date })) };
    },
  };
}

const scene = (name, fn) => ({
  name,
  setup: (page, h) => withPageOps(page, { ...OPS, ...day() }, async () => {
    await page.goto(h.base + '/dashboard', { waitUntil: 'networkidle' });
    await h.settle(1600);
    const group = await must(page.locator('#meal-card-breakfast [data-testid="meal-log-group"]'), 'the logged meal in breakfast');
    await group.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await h.settle(400);
    await fn(page, h, group);
  }),
  teardown: async (page, h) => {
    await h.esc(400);
    await page.unroute('**/graphql');
  },
});

const openMenu = async (page, h, group) => {
  await group.getByRole('button', { name: `More for ${NAME} in breakfast` }).click();
  await h.settle(500);
  await must(page.getByRole('menuitem', { name: 'Remove all 2 foods' }), '"Remove all 2 foods"');
};

export const scenes = [
  scene('96-meal-log-grouped', async (page, h, group) => {
    await must(group.getByRole('heading', { name: NAME }), 'the saved meal’s name');
    await must(page.locator('#meal-card-dinner [data-testid="meal-log-group"]').getByText('Logged together'), 'the unnamed group');
    if (await page.locator('#meal-card-lunch [data-testid="meal-log-group"]').count()) throw new Error('lunch was not logged as a meal but is grouped');
  }),
  scene('96b-meal-log-menu', async (page, h, group) => {
    await openMenu(page, h, group);
    await must(page.getByRole('menuitem', { name: 'Move to lunch' }), '"Move to lunch"');
  }),
  scene('96c-meal-log-move-day', async (page, h, group) => {
    await openMenu(page, h, group);
    await page.getByRole('menuitem', { name: 'Move to another day' }).click();
    await h.settle(800);
    await must(page.getByRole('dialog', { name: `Move ${NAME}` }), 'the move dialog');
  }),
  scene('96d-meal-log-removed', async (page, h, group) => {
    await openMenu(page, h, group);
    await page.getByRole('menuitem', { name: 'Remove all 2 foods' }).click();
    await page.getByText(`Removed ${NAME}`).waitFor({ timeout: 8000 });
    await must(page.getByRole('button', { name: 'Undo' }), 'Undo');
    await h.settle(600);
    if (await page.locator('#meal-card-breakfast [data-testid="food-log-row"]').count()) throw new Error('breakfast still has rows');
  }),
];

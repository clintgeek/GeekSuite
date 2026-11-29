// FlockGeek phone-width screenshots (MOBILE_UI_PLAN.md M3).
//
// Scenes 04+ are phone-only in the scratch script: the desktop pass only
// ever covered 01-home and 03-birds (the rest lived inside an `isPhone`
// guard). Every scene here is independent — one that needs an open sheet
// or dialog re-opens it from its own `goto`, since the runner carries no
// state between scenes.
import { graphqlRoute } from '../../lib/net.mjs';
import { OPS, EGGS } from './fixtures.mjs';

const localToday = () => {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

export const scenes = [
  { name: '01-home', goto: '/', wait: 1500 },

  {
    // Home when the egg read fails (SUITE_REVIEW_2026-11, FlockGeek 2): the
    // error with Retry, never the cards reading "0 eggs a day".
    name: '01b-home-load-error',
    async setup(page, h) {
      await graphqlRoute(page, {
        ...OPS,
        GetEggProductions: { __graphql: { data: null, errors: [{ message: 'Gateway timeout' }] } },
      });
      await page.goto(h.base + '/', { waitUntil: 'networkidle' });
      await h.settle(1500);
      if (!(await page.locator('[data-geek-load-error]').count())) throw new Error('a failed egg read raised no load error');
      if (!(await page.getByRole('button', { name: 'Retry' }).count())) throw new Error('the load error has no Retry');
      if (await page.getByText('Eggs / day').count()) throw new Error('the summary cards drew despite the failed read');
    },
    teardown: (page) => page.unroute('**/graphql'),
  },

  {
    // Home's "Today" line when nothing is logged yet (UX review 2026-11-18,
    // FlockGeek 2). Scene 01 covers the logged state: the fixture's first
    // harvest is today. The fixture has three pens and the harness starts
    // with empty storage, so this is the "which pen?" branch (Log eggs →
    // the sheet); 01d is the one-tap branch.
    name: '01c-home-today-not-logged',
    async setup(page, h) {
      await graphqlRoute(page, {
        ...OPS,
        // Drop anything dated today or later in the browser's own day (the
        // fixture's day() builds local days, so this is day(0) and after).
        GetEggProductions: { eggProductions: EGGS.filter((e) => e.date.slice(0, 10) < localToday()) },
      });
      await page.goto(h.base + '/', { waitUntil: 'networkidle' });
      await h.settle(1500);
      if (!(await page.getByText('not logged yet').count())) throw new Error('Home did not say today is not logged yet');
    },
    teardown: (page) => page.unroute('**/graphql'),
  },

  {
    // One-tap egg log (overnight pass 2026-11-29): with a pen remembered on
    // this device, the not-logged Today line is a row of big count buttons
    // around the usual count at that pen, plus "Other". 01c above is the
    // other branch: three pens and nothing remembered, so the app does not
    // guess and offers the sheet.
    name: '01d-home-one-tap-counts',
    async setup(page, h) {
      await graphqlRoute(page, {
        ...OPS,
        GetEggProductions: { eggProductions: EGGS.filter((e) => e.date.slice(0, 10) < localToday()) },
        GetLastEggProduction: (vars) => ({
          lastEggProduction:
            EGGS.filter((e) => e.date.slice(0, 10) < localToday())
              .find((e) => !vars?.locationId || e.locationId === vars.locationId) ?? null,
        }),
      });
      await page.goto(h.base + '/', { waitUntil: 'networkidle' });
      await page.evaluate(() => { try { localStorage.setItem('flockgeek:lastHarvestLocation', 'l1'); } catch { /* ignore */ } });
      await page.reload({ waitUntil: 'networkidle' });
      await h.settle(1500);
      if (!(await page.getByText('How many eggs from North Coop?').count())) throw new Error('no one-tap counts for the remembered pen');
      if ((await page.getByRole('button', { name: /^log \d+ eggs?$/i }).count()) < 5) throw new Error('fewer than five one-tap counts');
    },
    async teardown(page) {
      await page.evaluate(() => { try { localStorage.removeItem('flockgeek:lastHarvestLocation'); } catch { /* ignore */ } });
      await page.unroute('**/graphql');
    },
  },

  {
    name: '02-harvest-sheet',
    goto: '/',
    wait: 1500,
    viewports: ['phone'],
    async setup(page, h) {
      const fab = page.getByRole('button', { name: /^log eggs$/i }).first();
      if (!(await fab.count())) {
        h.log('no "Log eggs" FAB');
        return false;
      }
      await fab.click();
      await h.settle(800);
    },
    teardown: (page, h) => h.esc(),
  },

  { name: '03-birds', goto: '/birds', wait: 1500 },

  {
    name: '04-birds-row-sheet',
    goto: '/birds',
    wait: 1500,
    viewports: ['phone'],
    async setup(page, h) {
      const more = page.getByRole('button', { name: /^actions for /i }).first();
      if (!(await more.count())) {
        h.log('no row ⋯ button');
        return false;
      }
      await more.click();
      await h.settle(800);
    },
    teardown: (page, h) => h.esc(),
  },

  {
    name: '05-birds-edit-dialog',
    goto: '/birds',
    wait: 1500,
    viewports: ['phone'],
    async setup(page, h) {
      const more = page.getByRole('button', { name: /^actions for /i }).first();
      if (!(await more.count())) return false;
      await more.click();
      await h.settle(800);
      const edit = page.getByRole('button', { name: /^edit bird$/i }).first();
      if (!(await edit.count())) return false;
      await edit.click();
      await h.settle(900);
    },
    teardown: (page, h) => h.esc(),
  },

  {
    name: '06a-birds-filter-sheet',
    goto: '/birds',
    wait: 1500,
    viewports: ['phone'],
    async setup(page, h) {
      const filterPill = page.getByRole('button', { name: /^filters/i }).first();
      if (!(await filterPill.count())) return false;
      await filterPill.click();
      await h.settle(800);
    },
    teardown: (page, h) => h.esc(),
  },

  {
    name: '06-birds-sort-sheet',
    goto: '/birds',
    wait: 1500,
    viewports: ['phone'],
    async setup(page, h) {
      const sort = page.getByRole('button', { name: /tag id|^sort$/i }).first();
      if (!(await sort.count())) {
        h.log('no Sort pill');
        return false;
      }
      await sort.click();
      await h.settle(800);
    },
    teardown: (page, h) => h.esc(),
  },

  {
    name: '07-add-bird-dialog',
    goto: '/birds',
    wait: 1500,
    viewports: ['phone'],
    async setup(page, h) {
      const addBird = page.getByRole('button', { name: /^add bird$/i }).first();
      if (!(await addBird.count())) return false;
      await addBird.click();
      await h.settle(900);
    },
    teardown: (page, h) => h.esc(),
  },

  { name: '08-hatch-log', goto: '/hatch-log', wait: 1400, viewports: ['phone'] },
  { name: '09-egg-log', goto: '/egg-log', wait: 1400, viewports: ['phone'] },
  { name: '10-pairings', goto: '/pairings', wait: 1400, viewports: ['phone'] },
  { name: '11-groups', goto: '/groups', wait: 1400, viewports: ['phone'] },
  { name: '12-locations', goto: '/locations', wait: 1400, viewports: ['phone'] },

  {
    // Deletes ask in the ledger's own dialog, never window.confirm (UX
    // review 2026-11-18, FlockGeek 8).
    name: '11b-groups-delete-dialog',
    goto: '/groups',
    wait: 1400,
    viewports: ['phone'],
    async setup(page, h) {
      const del = page.getByRole('button', { name: /^delete main layer flock$/i }).first();
      if (!(await del.count())) return false;
      await del.click();
      await h.settle(900);
      if (!(await page.getByRole('dialog', { name: 'Delete this group?' }).count())) throw new Error('no themed delete dialog');
    },
    teardown: (page, h) => h.esc(),
  },

  {
    name: '13-location-dialog',
    goto: '/locations',
    wait: 1400,
    viewports: ['phone'],
    async setup(page, h) {
      const editLoc = page.getByRole('button', { name: /^edit north coop$/i }).first();
      if (!(await editLoc.count())) return false;
      await editLoc.click();
      await h.settle(900);
    },
    teardown: (page, h) => h.esc(),
  },
];

// Known, ticketed violations. Each one should die when the app is fixed —
// an empty list is the goal, not a permanent parking lot.
export const waivers = [];

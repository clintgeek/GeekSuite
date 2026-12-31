// No signal (DOCS/OFFLINE_PLAN.md): Today from the copy on the phone, food
// waiting to be sent, one that never could be, and the plain words where a
// connection is needed.
//
// The harness blocks the service worker, so "no signal" here is every request
// for data dying while the page itself still loads: what a cold start of the
// installed app looks like. fixtures.mjs empties the phone's own store on
// every load, except while KEEP is set; each scene that reloads sets it and
// takes it off again.
import { OPS } from './fixtures.mjs';
import { must, withPageOps, foodRoutes, dropFoodRoutes, typeInto } from './helpers.mjs';

const KEEP = 'fg-harness-keep';
const DATA = /\/(graphql|api)(\/|$|\?)/;
const cut = async (page) => {
  await page.route(DATA, (r) => r.abort('internetdisconnected'));
};
const restore = (page) => page.unroute(DATA);

const scene = (name, { ops = {}, viewports, fn }) => ({
  name,
  ...(viewports ? { viewports } : {}),
  async setup(page, h) {
    try {
      await foodRoutes(page, {});
      await withPageOps(page, { ...OPS, ...ops }, async () => {
        await page.goto(h.base + '/dashboard', { waitUntil: 'networkidle' });
        await must(page.getByTestId('calories-sentence'), 'what is left');
        // The add sheet's lists go to the phone once Today has loaded.
        // Words an earlier scene left half typed would hide the chips.
        await page.evaluate(() => sessionStorage.clear());
        await listsSaved(page);
        await fn(page, h);
      });
    } catch (err) {
      await clean(page);
      throw err;
    }
  },
  async teardown(page, h) {
    await h.esc(400);
    await h.esc(300);
    await clean(page);
  },
});
async function clean(page) {
  await page.evaluate((k) => sessionStorage.removeItem(k), KEEP).catch(() => {});
  await restore(page).catch(() => {});
  await page.unroute('**/graphql').catch(() => {});
  await dropFoodRoutes(page).catch(() => {});
}

/** Waits for the chips' list to be written to the phone, and the favorites after it. */
const listsSaved = async (page) => {
  await page.waitForFunction(() => new Promise((resolve) => {
    const open = indexedDB.open('geeksuite-offline:fitnessgeek:u1');
    open.onerror = () => resolve(false);
    open.onsuccess = () => {
      const db = open.result;
      const done = (v) => { db.close(); resolve(v); };
      try {
        const names = [...db.objectStoreNames];
        let left = names.length;
        let found = 0;
        for (const name of names) {
          const keys = db.transaction(name).objectStore(name).getAllKeys();
          keys.onerror = () => done(false);
          keys.onsuccess = () => {
            found += keys.result.filter((k) => String(k).startsWith('list:') || String(k).startsWith('day:')).length;
            left -= 1;
            if (!left) done(found >= 3);
          };
        }
        if (!names.length) done(false);
      } catch { done(false); }
    };
  }), null, { timeout: 15000, polling: 250 });
};

/** The app killed and opened again with no signal. */
const coldStart = async (page, h) => {
  await page.evaluate((k) => sessionStorage.setItem(k, '1'), KEEP);
  await cut(page);
  await page.goto(h.base + '/dashboard', { waitUntil: 'domcontentloaded' });
  await page.getByTestId('calories-sentence').waitFor({ timeout: 10000 });
  await must(page.getByTestId('saved-copy-line').getByText(/Can’t reach FitnessGeek\. Showing your day from/), 'when the copy is from');
};
const openSheet = async (page, h, meal = 'lunch') => {
  await (await must(page.getByRole('button', { name: new RegExp(`^add to ${meal}$`, 'i') }).first(), `Add to ${meal}`)).click();
  await h.settle(900);
  return must(page.getByRole('dialog'), 'the add sheet');
};
const closeSheet = async (page, h) => {
  for (let i = 0; i < 3 && await page.getByRole('dialog').count(); i += 1) await h.esc(500);
};
const row = (page, words) => page.locator('[data-testid="food-log-row"]').filter({ hasText: words });
const showRow = async (page, h, words) => {
  const it = row(page, words).first();
  await it.waitFor({ timeout: 8000 });
  await it.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await h.settle(400);
  return it;
};
const logWords = async (page, h, words) => {
  const sheet = await openSheet(page, h);
  await typeInto(sheet, words, h, 400);
  await sheet.getByTestId('log-it').click();
  await page.getByText(/^Saved for lunch\./).waitFor({ timeout: 8000 });
  await h.settle(500);
};
/** A chip off the list saved on the phone. */
const logChip = async (page, h) => {
  const sheet = await openSheet(page, h);
  await sheet.getByTestId('quick-picks').waitFor({ timeout: 8000 });
  await (await must(sheet.getByRole('button', { name: /^Add Chicken Caesar Salad to lunch again/ }), 'the Again chip')).click();
  await h.settle(900);
  await closeSheet(page, h);
};
const PLACE = 'the thing from the place';

export const scenes = [
  scene('97-offline-cold-start', {
    fn: async (page, h) => {
      await coldStart(page, h);
      await h.settle(1200);
      if (/sign in/i.test(await page.locator('main, body').first().innerText())) throw new Error('it asks her to sign in');
    },
  }),
  scene('97a-offline-waiting-numbers', {
    fn: async (page, h) => {
      const before = await page.getByTestId('calories-sentence').innerText();
      await coldStart(page, h);
      await logChip(page, h);
      if ((await page.getByTestId('calories-sentence').innerText()) === before) throw new Error('the waiting food is not in what is left');
      const mark = page.locator('#meal-card-lunch').getByText('Waiting to send').first();
      await must(mark, '"Waiting to send"');
      await mark.evaluate((el) => el.scrollIntoView({ block: 'center' }));
      await h.settle(400);
    },
  }),
  scene('97b-offline-waiting-words', {
    fn: async (page, h) => {
      await coldStart(page, h);
      await logWords(page, h, 'a bowl of chicken soup and some crackers');
      const it = await showRow(page, h, 'a bowl of chicken soup');
      const said = await it.innerText();
      if (!said.includes('—') || /\d+ cal/.test(said)) throw new Error(`waiting words must have no calories (${said})`);
    },
  }),
  scene('97c-offline-waiting-edit', {
    fn: async (page, h) => {
      await coldStart(page, h);
      await logWords(page, h, 'two eggs and toast');
      await (await showRow(page, h, 'two eggs and toast')).click();
      await h.settle(700);
      await must(page.getByRole('dialog').getByText(/This hasn’t been sent yet/), 'what waiting means');
    },
  }),
  scene('97d-offline-add-sheet', {
    fn: async (page, h) => {
      await coldStart(page, h);
      const sheet = await openSheet(page, h);
      await must(sheet.getByTestId('quick-picks'), 'the saved chips');
      await must(sheet.getByTestId('composer-status').getByText(/^No signal\. Log it anyway/), 'the no-signal line');
    },
  }),
  scene('97h-offline-search-saved', {
    viewports: ['phone'],
    fn: async (page, h) => {
      await coldStart(page, h);
      const sheet = await openSheet(page, h);
      await typeInto(sheet, 'usual', h, 1200);
      await must(sheet.getByText('Usual breakfast').first(), 'the saved meal, found on the phone');
      await must(sheet.getByText('No signal, so this is only what’s saved on this phone.'), 'where the list is from');
    },
  }),
  scene('97e-offline-never-sent', {
    fn: async (page, h) => {
      await coldStart(page, h);
      await logWords(page, h, PLACE);
      // Back, and the server finds no food in it. (Newest route first.)
      await restore(page);
      await page.route('**/logs/describe', (r) => r.fulfill({ status: 422, contentType: 'application/json', body: '{"success":false,"error":{"message":"No food found"}}' }));
      try {
        await page.evaluate(() => window.dispatchEvent(new Event('online')));
        const notice = page.getByTestId('not-logged');
        await notice.waitFor({ timeout: 15000 });
        await must(notice.getByRole('button', { name: 'Say it another way' }), 'a way to say it again');
        await notice.evaluate((el) => el.scrollIntoView({ block: 'center' }));
        await h.settle(600);
      } finally {
        await page.unroute('**/logs/describe');
      }
    },
  }),
  scene('97f-offline-scanner', {
    fn: async (page, h) => {
      await coldStart(page, h);
      const sheet = await openSheet(page, h);
      await (await must(sheet.getByRole('button', { name: /barcode/i }).first(), 'the barcode button')).click();
      await h.settle(1500);
      await must(page.getByTestId('scanner-offline'), 'that a barcode needs a connection');
    },
  }),
  scene('97g-offline-weight', {
    fn: async (page, h) => {
      await page.goto(h.base + '/weight', { waitUntil: 'networkidle' });
      await h.settle(1200);
      await cut(page);
      const card = page.getByTestId('weight-quick-add');
      await (await must(card.getByLabel('Today’s weight'), 'the weight box')).fill('168');
      await card.getByRole('button', { name: /^(Log|Replace)$/ }).click();
      const said = page.getByText(/needs a connection/).first();
      await said.waitFor({ timeout: 8000 });
      await said.evaluate((el) => el.scrollIntoView({ block: 'center' }));
      await h.settle(400);
    },
  }),
];

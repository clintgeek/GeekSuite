// Wave A scenes (settings, quick target, medications, Trends › Food, blood pressure).
// Prefix 6x: 60-61 Settings, 62 quick target, 63-65 medications,
// 66 Trends › Food, 67-68 blood pressure, 69 Today's AI card. See scenes.mjs.
//
// Every scene stubs for itself (page-scoped GraphQL ops, page.route for the
// REST ones) and takes the stubs down again whether it passes or throws: one
// page serves every scene of a viewport. Every anchor is a must(), so a UI
// that moved fails loudly instead of skipping.
import { json, graphqlRoute } from '../../lib/net.mjs';
import { withHistoryBounds } from './history-ops.mjs';
import { OPS, SETTINGS, USER, MEDS, experienceOf, opsWithPlan } from './fixtures.mjs';
import { scrollToSection, isoLocal } from './helpers.mjs';

// must(), but it waits: the lazy chart islands and the quick target's loader
// take a beat, and a slow machine is not a regression. Still THROWS when the
// anchor never shows.
const must = async (locator, what, ms = 8000) => {
  try {
    await locator.first().waitFor({ state: 'visible', timeout: ms });
  } catch {
    throw new Error(`missing: ${what}`);
  }
  return locator;
};

const daysAgoIso = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return isoLocal(d); };
const at = (n, hh, mm) => { const d = new Date(); d.setDate(d.getDate() - n); d.setHours(hh, mm, 0, 0); return d.toISOString(); };

/**
 * One scene with its own stubs. `ops` is a GraphQL op map, `profile` overrides
 * what /api/me says about the signed-in user, `rest` maps a glob to a handler.
 * `fn` runs after the page has settled; whatever it throws, the stubs go.
 */
const stubbed = (name, { ops, profile, rest = {}, path, wait = 1500, fn, viewports, dialog = false }) => {
  const undo = async (page) => {
    if (ops) await page.unroute('**/graphql');
    if (profile) await page.unroute('**/api/me');
    for (const glob of Object.keys(rest)) await page.unroute(glob);
  };
  return {
    name,
    ...(viewports ? { viewports } : {}),
    async setup(page, h) {
      try {
        if (ops) await graphqlRoute(page, withHistoryBounds(ops));
        if (profile) await page.route('**/api/me', (r) => json(r, { user: { ...USER, ...profile } }));
        for (const [glob, handler] of Object.entries(rest)) await page.route(glob, handler);
        await page.goto(h.base + path, { waitUntil: 'networkidle' });
        await h.settle(wait);
        await fn(page, h);
      } catch (err) {
        await undo(page);
        throw err;
      }
    },
    async teardown(page, h) {
      if (dialog) await h.esc(400);
      await undo(page);
    },
  };
};

// ── Who is signed in ────────────────────────────────────────────────────
// Chef, the context's own USER (44, 6'1", male). A scene that needs a
// different profile answer patches /api/me for itself.
const NO_AGE = { profile: { height: USER.profile.height, gender: USER.profile.gender } };
const absent = async (locator, what) => {
  if (await locator.count()) throw new Error(`still on the page: ${what}`);
};

// Ten daily weigh-ins, newest lowest: the quick target's weight is the 7-day
// average the client works out (currentAverage) from these, not a stat.
const DAILY_WEIGHTS = Array.from({ length: 10 }, (_, i) => ({
  __typename: 'FitnessWeight',
  id: `qw${i}`,
  weight_value: Math.round((221.8 - i * 0.2) * 10) / 10,
  log_date: daysAgoIso(9 - i),
  notes: null,
  source: 'manual',
  formatted_date: daysAgoIso(9 - i),
}));

// Chef with a name he chose, Garmin on with a login saved, household joined (SETTINGS).
const CHEF = {
  ...OPS,
  GetFitnessExperience: experienceOf({ first_run_done: true, preferred_name: 'Chef' }),
  GetFitnessUserSettings: {
    fitnessUserSettings: { ...SETTINGS, garmin: { ...SETTINGS.garmin, enabled: true, username: 'chef@example.com' } },
  },
};

// ── Settings: one page, nothing folded; one section in view per scene ───
const SETTINGS_PAGE = { ops: CHEF, profile: { email: 'chef@example.com' }, path: '/settings' };
const settingsScenes = [
  // Settings from the top: How it looks, About you, Plans and imports, then
  // everything else — no "More settings" fold, and no Simple / Full chooser.
  stubbed('61-settings', {
    ...SETTINGS_PAGE,
    async fn(page) {
      const autosave = (await (await must(page.locator('[data-testid="settings-autosave"]'), 'the autosave line')).innerText()).trim();
      if (autosave !== 'Changes save as you make them.') throw new Error(`the autosave line reads "${autosave}"`);
      await must(page.locator('[data-testid="experience-settings"]'), 'How it looks');
      await must(page.locator('[data-testid="about-you"]'), 'About you');
      // The fixture plan is a weight-loss plan in force: its goal, read only.
      const planGoal = await must(page.locator('[data-testid="plan-goal"]'), 'the plan’s goal');
      if (!/^Lose weight, to 195 lb/.test((await planGoal.innerText()).trim())) throw new Error(`the plan's goal reads "${await planGoal.innerText()}"`);
      await must(planGoal.getByRole('link', { name: 'Change it in your plan' }), 'the way to change the goal');
      await absent(page.getByRole('radiogroup', { name: 'Your goal' }), 'the editable goal beside a plan');
      const plans = await must(page.locator('[data-testid="settings-plans"]'), 'Plans and imports');
      await must(plans.getByRole('link', { name: /Calorie plan/ }), 'the way to the calorie plan');
      await must(page.locator('[data-testid="settings-devices"]').getByRole('link', { name: /Import a scan/ }), 'the way to Import a scan (under Connected devices)');
      await absent(page.getByRole('button', { name: /^more settings$/i }), 'the "More settings" fold');
      await absent(page.locator('#more-settings'), 'the "More settings" fold');
      for (const gone of ['mode-simple', 'mode-full', 'simple-view-line']) await absent(page.locator(`[data-testid="${gone}"]`), gone);
      // What the fold used to hide is simply on the page.
      for (const id of ['household', 'garmin', 'account']) await must(page.locator(`#${id}`), `#${id}, with nothing to open first`);
      const order = await page.evaluate(() => ['looks', 'you', 'plans', 'household', 'garmin', 'account']
        .map((id) => [id, document.getElementById(id)?.getBoundingClientRect().top ?? null]));
      const tops = order.map(([, y]) => y);
      if (tops.some((y) => y === null) || tops.some((y, i) => i && y <= tops[i - 1])) throw new Error(`Settings sections are out of order: ${JSON.stringify(order)}`);
      const name = await page.getByLabel('What should I call you?').inputValue();
      if (name !== 'Chef') throw new Error(`name field says "${name}", wanted Chef`);
    },
  }),
  // The same page scrolled to About you: the name, the goal and age, height and sex, filled from /api/me.
  stubbed('60a-settings-you', {
    ...SETTINGS_PAGE,
    async fn(page, h) {
      await must(page.getByLabel('Age'), 'Age field');
      if ((await page.getByLabel('Age').inputValue()) !== '44') throw new Error('Age did not fill from the profile');
      await scrollToSection(page, h, '[data-testid="about-you"] >> text=Used to work out your calorie target.', 160);
    },
  }),
  // Plans and imports: the two pages with no row in the navigation.
  stubbed('61f-settings-plans', {
    ...SETTINGS_PAGE,
    async fn(page, h) {
      const plans = await must(page.locator('[data-testid="settings-plans"]'), 'Plans and imports');
      await must(plans.getByRole('heading', { name: 'Calorie plan', level: 2 }), 'its heading');
      if ((await plans.getByRole('link', { name: /Calorie plan/ }).getAttribute('href')) !== '/calorie-wizard') throw new Error('Calorie plan does not go to /calorie-wizard');
      const devices = await must(page.locator('[data-testid="settings-devices"]'), 'Connected devices');
      if ((await devices.getByRole('link', { name: /Import a scan/ }).getAttribute('href')) !== '/scan-import') throw new Error('Import a scan does not go to /scan-import');
      await scrollToSection(page, h, '#plans', 96);
    },
  }),
  // Household, joined: the member list and what is shared.
  stubbed('61a-settings-household', {
    ...SETTINGS_PAGE,
    async fn(page, h) { await must(page.locator('#household'), '#household'); await scrollToSection(page, h, '#household', 80); },
  }),
  // Garmin on with a login saved: the button offers to update it, never "Connect".
  stubbed('61b-settings-garmin', {
    ...SETTINGS_PAGE,
    async fn(page, h) {
      const connected = await must(page.locator('[data-testid="garmin-connected"]'), 'the "Connected as" line');
      if (!/^Connected as chef@example\.com$/.test((await connected.innerText()).trim())) throw new Error('garmin-connected does not read "Connected as chef@example.com"');
      // The login form is behind "Change Garmin login" now.
      await (await must(page.getByRole('button', { name: 'Change Garmin login' }), 'the "Change Garmin login" button')).click();
      await h.settle(500);
      await must(page.getByRole('button', { name: 'Update Garmin login', exact: true }), '"Update Garmin login" (it said "Save", d-fixes)');
      await must(page.getByText('Your Garmin password is kept encrypted.'), 'the password helper line');
      if (await page.getByRole('button', { name: /^connect garmin$/i }).count()) throw new Error('"Connect Garmin" showing for a saved login');
      if ((await page.getByLabel('Garmin email').inputValue()) !== 'chef@example.com') throw new Error('Garmin email did not fill');
      await scrollToSection(page, h, '#garmin', 80);
    },
  }),
  // The 90-day switch, for a person whose watch is on.
  stubbed('61c-settings-watch-history', {
    ...SETTINGS_PAGE,
    async fn(page, h) {
      await must(page.locator('#watch-history').getByRole('checkbox', { name: /Show my last 90 days/ }), 'the 90-day switch');
      await scrollToSection(page, h, '#watch-history', 160);
    },
  }),
  // Account at the bottom: who is signed in, and Sign out.
  stubbed('61d-settings-account', {
    ...SETTINGS_PAGE,
    async fn(page, h) {
      const email = await must(page.locator('[data-testid="account-email"]'), 'account email');
      if (!/chef@example\.com/.test(await email.innerText())) throw new Error('account email did not come from /api/me');
      await scrollToSection(page, h, '#account', 120);
    },
  }),
  // /profile redirects to /settings#you, and About you is the section in view.
  stubbed('61e-profile-lands-on-you', {
    ops: CHEF, profile: { email: 'chef@example.com' }, path: '/profile',
    async fn(page, h) {
      const hash = new URL(page.url()).hash;
      if (hash !== '#you') throw new Error(`/profile landed on "${hash}", wanted #you`);
      if (!/\/settings/.test(page.url())) throw new Error(`/profile landed on ${page.url()}`);
      const you = await must(page.locator('#you'), '#you section');
      await h.settle(400);
      const box = await you.boundingBox();
      const vh = page.viewportSize().height;
      if (!box || box.y > vh * 0.4 || box.y + box.height < 0) throw new Error(`About you is not in view (top ${box && Math.round(box.y)} of ${vh})`);
    },
  }),
];

// ── Quick target ────────────────────────────────────────────────────────
// The one-screen target, reached with ?quick=1 (Today's "Set your daily
// target" links there); /calorie-wizard without the flag is the four-step
// wizard for everybody (scenes 16 and 17).
const QUICK = '/calorie-wizard?quick=1';
const SAVED_TARGET = { ...opsWithPlan({ enabled: true, daily_calorie_target: 1950, weekly_schedule: Array(7).fill(1950), bmr: 1500, tdee: 2300 }), GetFitnessWeights: { fitnessWeights: DAILY_WEIGHTS } };
const NO_TARGET = { ...opsWithPlan({ enabled: false, daily_calorie_target: null, bmr: null, tdee: null }), GetFitnessWeights: { fitnessWeights: DAILY_WEIGHTS } };

const quickTarget = [
  // Quick target with a target already saved: it knows everything, so it says one sentence.
  stubbed('62-quick-target', {
    ops: SAVED_TARGET, path: QUICK,
    async fn(page) {
      await must(page.locator('[data-testid="quick-target"]'), 'quick target');
      if (await page.getByText('Approach', { exact: true }).count()) throw new Error('the four-step stepper showed with ?quick=1');
      const known = await must(page.locator('[data-testid="quick-known"]'), 'the "Using ..." line');
      const text = await known.innerText();
      if (!/7-day average/.test(text) || !/age 44/.test(text)) throw new Error(`quick-known says "${text}"`);
      const current = await must(page.locator('[data-testid="quick-current-target"]'), 'current target line');
      if (!/1,950/.test(await current.innerText())) throw new Error('current target is not 1,950');
      const result = await must(page.locator('[data-testid="quick-result"]'), 'the one sentence');
      if (!/Your daily target: [\d,]+ calories\./.test(await result.innerText())) throw new Error('no one-sentence answer');
      if (await page.getByLabel('Your age').count()) throw new Error('asked for an age it already has');
    },
  }),
  // The same, with "How this was worked out" open: the BMR and TDEE card.
  stubbed('62a-quick-target-working', {
    ops: SAVED_TARGET, path: QUICK,
    async fn(page, h) {
      const how = await must(page.getByRole('button', { name: /how this was worked out/i }), 'How this was worked out');
      await how.click();
      await h.settle(700);
      if ((await how.getAttribute('aria-expanded')) !== 'true') throw new Error('the working did not open');
      await must(page.locator('[data-testid="bmr-source"]'), 'metabolism card');
      await scrollToSection(page, h, '[data-testid="quick-result"]', 96);
    },
  }),
  // No age on the profile: it asks for the age and nothing else it can work out.
  stubbed('62b-quick-target-asks-age', {
    ops: SAVED_TARGET, profile: NO_AGE, path: QUICK,
    async fn(page) {
      await must(page.getByLabel('Your age'), 'the age question');
      for (const asked of ['Your weight now (lb)', 'Your height']) {
        if (await page.getByLabel(asked).count()) throw new Error(`also asked "${asked}"`);
      }
      if (await page.locator('[data-testid="quick-result"]').count()) throw new Error('an answer before the age was given');
    },
  }),
  // First visit (no target yet): "Set your daily target", the speeds, then the answer.
  stubbed('62c-quick-target-first', {
    ops: NO_TARGET, path: QUICK,
    async fn(page) {
      await must(page.getByRole('heading', { name: /set your daily target/i }), 'heading');
      await must(page.locator('[data-testid="quick-speed-1"]'), 'Steady speed');
      if (await page.locator('[data-testid="quick-current-target"]').count()) throw new Error('"target now" with no target saved');
      await must(page.locator('[data-testid="quick-result"]'), 'the answer');
    },
  }),
];

// ── Medications ─────────────────────────────────────────────────────────
// One page: today's ticks, one "Add a medication" button, one dialog (the
// name with live suggestions, when it is taken, and "More details" holding
// Strength, Type and what it is for). The inline "Find a medication" search
// and the inline editor are gone.
const M1 = { ...MEDS[0], id: 'm1', display_name: 'Lisinopril', times_of_day: ['morning'] };
const M2 = { ...MEDS[1], id: 'm2', display_name: 'Vitamin D', med_type: 'supplement', times_of_day: [] };
const LISIN = [{ rxcui: '29046', name: 'Lisinopril' }, { rxcui: '314076', name: 'Lisinopril 10 MG Oral Tablet' }];
const noLogs = (r) => json(r, { success: true, data: [] });
const searchOf = (rows) => (r) => json(r, { success: true, data: rows });
const DETAILS = (r) => json(r, { success: true, data: { strengths: [{ rxcui: '314076', name: '10 MG' }], suggested: ['hypertension'] } });
const medsOps = (meds) => ({ ...OPS, GetFitnessMedications: { fitnessMedications: meds } });
const MEDS_REST = (rows = []) => ({ '**/api/meds/logs/by-date*': noLogs, '**/api/meds/search*': searchOf(rows), '**/api/meds/rxcui/*': DETAILS });

// Schedules, against the real clock: "tomorrow" is a weekday that isn't today.
const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const TOMORROW = (new Date().getDay() + 1) % 7;
const INJECTION = { ...MEDS[0], id: 'm3', display_name: 'Ozempic', schedule_kind: 'some_days', schedule_days: [WEEKDAY_NAMES[TOMORROW].slice(0, 3).toLowerCase()], times_of_day: [] };
const NEEDED = { ...MEDS[0], id: 'm4', display_name: 'Ibuprofen', med_type: 'otc', schedule_kind: 'as_needed', times_of_day: [] };
const STOPPED = { ...MEDS[1], id: 'm5', display_name: 'Metformin', stopped_on: daysAgoIso(12) };
const TWICE = { ...MEDS[1], id: 'm2', display_name: 'Metformin', times_of_day: ['morning', 'evening'] };
const doseLog = (id, n, slot) => ({ _id: `${id}-${n}-${slot}`, medication_id: id, time_of_day: slot, taken: true, log_date: `${daysAgoIso(n)}T00:00:00.000Z`, created_at: at(n, slot === 'morning' ? 8 : 20, 5) });
// 29 days before today: three with nothing, one with the morning only; today, the morning so far.
const HISTORY_LOGS = Array.from({ length: 30 }, (_, n) => n).filter((n) => ![6, 13, 21].includes(n))
  .flatMap((n) => [doseLog('m2', n, 'morning'), ...(n === 0 || n === 9 ? [] : [doseLog('m2', n, 'evening')])]);
const WEEKLY_LOGS = [6, 13, 27].map((n) => doseLog('m3', n, 'morning'));
const openHistory = async (page, h, name) => {
  await (await must(page.getByRole('button', { name: `Edit ${name}` }), `the ${name} row`)).first().click();
  await h.settle(800);
  await (await must(page.getByRole('button', { name: 'See the last 30 days' }), 'See the last 30 days')).click();
  await h.settle(900);
  return must(page.getByRole('dialog').filter({ hasNot: page.locator('#simple-med-name') }), 'the history');
};

const openAdd = async (page, h) => {
  const add = page.getByRole('button', { name: /^add a medication$/i });
  await must(add, 'Add a medication');
  if ((await add.count()) !== 1) throw new Error(`${await add.count()} "Add a medication" buttons; there is one`);
  await add.click();
  await h.settle(700);
  const dialog = await must(page.getByRole('dialog'), 'the add dialog');
  await must(dialog.getByRole('heading', { name: 'Add a medication' }), 'the dialog title');
  return dialog;
};
const moreDetails = (dialog) => dialog.locator('button[aria-controls="med-more-details"]');
const noInlineForms = async (page) => {
  await absent(page.getByLabel('Medication name (brand or generic)'), 'the inline "Find a medication" search box');
  await absent(page.getByRole('button', { name: /^search$/i }), 'the inline Search button');
  await absent(page.locator('main').getByLabel('Display name'), 'the inline medication editor');
};

const medications = [
  // Medications, empty: one sentence and one big Add.
  stubbed('63-meds-empty', {
    ops: medsOps([]), rest: MEDS_REST(), path: '/medications',
    async fn(page) {
      await must(page.getByText('No medications yet'), 'empty title');
      const add = page.getByRole('button', { name: /^add a medication$/i });
      await must(add, 'Add a medication');
      if ((await add.count()) !== 1) throw new Error(`${await add.count()} "Add a medication" buttons; there is one`);
      await noInlineForms(page);
      // Nothing to export yet.
      await absent(page.getByRole('button', { name: 'Download PDF' }), 'export buttons with no list');
    },
  }),
  // With medications: today's doses to tick, the one Add, the list by time of
  // day, and the export buttons for everybody.
  stubbed('63d-meds-list', {
    ops: medsOps([M1, M2]), rest: MEDS_REST(), path: '/medications',
    async fn(page) {
      await must(page.getByText('Today’s doses'), 'today’s doses');
      await must(page.locator('[data-testid="meds-checklist"]'), 'the dose ticks');
      const add = page.getByRole('button', { name: /^add a medication$/i });
      if ((await add.count()) !== 1) throw new Error(`${await add.count()} "Add a medication" buttons; there is one`);
      await must(page.getByRole('heading', { name: 'Your medications, by time of day' }), 'the list');
      for (const name of ['Download PDF', 'Copy text']) await must(page.getByRole('button', { name, exact: true }), `export: ${name}`);
      await absent(page.getByRole('button', { name: 'Download .txt' }), 'a third export (.txt)');
      // A row is one button (overnight 2026-11-29); no bin on the list.
      await must(page.getByRole('button', { name: 'Edit Lisinopril' }), 'the Lisinopril row');
      await absent(page.getByRole('button', { name: 'Remove Lisinopril' }), 'a bin on the list row');
      await noInlineForms(page);
    },
  }),
  // Tapping a row opens the dialog; Remove is its last line, a quiet red text
  // button (overnight 2026-11-29). Scrolled to the foot so it is in the shot.
  stubbed('64d-meds-edit-remove', {
    ops: medsOps([M1, M2]), rest: MEDS_REST(), path: '/medications', dialog: true,
    async fn(page, h) {
      await (await must(page.getByRole('button', { name: 'Edit Lisinopril' }), 'the Lisinopril row')).click();
      await h.settle(800);
      const dialog = await must(page.getByRole('dialog'), 'the edit dialog');
      const remove = await must(dialog.getByRole('button', { name: 'Remove Lisinopril' }), 'Remove in the dialog');
      await remove.first().scrollIntoViewIfNeeded();
      await h.settle(300);
    },
  }),
  // The add dialog, typing "lisin": the RxNorm suggestions appear under the name after the 300ms pause.
  stubbed('63a-meds-suggest', {
    ops: medsOps([]), rest: MEDS_REST(LISIN), path: '/medications', dialog: true,
    async fn(page, h) {
      const dialog = await openAdd(page, h);
      const box = await must(dialog.locator('#simple-med-name'), 'name box');
      await box.pressSequentially('lisin', { delay: 40 });
      await h.settle(800);
      await must(dialog.getByRole('list', { name: 'Suggestions' }), 'suggestion list');
      // Names are tidied for display: "Lisinopril 10 MG Oral Tablet" -> "Lisinopril 10 mg tablet".
      await must(dialog.getByText('Lisinopril 10 mg tablet', { exact: true }), 'second suggestion, tidied');
      await absent(dialog.getByText('Lisinopril 10 MG Oral Tablet'), 'the raw RxNorm name');
      const more = await must(moreDetails(dialog), '"More details"');
      if ((await more.getAttribute('aria-expanded')) !== 'false') throw new Error('"More details" should start closed');
      await absent(dialog.locator('#med-more-details'), 'Strength / Type / what it’s for, before "More details" is opened');
    },
  }),
  // "Vitamin D" typed (RxNorm knows nothing, and that is fine: a typed name
  // saves), Morning and Bedtime picked, Save in the footer.
  stubbed('63b-meds-add-filled', {
    ops: medsOps([]), rest: MEDS_REST([]), path: '/medications', dialog: true,
    async fn(page, h) {
      const dialog = await openAdd(page, h);
      await dialog.locator('#simple-med-name').fill('Vitamin D');
      await h.settle(700);
      await absent(dialog.getByRole('list', { name: 'Suggestions' }), 'suggestions for a name RxNorm does not know');
      await absent(dialog.getByText(/nothing found/i), 'a "Nothing found" dead end');
      // No "Once a day" button: with no time chosen the hint says what that means.
      await absent(dialog.getByRole('button', { name: 'Once a day', exact: true }), 'a "Once a day" button');
      const hint = dialog.locator('[data-testid="med-when-hint"]');
      if ((await (await must(hint, 'the when-hint')).first().innerText()).trim() !== 'No set time? Leave these off and it’s once a day.') throw new Error(`the hint reads "${await hint.first().innerText()}"`);
      for (const slot of ['Morning', 'Bedtime']) {
        const t = dialog.getByRole('button', { name: slot, exact: true });
        await (await must(t, `${slot} toggle`)).click();
        if ((await t.getAttribute('aria-pressed')) !== 'true') throw new Error(`${slot} did not select`);
      }
      if ((await hint.first().innerText()).trim() !== 'You’ll tick it 2 times a day.') throw new Error(`with two times chosen the hint reads "${await hint.first().innerText()}"`);
      const save = dialog.getByRole('button', { name: /^save$/i });
      await must(save, 'Save');
      if (await save.isDisabled()) throw new Error('Save is off for a typed name');
      // Full-screen (under 600px wide) Save lives in the thumb-zone footer
      // (thumb-save). At 600px and up the dialog is a window, so there is no
      // thumb-save: Save is the window's primary action and must sit inside
      // the viewport without scrolling the page.
      if (h.width < 600) {
        await must(dialog.locator('[data-testid="thumb-save"]'), 'Save in the footer');
      } else {
        if (await dialog.locator('[data-testid="thumb-save"]').count()) throw new Error('windowed dialog drew the phone footer');
        const box = await save.boundingBox();
        if (!box || box.y < 0 || box.y + box.height > h.height || box.x < 0 || box.x + box.width > h.width) throw new Error(`Save is not in view: ${JSON.stringify(box)}`);
      }
      await save.scrollIntoViewIfNeeded();
    },
  }),
  // Today with no medications: the quiet "Track your meds" way in.
  stubbed('63c-home-track-meds', {
    ops: medsOps([]), rest: MEDS_REST(), path: '/dashboard',
    async fn(page, h) {
      await must(page.locator('[data-testid="track-meds"]'), 'Track your meds');
      await absent(page.locator('[data-testid="meds-checklist"]'), 'a meds checklist with no medications');
      await scrollToSection(page, h, '[data-testid="track-meds"]', 360);
    },
  }),
  // The add dialog with "More details" open, after picking "Lisinopril 10 MG
  // Oral Tablet": Strength, Type, and the suggested "hypertension".
  stubbed('64-meds-add-details', {
    ops: medsOps([M1, M2]), rest: MEDS_REST(LISIN), path: '/medications', dialog: true,
    async fn(page, h) {
      const dialog = await openAdd(page, h);
      await dialog.locator('#simple-med-name').pressSequentially('lisin', { delay: 40 });
      await h.settle(800);
      await (await must(dialog.getByRole('list', { name: 'Suggestions' }).getByText('Lisinopril 10 mg tablet', { exact: true }), 'the suggestion')).click();
      await h.settle(900);
      const name = await dialog.locator('#simple-med-name').inputValue();
      if (name !== 'Lisinopril 10 mg tablet') throw new Error(`picking a suggestion left the name as "${name}", wanted the tidied "Lisinopril 10 mg tablet"`);
      const more = await must(moreDetails(dialog), '"More details"');
      // A pick that comes with strengths or a suggested use opens the details
      // itself, so the strength is not saved unseen.
      if ((await more.getAttribute('aria-expanded')) !== 'true') throw new Error('"More details" did not open for a pick that has strengths');
      const details = await must(dialog.locator('#med-more-details'), 'the details');
      await must(details.locator('#strength-label'), 'Strength');
      await must(details.locator('#type-label'), 'Type');
      await must(details.getByRole('button', { name: 'hypertension' }).first(), 'suggested "hypertension"');
      await must(details.getByLabel('Add what it’s for'), 'what it’s for');
      await more.scrollIntoViewIfNeeded();
      await h.settle(300);
    },
  }),
  // The name lookup is down: the dialog says so in a sentence, and a typed
  // name still saves. (This is what "Nothing found … Add as typed" became.)
  stubbed('64a-meds-lookup-down', {
    ops: medsOps([M1, M2]), path: '/medications', dialog: true,
    rest: { ...MEDS_REST(), '**/api/meds/search*': (r) => json(r, { success: false, error: { message: 'RxNorm is not answering' } }, 502) },
    async fn(page, h) {
      const dialog = await openAdd(page, h);
      await dialog.locator('#simple-med-name').pressSequentially('Vitamin D', { delay: 40 });
      await h.settle(1200);
      await must(dialog.getByText(/I can’t look names up right now\. Type it and save, that’s fine\./), 'the lookup-down line');
      if (await dialog.getByRole('button', { name: /^save$/i }).isDisabled()) throw new Error('Save is off while the lookup is down');
    },
  }),
  // Edit goes through the same dialog: "Edit medication", the name and its
  // times filled in, the same "More details".
  stubbed('64c-meds-edit', {
    ops: medsOps([M1, M2]), rest: MEDS_REST(), path: '/medications', dialog: true,
    async fn(page, h) {
      await (await must(page.getByRole('button', { name: 'Edit Lisinopril' }), 'Edit on the Lisinopril row')).click();
      await h.settle(800);
      const dialog = await must(page.getByRole('dialog'), 'the edit dialog');
      await must(dialog.getByRole('heading', { name: 'Edit medication' }), 'the dialog title');
      if ((await dialog.locator('#simple-med-name').inputValue()) !== 'Lisinopril') throw new Error('the name did not carry into the dialog');
      if ((await dialog.getByRole('button', { name: 'Morning', exact: true }).getAttribute('aria-pressed')) !== 'true') throw new Error('Morning is not selected for a morning medication');
      await must(moreDetails(dialog), '"More details"');
      await absent(page.locator('main').getByLabel('Display name'), 'the inline medication editor');
    },
  }),
  // Yesterday's checklist: tap Yesterday, see "Yesterday's doses" with the one dose already ticked.
  stubbed('65-meds-yesterday', {
    ops: medsOps([M1, M2]), path: '/medications',
    rest: {
      '**/api/meds/logs/by-date*': (r) => {
        const date = new URL(r.request().url()).searchParams.get('date');
        const y = daysAgoIso(1);
        const rows = date === y
          ? [{ _id: 'ml-y', medication_id: 'm2', time_of_day: 'morning', taken: true, log_date: `${y}T00:00:00.000Z`, created_at: at(1, 9, 5) }]
          : [];
        return json(r, { success: true, data: rows });
      },
    },
    async fn(page, h) {
      await must(page.getByText('Today’s doses'), 'today heading');
      await (await must(page.getByRole('button', { name: 'Yesterday', exact: true }), 'Yesterday')).click();
      await h.settle(900);
      await must(page.getByText('Yesterday’s doses'), 'yesterday heading');
      await must(page.getByText(/^Showing yesterday/), 'which day it is showing');
      const ticked = page.getByRole('checkbox', { name: /vitamin d.*taken/i });
      await must(ticked, 'Vitamin D ticked for yesterday');
      await scrollToSection(page, h, 'text=Yesterday’s doses', 220);
    },
  }),
  // Nothing due today: a weekly injection on another day, one taken when
  // needed (its own list), and one she has stopped, at the foot of the page.
  stubbed('65a-meds-not-due', {
    ops: medsOps([INJECTION, NEEDED, STOPPED]), rest: MEDS_REST(), path: '/medications',
    async fn(page) {
      const list = await must(page.locator('[data-testid="meds-checklist"]'), 'the dose ticks');
      await must(list.getByText('Nothing due today.'), 'nothing due, in words');
      await absent(list.getByRole('checkbox', { name: /ozempic/i }), 'a weekly injection on a day it is not due');
      await must(list.getByRole('heading', { name: 'When you need it' }), 'the when-needed list');
      await must(list.getByRole('checkbox', { name: 'Ibuprofen' }), 'the when-needed tick');
    },
  }),
  stubbed('65b-meds-stopped', {
    ops: medsOps([M1, INJECTION, NEEDED, STOPPED]), rest: MEDS_REST(), path: '/medications',
    async fn(page, h) {
      await must(page.getByText(`${WEEKDAY_NAMES[TOMORROW]}s`, { exact: true }), 'which day the injection is');
      const stopped = await must(page.locator('[data-testid="meds-stopped"]'), 'the Stopped list');
      await must(stopped.getByRole('button', { name: 'Start Metformin again' }), 'Start again');
      await absent(page.getByRole('checkbox', { name: /metformin/i }), 'a stopped medication among the ticks');
      await stopped.first().scrollIntoViewIfNeeded();
      await h.settle(300);
    },
  }),
  // The schedule question, on "Some days".
  stubbed('65c-meds-some-days', {
    ops: medsOps([M1, INJECTION]), rest: MEDS_REST(), path: '/medications', dialog: true,
    async fn(page, h) {
      await (await must(page.getByRole('button', { name: 'Edit Ozempic' }), 'the Ozempic row')).click();
      await h.settle(800);
      const dialog = await must(page.getByRole('dialog'), 'the edit dialog');
      if ((await dialog.getByRole('button', { name: 'Some days' }).getAttribute('aria-pressed')) !== 'true') throw new Error('Some days is not chosen for a weekly medication');
      if ((await dialog.getByRole('button', { name: WEEKDAY_NAMES[TOMORROW] }).getAttribute('aria-pressed')) !== 'true') throw new Error('its day is not chosen');
    },
  }),
  // The last 30 days: most taken, a few not, one half-taken.
  stubbed('65d-meds-history', {
    ops: medsOps([TWICE]), path: '/medications', dialog: true,
    rest: { ...MEDS_REST(), '**/api/meds/logs/range*': (r) => json(r, { success: true, data: HISTORY_LOGS }) },
    async fn(page, h) {
      const dialog = await openHistory(page, h, 'Metformin');
      await must(dialog.getByText('Taken 25 of the 29 days it was due. Some of the doses on 1 other day.'), 'the summary');
      if ((await dialog.locator('[data-testid="med-history-days"] > li').count()) !== 30) throw new Error('not 30 days');
    },
  }),
  stubbed('65e-meds-history-weekly', {
    ops: medsOps([INJECTION]), path: '/medications', dialog: true,
    rest: { ...MEDS_REST(), '**/api/meds/logs/range*': (r) => json(r, { success: true, data: WEEKLY_LOGS }) },
    async fn(page, h) {
      const dialog = await openHistory(page, h, 'Ozempic');
      await must(dialog.getByText('Not due', { exact: true }), 'the key for days it was not due');
    },
  }),
  // A dose log that would not read: said, and no calendar of missed days.
  stubbed('65f-meds-history-failed', {
    ops: medsOps([TWICE]), path: '/medications', dialog: true,
    rest: { ...MEDS_REST(), '**/api/meds/logs/range*': (r) => json(r, { success: false, error: { message: 'down' } }, 500) },
    async fn(page, h) {
      const dialog = await openHistory(page, h, 'Metformin');
      await must(dialog.locator('[data-testid="med-history-failed"]'), 'couldn’t check');
      await absent(dialog.locator('[data-testid="med-history-days"]'), 'a calendar from a failed read');
    },
  }),
];

// ── Trends › Food (was Reports) ─────────────────────────────────────────────────────────────
const WHEN = at(0, 9, 40);
const WEEKLY = {
  fitnessInsightsWeeklyReport: {
    type: 'weekly_report', generatedAt: WHEN, context: { days: 7 },
    content: 'You stayed close to your target on most days this week.\n\n- Protein averaged 162 g, a little under the 178 g goal.\n- Thursday ran over, at about 1,980 cal.\n- Breakfast was the steadiest meal.\n\nA second serving of vegetables at dinner would help with fiber.',
  },
};
const BASE_OVERVIEW = OPS.GetFoodReportOverview.fitnessFoodReportOverview;
const EMPTY_OPS = {
  ...OPS,
  GetFoodReportOverview: {
    fitnessFoodReportOverview: { ...BASE_OVERVIEW, daily: [], days_logged: 0, averages: {}, meals: {}, topFoods: [], goalCompliance: {} },
  },
};

// The CSV export is a quiet text button at the foot of Food, in words.
const assertDownloadAtFoot = async (page) => {
  const dl = await must(page.locator('[data-testid="reports-download"]'), 'the download button');
  if ((await dl.first().innerText()).trim() !== 'Download as a spreadsheet') throw new Error(`the download button reads "${await dl.first().innerText()}"`);
  if (await page.getByText('Export CSV').count()) throw new Error('"Export CSV" is still on the page');
  const top = (await dl.first().boundingBox())?.y;
  const food = (await page.locator('[data-testid="meal-row"]').first().boundingBox())?.y;
  if (top == null || food == null || top < food) throw new Error('the download is not below the report');
};

const reports = [
  // Trends › Food from the top: Food is the first section, and the range toggle lives in its header.
  stubbed('66-reports-food', {
    ops: OPS, path: '/trends?tab=food',
    async fn(page) {
      const food = await must(page.locator('[data-testid="reports-food"]'), 'Food section');
      const first = await food.boundingBox();
      if (!first) throw new Error('the Food section is not drawn');
      await absent(page.locator('#body-recovery'), 'the 90-day watch section on Food');
      const counted = await (await must(page.locator('[data-testid="report-days-logged"]'), 'days logged line')).innerText();
      if (!/^Average of 4 logged days\. Today, and days with under 800 calories logged, don’t count\.$/.test(counted.trim())) throw new Error(`days logged line reads "${counted}"`);
      await must(page.locator('[data-testid="report-estimates-note"]'), 'the line saying some numbers are estimates');
      await must(page.locator('[data-testid="meal-row"]').first(), 'meal rows');
      await absent(page.locator('[data-testid="ai-note-footer"]'), 'an AI note on Food');
      await assertDownloadAtFoot(page);
    },
  }),
  // The day ribbon: first card whole, today not graded, status words, and the dot on the one over day.
  stubbed('66a-reports-ribbon', {
    ops: OPS, path: '/trends?tab=food',
    async fn(page, h) {
      const cards = page.locator('[data-testid="day-card"]');
      if ((await cards.count()) < 5) throw new Error(`expected 5 day cards, got ${await cards.count()}`);
      const over = await page.locator('[data-testid="day-card"][data-over="true"]').count();
      if (over !== 1) throw new Error(`expected 1 over day, got ${over}`);
      // Each card says how its day sat against the target as a fact: "On
      // target", "165 over" or "300 under" (no "a bit over" bands).
      const statusOf = (loc) => loc.locator('[data-testid="day-status"]').allInnerTexts().then((t) => t.map((x) => x.trim()));
      const tags = await statusOf(page);
      if (tags.shift() !== 'So far today') throw new Error('today is graded before it is over');
      if (!tags.every((t) => t === 'On target' || /^\d[\d,]* (over|under)$/.test(t))) throw new Error(`unexpected day statuses: ${tags.join('|')}`);
      if (!tags.includes('On target')) throw new Error(`no "On target" day in: ${tags.join('|')}`);
      const overTags = await statusOf(page.locator('[data-testid="day-card"][data-over="true"]'));
      if (overTags.length !== 1 || !/^\d[\d,]* over$/.test(overTags[0])) throw new Error(`the over day should read "N over": ${overTags.join('|')}`);
      const underTags = tags.filter((t) => /under$/.test(t));
      if (underTags.some((t) => !/^\d[\d,]* under$/.test(t))) throw new Error(`under days read ${underTags.join('|')}`);
      // The macros are three labelled numbers, never "P 165 · C 141".
      const macros = (await cards.first().locator('[data-testid="day-macros"]').innerText()).replace(/\s+/g, ' ').trim();
      if (!/^\d+g Protein \d+g Carbs \d+g Fat$/.test(macros)) throw new Error(`day macros read "${macros}"`);
      if (/P \d+ · C \d+/.test(await cards.first().innerText())) throw new Error('a day card still uses P/C/F initials');
      await scrollToSection(page, h, '[data-testid="day-ribbon-range"]', 96);
      const box = await cards.first().boundingBox();
      const vw = page.viewportSize().width;
      if (!box || box.x < 0 || box.x + box.width > vw + 0.5) throw new Error(`first day card is cut off (x ${box && Math.round(box.x)}, w ${box && Math.round(box.width)}, view ${vw})`);
    },
  }),
  // Days on target: counted against each day's own target, with the band in words.
  stubbed('66b-reports-on-target', {
    ops: OPS, path: '/trends?tab=food',
    async fn(page, h) {
      const row = (await (await must(page.locator('[data-testid="on-target-calories"]'), 'calories on target')).innerText()).replace(/\s+/g, ' ').trim();
      if (row !== 'Calories 2 of 4 days') throw new Error(`calories on target reads "${row}"`);
      await must(page.locator('[data-testid="on-target-band"]'), 'the band in words');
      await scrollToSection(page, h, '[data-testid="meal-breakdown"]', 88);
    },
  }),
  // Nothing logged: ONE empty state, in the app's own words, instead of a card each saying so.
  stubbed('66c-reports-empty', {
    ops: EMPTY_OPS, path: '/trends?tab=food',
    async fn(page, h) {
      // Said ONCE, in one place: no AI notes, no per-card empties, no averages.
      await absent(page.locator('[data-testid="reports-ai-notes"]'), 'AI notes on Food');
      await absent(page.locator('[data-testid^="average-"]'), 'the average tiles');
      await absent(page.getByText(/Nothing stands out/), '"Nothing stands out"');
      const empty = await must(page.locator('[data-testid="reports-empty"]'), 'the one empty state');
      const text = (await empty.first().innerText()).replace(/\s+/g, ' ');
      if (!/Nothing logged in the last 7 days/.test(text)) throw new Error(`empty state reads "${text}"`);
      if (!/Log a few days and you’ll see how they compare here\./.test(text)) throw new Error(`empty state reads "${text}"`);
      await must(empty.first().getByRole('link', { name: 'Log food' }), 'its "Log food" link');
      await scrollToSection(page, h, '[data-testid="reports-empty"]', 120);
    },
  }),
  // Activity › Your last 90 days: the header's window line, then the cards (07s and 07t shoot the groups).
  stubbed('66d-activity-90-days-header', {
    ops: OPS, path: '/trends?tab=activity', wait: 2000,
    async fn(page, h) {
      await must(page.locator('[data-testid="trend-restingHR"]'), 'resting HR card');
      // The header names the week the cards compare with. It said "Sep 11–17"
      // above cards that each said "vs Sep 16–22" (d-fixes): the cards that
      // share the header's week say no dates of their own.
      const header = await page.locator('[data-testid="body-recovery-window"]').innerText();
      const garmin = ['restingHR', 'hrv', 'sleepScore', 'sleepHours', 'intensity', 'steps', 'stress'];
      const cards = await page.locator(garmin.map((k) => `[data-testid="trend-${k}"]`).join(', ')).allInnerTexts();
      if (cards.length !== garmin.length) throw new Error(`expected ${garmin.length} Garmin cards, saw ${cards.length}`);
      h.log(`header: ${header}`);
      // A card whose own history forces a different week still names it; the
      // header's week is the one most cards share, so those are the minority.
      const own = cards.filter((t) => /\bvs [A-Z][a-z]{2} \d/.test(t)).map((t) => t.match(/vs [^\n]+/)[0]);
      h.log(`cards naming their own week: ${JSON.stringify(own)}`);
      if (own.length * 2 >= cards.length) throw new Error(`most cards name a different week from the header ("${header}"): ${JSON.stringify(own)}`);
      const span = (header.match(/\(([^)]+)\)|week of ([^.]+)\./) || []).slice(1).find(Boolean);
      if (!span) throw new Error(`the header names no week: "${header}"`);
      if (own.some((v) => v.includes(span))) throw new Error(`a card repeats the header's week ${span}`);
      await scrollToSection(page, h, '#body-recovery', 88);
    },
  }),
  // Today's AI card opened on the weekly note: the content and its footer line.
  stubbed('69-home-ai-week', {
    ops: { ...OPS, GetWeeklyInsightReport: WEEKLY },
    path: '/dashboard',
    async fn(page, h) {
      await (await must(page.getByRole('button', { name: 'This week', exact: true }), 'the This week chip')).click();
      await h.settle(1200);
      const foot = await must(page.locator('[data-testid="ai-note-footer"]'), 'footer line');
      if (!/Written by AI from your last 7 days of food logs/.test(await foot.first().innerText())) throw new Error('footer does not say what it was written from');
      await foot.first().scrollIntoViewIfNeeded();
      await scrollToSection(page, h, '[data-testid="ai-note-footer"]', 0);
    },
  }),
];

// ── Blood pressure ──────────────────────────────────────────────────────
// 14 readings over the last 7 days: 7 elevated (126/78), 6 stage 1 (131/80),
// and the newest a normal 118/74 this morning at 7:42.
const BP14 = [
  { id: 'bp-now', systolic: 118, diastolic: 74, pulse: 64, measured_at: at(0, 7, 42), log_date: `${daysAgoIso(0)}T00:00:00.000Z` },
  ...Array.from({ length: 7 }, (_, i) => ({ id: `bp-e${i}`, systolic: 126, diastolic: 78, pulse: 66, measured_at: at((i % 6) + 1, 8, 10 + i), log_date: `${daysAgoIso((i % 6) + 1)}T00:00:00.000Z` })),
  ...Array.from({ length: 6 }, (_, i) => ({ id: `bp-s${i}`, systolic: 131, diastolic: 80, pulse: 68, measured_at: at(i + 1, 19, 30 + i), log_date: `${daysAgoIso(i + 1)}T00:00:00.000Z` })),
].map((b) => ({ __typename: 'BloodPressure', notes: null, formatted_date: b.log_date.slice(0, 10), status: null, ...b }));
const BP_OPS = { ...OPS, GetBps: { bloodPressures: BP14 } };

const DUPLICATE_ERROR = (r) => {
  let op = null;
  try { op = JSON.parse(r.request().postData() || '{}').operationName; } catch { /* not ours */ }
  if (op !== 'AddBp') return r.fallback();
  return json(r, { data: null, errors: [{ message: 'Duplicate blood pressure reading', extensions: { code: 'BP_DUPLICATE' } }] });
};

const openBpDialog = async (page, h) => {
  const fab = await must(page.locator('[data-testid="add-bp-fab"]'), 'Log BP button');
  await fab.click();
  await h.settle(800);
  return must(page.getByRole('dialog'), 'BP dialog');
};

const bloodPressure = [
  // The BP page: the week's average and its count, last reading, the trend and what it compared.
  stubbed('67-bp-week', {
    ops: BP_OPS, path: '/blood-pressure', wait: 1800,
    async fn(page) {
      const head = await must(page.locator('[data-testid="bp-headline"]'), 'headline');
      const words = (await head.innerText()).replace(/\s+/g, ' ').trim();
      if (!/^Your average for the last 7 days is a little high\. Your last reading, today 7:42\s?AM, was normal\.$/.test(words)) throw new Error(`headline: ${words}`);
      const label = (await (await must(page.locator('[data-testid="bp-now-label"]'), 'the label over the big number')).innerText()).trim();
      if (label !== 'Average, last 7 days') throw new Error(`bp-now-label reads "${label}"`);
      const last = await must(page.locator('[data-testid="bp-last-reading"]'), 'last reading');
      if (!/Last reading\s*118\/74 · normal · today 7:42\s?AM/.test((await last.innerText()).replace(/\s+/g, ' '))) throw new Error(`last reading: ${await last.innerText()}`);
      const count = (await (await must(page.locator('[data-testid="bp-now-count"]'), 'the reading count')).innerText()).trim();
      if (count !== 'from 14 readings') throw new Error(`the count reads "${count}"`);
      await must(page.locator('[data-testid="bp-trend-basis"]'), 'what the trend compared');
      for (const want of ['Average, last 30 days', 'Trend, last 30 days']) {
        await must(page.getByText(want, { exact: true }).first(), `the "${want}" row`);
      }
      // At the very bottom of the page the "Log BP" button covers nothing:
      // the page leaves room under its last card (d-fixes).
      await page.evaluate(() => {
        const main = document.querySelector('main');
        if (main) main.scrollTop = main.scrollHeight;
        window.scrollTo(0, document.body.scrollHeight);
      });
      await page.waitForTimeout(500);
      const fab = await page.locator('[data-testid="add-bp-fab"]').boundingBox();
      if (fab) {
        const covered = await page.evaluate(({ x, y, w, hh }) => {
          const hits = [];
          // The Label's panels are plain bordered boxes (primitives/Surface.jsx
          // marks each one); with none found this check would prove nothing.
          const panels = document.querySelectorAll('main [data-fg-panel="card"], main .MuiCard-root, main [class*="MuiPaper-root"]');
          if (!panels.length) return ['no panels found to check'];
          panels.forEach((el) => {
            const r = el.getBoundingClientRect();
            if (r.width && r.x < x + w && x < r.right && r.y < y + hh && y < r.bottom) hits.push(`${Math.round(r.y)}-${Math.round(r.bottom)}`);
          });
          return hits;
        }, { x: fab.x, y: fab.y, w: fab.width, hh: fab.height });
        if (covered.length) throw new Error(`at the bottom, Log BP covers a card: ${covered.join(', ')}`);
        await page.evaluate(() => { const m = document.querySelector('main'); if (m) m.scrollTop = 0; window.scrollTo(0, 0); });
        await page.waitForTimeout(300);
      }
    },
  }),
  // The readings by range: the range toggle above, "Readings by range, last N days", and a labelled bar per range (no donut).
  stubbed('67a-bp-donut', {
    ops: BP_OPS, path: '/blood-pressure', wait: 1800,
    async fn(page, h) {
      await must(page.locator('[data-testid="bp-range-toggle"]'), 'range toggle');
      const title = await must(page.locator('[data-testid="bp-donut-title"]'), 'donut title');
      // The plan's window: it opened on 7 days (d-fixes).
      if ((await title.innerText()).trim() !== 'Readings by range, last 30 days') throw new Error(`donut title: ${await title.innerText()}`);
      await must(page.locator('[data-testid="bp-donut-legend"]'), 'legend');
      const toggleTop = (await page.locator('[data-testid="bp-range-toggle"]').boundingBox()).y;
      const titleTop = (await title.boundingBox()).y;
      if (toggleTop > titleTop) throw new Error('the range toggle is below the donut');
      // Labelled bars, not a donut: every range says its own name and a count
      // in words, and the colour only agrees with them.
      const rows = page.locator('[data-testid="bp-range-row"]');
      const n = await rows.count();
      if (n < 2) throw new Error(`expected a row per range with readings, saw ${n}`);
      const texts = (await rows.allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim());
      const bad = texts.filter((t) => !/^[A-Za-z][A-Za-z0-9 ,/()-]*\s\d+ readings?$/.test(t));
      if (bad.length) throw new Error(`range rows without a name and a count in words: ${JSON.stringify(bad)}`);
      const total = texts.reduce((a2, t) => a2 + Number(/(\d+) readings?$/.exec(t)[1]), 0);
      if (total !== 14) throw new Error(`the rows count ${total} readings, wanted the 14 in the window: ${JSON.stringify(texts)}`);
      await absent(page.locator('[data-testid="bp-donut-legend"]').locator('xpath=preceding-sibling::div[@role="img"]'), 'a donut chart');
      await absent(page.locator('[data-testid="bp-donut-tooltip"]'), 'a donut tooltip');
      await scrollToSection(page, h, '[data-testid="bp-range-toggle"]', 88);
    },
  }),
  // The BP dialog (phone): three numbers, the time, and Save in the footer.
  stubbed('68-bp-dialog', {
    ops: BP_OPS, path: '/blood-pressure', wait: 1800, viewports: ['phone'], dialog: true,
    async fn(page, h) {
      const dialog = await openBpDialog(page, h);
      await must(dialog.getByLabel('Top number (systolic)'), 'systolic');
      await must(dialog.getByLabel('Bottom number (diastolic)'), 'diastolic');
      await must(dialog.locator('[data-testid="thumb-save"]'), 'Save in the footer');
    },
  }),
  // Same reading saved twice in a minute: the gateway says BP_DUPLICATE, and the form names both times with "Save as <time>".
  stubbed('68a-bp-dialog-duplicate', {
    ops: BP_OPS, path: '/blood-pressure', wait: 1800, viewports: ['phone'], dialog: true,
    rest: { '**/graphql': DUPLICATE_ERROR },
    async fn(page, h) {
      const dialog = await openBpDialog(page, h);
      await dialog.getByLabel('Top number (systolic)').fill('128');
      await dialog.getByLabel('Bottom number (diastolic)').fill('82');
      await dialog.getByRole('button', { name: /^save$/i }).click();
      await h.settle(1200);
      const note = await must(dialog.locator('[data-testid="bp-duplicate"]'), 'the duplicate note');
      const text = (await note.first().innerText()).replace(/\s+/g, ' ');
      if (!/You already have a reading at .+\. If this is a second one, it will be saved as .+\./.test(text)) throw new Error(`duplicate note reads "${text}"`);
      const second = dialog.getByRole('button', { name: 'Save as a second reading', exact: true });
      await must(second, 'the "Save as a second reading" button');
      if ((await second.count()) !== 1) throw new Error('more than one "Save as a second reading" button');
      await absent(dialog.getByRole('button', { name: /^save as \d/i }), 'a "Save as <time>" button');
      await absent(dialog.getByRole('button', { name: /^save$/i }), 'a plain Save beside the second-reading button');
      // The note must sit wholly above the footer's button, never under it.
      const nb = await note.first().boundingBox();
      const fb = await second.boundingBox();
      if (!nb || !fb || nb.y + nb.height > fb.y + 0.5) throw new Error(`the duplicate note (bottom ${Math.round((nb?.y ?? 0) + (nb?.height ?? 0))}) is not above the footer (top ${Math.round(fb?.y ?? 0)})`);
    },
  }),
];

// Google Health connected, "Compare with Garmin" open: the one-metric-at-a-
// time table Chef reads before switching his numbers to Google. Made-up
// numbers. One day differs, today is partial, one day has no Garmin reading.
const GH_STATUS = { success: true, data: { configured: true, connected: true, status: 'active', source: 'garmin', lastSyncAt: at(0, 7, 30), lastSyncError: null } };
const GH_DAYS = Array.from({ length: 14 }, (_, i) => {
  const date = daysAgoIso(13 - i);
  const steps = 7000 + i * 213;
  const google = { steps, distanceM: steps * 0.78, totalKcal: 2500 + i * 9, restingHr: 54 + (i % 3), sleepMin: 410 + i * 3 };
  if (i === 5) return { date, partial: false, google, garmin: null, agree: { steps: null, distanceM: null, totalKcal: null, restingHr: null, sleepMin: null } };
  const off = i === 9 ? 0.06 : 0.005;
  const garmin = { steps: Math.round(steps * (1 + off)), distanceM: google.distanceM, totalKcal: google.totalKcal + 20, restingHr: google.restingHr, sleepMin: google.sleepMin + 5 };
  return { date, partial: i === 13, google, garmin, agree: { steps: i !== 9, distanceM: true, totalKcal: true, restingHr: true, sleepMin: true } };
});
const GH_COMPARE = { success: true, data: { start: GH_DAYS[0].date, end: GH_DAYS[13].date, garmin: { available: true }, tolerance: {}, days: GH_DAYS } };
settingsScenes.push(
  stubbed('61g-settings-google-compare', {
    ...SETTINGS_PAGE,
    rest: {
      '**/api/google-health/status': (r) => json(r, GH_STATUS),
      '**/api/google-health/compare*': (r) => json(r, GH_COMPARE),
    },
    async fn(page, h) {
      const toggle = await must(page.locator('[data-testid="google-health-compare-toggle"]'), 'the "Compare with Garmin" button');
      await toggle.click();
      await must(page.locator('[data-testid="google-health-compare"]'), 'the comparison table');
      if ((await toggle.getAttribute('aria-expanded')) !== 'true') throw new Error('the compare toggle is open but not aria-expanded');
      const summary = (await (await must(page.locator('[data-testid="google-health-compare-summary"]'), 'the summary line')).innerText()).trim();
      if (summary !== 'Steps: close on 12 of 13 days with both readings.') throw new Error(`the summary reads "${summary}"`);
      await must(page.getByText('differs', { exact: true }), 'the "differs" verdict in words');
      await must(page.getByText(/\(so far\)$/), 'today marked "(so far)"');
      await scrollToSection(page, h, '[data-testid="google-health-compare-summary"]', 80);
    },
  }),
);

// An account set to Google: Today's steps come from the fitnessgeek backend's
// REST seam, not the gateway (Gemmy #3140 finding 1). The gateway fixture
// still says 8,421; the seam says 6,543. Made-up numbers.
const GH_ON_GOOGLE = { success: true, data: { ...GH_STATUS.data, source: 'google' } };
const GH_DAILY = { success: true, data: { date: daysAgoIso(0), steps: 6543, activeCalories: null, totalCalories: 1900, distanceM: 5100, restingHR: 55, heartRate: null, weightLbs: null, sleepMinutes: 401, source: 'google', missing: false, partial: true, stale: false } };
settingsScenes.push(
  stubbed('61h-today-on-google', {
    ops: CHEF,
    path: '/dashboard',
    rest: {
      '**/api/google-health/status': (r) => json(r, GH_ON_GOOGLE),
      '**/api/fitness/garmin/daily/**': (r) => json(r, GH_DAILY),
    },
    async fn(page, h) {
      const steps = await must(page.getByText('6,543', { exact: true }), 'Google\'s 6,543 steps on Today');
      await absent(page.getByText('8,421', { exact: true }), 'the gateway\'s 8,421 steps on a Google account');
      await steps.first().scrollIntoViewIfNeeded();
      await h.settle(300);
    },
  }),
);

// Signed out: the opposite of every other scene. The session reads (/api/me
// and the refresh behind it) answer 401, so the app has no user and /login
// shows its card. Page-scoped; dropped again in teardown.
const signedOut = (r) => json(r, { error: 'Unauthorized' }, 401);
settingsScenes.push(
  stubbed('62z-login-signed-out', {
    path: '/login',
    viewports: ['phone', 'desktop'],
    rest: { '**/api/me': signedOut, '**/api/auth/refresh': signedOut },
    async fn(page) {
      await must(page.locator('[data-testid="login-page"]'), 'the Login card');
      await must(page.getByText('FitnessGeek').first(), 'the FitnessGeek name');
      await must(page.getByText('Sign in to keep your food, weight and health in one place.'), 'the tagline');
      if (await page.getByText(/GeekSuite/).count()) throw new Error('the Login card still names GeekSuite');
      await must(page.getByRole('button', { name: 'Sign in', exact: true }), '"Sign in"');
      await must(page.getByRole('button', { name: 'Create an account', exact: true }), '"Create an account"');
      if (!/\/login$/.test(new URL(page.url()).pathname)) throw new Error(`left /login for ${page.url()}`);
    },
  }),
);

export const scenes = [
  ...settingsScenes,
  ...quickTarget,
  ...medications,
  ...reports,
  ...bloodPressure,
];
export const tail = [];

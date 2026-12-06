// TodoGeek — Phase 1 "stupid simple" + the Red Pen identity
// (apps/todogeek/DOCS/SIMPLE_PLAN.md). Three views and search; everything
// else redirects to Today, and the redirect scenes FAIL (throw) if it does not.

import { json } from '../../lib/net.mjs';

// On a phone the grips are behind "Reorder" (3.16); a desktop and a tablet
// (wave 3: a 590px row has room for them) have them always.
const startReorder = async (page, h) => {
  if (!h.isPhone || h.isTablet) return;
  const toggle = page.locator('[data-reorder-toggle]').first();
  if (!(await toggle.count())) throw new Error('no Reorder toggle on the phone Today');
  await toggle.click();
  await page.waitForTimeout(250);
};

const expectPath = async (page, want) => {
  const path = new URL(page.url()).pathname;
  if (path !== want) throw new Error(`expected to land on ${want}, got ${path}`);
};

// A touch swipe, held mid-gesture: synthetic pointer events with
// pointerType 'touch' (the row ignores mouse drags).
async function holdSwipe(page, rowText, dx) {
  const words = page.getByRole('button', { name: new RegExp(rowText, 'i') }).first();
  if (!(await words.count())) return false;
  const box = await words.boundingBox();
  const y = box.y + box.height / 2;
  const x = box.x + Math.min(160, box.width / 2);
  await words.evaluate((el, { x, y, dx }) => {
    const fire = (type, cx) => el.dispatchEvent(new PointerEvent(type, {
      bubbles: true, cancelable: true, pointerId: 7, pointerType: 'touch', isPrimary: true, clientX: cx, clientY: y, button: 0,
    }));
    fire('pointerdown', x);
    for (let i = 1; i <= 6; i += 1) fire('pointermove', x + (dx * i) / 6);
  }, { x, y, dx });
  return true;
}

// ── Tablet (wave 3, 2026-11-16). These THROW when the tablet layout is missing. ──
const railChecks = async (page) => {
  const rail = page.locator('[data-geek-nav-rail]');
  if (!(await rail.count())) throw new Error('no rail on the tablet');
  for (const name of ['Today', 'Upcoming', 'Done', 'Search']) {
    if (!(await rail.getByRole('link', { name, exact: true }).count())) throw new Error(`the rail has no ${name}`);
  }
  if (await page.locator('[data-geek-bottom-nav]').count()) throw new Error('a tab bar beside the rail');
  if (await page.getByRole('button', { name: /open navigation|menu/i }).count()) throw new Error('a hamburger beside the rail');
};
const inlineTimeChecks = async (page) => {
  if (await page.locator('[data-row-when="column"]').count()) throw new Error('a row time is still a right-hand column');
  if (!(await page.locator('[data-row-when="inline"]').count())) throw new Error('no row time next to the words');
};

const tabletScenes = [
  {
    // Portrait: rail, a capped column, the time beside the words, the add box
    // docked BESIDE the rail and as wide as the column.
    name: '70-tablet-today-rail',
    goto: '/today',
    wait: 1500,
    viewports: ['tablet-portrait'],
    async setup(page) {
      await railChecks(page);
      await inlineTimeChecks(page);
      const dock = await page.locator('[data-add-dock]').boundingBox();
      if (!dock) throw new Error('no docked add box in portrait');
      if (dock.x < 72) throw new Error(`the add box starts at ${dock.x}px, under the rail`);
      const col = await page.locator('[data-add-dock-column]').boundingBox();
      if (col.width > 641) throw new Error(`the add box is ${col.width}px wide`);
      const page_ = await page.locator('[data-pen-page]').first().boundingBox();
      if (page_.width > 641) throw new Error(`the page column is ${page_.width}px wide`);
    },
  },
  {
    name: '71-tablet-upcoming-rail',
    goto: '/upcoming',
    wait: 1400,
    viewports: ['tablet-portrait'],
    async setup(page) {
      await railChecks(page);
      await inlineTimeChecks(page);
    },
  },
  {
    // From 1024px: list | task. Nothing open yet: the placeholder.
    name: '72-two-pane-empty',
    goto: '/today',
    wait: 1500,
    viewports: ['tablet-landscape', 'desktop'],
    async setup(page) {
      if (!(await page.locator('[data-geek-two-pane="split"]').count())) throw new Error('Today is not two panes at this width');
      if (!(await page.locator('[data-task-detail-empty]').count())) throw new Error('no placeholder in the empty detail pane');
    },
  },
  {
    // A task tapped: its editor in the right pane, the list still beside it.
    name: '73-two-pane-open',
    goto: '/today',
    wait: 1500,
    viewports: ['tablet-landscape', 'desktop'],
    async setup(page) {
      const list = page.getByRole('region', { name: 'Today’s list' });
      await list.getByRole('button', { name: /^write the retro notes/i }).first().click();
      await page.waitForTimeout(400);
      const detail = page.getByRole('region', { name: 'Task', exact: true });
      if (!(await detail.getByRole('form', { name: /^edit write the retro notes/i }).count())) throw new Error('the editor did not open in the detail pane');
      if (await list.getByRole('form', { name: /^edit /i }).count()) throw new Error('the editor also opened under the row');
      await page.mouse.move(5, 5);
    },
  },
];

export const scenes = [
  ...tabletScenes,
  { name: '01-today', goto: '/today', wait: 1500 },
  {
    // What is late is shown in place under "3 late" (2026-11-29; it used to
    // be folded behind "3 carried over"), with "Remove dates" for several.
    name: '02-today-late',
    goto: '/today',
    wait: 1400,
    async setup(page) {
      const late = page.locator('[data-late]');
      if (!(await late.count())) throw new Error('no late section on Today');
      if (!(await late.locator('[data-row-id]').count())) throw new Error('the late rows are not on the page');
      if (!(await late.getByText(/days? late/i).count())) throw new Error('a late row does not say how late');
      if (!(await page.getByRole('button', { name: 'Remove dates', exact: true }).count())) throw new Error('no "Remove dates" for several late tasks');
      if (await page.getByRole('button', { name: /carried over/i }).count()) throw new Error('the carried-over fold is back');
    },
  },
  {
    // The add box underlining what it understood, as you type it.
    name: '03-add-box-parsing',
    goto: '/today',
    wait: 1400,
    async setup(page) {
      const box = page.getByRole('textbox', { name: /^new task$/i }).first();
      if (!(await box.count())) return false;
      await box.click();
      await page.keyboard.type('call Dana tomorrow 2pm #work !high');
      await page.waitForTimeout(300);
    },
    teardown: async (page) => {
      const box = page.getByRole('textbox', { name: /^new task$/i }).first();
      await box.fill('');
      await page.keyboard.press('Escape');
    },
  },
  {
    // A row tapped open: the inline editor, no dialog.
    name: '04-inline-editor',
    goto: '/today',
    wait: 1400,
    async setup(page) {
      const words = page.getByRole('button', { name: /^write the retro notes/i }).first();
      if (!(await words.count())) return false;
      await words.click();
      await page.waitForTimeout(400);
    },
  },
  { name: '05-upcoming', goto: '/upcoming', wait: 1400 },
  { name: '06-done', goto: '/done', wait: 1400 },
  {
    // A tag chosen: "All", the tag, and the tags inside it to narrow to.
    name: '07-tag-filter',
    goto: '/today',
    wait: 1400,
    async setup(page) {
      const chip = page.getByRole('button', { name: /^#house$/ }).first();
      if (!(await chip.count())) return false;
      await chip.click();
      await page.waitForTimeout(300);
    },
  },
  {
    name: '08-all-tags-sheet',
    goto: '/today',
    wait: 1400,
    viewports: ['phone'],
    async setup(page) {
      const all = page.getByRole('button', { name: /^all tags…$/i }).first();
      if (!(await all.count())) return false;
      await all.click();
      await page.waitForTimeout(600);
    },
    teardown: (page, h) => h.esc(),
  },
  {
    // With a tag on: "Also tagged: 3 notes · 2 things", opened.
    name: '08b-also-tagged-sheet',
    goto: '/today',
    wait: 1400,
    viewports: ['phone'],
    async setup(page) {
      const chip = page.getByRole('button', { name: /^#house$/ }).first();
      if (!(await chip.count())) return false;
      await chip.click();
      const line = page.getByRole('button', { name: /^also tagged/i }).first();
      await line.waitFor({ timeout: 3000 }).catch(() => {});
      if (!(await line.count())) return false;
      await line.click();
      await page.waitForTimeout(600);
    },
    teardown: (page, h) => h.esc(),
  },
  {
    // Typing a tag in the add box: the matching tags under it.
    name: '08c-add-box-tag-offer',
    goto: '/today',
    wait: 1400,
    async setup(page) {
      const box = page.getByRole('textbox', { name: 'New task' }).first();
      if (!(await box.count())) return false;
      await box.click();
      await box.pressSequentially('Call the roofer #ho');
      await page.waitForTimeout(400);
      if (!(await page.locator('[data-tag-complete]').count())) return false;
    },
  },
  { name: '09-search', goto: '/search?q=dana', wait: 1400 },
  {
    // Swipe left, held: "Tomorrow" revealed behind the row.
    name: '10-swipe-tomorrow',
    goto: '/today',
    wait: 1400,
    viewports: ['phone'],
    probe: false,
    async setup(page) {
      if (!(await holdSwipe(page, '^review dana', -110))) return false;
      await page.waitForTimeout(150);
    },
  },
  {
    // Long swipe left, held: "Pick a date".
    name: '11-swipe-pick-date',
    goto: '/today',
    wait: 1400,
    viewports: ['phone'],
    probe: false,
    async setup(page) {
      if (!(await holdSwipe(page, '^review dana', -230))) return false;
      await page.waitForTimeout(150);
    },
  },
  {
    // Pick a date, from the keyboard: j to the first row, d.
    name: '12-pick-a-date',
    goto: '/today',
    wait: 1400,
    viewports: ['desktop'],
    async setup(page) {
      await page.keyboard.press('j');
      await page.keyboard.press('d');
      await page.waitForTimeout(600);
      if (!(await page.getByRole('dialog').count())) return false;
    },
    teardown: (page, h) => h.esc(),
  },
  {
    name: '13-help',
    goto: '/today',
    wait: 1200,
    async setup(page) {
      const help = page.getByRole('button', { name: /how to write a task/i }).first();
      if (!(await help.count())) return false;
      await help.click();
      await page.waitForTimeout(600);
    },
    teardown: (page, h) => h.esc(),
  },
  // ── Private tasks (2026-10-01). These THROW when the words leak. ──
  {
    // Desktop: hidden by default — an eye-slash and an ink bar, and the words
    // nowhere on the page (not just invisible: not in the DOM).
    name: '40-private-hidden',
    goto: '/today',
    wait: 1400,
    async setup(page) {
      const hidden = page.getByRole('button', { name: 'Private task, hidden. Activate to show.' });
      if (!(await hidden.count())) throw new Error('no hidden private row on the desktop Today');
      const html = await page.content();
      if (/write-up for David|Before the 1:1/.test(html)) throw new Error('a private task’s words are in the desktop DOM');
    },
  },
  {
    // Desktop: clicked — the words in place, the eye-slash now a Hide button.
    name: '41-private-revealed',
    goto: '/today',
    wait: 1400,
    async setup(page) {
      const hidden = page.getByRole('button', { name: 'Private task, hidden. Activate to show.' }).first();
      if (!(await hidden.count())) throw new Error('no hidden private row to reveal');
      await hidden.click();
      await page.waitForTimeout(250);
      if (!(await page.getByText('Finish the write-up for David').count())) throw new Error('reveal did not show the words');
      if (!(await page.getByRole('button', { name: 'Hide private task' }).count())) throw new Error('no Hide button once revealed');
      // Leave the pointer off the row so the shot shows the row, not the hover strip.
      await page.mouse.move(5, 5);
    },
  },
  {
    // Phone: masked too, until tapped (D5) — it used to show the words.
    name: '42-private-phone',
    goto: '/today',
    wait: 1400,
    viewports: ['phone'],
    async setup(page) {
      if (await page.getByText('Finish the write-up for David').count()) throw new Error('the phone showed a private task');
      const hidden = page.getByRole('button', { name: 'Private task, hidden. Activate to show.' }).first();
      if (!(await hidden.count())) throw new Error('no hidden private row on the phone');
      await hidden.scrollIntoViewIfNeeded();
    },
  },
  {
    // The add box: "(private)" typed, underlined, and said in the grey line.
    // Its Private button left the add box 2026-11-29 (UX review §2).
    name: '43-add-box-private',
    goto: '/today',
    wait: 1400,
    async setup(page) {
      const box = page.getByRole('textbox', { name: /^new task$/i }).first();
      if (!(await box.count())) return false;
      await box.click();
      await page.keyboard.type('Fire Jane (private) friday #manager');
      await page.waitForTimeout(300);
      if (await page.getByRole('checkbox', { name: 'Private', exact: true }).count()) throw new Error('the Private button is back in the add box');
      if (!(await page.locator('[data-add-overlay] [data-kind="private"]').count())) throw new Error('(private) is not underlined');
      const preview = (await page.locator('[data-add-preview]').first().textContent()) || '';
      if (!/private/.test(preview)) throw new Error('the grey line does not say "private"');
    },
    teardown: async (page) => {
      const box = page.getByRole('textbox', { name: /^new task$/i }).first();
      await box.fill('');
      await page.keyboard.press('Escape');
    },
  },
  // ── Today's manual order (2026-10-29). These THROW when the grips or the move are missing. ──
  {
    // A grip at the end of every Today row; the words where they were.
    name: '50-today-grips',
    goto: '/today',
    wait: 1400,
    async setup(page, h) {
      await startReorder(page, h);
      const today = page.getByRole('region', { name: 'Today', exact: true });
      const grips = await today.locator('[data-drag-handle]').count();
      const rows = await today.locator('[data-row-id]').count();
      if (!rows || grips !== rows) throw new Error(`Today: ${grips} grips for ${rows} rows`);
      if (!(await today.getByRole('button', { name: 'Move Pick up the dry cleaning' }).count())) {
        throw new Error('no "Move <words>" grip on Today');
      }
      await page.mouse.move(5, 5);
    },
  },
  {
    // One list (2026-11-29): the tasks with no date are in it, with grips;
    // there is no Anytime section, and the late rows have no grip.
    name: '51-undated-in-the-list',
    goto: '/today',
    wait: 1400,
    async setup(page, h) {
      await startReorder(page, h);
      if (await page.getByRole('region', { name: 'Anytime' }).count()) throw new Error('the Anytime section is back');
      const today = page.getByRole('region', { name: 'Today', exact: true });
      const undated = today.getByRole('button', { name: 'Move Sharpen the mower blades' });
      if (!(await undated.count())) throw new Error('a task with no date is not in Today’s list with a grip');
      if (await page.locator('[data-late] [data-drag-handle]').count()) throw new Error('a late row has a grip');
      await undated.scrollIntoViewIfNeeded();
      await page.mouse.move(5, 5);
    },
  },
  {
    // Desktop: j selects the first Today task, Alt+↓ moves it one place
    // down — the page says so, and the order is saved for today.
    name: '52-reorder-alt-down',
    goto: '/today',
    wait: 1400,
    viewports: ['desktop'],
    async setup(page) {
      const today = page.getByRole('region', { name: 'Today', exact: true });
      const before = await today.locator('[data-row-id]').evaluateAll((els) => els.map((el) => el.dataset.rowId));
      const saved = page.waitForRequest((r) => /SaveDailyTaskOrder/.test(r.postData() || ''), { timeout: 3000 });
      // The late rows come first in the key order and do not move: step past them.
      const late = await page.locator('[data-late] [data-row-id]').count();
      for (let i = 0; i <= late; i += 1) await page.keyboard.press('j');
      await page.keyboard.press('Alt+ArrowDown');
      await saved;
      await page.waitForTimeout(250);
      const after = await today.locator('[data-row-id]').evaluateAll((els) => els.map((el) => el.dataset.rowId));
      if (after[0] !== before[1] || after[1] !== before[0]) throw new Error(`Alt+↓ did not move the first task down: ${before.join()} → ${after.join()}`);
      const said = await page.locator('[data-order-said]').textContent();
      if (!/^Moved ‘.+’ to position 2 of \d+\.$/.test(said || '')) throw new Error(`live region said "${said}"`);
    },
  },
  {
    // Phone, mid-drag: a finger rests on the grip of the first Today task
    // (past the hold), then moves down two rows. Shot while still held.
    name: '53-reorder-mid-drag',
    goto: '/today',
    wait: 1400,
    viewports: ['phone'],
    async setup(page, h) {
      await startReorder(page, h);
      const grip = page.getByRole('region', { name: 'Today', exact: true }).locator('[data-drag-handle]').first();
      if (!(await grip.count())) throw new Error('no grip to hold');
      await grip.scrollIntoViewIfNeeded();
      const box = await grip.boundingBox();
      const x = box.x + box.width / 2;
      const y = box.y + box.height / 2;
      const fire = (type, cy, target) => page.evaluate(({ type, x, cy, target }) => {
        const el = target ? document.querySelector('section[aria-label="Today"] [data-drag-handle]') : window;
        el.dispatchEvent(new PointerEvent(type, {
          bubbles: true, cancelable: true, pointerId: 9, pointerType: 'touch', isPrimary: true, clientX: x, clientY: cy, button: 0,
        }));
      }, { type, x, cy, target });
      await fire('pointerdown', y, true);
      await page.waitForTimeout(300); // past HOLD_MS
      for (let i = 1; i <= 8; i += 1) {
        await fire('pointermove', y + i * 14, false);
        await page.waitForTimeout(30);
      }
      await page.waitForTimeout(250);
      const lifted = await page.locator('section[aria-label="Today"] li[data-row-id]').first().evaluate((el) => getComputedStyle(el).transform);
      const moved = await page.locator('section[aria-label="Today"] li[data-row-id]').evaluateAll((els) => els.some((el) => getComputedStyle(el).transform !== 'none'));
      if (!moved) throw new Error(`holding and moving the grip did not drag a row (${lifted})`);
    },
  },
  {
    // The phone's pick-a-date sheet, opened by a long swipe left (released).
    name: '62-date-sheet-phone',
    goto: '/today',
    wait: 1400,
    viewports: ['phone'],
    async setup(page) {
      const words = page.getByRole('button', { name: /^review dana/i }).first();
      const box = await words.boundingBox();
      const y = box.y + box.height / 2;
      const x = box.x + Math.min(160, box.width / 2);
      await words.evaluate((el, { x, y }) => {
        const fire = (type, cx) => el.dispatchEvent(new PointerEvent(type, {
          bubbles: true, cancelable: true, pointerId: 8, pointerType: 'touch', isPrimary: true, clientX: cx, clientY: y, button: 0,
        }));
        fire('pointerdown', x);
        for (let i = 1; i <= 6; i += 1) fire('pointermove', x - (240 * i) / 6);
        fire('pointerup', x - 240);
      }, { x, y });
      await page.waitForTimeout(600);
      if (!(await page.getByRole('dialog', { name: /move to/i }).count())) throw new Error('the date sheet did not open');
    },
    teardown: (page, h) => h.esc(),
  },
  {
    // A repeating task with a change: Save is "Save this one" / "Save every
    // one" in the editor's footer, one tap, no dialog (review 2026-11-18 #3).
    // Enter asks the question above them; that is the state drawn.
    name: '63-repeating-task',
    goto: '/today',
    wait: 1400,
    async setup(page) {
      await page.getByRole('button', { name: /^take the vitamins/i }).first().click();
      await page.waitForTimeout(500);
      await page.getByRole('checkbox', { name: 'Important', exact: true }).first().click();
      const thisOne = await page.getByRole('button', { name: 'Save this one', exact: true }).count();
      const everyOne = await page.getByRole('button', { name: 'Save every one', exact: true }).count();
      if (!thisOne || !everyOne) throw new Error('no "Save this one" / "Save every one" on a changed repeating task');
      // The editor's own Task field: in two panes the right pane is ALSO a
      // region labelled "Task", and getByLabel found it first.
      await page.locator('[data-pen-editor]').first().getByLabel('Task', { exact: true }).press('Enter');
      await page.waitForTimeout(300);
      if (!(await page.getByText(/this task repeats/i).count())) throw new Error('Enter did not ask which ones to save');
      if (await page.getByRole('dialog', { name: /recurring/i }).count()) throw new Error('the old scope dialog opened');
    },
  },
  {
    // A note has no checkbox and a passed time is marked; neither counts as a to-do.
    name: '64-note-and-passed',
    goto: '/today',
    wait: 1400,
    async setup(page) {
      if (await page.getByRole('checkbox', { name: /gate code/i }).count()) throw new Error('a note has a checkbox');
      if (!(await page.locator('[data-record-glyph="-"]').count())) throw new Error('no note glyph');
      if (!(await page.locator('[data-time-passed="true"]').count())) throw new Error('a passed time is not marked');
      await page.locator('[data-record-glyph="-"]').first().scrollIntoViewIfNeeded();
    },
  },
  // ── Repeats and reminders, made obvious (2026-11-29, UX review §3 §4). These THROW when a part is missing. ──
  {
    // A repeating row carries ↻; any task's editor has a Repeats menu, in words.
    name: '65-repeats-menu',
    goto: '/today',
    wait: 1400,
    async setup(page) {
      if (!(await page.locator('[data-repeat-mark]').count())) throw new Error('no ↻ on the repeating row');
      const words = page.getByRole('button', { name: /^write the retro notes/i }).first();
      if (!(await words.count())) return false;
      await words.click();
      await page.waitForTimeout(500);
      const repeats = page.locator('[data-pen-editor]').first().getByLabel('Repeats', { exact: true });
      if (!(await repeats.count())) throw new Error('no Repeats menu on a task that does not repeat yet');
      await repeats.click();
      await page.waitForTimeout(400);
      for (const name of ['Never', 'Every day', 'Weekdays (Mon–Fri)']) {
        if (!(await page.getByRole('option', { name, exact: true }).count())) throw new Error(`the Repeats menu has no "${name}"`);
      }
      if (await page.getByText(/RRULE|FREQ=/).count()) throw new Error('rule text on screen');
    },
    teardown: (page, h) => h.esc(),
  },
  {
    // Plain words in the add box: the repeat underlined and said in the grey line.
    name: '66-add-box-repeat',
    goto: '/today',
    wait: 1400,
    async setup(page) {
      const box = page.getByRole('textbox', { name: /^new task$/i }).first();
      if (!(await box.count())) return false;
      await box.click();
      await page.keyboard.type('call mum every monday #family');
      await page.waitForTimeout(300);
      if (!(await page.locator('[data-add-overlay] [data-kind="recurrence"]').count())) throw new Error('"every monday" is not underlined');
      const preview = (await page.locator('[data-add-preview]').first().textContent()) || '';
      if (!/every Monday/.test(preview)) throw new Error(`the grey line does not say the repeat: "${preview}"`);
    },
    teardown: async (page) => {
      const box = page.getByRole('textbox', { name: /^new task$/i }).first();
      await box.fill('');
      await page.keyboard.press('Escape');
    },
  },
  {
    // Upcoming: the add box is there too (§11); on a phone each day is a line above its rows (§10).
    name: '67-upcoming-add',
    goto: '/upcoming',
    wait: 1400,
    async setup(page, h) {
      if (!(await page.getByRole('textbox', { name: /^new task$/i }).count())) throw new Error('no add box on Upcoming');
      if (h.isPhone && !h.isTablet && !(await page.locator('[data-day-line]').count())) throw new Error('the phone Upcoming still has the numeral column');
      if (await page.getByRole('navigation', { name: 'Filter by tag' }).count() === 0) throw new Error('Upcoming lost its tag chips');
    },
  },
  {
    // Search: no tag chips (§8); `#work` typed is the filter.
    name: '68-search-tag',
    goto: '/search?q=%23work',
    wait: 1400,
    async setup(page) {
      if (await page.getByRole('navigation', { name: 'Filter by tag' }).count()) throw new Error('tag chips on Search');
    },
  },
  {
    // Nothing on the list at all.
    name: '60-today-empty',
    probe: true,
    async setup(page, h) {
      await page.route('**/graphql', (r) => {
        const body = r.request().postData() || '';
        if (r.request().method() === 'POST' && /GetAllTasks/.test(body)) return json(r, { data: { allTasks: [] } });
        return r.fallback();
      });
      await page.goto(h.base + '/today', { waitUntil: 'networkidle' });
      await page.waitForTimeout(1200);
      const ok = (await page.getByText(/nothing to do/i).count()) && (await page.getByText('0 to do · 0 done').count());
      if (!ok) {
        await page.unroute('**/graphql');
        throw new Error('empty Today should say "Nothing to do" and 0 to do · 0 done once loaded');
      }
    },
    async teardown(page) { await page.unroute('**/graphql'); },
  },
  {
    // The list could not be loaded: said, with Retry — not "Nothing due today".
    name: '61-load-error',
    async setup(page, h) {
      await page.route('**/graphql', (r) => {
        const body = r.request().postData() || '';
        if (r.request().method() === 'POST' && /GetAllTasks/.test(body)) return json(r, { errors: [{ message: 'Service unavailable' }], data: null }, 503);
        return r.fallback();
      });
      await page.goto(h.base + '/today', { waitUntil: 'networkidle' });
      await page.waitForTimeout(1500);
      const drawnEmpty = await page.getByText(/nothing due today/i).count();
      const hasRetry = await page.getByRole('button', { name: 'Retry' }).count();
      // Said once, in plain words: no second toast in the server's words (review 2026-11-18 #10).
      const serverWords = await page.getByText(/service unavailable/i).count();
      if (drawnEmpty || !hasRetry || serverWords) {
        await page.unroute('**/graphql'); // the runner skips teardown after a throw
        throw new Error(drawnEmpty ? 'a failed load was drawn as "Nothing due today"'
          : !hasRetry ? 'no Retry on a failed load' : 'a failed load was toasted in the server’s words too');
      }
    },
    async teardown(page) { await page.unroute('**/graphql'); },
  },
  // Retired screens: their URLs land on Today. These throw if they do not.
  ...['/review', '/plan/weekly', '/plan/monthly', '/plan/backlog', '/habits', '/collections/c1', '/templates', '/tags', '/settings', '/tasks/daily'].map((from) => ({
    name: `20-redirect${from.replace(/\//g, '-')}`,
    viewports: ['phone'],
    probe: false,
    async setup(page, h) {
      await page.goto(h.base + from, { waitUntil: 'networkidle' });
      await page.waitForTimeout(400);
      await expectPath(page, '/today');
      return false; // checked, not shot
    },
  })),
  {
    // The signature, caught mid-cross-off: the square filled red, the strike
    // drawn through the words, the row still in place, the Undo toast up.
    // The page clock is frozen so the row cannot leave before the shot; CSS
    // transitions still run in real time. LAST: a fake clock outlives it.
    // Not axe-probed: axe runs on timers, and the paused clock would hang it.
    // The same rows are probed ticked-off in 06-done and open in 01-today.
    name: '30-crossed-off',
    probe: false,
    async setup(page, h) {
      await page.clock.install();
      await page.goto(h.base + '/today', { waitUntil: 'networkidle' });
      await page.waitForTimeout(1200);
      const box = page.getByRole('checkbox', { name: /^done: review dana/i }).first();
      if (!(await box.count())) return h.log('no checkbox for the PR row') ?? false;
      // An installed clock still ticks; pausing it is what holds the row.
      await page.clock.pauseAt(new Date(Date.now() + 2000));
      await box.click();
      await page.clock.runFor(50);
      await page.waitForTimeout(700);
      const held = await page.locator('[data-crossed="true"]').count();
      if (!held) throw new Error('the ticked row did not stay in place, crossed off');
    },
  },
];

export const waivers = [
];

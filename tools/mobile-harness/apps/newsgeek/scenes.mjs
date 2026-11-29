// NewsGeek (County Gazette): Today (the ranked front page, `/`, Around Arkansas last), a section
// page (`/s/:section`), Everything (`/everything`, N0's Latest), Sources, Source detail, the Add a
// source sheet, the Source sheet and Settings (DOCS/NEWSGEEK_PLAN.md "Screens", "Reader-added sources"). Deep
// links everywhere; fixture modes ride on the URL (?__fixture=empty | nonadmin |
// free, ?__discover=nofeed | existing), see fixtures.mjs.

// Open the Add sheet, paste a link, "Find feed", wait for the answer.
const addSheet = (link) => async (page, h) => {
  const btn = page.getByRole('button', { name: /^add a source$/i });
  if (!(await btn.count())) return false;
  await btn.first().click();
  await h.settle(700);
  if (!link) return undefined;
  await page.getByLabel(/link to the site or a story/i).fill(link);
  await page.getByRole('button', { name: /^find feed$/i }).click();
  await page.locator('[data-testid="add-source-sheet"]:not([data-phase="discovering"])').waitFor({ timeout: 5000 });
  await h.settle(600);
  return undefined;
};
const scrollTo = (selector) => async (page, h) => {
  const el = page.locator(selector);
  if (!(await el.count())) return false;
  await el.first().scrollIntoViewIfNeeded();
  await page.evaluate(() => window.scrollBy(0, -80));
  await h.settle(400);
  return undefined;
};

// A story's ⋯ menu → "Source settings": the Source sheet.
const sourceSheet = (publisher) => async (page, h) => {
  const story = page.locator('[data-testid="article"]').filter({ hasText: publisher }).first();
  if (!(await story.count())) return false;
  await story.getByRole('button', { name: /^More for/ }).click();
  const item = page.getByRole('menuitem', { name: 'Source settings' });
  await item.waitFor({ timeout: 5000 });
  await item.click();
  await page.locator('[data-testid="source-sheet"] [data-testid^="sheet-"]').first().waitFor({ timeout: 5000 });
  await h.settle(700);
  return undefined;
};

// The Source sheet, scrolled to "Open stories with" (plan "Opening").
const sheetOpenWith = (publisher) => async (page, h) => {
  if ((await sourceSheet(publisher)(page, h)) === false) return false;
  const control = page.locator('[data-testid="source-sheet"] [data-testid="open-with-control"]');
  await control.waitFor({ timeout: 5000 });
  await control.scrollIntoViewIfNeeded();
  await h.settle(400);
  return undefined;
};

// Source page → Edit → the "Skip URLs matching" section (admins only);
// `bad` adds a row with that text and leaves it, so its error shows.
const editPathRules = (bad) => async (page, h) => {
  const edit = page.getByRole('button', { name: /^edit$/i });
  if (!(await edit.count())) return false;
  await edit.first().click();
  const group = page.getByTestId('path-rules');
  await group.waitFor({ timeout: 5000 });
  await h.settle(500);
  if (bad) {
    await group.getByRole('button', { name: /add (another|a) pattern/i }).click();
    const rows = group.getByRole('textbox');
    await rows.last().fill(bad);
    await rows.last().blur();
  }
  await group.scrollIntoViewIfNeeded();
  await h.settle(400);
  return undefined;
};

export const scenes = [
  { name: '01-latest', goto: '/everything', wait: 1600 },
  { name: '02-latest-local', goto: '/everything?section=local', wait: 1600 },
  { name: '03-latest-empty', goto: '/everything?__fixture=empty', wait: 1600 },
  { name: '04-sources-admin', goto: '/sources', wait: 1600 },
  { name: '05-sources-reader', goto: '/sources?__fixture=nonadmin', wait: 1600 },
  { name: '06-source-failing', goto: '/sources/s-katv', wait: 1600 },
  {
    name: '07-add-source',
    goto: '/sources',
    wait: 1400,
    // The Add sheet, idle, as an admin ("Enter the feed by hand" shows).
    setup: addSheet(''),
    teardown: (page, h) => h.esc(),
  },
  // "Free to read" on: the switch set, "14 paywalled stories hidden" under the tabs.
  { name: '08-latest-free-to-read', goto: '/everything?__fixture=free', wait: 1600 },
  { name: '09-source-paywall', goto: '/sources/s-mal', wait: 1600 },
  // Reader-added sources: the Sources sections and Suggested, as a reader.
  { name: '10-sources-others', goto: '/sources?__fixture=nonadmin', wait: 1600, setup: scrollTo('#sources-others') },
  { name: '11-sources-turned-off', goto: '/sources?__fixture=nonadmin', wait: 1600, setup: scrollTo('#sources-off') },
  { name: '12-sources-suggested', goto: '/sources?__fixture=nonadmin', wait: 1600, setup: scrollTo('#sources-suggested') },
  // The Add sheet: a preview, no feed, already here.
  { name: '13-add-preview', goto: '/sources?__fixture=nonadmin', wait: 1400, setup: addSheet('magnoliareporter.com'), teardown: (page, h) => h.esc() },
  { name: '14-add-nofeed', goto: '/sources?__fixture=nonadmin&__discover=nofeed', wait: 1400, setup: addSheet('examplehardware.com'), teardown: (page, h) => h.esc() },
  { name: '15-add-existing', goto: '/sources?__fixture=nonadmin&__discover=existing', wait: 1400, setup: addSheet('hopestar.com'), teardown: (page, h) => h.esc() },
  // The adder's view of their own source: Check now, Edit, Retire, "Added by you".
  { name: '16-source-adder', goto: '/sources/s-gurdon?__fixture=nonadmin', wait: 1600 },
  // An admin on a reader's source: "On for everyone", "Added by Heather".
  { name: '17-source-admin-reader-added', goto: '/sources/s-hope', wait: 1600 },
  // Settings → Open-with links (two example.com templates).
  { name: '18-settings', goto: '/settings', wait: 1600 },
  // A story's ⋯ menu: "Open at publisher", then the reader's links.
  {
    name: '19-article-menu',
    goto: '/',
    wait: 1600,
    async setup(page, h) {
      const btn = page.getByTestId('article-menu-button');
      if (!(await btn.count())) return false;
      await btn.nth(1).click();
      await h.settle(500);
      return undefined;
    },
    teardown: (page, h) => h.esc(),
  },
  // …and a reader with none: "Add open-with links…".
  {
    name: '20-article-menu-empty',
    goto: '/?__fixture=nonadmin',
    wait: 1600,
    async setup(page, h) {
      const btn = page.getByTestId('article-menu-button');
      if (!(await btn.count())) return false;
      await btn.nth(1).click();
      await h.settle(500);
      return undefined;
    },
    teardown: (page, h) => h.esc(),
  },
  // The Source sheet (plan "Source sheet"): a direct, paywalled source the
  // reader subscribes to ("Keeps it when Free to read is on" set heavier)…
  { name: '21-source-sheet-direct', goto: '/', wait: 1600, setup: sourceSheet('Malvern Daily Record'), teardown: (page, h) => h.esc() },
  // …and a story that came through Google News: hide / subscribe by domain.
  { name: '22-source-sheet-aggregator', goto: '/', wait: 1600, setup: sourceSheet('Magnolia Reporter'), teardown: (page, h) => h.esc() },
  // "More from this source": Latest filtered, the "Showing: … ×" chip.
  { name: '23-latest-filtered', goto: '/everything?source=s-ark', wait: 1600 },
  // Settings → Publishers: a subscribed source, a subscribed domain, two hidden.
  { name: '24-settings-publishers', goto: '/settings', wait: 1600, setup: scrollTo('#settings-publishers') },
  // …and a reader who has set none: the empty states.
  { name: '25-settings-publishers-empty', goto: '/settings?__fixture=nonadmin', wait: 1600, setup: scrollTo('#settings-publishers') },
  // Today (2026-10-11): the front page — Local, State, National, World, Tech,
  // why-chips, "More <section> →", the end line.
  // `freshPage`: a new tab, so no scroll position is remembered from the
  // scenes before it (sessionStorage is per tab) — this is the top of the
  // front page, the nameplate over the lead story (UX review 2026-11-18, 10).
  { name: '26-today', goto: '/', wait: 1600, freshPage: true },
  // …further down: State and National, their More links.
  { name: '27-today-sections', goto: '/', wait: 1600, setup: scrollTo('[data-section="national"]') },
  // …the end of the paper.
  { name: '28-today-end', goto: '/', wait: 1600, setup: scrollTo('[data-testid="today-end"]') },
  // …nothing yet.
  { name: '29-today-empty', goto: '/?__fixture=empty', wait: 1600 },
  // A section page from "More Local →": newest first, no flags.
  { name: '30-section-local', goto: '/s/local', wait: 1600 },
  // Settings → Home places: Chef's ring, closest first; move up/down, remove, add.
  { name: '31-settings-home-places', goto: '/settings', wait: 1600 },
  // …a reader with no ring.
  { name: '32-settings-home-places-empty', goto: '/settings?__fixture=nonadmin', wait: 1600 },
  // The Source sheet's Priority on Today (The Arkadelphian is a favorite).
  {
    name: '33-source-sheet-priority',
    goto: '/',
    wait: 1600,
    async setup(page, h) {
      if ((await sourceSheet('The Arkadelphian')(page, h)) === false) return false;
      await page.locator('[data-testid="source-sheet"] [data-testid="priority-control"]').scrollIntoViewIfNeeded();
      await h.settle(400);
      return undefined;
    },
    teardown: (page, h) => h.esc(),
  },
  // A source's page: Priority on Today under I subscribe (KATV is Less).
  { name: '34-source-priority-less', goto: '/sources/s-katv?__fixture=nonadmin', wait: 1600 },
  // Feed hygiene: copies of one headline, "Also in KATV +1", opened. Since overnight 2026-11-29 a
  // story with a page links straight to it ("Also in … · All coverage →", scene 53), so the opened
  // list is seen where an item has no story page of its own: a telling on the story page.
  {
    name: '35-today-also-in',
    goto: '/story/st-tariff',
    wait: 1600,
    async setup(page, h) {
      const btn = page.getByRole('button', { name: 'Also in KATV +1' });
      if (!(await btn.count())) return false;
      await btn.first().click();
      await page.locator('[data-testid="article"]').filter({ has: btn }).first().scrollIntoViewIfNeeded();
      await page.evaluate(() => window.scrollBy(0, -120));
      await h.settle(400);
      return undefined;
    },
  },
  // The admin's source form: "Skip URLs matching", two patterns…
  { name: '36-source-path-rules', goto: '/sources/s-ark', wait: 1600, setup: editPathRules(), teardown: (page, h) => h.esc() },
  // …and a pattern that doesn't compile, marked where it is.
  { name: '37-source-path-rule-error', goto: '/sources/s-ark', wait: 1600, setup: editPathRules('^/(press'), teardown: (page, h) => h.esc() },
  // The source page lists them read-only, for a reader too.
  // (Under "Feed details" since overnight 2026-11-29, shut on a healthy source: open it first.)
  {
    name: '38-source-path-rules-reader',
    goto: '/sources/s-ark?__fixture=nonadmin',
    wait: 1600,
    async setup(page, h) {
      const toggle = page.getByRole('button', { name: 'Feed details' });
      if (!(await toggle.count())) return false;
      await toggle.first().click();
      return scrollTo('[data-testid="detail-path-rules"]')(page, h);
    },
  },
  // Around Arkansas (2026-10-11): the last section of Today…
  { name: '39-today-around', goto: '/', wait: 1600, setup: scrollTo('[data-section="around"]') },
  // …and its section page.
  { name: '40-section-around', goto: '/s/around', wait: 1600 },
  // Opening (2026-10-11): the Source sheet's "Open stories with" — a direct
  // source that opens with "Example reader"…
  { name: '41-source-sheet-open-with', goto: '/', wait: 1600, setup: sheetOpenWith('Malvern Daily Record'), teardown: (page, h) => h.esc() },
  // …a publisher through Google News, keyed by domain ("for magnoliareporter.com")…
  { name: '42-source-sheet-open-with-domain', goto: '/', wait: 1600, setup: sheetOpenWith('Magnolia Reporter'), teardown: (page, h) => h.esc() },
  // …and a reader with no open-with links: disabled, "Add open-with links in Settings".
  { name: '43-source-sheet-open-with-none', goto: '/?__fixture=nonadmin', wait: 1600, setup: sheetOpenWith('Malvern Daily Record'), teardown: (page, h) => h.esc() },
  // Settings → Reading: "Open stories in a new tab".
  { name: '44-settings-reading', goto: '/settings', wait: 1600, setup: scrollTo('#settings-reading') },
  // Settings → Publishers → Open with: the overrides, each with "Use original".
  { name: '45-settings-openers', goto: '/settings', wait: 1600, setup: scrollTo('[data-testid="publisher-openers"]') },
  // Wave 3 (2026-11-16): a failed load is never an empty paper — Today and
  // Everything say the paper didn't arrive, with Try again…
  { name: '46-today-error', goto: '/?__fixture=error', wait: 1600 },
  { name: '47-everything-error', goto: '/everything?__fixture=error', wait: 1600 },
  // …and an "Older stories" failure is said at the foot of the list, with Try again.
  {
    name: '48-older-stories-failed',
    goto: '/everything?__fixture=olderfail',
    wait: 1600,
    async setup(page, h) {
      const btn = page.getByRole('button', { name: 'Older stories' });
      if (!(await btn.count())) return false;
      await btn.first().scrollIntoViewIfNeeded();
      await btn.first().click();
      await page.getByTestId('older-failed').waitFor({ timeout: 5000 });
      await page.getByTestId('older-failed').scrollIntoViewIfNeeded();
      await h.settle(400);
      return undefined;
    },
  },
  // UX review 2026-11-18. Free to read on Today: the dateline says
  // paywalled stories are left out…
  { name: '49-today-free-to-read', goto: '/?__fixture=free', wait: 1600, freshPage: true },
  // …and when that empties the paper, says so and offers the switch.
  { name: '50-today-free-empty', goto: '/?__fixture=freeempty', wait: 1600 },
  // A story's ⋯ menu on the phone, now with "Share…" (or "Copy link").
  {
    name: '51-article-menu-share',
    goto: '/everything',
    wait: 1600,
    async setup(page, h) {
      const btn = page.getByTestId('article-menu-button');
      if (!(await btn.count())) return false;
      await btn.first().click();
      await h.settle(500);
      return undefined;
    },
    teardown: (page, h) => h.esc(),
  },
  // Sources → "Find a source" with a name typed: every section narrowed.
  {
    name: '52-sources-find',
    goto: '/sources',
    wait: 1600,
    async setup(page, h) {
      const field = page.getByLabel('Find a source');
      if (!(await field.count())) return false;
      await field.fill('malvern');
      await h.settle(400);
      return undefined;
    },
  },
  // Stories (2026-11-27). Today now leads with Top Stories (scene 26 shows it).
  // Overnight 2026-11-29: a story's coverage line is one link, "Also in PBS NewsHour +4 · All
  // coverage →", straight to the story page (it was a list to open first).
  { name: '53-also-in-all-coverage', goto: '/', wait: 1600, freshPage: true, setup: scrollTo('[data-testid="all-coverage"]') },
  // The story page: the headline, "12 sources · National", every telling.
  { name: '54-story', goto: '/story/st-tariff', wait: 1600 },
  // A story that has aged out of the paper.
  { name: '55-story-gone', goto: '/story/st-none', wait: 1600 },
  // Overnight 2026-11-29: a healthy source's page, its diagnostics shut under "Feed details".
  { name: '56-source-feed-details-shut', goto: '/sources/s-ark?__fixture=nonadmin', wait: 1600, setup: scrollTo('[data-testid="feed-details"]') },
];

export const waivers = [];

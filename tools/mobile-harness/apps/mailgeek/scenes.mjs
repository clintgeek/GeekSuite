// MailGeek: the inbox PWA, walked over a recording of its demo mailbox
// (fixtures.mjs). Every scene starts from the list and opens what it needs,
// the way a person does: the app keeps the open letter in history state, not
// in the address, so there is nothing to deep-link to.
//
// record.mjs walks these same scenes against the demo server to make the
// recording. A scene that asks the inbox for something new needs a new one.

const row = (page, text) => page.locator('[data-row]', { hasText: text }).first();

async function open(page, h, text) {
  await row(page, text).click();
  await page.getByRole('button', { name: 'Reply', exact: true }).first().waitFor({ timeout: 8000 });
  await h.settle(900);
}

async function search(page, h, words) {
  const toggle = page.getByRole('button', { name: 'Search mail' });
  if (await toggle.count()) {
    await toggle.first().click();
    await h.settle(300);
  }
  const box = page.getByPlaceholder('Search your mail').first();
  await box.fill(words);
  await box.press('Enter');
  await page.getByText(/match(es)? for/).first().waitFor({ timeout: 8000 });
  await h.settle(500);
}

async function folder(page, h, name) {
  await page.getByRole('combobox').first().click();
  await page.getByRole('option', { name: new RegExp(`^${name}`) }).click();
  // The list of that folder, or its empty state: whichever it has.
  await page.locator('[data-folder-shown]').or(page.getByText('No messages.')).or(page.locator('[data-row]')).first().waitFor({ timeout: 8000 });
  await h.settle(900);
}

async function compose(page, h) {
  await page.getByRole('button', { name: 'New message' }).first().click();
  await page.getByPlaceholder('Write your message').waitFor({ timeout: 8000 });
  await h.settle(500);
}

export const scenes = [
  { name: '01-list', goto: '/', wait: 1500 },
  {
    // A conversation of six: five folded rows, the newest open, three pictures.
    name: '02-conversation',
    goto: '/',
    setup: (page, h) => open(page, h, 'Shed roof this weekend?'),
  },
  {
    name: '03-conversation-earlier-letter',
    goto: '/',
    async setup(page, h) {
      await open(page, h, 'Shed roof this weekend?');
      await page.locator('[data-folded-more]').click();
      await h.settle(300);
      await page.locator('[data-folded]').nth(1).click();
      await h.settle(1200);
    },
  },
  {
    name: '04-picture-open',
    goto: '/',
    async setup(page, h) {
      await open(page, h, 'Shed roof this weekend?');
      await page.getByRole('button', { name: /^Open picture / }).first().click();
      await page.getByRole('button', { name: 'Close picture' }).waitFor({ timeout: 8000 });
      await h.settle(900);
    },
    teardown: (page, h) => h.esc(),
  },
  {
    // The letter with the quote: a PDF on its chip.
    name: '05-pdf-chip',
    goto: '/',
    async setup(page, h) {
      await open(page, h, 'Quote for the kitchen shelving');
      await page.locator('[data-folded]').first().click();
      await h.settle(1200);
    },
  },
  {
    name: '06-pdf-open',
    goto: '/',
    async setup(page, h) {
      await open(page, h, 'Quote for the kitchen shelving');
      await page.locator('[data-folded]').first().click();
      await h.settle(1200);
      await page.getByRole('button', { name: /^Open .*\.pdf/i }).first().click();
      await page.getByRole('button', { name: 'Close PDF' }).waitFor({ timeout: 8000 });
      await page.locator('canvas[data-page]').first().waitFor({ timeout: 15000 });
      await h.settle(900);
    },
    teardown: (page, h) => h.esc(),
  },
  {
    // An HTML letter with remote pictures, hidden until asked for.
    name: '07-newsletter-images-hidden',
    goto: '/',
    setup: (page, h) => open(page, h, 'Issue 214'),
  },
  {
    // An HTML letter that sets its own font and ground.
    name: '08-receipt',
    goto: '/',
    setup: (page, h) => open(page, h, 'Your receipt from Fenwick'),
  },
  {
    name: '09-long-subject',
    goto: '/',
    setup: (page, h) => open(page, h, 'Minutes from Tuesday'),
  },
  {
    name: '10-search-all-mail',
    goto: '/',
    setup: (page, h) => search(page, h, 'shed'),
  },
  {
    name: '11-search-nothing',
    goto: '/',
    async setup(page, h) {
      const toggle = page.getByRole('button', { name: 'Search mail' });
      if (await toggle.count()) await toggle.first().click();
      const box = page.getByPlaceholder('Search your mail').first();
      await box.fill('zeppelin');
      await box.press('Enter');
      await page.getByText('Nothing matches.').waitFor({ timeout: 8000 });
      await h.settle(400);
    },
  },
  {
    name: '12-folder-menu',
    goto: '/',
    async setup(page, h) {
      await page.getByRole('combobox').first().click();
      await page.getByRole('option', { name: /Sent/ }).waitFor({ timeout: 8000 });
      await h.settle(400);
    },
    teardown: (page, h) => h.esc(),
  },
  { name: '13-sent', goto: '/', setup: (page, h) => folder(page, h, 'Sent') },
  { name: '14-drafts', goto: '/', setup: (page, h) => folder(page, h, 'Drafts') },
  { name: '14b-spam', goto: '/', setup: (page, h) => folder(page, h, 'Spam') },
  { name: '14c-trash', goto: '/', setup: (page, h) => folder(page, h, 'Trash') },
  {
    name: '15-selecting',
    goto: '/',
    async setup(page, h) {
      await page.getByRole('button', { name: 'Select messages' }).click();
      await h.settle(300);
      await row(page, 'Coastline Rail').click();
      await row(page, 'Hillcrest Primary').click();
      await page.getByRole('toolbar', { name: 'Actions for the selected messages' }).waitFor({ timeout: 8000 });
      await h.settle(400);
    },
    async teardown(page, h) {
      const done = page.getByRole('button', { name: 'Done selecting' });
      if (await done.count()) await done.click();
      await h.settle(200);
    },
  },
  {
    name: '16-compose',
    goto: '/',
    setup: (page, h) => compose(page, h),
    teardown: (page, h) => h.esc(),
  },
  {
    name: '17-compose-suggestions',
    goto: '/',
    async setup(page, h) {
      await compose(page, h);
      await page.getByPlaceholder('Name or address').first().fill('da');
      await page.getByRole('option', { name: /Dana Whitfield/ }).waitFor({ timeout: 8000 });
      await h.settle(300);
    },
    teardown: (page, h) => h.esc(),
  },
  {
    name: '18-reply',
    goto: '/',
    async setup(page, h) {
      await open(page, h, 'Sunday');
      await page.getByRole('button', { name: 'Reply', exact: true }).first().click();
      await page.getByPlaceholder('Write your message').waitFor({ timeout: 8000 });
      await h.settle(500);
    },
    teardown: (page, h) => h.esc(),
  },
  {
    // The suite's app switcher, from the top bar.
    name: '19-app-switcher',
    goto: '/',
    async setup(page, h) {
      await page.getByRole('button', { name: 'Switch app' }).first().click();
      await page.getByRole('menu', { name: 'Switch app' }).waitFor({ timeout: 8000 });
      await h.settle(400);
    },
    teardown: (page, h) => h.esc(),
  },
  {
    // A move says what it did in a toast, with Undo. On a phone the toast
    // sits above the list's foot, clear of the compose button. The teardown
    // takes the move back, so the demo mailbox ends the scene as it began.
    name: '20-archive-undo-toast',
    goto: '/',
    async setup(page, h) {
      await open(page, h, 'Hall keys');
      await page.getByRole('button', { name: 'Archive', exact: true }).first().click();
      await page.getByRole('button', { name: 'Undo' }).waitFor({ timeout: 8000 });
      await h.settle(400);
    },
    async teardown(page, h) {
      const undo = page.getByRole('button', { name: 'Undo' });
      if (await undo.count()) await undo.click();
      await h.settle(900);
    },
  },
  {
    // A letter 640px wide of its own: drawn smaller, whole, not scrolled sideways (R6).
    name: '21-wide-letter-fits',
    goto: '/',
    setup: (page, h) => open(page, h, 'Your tickets'),
  },
  {
    // The same letter alone over the whole screen.
    name: '22-letter-full-screen',
    goto: '/',
    setup: async (page, h) => {
      await open(page, h, 'Your tickets');
      await page.getByRole('button', { name: 'Full screen' }).click();
      await page.getByRole('button', { name: 'Leave full screen' }).waitFor({ timeout: 8000 });
      await h.settle(900);
    },
    teardown: async (page) => {
      const leave = page.getByRole('button', { name: 'Leave full screen' });
      if (await leave.count()) await leave.click();
    },
  },
  {
    // Move to any folder (DAILY_USE_SPEC D1): on a phone the menu rises from the foot.
    name: '23-move-menu',
    goto: '/',
    setup: async (page, h) => {
      await open(page, h, 'Hall keys');
      await page.getByRole('button', { name: 'Move to a folder' }).first().click();
      await page.getByRole('dialog', { name: 'Move to' }).waitFor({ timeout: 8000 });
      await h.settle(500);
    },
    teardown: async (page) => { await page.keyboard.press('Escape'); },
  },
  {
    // Empty Trash asks first (D2). The scene never says yes.
    name: '24-empty-trash-ask',
    goto: '/',
    setup: async (page, h) => {
      await folder(page, h, 'Trash');
      await page.getByRole('button', { name: 'Empty Trash' }).click();
      await page.getByRole('dialog', { name: 'Empty Trash?' }).waitFor({ timeout: 8000 });
      await h.settle(400);
    },
    teardown: async (page) => { await page.getByRole('button', { name: 'Cancel' }).click(); },
  },
  {
    // A calendar invite is a card above the letter (D4).
    name: '25-invite-card',
    goto: '/',
    setup: (page, h) => open(page, h, 'Winter concert: Thursday'),
  },
  {
    // Unsubscribe asks before the server tells the sender (D3). The scene never says yes.
    name: '26-unsubscribe-ask',
    goto: '/',
    setup: async (page, h) => {
      await open(page, h, 'Issue 214');
      await page.getByRole('button', { name: 'Unsubscribe' }).click();
      await page.getByRole('dialog', { name: 'Unsubscribe?' }).waitFor({ timeout: 8000 });
      await h.settle(400);
    },
    teardown: async (page) => { await page.getByRole('button', { name: 'Cancel' }).click(); },
  },
];

export const waivers = [
];

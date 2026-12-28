// Polish from the UI/UX review: search as a layer Back peels off (F15), one
// tab stop for the list and focus that follows the letter (F16), a folded
// recipients line (F18), where compose starts and what a refused send points
// at (F12, F23), the phone compose's title row (F8, F21), the compose's size
// (F30), the stacked layout's empty desk (F26), control edges (F29), the
// browser chrome's colour (F25), list semantics (F32) and the letter's frame
// at night.
import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';

vi.setConfig({ testTimeout: 15_000 });

const FOLDERS = [
  { path: 'INBOX', name: 'INBOX', specialUse: '\\Inbox', unseen: 2 },
  { path: 'Leer', name: 'Leer' },
];
const ME = [{ name: 'Clint', address: 'me@x.test' }];
const crowd = ['ann', 'bob', 'cy', 'dee', 'eve'].map((n) => ({ name: '', address: `${n}@x.test` }));
const msg = (uid, subject, extra = {}) => ({ uid, subject, from: [{ name: 'Ann', address: 'ann@x.test' }], to: ME, cc: [], date: '2026-12-24T10:00:00Z', seen: true, flagged: false, attachments: [], blockedImages: 0, text: `body of ${subject}`, ...extra });
const LISTS = { INBOX: [msg(1, 'First'), msg(2, 'Second', { to: crowd.slice(0, 3), cc: crowd.slice(3) }), msg(3, 'Third')], Leer: [] };
const ID = { id: 'clint', address: 'clint@clintgeek.com', name: 'Clint' };
const state = { identities: [ID] };

vi.mock('../api.js', () => ({
  api: {},
  getSendSetup: vi.fn(async () => {
    if (!state.identities) throw Object.assign(new Error('off'), { response: { status: 503 } });
    return { identities: state.identities, drafts: false };
  }),
  listFolders: vi.fn(async () => FOLDERS),
  listMessages: vi.fn(async (folder) => ({ total: LISTS[folder]?.length || 0, messages: LISTS[folder] || [] })),
  getMessage: vi.fn(async (folder, uid) => ({ ...(Object.values(LISTS).flat().find((m) => m.uid === uid)), folder })),
  setSeen: vi.fn(async () => {}), setFlagged: vi.fn(async () => {}), moveMessage: vi.fn(), notJunk: vi.fn(), bulkAction: vi.fn(),
  searchMessages: vi.fn(async (folder, q) => (q === 'zzz'
    ? { query: q, total: 0, truncated: false, messages: [] }
    : { query: q, total: 1, truncated: false, messages: [LISTS.INBOX[1]] })),
  getPushKey: vi.fn(), listPushDevices: vi.fn(async () => []), addPushDevice: vi.fn(), removePushDevice: vi.fn(), sendTestPush: vi.fn(),
}));
vi.mock('@geeksuite/auth', () => ({
  SecondFactorGate: ({ children }) => children,
  getMe: vi.fn(), loginRedirect: vi.fn(), startRefreshTimer: vi.fn(), stopRefreshTimer: vi.fn(), setupAxiosInterceptors: vi.fn(),
}));
const fake = { send: vi.fn(), draft: vi.fn(), recent: vi.fn(async () => []) };
vi.mock('../sendClient.js', async (orig) => ({ ...(await orig()), createSendClient: () => fake }));

const api = await import('../api.js');
const { Inbox } = await import('../App.jsx');
const { navOf, planFor, layersOf } = await import('../historyNav.js');
const { composeIsSheet } = await import('../layout.js');
const { setThemeColor } = await import('../ThemedApp.jsx');
const { createMailTheme } = await import('../theme/theme.js');
const { airmail } = await import('../theme/airmail.js');
const { default: MessageBody, FRAME_DIM, IFRAME_SANDBOX } = await import('../MessageBody.jsx');

const here = () => navOf(window.history.state);
const row = (subject) => screen.getByText(subject).closest('[data-row]');
async function start() {
  render(<Inbox user={{ id: 'u' }} />);
  await screen.findByText('First');
  await waitFor(() => expect(here()).toMatchObject({ folder: 'INBOX', depth: 0 }));
}
async function back() {
  window.history.back();
  await new Promise((r) => setTimeout(r, 20));
}
async function search(q) {
  // A phone opens the field from the top bar; a desktop always shows it.
  const toggle = screen.queryByRole('button', { name: 'Search mail' });
  if (toggle) fireEvent.click(toggle);
  const box = screen.getByRole('searchbox');
  fireEvent.change(box, { target: { value: q } });
  fireEvent.submit(box.closest('form'));
  await screen.findByText(q === 'zzz' ? 'Nothing matches.' : /1 match for/);
}

beforeEach(() => {
  window.history.replaceState({ before: 'app' }, '', '/');
  state.identities = [ID];
  vi.clearAllMocks();
});

describe('a search is a layer Back peels off (F15)', () => {
  it('historyNav counts it: a search is one layer, a letter opened from it a second', () => {
    expect(layersOf({ folder: 'INBOX', uid: null, searching: true })).toBe(1);
    expect(layersOf({ folder: 'INBOX', uid: 2, searching: true })).toBe(2);
    expect(planFor({ folder: 'INBOX', uid: null, selecting: false, searching: false, depth: 0 }, { folder: 'INBOX', uid: null, searching: true })).toEqual({ kind: 'push', depth: 1 });
    expect(planFor({ folder: 'INBOX', uid: null, selecting: false, searching: true, depth: 1 }, { folder: 'INBOX', uid: null, searching: false })).toEqual({ kind: 'back', by: 1 });
  });

  it('Back from the results ends the search and stays in the app', async () => {
    await start();
    const before = window.history.length;
    await search('sec');
    expect(screen.queryByText('First')).toBeNull();
    await waitFor(() => expect(here()).toMatchObject({ searching: true, depth: 1 }));
    expect(window.history.length).toBe(before + 1);
    await back();
    expect(await screen.findByText('First')).toBeInTheDocument();
    expect(screen.queryByText(/1 match for/)).toBeNull();
    expect(here()).toMatchObject({ searching: false, depth: 0 });
    expect(window.history.state.before).toBe('app');
  });

  it('a letter opened from the results is a second layer: Back closes it, Back again ends the search', async () => {
    await start();
    await search('sec');
    fireEvent.click(screen.getByText('Second'));
    await screen.findByText('body of Second');
    await waitFor(() => expect(here()).toMatchObject({ uid: 2, searching: true, depth: 2 }));
    await back();
    await waitFor(() => expect(screen.queryByText('body of Second')).toBeNull());
    expect(screen.getByText(/1 match for/)).toBeInTheDocument();
    await back();
    expect(await screen.findByText('First')).toBeInTheDocument();
    expect(window.history.state.before).toBe('app');
  });

  it('clearing the search by hand leaves no entry behind to fall back into', async () => {
    await start();
    await search('sec');
    await waitFor(() => expect(here()).toMatchObject({ searching: true, depth: 1 }));
    fireEvent.click(screen.getByLabelText('Clear search'));
    await screen.findByText('First');
    await waitFor(() => expect(here()).toMatchObject({ searching: false, depth: 0 }));
    expect(window.history.state.before).toBe('app');
  });

  it('on a phone the field has the only Clear search; a desktop keeps the one beside the count', async () => {
    await start();
    await search('sec');
    expect(screen.getAllByLabelText('Clear search')).toHaveLength(1);
    expect(screen.getAllByLabelText('Clear search')[0].closest('form')).not.toBeNull();
  });

  it('a desktop keeps the way out beside the count', async () => {
    globalThis.setViewportWidth(1280);
    await start();
    await search('sec');
    expect(screen.getAllByLabelText('Clear search')).toHaveLength(2);
  });

  it('nothing found: the pane says so, and where the search looked', async () => {
    await start();
    await search('zzz');
    expect(screen.getByText('Search looks in this folder only.')).toBeInTheDocument();
    expect(screen.queryByText('No messages.')).toBeNull();
  });
});

describe('the list is one tab stop (F16)', () => {
  it('one row can be tabbed to, the stamps none; arrows move, Home and End jump', async () => {
    await start();
    const rows = [...document.querySelectorAll('[data-row]')];
    expect(rows.map((r) => r.tabIndex)).toEqual([0, -1, -1]);
    for (const box of screen.getAllByRole('checkbox')) expect(box.tabIndex).toBe(-1);
    rows[0].focus();
    fireEvent.keyDown(rows[0], { key: 'ArrowDown' });
    expect(document.activeElement).toBe(rows[1]);
    expect([...document.querySelectorAll('[data-row]')].map((r) => r.tabIndex)).toEqual([-1, 0, -1]);
    fireEvent.keyDown(rows[1], { key: 'End' });
    expect(document.activeElement).toBe(rows[2]);
    fireEvent.keyDown(rows[2], { key: 'ArrowDown' });
    expect(document.activeElement).toBe(rows[2]);
    fireEvent.keyDown(rows[2], { key: 'Home' });
    expect(document.activeElement).toBe(rows[0]);
  });

  it('Space picks the row and opens nothing; Enter opens it', async () => {
    globalThis.setViewportWidth(1280);
    await start();
    const second = row('Second');
    second.focus();
    fireEvent.keyDown(second, { key: ' ' });
    fireEvent.keyUp(second, { key: ' ' });
    expect(await screen.findByText('1 selected')).toBeInTheDocument();
    expect(api.getMessage).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Done selecting' }));
    fireEvent.keyDown(row('Second'), { key: 'Enter' });
    expect(await screen.findByText('body of Second')).toBeInTheDocument();
  });

  it('on a phone, opening a letter moves focus to its subject, and Back returns it to the row', async () => {
    await start();
    fireEvent.click(screen.getByText('Second'));
    await screen.findByText('body of Second');
    const title = screen.getByRole('heading', { level: 1, name: 'Second' });
    await waitFor(() => expect(document.activeElement).toBe(title));
    fireEvent.click(screen.getByLabelText('Back to list'));
    await screen.findByText('First');
    expect(document.activeElement).toBe(row('Second'));
    expect(row('Second').tabIndex).toBe(0);
  });

  it('beside the list, opening a letter leaves focus in the list', async () => {
    globalThis.setViewportWidth(1280);
    await start();
    const second = row('Second');
    second.focus();
    fireEvent.click(second);
    await screen.findByText('body of Second');
    expect(document.activeElement).toBe(second);
  });
});

describe('list semantics (F32)', () => {
  it('the list has a heading, the unread count a role, and only list items inside the list', async () => {
    await start();
    expect(screen.getByRole('heading', { level: 2, name: 'Inbox messages' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: '2 unread' })).toBeInTheDocument();
    const list = document.querySelector('ul');
    expect([...list.children].every((el) => el.tagName === 'LI')).toBe(true);
  });

  it('an empty folder keeps to list items too', async () => {
    await start();
    fireEvent.mouseDown(screen.getByRole('combobox'));
    fireEvent.click(await screen.findByRole('option', { name: 'Leer' }));
    await screen.findByText('No messages.');
    const list = screen.getByText('No messages.').closest('ul');
    expect([...list.children].every((el) => el.tagName === 'LI')).toBe(true);
  });
});

describe('the recipients line (F18)', () => {
  it('a long To and Cc list is folded until asked for; a short one has no toggle', async () => {
    await start();
    fireEvent.click(screen.getByText('Second'));
    await screen.findByText('body of Second');
    const line = document.getElementById('reader-recipients');
    expect(line).toHaveTextContent('eve@x.test'); // still in the page for a screen reader and for find-in-page
    expect(getComputedStyle(line).overflow).toBe('hidden');
    const toggle = screen.getByRole('button', { name: 'Show all 5 recipients' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(toggle);
    expect(getComputedStyle(line).overflow).not.toBe('hidden');
    expect(screen.getByRole('button', { name: 'Show fewer' })).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(screen.getByLabelText('Back to list'));
    fireEvent.click(await screen.findByText('First'));
    await screen.findByText('body of First');
    expect(screen.queryByRole('button', { name: /recipients|Show fewer/ })).toBeNull();
  });
});

describe('the empty desk (F26)', () => {
  it('beside an empty folder there is one postmark, not two', async () => {
    globalThis.setViewportWidth(1280);
    await start();
    expect(screen.getByText('Pick a message.')).toBeInTheDocument();
    fireEvent.mouseDown(screen.getByRole('combobox'));
    fireEvent.click(await screen.findByRole('option', { name: 'Leer' }));
    await screen.findByText('No messages.');
    expect(screen.queryByText('Pick a message.')).toBeNull();
  });
});

describe('compose (F8, F12, F21, F23, F30)', () => {
  const openNew = async () => {
    await start();
    fireEvent.click(screen.getByLabelText('New message'));
    return screen.findByRole('dialog');
  };

  it('a new message starts in To', async () => {
    await openNew();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('To')));
  });

  it('a reply starts in the letter, above the quoted original', async () => {
    fake.draft.mockResolvedValue({ identityId: 'clint', to: [{ name: 'Ann', address: 'ann@x.test' }], cc: [], footer: null });
    await start();
    fireEvent.click(screen.getByText('First'));
    await screen.findByText('body of First');
    fireEvent.click(screen.getByLabelText('Reply'));
    const body = await screen.findByLabelText('Message');
    await waitFor(() => expect(document.activeElement).toBe(body));
    expect(body.selectionStart).toBe(0);
  });

  it('a send with nobody to go to marks the To line and moves focus there; editing it clears the mark', async () => {
    fake.send.mockResolvedValue({ outcome: 'invalid', code: 'no_recipients' });
    await openNew();
    const to = screen.getByLabelText('To');
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'hello' } });
    screen.getByLabelText('Message').focus();
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByText('Add at least one recipient.')).toBeInTheDocument();
    await waitFor(() => expect(to).toHaveAttribute('aria-invalid', 'true'));
    expect(document.activeElement).toBe(to);
    expect(to.closest('[data-error]')).not.toBeNull();
    fireEvent.change(to, { target: { value: 'bob@y.test' } });
    expect(to).not.toHaveAttribute('aria-invalid');
    expect(to.closest('[data-error]')).toBeNull();
  });

  it('another refusal does not point at To', async () => {
    fake.send.mockResolvedValue({ outcome: 'invalid', code: 'too_large' });
    await openNew();
    fireEvent.change(screen.getByLabelText('To'), { target: { value: 'bob@y.test' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(fake.send).toHaveBeenCalled());
    await screen.findByRole('status');
    expect(screen.getByLabelText('To')).not.toHaveAttribute('aria-invalid');
  });

  it('on a phone Send is in the title row, above the fields, with one Close and no foot to hide under the keyboard', async () => {
    const dialog = await openNew();
    const send = within(dialog).getByRole('button', { name: 'Send' });
    const to = within(dialog).getByLabelText('To');
    expect(send.compareDocumentPosition(to) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(send).toHaveStyle({ minHeight: '44px' });
    expect(within(dialog).getAllByRole('button', { name: 'Close' })).toHaveLength(1);
    expect(dialog.querySelector('.MuiDialogActions-root')).toBeNull();
    expect(within(dialog).getByRole('heading', { name: 'New message' })).toBeInTheDocument();
  });

  it('on a desktop Send and Close stay at the foot', async () => {
    globalThis.setViewportSize(1280, 800);
    const dialog = await openNew();
    const send = within(dialog).getByRole('button', { name: 'Send' });
    const to = within(dialog).getByLabelText('To');
    expect(send.compareDocumentPosition(to) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    expect(within(dialog).getAllByRole('button', { name: 'Close' })).toHaveLength(2);
    expect(send.closest('.MuiDialogActions-root')).not.toBeNull();
  });

  it('the one address you send from sits on the label grid like the lines under it', async () => {
    const dialog = await openNew();
    const from = within(dialog).getByText('From');
    expect(from.tagName).toBe('LABEL');
    expect(from.parentElement).toHaveTextContent('Fromclint@clintgeek.com');
  });

  it('is a sheet on a phone, upright or on its side, and a dialog from 600px wide', () => {
    expect(composeIsSheet({ width: 390, height: 844 })).toBe(true);
    expect(composeIsSheet({ width: 844, height: 390 })).toBe(true);
    expect(composeIsSheet({ width: 599, height: 900 })).toBe(true);
    expect(composeIsSheet({ width: 600, height: 960 })).toBe(false);
    expect(composeIsSheet({ width: 800, height: 1280 })).toBe(false);
    expect(composeIsSheet({ width: 1280, height: 800 })).toBe(false);
  });
});

describe('control edges (F29)', () => {
  it.each(['light', 'dark'])('an outlined button takes the control edge, not the row hairline (%s)', (mode) => {
    const theme = createMailTheme(mode);
    expect(theme.components.MuiButton.styleOverrides.outlined.borderColor).toBe(airmail[mode].border);
    expect(theme.components.MuiButton.styleOverrides.outlinedPrimary.borderColor).toBe(airmail[mode].border);
  });
});

describe("the browser's own chrome (F25)", () => {
  it('one theme-color tag, the paper of the mode on screen, whatever the phone itself prefers', () => {
    document.head.insertAdjacentHTML('beforeend', '<meta name="theme-color" content="#FFFDF9" media="(prefers-color-scheme: light)"><meta name="theme-color" content="#161D28" media="(prefers-color-scheme: dark)">');
    expect(setThemeColor('dark')).toBe(airmail.dark.paper);
    let tags = document.querySelectorAll('meta[name="theme-color"]');
    expect(tags).toHaveLength(1);
    expect(tags[0].getAttribute('content')).toBe(airmail.dark.paper);
    expect(tags[0].hasAttribute('media')).toBe(false);
    setThemeColor('light');
    tags = document.querySelectorAll('meta[name="theme-color"]');
    expect(tags).toHaveLength(1);
    expect(tags[0].getAttribute('content')).toBe(airmail.light.paper);
    tags[0].remove();
    setThemeColor('dark');
    expect(document.querySelector('meta[name="theme-color"]').getAttribute('content')).toBe(airmail.dark.paper);
    document.querySelector('meta[name="theme-color"]').remove();
  });
});

describe("the letter's frame at night", () => {
  const frame = (mode) => {
    render(<ThemeProvider theme={createMailTheme(mode)}><MessageBody html="<p>hi</p>" /></ThemeProvider>);
    return screen.getByTitle('Message');
  };
  it('is turned down a little in dark mode, by CSS on the frame alone', () => {
    const el = frame('dark');
    expect(getComputedStyle(el).filter).toBe(`brightness(${FRAME_DIM})`);
    expect(FRAME_DIM).toBeGreaterThanOrEqual(0.8);
    expect(FRAME_DIM).toBeLessThan(1);
    // The dimming adds nothing to the sandbox, and scripts stay off.
    expect(el.getAttribute('sandbox')).toBe(IFRAME_SANDBOX);
    expect(IFRAME_SANDBOX).toBe('allow-same-origin allow-popups allow-popups-to-escape-sandbox');
  });
  it('is left alone in light mode', () => {
    expect(getComputedStyle(frame('light')).filter).toBe('');
  });
});

// Follow-ups from the review of batches G and H (Gemmy #5536).
describe('which recipient line a refused send points at', () => {
  it('recipientErrors: the line with the odd address; all filled lines when none stands out; To when there is nobody', async () => {
    const { recipientErrors } = await import('../Compose.jsx');
    expect(recipientErrors('no_recipients', { to: '', cc: '', bcc: '' })).toEqual(['to']);
    expect(recipientErrors('bad_recipient', { to: 'ann@x.test', cc: 'bob at y', bcc: '' })).toEqual(['cc']);
    expect(recipientErrors('bad_recipient', { to: 'Ann <ann@x.test>, nope', cc: 'bob@y.test', bcc: 'eve@' })).toEqual(['to', 'bcc']);
    expect(recipientErrors('bad_recipient', { to: 'ann@x.test', cc: 'bob@y.test', bcc: '' })).toEqual(['to', 'cc']);
    expect(recipientErrors('bad_recipient', {})).toEqual(['to']);
    expect(recipientErrors('too_large', { to: 'nope' })).toEqual([]);
    expect(recipientErrors(undefined, undefined)).toEqual([]);
  });

  it('a bad address in Cc marks Cc and moves focus there, not To', async () => {
    fake.send.mockResolvedValue({ outcome: 'invalid', code: 'bad_recipient' });
    await start();
    fireEvent.click(screen.getByLabelText('New message'));
    await screen.findByRole('dialog');
    const to = screen.getByLabelText('To');
    const cc = screen.getByLabelText('Cc');
    fireEvent.change(to, { target: { value: 'ann@x.test' } });
    fireEvent.change(cc, { target: { value: 'bob at y' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(cc).toHaveAttribute('aria-invalid', 'true'));
    expect(document.activeElement).toBe(cc);
    expect(to).not.toHaveAttribute('aria-invalid');
    expect(to.closest('[data-error]')).toBeNull();
    fireEvent.change(cc, { target: { value: 'bob@y.test' } });
    expect(cc).not.toHaveAttribute('aria-invalid');
  });
});

describe('back from a letter to the results on a phone', () => {
  it('the field comes back holding the query and does not take focus: the row has it', async () => {
    await start();
    await search('sec');
    fireEvent.click(screen.getByText('Second'));
    await screen.findByText('body of Second');
    fireEvent.click(screen.getByLabelText('Back to list'));
    await screen.findByText(/1 match for/);
    const box = screen.getByRole('searchbox');
    expect(box).toHaveValue('sec');
    expect(document.activeElement).not.toBe(box);
    expect(document.activeElement).toBe(row('Second'));
  });

  it('opening the field by its button still puts the caret in it', async () => {
    await start();
    fireEvent.click(screen.getByRole('button', { name: 'Search mail' }));
    expect(document.activeElement).toBe(screen.getByRole('searchbox'));
  });
});

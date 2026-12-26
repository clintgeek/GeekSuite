// Suite fit (DOCS/SUITE_FIT_SPEC.md §6): MailGeek inside the suite's frame.
// Each test is tagged with the S-number it proves, and each was seen to fail
// with its own change taken out. api.js, auth and the send client's network
// side are mocked; nothing here touches a network.
import React from 'react';
import fs from 'node:fs';
import path from 'node:path';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { useTheme } from '@mui/material/styles';

const FOLDERS = [{ path: 'INBOX', name: 'INBOX', specialUse: '\\Inbox' }];
const MSG = { uid: 7, subject: 'Lunch', from: [{ name: 'Ann', address: 'ann@x.test' }], to: [], cc: [], date: '2026-12-24T10:00:00Z', seen: true, flagged: false, attachments: [], blockedImages: 0, text: 'body' };
const ID = { id: 'clint', address: 'clint@clintgeek.com', name: 'Clint' };
const USER = { id: 'u', username: 'chef', email: 'chef@clintgeek.com' };

const state = { identities: [ID], messages: [MSG], rows: [] };
vi.mock('../api.js', () => ({
  api: {},
  getSendSetup: vi.fn(async () => {
    if (!state.identities) throw Object.assign(new Error('off'), { response: { status: 503 } });
    return { identities: state.identities, drafts: false };
  }),
  listFolders: vi.fn(async () => FOLDERS),
  listMessages: vi.fn(async () => ({ total: state.messages.length, messages: state.messages })),
  getMessage: vi.fn(async () => MSG),
  setSeen: vi.fn(async () => {}), setFlagged: vi.fn(async () => {}), moveMessage: vi.fn(async () => ({ ok: true })), notJunk: vi.fn(), searchMessages: vi.fn(),
  getPushKey: vi.fn(), listPushDevices: vi.fn(async () => []), addPushDevice: vi.fn(), removePushDevice: vi.fn(), sendTestPush: vi.fn(),
}));
vi.mock('@geeksuite/auth', () => ({
  SecondFactorGate: ({ children }) => children,
  getMe: vi.fn(), loginRedirect: vi.fn(), logout: vi.fn(async () => {}), startRefreshTimer: vi.fn(), stopRefreshTimer: vi.fn(),
  setupAxiosInterceptors: vi.fn(),
}));
const fake = { send: vi.fn(), draft: vi.fn(), recent: vi.fn(async () => state.rows) };
vi.mock('../sendClient.js', async (orig) => ({ ...(await orig()), createSendClient: () => fake }));
// S4 only needs to know the indicator is mounted; what it shows is packages/ui's own test.
vi.mock('@geeksuite/ui', async (orig) => ({ ...(await orig()), GeekUpdateIndicator: () => <div data-testid="update-indicator" /> }));

const api = await import('../api.js');
const auth = await import('@geeksuite/auth');
const { Inbox, MessageListView } = await import('../App.jsx');
const { default: ThemedApp } = await import('../ThemedApp.jsx');
const { ThemeProvider: UserThemeProvider } = await import('@geeksuite/user');

const DESKTOP = 1280;
const bar = () => document.querySelector('[data-mail-topbar]');
const uncertain = (clientId) => ({ clientId, state: 'uncertain', identityId: 'clint', subject: 'Hi', to: ['bob@y.test'], updatedAt: '2026-12-25T10:00:00Z' });

beforeEach(() => {
  state.identities = [ID];
  state.messages = [MSG];
  state.rows = [];
  vi.clearAllMocks();
  localStorage.clear();
});

describe('the top bar', () => {
  test('S2a desktop: the switcher with MailGeek current, Notifications, New message, and one search field', async () => {
    globalThis.setViewportWidth(DESKTOP);
    render(<Inbox user={USER} />);
    const top = within(bar());
    expect(await top.findByRole('button', { name: 'New message' })).toBeInTheDocument();
    expect(top.getByRole('button', { name: 'Notifications' })).toBeInTheDocument();
    expect(top.getByRole('button', { name: /light mode|dark mode|theme/i })).toBeInTheDocument();
    // One search field on the whole screen, and it is the bar's.
    expect(screen.getAllByLabelText('Search this folder')).toHaveLength(1);
    expect(top.getByLabelText('Search this folder')).toBeInTheDocument();
    // No problems → no badge.
    await waitFor(() => expect(fake.recent).toHaveBeenCalled());
    expect(screen.queryByLabelText(/Sending problems/)).toBeNull();
    // The switcher knows which app this is, though the host is mail., not mailgeek.
    fireEvent.click(top.getByRole('button', { name: 'Switch app' }));
    const current = await screen.findByRole('menuitem', { current: 'page' });
    expect(current).toHaveTextContent('MailGeek');
    expect(screen.getByRole('menuitem', { name: /TodoGeek/ })).toHaveAttribute('href', 'https://todogeek.clintgeek.com');
    // The first render of the whole app in this file, plus role queries over the
    // open switcher menu: over 5 s on a busy machine, so this one test gets more room.
  }, 15_000);

  test('S2a desktop: Sending problems shows in the bar only while there are any', async () => {
    globalThis.setViewportWidth(DESKTOP);
    state.rows = [uncertain('11111111-1111-4111-8111-111111111111')];
    render(<Inbox user={USER} />);
    expect(await within(bar()).findByRole('button', { name: 'Sending problems (1)' })).toBeInTheDocument();
  });

  test('S2b phone list: search toggle in the bar, New message as the floating button, Notifications and Sign out in the account menu, no theme button', async () => {
    render(<Inbox user={USER} />);
    const top = within(bar());
    // New message: exactly one, and it is the floating button, not a bar action.
    const compose = await screen.findAllByLabelText('New message');
    expect(compose).toHaveLength(1);
    expect(compose[0].className).toMatch(/MuiFab/);
    expect(top.queryByLabelText('New message')).toBeNull();
    // The bar: a search toggle, no field yet, no Notifications button, no standalone theme button.
    expect(top.getByRole('button', { name: 'Search mail' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Search this folder')).toBeNull();
    expect(top.queryByRole('button', { name: 'Notifications' })).toBeNull();
    expect(bar().querySelector('[data-geek-topbar="theme"]')).toBeNull();
    expect(top.getByRole('button', { name: 'Switch app' })).toBeInTheDocument();
    // The account menu carries what left the bar.
    fireEvent.click(bar().querySelector('[data-geek-topbar="account"]'));
    expect(await screen.findByRole('menuitem', { name: 'Notifications' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /Dark mode|Light mode/ })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Sign out' })).toBeInTheDocument();
    expect(screen.getByText('chef@clintgeek.com')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Notifications' }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });

  test('S2b phone list: the toggle swaps the wordmark for the search field, and Close search brings it back', async () => {
    render(<Inbox user={USER} />);
    const top = within(bar());
    fireEvent.click(await top.findByRole('button', { name: 'Search mail' }));
    expect(top.getByLabelText('Search this folder')).toBeInTheDocument();
    expect(top.queryByText('MailGeek')).toBeNull();
    fireEvent.click(top.getByRole('button', { name: 'Close search' }));
    expect(top.getByText('MailGeek')).toBeInTheDocument();
    expect(screen.queryByLabelText('Search this folder')).toBeNull();
  });

  test('S2c phone reader: exactly one Back to list, in the bar, and it returns to the list', async () => {
    render(<Inbox user={USER} />);
    fireEvent.click(await screen.findByText('Lunch'));
    await screen.findByLabelText('Mark unread');
    const back = screen.getAllByLabelText('Back to list');
    expect(back).toHaveLength(1);
    expect(bar().contains(back[0])).toBe(true);
    // The reader keeps New message in the bar; search is a list action.
    expect(within(bar()).getByRole('button', { name: 'New message' })).toBeInTheDocument();
    expect(within(bar()).queryByRole('button', { name: 'Search mail' })).toBeNull();
    fireEvent.click(back[0]);
    await waitFor(() => expect(screen.queryByLabelText('Mark unread')).toBeNull());
    expect(screen.getByText('Lunch')).toBeInTheDocument();
    expect(screen.queryByLabelText('Back to list')).toBeNull();
  });

  test('S11 Sign out stops the refresh timer, logs out, then goes to the suite login', async () => {
    render(<Inbox user={USER} />);
    await screen.findByText('Lunch');
    fireEvent.click(bar().querySelector('[data-geek-topbar="account"]'));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Sign out' }));
    await waitFor(() => expect(auth.loginRedirect).toHaveBeenCalledWith('mailgeek'));
    expect(auth.logout).toHaveBeenCalledTimes(1);
    const order = [auth.stopRefreshTimer, auth.logout, auth.loginRedirect].map((fn) => fn.mock.invocationCallOrder.at(-1));
    expect(order).toEqual([...order].sort((x, y) => x - y));
  });
});

describe('the suite theme', () => {
  function Probe() {
    return <span data-testid="mode">{useTheme().palette.mode}</span>;
  }
  const themed = () => render(<UserThemeProvider><ThemedApp><Probe /></ThemedApp></UserThemeProvider>);
  const prefers = (dark) => {
    window.matchMedia = (query) => ({
      matches: /prefers-color-scheme:\s*dark/.test(query) ? dark : false, media: query, onchange: null,
      addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false,
    });
  };
  let realMatchMedia;
  beforeEach(() => { realMatchMedia = window.matchMedia; });
  afterEach(() => { window.matchMedia = realMatchMedia; document.cookie = 'geek_theme=; max-age=0; path=/'; });

  test('S3 the suite setting says dark while the phone says light: dark', () => {
    prefers(false);
    document.cookie = 'geek_theme=dark; path=/';
    themed();
    expect(screen.getByTestId('mode')).toHaveTextContent('dark');
  });

  test('S3 the suite setting says light while the phone says dark: light', () => {
    prefers(true);
    document.cookie = 'geek_theme=light; path=/';
    themed();
    expect(screen.getByTestId('mode')).toHaveTextContent('light');
  });

  test('S4 the update indicator is mounted at the root', () => {
    themed();
    expect(screen.getByTestId('update-indicator')).toBeInTheDocument();
  });
});

describe('toasts', () => {
  const type = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

  test('S5 a failed move says so in a suite error toast', async () => {
    api.moveMessage.mockRejectedValueOnce({ response: { status: 501, data: { error: 'move_not_supported' } } });
    render(<Inbox user={USER} />);
    fireEvent.click(await screen.findByText('Lunch'));
    fireEvent.click(await screen.findByLabelText('Archive'));
    const text = await screen.findByText("This mail server doesn't support moving messages.");
    expect(text.closest('[data-geek-toast="error"]')).not.toBeNull();
    expect(text.closest('[data-geek-toasts]')).not.toBeNull();
  });

  test('S5 + S12 a send says "Sent." in a suite success toast, lifted above the floating button', async () => {
    // The floating button sits 72px up from the bottom of the window.
    const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function measure() {
      const top = this.className?.includes?.('MuiFab') ? window.innerHeight - 72 : 0;
      const height = this.className?.includes?.('MuiFab') ? 56 : 0;
      return { top, height, bottom: top + height, left: 0, right: 0, width: 0, x: 0, y: top, toJSON: () => ({}) };
    });
    try {
      fake.send.mockResolvedValue({ outcome: 'sent', copyPending: false });
      render(<Inbox user={USER} />);
      fireEvent.click(await screen.findByLabelText('New message'));
      await screen.findByRole('dialog');
      type('To', 'bob@y.test');
      type('Subject', 'Hi');
      type('Message', 'Hello');
      fireEvent.click(screen.getByRole('button', { name: 'Send' }));
      const text = await screen.findByText('Sent.');
      expect(text.closest('[data-geek-toast="success"]')).not.toBeNull();
      // S12: the stack clears the button (72px) by 8px, not the default 24px gap.
      await waitFor(() => expect(window.getComputedStyle(document.querySelector('[data-geek-toasts]')).bottom).toBe('80px'));
    } finally {
      rect.mockRestore();
    }
  });
});

describe('empty and error states', () => {
  const base = { folder: 'INBOX', folders: FOLDERS, onFolder: () => {}, loading: false, onOpen: () => {}, onMore: () => {} };

  test('S6 an empty folder shows the suite empty state with the postmark', async () => {
    state.messages = [];
    render(<Inbox user={USER} />);
    const empty = (await screen.findByText('No messages.')).closest('[data-geek-empty-state]');
    expect(empty).not.toBeNull();
    expect(empty.querySelector('[data-geek-empty-state-icon] svg[viewBox="0 0 160 96"]')).not.toBeNull();
  });

  test('S6 a list error with no rows is the suite error state, and Try again refreshes', () => {
    const onRefresh = vi.fn();
    render(<MessageListView {...base} items={[]} total={0} error="Could not reach the mail server. Try again." onRefresh={onRefresh} />);
    const block = screen.getByText('Could not reach the mail server. Try again.').closest('[data-geek-error-state]');
    expect(block).not.toBeNull();
    expect(screen.queryByText('No messages.')).toBeNull();
    fireEvent.click(within(block).getByRole('button', { name: 'Try again' }));
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  test('S6 a list error with rows on screen stays a note above them', () => {
    render(<MessageListView {...base} items={[MSG]} total={5} error="Could not reach the mail server. Try again." onRefresh={() => {}} />);
    expect(screen.getByRole('alert')).toHaveTextContent('Could not reach the mail server. Try again.');
    expect(document.querySelector('[data-geek-error-state]')).toBeNull();
    expect(screen.getByText('Lunch')).toBeInTheDocument();
  });
});

describe('manifest and icons', () => {
  const read = (rel) => fs.readFileSync(path.resolve(process.cwd(), 'public', rel), 'utf8');

  test('S9 the manifest is Airmail paper, and both icons are redrawn with the stripe', () => {
    const manifest = JSON.parse(read('manifest.json'));
    expect(manifest.theme_color).toBe('#FFFDF9');
    expect(manifest.background_color).toBe('#FFFDF9');
    for (const icon of ['icons/icon.svg', 'icons/icon-maskable.svg']) {
      const svg = read(icon);
      expect(svg.toLowerCase()).not.toContain('#1f2a37');
      expect(svg).toContain('#FFFDF9'); // paper
      expect(svg).toContain('#C8372D'); // stripe red
      expect(svg).toContain('#1F4E8C'); // stripe blue
    }
  });
});

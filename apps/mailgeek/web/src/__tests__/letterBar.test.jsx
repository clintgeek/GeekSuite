// Where the open letter's buttons go on a one-pane screen, and that there is
// exactly one way back and one New message on it. Upright, a phone has read
// and flag in the top bar and a labeled bar at the foot (M2, M8); on its side
// it has no bar at the foot at all, every action is in the top bar (H4). A big
// phone on its side is wider than the suite shell's phone breakpoint and still
// one pane, so the top bar must follow the mailbox's layout there (Gemmy #4958).
// The API module is mocked.
import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';

const FOLDERS = [
  { path: 'INBOX', name: 'INBOX', specialUse: '\\Inbox' },
  { path: 'Archiv', name: 'Archiv', specialUse: '\\Archive' },
  { path: 'Spam', name: 'Spam', specialUse: '\\Junk' },
  { path: 'Papierkorb', name: 'Papierkorb', specialUse: '\\Trash' },
];
const msg = (uid, subject) => ({ uid, subject, from: [{ name: 'Ann', address: 'ann@x.test' }], to: [], cc: [], date: '2026-12-24T10:00:00Z', seen: true, flagged: false, attachments: [], blockedImages: 0, text: `body of ${subject}` });
const INBOX = [msg(1, 'First'), msg(2, 'Second')];

vi.mock('../api.js', () => ({
  api: {}, getSendSetup: vi.fn(async () => ({ identities: [{ id: 'me', address: 'me@x.test', name: 'Me' }], drafts: false })),
  listFolders: vi.fn(async () => FOLDERS),
  listMessages: vi.fn(async () => ({ total: INBOX.length, messages: INBOX })),
  getMessage: vi.fn(async (folder, uid) => ({ ...INBOX.find((m) => m.uid === uid), folder })),
  setSeen: vi.fn(async () => {}), setFlagged: vi.fn(async () => {}),
  moveMessage: vi.fn(async () => ({ ok: true })), notJunk: vi.fn(async () => ({ ok: true })),
  bulkAction: vi.fn(async (folder, uids) => ({ done: uids, failed: [] })),
  searchMessages: vi.fn(),
  getPushKey: vi.fn(), listPushDevices: vi.fn(async () => []), addPushDevice: vi.fn(), removePushDevice: vi.fn(), sendTestPush: vi.fn(),
}));
vi.mock('@geeksuite/auth', () => ({
  SecondFactorGate: ({ children }) => children,
  getMe: vi.fn(), loginRedirect: vi.fn(), startRefreshTimer: vi.fn(), stopRefreshTimer: vi.fn(),
  setupAxiosInterceptors: vi.fn(),
}));

const api = await import('../api.js');
const { Inbox } = await import('../App.jsx');

const topBar = () => within(document.querySelector('[data-mail-topbar]'));
const foot = () => screen.queryByRole('toolbar', { name: 'Actions for this message' });
async function start(width, height) {
  globalThis.setViewportSize(width, height);
  render(<Inbox user={{ id: 'u' }} />);
  await screen.findByText('First');
  await screen.findAllByLabelText('New message');
}
async function open() {
  fireEvent.click(screen.getByText('First'));
  await screen.findByText('body of First');
}

beforeEach(() => { vi.clearAllMocks(); window.history.replaceState(null, '', '/'); });

const ANSWER = ['Reply', 'Reply all', 'Forward'];
const MARK = ['Mark unread', 'Flag'];
const FILE = ['Archive', 'Junk', 'Trash'];

describe('a phone held upright', () => {
  it('has read and flag in the top bar, and answering and filing in a labeled bar at the foot', async () => {
    await start(390, 844);
    await open();
    for (const name of MARK) {
      expect(topBar().getByLabelText(name)).toBeInTheDocument();
      expect(screen.getAllByLabelText(name)).toHaveLength(1);
    }
    for (const name of [...ANSWER, ...FILE]) {
      expect(within(foot()).getByRole('button', { name })).toHaveTextContent(name);
      expect(screen.getAllByLabelText(name)).toHaveLength(1);
    }
    expect(topBar().getByLabelText('Back to list')).toBeInTheDocument();
  });

  it('the top bar\'s read and flag act on the open letter', async () => {
    await start(390, 844);
    await open();
    fireEvent.click(topBar().getByLabelText('Flag'));
    expect(api.setFlagged).toHaveBeenCalledWith('INBOX', 1, true);
    await waitFor(() => expect(topBar().getByLabelText('Mark unread')).toBeEnabled());
    fireEvent.click(topBar().getByLabelText('Mark unread'));
    expect(api.setSeen).toHaveBeenCalledWith('INBOX', 1, false);
  });
});

describe.each([['a phone on its side', 844, 390], ['a big phone on its side', 932, 430]])('%s', (label, width, height) => {
  it('shows one pane with exactly one New message on the list', async () => {
    await start(width, height);
    // One pane: the two-pane frame (which carries data-layout) is not drawn.
    expect(document.querySelector('[data-layout]')).toBeNull();
    expect(screen.getAllByLabelText('New message')).toHaveLength(1);
  });

  it('puts Back and every action for the letter in the top bar, and no bar at the foot', async () => {
    await start(width, height);
    await open();
    expect(screen.queryByText('Second')).toBeNull();
    expect(topBar().getByLabelText('Back to list')).toBeInTheDocument();
    for (const name of [...ANSWER, ...MARK, ...FILE]) {
      expect(topBar().getByLabelText(name)).toHaveStyle({ width: '44px', height: '44px' });
      expect(screen.getAllByLabelText(name)).toHaveLength(1);
    }
    expect(foot()).toBeNull();
    fireEvent.click(topBar().getByLabelText('Back to list'));
    expect(await screen.findByText('Second')).toBeInTheDocument();
  });
});

describe('a desktop', () => {
  it('keeps every action in the bar above the letter, and one New message in the top bar', async () => {
    await start(1280, 800);
    await open();
    expect(topBar().getAllByLabelText('New message')).toHaveLength(1);
    expect(screen.getAllByLabelText('New message')).toHaveLength(1);
    expect(topBar().queryByLabelText('Back to list')).toBeNull();
    expect(foot()).toBeNull();
    for (const name of [...ANSWER, ...MARK, ...FILE]) {
      expect(topBar().queryByLabelText(name)).toBeNull();
      expect(screen.getAllByLabelText(name)).toHaveLength(1);
    }
  });
});

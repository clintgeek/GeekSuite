// Back and forward (Chef #4832): the phone's back gesture and the browser's
// Back peel an open letter or a selection off the list before anything
// leaves the app, and leave no dead entries behind. The API module is mocked.
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const FOLDERS = [
  { path: 'INBOX', name: 'INBOX', specialUse: '\\Inbox' },
  { path: 'Archiv', name: 'Archiv', specialUse: '\\Archive' },
];
const msg = (uid, subject) => ({ uid, subject, from: [{ name: 'Ann', address: 'ann@x' }], to: [], cc: [], date: '2026-12-24T10:00:00Z', seen: true, flagged: false, attachments: [], blockedImages: 0, text: `body of ${subject}` });
const LISTS = {
  INBOX: [msg(1, 'First'), msg(2, 'Second'), msg(3, 'Third')],
  Archiv: [msg(7, 'Kept'), msg(8, 'Kept too')],
};

vi.mock('../api.js', () => ({
  api: {}, getSendSetup: vi.fn(async () => { throw Object.assign(new Error('off'), { response: { status: 503 } }); }),
  listFolders: vi.fn(async () => FOLDERS),
  listMessages: vi.fn(async (folder) => ({ total: LISTS[folder]?.length || 0, messages: LISTS[folder] || [] })),
  getMessage: vi.fn(async (folder, uid) => ({ ...(Object.values(LISTS).flat().find((m) => m.uid === uid)), folder })),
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
const { navOf } = await import('../historyNav.js');

const here = () => navOf(window.history.state);
const reading = (subject) => screen.queryByText(`body of ${subject}`);
const mark = (subject) => screen.getByRole('checkbox', { name: new RegExp(`, ${subject}$`) });

async function start() {
  render(<Inbox user={{ id: 'u' }} />);
  await screen.findByText('First');
  await waitFor(() => expect(here()).toMatchObject({ folder: 'INBOX', uid: null, depth: 0 }));
}
async function openIt(subject) {
  fireEvent.click(screen.getByText(subject));
  await screen.findByText(`body of ${subject}`);
}
async function back() {
  window.history.back();
  await new Promise((r) => setTimeout(r, 20));
}
async function goTo(folderName, firstSubject) {
  fireEvent.mouseDown(await screen.findByRole('combobox'));
  fireEvent.click(await screen.findByRole('option', { name: folderName }));
  await screen.findByText(firstSubject);
}

beforeEach(() => {
  // The entry the app opens on carries a mark, so a test can tell it is back on it.
  window.history.replaceState({ before: 'app' }, '', '/');
  vi.clearAllMocks();
});

it('opening a letter adds one entry; Back returns to the list, still in the app', async () => {
  await start();
  const before = window.history.length;
  await openIt('Second');
  expect(window.history.length).toBe(before + 1);
  expect(here()).toEqual({ folder: 'INBOX', uid: 2, selecting: false, searching: false, depth: 1 });
  await back();
  await screen.findByText('First');
  expect(reading('Second')).toBeNull();
  expect(here()).toMatchObject({ folder: 'INBOX', uid: null, depth: 0 });
});

it('Forward opens the letter again', async () => {
  await start();
  await openIt('Third');
  await back();
  await screen.findByText('First');
  window.history.forward();
  await screen.findByText('body of Third');
  expect(api.getMessage).toHaveBeenLastCalledWith('INBOX', 3);
});

it('in another folder, Back lands on that folder\'s list', async () => {
  await start();
  await goTo('Archiv', 'Kept');
  expect(here()).toMatchObject({ folder: 'Archiv', depth: 0 });
  await openIt('Kept too');
  await back();
  await screen.findByText('Kept');
  expect(screen.queryByText('First')).toBeNull();
  expect(here()).toMatchObject({ folder: 'Archiv', uid: null, depth: 0 });
});

it('Back while picking clears the selection and stays on the list', async () => {
  await start();
  fireEvent.click(mark('First'));
  expect(screen.getByRole('status')).toHaveTextContent('1 selected');
  expect(here()).toMatchObject({ selecting: true, depth: 1 });
  await back();
  await waitFor(() => expect(screen.queryByRole('status')).toBeNull());
  expect(screen.getByText('First')).toBeInTheDocument();
  expect(here()).toMatchObject({ selecting: false, depth: 0 });
});

it('the top bar\'s back arrow leaves no dead entry behind', async () => {
  await start();
  await openIt('Second');
  fireEvent.click(screen.getByRole('button', { name: 'Back to list' }));
  await screen.findByText('First');
  await waitFor(() => expect(here()).toMatchObject({ uid: null, depth: 0 }));
  expect(window.history.state.before).toBe('app');
});

it('the list comes back at the place it was scrolled to', async () => {
  const desc = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop');
  Object.defineProperty(Element.prototype, 'scrollTop', { configurable: true, get() { return this.__top || 0; }, set(v) { this.__top = v; } });
  try {
    await start();
    const list = screen.getByText('Third').closest('ul');
    list.scrollTop = 480;
    fireEvent.scroll(list);
    await openIt('Third');
    await back();
    await screen.findByText('First');
    const again = screen.getByText('Third').closest('ul');
    expect(again).not.toBe(list);
    expect(again.scrollTop).toBe(480);
  } finally {
    if (desc) Object.defineProperty(Element.prototype, 'scrollTop', desc);
    else delete Element.prototype.scrollTop;
  }
});

it('a tapped notification opens the letter, and Back lands on the Inbox list', async () => {
  window.history.replaceState({ before: 'app' }, '', '/?folder=INBOX&uid=3');
  render(<Inbox user={{ id: 'u' }} />);
  await screen.findByText('body of Third');
  await waitFor(() => expect(here()).toMatchObject({ folder: 'INBOX', uid: 3, depth: 1 }));
  expect(window.location.search).toBe('');
  await back();
  await screen.findByText('First');
  expect(reading('Third')).toBeNull();
  expect(here()).toMatchObject({ uid: null, depth: 0 });
});

describe('desktop, reader beside the list', () => {
  beforeEach(() => globalThis.setViewportWidth(1280));

  it('Back closes the open letter', async () => {
    await start();
    await openIt('Second');
    await back();
    await waitFor(() => expect(reading('Second')).toBeNull());
    expect(screen.getByText('Pick a message.')).toBeInTheDocument();
  });

  it('another letter replaces the entry, so one Back closes the reader', async () => {
    await start();
    await openIt('First');
    await openIt('Second');
    expect(here()).toMatchObject({ uid: 2, depth: 1 });
    await back();
    await waitFor(() => expect(reading('Second')).toBeNull());
    expect(screen.getByText('Pick a message.')).toBeInTheDocument();
  });

  it('first Back clears the selection, the second closes the reader', async () => {
    await start();
    await openIt('Second');
    fireEvent.click(mark('Third'));
    expect(screen.getByRole('status')).toHaveTextContent('1 selected');
    await back();
    await waitFor(() => expect(screen.queryByRole('status')).toBeNull());
    expect(reading('Second')).not.toBeNull();
    await back();
    await waitFor(() => expect(reading('Second')).toBeNull());
  });

  // Gemmy #4856: the picks are gone, so Forward onto a selection's entry
  // steps back off it rather than leaving a dead entry on top.
  it('Forward onto a cleared selection steps back to the letter', async () => {
    await start();
    await openIt('Second');
    fireEvent.click(mark('Third'));
    await back();
    await waitFor(() => expect(screen.queryByRole('status')).toBeNull());
    window.history.forward();
    await new Promise((r) => setTimeout(r, 40));
    expect(screen.queryByRole('status')).toBeNull();
    expect(reading('Second')).not.toBeNull();
    expect(here()).toMatchObject({ uid: 2, selecting: false, depth: 1 });
  });

  it('switching folder with a letter open leaves no stale entry to fall back into', async () => {
    await start();
    await openIt('Second');
    await goTo('Archiv', 'Kept');
    await waitFor(() => expect(here()).toEqual({ folder: 'Archiv', uid: null, selecting: false, searching: false, depth: 0 }));
    expect(window.history.state.before).toBe('app');
  });

  it('a letter moved away is not reopened by Forward', async () => {
    await start();
    await openIt('Second');
    await back();
    await waitFor(() => expect(reading('Second')).toBeNull());
    LISTS.INBOX = LISTS.INBOX.filter((m) => m.uid !== 2);
    fireEvent.click(screen.getByRole('button', { name: /Refresh/ }));
    await waitFor(() => expect(screen.queryByText('Second')).toBeNull());
    api.getMessage.mockClear();
    window.history.forward();
    await new Promise((r) => setTimeout(r, 40));
    expect(api.getMessage).not.toHaveBeenCalled();
    expect(here()).toMatchObject({ uid: null, depth: 0 });
    LISTS.INBOX = [msg(1, 'First'), msg(2, 'Second'), msg(3, 'Third')];
  });

  it('moving an open letter replaces its history entry with the next letter', async () => {
    await start();
    await openIt('Second');
    const before = window.history.length;
    fireEvent.click(await screen.findByLabelText('Archive'));
    await screen.findByText('body of Third');
    expect(window.history.length).toBe(before);
    expect(here()).toMatchObject({ uid: 3, depth: 1 });
    await back();
    expect(reading('Third')).toBeNull();
    expect(here()).toMatchObject({ uid: null, depth: 0 });
  });
});

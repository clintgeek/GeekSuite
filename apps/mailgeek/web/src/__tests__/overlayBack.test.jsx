// The phone's Back with something open over the mailbox (F1), and closing a
// letter that is half written while drafts are off (F2). Before: Back with a
// compose, the folder menu or a dialog open left the app, and Close, the X,
// Escape or a click beside the dialog threw the text away without a word.
// api.js and the send client are mocked; drafts are off throughout.
import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { navOf } from '../historyNav.js';

vi.setConfig({ testTimeout: 15_000 });

const FOLDERS = [
  { path: 'INBOX', name: 'INBOX', specialUse: '\\Inbox' },
  { path: 'Archiv', name: 'Archiv', specialUse: '\\Archive' },
];
const MSG = { uid: 7, subject: 'Lunch', from: [{ name: 'Ann', address: 'ann@x.test' }], to: [], cc: [], date: '2026-12-24T10:00:00Z', seen: true, flagged: false, attachments: [], blockedImages: 0, text: 'body of Lunch' };
const ID = { id: 'me', address: 'me@x.test', name: 'Me' };
const A = '11111111-1111-4111-8111-000000000001';
const MSG2 = { ...MSG, uid: 8, subject: 'Dinner', text: 'body of Dinner' };
const state = { rows: [], inbox: [MSG] };

vi.mock('../api.js', () => ({
  api: {},
  getSendSetup: vi.fn(async () => ({ identities: [ID], drafts: false })),
  listFolders: vi.fn(async () => FOLDERS),
  listMessages: vi.fn(async (folder) => (folder === 'INBOX' ? { total: state.inbox.length, messages: state.inbox } : { total: 1, messages: [{ ...MSG, uid: 9, subject: 'Filed' }] })),
  getMessage: vi.fn(async (folder, uid) => ({ ...(uid === 8 ? MSG2 : MSG), folder })),
  setSeen: vi.fn(async () => {}), setFlagged: vi.fn(async () => {}), moveMessage: vi.fn(async () => ({})), notJunk: vi.fn(), searchMessages: vi.fn(),
  getPushKey: vi.fn(), listPushDevices: vi.fn(async () => []), addPushDevice: vi.fn(), removePushDevice: vi.fn(), sendTestPush: vi.fn(),
}));
vi.mock('@geeksuite/auth', () => ({
  SecondFactorGate: ({ children }) => children,
  getMe: vi.fn(), loginRedirect: vi.fn(), startRefreshTimer: vi.fn(), stopRefreshTimer: vi.fn(),
  setupAxiosInterceptors: vi.fn(),
}));
const fake = { send: vi.fn(), draft: vi.fn(), recent: vi.fn(async () => state.rows) };
vi.mock('../sendClient.js', async (orig) => ({ ...(await orig()), createSendClient: () => fake }));

const { Inbox } = await import('../App.jsx');

const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));
// Long enough for the back stack to put an entry back after an overlay declined to close.
async function back() { window.history.back(); await tick(140); }
async function forward() { window.history.forward(); await tick(140); }
const here = () => navOf(window.history.state);
const compose = () => screen.queryByRole('dialog', { name: /New message|Reply|Forward/ });
const body = () => screen.getByLabelText('Message');
const type = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const asked = () => screen.queryByText('Discard this message?');
const gone = (text) => waitFor(() => expect(screen.queryByText(text)).toBeNull());

async function start() {
  render(<Inbox user={{ id: 'u' }} />);
  await screen.findByText('Lunch');
  await screen.findByLabelText('New message');
}
async function openNew() {
  await start();
  fireEvent.click(screen.getByLabelText('New message'));
  await screen.findByLabelText('Message');
  await tick();
}
async function openReply() {
  fake.draft.mockResolvedValue({ identityId: 'me', to: [{ name: 'Ann', address: 'ann@x.test' }], cc: [], footer: null });
  await start();
  fireEvent.click(screen.getByText('Lunch'));
  fireEvent.click(await screen.findByLabelText('Reply'));
  await waitFor(() => expect(document.querySelector('[data-chip]')?.title).toBe('ann@x.test'));
  await tick();
}

beforeEach(() => {
  state.rows = [];
  state.inbox = [MSG];
  fake.send.mockReset(); fake.draft.mockReset(); fake.recent.mockClear();
  localStorage.clear();
});

describe('Back with a compose open (F1)', () => {
  it('a typed message: Back keeps the app, the compose and the text, and asks; Back again is "keep writing"', async () => {
    await openNew();
    type('Message', 'half a letter');
    await back();
    // Still in the app, on the list's entry or one of its own; the letter is still there.
    expect(here()).not.toBeNull();
    await waitFor(() => expect(asked()).not.toBeNull()); // not a fixed pause: a busy machine is slow to ask
    expect(body().value).toBe('half a letter');
    await back();
    await gone('Discard this message?');
    expect(compose()).not.toBeNull();
    expect(body().value).toBe('half a letter');
    // And the next Back asks again: it never slips out with the text.
    await back();
    await waitFor(() => expect(asked()).not.toBeNull()); // not a fixed pause: a busy machine is slow to ask
    expect(body().value).toBe('half a letter');
  });

  it('an untouched new message: Back just closes it, and the app stays', async () => {
    await openNew();
    await back();
    await waitFor(() => expect(compose()).toBeNull());
    expect(asked()).toBeNull();
    expect(screen.getByText('Lunch')).toBeInTheDocument();
    expect(here()).toMatchObject({ folder: 'INBOX', uid: null, depth: 0 });
  });

  it('Reply over an open letter: Back closes the reply and keeps the letter; Forward does not bring the reply back', async () => {
    await openReply();
    expect(body().value).toMatch(/wrote:\n> body of Lunch/);
    await back();
    // An untouched reply (its quote and recipients are the app's, not the person's) closes without asking.
    await waitFor(() => expect(compose()).toBeNull());
    expect(asked()).toBeNull();
    expect(screen.getByRole('heading', { name: 'Lunch' })).toBeInTheDocument();
    expect(here()).toMatchObject({ uid: 7, depth: 1 });
    await forward();
    expect(compose()).toBeNull();
    expect(screen.getByRole('heading', { name: 'Lunch' })).toBeInTheDocument();
    // Back from the letter still goes to the list, as before.
    await back();
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Lunch' })).toBeNull());
    expect(here()).toMatchObject({ uid: null, depth: 0 });
  });

  it('a closed reply\'s old entry is stepped past, not acted on: Back to the list, then Forward twice, shows the letter and no reply', async () => {
    await openReply();
    await back(); // closes the reply
    await waitFor(() => expect(compose()).toBeNull());
    await back(); // closes the letter
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Lunch' })).toBeNull());
    expect(here()).toMatchObject({ uid: null, depth: 0 });
    await forward(); // the letter's entry
    expect(await screen.findByRole('heading', { name: 'Lunch' })).toBeInTheDocument();
    await forward(); // the reply's old entry: nobody's, so it is stepped back off
    await tick(140);
    expect(compose()).toBeNull();
    expect(screen.getByRole('heading', { name: 'Lunch' })).toBeInTheDocument();
    expect(here()).toMatchObject({ uid: 7, depth: 1 });
    expect(window.history.state.__geekBack || []).toEqual([]);
  });

  it('Forward onto a closed reply\'s entry, after its letter was archived and the next one opened, keeps the open letter (one step back, not two)', async () => {
    state.inbox = [MSG, MSG2];
    await openReply();
    await back(); // closes the reply; its entry stays ahead, still saying "Lunch"
    await waitFor(() => expect(compose()).toBeNull());
    fireEvent.click(screen.getByLabelText('Archive'));
    expect(await screen.findByRole('heading', { name: 'Dinner' })).toBeInTheDocument();
    await tick(140);
    expect(here()).toMatchObject({ uid: 8, depth: 1 });
    await forward(); // the old reply entry: Lunch is gone, and the entry is nobody's
    await tick(200);
    expect(compose()).toBeNull();
    // The mailbox and the back stack each stepping back would land on the list and close Dinner.
    expect(screen.getByRole('heading', { name: 'Dinner' })).toBeInTheDocument();
    expect(here()).toMatchObject({ uid: 8, depth: 1 });
    expect(window.history.state.__geekBack || []).toEqual([]);
  });

  it('closing with the button gives the entry back: one Back from the letter then reaches the list', async () => {
    await openReply();
    fireEvent.click(screen.getAllByRole('button', { name: 'Close' }).at(-1));
    await waitFor(() => expect(compose()).toBeNull());
    await tick();
    expect(here()).toMatchObject({ uid: 7, depth: 1 });
    await back();
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Lunch' })).toBeNull());
  });
});

describe('Back with a menu or a dialog open (F1)', () => {
  it('the folder menu: Back closes it and the folder stays; picking a folder still works, and Back then stays in the app', async () => {
    await start();
    fireEvent.mouseDown(screen.getByRole('combobox'));
    await screen.findByRole('option', { name: 'Archiv' });
    await back();
    await waitFor(() => expect(screen.queryByRole('option', { name: 'Archiv' })).toBeNull());
    expect(screen.getByText('Lunch')).toBeInTheDocument();
    expect(here()).toMatchObject({ folder: 'INBOX', uid: null, depth: 0 });

    fireEvent.mouseDown(screen.getByRole('combobox'));
    fireEvent.click(await screen.findByRole('option', { name: 'Archiv' }));
    expect(await screen.findByText('Filed')).toBeInTheDocument();
    await tick(60);
    expect(here()).toMatchObject({ folder: 'Archiv', uid: null, depth: 0 });
    fireEvent.click(screen.getByText('Filed'));
    await screen.findByRole('heading', { name: 'Lunch' });
    await back();
    expect(await screen.findByText('Filed')).toBeInTheDocument();
    expect(here()).toMatchObject({ folder: 'Archiv', uid: null, depth: 0 });
  });

  it('Sending problems: Back closes the list of problems, not the app', async () => {
    state.rows = [{ clientId: A, state: 'uncertain', identityId: 'me', to: ['bob@y.test'], subject: 'Hi', updatedAt: '2026-12-24T10:00:00Z' }];
    await start();
    fireEvent.click(await screen.findByLabelText('Sending problems (1)'));
    await screen.findByRole('dialog', { name: 'Sending problems' });
    await back();
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Sending problems' })).toBeNull());
    expect(screen.getByText('Lunch')).toBeInTheDocument();
    expect(here()).toMatchObject({ folder: 'INBOX', depth: 0 });
  });

  it('Notifications: Back closes it, not the app', async () => {
    await start();
    fireEvent.click(document.querySelector('[data-geek-topbar="account"]'));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Notifications' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Notifications')).toBeInTheDocument();
    await tick(140);
    await back();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByText('Lunch')).toBeInTheDocument();
  });
});

describe('closing a letter that is half written, drafts off (F2)', () => {
  const routes = [
    ['the X', () => fireEvent.click(screen.getAllByRole('button', { name: 'Close' })[0])],
    ['Close', () => fireEvent.click(screen.getAllByRole('button', { name: 'Close' }).at(-1))],
    ['Escape', () => fireEvent.keyDown(compose(), { key: 'Escape', code: 'Escape' })],
  ];
  it.each(routes)('%s asks first; "Keep writing" keeps the text, "Discard message" closes', async (name, leave) => {
    await openNew();
    type('Message', 'half a letter');
    leave();
    expect(await screen.findByText('Discard this message?')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Keep writing' }));
    await gone('Discard this message?');
    expect(body().value).toBe('half a letter');
    leave();
    fireEvent.click(await screen.findByRole('button', { name: 'Discard message' }));
    await waitFor(() => expect(compose()).toBeNull());
    expect(fake.send).not.toHaveBeenCalled();
  });

  it('a click beside the dialog closes nothing and loses nothing', async () => {
    await openNew();
    type('Message', 'half a letter');
    fireEvent.click(document.querySelector('.MuiDialog-container'));
    fireEvent.mouseDown(document.querySelector('.MuiBackdrop-root'));
    fireEvent.click(document.querySelector('.MuiBackdrop-root'));
    await tick();
    expect(compose()).not.toBeNull();
    expect(asked()).toBeNull();
    expect(body().value).toBe('half a letter');
  });

  it.each([
    ['a recipient', () => type('To', 'bob@y.test')],
    ['a subject', () => type('Subject', 'Hello')],
    ['a picked file', () => fireEvent.change(document.querySelector('input[type="file"]'), { target: { files: [new File(['x'], 'a.txt', { type: 'text/plain' })] } })],
  ])('%s alone is an edit: closing asks', async (name, edit) => {
    await openNew();
    edit();
    fireEvent.click(screen.getAllByRole('button', { name: 'Close' }).at(-1));
    expect(await screen.findByText('Discard this message?')).toBeInTheDocument();
  });

  it('nothing typed: a new message closes without asking', async () => {
    await openNew();
    fireEvent.click(screen.getAllByRole('button', { name: 'Close' }).at(-1));
    await waitFor(() => expect(compose()).toBeNull());
    expect(asked()).toBeNull();
  });

  it('an untouched reply closes without asking; one typed word in it asks', async () => {
    await openReply();
    const quote = body().value;
    type('Message', `Yes.${quote}`);
    fireEvent.click(screen.getAllByRole('button', { name: 'Close' }).at(-1));
    expect(await screen.findByText('Discard this message?')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Keep writing' }));
    await gone('Discard this message?');
    // Typed, then taken back out: nothing would be lost, so it does not nag.
    type('Message', quote);
    fireEvent.click(screen.getAllByRole('button', { name: 'Close' }).at(-1));
    await waitFor(() => expect(compose()).toBeNull());
    expect(asked()).toBeNull();
  });

  it('after a send, closing asks nothing', async () => {
    fake.send.mockResolvedValue({ outcome: 'sent', copyPending: false });
    await openNew();
    type('To', 'bob@y.test');
    type('Message', 'done');
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(fake.send).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(compose()).toBeNull());
    expect(asked()).toBeNull();
  });
});

describe('one history entry for a compose, whatever is asked on top of it (Server #5252)', () => {
  it('Back asks, Back keeps writing, then the button and "Discard message" close it: one step back, still in the app', async () => {
    await openReply();
    const letter = { uid: 7, depth: 1 };
    expect(window.history.state.__geekBack).toHaveLength(1);
    const before = window.history.length;
    type('Message', 'changed');
    await back();
    await waitFor(() => expect(asked()).not.toBeNull()); // not a fixed pause: a busy machine is slow to ask
    await back();
    await gone('Discard this message?');
    // Declined twice: still exactly one overlay entry, and no new ones piled up.
    expect(window.history.state.__geekBack).toHaveLength(1);
    expect(window.history.length).toBe(before);
    fireEvent.click(screen.getAllByRole('button', { name: 'Close' }).at(-1));
    fireEvent.click(await screen.findByRole('button', { name: 'Discard message' }));
    await waitFor(() => expect(compose()).toBeNull());
    await tick(140);
    // The letter under the reply is still open, on its own entry: one step, not two.
    expect(screen.getByRole('heading', { name: 'Lunch' })).toBeInTheDocument();
    expect(here()).toMatchObject(letter);
    expect(window.history.state.__geekBack || []).toEqual([]);
  });
});

describe('leaving the page with a letter half written (drafts off)', () => {
  const leave = () => {
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  };
  it('the browser is told to ask when something typed would be lost, and not otherwise', async () => {
    await openNew();
    expect(leave()).toBe(false); // untouched
    type('Message', 'half a letter');
    expect(leave()).toBe(true);
    type('Message', '');
    expect(leave()).toBe(false); // back to what it was
    type('Subject', 'A subject');
    expect(leave()).toBe(true);
  });

  it('an untouched reply does not ask; once the compose is closed nothing asks', async () => {
    await openReply();
    expect(leave()).toBe(false);
    type('Message', 'changed');
    expect(leave()).toBe(true);
    fireEvent.click(screen.getAllByRole('button', { name: 'Close' }).at(-1));
    fireEvent.click(await screen.findByRole('button', { name: 'Discard message' }));
    await waitFor(() => expect(compose()).toBeNull());
    expect(leave()).toBe(false);
  });

  it('a sent letter does not ask', async () => {
    fake.send.mockResolvedValue({ outcome: 'sent', copyPending: false });
    await openNew();
    type('To', 'ann@x.test');
    type('Message', 'hello');
    expect(leave()).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(fake.send).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(leave()).toBe(false));
  });
});

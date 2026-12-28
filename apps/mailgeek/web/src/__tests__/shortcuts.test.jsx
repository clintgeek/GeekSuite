// Batch H: keyboard shortcuts (next, previous, reply, archive, trash) and the
// preview line on rows that have the room. The shortcuts must stay quiet while
// someone is typing and under any open layer, and must leave the history as a
// click would.
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

vi.setConfig({ testTimeout: 15_000 });

const FOLDERS = [
  { path: 'INBOX', name: 'INBOX', specialUse: '\\Inbox' },
  { path: 'Archiv', name: 'Archiv', specialUse: '\\Archive' },
];
const ME = [{ name: 'Clint', address: 'me@x.test' }];
const msg = (uid, subject, extra = {}) => ({ uid, subject, from: [{ name: 'Ann', address: 'ann@x.test' }], to: ME, cc: [], date: '2026-12-24T10:00:00Z', seen: true, flagged: false, attachments: [], blockedImages: 0, text: `body of ${subject}`, ...extra });
const LISTS = {
  INBOX: [msg(3, 'First', { snippet: 'The first words of the first letter' }), msg(2, 'Second'), msg(1, 'Third', { snippet: 'Third begins like this' })],
  Archiv: [msg(9, 'Kept')],
};
const ID = { id: 'clint', address: 'clint@clintgeek.com', name: 'Clint' };
const gate = { hold: null };

vi.mock('../api.js', () => ({
  api: {},
  getSendSetup: vi.fn(async () => ({ identities: [ID], drafts: false })),
  listFolders: vi.fn(async () => FOLDERS),
  listMessages: vi.fn(async (folder) => ({ total: LISTS[folder]?.length || 0, messages: LISTS[folder] || [] })),
  getMessage: vi.fn(async (folder, uid) => { if (gate.hold) await gate.hold; return { ...(Object.values(LISTS).flat().find((m) => m.uid === uid)), folder }; }),
  setSeen: vi.fn(async () => {}), setFlagged: vi.fn(async () => {}),
  moveMessage: vi.fn(async () => ({ ok: true })), notJunk: vi.fn(async () => ({ ok: true })),
  bulkAction: vi.fn(async (folder, uids) => ({ done: uids, failed: [] })),
  searchMessages: vi.fn(async (folder, q) => ({ query: q, total: 1, truncated: false, messages: [LISTS.INBOX[1]] })),
  getPushKey: vi.fn(), listPushDevices: vi.fn(async () => []), addPushDevice: vi.fn(), removePushDevice: vi.fn(), sendTestPush: vi.fn(),
}));
vi.mock('@geeksuite/auth', () => ({
  SecondFactorGate: ({ children }) => children,
  getMe: vi.fn(), loginRedirect: vi.fn(), startRefreshTimer: vi.fn(), stopRefreshTimer: vi.fn(), setupAxiosInterceptors: vi.fn(),
}));
const fake = { send: vi.fn(), draft: vi.fn(async () => ({ identityId: 'clint', to: [{ name: 'Ann', address: 'ann@x.test' }], cc: [], footer: null })), recent: vi.fn(async () => []) };
vi.mock('../sendClient.js', async (orig) => ({ ...(await orig()), createSendClient: () => fake }));

const api = await import('../api.js');
const { Inbox } = await import('../App.jsx');
const { navOf } = await import('../historyNav.js');
const { shortcutFor, inField, layerOpen, neighbour } = await import('../shortcuts.js');

const here = () => navOf(window.history.state);
const reading = (subject) => screen.queryByText(`body of ${subject}`);
const key = (k, extra = {}) => fireEvent.keyDown(document.activeElement && document.activeElement !== document.body ? document.activeElement : document.body, { key: k, ...extra });
async function start() {
  render(<Inbox user={{ id: 'u' }} />);
  await screen.findByText('First');
  await waitFor(() => expect(here()).toMatchObject({ folder: 'INBOX', depth: 0 }));
  await screen.findByRole('button', { name: 'New message' }); // sending is on
}
const quiet = () => new Promise((r) => setTimeout(r, 60));

beforeEach(() => {
  window.history.replaceState({ before: 'app' }, '', '/');
  gate.hold = null;
  vi.clearAllMocks();
  globalThis.setViewportSize(1280, 800);
});

describe('which keys are shortcuts, and when they are left alone', () => {
  const ev = (k, target = document.body, extra = {}) => ({ key: k, target, ...extra });
  const el = (html) => { document.body.insertAdjacentHTML('beforeend', html); return document.body.lastElementChild; };
  afterEach(() => { document.body.innerHTML = ''; });

  it('five actions on six keys; any other key is nothing', () => {
    expect(['j', 'k', 'r', 'e', '#', 'Delete'].map((k) => shortcutFor(ev(k)))).toEqual(['next', 'prev', 'reply', 'archive', 'trash', 'trash']);
    for (const k of ['a', 'J', 'Enter', ' ', 'Backspace', 'ArrowDown', 'toString', 'constructor']) expect(shortcutFor(ev(k))).toBeNull();
  });

  it('not with Ctrl, Alt or Meta, not on a held key, not while composing a character, not when already handled', () => {
    for (const extra of [{ ctrlKey: true }, { altKey: true }, { metaKey: true }, { repeat: true }, { isComposing: true }, { defaultPrevented: true }]) {
      expect(shortcutFor(ev('e', document.body, extra))).toBeNull();
    }
    expect(shortcutFor(ev('#', document.body, { shiftKey: true }))).toBe('trash'); // # is Shift+3 on most keyboards
  });

  it('not while typing in any field, nor on a control with keys of its own', () => {
    for (const html of ['<input>', '<input type="search">', '<textarea></textarea>', '<select></select>', '<div contenteditable="true"></div>', '<div contenteditable></div>', '<div role="textbox"></div>', '<div role="combobox" aria-expanded="true"></div>', '<div role="dialog"><button>x</button></div>']) {
      const node = el(html);
      const target = node.querySelector('button') || node;
      expect(inField(target)).toBe(true);
      expect(shortcutFor(ev('e', target))).toBeNull();
      node.remove();
    }
    expect(inField(el('<button>Archive</button>'))).toBe(false);
    // The folder title after a pick: closed, focused, and no place to type.
    expect(inField(el('<div role="combobox" aria-expanded="false" tabindex="0"></div>'))).toBe(false);
    expect(inField(null)).toBe(false);
  });

  it('not when focus is in a field even if the key came from elsewhere', () => {
    const input = el('<input>');
    input.focus();
    expect(shortcutFor(ev('j', document.body))).toBeNull();
  });

  it('not under a layer: a dialog or menu on screen, or an entry the back stack holds', () => {
    expect(layerOpen()).toBe(false);
    const dialog = el('<div role="dialog"></div>');
    expect(layerOpen()).toBe(true);
    expect(shortcutFor(ev('j'))).toBeNull();
    dialog.remove();
    // A menu kept in the page while closed is not a layer.
    el('<div class="MuiModal-root MuiModal-hidden"><div role="menu"></div></div>');
    expect(layerOpen()).toBe(false);
    window.history.replaceState({ __geekBack: ['compose'] }, '');
    expect(layerOpen()).toBe(true);
    expect(shortcutFor(ev('j'))).toBeNull();
    window.history.replaceState({ __geekBack: [] }, '');
    expect(layerOpen()).toBe(false);
  });

  it('neighbour: forward from nothing is the first letter; the ends go nowhere', () => {
    const items = LISTS.INBOX;
    expect(neighbour(items, null, 1).uid).toBe(3);
    expect(neighbour(items, null, -1)).toBeNull();
    expect(neighbour(items, 3, 1).uid).toBe(2);
    expect(neighbour(items, 2, -1).uid).toBe(3);
    expect(neighbour(items, 1, 1)).toBeNull();
    expect(neighbour(items, 3, -1)).toBeNull();
    expect(neighbour(items, 77, 1)).toBeNull();
    expect(neighbour([], null, 1)).toBeNull();
  });
});

describe('next and previous', () => {
  it('j opens the first letter, then the next; k goes back; the ends stay put', async () => {
    await start();
    key('j');
    await waitFor(() => expect(reading('First')).not.toBeNull());
    key('j');
    await waitFor(() => expect(reading('Second')).not.toBeNull());
    key('k');
    await waitFor(() => expect(reading('First')).not.toBeNull());
    key('k');
    await quiet();
    expect(reading('First')).not.toBeNull();
    key('j'); key('j');
    await waitFor(() => expect(reading('Third')).not.toBeNull());
    key('j');
    await quiet();
    expect(reading('Third')).not.toBeNull();
  });

  it('the history gets what clicks would give it: one entry, rewritten, and one Back closes the letter', async () => {
    await start();
    const before = window.history.length;
    key('j');
    await waitFor(() => expect(here()).toMatchObject({ uid: 3, depth: 1 }));
    key('j');
    await waitFor(() => expect(here()).toMatchObject({ uid: 2, depth: 1 }));
    key('j');
    await waitFor(() => expect(here()).toMatchObject({ uid: 1, depth: 1 }));
    expect(window.history.length).toBe(before + 1);
    window.history.back();
    await waitFor(() => expect(reading('Third')).toBeNull());
    expect(here()).toMatchObject({ uid: null, depth: 0 });
    expect(window.history.state.before).toBe('app');
  });

  it('the row follows: it takes focus when focus was in the list', async () => {
    await start();
    document.querySelector('[data-row="3"]').focus();
    key('j');
    await waitFor(() => expect(reading('First')).not.toBeNull());
    key('j');
    await waitFor(() => expect(reading('Second')).not.toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(document.querySelector('[data-row="2"]')));
  });
});

describe('reply, archive, trash', () => {
  const openFirst = async () => { await start(); key('j'); await waitFor(() => expect(reading('First')).not.toBeNull()); };

  it('r starts a reply to the open letter', async () => {
    await openFirst();
    key('r');
    expect(await screen.findByRole('dialog', { name: 'Reply' })).toBeInTheDocument();
    expect(fake.draft).toHaveBeenCalledWith('INBOX', 3, { all: false });
  });

  it('e archives it and # moves it to Trash, each through the same move as the button', async () => {
    await openFirst();
    key('e');
    await waitFor(() => expect(api.moveMessage).toHaveBeenCalledWith('INBOX', 3, 'archive'));
    await waitFor(() => expect(reading('Second')).not.toBeNull());
    key('#', { shiftKey: true });
    await waitFor(() => expect(api.moveMessage).toHaveBeenCalledWith('INBOX', 2, 'trash'));
    await waitFor(() => expect(reading('Third')).not.toBeNull());
    key('Delete');
    await waitFor(() => expect(api.moveMessage).toHaveBeenCalledWith('INBOX', 1, 'trash'));
    expect(api.moveMessage).toHaveBeenCalledTimes(3);
  });

  it('nothing is filed with no letter open, or before the letter is on screen', async () => {
    await start();
    key('e'); key('#'); key('r');
    await quiet();
    let release;
    gate.hold = new Promise((r) => { release = r; });
    key('j');
    await quiet();
    key('e'); key('#'); key('r');
    await quiet();
    expect(api.moveMessage).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
    release();
    await waitFor(() => expect(reading('First')).not.toBeNull());
  });

  it('a folder that does not offer Archive does not archive on e', async () => {
    await start();
    fireEvent.mouseDown(screen.getByRole('combobox'));
    fireEvent.click(await screen.findByRole('option', { name: 'Archiv' }));
    await screen.findByText('Kept');
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
    await waitFor(() => expect((window.history.state?.__geekBack || []).length).toBe(0));
    // Focus is still on the folder title, as it is after a real pick.
    key('j');
    await waitFor(() => expect(reading('Kept')).not.toBeNull());
    key('e');
    await quiet();
    expect(api.moveMessage).not.toHaveBeenCalled();
  });

  it('the buttons say their key', async () => {
    await openFirst();
    expect(screen.getByRole('button', { name: 'Reply' })).toHaveAttribute('aria-keyshortcuts', 'R');
    expect(screen.getByRole('button', { name: 'Archive' })).toHaveAttribute('aria-keyshortcuts', 'E');
    expect(screen.getByRole('button', { name: 'Trash' })).toHaveAttribute('aria-keyshortcuts', '#');
  });
});

describe('the keys rest', () => {
  it('while typing in the search field: letters go into the field and nothing opens or moves', async () => {
    await start();
    key('j');
    await waitFor(() => expect(reading('First')).not.toBeNull());
    const box = screen.getByRole('searchbox');
    box.focus();
    for (const k of ['j', 'k', 'r', 'e', '#', 'Delete']) fireEvent.keyDown(box, { key: k });
    await quiet();
    expect(reading('First')).not.toBeNull();
    expect(api.moveMessage).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(here()).toMatchObject({ uid: 3, depth: 1 });
  });

  it('under an open compose: no letter opens under it, nothing is filed, and its history entry stays on top', async () => {
    await start();
    key('j');
    await waitFor(() => expect(reading('First')).not.toBeNull());
    key('r');
    const dialog = await screen.findByRole('dialog', { name: 'Reply' });
    const body = await screen.findByLabelText('Message');
    await waitFor(() => expect((window.history.state?.__geekBack || []).length).toBe(1));
    const length = window.history.length;
    const held = window.history.state;
    // Typed into the letter, and pressed on the dialog itself with no field focused.
    for (const k of ['j', 'e', '#']) { fireEvent.keyDown(body, { key: k }); fireEvent.keyDown(dialog, { key: k }); fireEvent.keyDown(document.body, { key: k }); }
    await quiet();
    expect(api.moveMessage).not.toHaveBeenCalled();
    expect(api.getMessage).toHaveBeenCalledTimes(1);
    expect(window.history.length).toBe(length);
    expect(window.history.state).toEqual(held);
    expect(screen.getByRole('dialog', { name: 'Reply' })).toBeInTheDocument();
  });

  it('with the folder menu open', async () => {
    await start();
    fireEvent.mouseDown(screen.getByRole('combobox'));
    await screen.findByRole('listbox');
    fireEvent.keyDown(document.body, { key: 'j' });
    await quiet();
    expect(api.getMessage).not.toHaveBeenCalled();
  });

  it('while picking messages', async () => {
    await start();
    fireEvent.click(screen.getByRole('button', { name: 'Select messages' }));
    await screen.findByText('0 selected');
    fireEvent.keyDown(document.body, { key: 'j' });
    await quiet();
    expect(api.getMessage).not.toHaveBeenCalled();
  });

  it('with Ctrl or Cmd held, so the browser keeps its own keys', async () => {
    await start();
    fireEvent.keyDown(document.body, { key: 'j', ctrlKey: true });
    fireEvent.keyDown(document.body, { key: 'r', metaKey: true });
    await quiet();
    expect(api.getMessage).not.toHaveBeenCalled();
  });
});

describe('the preview line', () => {
  it('a wide screen shows the first words after the subject, only on rows that have some', async () => {
    await start();
    const first = document.querySelector('[data-row="3"]');
    expect(first).toHaveTextContent('First·The first words of the first letter');
    expect(first.querySelector('[data-snippet]')).not.toBeNull();
    expect(document.querySelector('[data-row="2"] [data-snippet]')).toBeNull();
    expect(document.querySelector('[data-row="1"]')).toHaveTextContent('Third begins like this');
  });

  // Changed 2026-12-28: the phone used to show no first words at all.
  it("the phone's one narrow pane gives the first words a line of their own, under the subject", async () => {
    globalThis.setViewportSize(390, 844);
    await start();
    const line = document.querySelector('[data-row="3"] [data-snippet]');
    expect(line).toHaveTextContent('The first words of the first letter');
    expect(screen.getByText('First').contains(line)).toBe(false);
    expect(document.querySelector('[data-row="2"] [data-snippet]')).toBeNull();
  });
});

// Follow-up from the review (Gemmy #5536).
describe('while a folder is loading', () => {
  it('j does not ask the new folder for a letter of the old one', async () => {
    await start();
    let land;
    api.listMessages.mockImplementationOnce(() => new Promise((resolve) => { land = () => resolve({ total: 1, messages: LISTS.Archiv }); }));
    fireEvent.mouseDown(screen.getByRole('combobox'));
    fireEvent.click(await screen.findByRole('option', { name: 'Archiv' }));
    await waitFor(() => expect(land).toBeTypeOf('function'));
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
    await waitFor(() => expect((window.history.state?.__geekBack || []).length).toBe(0));
    key('j');
    await quiet();
    expect(api.getMessage).not.toHaveBeenCalled();
    land();
    await screen.findByText('Kept');
    key('j');
    await waitFor(() => expect(api.getMessage).toHaveBeenCalledWith('Archiv', 9));
  });
});

// DAILY_USE_SPEC through the whole app: move to a folder (D1), Empty Trash (D2),
// Unsubscribe (D3), the signature (D5) and a swiped row (D6). api.js is mocked.
import React from 'react';
import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react';

vi.setConfig({ testTimeout: 15_000 });

const FOLDERS = [
  { path: 'INBOX', name: 'INBOX', specialUse: '\\Inbox', messages: 2 },
  { path: 'Archive', name: 'Archive', specialUse: '\\Archive', messages: 0 },
  { path: 'Trash', name: 'Trash', specialUse: '\\Trash', messages: 3 },
  { path: 'Receipts', name: 'Receipts', specialUse: null, messages: 0 },
];
const row = (uid, subject) => ({ uid, subject, from: [{ name: 'Longread', address: 'news@l.test' }], to: [], cc: [], date: '2026-12-24T10:00:00Z', seen: true, flagged: false });
const LISTS = { INBOX: [row(7, 'Issue 214'), row(8, 'Hall keys')], Trash: [row(1, 'Old one'), row(2, 'Old two'), row(3, 'Old three')] };
const state = { unsubscribe: null, identities: [{ id: 'sam', address: 'sam@x.test', name: 'Sam', signature: 'Sam Rivers' }] };
const letter = (uid) => ({ ...row(uid, uid === 7 ? 'Issue 214' : 'Hall keys'), folder: 'INBOX', attachments: [], blockedImages: 0, text: 'body', html: null, unsubscribe: state.unsubscribe, invite: null });

vi.mock('../api.js', async (orig) => {
  const real = await orig();
  return {
    api: {},
    moveTarget: real.moveTarget,
    BULK_MAX: real.BULK_MAX,
    getFeatures: vi.fn(async () => ({ threads: false })),
    getSendSetup: vi.fn(async () => ({ identities: state.identities, drafts: false })),
    listFolders: vi.fn(async () => FOLDERS),
    listMessages: vi.fn(async (folder) => ({ total: (LISTS[folder] || []).length, messages: LISTS[folder] || [], uidValidity: '9' })),
    getMessage: vi.fn(async (folder, uid) => letter(uid)),
    findPeople: vi.fn(async () => []),
    setSeen: vi.fn(async () => {}), setFlagged: vi.fn(async () => {}), notJunk: vi.fn(), searchMessages: vi.fn(),
    moveMessage: vi.fn(async () => ({ ok: true, folder: 'Receipts', uidMap: { 7: 70 }, uidValidity: '5' })),
    bulkAction: vi.fn(async (folder, uids) => ({ done: uids, failed: [], folder: 'Archive', uidMap: Object.fromEntries(uids.map((u) => [u, u + 100])) })),
    createFolder: vi.fn(async (name) => ({ path: name, name })),
    emptyTrash: vi.fn(async () => ({ ok: true, deleted: 3, left: 0 })),
    unsubscribe: vi.fn(async () => ({ ok: true })),
    saveSignature: vi.fn(async (from, text) => ({ ok: true, signature: text })),
    getPushKey: vi.fn(), listPushDevices: vi.fn(async () => []), addPushDevice: vi.fn(), removePushDevice: vi.fn(), sendTestPush: vi.fn(),
  };
});
vi.mock('@geeksuite/auth', () => ({
  SecondFactorGate: ({ children }) => children,
  getMe: vi.fn(), loginRedirect: vi.fn(), startRefreshTimer: vi.fn(), stopRefreshTimer: vi.fn(),
  setupAxiosInterceptors: vi.fn(),
}));
const fake = { send: vi.fn(), draft: vi.fn(), recent: vi.fn(async () => []) };
vi.mock('../sendClient.js', async (orig) => ({ ...(await orig()), createSendClient: () => fake }));

const api = await import('../api.js');
const { Inbox } = await import('../App.jsx');

beforeEach(() => {
  state.unsubscribe = null;
  Object.values(api).forEach((f) => f?.mockClear?.());
  fake.send.mockReset();
});

const openLetter = async (subject) => {
  render(<Inbox user={{ id: 'u' }} />);
  fireEvent.click(await screen.findByText(subject));
  await screen.findByLabelText('Mark unread');
};
const pickFolder = async (name) => {
  fireEvent.mouseDown(await screen.findByRole('combobox', { name: 'Folder' }));
  fireEvent.click(await screen.findByRole('option', { name: new RegExp(name) }));
};

describe('D1: move to a folder', () => {
  it('moves the open letter to a folder of the person\'s own, by its path, and says where', async () => {
    await openLetter('Issue 214');
    fireEvent.click(screen.getByRole('button', { name: 'Move to a folder' }));
    const menu = await screen.findByRole('dialog', { name: 'Move to' });
    expect(within(menu).queryByText('Inbox')).toBeNull(); // not the folder it is in
    fireEvent.click(within(menu).getByText('Receipts'));
    await waitFor(() => expect(api.moveMessage).toHaveBeenCalledWith('INBOX', 7, { folder: 'Receipts', label: 'Receipts' }, '9'));
    expect(await screen.findByText('Moved to Receipts.')).toBeTruthy();
    // The way back is to the Inbox, by the server's own name for it.
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(api.bulkAction).toHaveBeenCalledWith('Receipts', [70], { action: 'move', to: 'inbox', uidValidity: '5' }));
  });
  it('moves to Archive by the server\'s name for it, exactly as the Archive button does', async () => {
    await openLetter('Issue 214');
    fireEvent.click(screen.getByRole('button', { name: 'Move to a folder' }));
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'Move to' })).getByText('Archive'));
    await waitFor(() => expect(api.moveMessage).toHaveBeenCalledWith('INBOX', 7, 'archive', '9'));
  });
});

describe('D2: Empty Trash', () => {
  it('is offered only in Trash, asks first, and deletes nothing on Cancel', async () => {
    render(<Inbox user={{ id: 'u' }} />);
    await screen.findByText('Issue 214');
    expect(screen.queryByRole('button', { name: 'Empty Trash' })).toBeNull();
    await pickFolder('Trash');
    await screen.findByText('Old one');
    fireEvent.click(await screen.findByRole('button', { name: 'Empty Trash' }));
    const ask = await screen.findByRole('dialog', { name: 'Empty Trash?' });
    expect(ask.textContent).toContain('Delete all 3 letters in Trash for good? This cannot be undone.');
    fireEvent.click(within(ask).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Empty Trash?' })).toBeNull());
    expect(api.emptyTrash).not.toHaveBeenCalled();
  });
  it('deletes on a yes, says how many, and offers no Undo', async () => {
    render(<Inbox user={{ id: 'u' }} />);
    await pickFolder('Trash');
    await screen.findByText('Old one');
    fireEvent.click(await screen.findByRole('button', { name: 'Empty Trash' }));
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'Empty Trash?' })).getByRole('button', { name: 'Delete 3 letters' }));
    await waitFor(() => expect(api.emptyTrash).toHaveBeenCalledWith('Trash'));
    expect(await screen.findByText('3 letters deleted.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
  });
});

describe('D3: Unsubscribe', () => {
  it('has no button on a letter that names no way off its list', async () => {
    await openLetter('Issue 214');
    expect(screen.queryByRole('button', { name: 'Unsubscribe' })).toBeNull();
  });
  it('one click: asks first, then the server is told which letter, never an address', async () => {
    state.unsubscribe = { oneClick: true, link: 'https://l.test/u/1', mailto: null };
    await openLetter('Issue 214');
    fireEvent.click(await screen.findByRole('button', { name: 'Unsubscribe' }));
    expect(api.unsubscribe).not.toHaveBeenCalled();
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'Unsubscribe?' })).getByRole('button', { name: 'Unsubscribe' }));
    await waitFor(() => expect(api.unsubscribe).toHaveBeenCalledWith('INBOX', 7, '9'));
    expect(await screen.findByText('Unsubscribed from Longread.')).toBeTruthy();
  });
  it('by mail: opens a letter to the list\'s address for the person to send', async () => {
    state.unsubscribe = { oneClick: false, link: null, mailto: { address: 'leave@l.test', subject: 'unsubscribe me' } };
    await openLetter('Issue 214');
    fireEvent.click(await screen.findByRole('button', { name: 'Unsubscribe' }));
    await screen.findByLabelText('Message');
    expect(await screen.findByText(/leave@l\.test/)).toBeTruthy(); // the address, already a recipient
    expect(screen.getByLabelText('Subject').value).toBe('unsubscribe me');
    expect(api.unsubscribe).not.toHaveBeenCalled();
    expect(fake.send).not.toHaveBeenCalled();
  });
  it('by link: opens the list\'s page in a new tab', async () => {
    state.unsubscribe = { oneClick: false, link: 'https://l.test/prefs', mailto: null };
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    await openLetter('Issue 214');
    fireEvent.click(await screen.findByRole('button', { name: 'Unsubscribe' }));
    expect(open).toHaveBeenCalledWith('https://l.test/prefs', '_blank', 'noopener,noreferrer');
    open.mockRestore();
  });
});

describe('D5: signature', () => {
  it('starts a new letter with it, and a saved change replaces it in the letter', async () => {
    render(<Inbox user={{ id: 'u' }} />);
    fireEvent.click(await screen.findByLabelText('New message'));
    await screen.findByLabelText('Message');
    expect(screen.getByLabelText('Message').value).toBe('\n\n-- \nSam Rivers');
    fireEvent.click(screen.getByRole('button', { name: 'Signature…' }));
    const box = await screen.findByRole('dialog', { name: 'Signature' });
    fireEvent.change(within(box).getByLabelText('Signature'), { target: { value: 'Sam\nPlot 12' } });
    fireEvent.click(within(box).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.saveSignature).toHaveBeenCalledWith('sam@x.test', 'Sam\nPlot 12'));
    await waitFor(() => expect(screen.getByLabelText('Message').value).toBe('\n\n-- \nSam\nPlot 12'));
  });
});

describe('D6: a swiped row', () => {
  it('is archived by one call for that row, leaves the list, and can be undone', async () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 390 });
    render(<Inbox user={{ id: 'u' }} />);
    await screen.findByText('Hall keys');
    const el = document.querySelector('[data-swipe="8"] [data-row]');
    fireEvent.touchStart(el, { touches: [{ clientX: 100, clientY: 200 }] });
    fireEvent.touchMove(el, { touches: [{ clientX: 300, clientY: 204 }] });
    await act(async () => { fireEvent.touchEnd(el); });
    await waitFor(() => expect(api.bulkAction).toHaveBeenCalledWith('INBOX', [8], { action: 'move', to: 'archive', uidValidity: '9' }));
    await waitFor(() => expect(screen.queryByText('Hall keys')).toBeNull());
    expect(screen.getByText('Issue 214')).toBeTruthy();
    expect(await screen.findByText('Archived.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Undo' })).toBeTruthy();
  });
});

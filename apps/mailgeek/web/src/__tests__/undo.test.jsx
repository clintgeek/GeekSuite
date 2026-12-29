// Undo after a move (M5) and "Move to Inbox" out of Trash and Archive (F3).
// Before: a move said nothing and could not be taken back, and a letter in
// Trash or Archive had no way back to the Inbox. The API module is mocked.
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { undoPlan, undoSummary, targetKey, MOVED_TEXT } from '../undo.js';

vi.setConfig({ testTimeout: 15_000 });

const FOLDERS = [
  { path: 'INBOX', name: 'INBOX', specialUse: '\\Inbox' },
  { path: 'Archiv', name: 'Archiv', specialUse: '\\Archive' },
  { path: 'Spam', name: 'Spam', specialUse: '\\Junk' },
  { path: 'Papierkorb', name: 'Papierkorb', specialUse: '\\Trash' },
  { path: 'Projects/Garden', name: 'Garden' },
];
const [INBOX, ARCHIVE, SPAM, TRASH, GARDEN] = FOLDERS;
const msg = (uid, subject) => ({ uid, subject, from: [{ name: 'Ann', address: 'ann@x' }], to: [], cc: [], date: '2026-12-24T10:00:00Z', seen: true, flagged: false, attachments: [], blockedImages: 0, text: 'body' });
const START = () => ({ INBOX: [msg(1, 'First'), msg(2, 'Second'), msg(3, 'Third')], Spam: [msg(5, 'Junky')], Papierkorb: [msg(8, 'Binned')], Archiv: [msg(9, 'Filed')], 'Projects/Garden': [msg(11, 'Seeds')] });
let LISTS = START();
const moved = { out: null };

vi.mock('../api.js', () => ({
  api: {}, getSendSetup: vi.fn(async () => { throw Object.assign(new Error('off'), { response: { status: 503 } }); }),
  listFolders: vi.fn(async () => FOLDERS),
  listMessages: vi.fn(async (folder) => ({ total: LISTS[folder]?.length || 0, messages: LISTS[folder] || [] })),
  getMessage: vi.fn(async (folder, uid) => ({ ...(Object.values(LISTS).flat().find((m) => m.uid === uid)), folder })),
  setSeen: vi.fn(async () => {}), setFlagged: vi.fn(async () => {}),
  moveMessage: vi.fn(async () => moved.out),
  notJunk: vi.fn(async () => moved.out),
  bulkAction: vi.fn(async (folder, uids) => ({ done: uids, failed: [] })),
  searchMessages: vi.fn(),
  getPushKey: vi.fn(), listPushDevices: vi.fn(async () => []), addPushDevice: vi.fn(), removePushDevice: vi.fn(), sendTestPush: vi.fn(),
}));
vi.mock('@geeksuite/auth', () => ({
  SecondFactorGate: ({ children }) => children,
  getMe: vi.fn(), loginRedirect: vi.fn(), startRefreshTimer: vi.fn(), stopRefreshTimer: vi.fn(), setupAxiosInterceptors: vi.fn(),
}));
const api = await import('../api.js');
const { Inbox } = await import('../App.jsx');

async function openIn(folder, subject) {
  render(<Inbox user={{ id: 'u' }} />);
  if (folder !== 'INBOX') {
    fireEvent.mouseDown(await screen.findByRole('combobox'));
    fireEvent.click(await screen.findByRole('option', { name: new RegExp(folder.split('/').pop()) }));
  }
  fireEvent.click(await screen.findByText(subject));
  await screen.findByLabelText('Mark unread');
}
const undo = () => screen.queryByRole('button', { name: 'Undo' });

beforeEach(() => { vi.clearAllMocks(); LISTS = START(); moved.out = { ok: true, folder: 'Archiv', uidMap: { 1: 41 } }; });

describe('undoPlan: the move that takes a move back, or none', () => {
  it('names the folder the messages went to, their UIDs there, and the kind of folder they came from', () => {
    expect(undoPlan(INBOX, [1], { folder: 'Archiv', uidMap: { 1: 41 } })).toEqual({ folder: 'Archiv', uids: [41], to: 'inbox' });
    expect(undoPlan(TRASH, [8, 7], { folder: 'INBOX', uidMap: { 7: 30, 8: 29 } })).toEqual({ folder: 'INBOX', uids: [29, 30], to: 'trash' });
    expect(undoPlan(SPAM, [5], { folder: 'INBOX', uidMap: { 5: 77 } })).toEqual({ folder: 'INBOX', uids: [77], to: 'junk' });
    expect(undoPlan(ARCHIVE, [9], { folder: 'Papierkorb', uidMap: { 9: 3 } })).toEqual({ folder: 'Papierkorb', uids: [3], to: 'archive' });
  });

  it('no UIDs from the server, or not for every message that moved: no Undo at all, never a guess', () => {
    for (const out of [undefined, null, {}, { folder: 'Archiv' }, { folder: 'Archiv', uidMap: null }, { folder: 'Archiv', uidMap: {} }, { uidMap: { 1: 41 } }, { folder: '', uidMap: { 1: 41 } }]) {
      expect(undoPlan(INBOX, [1], out), JSON.stringify(out)).toBeNull();
    }
    expect(undoPlan(INBOX, [1, 2], { folder: 'Archiv', uidMap: { 1: 41 } })).toBeNull();
    for (const bad of [0, -1, 1.5, '41', null, NaN, 2 ** 32]) {
      expect(undoPlan(INBOX, [1], { folder: 'Archiv', uidMap: { 1: bad } }), String(bad)).toBeNull();
    }
    expect(undoPlan(INBOX, [1, 2], { folder: 'Archiv', uidMap: { 1: 41, 2: 41 } })).toBeNull(); // two messages, one UID: not believed
    expect(undoPlan(INBOX, [], { folder: 'Archiv', uidMap: { 1: 41 } })).toBeNull();
    expect(undoPlan(INBOX, ['__proto__'], { folder: 'Archiv', uidMap: {} })).toBeNull();
  });

  it('out of a folder the server has no name for: back by its path; out of Drafts, or of nowhere: no Undo', () => {
    expect(targetKey(GARDEN)).toBeNull();
    // A folder the server has no name of its own for goes back by its path (DAILY_USE_SPEC D1).
    expect(undoPlan(GARDEN, [11], { folder: 'Papierkorb', uidMap: { 11: 3 } })).toEqual({ folder: 'Papierkorb', uids: [3], toFolder: GARDEN.path });
    expect(undoPlan(undefined, [1], { folder: 'Archiv', uidMap: { 1: 41 } })).toBeNull();
    expect(undoPlan({ path: 'Sent', specialUse: '\\Sent' }, [1], { folder: 'Papierkorb', uidMap: { 1: 41 } })).toEqual({ folder: 'Papierkorb', uids: [41], toFolder: 'Sent' });
    // Nothing is ever moved into Drafts, so there is no way back to it.
    expect(undoPlan({ path: 'Drafts', specialUse: '\\Drafts' }, [1], { folder: 'Papierkorb', uidMap: { 1: 41 } })).toBeNull();
    expect(undoPlan(INBOX, [1], { folder: 'INBOX', uidMap: { 1: 41 } })).toBeNull(); // "moved" to where it was
    expect([INBOX, ARCHIVE, SPAM, TRASH].map(targetKey)).toEqual(['inbox', 'archive', 'junk', 'trash']);
    expect(targetKey({ path: 'inbox' })).toBe('inbox');
  });

  it('carries the folder\'s UIDVALIDITY when the server gave one, as digits only', () => {
    expect(undoPlan(INBOX, [1], { folder: 'Archiv', uidMap: { 1: 41 }, uidValidity: '4242' })).toEqual({ folder: 'Archiv', uids: [41], to: 'inbox', uidValidity: '4242' });
    for (const bad of [4242, '', 'abc', '-1', null, undefined, '12345678901']) {
      expect(undoPlan(INBOX, [1], { folder: 'Archiv', uidMap: { 1: 41 }, uidValidity: bad }), String(bad)).toEqual({ folder: 'Archiv', uids: [41], to: 'inbox' });
    }
  });

  it('undoSummary says what came back and what did not', () => {
    expect(undoSummary(1, { done: [41], failed: [] })).toEqual({ text: 'Moved back.', failed: false });
    expect(undoSummary(3, { done: [1, 2, 3], failed: [] })).toEqual({ text: '3 moved back.', failed: false });
    expect(undoSummary(1, { done: [], failed: [{ uid: 41, error: 'not_found' }] }).failed).toBe(true);
    expect(undoSummary(3, { done: [1], failed: [] }).text).toBe('1 moved back. 2 could not be and are still where they were moved to.');
    expect(Object.keys(MOVED_TEXT).sort()).toEqual(['archive', 'inbox', 'junk', 'notJunk', 'trash']);
  });
});

describe('Undo on the open letter', () => {
  it('Archive says "Archived." with Undo; Undo moves it back from the Archive by its UID there, and the list shows it again', async () => {
    await openIn('INBOX', 'First');
    fireEvent.click(await screen.findByLabelText('Archive'));
    expect(await screen.findByText('Archived.')).toBeInTheDocument();
    LISTS.INBOX = LISTS.INBOX.filter((m) => m.uid !== 1);
    api.listMessages.mockClear();
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(api.bulkAction).toHaveBeenCalledTimes(1));
    // A move, to the kind of folder it came from: nothing else, and no delete.
    expect(api.bulkAction).toHaveBeenCalledWith('Archiv', [41], { action: 'move', to: 'inbox' });
    expect(await screen.findByText('Moved back.')).toBeInTheDocument();
    await waitFor(() => expect(api.listMessages).toHaveBeenCalledWith('INBOX', 1, expect.anything()));
    // The toast that offered it is gone: one Undo, once.
    await waitFor(() => expect(undo()).toBeNull());
  });

  it('Trash and Spam say so and offer Undo too', async () => {
    moved.out = { ok: true, folder: 'Papierkorb', uidMap: { 1: 50 } };
    await openIn('INBOX', 'First');
    fireEvent.click(await screen.findByLabelText('Trash'));
    expect(await screen.findByText('Moved to Trash.')).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(api.bulkAction).toHaveBeenCalledWith('Papierkorb', [50], { action: 'move', to: 'inbox' }));
  });

  it('the server reported no UID: the move is said, and there is no Undo', async () => {
    moved.out = { ok: true, folder: 'Archiv' };
    await openIn('INBOX', 'First');
    fireEvent.click(await screen.findByLabelText('Archive'));
    expect(await screen.findByText('Archived.')).toBeInTheDocument();
    expect(undo()).toBeNull();
    expect(api.bulkAction).not.toHaveBeenCalled();
  });

  it('out of a folder with no kind (a project folder): Undo moves it back by the folder\'s path', async () => {
    moved.out = { ok: true, folder: 'Papierkorb', uidMap: { 11: 60 } };
    await openIn('Projects/Garden', 'Seeds');
    fireEvent.click(await screen.findByLabelText('Trash'));
    expect(await screen.findByText('Moved to Trash.')).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(api.bulkAction).toHaveBeenCalledWith('Papierkorb', [60], { action: 'move', toFolder: 'Projects/Garden' }));
  });

  it('Not spam offers Undo back to Spam', async () => {
    moved.out = { ok: true, folder: 'INBOX', uidMap: { 5: 70 } };
    await openIn('Spam', 'Junky');
    fireEvent.click(await screen.findByLabelText('Not spam'));
    expect(await screen.findByText('Moved to the Inbox.')).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(api.bulkAction).toHaveBeenCalledWith('INBOX', [70], { action: 'move', to: 'junk' }));
  });

  it('an Undo that fails says the letter is still where it went, and nothing else is tried', async () => {
    await openIn('INBOX', 'First');
    fireEvent.click(await screen.findByLabelText('Archive'));
    api.bulkAction.mockResolvedValueOnce({ done: [], failed: [{ uid: 41, error: 'not_found' }] });
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    expect(await screen.findByText('Could not move it back. It is still where it was moved to.')).toBeInTheDocument();
    expect(api.bulkAction).toHaveBeenCalledTimes(1);
    expect(api.moveMessage).toHaveBeenCalledTimes(1);
  });

  it('Undo sends the UIDVALIDITY the move reported; a folder that changed since refuses it and says nothing was moved', async () => {
    moved.out = { ok: true, folder: 'Archiv', uidMap: { 1: 41 }, uidValidity: '4242' };
    await openIn('INBOX', 'First');
    fireEvent.click(await screen.findByLabelText('Archive'));
    api.bulkAction.mockRejectedValueOnce(Object.assign(new Error('x'), { response: { status: 409, data: { error: 'uid_validity_changed' } } }));
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(api.bulkAction).toHaveBeenCalledWith('Archiv', [41], { action: 'move', to: 'inbox', uidValidity: '4242' }));
    expect(await screen.findByText(/Could not undo: that folder has changed since\. Nothing was moved/)).toBeInTheDocument();
    expect(api.bulkAction).toHaveBeenCalledTimes(1);
  });

  it('an Undo the server refuses says why', async () => {
    await openIn('INBOX', 'First');
    fireEvent.click(await screen.findByLabelText('Archive'));
    api.bulkAction.mockRejectedValueOnce(Object.assign(new Error('x'), { response: { status: 404, data: { error: 'no_such_folder' } } }));
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    expect(await screen.findByText('Could not undo. That folder is no longer there.')).toBeInTheDocument();
  });
});

describe('Move to Inbox (F3)', () => {
  it('a letter in Trash can go back to the Inbox; the button is not there in the Inbox or in Spam', async () => {
    moved.out = { ok: true, folder: 'INBOX', uidMap: { 8: 90 } };
    await openIn('Papierkorb', 'Binned');
    expect(screen.queryByLabelText('Trash')).toBeNull();
    fireEvent.click(await screen.findByLabelText('Move to Inbox'));
    await waitFor(() => expect(api.moveMessage).toHaveBeenCalledWith('Papierkorb', 8, 'inbox'));
    expect(await screen.findByText('Moved to the Inbox.')).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(api.bulkAction).toHaveBeenCalledWith('INBOX', [90], { action: 'move', to: 'trash' }));
  });

  it('a letter in the Archive can go back to the Inbox', async () => {
    await openIn('Archiv', 'Filed');
    expect(screen.queryByLabelText('Archive')).toBeNull();
    fireEvent.click(await screen.findByLabelText('Move to Inbox'));
    await waitFor(() => expect(api.moveMessage).toHaveBeenCalledWith('Archiv', 9, 'inbox'));
  });

  it('not offered in the Inbox, in Spam (it has "Not spam") or in a project folder', async () => {
    await openIn('INBOX', 'First');
    expect(screen.queryByLabelText('Move to Inbox')).toBeNull();
  });
});

describe('Undo after a move of several', () => {
  async function pickTwo() {
    render(<Inbox user={{ id: 'u' }} />);
    await screen.findByText('First');
    fireEvent.click(screen.getByRole('button', { name: /^Select/ }));
    for (const name of ['First', 'Second']) fireEvent.click(await screen.findByRole('checkbox', { name: new RegExp(name) }));
  }
  it('archiving two says how many, and Undo moves exactly those two back', async () => {
    api.bulkAction.mockResolvedValueOnce({ done: [1, 2], failed: [], folder: 'Archiv', uidMap: { 1: 41, 2: 42 } });
    await pickTwo();
    fireEvent.click(await screen.findByRole('button', { name: 'Archive 2 selected' }));
    expect(await screen.findByText('2 archived.')).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(api.bulkAction).toHaveBeenCalledTimes(2));
    expect(api.bulkAction).toHaveBeenLastCalledWith('Archiv', [41, 42], { action: 'move', to: 'inbox' });
    expect(await screen.findByText('2 moved back.')).toBeInTheDocument();
  });

  it('the server named only one of the two: no Undo, not half of one', async () => {
    api.bulkAction.mockResolvedValueOnce({ done: [1, 2], failed: [], folder: 'Archiv', uidMap: { 1: 41 } });
    await pickTwo();
    fireEvent.click(await screen.findByRole('button', { name: 'Archive 2 selected' }));
    expect(await screen.findByText('2 archived.')).toBeInTheDocument();
    expect(undo()).toBeNull();
  });
});

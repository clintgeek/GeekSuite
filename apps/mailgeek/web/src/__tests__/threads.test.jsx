// Conversations in the app (READING_SPEC R2). The API module is mocked;
// nothing here touches a network.
import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { byFolder, firstToRead, letterUids, noThreads, rowOfThread, rowsOutcome } from '../threads.js';
import { threadWho } from '../format.js';

const FOLDERS = [
  { path: 'INBOX', name: 'INBOX', specialUse: '\\Inbox' },
  { path: 'Sent', name: 'Sent', specialUse: '\\Sent' },
  { path: 'Archiv', name: 'Archiv', specialUse: '\\Archive' },
  { path: 'Entwürfe', name: 'Entwürfe', specialUse: '\\Drafts' },
];
const ann = { name: 'Ann', address: 'ann@x.test' };
const me = { name: 'Clint', address: 'me@x.test' };
const letter = (folder, uid, from, extra = {}) => ({ folder, uid, uidValidity: folder === 'INBOX' ? '7' : '9', subject: 'Trip', from: [from], to: [], cc: [], date: `2026-12-2${uid % 9}T10:00:00Z`, seen: true, flagged: false, snippet: `words ${folder} ${uid}`, attachments: [], ...extra });
const TRIP = [letter('INBOX', 1, ann, { snippet: 'shall we go' }), letter('Sent', 5, me, { snippet: 'yes lets' }), letter('INBOX', 3, ann, { seen: false, snippet: 'booked it' })];
const state = { on: true, ready: true, threads: [] };
const refusal = (status, error) => Object.assign(new Error(error), { response: { status, data: { error } } });

vi.mock('../api.js', () => ({
  api: {},
  getSendSetup: vi.fn(async () => ({ identities: [{ id: 'main', address: 'me@x.test', name: 'Clint' }], drafts: false })),
  getFeatures: vi.fn(async () => ({ threads: state.on })),
  listFolders: vi.fn(async () => FOLDERS),
  listThreads: vi.fn(async () => { if (!state.ready) throw refusal(503, 'threads_not_ready'); return { total: state.threads.length, threads: state.threads, uidValidity: '7' }; }),
  getThread: vi.fn(async () => ({ id: 't1', messages: TRIP })),
  listMessages: vi.fn(async () => ({ total: 1, messages: [{ uid: 40, subject: 'A plain letter', from: [ann], to: [], date: '2026-12-24T10:00:00Z', seen: true, flagged: false }], uidValidity: '7' })),
  getMessage: vi.fn(async (folder, uid) => ({ ...(TRIP.find((l) => l.folder === folder && l.uid === uid) || letter(folder, uid, ann)), folder, uid, text: `the letter ${folder} ${uid}` })),
  setSeen: vi.fn(async () => {}),
  setFlagged: vi.fn(async () => {}),
  moveMessage: vi.fn(async () => ({ ok: true })),
  notJunk: vi.fn(async () => ({ ok: true })),
  bulkAction: vi.fn(async (folder, uids) => ({ done: uids, failed: [] })),
  searchMessages: vi.fn(),
  getPushKey: vi.fn(), listPushDevices: vi.fn(async () => []), addPushDevice: vi.fn(), removePushDevice: vi.fn(), sendTestPush: vi.fn(),
}));
vi.mock('../sendClient.js', async (orig) => ({ ...(await orig()), createSendClient: () => ({ recent: async () => [], draft: async () => ({}), send: async () => ({}) }) }));
vi.mock('@geeksuite/auth', () => ({
  SecondFactorGate: ({ children }) => children,
  getMe: vi.fn(), loginRedirect: vi.fn(), startRefreshTimer: vi.fn(), stopRefreshTimer: vi.fn(),
  setupAxiosInterceptors: vi.fn(),
}));

const api = await import('../api.js');
const { Inbox } = await import('../App.jsx');
const THREAD = { id: 't1', top: 3, count: 3, uids: [1, 3], people: [ann, me], to: [], subject: 'Trip', date: '2026-12-23T10:00:00Z', snippet: 'booked it', unread: true, flagged: false };
const LONE = { id: 't2', top: 2, count: 1, uids: [2], people: [ann], to: [], subject: 'Lone letter', date: '2026-12-22T10:00:00Z', snippet: 'just one', unread: false, flagged: false };

beforeEach(() => { vi.clearAllMocks(); state.on = true; state.ready = true; state.threads = [THREAD, LONE]; });

async function openTrip() {
  render(<Inbox user={{ id: 'u' }} />);
  fireEvent.click(await screen.findByText('Trip'));
  await screen.findByText('the letter INBOX 3');
}

describe('the pure parts', () => {
  it('a thread becomes a row keyed by its newest letter here, standing for its letters in this folder', () => {
    const row = rowOfThread(THREAD);
    expect([row.uid, row.threadId, row.uids, row.count, row.seen]).toEqual([3, 't1', [1, 3], 3, false]);
    expect(letterUids([row, { uid: 9 }, rowOfThread(LONE)])).toEqual([1, 2, 3, 9]);
  });
  it('a bulk answer about letters is retold about rows: done only when every letter went', () => {
    const rows = [{ uid: 3, uids: [1, 3] }, { uid: 9, uids: [8, 9] }, { uid: 20, uids: [20] }, { uid: 30 }];
    const out = rowsOutcome(rows, { done: [1, 3, 8, 30], failed: [{ uid: 9, error: 'move_failed' }, { uid: 20, error: 'not_found' }] });
    expect(out).toEqual({ done: [3, 30], failed: [{ uid: 9, error: 'move_failed' }, { uid: 20, error: 'not_found' }] });
    // A letter that was already gone does not hold its row back.
    expect(rowsOutcome([{ uid: 3, uids: [1, 3] }], { done: [3], failed: [{ uid: 1, error: 'not_found' }] }).done).toEqual([3]);
  });
  it('letters are grouped by folder, each under its own numbering; a conversation opens at its first unread letter, else its newest', () => {
    expect(byFolder(TRIP)).toEqual([{ folder: 'INBOX', uidValidity: '7', uids: [1, 3] }, { folder: 'Sent', uidValidity: '9', uids: [5] }]);
    expect(firstToRead(TRIP).uid).toBe(3);
    expect(firstToRead(TRIP.map((l) => ({ ...l, seen: true }))).uid).toBe(3);
    expect(firstToRead([{ uid: 1, seen: false }, { uid: 2, seen: false }]).uid).toBe(1);
  });
  it('who a row is about: everyone in order, your own addresses as "me"; only you → who it went to', () => {
    const self = new Set(['me@x.test']);
    expect(threadWho({ people: [ann, me] }, self)).toEqual({ text: 'Ann, me', name: 'Ann' });
    expect(threadWho({ people: [me, ann] }, self)).toEqual({ text: 'me, Ann', name: 'Ann' });
    expect(threadWho({ people: [me], to: [{ name: 'Bob', address: 'bob@x.test' }] }, self).text).toBe('To Bob');
    expect(threadWho({ people: [ann, me] }).text).toBe('Ann, Clint');
  });
  it('only the two "no conversations here" refusals send the app back to letters', () => {
    expect(noThreads(refusal(503, 'threads_not_ready'))).toBe(true);
    expect(noThreads(refusal(404, 'threads_off'))).toBe(true);
    expect(noThreads(refusal(503, 'AUTH_UNAVAILABLE'))).toBe(false);
    expect(noThreads(new Error('offline'))).toBe(false);
  });
});

it('the list shows one row per conversation: who is in it, how many letters, unread if any is', async () => {
  render(<Inbox user={{ id: 'u' }} />);
  const row = (await screen.findByText('Trip')).closest('[data-row]');
  expect(within(row).getByText(/Ann, me/)).toBeInTheDocument();
  expect(within(row).getByLabelText('3 letters')).toBeInTheDocument();
  expect(within(row).getByText('Unread')).toBeInTheDocument();
  const lone = screen.getByText('Lone letter').closest('[data-row]');
  expect(within(lone).queryByLabelText(/letters/)).toBeNull();
  expect(api.listMessages).not.toHaveBeenCalled();
});

it('opening a conversation shows its first unread letter, the others folded around it, and counts all of it as read', async () => {
  await openTrip();
  expect(api.getThread).toHaveBeenCalledWith('t1', 'INBOX');
  expect(api.getMessage).toHaveBeenCalledWith('INBOX', 3, { uidValidity: '7' });
  const folded = screen.getByRole('list', { name: 'Other letters in this conversation' });
  expect(within(folded).getByRole('button', { name: /Open the letter from Ann/ })).toBeInTheDocument();
  expect(within(folded).getByRole('button', { name: /Open the letter from me/ })).toBeInTheDocument();
  expect(within(folded).getByText('yes lets')).toBeInTheDocument();
  // The one unread letter is marked read, in its own folder, under that folder's numbering.
  await waitFor(() => expect(api.bulkAction).toHaveBeenCalledWith('INBOX', [3], { action: 'seen', seen: true, uidValidity: '7' }));
});

it('pressing a folded letter opens it in place of the one that was open, from its own folder', async () => {
  await openTrip();
  fireEvent.click(screen.getByRole('button', { name: /Open the letter from me/ }));
  await screen.findByText('the letter Sent 5');
  expect(api.getMessage).toHaveBeenLastCalledWith('Sent', 5, { uidValidity: '9' });
  expect(screen.queryByText('the letter INBOX 3')).toBeNull();
  // The letter that was open is now one of the folded ones.
  expect(screen.getAllByRole('button', { name: /Open the letter from Ann/ })).toHaveLength(2);
});

it('Archive moves the conversation\'s letters in this folder in one call, never the copy in Sent, and the row goes', async () => {
  await openTrip();
  fireEvent.click(await screen.findByLabelText('Archive'));
  await waitFor(() => expect(api.bulkAction).toHaveBeenCalledWith('INBOX', [1, 3], { action: 'move', to: 'archive', uidValidity: '7' }));
  await waitFor(() => expect(screen.queryByLabelText('3 letters')).toBeNull());
  // The row is gone, and the next conversation opens in its place, as a letter's neighbour always has.
  await waitFor(() => expect(api.getThread).toHaveBeenLastCalledWith('t2', 'INBOX'));
  expect(api.moveMessage).not.toHaveBeenCalled();
  expect(api.bulkAction.mock.calls.some(([folder, , body]) => folder === 'Sent' && body.action === 'move')).toBe(false);
});

it('a letter that would not move keeps the row on screen and says so', async () => {
  await openTrip();
  api.bulkAction.mockImplementation(async (folder, uids, body) => (body.action === 'move' ? { done: [1], failed: [{ uid: 3, error: 'move_failed' }] } : { done: uids, failed: [] }));
  fireEvent.click(await screen.findByLabelText('Archive'));
  expect(await screen.findByText(/could not be archived/)).toBeInTheDocument();
  await waitFor(() => expect(api.listThreads.mock.calls.length).toBeGreaterThan(1));
  expect(screen.getByText('Trip')).toBeInTheDocument();
  api.bulkAction.mockImplementation(async (folder, uids) => ({ done: uids, failed: [] }));
});

it('Mark unread is the whole conversation, in every folder it has letters in', async () => {
  await openTrip();
  api.bulkAction.mockClear();
  fireEvent.click(await screen.findByLabelText('Mark unread'));
  await waitFor(() => expect(api.bulkAction).toHaveBeenCalledWith('INBOX', [1, 3], { action: 'seen', seen: false, uidValidity: '7' }));
  expect(api.bulkAction).toHaveBeenCalledWith('Sent', [5], { action: 'seen', seen: false, uidValidity: '9' });
});

it('Flag marks the letter on screen', async () => {
  await openTrip();
  fireEvent.click(await screen.findByLabelText('Flag'));
  await waitFor(() => expect(api.setFlagged).toHaveBeenCalledWith('INBOX', 3, true, '7'));
  expect(await screen.findByLabelText('Unflag')).toBeInTheDocument();
});

it('picking conversations and trashing them names every letter they hold here', async () => {
  render(<Inbox user={{ id: 'u' }} />);
  await screen.findByText('Trip');
  fireEvent.click(screen.getByLabelText('Select messages'));
  fireEvent.click(screen.getByText('Trip'));
  fireEvent.click(screen.getByText('Lone letter'));
  fireEvent.click(await screen.findByLabelText(/Move 2 selected to Trash/));
  await waitFor(() => expect(api.bulkAction).toHaveBeenCalledWith('INBOX', [1, 2, 3], { action: 'move', to: 'trash', uidValidity: '7' }));
  await waitFor(() => expect(screen.queryByText('Trip')).toBeNull());
  expect(screen.queryByText('Lone letter')).toBeNull();
});

it('a server with no conversations to show yet: the folder is listed as letters, as before', async () => {
  state.ready = false;
  render(<Inbox user={{ id: 'u' }} />);
  expect(await screen.findByText('A plain letter')).toBeInTheDocument();
  fireEvent.click(screen.getByText('A plain letter'));
  await waitFor(() => expect(api.getMessage).toHaveBeenCalledWith('INBOX', 40, { uidValidity: '7' }));
  expect(api.getThread).not.toHaveBeenCalled();
});

it('conversations off: the thread routes are never asked', async () => {
  state.on = false;
  render(<Inbox user={{ id: 'u' }} />);
  expect(await screen.findByText('A plain letter')).toBeInTheDocument();
  expect(api.listThreads).not.toHaveBeenCalled();
});

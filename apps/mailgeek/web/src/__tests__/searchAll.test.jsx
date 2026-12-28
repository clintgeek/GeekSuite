// Search all mail (READING_SPEC R4). The API module is mocked; nothing here touches a network.
import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { canFor, newResults, rowsOfResults, searchedAlone } from '../results.js';

const FOLDERS = [
  { path: 'INBOX', name: 'INBOX', specialUse: '\\Inbox' },
  { path: 'Sent', name: 'Sent', specialUse: '\\Sent' },
  { path: 'Archiv', name: 'Archiv', specialUse: '\\Archive' },
  { path: 'Spam', name: 'Spam', specialUse: '\\Junk' },
];
const ann = { name: 'Ann', address: 'ann@x.test' };
const VALIDITY = { INBOX: '7', Sent: '9', Archiv: '11', Spam: '13' };
const hit = (folder, uid, subject, extra = {}) => ({ folder, uid, uidValidity: VALIDITY[folder], subject, from: [ann], to: [{ name: 'Bob', address: 'bob@x.test' }], date: '2026-12-20T10:00:00Z', seen: true, flagged: false, snippet: `words of ${subject}`, threadId: `m:${subject}`, ...extra });
// The same UID in two folders: the case a row key must survive.
const HITS = [hit('Sent', 5, 'Sent heron'), hit('INBOX', 5, 'Inbox heron', { seen: false }), hit('Archiv', 8, 'Filed heron')];
const state = { answer: null, threads: false };

vi.mock('../api.js', () => ({
  api: {},
  getSendSetup: vi.fn(async () => ({ identities: [{ id: 'main', address: 'me@x.test', name: 'Clint' }], drafts: false })),
  getFeatures: vi.fn(async () => ({ threads: state.threads })),
  listFolders: vi.fn(async () => FOLDERS),
  listThreads: vi.fn(async () => { throw Object.assign(new Error('off'), { response: { status: 404, data: { error: 'threads_off' } } }); }),
  getThread: vi.fn(async (id, folder) => ({ id, messages: [{ ...hit('INBOX', 2, 'Earlier', { snippet: 'earlier words' }) }, { ...hit(folder, 5, 'Sent heron') }] })),
  listMessages: vi.fn(async () => ({ total: 1, messages: [{ uid: 40, subject: 'A plain letter', from: [ann], to: [], date: '2026-12-24T10:00:00Z', seen: true, flagged: false, threadId: 'm:plain' }], uidValidity: '7' })),
  getMessage: vi.fn(async (folder, uid) => ({ folder, uid, subject: `S ${folder} ${uid}`, from: [ann], to: [], cc: [], date: '2026-12-20T10:00:00Z', seen: !(folder === 'INBOX' && uid === 5), flagged: false, text: `the letter ${folder} ${uid}`, attachments: [] })),
  setSeen: vi.fn(async () => {}),
  setFlagged: vi.fn(async () => {}),
  moveMessage: vi.fn(async () => ({ ok: true })),
  notJunk: vi.fn(async () => ({ ok: true })),
  bulkAction: vi.fn(async (folder, uids) => ({ done: uids, failed: [] })),
  searchMessages: vi.fn(async (folder, q, signal, opts) => state.answer(folder, q, opts || {})),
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
const allMail = (folder, q, opts) => (opts.scope === 'all'
  ? { query: q, total: HITS.length, truncated: false, messages: HITS, scope: 'all', source: 'mirror', offset: 0 }
  : { query: q, total: 1, truncated: false, messages: [HITS[1]], scope: 'folder', source: 'mirror', uidValidity: '7' });

beforeEach(() => { vi.clearAllMocks(); state.answer = allMail; state.threads = false; });

async function searchFor(q = 'heron') {
  globalThis.setViewportWidth(1280);
  render(<Inbox user={{ id: 'u' }} />);
  await screen.findByText('A plain letter');
  const field = screen.getAllByLabelText('Search your mail')[0];
  fireEvent.change(field, { target: { value: q } });
  fireEvent.submit(field.closest('form'));
  await waitFor(() => expect(api.searchMessages).toHaveBeenCalled());
}

describe('the pure parts', () => {
  it('each result gets a key of its own that is never a real UID, and keeps where the letter is', () => {
    const rows = rowsOfResults(HITS);
    expect(rows.map((r) => r.uid)).toEqual([-1, -2, -3]);
    expect(rows[0].at).toEqual({ folder: 'Sent', uid: 5, uidValidity: '9' });
    expect(rowsOfResults([hit('INBOX', 9, 'x')], 3)[0].uid).toBe(-4);
    expect(new Set([...rows, ...rowsOfResults(HITS, 3)].map((r) => r.uid)).size).toBe(6);
  });
  it('a letter already on screen is not added a second time', () => {
    const rows = rowsOfResults(HITS);
    const more = rowsOfResults([hit('Sent', 5, 'Sent heron'), hit('Sent', 6, 'New')], 3);
    expect(newResults(rows, more).map((r) => r.at.uid)).toEqual([6]);
  });
  it('what a folder allows; Spam and Trash are searched alone', () => {
    expect(canFor('\\Archive')).toMatchObject({ archive: false, inbox: true, trash: true });
    expect(canFor('\\Sent')).toMatchObject({ archive: true, junk: false, notJunk: false });
    expect(canFor('\\Junk')).toMatchObject({ notJunk: true, junk: false });
    expect([searchedAlone('\\Junk'), searchedAlone('\\Trash'), searchedAlone('\\Inbox'), searchedAlone(undefined)]).toEqual([true, true, false, false]);
  });
});

it('a search looks in all mail; results from other folders say which, and two letters with the same UID are two rows', async () => {
  await searchFor();
  expect(api.searchMessages).toHaveBeenCalledWith('INBOX', 'heron', expect.anything(), { scope: 'all' });
  const sent = (await screen.findByText('Sent heron')).closest('[data-row]');
  expect(within(sent).getByText('Sent')).toBeInTheDocument();
  expect(within(sent).getByText(/To Bob/)).toBeInTheDocument();
  const inbox = screen.getByText('Inbox heron').closest('[data-row]');
  expect(inbox.querySelector('[data-elsewhere]')).toBeNull();
  expect(sent.dataset.row).not.toBe(inbox.dataset.row);
  expect(screen.getByRole('button', { name: 'All mail' })).toHaveAttribute('aria-pressed', 'true');
  // Picking across folders is not offered.
  expect(screen.queryByLabelText('Select messages')).toBeNull();
});

it('a result opens from its own folder under that folder\'s numbering, and is marked read there', async () => {
  await searchFor();
  fireEvent.click(await screen.findByText('Inbox heron'));
  await screen.findByText('the letter INBOX 5');
  expect(api.getMessage).toHaveBeenCalledWith('INBOX', 5, { uidValidity: '7' });
  await waitFor(() => expect(api.setSeen).toHaveBeenCalledWith('INBOX', 5, true, '7'));
  fireEvent.click(screen.getByText('Sent heron'));
  await screen.findByText('the letter Sent 5');
  expect(api.getMessage).toHaveBeenLastCalledWith('Sent', 5, { uidValidity: '9' });
});

it('a result from Archive is not offered Archive; Move to Inbox is, and it moves that letter in its own folder', async () => {
  await searchFor();
  fireEvent.click(await screen.findByText('Filed heron'));
  await screen.findByText('the letter Archiv 8');
  expect(screen.queryByLabelText('Archive')).toBeNull();
  fireEvent.click(await screen.findByLabelText('Move to Inbox'));
  await waitFor(() => expect(api.moveMessage).toHaveBeenCalledWith('Archiv', 8, 'inbox', '11'));
  await waitFor(() => expect(screen.queryByText('Filed heron')).toBeNull());
  expect(screen.getByText('Sent heron')).toBeInTheDocument();
});

it('a result from Sent is not offered Spam; flag and unread act on it where it is', async () => {
  await searchFor();
  fireEvent.click(await screen.findByText('Sent heron'));
  await screen.findByText('the letter Sent 5');
  expect(screen.queryByLabelText('Report spam')).toBeNull();
  fireEvent.click(await screen.findByLabelText('Flag'));
  await waitFor(() => expect(api.setFlagged).toHaveBeenCalledWith('Sent', 5, true, '9'));
  fireEvent.click(await screen.findByLabelText('Mark unread'));
  await waitFor(() => expect(api.setSeen).toHaveBeenCalledWith('Sent', 5, false, '9'));
  // No write ever names a row key.
  for (const fn of [api.setSeen, api.setFlagged, api.moveMessage, api.getMessage]) for (const call of fn.mock.calls) expect(call[1]).toBeGreaterThan(0);
});

it('"This folder" searches this folder alone, with rows as they always were', async () => {
  await searchFor();
  await screen.findByText('Sent heron');
  fireEvent.click(screen.getByRole('button', { name: 'This folder' }));
  await waitFor(() => expect(screen.queryByText('Sent heron')).toBeNull());
  expect(api.searchMessages.mock.calls.at(-1).length).toBe(3);
  expect(screen.getByText('Inbox heron').closest('[data-row]').dataset.row).toBe('5');
  expect(screen.getByRole('button', { name: 'This folder' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByLabelText('Select messages')).toBeInTheDocument();
});

it('Load more brings the next results in under the first, each with a new key', async () => {
  const page = (n, from) => Array.from({ length: n }, (_, i) => hit(i % 2 ? 'INBOX' : 'Sent', 100 + from + i, `Osprey ${from + i}`));
  state.answer = (folder, q, opts) => ({ query: q, total: 54, truncated: !opts.offset, messages: opts.offset ? page(4, 50) : page(50, 0), scope: 'all', source: 'mirror', offset: opts.offset || 0 });
  await searchFor('osprey');
  await screen.findByText('Osprey 0');
  expect(screen.queryByText('Osprey 53')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
  expect(await screen.findByText('Osprey 53', {}, { timeout: 10000 })).toBeInTheDocument();
  expect(api.searchMessages).toHaveBeenLastCalledWith('INBOX', 'osprey', undefined, { scope: 'all', offset: 50 });
  expect(screen.getByText('Osprey 0')).toBeInTheDocument();
  expect(new Set([...document.querySelectorAll('[data-row]')].map((r) => r.dataset.row)).size).toBe(54);
  expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
}, 30000);

it('a mirror that cannot search all mail yet: this folder\'s results, and a line that says so', async () => {
  state.answer = (folder, q) => ({ query: q, total: 1, truncated: false, messages: [HITS[1]], scope: 'folder', source: 'imap', uidValidity: '7' });
  await searchFor();
  expect(await screen.findByText(/Only this folder was searched/)).toBeInTheDocument();
  expect(screen.getByText('Inbox heron').closest('[data-row]').dataset.row).toBe('5');
});

it('with conversations on, a result opens in its conversation at that letter, and Archive moves only that letter', async () => {
  state.threads = true;
  globalThis.setViewportWidth(1280);
  api.listThreads.mockImplementation(async () => ({ total: 0, threads: [], uidValidity: '7' }));
  render(<Inbox user={{ id: 'u' }} />);
  await waitFor(() => expect(api.listThreads).toHaveBeenCalled());
  const field = screen.getAllByLabelText('Search your mail')[0];
  fireEvent.change(field, { target: { value: 'heron' } });
  fireEvent.submit(field.closest('form'));
  fireEvent.click(await screen.findByText('Sent heron'));
  await screen.findByText('the letter Sent 5');
  expect(api.getThread).toHaveBeenCalledWith('m:Sent heron', 'Sent');
  expect(screen.getByRole('list', { name: 'Other letters in this conversation' })).toBeInTheDocument();
  fireEvent.click(await screen.findByLabelText('Archive'));
  await waitFor(() => expect(api.moveMessage).toHaveBeenCalledWith('Sent', 5, 'archive', '9'));
  expect(api.bulkAction).not.toHaveBeenCalled();
});

it('a letter row that carries a thread id is still a letter when conversations are off', async () => {
  render(<Inbox user={{ id: 'u' }} />);
  fireEvent.click(await screen.findByText('A plain letter'));
  await screen.findByText('the letter INBOX 40');
  expect(api.getThread).not.toHaveBeenCalled();
});

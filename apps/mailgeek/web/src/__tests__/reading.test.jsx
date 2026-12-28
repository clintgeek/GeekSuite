// READING_SPEC R1 in the app: the numbering a list names (uidValidity) goes
// with every read and write of its rows; a write refused because the folder
// was renumbered says so and reads the list again; saved mail is said to be
// saved. The API module is mocked; nothing here touches a network.
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const FOLDERS = [
  { path: 'INBOX', name: 'INBOX', specialUse: '\\Inbox' },
  { path: 'Archiv', name: 'Archiv', specialUse: '\\Archive' },
  { path: 'Papierkorb', name: 'Papierkorb', specialUse: '\\Trash' },
];
const msg = (uid, subject, extra = {}) => ({ uid, subject, from: [{ name: 'Ann', address: 'ann@x' }], to: [], cc: [], date: '2026-12-24T10:00:00Z', seen: true, flagged: false, attachments: [], text: 'body', ...extra });
const state = { validity: '7', stale: false };
const refused = () => Object.assign(new Error('409'), { response: { status: 409, data: { error: 'uid_validity_changed' } } });

vi.mock('../api.js', () => ({
  api: {}, getSendSetup: vi.fn(async () => { throw Object.assign(new Error('off'), { response: { status: 503 } }); }),
  listFolders: vi.fn(async () => FOLDERS),
  listMessages: vi.fn(async () => ({ total: 2, messages: [msg(1, 'First', { seen: false }), msg(2, 'Second')], uidValidity: state.validity, ...(state.stale ? { stale: true } : null) })),
  getMessage: vi.fn(async (folder, uid) => ({ ...msg(uid, uid === 1 ? 'First' : 'Second', { seen: uid !== 1 }), folder })),
  setSeen: vi.fn(async () => {}),
  setFlagged: vi.fn(async () => {}),
  moveMessage: vi.fn(async () => ({ ok: true })),
  notJunk: vi.fn(async () => ({ ok: true })),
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

beforeEach(() => { vi.clearAllMocks(); state.validity = '7'; state.stale = false; });

it('opening, marking and moving a letter all name the numbering its list gave', async () => {
  render(<Inbox user={{ id: 'u' }} />);
  fireEvent.click(await screen.findByText('First'));
  await waitFor(() => expect(api.getMessage).toHaveBeenCalledWith('INBOX', 1, { uidValidity: '7' }));
  // Opening an unread letter marks it read, under the same numbering.
  await waitFor(() => expect(api.setSeen).toHaveBeenCalledWith('INBOX', 1, true, '7'));
  fireEvent.click(await screen.findByLabelText('Flag'));
  await waitFor(() => expect(api.setFlagged).toHaveBeenCalledWith('INBOX', 1, true, '7'));
  fireEvent.click(await screen.findByLabelText('Archive'));
  await waitFor(() => expect(api.moveMessage).toHaveBeenCalledWith('INBOX', 1, 'archive', '7'));
});

it('a bulk action names it too', async () => {
  render(<Inbox user={{ id: 'u' }} />);
  await screen.findByText('First');
  fireEvent.click(screen.getByLabelText('Select messages'));
  fireEvent.click(screen.getByText('Second'));
  fireEvent.click(await screen.findByLabelText(/Move 1 selected to Trash/));
  await waitFor(() => expect(api.bulkAction).toHaveBeenCalledWith('INBOX', [2], { action: 'move', to: 'trash', uidValidity: '7' }));
});

it('a write refused because the folder was renumbered: said in words, the letter closed, the list read again from the mail server', async () => {
  api.moveMessage.mockRejectedValueOnce(refused());
  render(<Inbox user={{ id: 'u' }} />);
  fireEvent.click(await screen.findByText('First'));
  fireEvent.click(await screen.findByLabelText('Archive'));
  expect(await screen.findByText(/This folder has changed on the mail server/)).toBeInTheDocument();
  await waitFor(() => expect(api.listMessages).toHaveBeenLastCalledWith('INBOX', 1, expect.anything(), { fresh: true }));
  // Nothing was moved: both rows are still there, and the letter is closed.
  await waitFor(() => expect(screen.queryByLabelText('Archive')).toBeNull());
  expect(screen.getByText('First')).toBeInTheDocument();
  expect(screen.getByText('Second')).toBeInTheDocument();
});

it('the numbering in use is the newest list\'s: after a reload the next write names the new one', async () => {
  render(<Inbox user={{ id: 'u' }} />);
  await screen.findByText('First');
  state.validity = '8';
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  await waitFor(() => expect(api.listMessages).toHaveBeenLastCalledWith('INBOX', 1, expect.anything(), { fresh: true }));
  fireEvent.click(await screen.findByText('Second'));
  await waitFor(() => expect(api.getMessage).toHaveBeenLastCalledWith('INBOX', 2, { uidValidity: '8' }));
});

it('saved mail shown while the mail server is out of reach is said to be saved; a live list says nothing', async () => {
  const { unmount } = render(<Inbox user={{ id: 'u' }} />);
  await screen.findByText('First');
  expect(screen.queryByText(/Showing saved mail/)).toBeNull();
  unmount();
  state.stale = true;
  render(<Inbox user={{ id: 'u' }} />);
  expect(await screen.findByText(/Showing saved mail/)).toBeInTheDocument();
});

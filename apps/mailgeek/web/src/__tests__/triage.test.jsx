// Triage actions on the open message: the right API call, the list updated,
// errors said in words. The API module is mocked; nothing here touches a network.
import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';

const FOLDERS = [
  { path: 'INBOX', name: 'INBOX', specialUse: '\\Inbox' },
  { path: 'Archiv', name: 'Archiv', specialUse: '\\Archive' },
  { path: 'Spam', name: 'Spam', specialUse: '\\Junk' },
  { path: 'Papierkorb', name: 'Papierkorb', specialUse: '\\Trash' },
];
const msg = (uid, subject, extra = {}) => ({ uid, subject, from: [{ name: 'Ann', address: 'ann@x' }], to: [], cc: [], date: '2026-12-24T10:00:00Z', seen: true, flagged: false, attachments: [], blockedImages: 0, text: 'body', ...extra });
const LISTS = { INBOX: [msg(1, 'First'), msg(2, 'Second')], Spam: [msg(5, 'Junky')] };

vi.mock('../api.js', () => ({
  api: {}, getSendSetup: vi.fn(async () => { throw Object.assign(new Error('off'), { response: { status: 503 } }); }),
  listFolders: vi.fn(async () => FOLDERS),
  listMessages: vi.fn(async (folder) => ({ total: LISTS[folder]?.length || 0, messages: LISTS[folder] || [] })),
  getMessage: vi.fn(async (folder, uid) => ({ ...(Object.values(LISTS).flat().find((m) => m.uid === uid)), folder })),
  setSeen: vi.fn(async () => {}),
  setFlagged: vi.fn(async () => {}),
  moveMessage: vi.fn(async () => ({ ok: true })),
  notJunk: vi.fn(async () => ({ ok: true })),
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

async function openFirst(subject = 'First') {
  render(<Inbox user={{ id: 'u' }} />);
  fireEvent.click(await screen.findByText(subject));
  await screen.findByLabelText('Archive').catch(() => {});
}

beforeEach(() => { vi.clearAllMocks(); });

it('shows the triage buttons on the open message, at least 44px, and no way to delete forever', async () => {
  await openFirst();
  // A phone: read and flag sit in the top bar, filing in the labeled bar at the foot.
  for (const name of ['Mark unread', 'Flag']) {
    expect(await screen.findByLabelText(name)).toHaveStyle({ width: '44px', height: '44px' });
  }
  for (const name of ['Archive', 'Junk', 'Trash']) {
    expect(await screen.findByLabelText(name)).toHaveStyle({ minWidth: '44px', minHeight: '48px' });
  }
  expect(screen.queryByLabelText('Not junk')).toBeNull();
  expect(screen.queryByLabelText(/delete/i)).toBeNull();
});

it('Archive calls move with target archive and removes the message from the list', async () => {
  await openFirst();
  fireEvent.click(await screen.findByLabelText('Archive'));
  await waitFor(() => expect(api.moveMessage).toHaveBeenCalledWith('INBOX', 1, 'archive'));
  await waitFor(() => expect(screen.queryByText('First')).toBeNull());
  expect(screen.getByText('Second')).toBeInTheDocument();
});

it('Junk and Trash move to their own targets', async () => {
  await openFirst();
  fireEvent.click(await screen.findByLabelText('Trash'));
  await waitFor(() => expect(api.moveMessage).toHaveBeenCalledWith('INBOX', 1, 'trash'));
  fireEvent.click(await screen.findByText('Second'));
  fireEvent.click(await screen.findByLabelText('Junk'));
  await waitFor(() => expect(api.moveMessage).toHaveBeenCalledWith('INBOX', 2, 'junk'));
});

it('Flag toggles in place: flag, then unflag, the message stays in the list', async () => {
  await openFirst();
  fireEvent.click(await screen.findByLabelText('Flag'));
  await waitFor(() => expect(api.setFlagged).toHaveBeenCalledWith('INBOX', 1, true));
  fireEvent.click(await screen.findByLabelText('Unflag'));
  await waitFor(() => expect(api.setFlagged).toHaveBeenLastCalledWith('INBOX', 1, false));
  expect(await screen.findByLabelText('Flag')).toBeInTheDocument();
  expect(api.moveMessage).not.toHaveBeenCalled();
});

it('Not junk shows only in the Junk folder (and Junk is hidden there)', async () => {
  render(<Inbox user={{ id: 'u' }} />);
  await waitFor(() => expect(api.listFolders).toHaveBeenCalled());
  fireEvent.mouseDown(await screen.findByRole('combobox'));
  fireEvent.click(await screen.findByRole('option', { name: 'Spam' }));
  fireEvent.click(await screen.findByText('Junky'));
  const notJunkBtn = await screen.findByLabelText('Not junk');
  expect(screen.queryByLabelText('Junk')).toBeNull();
  fireEvent.click(notJunkBtn);
  await waitFor(() => expect(api.notJunk).toHaveBeenCalledWith('Spam', 5));
  await waitFor(() => expect(screen.queryByText('Junky')).toBeNull());
});

it('a failed move says so, and the message stays', async () => {
  api.moveMessage.mockRejectedValueOnce({ response: { status: 501, data: { error: 'move_not_supported' } } });
  await openFirst();
  fireEvent.click(await screen.findByLabelText('Archive'));
  expect(await screen.findByText("This mail server doesn't support moving messages.")).toBeInTheDocument();
  expect(within(document.body).getAllByText('First').length).toBeGreaterThan(0);
  expect(screen.getByLabelText('Archive')).toBeInTheDocument();
});

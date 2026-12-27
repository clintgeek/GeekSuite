// Picking several messages and acting on all of them: the right bulk call,
// only what the server did shown as done, failures said in words, and the
// selection ending where it should. The API module is mocked.
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const FOLDERS = [
  { path: 'INBOX', name: 'INBOX', specialUse: '\\Inbox' },
  { path: 'Archiv', name: 'Archiv', specialUse: '\\Archive' },
  { path: 'Spam', name: 'Spam', specialUse: '\\Junk' },
  { path: 'Papierkorb', name: 'Papierkorb', specialUse: '\\Trash' },
];
const msg = (uid, subject, extra = {}) => ({ uid, subject, from: [{ name: 'Ann', address: 'ann@x' }], to: [], cc: [], date: '2026-12-24T10:00:00Z', seen: true, flagged: false, attachments: [], blockedImages: 0, text: 'body', ...extra });
let LISTS;
let TOTALS;
const fresh = () => {
  LISTS = {
    INBOX: [msg(1, 'First', { seen: false }), msg(2, 'Second'), msg(3, 'Third')],
    Spam: [msg(5, 'Junky'), msg(6, 'Junkier')],
    Papierkorb: [msg(8, 'Binned'), msg(9, 'Binned too')],
  };
  TOTALS = {};
};
fresh();

vi.mock('../api.js', () => ({
  api: {}, getSendSetup: vi.fn(async () => { throw Object.assign(new Error('off'), { response: { status: 503 } }); }),
  listFolders: vi.fn(async () => FOLDERS),
  listMessages: vi.fn(async (folder) => ({ total: TOTALS[folder] ?? (LISTS[folder]?.length || 0), messages: LISTS[folder] || [] })),
  getMessage: vi.fn(async (folder, uid) => ({ ...(Object.values(LISTS).flat().find((m) => m.uid === uid)), folder })),
  setSeen: vi.fn(async () => {}),
  setFlagged: vi.fn(async () => {}),
  moveMessage: vi.fn(async () => ({ ok: true })),
  notJunk: vi.fn(async () => ({ ok: true })),
  bulkAction: vi.fn(async (folder, uids) => ({ done: uids, failed: [] })),
  searchMessages: vi.fn(async (folder, q) => ({ query: q, total: 1, truncated: false, messages: [LISTS[folder][1]] })),
  getPushKey: vi.fn(), listPushDevices: vi.fn(async () => []), addPushDevice: vi.fn(), removePushDevice: vi.fn(), sendTestPush: vi.fn(),
}));
vi.mock('@geeksuite/auth', () => ({
  SecondFactorGate: ({ children }) => children,
  getMe: vi.fn(), loginRedirect: vi.fn(), startRefreshTimer: vi.fn(), stopRefreshTimer: vi.fn(),
  setupAxiosInterceptors: vi.fn(),
}));

const api = await import('../api.js');
const { Inbox } = await import('../App.jsx');

const mark = (subject) => screen.getByRole('checkbox', { name: new RegExp(`, ${subject}$`) });
const pick = (...subjects) => subjects.forEach((s) => fireEvent.click(mark(s)));
async function start() {
  render(<Inbox user={{ id: 'u' }} />);
  await screen.findByText('First');
}
async function goTo(folderName, firstSubject) {
  fireEvent.mouseDown(await screen.findByRole('combobox'));
  fireEvent.click(await screen.findByRole('option', { name: folderName }));
  await screen.findByText(firstSubject);
}
const act = (name) => fireEvent.click(screen.getByRole('button', { name }));

beforeEach(() => { vi.clearAllMocks(); fresh(); });

describe.each([['phone', 390], ['desktop', 1280]])('multi-select on a %s', (label, width) => {
  beforeEach(() => globalThis.setViewportWidth(width));

  it('a stamp picks its message without opening it; the bar counts, and the actions are 44px', async () => {
    await start();
    expect(screen.queryByRole('toolbar')).toBeNull();
    pick('First');
    expect(mark('First')).toHaveAttribute('aria-checked', 'true');
    expect(mark('Second')).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByRole('status')).toHaveTextContent('1 selected');
    expect(screen.getByRole('status')).toHaveTextContent('of 3 loaded');
    expect(api.getMessage).not.toHaveBeenCalled();
    // Each action is the icon over its word (M8), so it is as wide as its share of the bar.
    for (const [name, word] of [['Mark 1 selected read', 'Read'], ['Flag 1 selected', 'Flag'], ['Archive 1 selected', 'Archive'], ['Move 1 selected to Spam', 'Spam'], ['Move 1 selected to Trash', 'Trash']]) {
      const b = screen.getByRole('button', { name });
      expect(b).toHaveStyle({ minHeight: '48px' });
      expect(parseFloat(getComputedStyle(b).minWidth)).toBeGreaterThanOrEqual(44);
      expect(b).toHaveTextContent(word);
    }
    expect(screen.getByRole('button', { name: 'Done selecting' })).toHaveStyle({ width: '44px', height: '44px' });
    // "Select all" is a word, not the double tick that elsewhere means "mark all read" (F20).
    const all = screen.getByRole('button', { name: 'Select all 3 loaded' });
    expect(all).toHaveTextContent(/^All$/);
    expect(all).toHaveStyle({ minHeight: '44px' });
    expect(all.querySelector('svg')).toBeNull();
    expect(screen.queryByLabelText(/delete/i)).toBeNull();
    // While picking, a tap on the row picks too, and still opens nothing.
    fireEvent.click(screen.getByText('Second'));
    expect(mark('Second')).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(screen.getByText('Second'));
    expect(mark('Second')).toHaveAttribute('aria-checked', 'false');
    expect(api.getMessage).not.toHaveBeenCalled();
  });

  it('Trash moves what is picked in one call, takes it off the list, and ends the selection', async () => {
    await start();
    pick('First', 'Third');
    act('Move 2 selected to Trash');
    await waitFor(() => expect(api.bulkAction).toHaveBeenCalledWith('INBOX', [1, 3], { action: 'move', to: 'trash' }));
    expect(await screen.findByText('2 moved to Trash.')).toBeInTheDocument();
    expect(screen.queryByText('First')).toBeNull();
    expect(screen.queryByText('Third')).toBeNull();
    expect(screen.getByText('Second')).toBeInTheDocument();
    expect(screen.queryByRole('toolbar')).toBeNull();
    expect(api.moveMessage).not.toHaveBeenCalled();
  });
});

it('the Select button starts picking with nothing picked; the actions wait for a choice', async () => {
  await start();
  act('Select messages');
  expect(screen.getByRole('status')).toHaveTextContent('0 selected');
  expect(screen.getByRole('button', { name: 'Move 0 selected to Trash' })).toBeDisabled();
  fireEvent.click(screen.getByText('Third'));
  expect(screen.getByRole('button', { name: 'Move 1 selected to Trash' })).toBeEnabled();
  expect(api.getMessage).not.toHaveBeenCalled();
});

it('Select all picks what is loaded, says so when the folder has more, and Select none undoes it', async () => {
  TOTALS.INBOX = 120;
  await start();
  act('Select messages');
  act('Select all 3 loaded');
  expect(screen.getByRole('status')).toHaveTextContent('3 selected');
  expect(screen.getByRole('status')).toHaveTextContent('of 3 loaded · 120 in folder');
  act('Archive 3 selected');
  await waitFor(() => expect(api.bulkAction).toHaveBeenCalledWith('INBOX', [1, 2, 3], { action: 'move', to: 'archive' }));
  // Never more than what was on screen.
  expect(api.bulkAction.mock.calls[0][1]).toHaveLength(3);
});

it('Select none clears the picks and stays in picking', async () => {
  await start();
  act('Select messages');
  act('Select all 3 loaded');
  act('Select none');
  expect(screen.getByRole('status')).toHaveTextContent('0 selected');
  expect(api.bulkAction).not.toHaveBeenCalled();
});

it('read and flag are toggles that follow what is picked, change the rows in place, and keep the selection', async () => {
  await start();
  pick('First', 'Second'); // First is unread
  act('Mark 2 selected read');
  await waitFor(() => expect(api.bulkAction).toHaveBeenCalledWith('INBOX', [1, 2], { action: 'seen', seen: true }));
  expect(await screen.findByText('2 marked read.')).toBeInTheDocument();
  expect(screen.getByText('First')).toBeInTheDocument();
  expect(screen.getByRole('status')).toHaveTextContent('2 selected');
  act('Mark 2 selected unread');
  await waitFor(() => expect(api.bulkAction).toHaveBeenLastCalledWith('INBOX', [1, 2], { action: 'seen', seen: false }));
  await screen.findByRole('button', { name: 'Mark 2 selected read' });
  act('Flag 2 selected');
  await waitFor(() => expect(api.bulkAction).toHaveBeenLastCalledWith('INBOX', [1, 2], { action: 'flag', flagged: true }));
  expect(await screen.findAllByTitle('Flagged')).toHaveLength(2);
  act('Unflag 2 selected');
  await waitFor(() => expect(api.bulkAction).toHaveBeenLastCalledWith('INBOX', [1, 2], { action: 'flag', flagged: false }));
  await waitFor(() => expect(screen.queryByTitle('Flagged')).toBeNull());
});

it('in Spam: Not spam in place of Spam; in Trash: no Trash', async () => {
  await start();
  await goTo('Spam', 'Junky');
  pick('Junky', 'Junkier');
  expect(screen.queryByRole('button', { name: /to Spam$/ })).toBeNull();
  act('Not spam: 2 selected');
  await waitFor(() => expect(api.bulkAction).toHaveBeenCalledWith('Spam', [5, 6], { action: 'not-junk' }));
  expect(await screen.findByText('2 moved to the Inbox.')).toBeInTheDocument();
  expect(screen.queryByText('Junky')).toBeNull();

  await goTo('Papierkorb', 'Binned');
  pick('Binned');
  expect(screen.queryByRole('button', { name: /to Trash$/ })).toBeNull();
  act('Archive 1 selected');
  await waitFor(() => expect(api.bulkAction).toHaveBeenLastCalledWith('Papierkorb', [8], { action: 'move', to: 'archive' }));
});

it('part of a move failing: only what moved leaves, the rest stays picked, and the note says both', async () => {
  api.bulkAction.mockResolvedValueOnce({ done: [1], failed: [{ uid: 2, error: 'move_failed' }, { uid: 3, error: 'not_found' }] });
  await start();
  pick('First', 'Second', 'Third');
  act('Move 3 selected to Trash');
  expect(await screen.findByText('1 moved to Trash. 1 could not be moved to Trash. 1 was already gone.')).toBeInTheDocument();
  expect(screen.queryByText('First')).toBeNull(); // moved
  expect(screen.queryByText('Third')).toBeNull(); // was already gone
  expect(mark('Second')).toHaveAttribute('aria-checked', 'true');
  expect(screen.getByRole('status')).toHaveTextContent('1 selected');
});

it('a refused call changes nothing on screen and says so', async () => {
  api.bulkAction.mockRejectedValueOnce({ response: { status: 501, data: { error: 'move_not_supported' } } });
  await start();
  pick('First', 'Second');
  act('Archive 2 selected');
  expect(await screen.findByText("This mail server doesn't support moving messages. Nothing was changed.")).toBeInTheDocument();
  expect(screen.getByText('First')).toBeInTheDocument();
  expect(screen.getByRole('status')).toHaveTextContent('2 selected');
  expect(api.listMessages).toHaveBeenCalledTimes(1);
});

it('a call that never answered: says it may have gone through in part, and reloads the list', async () => {
  api.bulkAction.mockRejectedValueOnce(new Error('Network Error'));
  await start();
  pick('First', 'Second');
  LISTS.INBOX = [msg(2, 'Second'), msg(3, 'Third')]; // the server did move one
  act('Move 2 selected to Trash');
  expect(await screen.findByText('Offline or the server is unreachable. Some messages may have changed, so the list was reloaded.')).toBeInTheDocument();
  await waitFor(() => expect(screen.queryByText('First')).toBeNull());
  // What is no longer on screen is no longer picked.
  expect(screen.getByRole('status')).toHaveTextContent('1 selected');
});

it('the actions lock while a call is out, so it cannot be sent twice', async () => {
  let finish;
  api.bulkAction.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  await start();
  pick('First');
  act('Move 1 selected to Trash');
  await waitFor(() => expect(screen.getByRole('button', { name: 'Move 1 selected to Trash' })).toBeDisabled());
  expect(mark('Second')).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Done selecting' })).toBeDisabled();
  finish({ done: [1], failed: [] });
  await screen.findByText('1 moved to Trash.');
  expect(api.bulkAction).toHaveBeenCalledTimes(1);
});

it('the folder cannot be changed while picking; after Done, the next folder starts with nothing picked', async () => {
  await start();
  pick('First', 'Second');
  // The selection bar stands where the folder title was.
  expect(screen.queryByRole('combobox')).toBeNull();
  act('Done selecting');
  await goTo('Spam', 'Junky');
  expect(screen.queryByRole('toolbar')).toBeNull();
  expect(mark('Junky')).toHaveAttribute('aria-checked', 'false');
  await goTo('Inbox', 'First');
  expect(mark('First')).toHaveAttribute('aria-checked', 'false');
  expect(mark('Second')).toHaveAttribute('aria-checked', 'false');
});

it('an answer that lands after a search began is still said, and what moved is not shown again', async () => {
  globalThis.setViewportWidth(1280);
  let finish;
  api.bulkAction.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  api.searchMessages.mockImplementationOnce(async (folder, q) => ({ query: q, total: 2, truncated: false, messages: [LISTS.INBOX[0], LISTS.INBOX[1]] }));
  await start();
  pick('First');
  act('Move 1 selected to Trash');
  await waitFor(() => expect(api.bulkAction).toHaveBeenCalled());
  const box = screen.getByRole('searchbox');
  fireEvent.change(box, { target: { value: 's' } });
  fireEvent.submit(box.closest('form'));
  await screen.findByText(/2 matches/);
  finish({ done: [1], failed: [] });
  expect(await screen.findByText('1 moved to Trash.')).toBeInTheDocument();
  expect(screen.queryByText('First')).toBeNull();
  expect(screen.getByText('Second')).toBeInTheDocument();
});

it('a search ends the selection, and Select all then means what the search shows', async () => {
  globalThis.setViewportWidth(1280);
  await start();
  pick('First', 'Third');
  const box = screen.getByRole('searchbox');
  fireEvent.change(box, { target: { value: 'sec' } });
  fireEvent.submit(box.closest('form'));
  await waitFor(() => expect(screen.queryByText('First')).toBeNull());
  expect(screen.queryByRole('toolbar')).toBeNull();
  act('Select messages');
  act('Select all 1 shown');
  expect(screen.getByText('of 1 shown')).toBeInTheDocument();
  act('Move 1 selected to Trash');
  await waitFor(() => expect(api.bulkAction).toHaveBeenCalledWith('INBOX', [2], { action: 'move', to: 'trash' }));
});

it('a refresh keeps what is still there picked and drops what is gone', async () => {
  await start();
  pick('First', 'Second');
  LISTS.INBOX = [msg(2, 'Second'), msg(3, 'Third')];
  act('Done selecting');
  expect(screen.queryByRole('toolbar')).toBeNull();
  pick('Second', 'Third');
  LISTS.INBOX = [msg(3, 'Third')];
  // The refresh button is under the selection bar while picking; reload through a failed-unknown call instead.
  api.bulkAction.mockRejectedValueOnce({ response: { status: 502, data: {} } });
  act('Flag 2 selected');
  await waitFor(() => expect(screen.queryByText('Second')).toBeNull());
  expect(screen.getByRole('status')).toHaveTextContent('1 selected');
});

it('on the desktop, moving the open message in bulk opens the next loaded message', async () => {
  globalThis.setViewportWidth(1280);
  await start();
  fireEvent.click(screen.getByText('Second'));
  await screen.findByRole('heading', { name: 'Second' });
  pick('Second');
  act('Move 1 selected to Trash');
  await screen.findByText('1 moved to Trash.');
  expect(screen.queryByRole('heading', { name: 'Second' })).toBeNull();
  expect(await screen.findByRole('heading', { name: 'Third' })).toBeInTheDocument();
});

it('Done ends picking and the rows open again', async () => {
  await start();
  pick('First');
  act('Done selecting');
  expect(screen.queryByRole('toolbar')).toBeNull();
  expect(mark('First')).toHaveAttribute('aria-checked', 'false');
  fireEvent.click(screen.getByText('Second'));
  await waitFor(() => expect(api.getMessage).toHaveBeenCalledWith('INBOX', 2));
});

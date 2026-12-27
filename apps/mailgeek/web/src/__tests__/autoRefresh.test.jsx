// The mailbox reads itself again (F5), and stands back when a fresh list
// would get in the way (Gemmy #4965 "M6"). Before: the list and the unread
// count changed only when the person pressed Refresh.
import React from 'react';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';

vi.setConfig({ testTimeout: 15_000 });

const msg = (uid, subject, extra = {}) => ({ uid, subject, from: [{ name: 'Ann', address: 'ann@x' }], to: [], cc: [], date: '2026-12-24T10:00:00Z', seen: true, flagged: false, attachments: [], blockedImages: 0, text: 'body', ...extra });
const state = { folders: [], inbox: [], total: 0 };
vi.mock('../api.js', () => ({
  api: {}, getSendSetup: vi.fn(async () => { throw Object.assign(new Error('off'), { response: { status: 503 } }); }),
  listFolders: vi.fn(async () => state.folders),
  listMessages: vi.fn(async (folder, page) => (page === 1 ? { total: state.total, messages: state.inbox } : { total: state.total, messages: [msg(900, 'Older')] })),
  getMessage: vi.fn(async (folder, uid) => ({ ...state.inbox.find((m) => m.uid === uid), folder })),
  setSeen: vi.fn(async () => {}), setFlagged: vi.fn(async () => {}), moveMessage: vi.fn(async () => ({ ok: true })), notJunk: vi.fn(), bulkAction: vi.fn(),
  searchMessages: vi.fn(async (folder, q) => ({ query: q, total: 1, truncated: false, messages: [msg(1, 'First')] })),
  getPushKey: vi.fn(), listPushDevices: vi.fn(async () => []), addPushDevice: vi.fn(), removePushDevice: vi.fn(), sendTestPush: vi.fn(),
}));
vi.mock('@geeksuite/auth', () => ({
  SecondFactorGate: ({ children }) => children,
  getMe: vi.fn(), loginRedirect: vi.fn(), startRefreshTimer: vi.fn(), stopRefreshTimer: vi.fn(), setupAxiosInterceptors: vi.fn(),
}));
const api = await import('../api.js');
const { Inbox, AUTO_REFRESH_MIN_MS, AUTO_REFRESH_POLL_MS } = await import('../App.jsx');

let now;
/** Time passes (the hook reads Date.now), then the person comes back to the app. */
async function comeBack(after = AUTO_REFRESH_MIN_MS + 1000) {
  now += after;
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); await Promise.resolve(); });
}
/** New mail has arrived on the server. */
function arrive() {
  state.inbox = [msg(3, 'Fresh', { seen: false }), ...state.inbox];
  state.total = state.inbox.length;
  state.folders = [{ path: 'INBOX', name: 'INBOX', specialUse: '\\Inbox', unseen: 1 }, { path: 'Archiv', name: 'Archiv', specialUse: '\\Archive' }];
}
async function start() {
  render(<Inbox user={{ id: 'u' }} />);
  await screen.findByText('First');
  api.listMessages.mockClear(); api.listFolders.mockClear();
}

beforeEach(() => {
  now = 1_800_000_000_000;
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  state.inbox = [msg(1, 'First'), msg(2, 'Second')];
  state.total = 2;
  state.folders = [{ path: 'INBOX', name: 'INBOX', specialUse: '\\Inbox', unseen: 0 }, { path: 'Archiv', name: 'Archiv', specialUse: '\\Archive' }];
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
});
afterEach(() => { vi.restoreAllMocks(); vi.clearAllMocks(); });

describe('the list reads itself again', () => {
  it('on coming back to the app: new mail and the unread count appear without a tap, and without a spinner', async () => {
    await start();
    arrive();
    await comeBack();
    expect(await screen.findByText('Fresh')).toBeInTheDocument();
    expect(api.listMessages).toHaveBeenCalledWith('INBOX', 1, expect.anything());
    expect(api.listFolders).toHaveBeenCalled();
    // The rows that were there stayed on screen the whole time.
    expect(screen.getByText('First')).toBeInTheDocument();
    expect(screen.queryByRole('progressbar')).toBeNull();
  });

  it('not more often than every half minute, and not while the page is hidden', async () => {
    await start();
    arrive();
    await comeBack(5000);
    expect(api.listMessages).not.toHaveBeenCalled();
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    await comeBack();
    expect(api.listMessages).not.toHaveBeenCalled();
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    await comeBack(0);
    expect(await screen.findByText('Fresh')).toBeInTheDocument();
    expect(AUTO_REFRESH_MIN_MS).toBe(30_000);
    expect(AUTO_REFRESH_POLL_MS).toBe(60_000);
  });

  it('an open letter stays open and as it was', async () => {
    await start();
    fireEvent.click(screen.getByText('First'));
    await screen.findByLabelText('Mark unread');
    api.getMessage.mockClear(); api.listMessages.mockClear();
    arrive();
    await comeBack();
    await waitFor(() => expect(api.listMessages).toHaveBeenCalledTimes(1));
    expect(screen.getByRole('heading', { name: 'First' })).toBeInTheDocument();
    expect(api.getMessage).not.toHaveBeenCalled();
  });

  it('a quiet read that fails says nothing and keeps the list', async () => {
    await start();
    api.listMessages.mockRejectedValueOnce(new Error('offline'));
    await comeBack();
    await waitFor(() => expect(api.listMessages).toHaveBeenCalledTimes(1));
    expect(screen.getByText('First')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('it stands back (M6)', () => {
  it('while messages are being picked', async () => {
    await start();
    fireEvent.click(screen.getByRole('button', { name: /^Select/ }));
    fireEvent.click(await screen.findByRole('checkbox', { name: /First/ }));
    arrive();
    await comeBack();
    expect(api.listMessages).not.toHaveBeenCalled();
    expect(screen.queryByText('Fresh')).toBeNull();
    expect(screen.getByRole('checkbox', { name: /First/ })).toBeChecked();
  });

  it('while a search is showing', async () => {
    await start();
    fireEvent.click(screen.getByRole('button', { name: /search/i }));
    const box = await screen.findByRole('searchbox').catch(() => screen.getByRole('textbox'));
    fireEvent.change(box, { target: { value: 'first' } });
    fireEvent.submit(box.closest('form') || box);
    await waitFor(() => expect(api.searchMessages).toHaveBeenCalled());
    await screen.findByText('First');
    api.listMessages.mockClear();
    arrive();
    await comeBack();
    expect(api.listMessages).not.toHaveBeenCalled();
    expect(screen.queryByText('Fresh')).toBeNull();
  });

  it('once older pages are loaded: the place in the list is not thrown away', async () => {
    state.total = 60;
    await start();
    fireEvent.click(await screen.findByText('Load older'));
    await screen.findByText('Older');
    api.listMessages.mockClear();
    arrive();
    await comeBack();
    expect(api.listMessages).not.toHaveBeenCalled();
    expect(screen.getByText('Older')).toBeInTheDocument();
  });

  it('a list read before a tap never lands after it: picking a message while the read is in flight drops the answer', async () => {
    await start();
    let answer;
    api.listMessages.mockImplementationOnce(() => new Promise((r) => { answer = r; }));
    arrive();
    await comeBack();
    await waitFor(() => expect(api.listMessages).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('button', { name: /^Select/ }));
    fireEvent.click(await screen.findByRole('checkbox', { name: /Second/ }));
    await act(async () => { answer({ total: 3, messages: state.inbox }); await Promise.resolve(); });
    expect(screen.queryByText('Fresh')).toBeNull();
    expect(screen.getByRole('checkbox', { name: /Second/ })).toBeChecked();
  });

  it('while a move is running', async () => {
    await start();
    fireEvent.click(screen.getByText('First'));
    let done;
    api.moveMessage.mockImplementationOnce(() => new Promise((r) => { done = r; }));
    fireEvent.click(await screen.findByLabelText('Archive'));
    await waitFor(() => expect(api.moveMessage).toHaveBeenCalled());
    api.listMessages.mockClear();
    arrive();
    await comeBack();
    expect(api.listMessages).not.toHaveBeenCalled();
    await act(async () => { done({ ok: true }); await Promise.resolve(); });
  });
});

describe('the unread count follows reading', () => {
  it('opening an unread letter reads the folders again once it is marked read', async () => {
    state.inbox = [msg(1, 'First', { seen: false }), msg(2, 'Second')];
    await start();
    fireEvent.click(screen.getByText('First'));
    await waitFor(() => expect(api.setSeen).toHaveBeenCalledWith('INBOX', 1, true));
    await waitFor(() => expect(api.listFolders).toHaveBeenCalled());
  });
});

// Follow-ups from the review of this batch (Gemmy #5470).
describe('a quiet read never undoes what the person just did', () => {
  it('a letter opened while a quiet read is on its way stays read when that older list lands', async () => {
    globalThis.setViewportSize(1280, 800); // the list stays on screen beside the letter
    state.inbox = [msg(1, 'First', { seen: false }), msg(2, 'Second')];
    await start();
    expect(screen.getByText('Unread')).toBeInTheDocument();
    // The quiet read leaves with the row still unread, and is slow to answer.
    let land;
    api.listMessages.mockImplementationOnce(() => new Promise((resolve) => { land = () => resolve({ total: 2, messages: [msg(1, 'First', { seen: false }), msg(2, 'Second')] }); }));
    await comeBack();
    await waitFor(() => expect(land).toBeTypeOf('function'));
    fireEvent.click(screen.getByText('First'));
    await screen.findByLabelText('Mark unread');
    await waitFor(() => expect(screen.queryByText('Unread')).toBeNull());
    await act(async () => { land(); await Promise.resolve(); await Promise.resolve(); });
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByText('Unread')).toBeNull();
  });

  it('a quiet read with nothing done meanwhile still lands', async () => {
    await start();
    let land;
    api.listMessages.mockImplementationOnce(() => new Promise((resolve) => { land = () => resolve({ total: 3, messages: [msg(3, 'Fresh', { seen: false }), msg(1, 'First'), msg(2, 'Second')] }); }));
    await comeBack();
    await waitFor(() => expect(land).toBeTypeOf('function'));
    await act(async () => { land(); await Promise.resolve(); });
    expect(await screen.findByText('Fresh')).toBeInTheDocument();
  });
});

describe('a read the person made restarts the clock', () => {
  it('no quiet read a few seconds after a manual Refresh', async () => {
    await start();
    now += AUTO_REFRESH_MIN_MS + 1000; // time passes with the app on screen and no event
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    await waitFor(() => expect(api.listMessages).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Refresh' })).not.toBeDisabled());
    api.listMessages.mockClear();
    await comeBack(5000);
    expect(api.listMessages).not.toHaveBeenCalled();
    await comeBack();
    await waitFor(() => expect(api.listMessages).toHaveBeenCalledTimes(1));
  });
});

describe('the UIDVALIDITY an Undo carries', () => {
  it('is a positive number as the server defines it: "0" is not one', async () => {
    const { undoPlan } = await import('../undo.js');
    const from = { path: 'INBOX', specialUse: '\\Inbox' };
    const out = (uidValidity) => ({ folder: 'Archiv', uidMap: { 1: 5 }, uidValidity });
    expect(undoPlan(from, [1], out('7')).uidValidity).toBe('7');
    expect(undoPlan(from, [1], out('4294967295')).uidValidity).toBe('4294967295');
    for (const bad of ['0', '007', '', '12345678901', 7]) expect(undoPlan(from, [1], out(bad))).not.toHaveProperty('uidValidity');
  });
});

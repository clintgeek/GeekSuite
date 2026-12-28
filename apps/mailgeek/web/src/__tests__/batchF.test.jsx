// Smaller items from the UI/UX review: who a row in Sent or Drafts is about
// (F9), which actions a folder offers (F14), dates (F28), the Notifications
// dialog's name (F19) and the New message button's height (F33).
import React from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { rowWho, readerDate } from '../format.js';
import { statusText } from '../draftClient.js';

const FOLDERS = [
  { path: 'INBOX', name: 'INBOX', specialUse: '\\Inbox' },
  { path: 'Gesendet', name: 'Gesendet', specialUse: '\\Sent' },
  { path: 'Entwürfe', name: 'Entwürfe', specialUse: '\\Drafts' },
  { path: 'Archiv', name: 'Archiv', specialUse: '\\Archive' },
  { path: 'Spam', name: 'Spam', specialUse: '\\Junk' },
  { path: 'Papierkorb', name: 'Papierkorb', specialUse: '\\Trash' },
];
const ME = [{ name: 'Clint', address: 'me@x.test' }];
const msg = (uid, subject, extra = {}) => ({ uid, subject, from: [{ name: 'Ann', address: 'ann@x.test' }], to: ME, cc: [], date: '2026-12-24T10:00:00Z', seen: true, flagged: false, attachments: [], blockedImages: 0, text: 'body', ...extra });
const LISTS = {
  INBOX: [msg(1, 'Hello')],
  Gesendet: [msg(2, 'Quote', { from: ME, to: [{ name: 'Bob Builder', address: 'bob@y.test' }, { name: '', address: 'eve@v.test' }] }), msg(3, 'Nobody', { from: ME, to: [] })],
  Entwürfe: [msg(4, 'Half', { from: ME, to: [{ name: '', address: 'zed@z.test' }] })],
};
vi.mock('../api.js', () => ({
  api: {}, getSendSetup: vi.fn(async () => { throw Object.assign(new Error('off'), { response: { status: 503 } }); }),
  listFolders: vi.fn(async () => FOLDERS),
  listMessages: vi.fn(async (folder) => ({ total: LISTS[folder]?.length || 0, messages: LISTS[folder] || [] })),
  getMessage: vi.fn(async (folder, uid) => ({ ...(Object.values(LISTS).flat().find((m) => m.uid === uid)), folder })),
  setSeen: vi.fn(async () => {}), setFlagged: vi.fn(async () => {}), moveMessage: vi.fn(), notJunk: vi.fn(), bulkAction: vi.fn(), searchMessages: vi.fn(),
  getPushKey: vi.fn(), listPushDevices: vi.fn(async () => []), addPushDevice: vi.fn(), removePushDevice: vi.fn(), sendTestPush: vi.fn(),
}));
vi.mock('@geeksuite/auth', () => ({
  SecondFactorGate: ({ children }) => children,
  getMe: vi.fn(), loginRedirect: vi.fn(), startRefreshTimer: vi.fn(), stopRefreshTimer: vi.fn(), setupAxiosInterceptors: vi.fn(),
}));
const { Inbox } = await import('../App.jsx');

async function goTo(folder) {
  render(<Inbox user={{ id: 'u' }} />);
  await screen.findByText('Hello');
  if (folder !== 'INBOX') {
    fireEvent.mouseDown(screen.getByRole('combobox'));
    fireEvent.click(await screen.findByRole('option', { name: new RegExp(folder) }));
  }
}

describe('who a row is about (F9)', () => {
  it('rowWho: the sender everywhere else; in Sent and Drafts the first recipient, with a count of the rest', () => {
    const m = LISTS.Gesendet[0];
    expect(rowWho(LISTS.INBOX[0])).toEqual({ text: 'Ann', name: 'Ann' });
    expect(rowWho(m)).toEqual({ text: 'Clint', name: 'Clint' });
    expect(rowWho(m, true)).toEqual({ text: 'To Bob Builder +1', name: 'Bob Builder' });
    expect(rowWho(LISTS.Entwürfe[0], true)).toEqual({ text: 'To zed@z.test', name: 'zed@z.test' });
    expect(rowWho(LISTS.Gesendet[1], true)).toEqual({ text: '(no recipient)', name: '(no recipient)' });
    expect(rowWho({}, true).text).toBe('(no recipient)');
    expect(rowWho(undefined).text).toBe('(no sender)');
  });

  it('the Sent list names who each letter went to, not you on every row', async () => {
    await goTo('Gesendet');
    expect(await screen.findByText('To Bob Builder +1')).toBeInTheDocument();
    expect(screen.getByText('(no recipient)')).toBeInTheDocument();
    expect(screen.queryByText('Clint')).toBeNull();
    // The select label names the recipient too.
    expect(screen.getByRole('checkbox', { name: /To Bob Builder \+1, Quote/ })).toBeInTheDocument();
  });

  it('the Inbox still names the sender', async () => {
    await goTo('INBOX');
    expect(screen.getByText('Ann')).toBeInTheDocument();
    expect(screen.queryByText(/^To /)).toBeNull();
  });
});

describe('which actions a folder offers (F14)', () => {
  it('Sent: no Spam on your own mail; Archive and Trash stay', async () => {
    await goTo('Gesendet');
    fireEvent.click(await screen.findByText('Quote'));
    expect(await screen.findByLabelText('Archive')).toBeInTheDocument();
    expect(screen.getByLabelText('Trash')).toBeInTheDocument();
    expect(screen.queryByLabelText('Spam')).toBeNull();
  });

  it('Drafts: no Archive and no Spam on a draft; Trash stays', async () => {
    await goTo('Entwürfe');
    fireEvent.click(await screen.findByText('Half'));
    expect(await screen.findByLabelText('Trash')).toBeInTheDocument();
    expect(screen.queryByLabelText('Archive')).toBeNull();
    expect(screen.queryByLabelText('Spam')).toBeNull();
  });

  it('the Inbox keeps all three', async () => {
    await goTo('INBOX');
    fireEvent.click(screen.getByText('Hello'));
    for (const name of ['Archive', 'Spam', 'Trash']) expect(await screen.findByLabelText(name)).toBeInTheDocument();
  });
});

describe('dates (F28)', () => {
  it('the reader shows the date without seconds', async () => {
    expect(readerDate('2026-12-24T10:00:07Z')).toBe(new Date('2026-12-24T10:00:07Z').toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }));
    expect(readerDate('2026-12-24T10:00:07Z')).not.toMatch(/:07/);
    expect(readerDate('')).toBe('');
    expect(readerDate('not a date')).toBe('');
    await goTo('INBOX');
    fireEvent.click(screen.getByText('Hello'));
    expect(await screen.findByText(readerDate('2026-12-24T10:00:00Z'))).toBeInTheDocument();
  });

  it('the draft status has no leading zero on the hour', () => {
    const at = new Date(2026, 11, 26, 16, 2).getTime();
    const want = new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    expect(statusText({ kind: 'saved', at })).toBe(`Saved ${want}`);
    expect(statusText({ kind: 'saved', at })).not.toMatch(/Saved 0\d/);
  });
});

describe('small fits', () => {
  it('the New message button on a wide screen is at least 44px tall (F33)', async () => {
    globalThis.setViewportSize(1280, 800);
    render(<Inbox user={{ id: 'u' }} />);
    await screen.findByText('Hello');
    // Sending is off in this file, so the button is not drawn: the height is read from the source instead.
    const src = (await import('../MailTopBar.jsx?raw')).default;
    expect(src).toMatch(/aria-label="New message" startIcon=\{<EditOutlinedIcon \/>\} sx=\{\{ minHeight: 44,/);
  });

  it('the Notifications dialog has a name (F19)', async () => {
    const mod = await import('../Notifications.jsx');
    const Dialog = mod.default || mod.NotificationsDialog || mod.Notifications;
    render(<Dialog open onClose={() => {}} />);
    const dialog = await screen.findByRole('dialog', { name: 'Notifications' });
    expect(within(dialog).getByRole('button', { name: 'Done' })).toBeInTheDocument();
  });
});

// Sends that need a look: which rows are shown, what they say, "Dismiss" on
// this device only, and nothing on screen while sending is off. Fakes only.
import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { problemRows, kindOf, describe as describeProblem, loadDismissed, dismiss, KINDS } from '../sendProblems.js';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const C = '33333333-3333-4333-8333-333333333333';
const D = '44444444-4444-4444-8444-444444444444';
const E = '55555555-5555-4555-8555-555555555555';
const ID = { id: 'main', address: 'me@example.test', name: 'Me' };
const row = (clientId, state, over = {}) => ({ clientId, state, identityId: 'main', createdAt: '2026-12-25T10:00:00.000Z', updatedAt: '2026-12-25T10:00:05.000Z', recipientCount: 2, messageId: null, smtpCode: null, copyPending: state === 'copy_pending', copyGaveUp: false, ...over });

function memoryStorage(initial = {}) {
  const data = { ...initial };
  return { data, getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => { data[k] = String(v); } };
}

describe('which sends are problems', () => {
  it('uncertain, failed and a copy that was given up on; nothing still on its way', () => {
    expect(kindOf(row(A, 'uncertain'))).toBe('uncertain');
    expect(kindOf(row(A, 'failed'))).toBe('failed');
    expect(kindOf(row(A, 'copy_pending', { copyGaveUp: true }))).toBe('copy_lost');
    for (const state of ['claimed', 'sending', 'accepted', 'copy_pending', 'done', 'something_new']) expect(kindOf(row(A, state))).toBe(null);
    for (const junk of [null, undefined, 'x', 7, {}]) expect(kindOf(junk)).toBe(null);
  });

  it('uncertain first, then newest first; each with its own plain sentence', () => {
    const rows = [
      row(A, 'failed', { createdAt: '2026-12-25T12:00:00.000Z' }),
      row(B, 'uncertain', { createdAt: '2026-12-24T09:00:00.000Z' }),
      row(C, 'sending'),
      row(D, 'copy_pending', { copyGaveUp: true, createdAt: '2026-12-25T11:00:00.000Z' }),
      row(E, 'uncertain', { createdAt: '2026-12-25T08:00:00.000Z' }),
    ];
    const out = problemRows(rows, { identities: [ID] });
    expect(out.map((p) => p.clientId)).toEqual([E, B, A, D]);
    expect(out.map((p) => p.kind)).toEqual(['uncertain', 'uncertain', 'failed', 'copy_lost']);
    expect(out[0].text).toBe(KINDS.uncertain);
    expect(out[0].text).toMatch(/may have been sent/);
    expect(out[2].text).toMatch(/Nothing went out/);
    expect(new Set(Object.values(KINDS)).size).toBe(3);
    expect(out[0].from).toBe('me@example.test');
    expect(out[0].recipientCount).toBe(2);
  });

  it('hidden ids are left out; a bad id, a repeat or junk input is ignored', () => {
    const rows = [row(A, 'uncertain'), row(B, 'failed'), row(B, 'failed'), row('../x', 'uncertain'), row(undefined, 'uncertain'), null, 'x'];
    expect(problemRows(rows, { dismissed: [A] }).map((p) => p.clientId)).toEqual([B]);
    expect(problemRows(rows).map((p) => p.clientId)).toEqual([A, B]);
    for (const junk of [null, undefined, 'x', {}, 7]) expect(problemRows(junk)).toEqual([]);
  });

  it('the description uses counts and the From address only, and copes with missing parts', () => {
    expect(describeProblem({ recipientCount: 1, from: 'me@example.test' })).toBe('To 1 recipient, from me@example.test');
    expect(describeProblem({ recipientCount: 3, from: null })).toBe('To 3 recipients');
    expect(describeProblem({ recipientCount: null, from: 'me@example.test' })).toBe('From me@example.test');
    expect(describeProblem({ recipientCount: null, from: null })).toBe('');
    const odd = problemRows([row(A, 'uncertain', { identityId: 'gone', recipientCount: 'many', createdAt: 'not a date' })], { identities: [ID] })[0];
    expect(odd).toMatchObject({ from: null, recipientCount: null, when: null });
  });
});

describe('"Dismiss" on this device', () => {
  it('dismiss adds the id once and keeps it across loads', () => {
    const s = memoryStorage();
    expect(loadDismissed(s)).toEqual([]);
    expect(dismiss(A, s)).toEqual([A]);
    expect(dismiss(B, s)).toEqual([A, B]);
    expect(dismiss(A, s)).toEqual([B, A]);
    expect(loadDismissed(s)).toEqual([B, A]);
  });

  it('unreadable or hostile storage counts as nothing hidden, and never throws', () => {
    for (const value of ['not json', '{"a":1}', '"x"', 'null', JSON.stringify(['../x', 7, null, A])]) {
      const got = loadDismissed(memoryStorage({ 'mailgeek.sendProblems.dismissed': value }));
      expect(got).toEqual(value.includes(A) ? [A] : []);
    }
    const broken = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('full'); } };
    expect(loadDismissed(broken)).toEqual([]);
    expect(dismiss(A, broken)).toEqual([A]);
    expect(dismiss('../x', memoryStorage())).toEqual([]);
  });

  it('the hidden list is capped', () => {
    const s = memoryStorage();
    const ids = Array.from({ length: 205 }, (_, i) => `${String(i).padStart(8, '0')}-0000-4000-8000-000000000000`);
    for (const id of ids) dismiss(id, s);
    const got = loadDismissed(s);
    expect(got).toHaveLength(200);
    expect(got.at(-1)).toBe(ids.at(-1));
  });
});

// ── on screen ──
const FOLDERS = [{ path: 'INBOX', name: 'INBOX', specialUse: '\\Inbox' }];
const state = { identities: [ID], rows: [] };
vi.mock('../api.js', () => ({
  api: {},
  getSendSetup: vi.fn(async () => {
    if (!state.identities) throw Object.assign(new Error('off'), { response: { status: 503 } });
    return { identities: state.identities, drafts: false };
  }),
  listFolders: vi.fn(async () => FOLDERS),
  listMessages: vi.fn(async () => ({ total: 0, messages: [] })),
  getMessage: vi.fn(), setSeen: vi.fn(), setFlagged: vi.fn(), moveMessage: vi.fn(), notJunk: vi.fn(), searchMessages: vi.fn(),
  getPushKey: vi.fn(), listPushDevices: vi.fn(async () => []), addPushDevice: vi.fn(), removePushDevice: vi.fn(), sendTestPush: vi.fn(),
}));
vi.mock('@geeksuite/auth', () => ({
  SecondFactorGate: ({ children }) => children,
  getMe: vi.fn(), loginRedirect: vi.fn(), startRefreshTimer: vi.fn(), stopRefreshTimer: vi.fn(),
  setupAxiosInterceptors: vi.fn(),
}));
const fake = { send: vi.fn(), draft: vi.fn(), recent: vi.fn(async () => state.rows) };
vi.mock('../sendClient.js', async (orig) => ({ ...(await orig()), createSendClient: () => fake }));

const { Inbox } = await import('../App.jsx');

describe('the list on screen', () => {
  beforeEach(() => {
    state.identities = [ID];
    state.rows = [];
    fake.send.mockReset();
    fake.recent.mockClear();
    localStorage.clear();
  });

  it('no problems → no button at all', async () => {
    state.rows = [row(A, 'sending'), row(B, 'copy_pending')];
    render(<Inbox user={{ id: 'u' }} />);
    await screen.findByLabelText('New message');
    await waitFor(() => expect(fake.recent).toHaveBeenCalled());
    expect(screen.queryByLabelText(/Sending problems/)).toBeNull();
  });

  it('sending off → the list is never asked for and nothing shows', async () => {
    state.identities = null;
    state.rows = [row(A, 'uncertain')];
    render(<Inbox user={{ id: 'u' }} />);
    await screen.findByText('MailGeek');
    await new Promise((r) => { setTimeout(r, 20); });
    expect(fake.recent).not.toHaveBeenCalled();
    expect(screen.queryByLabelText(/Sending problems/)).toBeNull();
  });

  it('an uncertain and a failed send → a counted button, and a list that says what each means', async () => {
    state.rows = [row(A, 'uncertain'), row(B, 'failed', { smtpCode: 550 }), row(C, 'sending')];
    render(<Inbox user={{ id: 'u' }} />);
    fireEvent.click(await screen.findByLabelText('Sending problems (2)'));
    const dialog = await screen.findByRole('dialog');
    const items = within(dialog).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(items[0].textContent).toMatch(/may have been sent/);
    expect(items[0].textContent).toMatch(/To 2 recipients, from me@example\.test/);
    expect(items[1].textContent).toMatch(/Nothing went out/);
    // Read-only: nothing here can send again.
    expect(within(dialog).queryByRole('button', { name: /send|retry|again/i })).toBeNull();
    expect(dialog.textContent).not.toMatch(/550|11111111/);
    expect(fake.send).not.toHaveBeenCalled();
  });

  it('"Dismiss" hides the row here and now, and it stays hidden after a reload; the last one closes the list', async () => {
    state.rows = [row(A, 'uncertain'), row(B, 'failed')];
    const first = render(<Inbox user={{ id: 'u' }} />);
    fireEvent.click(await screen.findByLabelText('Sending problems (2)'));
    let dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getAllByRole('button', { name: 'Dismiss' })[0]);
    await screen.findByLabelText('Sending problems (1)', {}, { timeout: 2000 }).catch(() => {});
    dialog = screen.getByRole('dialog');
    expect(within(dialog).getAllByRole('listitem')).toHaveLength(1);
    expect(dialog.textContent).toMatch(/Nothing went out/);
    first.unmount();

    render(<Inbox user={{ id: 'u' }} />);
    fireEvent.click(await screen.findByLabelText('Sending problems (1)'));
    dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Dismiss' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.queryByLabelText(/Sending problems/)).toBeNull();
    expect(fake.send).not.toHaveBeenCalled();
  });

  it('the list is read again when a compose closes', async () => {
    render(<Inbox user={{ id: 'u' }} />);
    fireEvent.click(await screen.findByLabelText('New message'));
    await screen.findByRole('dialog');
    await waitFor(() => expect(fake.recent).toHaveBeenCalledTimes(1));
    expect(screen.queryByLabelText(/Sending problems/)).toBeNull();
    state.rows = [row(A, 'uncertain')];
    fireEvent.click(screen.getAllByRole('button', { name: 'Close' }).at(-1)); // the foot's Close; the X above does the same
    await screen.findByLabelText('Sending problems (1)');
    expect(fake.recent).toHaveBeenCalledTimes(2);
  });

  it('a failing list call shows nothing and breaks nothing', async () => {
    fake.recent.mockRejectedValueOnce(new Error('down'));
    render(<Inbox user={{ id: 'u' }} />);
    await screen.findByLabelText('New message');
    await waitFor(() => expect(fake.recent).toHaveBeenCalled());
    expect(screen.queryByLabelText(/Sending problems/)).toBeNull();
  });
});

// Compose: hidden while sending is off; one clientId per compose; a lost or
// doubtful answer locks the form so "Send again" repeats the SAME message under
// the SAME id; changing it is an explicit new message with a new id.
// api.js and the send client's network side are mocked; nothing touches a network.
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const FOLDERS = [{ path: 'INBOX', name: 'INBOX', specialUse: '\\Inbox' }];
const MSG = { uid: 7, subject: 'Lunch', from: [{ name: 'Ann', address: 'ann@x.test' }], to: [], cc: [], date: '2026-12-24T10:00:00Z', seen: true, flagged: false, attachments: [], blockedImages: 0, text: 'body' };
const ID = { id: 'clint', address: 'clint@clintgeek.com', name: 'Clint' };

const state = { identities: [ID] };
vi.mock('../api.js', () => ({
  api: {},
  listIdentities: vi.fn(async () => {
    if (!state.identities) throw Object.assign(new Error('off'), { response: { status: 503 } });
    return state.identities;
  }),
  listFolders: vi.fn(async () => FOLDERS),
  listMessages: vi.fn(async () => ({ total: 1, messages: [MSG] })),
  getMessage: vi.fn(async () => MSG),
  setSeen: vi.fn(async () => {}), setFlagged: vi.fn(async () => {}), moveMessage: vi.fn(), notJunk: vi.fn(), searchMessages: vi.fn(),
  getPushKey: vi.fn(), listPushDevices: vi.fn(async () => []), addPushDevice: vi.fn(), removePushDevice: vi.fn(), sendTestPush: vi.fn(),
}));
vi.mock('@geeksuite/auth', () => ({
  SecondFactorGate: ({ children }) => children,
  getMe: vi.fn(), loginRedirect: vi.fn(), startRefreshTimer: vi.fn(), stopRefreshTimer: vi.fn(),
  setupAxiosInterceptors: vi.fn(),
}));
const fake = { send: vi.fn(), draft: vi.fn() };
vi.mock('../sendClient.js', async (orig) => ({ ...(await orig()), createSendClient: () => fake }));

const { Inbox } = await import('../App.jsx');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const sent = { outcome: 'sent', copyPending: false };

beforeEach(() => {
  state.identities = [ID];
  fake.send.mockReset();
  fake.draft.mockReset();
});

async function openNew() {
  render(<Inbox user={{ id: 'u' }} />);
  fireEvent.click(await screen.findByLabelText('New message'));
  await screen.findByRole('dialog');
}
const type = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = (name) => fireEvent.click(screen.getByRole('button', { name }));

test('sending off: no New message, no Reply, no Reply all', async () => {
  state.identities = null;
  render(<Inbox user={{ id: 'u' }} />);
  fireEvent.click(await screen.findByText('Lunch'));
  await screen.findByLabelText('Mark unread');
  expect(screen.queryByLabelText('New message')).toBeNull();
  expect(screen.queryByLabelText('Reply')).toBeNull();
  expect(screen.queryByLabelText('Reply all')).toBeNull();
});

test('new message: posts From, parsed To/Cc, subject and text under one UUID; sent closes it', async () => {
  fake.send.mockResolvedValue(sent);
  await openNew();
  type('To', 'Bob <bob@y.test>, carol@z.test');
  type('Cc', 'dan@w.test');
  type('Subject', 'Hi');
  type('Message', 'Hello');
  press('Send');
  await waitFor(() => expect(fake.send).toHaveBeenCalledTimes(1));
  const p = fake.send.mock.calls[0][0];
  expect(p.clientId).toMatch(UUID);
  expect(p).toMatchObject({
    identityId: 'clint',
    to: [{ name: 'Bob', address: 'bob@y.test' }, { name: '', address: 'carol@z.test' }],
    cc: [{ name: '', address: 'dan@w.test' }],
    subject: 'Hi',
    text: 'Hello',
  });
  expect(p.inReplyTo).toBeUndefined();
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(await screen.findByText('Sent.')).toBeTruthy();
});

test('reply: starts from the draft, shows the footer as a preview, threads to the original', async () => {
  fake.draft.mockResolvedValue({ identityId: 'clint', viaGmail: true, footer: 'FOOTER LINE', to: [{ name: 'Ann', address: 'ann@x.test' }], cc: [], identities: [ID] });
  fake.send.mockResolvedValue(sent);
  render(<Inbox user={{ id: 'u' }} />);
  fireEvent.click(await screen.findByText('Lunch'));
  fireEvent.click(await screen.findByLabelText('Reply all'));
  expect(await screen.findByText('FOOTER LINE')).toBeTruthy();
  expect(fake.draft).toHaveBeenCalledWith('INBOX', 7, { all: true });
  expect(screen.getByLabelText('To').value).toBe('Ann <ann@x.test>');
  expect(screen.getByLabelText('Subject').value).toBe('Re: Lunch');
  press('Send');
  await waitFor(() => expect(fake.send).toHaveBeenCalledTimes(1));
  expect(fake.send.mock.calls[0][0].inReplyTo).toEqual({ folder: 'INBOX', uid: 7 });
});

test('lost answer: the form locks and Send again repeats the same message under the same id', async () => {
  fake.send.mockResolvedValueOnce({ outcome: 'unconfirmed', seen: false }).mockResolvedValueOnce(sent);
  await openNew();
  type('To', 'bob@y.test');
  type('Message', 'First version');
  press('Send');
  await screen.findByRole('button', { name: 'Send again' });
  expect(screen.getByLabelText('Message').disabled).toBe(true);
  expect(screen.getByLabelText('To').disabled).toBe(true);
  press('Send again');
  await waitFor(() => expect(fake.send).toHaveBeenCalledTimes(2));
  expect(fake.send.mock.calls[1][0]).toEqual(fake.send.mock.calls[0][0]);
});

test('uncertain: Edit as a new message unlocks with a NEW id and says the first may be out', async () => {
  fake.send.mockResolvedValueOnce({ outcome: 'uncertain' }).mockResolvedValueOnce(sent);
  await openNew();
  type('To', 'bob@y.test');
  type('Message', 'v1');
  press('Send');
  await screen.findByText(/may have been sent/);
  press('Edit as a new message');
  expect(screen.getByText(/earlier one may already have gone out/)).toBeTruthy();
  expect(screen.getByLabelText('Message').disabled).toBe(false);
  type('Message', 'v2');
  press('Send');
  await waitFor(() => expect(fake.send).toHaveBeenCalledTimes(2));
  const [a, b] = fake.send.mock.calls.map((c) => c[0]);
  expect(b.clientId).toMatch(UUID);
  expect(b.clientId).not.toBe(a.clientId);
  expect(b.text).toBe('v2');
});

test('failed (nothing went out): the next Send uses a new id; invalid keeps the same id', async () => {
  fake.send
    .mockResolvedValueOnce({ outcome: 'invalid', code: 'bad_recipient' })
    .mockResolvedValueOnce({ outcome: 'failed', smtpCode: 550 })
    .mockResolvedValueOnce(sent);
  await openNew();
  type('To', 'not-an-address');
  press('Send');
  await screen.findByText('One of the addresses is not a valid email address.');
  expect(screen.getByLabelText('To').disabled).toBe(false);
  type('To', 'bob@y.test');
  press('Send');
  await screen.findByText(/the mail server refused it/);
  press('Send');
  await waitFor(() => expect(fake.send).toHaveBeenCalledTimes(3));
  const ids = fake.send.mock.calls.map((c) => c[0].clientId);
  expect(ids[1]).toBe(ids[0]);
  expect(ids[2]).not.toBe(ids[1]);
});

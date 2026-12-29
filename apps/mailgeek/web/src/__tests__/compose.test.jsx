// Compose: hidden while sending is off; one clientId per compose; a lost or
// doubtful answer locks the form so "Send again" repeats the SAME message under
// the SAME id; changing it is an explicit new message with a new id.
// Forward, Bcc and attachments (SENDING_SPEC §4) ride on that same one id.
// api.js and the send client's network side are mocked; nothing touches a network.
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

// These tests drive the whole app through a long compose flow: about 4 s each on
// a quiet machine, so the default 5 s leaves no room when the suite runs in
// parallel. The longer limit is for this file only; the suite's default stays.
vi.setConfig({ testTimeout: 15_000 });

const FOLDERS = [{ path: 'INBOX', name: 'INBOX', specialUse: '\\Inbox' }];
const MSG = { uid: 7, subject: 'Lunch', from: [{ name: 'Ann', address: 'ann@x.test' }], to: [], cc: [], date: '2026-12-24T10:00:00Z', seen: true, flagged: false, attachments: [], blockedImages: 0, text: 'body' };
const ID = { id: 'clint', address: 'clint@clintgeek.com', name: 'Clint' };

const state = { identities: [ID], message: MSG };
vi.mock('../api.js', () => ({
  api: {},
  getSendSetup: vi.fn(async () => {
    if (!state.identities) throw Object.assign(new Error('off'), { response: { status: 503 } });
    return { identities: state.identities, drafts: false };
  }),
  listFolders: vi.fn(async () => FOLDERS),
  listMessages: vi.fn(async () => ({ total: 1, messages: [MSG] })),
  getMessage: vi.fn(async () => state.message),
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
const { undoSend } = await import('../undoSend.js');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const sent = { outcome: 'sent', copyPending: false };

beforeEach(() => {
  state.identities = [ID];
  state.message = MSG;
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

test('sending off: no New message, no Reply, no Reply all, no Forward', async () => {
  state.identities = null;
  render(<Inbox user={{ id: 'u' }} />);
  fireEvent.click(await screen.findByText('Lunch'));
  await screen.findByLabelText('Mark unread');
  expect(screen.queryByLabelText('New message')).toBeNull();
  expect(screen.queryByLabelText('Reply')).toBeNull();
  expect(screen.queryByLabelText('Reply all')).toBeNull();
  expect(screen.queryByLabelText('Forward')).toBeNull();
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
  // The reply's recipient is a chip: the name on it, the address behind it.
  expect(document.querySelector('[data-chip]')).toHaveTextContent('Ann');
  expect(document.querySelector('[data-chip]')).toHaveAttribute('title', 'ann@x.test');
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

// ── Forward, Bcc, attachments ───────────────────────────────────────────────

const file = (name, content, type = 'text/plain') => new File([content], name, { type });
const pick = (...files) => fireEvent.change(screen.getByLabelText('Choose files to attach'), { target: { files } });

test('forward: Fwd: subject, the original quoted, forward:{folder,uid} under one id; the draft fills no recipient', async () => {
  state.message = { ...MSG, to: [{ name: '', address: 'clint@clintgeek.com' }], attachments: [{ filename: 'menu.pdf' }] };
  fake.draft.mockResolvedValue({ identityId: 'clint', viaGmail: true, footer: 'FOOTER LINE', to: [{ name: 'Ann', address: 'ann@x.test' }], cc: [{ name: '', address: 'zed@q.test' }], identities: [ID] });
  fake.send.mockResolvedValue(sent);
  render(<Inbox user={{ id: 'u' }} />);
  fireEvent.click(await screen.findByText('Lunch'));
  fireEvent.click(await screen.findByLabelText('Forward'));
  const dialog = await screen.findByRole('dialog');
  expect(dialog.textContent).toContain('Forward');
  await screen.findByLabelText('Subject');
  expect(fake.draft).toHaveBeenCalledWith('INBOX', 7);
  expect(screen.getByLabelText('Subject').value).toBe('Fwd: Lunch');
  expect(screen.getByLabelText('To').value).toBe('');
  expect(screen.getByLabelText('Cc').value).toBe('');
  expect(screen.queryByText('FOOTER LINE')).toBeNull();
  const quoted = screen.getByLabelText('Message').value;
  expect(quoted).toContain('---------- Forwarded message ----------');
  expect(quoted).toContain('From: Ann <ann@x.test>');
  expect(quoted).toContain('Subject: Lunch');
  expect(quoted).toContain('To: clint@clintgeek.com');
  expect(quoted).toMatch(/\n\nbody\n$/);
  expect(screen.getByText(/Sent along from the original: menu\.pdf/)).toBeTruthy();
  type('To', 'bob@y.test');
  press('Send');
  await waitFor(() => expect(fake.send).toHaveBeenCalledTimes(1));
  const p = fake.send.mock.calls[0][0];
  expect(p.clientId).toMatch(UUID);
  expect(p.forward).toEqual({ folder: 'INBOX', uid: 7 });
  expect(p.inReplyTo).toBeUndefined();
  expect(p.attachments).toBeUndefined(); // the server re-attaches the original's files
  expect(p.subject).toBe('Fwd: Lunch');
  expect(p.text).toBe(quoted);
});

test('forward: a subject that already says Fwd: is kept; an HTML-only original is quoted as text', async () => {
  fake.draft.mockResolvedValue({ identityId: 'clint', to: [], cc: [] });
  state.message = { ...MSG, subject: 'FWD: Lunch', text: '', html: '<html><head><style>p{}</style></head><body><p>Soup today</p><script>x()</script></body></html>' };
  render(<Inbox user={{ id: 'u' }} />);
  fireEvent.click(await screen.findByText('Lunch')); // the list row; the opened message says FWD:
  fireEvent.click(await screen.findByLabelText('Forward'));
  await screen.findByRole('dialog');
  expect((await screen.findByLabelText('Subject')).value).toBe('FWD: Lunch');
  const quoted = screen.getByLabelText('Message').value;
  expect(quoted).toContain('Soup today');
  expect(quoted).not.toContain('x()');
  expect(quoted).not.toContain('p{}');
});

test('bcc: hidden until opened; what is typed there goes out as bcc and nowhere else', async () => {
  fake.send.mockResolvedValue(sent);
  await openNew();
  expect(screen.queryByLabelText('Bcc')).toBeNull();
  press('Add Bcc');
  expect(screen.queryByRole('button', { name: 'Add Bcc' })).toBeNull();
  type('To', 'bob@y.test');
  type('Bcc', 'Eve <eve@v.test>, frank@u.test');
  press('Send');
  await waitFor(() => expect(fake.send).toHaveBeenCalledTimes(1));
  const p = fake.send.mock.calls[0][0];
  expect(p.bcc).toEqual([{ name: 'Eve', address: 'eve@v.test' }, { name: '', address: 'frank@u.test' }]);
  expect(p.to).toEqual([{ name: '', address: 'bob@y.test' }]);
  expect(p.cc).toEqual([]);
});

test('bcc never opened: an empty bcc list is sent', async () => {
  fake.send.mockResolvedValue(sent);
  await openNew();
  type('To', 'bob@y.test');
  press('Send');
  await waitFor(() => expect(fake.send).toHaveBeenCalledTimes(1));
  expect(fake.send.mock.calls[0][0].bcc).toEqual([]);
});

test('attachments: picked files are listed, can be removed, and go out as { filename, contentType, base64 }', async () => {
  fake.send.mockResolvedValue(sent);
  await openNew();
  pick(file('a.txt', 'hello'), file('b.bin', 'xyz', ''));
  pick(file('c.txt', 'gone'));
  const list = screen.getByRole('list', { name: 'Attachments' });
  expect(list.textContent).toContain('a.txt');
  expect(list.textContent).toContain('b.bin');
  fireEvent.click(screen.getByLabelText('Remove c.txt'));
  expect(list.textContent).not.toContain('c.txt');
  type('To', 'bob@y.test');
  press('Send');
  await waitFor(() => expect(fake.send).toHaveBeenCalledTimes(1));
  const p = fake.send.mock.calls[0][0];
  expect(p.clientId).toMatch(UUID);
  expect(p.attachments).toEqual([
    { filename: 'a.txt', contentType: 'text/plain', base64: btoa('hello') },
    { filename: 'b.bin', contentType: 'application/octet-stream', base64: btoa('xyz') },
  ]);
});

test('attachments: a refused pick shows the send client error string and adds nothing', async () => {
  fake.send.mockResolvedValue(sent);
  await openNew();
  pick(file('ok.txt', 'ok'));
  pick(...Array.from({ length: 10 }, (_, i) => file(`f${i}.txt`, 'x')));
  expect(screen.getByText('That is more than 10 attachments.')).toBeTruthy();
  const big = file('big.iso', 'x');
  Object.defineProperty(big, 'size', { value: 21 * 1024 * 1024 });
  pick(big);
  expect(screen.getByText('The attachments are over 20 MB in total.')).toBeTruthy();
  pick(file('a/b.txt', 'x'));
  expect(screen.getByText('An attachment has a file name that cannot be sent.')).toBeTruthy();
  expect(screen.getByRole('list', { name: 'Attachments' }).querySelectorAll('li')).toHaveLength(1);
  pick(file('fine.txt', 'y')); // a good pick clears the error
  expect(screen.queryByText('An attachment has a file name that cannot be sent.')).toBeNull();
  type('To', 'bob@y.test');
  press('Send');
  await waitFor(() => expect(fake.send).toHaveBeenCalledTimes(1));
  expect(fake.send.mock.calls[0][0].attachments.map((a) => a.filename)).toEqual(['ok.txt', 'fine.txt']);
});

test('attachments: a file that cannot be read stops the send before anything is posted', async () => {
  await openNew();
  const broken = file('broken.txt', 'x');
  broken.arrayBuffer = () => Promise.reject(new Error('gone'));
  pick(broken);
  type('To', 'bob@y.test');
  press('Send');
  expect(await screen.findByText('An attachment could not be read.')).toBeTruthy();
  expect(fake.send).not.toHaveBeenCalled();
  expect(screen.getByLabelText('To').disabled).toBe(false);
});

test('lost answer with bcc and a file: Send again repeats the same bytes under the same id; the controls lock', async () => {
  fake.send.mockResolvedValueOnce({ outcome: 'unconfirmed', seen: false }).mockResolvedValueOnce(sent);
  await openNew();
  press('Add Bcc');
  type('To', 'bob@y.test');
  type('Bcc', 'eve@v.test');
  pick(file('a.txt', 'hello'));
  press('Send');
  await screen.findByRole('button', { name: 'Send again' });
  expect(screen.getByLabelText('Bcc').disabled).toBe(true);
  expect(screen.getByRole('button', { name: 'Attach files' }).disabled).toBe(true);
  expect(screen.getByLabelText('Choose files to attach').disabled).toBe(true);
  expect(screen.getByLabelText('Remove a.txt').disabled).toBe(true);
  press('Send again');
  await waitFor(() => expect(fake.send).toHaveBeenCalledTimes(2));
  expect(fake.send.mock.calls[1][0]).toEqual(fake.send.mock.calls[0][0]);
  expect(fake.send.mock.calls[0][0].attachments).toHaveLength(1);
  expect(fake.send.mock.calls[0][0].bcc).toEqual([{ name: '', address: 'eve@v.test' }]);
});

// ── Forward follow-ups: the From pick, and a subject that is one line ───────

const ID2 = { id: 'fussy', address: 'me@fussymonkey.dev', name: 'Fussy' };

async function openForward() {
  render(<Inbox user={{ id: 'u' }} />);
  fireEvent.click(await screen.findByText('Lunch'));
  fireEvent.click(await screen.findByLabelText('Forward'));
  await screen.findByRole('dialog');
  return screen.findByLabelText('Subject');
}

test('forward: From is the identity the original arrived at, not the first one', async () => {
  state.identities = [ID, ID2];
  fake.draft.mockResolvedValue({ identityId: 'fussy', viaGmail: false, footer: null, to: [{ name: 'Ann', address: 'ann@x.test' }], cc: [], identities: [ID, ID2] });
  fake.send.mockResolvedValue(sent);
  await openForward();
  type('To', 'bob@y.test');
  press('Send');
  await waitFor(() => expect(fake.send).toHaveBeenCalledTimes(1));
  expect(fake.send.mock.calls[0][0].identityId).toBe('fussy');
  expect(fake.send.mock.calls[0][0].to).toEqual([{ name: '', address: 'bob@y.test' }]);
});

test('forward: when the From pick cannot be read (or names an unknown identity) it still opens, on the first identity', async () => {
  state.identities = [ID, ID2];
  fake.draft.mockRejectedValueOnce(new Error('down')).mockResolvedValueOnce({ identityId: 'nobody', to: [], cc: [] });
  fake.send.mockResolvedValue(sent);
  for (const n of [1, 2]) {
    const view = render(<Inbox user={{ id: 'u' }} />);
    fireEvent.click(await screen.findByText('Lunch'));
    fireEvent.click(await screen.findByLabelText('Forward'));
    await screen.findByLabelText('Subject');
    expect(screen.queryByText(/Could not start/)).toBeNull();
    type('To', 'bob@y.test');
    press('Send');
    await waitFor(() => expect(fake.send).toHaveBeenCalledTimes(n));
    expect(fake.send.mock.calls[n - 1][0].identityId).toBe('clint');
    view.unmount();
    // A second app in the same window: let the first one's history settle, and start it on a clean entry.
    await new Promise((resolve) => setTimeout(resolve, 30));
    window.history.replaceState(null, '', '/');
  }
});

test('forward and reply: line breaks and control characters in the original subject become one space', async () => {
  state.message = { ...MSG, subject: 'Lunch\r\n\tat  noon\u0000 today ' };
  fake.draft.mockResolvedValue({ identityId: 'clint', viaGmail: false, footer: null, to: [], cc: [], identities: [ID] });
  fake.send.mockResolvedValue(sent);
  const subject = await openForward();
  expect(subject.value).toBe('Fwd: Lunch at noon today');
  type('To', 'bob@y.test');
  press('Send');
  await waitFor(() => expect(fake.send).toHaveBeenCalledTimes(1));
  expect(fake.send.mock.calls[0][0].subject).toBe('Fwd: Lunch at noon today');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  fireEvent.click(await screen.findByLabelText('Reply'));
  expect((await screen.findByLabelText('Subject')).value).toBe('Re: Lunch at noon today');
});

// M7 (SENDING_SPEC: "a reply quotes the original as text").
test('reply: the original is quoted under room to write, and goes out with the reply', async () => {
  state.message = { ...MSG, text: 'Lunch on Thursday?\n\n> earlier line\nAnn' };
  fake.draft.mockResolvedValue({ identityId: 'clint', to: [{ name: 'Ann', address: 'ann@x.test' }], cc: [], footer: null });
  fake.send.mockResolvedValue(sent);
  render(<Inbox user={{ id: 'u' }} />);
  fireEvent.click(await screen.findByText('Lunch'));
  fireEvent.click(await screen.findByLabelText('Reply'));
  await screen.findByRole('dialog');
  await waitFor(() => expect(document.querySelector('[data-chip]')?.title).toBe('ann@x.test'));
  const body = screen.getByLabelText('Message');
  expect(body.value).toMatch(/^\n\nOn .+, Ann <ann@x\.test> wrote:\n/);
  expect(body.value).toMatch(/wrote:\n> Lunch on Thursday\?\n>\n>> earlier line\n> Ann\n$/);
  // Writing starts above the quote.
  fireEvent.focus(body);
  expect(body.selectionStart).toBe(0);
  fireEvent.change(body, { target: { value: `Yes!${body.value}` } });
  press('Send');
  await waitFor(() => expect(fake.send).toHaveBeenCalledTimes(1));
  const p = fake.send.mock.calls[0][0];
  expect(p.inReplyTo).toEqual({ folder: 'INBOX', uid: 7 });
  expect(p.text).toMatch(/^Yes!\n\nOn .+ wrote:\n> Lunch on Thursday\?/);
});

test('reply: an HTML-only original is quoted as text; an original with no words leaves the reply empty', async () => {
  const { replyText } = await import('../Compose.jsx');
  expect(replyText({ from: [{ name: 'Ann', address: 'ann@x.test' }], date: '', text: '', html: '<p>Hello <b>there</b></p><script>x()</script>' })).toBe('\n\nAnn <ann@x.test> wrote:\n> Hello there\n');
  expect(replyText({ from: [], text: '', html: '' })).toBe('');
  expect(replyText(null)).toBe('');
});

// DAILY_USE_SPEC D8: Send waits, out of sight, behind an Undo.
test('undo send: Undo inside the wait brings the letter back as it was, and nothing is posted', async () => {
  undoSend.ms = 3000;
  fake.send.mockResolvedValue(sent);
  await openNew();
  type('To', 'bob@y.test');
  type('Subject', 'Hi');
  type('Message', 'Hello');
  press('Send');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(fake.send).not.toHaveBeenCalled();
  fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
  await screen.findByRole('dialog');
  expect(screen.getByLabelText('Subject').value).toBe('Hi');
  expect(screen.getByLabelText('Message').value).toBe('Hello');
  await new Promise((r) => setTimeout(r, 3400));
  expect(fake.send).not.toHaveBeenCalled();
  // Sent again, it goes under the same id: the first press used none.
  undoSend.ms = 0;
});

test('undo send: left alone, the letter goes when the wait is over', async () => {
  undoSend.ms = 2500;
  fake.send.mockResolvedValue(sent);
  await openNew();
  type('To', 'bob@y.test');
  type('Message', 'Hello');
  press('Send');
  await screen.findByRole('button', { name: 'Undo' });
  expect(fake.send).not.toHaveBeenCalled();
  await waitFor(() => expect(fake.send).toHaveBeenCalledTimes(1), { timeout: 6000 });
  expect(await screen.findByText('Sent.')).toBeTruthy();
  expect(screen.queryByRole('dialog')).toBeNull();
});

test('undo send: a letter the app is hidden on goes at once, and a refused one comes back with the reason', async () => {
  undoSend.ms = 60_000;
  fake.send.mockResolvedValue({ outcome: 'invalid', code: 'bad_recipient' });
  await openNew();
  type('To', 'bob@y.test');
  type('Message', 'Hello');
  press('Send');
  await screen.findByRole('button', { name: 'Undo' });
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
  try {
    document.dispatchEvent(new Event('visibilitychange'));
    await waitFor(() => expect(fake.send).toHaveBeenCalledTimes(1));
  } finally {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
  }
  await screen.findByRole('dialog');
  expect(screen.getByLabelText('Message').value).toBe('Hello');
  expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
});

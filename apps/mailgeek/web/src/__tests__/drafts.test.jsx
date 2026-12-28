// Drafts in the web app (DRAFTS_SPEC rev 2.1 §11: tests 21, 22, 23, 26, 27,
// named "W21 …" etc.). The real App, Compose, autosave, draft client and local
// store; the network is a fake axios and IndexedDB is a small fake that logs
// every call. Timers are fake for the whole of every test, so the 3 s delay is
// exact and no save can fire late into another test; Testing Library's own
// waiting is told how to move that clock (the `jest` shim below).
import React from 'react';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { fakeIndexedDb } from './fakeIndexedDb.js';

// These tests drive the whole app through a long compose flow: about 4 s each on
// a quiet machine, so the default 5 s leaves no room when the suite runs in
// parallel. The longer limit is for this file only; the suite's default stays.
vi.setConfig({ testTimeout: 15_000 });

const FOLDERS = [
  { path: 'INBOX', name: 'INBOX', specialUse: '\\Inbox' },
  { path: 'Entwürfe', name: 'Entwürfe', specialUse: '\\Drafts' },
];
const MSG = { uid: 7, subject: 'Lunch', from: [{ name: 'Ann', address: 'ann@x.test' }], to: [], cc: [], date: '2026-12-24T10:00:00Z', seen: true, flagged: false, attachments: [], blockedImages: 0, text: 'body' };
const ID = { id: 'clint', address: 'clint@clintgeek.com', name: 'Clint' };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const DRAFT_URL = /^\/drafts\/[0-9a-f-]{36}$/;

const state = { drafts: true };
// The clock in these tests is a fake, and jsdom's history steps ride on it:
// move it a little (well under the 250 ms stop in whenOverlayEntryGone, so a
// pass means the step back itself did the work), then let the events land.
const realTimeout = globalThis.setTimeout;
const settle = async () => {
  for (let i = 0; i < 4; i += 1) {
    await act(async () => { await vi.advanceTimersByTimeAsync(20); await new Promise((r) => realTimeout(r, 20)); });
  }
};
const http = { get: vi.fn(), put: vi.fn(), delete: vi.fn() };
vi.mock('../api.js', () => ({
  api: http,
  getSendSetup: vi.fn(async () => ({ identities: [ID], drafts: state.drafts })),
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
const fake = { send: vi.fn(), draft: vi.fn(), recent: vi.fn(async () => []) };
vi.mock('../sendClient.js', async (orig) => ({ ...(await orig()), createSendClient: () => fake }));

const { Inbox } = await import('../App.jsx');

const saved = () => ({ data: { savedAt: '2026-12-26T12:00:00.000Z', cleaned: true } });
const refused = (status, data) => Object.assign(new Error('refused'), { response: { status, data } });
let idb;

// Testing Library only knows jest's fake timers; this is all it asks of them.
globalThis.jest = { advanceTimersByTime: (ms) => vi.advanceTimersByTime(ms) };

beforeEach(() => {
  vi.useFakeTimers();
  state.drafts = true;
  idb = fakeIndexedDb();
  globalThis.indexedDB = idb;
  for (const fn of [http.get, http.put, http.delete, fake.send, fake.draft]) fn.mockReset();
  http.put.mockImplementation(async () => saved());
  http.delete.mockResolvedValue({ data: { moved: 1 } });
  fake.draft.mockResolvedValue({ identityId: 'clint', viaGmail: false, footer: null, to: [{ name: 'Ann', address: 'ann@x.test' }], cc: [], identities: [ID] });
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  delete globalThis.indexedDB;
});

const type = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = (name) => fireEvent.click(screen.getByRole('button', { name }));
const status = () => screen.queryByLabelText('Draft status')?.textContent || '';
/** Let exactly `ms` pass. */
const wait = async (ms) => {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
};
/** The top-right X of Compose (the footer has a Close button as well). */
const closeCompose = () => fireEvent.click(screen.getByLabelText('Close'));
/** Wait for a confirmation to be gone: until then Compose behind it is hidden from the accessibility tree. */
const gone = (text) => waitFor(() => expect(screen.queryByText(text)).toBeNull());
const hidePage = async () => {
  Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); await Promise.resolve(); });
};
async function openNew() {
  const view = render(<Inbox user={{ id: 'u' }} />);
  fireEvent.click(await screen.findByLabelText('New message'));
  await screen.findByLabelText('Message');
  return view;
}
async function openMessage(folder) {
  render(<Inbox user={{ id: 'u' }} />);
  if (folder) {
    fireEvent.mouseDown(await screen.findByRole('combobox'));
    fireEvent.click(await screen.findByRole('option', { name: new RegExp(folder) }));
    // The folder changes once the menu's history entry is gone (a moment later; the clock here is a fake one).
    await wait(300);
  }
  fireEvent.click(await screen.findByText('Lunch'));
  await screen.findByLabelText('Mark unread');
}

test('W21 an untouched Reply that is closed sends no PUT; edits → one PUT 3 s after the last one; page hidden → PUT now', async () => {
  await openMessage();
  fireEvent.click(await screen.findByLabelText('Reply'));
  await screen.findByLabelText('To');
  await waitFor(() => expect(document.querySelector('[data-chip]')?.title).toBe('ann@x.test')); // filled in by the app: not an edit
  closeCompose();
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(http.put).not.toHaveBeenCalled();
  expect(idb.calls.filter((c) => c[0] === 'put')).toEqual([]);

  fireEvent.click(screen.getByLabelText('New message'));
  await screen.findByLabelText('Message');
  type('To', 'bob@y.test');
  await wait(2000);
  type('Subject', 'Hi');
  type('Message', 'Hello');
  await wait(2999);
  expect(http.put).not.toHaveBeenCalled();
  await wait(1);
  expect(http.put).toHaveBeenCalledTimes(1);
  const [url, body] = http.put.mock.calls[0];
  expect(url).toMatch(DRAFT_URL);
  expect(body).toEqual({ identityId: 'clint', to: [{ name: '', address: 'bob@y.test' }], cc: [], bcc: [], subject: 'Hi', text: 'Hello' });
  expect(status()).toMatch(/^Saved \d/);

  type('Message', 'Hello again');
  await hidePage();
  expect(http.put).toHaveBeenCalledTimes(2);
  expect(http.put.mock.calls[1][0]).toBe(url); // the same draft
  expect(http.put.mock.calls[1][1].text).toBe('Hello again');
});

test('W22 the local copy survives a failed save and is offered on the next start; a confirmed save clears it, and so does 409 draft_closed', async () => {
  http.put.mockImplementation(async () => { throw new Error('offline'); });
  const first = await openNew();
  type('Message', 'keep me');
  await wait(3000);
  expect(http.put).toHaveBeenCalledTimes(1);
  expect(status()).toBe('Not saved — will retry');
  expect(idb.records().map((r) => r.fields.text)).toEqual(['keep me']);
  const draftId = idb.records()[0].draftId;
  expect(draftId).toMatch(UUID);
  first.unmount(); // the tab is closed, or the phone dies

  // the next start
  http.put.mockImplementation(async () => saved());
  render(<Inbox user={{ id: 'u' }} />);
  expect(await screen.findByText('1 unsaved draft from this device')).toBeTruthy();
  press('Open');
  expect((await screen.findByLabelText('Message')).value).toBe('keep me');
  expect(screen.queryByText(/unsaved draft/)).toBeNull(); // offered once
  await wait(3000);
  expect(http.put).toHaveBeenCalledTimes(2);
  expect(http.put.mock.calls[1][0]).toBe(`/drafts/${draftId}`);
  expect(idb.records()).toEqual([]); // the server has it now

  // an edit is kept locally again, until the server says the draft is closed
  http.put.mockImplementation(async () => { throw refused(409, { error: 'draft_closed', reason: 'sent' }); });
  type('Message', 'keep me, edited');
  await act(async () => { await Promise.resolve(); });
  expect(idb.records().map((r) => r.fields.text)).toEqual(['keep me, edited']);
  await wait(3000);
  expect(idb.records()).toEqual([]);
  expect(status()).toBe('Sent');
  type('Message', 'one more edit');
  await wait(10_000);
  expect(http.put).toHaveBeenCalledTimes(3);
  expect(idb.records()).toEqual([]);
});

test('W23 [R4] drafts:false → no status line, no autosave, nothing written to IndexedDB, no Edit action in Drafts, no draftId on a send', async () => {
  state.drafts = false;
  fake.send.mockResolvedValue({ outcome: 'sent', copyPending: false });
  await openMessage('Entwürfe');
  expect(screen.queryByLabelText('Edit draft')).toBeNull();
  expect(screen.getByLabelText('Reply')).toBeTruthy(); // exactly as before drafts existed

  fireEvent.click(screen.getByLabelText('New message'));
  await screen.findByLabelText('Message');
  type('To', 'bob@y.test');
  type('Message', 'Hello');
  fireEvent.change(screen.getByLabelText('Choose files to attach'), { target: { files: [new File(['x'], 'a.txt', { type: 'text/plain' })] } });
  expect(screen.queryByRole('button', { name: 'Discard' })).toBeNull();
  expect(screen.queryByText(/not saved in the draft/)).toBeNull();
  await wait(10_000);
  await hidePage();
  expect(http.put).not.toHaveBeenCalled();
  expect(screen.queryByLabelText('Draft status')).toBeNull();
  press('Send');
  await waitFor(() => expect(fake.send).toHaveBeenCalledTimes(1));
  expect('draftId' in fake.send.mock.calls[0][0]).toBe(false);
  expect(idb.calls).toEqual([]); // IndexedDB was never even opened
  expect(http.get).not.toHaveBeenCalled();
});

test('W26 [N3] with a picked file the status line says files are not saved and closing asks first; with no file, closing does not ask', async () => {
  await openNew();
  type('Message', 'Hello');
  fireEvent.change(screen.getByLabelText('Choose files to attach'), { target: { files: [new File(['x'], 'a.txt', { type: 'text/plain' })] } });
  expect(screen.getByText('Attached files are added when you send. They are not saved in the draft.')).toBeTruthy();
  await wait(3000);
  expect(status()).toMatch(/^Saved \d.* · attached files not saved$/);
  expect(http.put.mock.calls[0][1].attachments).toBeUndefined(); // a draft never carries file bytes

  closeCompose();
  expect(await screen.findByText('Close without the attached files?')).toBeTruthy();
  expect(screen.getByText(/Attached files aren’t saved in the draft/)).toBeTruthy();
  press('Keep writing');
  await gone('Close without the attached files?');
  expect(screen.getByLabelText('Message').value).toBe('Hello');
  closeCompose();
  await screen.findByText('Close without the attached files?');
  press('Close anyway');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

  // no picked file: no question
  fireEvent.click(screen.getByLabelText('New message'));
  await screen.findByLabelText('Message');
  type('Message', 'No files here');
  closeCompose();
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(screen.queryByText('Close without the attached files?')).toBeNull();
  expect(http.put).toHaveBeenCalledTimes(2); // closing saved it at once
  expect(http.put.mock.calls[1][1].text).toBe('No files here');
});

test('W27 [N4] a 413 → exactly one PUT and no retry (not on a timer, not when the page hides), the local copy kept, Send still on; the next edit sends one new PUT', async () => {
  http.put.mockImplementation(async () => { throw refused(413, { error: 'too_large' }); });
  await openNew();
  type('To', 'bob@y.test');
  type('Message', 'a very long message');
  await wait(3000);
  expect(http.put).toHaveBeenCalledTimes(1);
  expect(status()).toBe('Too long to save to the server · kept on this device');
  await wait(60_000);
  await hidePage();
  expect(http.put).toHaveBeenCalledTimes(1);
  expect(idb.records().map((r) => r.fields.text)).toEqual(['a very long message']);
  expect(screen.getByRole('button', { name: 'Send' }).disabled).toBe(false);

  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  type('Message', 'a very long message, edited');
  await wait(3000);
  expect(http.put).toHaveBeenCalledTimes(2);
  await wait(60_000);
  expect(http.put).toHaveBeenCalledTimes(2);
});

// ── the rest of the web side ─────────────────────────────────────────────

test('Edit in Drafts: the message opens in Compose from /api/drafts/open; Send names the draft and the reply target, and saving stops', async () => {
  const draftId = '11111111-1111-4111-8111-0000000000aa';
  http.get.mockResolvedValue({ data: {
    draftId, identityId: 'clint', to: [{ name: 'Bob', address: 'bob@y.test' }], cc: [], bcc: [{ name: '', address: 'eve@v.test' }],
    subject: 'Re: Lunch', text: 'Half written', html: null, inReplyTo: { folder: 'Archiv', uid: 12 }, replyGone: false,
    attachments: [{ filename: 'menu.pdf', size: 9 }], closed: null,
  } });
  fake.send.mockResolvedValue({ outcome: 'sent', copyPending: false });
  await openMessage('Entwürfe');
  expect(screen.queryByLabelText('Reply')).toBeNull();
  expect(screen.queryByLabelText('Forward')).toBeNull();
  fireEvent.click(screen.getByLabelText('Edit draft'));
  expect((await screen.findByLabelText('Message')).value).toBe('Half written');
  expect(http.get).toHaveBeenCalledWith('/drafts/open', { params: { folder: 'Entwürfe', uid: 7 } });
  // A draft's recipients open as chips (READING_SPEC R3): Bob on the To line, eve on Bcc.
  expect([...document.querySelectorAll('[data-chip]')].map((c) => [c.textContent, c.title])).toEqual([['Bob', 'bob@y.test'], ['eve@v.test', 'eve@v.test']]);
  expect(screen.getByLabelText('To').value).toBe('');
  expect(screen.getByLabelText('Bcc')).toBeInTheDocument();
  expect(screen.getByText('Saved in the draft: menu.pdf')).toBeTruthy();
  expect(fake.draft).not.toHaveBeenCalled();

  type('Message', 'Finished');
  await act(async () => { await Promise.resolve(); });
  expect(idb.records()).toHaveLength(1);
  press('Send');
  await waitFor(() => expect(fake.send).toHaveBeenCalledTimes(1));
  expect(fake.send.mock.calls[0][0]).toMatchObject({ draftId, inReplyTo: { folder: 'Archiv', uid: 12 }, text: 'Finished', bcc: [{ name: '', address: 'eve@v.test' }] });
  expect(fake.send.mock.calls[0][0].clientId).not.toBe(draftId);
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  await waitFor(() => expect(idb.records()).toEqual([])); // sent: the local copy goes
  await wait(10_000);
  expect(http.put).not.toHaveBeenCalled(); // Send was pressed before the 3 s were up, and nothing is saved after it
});

test('a draft from another mail client: an untouched Send names its UID and Message-ID; a reply whose original is gone says so', async () => {
  http.get.mockResolvedValue({ data: {
    draftId: '11111111-1111-4111-8111-0000000000bb', replaces: 7, replacesMessageId: '<foreign@phone.test>', identityId: 'nobody-here',
    to: [{ name: '', address: 'bob@y.test' }], cc: [], bcc: [], subject: 'From the phone', text: '', html: '<p>Typed <b>elsewhere</b></p>',
    inReplyTo: null, replyGone: true, attachments: [], closed: 'sent',
  } });
  fake.send.mockResolvedValue({ outcome: 'sent', copyPending: false });
  await openMessage('Entwürfe');
  fireEvent.click(screen.getByLabelText('Edit draft'));
  expect((await screen.findByLabelText('Message')).value).toBe('Typed elsewhere');
  expect(screen.getByText('The message you were replying to is gone, so this will not be threaded.')).toBeTruthy();
  expect(screen.getByText(/may already have been sent/)).toBeTruthy();
  press('Send');
  await waitFor(() => expect(fake.send).toHaveBeenCalledTimes(1));
  const p = fake.send.mock.calls[0][0];
  expect(p).toMatchObject({ identityId: 'clint', draftId: '11111111-1111-4111-8111-0000000000bb', replaces: 7, replacesMessageId: '<foreign@phone.test>' });
  expect(p.inReplyTo).toBeUndefined();
});

test('W30 [F3] an edited draft from another mail client: the save names its UID and its Message-ID, and so does the local copy', async () => {
  http.get.mockResolvedValue({ data: {
    draftId: '11111111-1111-4111-8111-0000000000cc', replaces: 7, replacesMessageId: '<foreign@phone.test>', identityId: 'clint',
    to: [{ name: '', address: 'bob@y.test' }], cc: [], bcc: [], subject: 'From the phone', text: 'typed elsewhere',
    inReplyTo: null, replyGone: false, attachments: [], closed: null,
  } });
  await openMessage('Entwürfe');
  fireEvent.click(screen.getByLabelText('Edit draft'));
  await screen.findByLabelText('Message');
  type('Message', 'typed elsewhere, edited here');
  await waitFor(() => expect(idb.records()[0]?.fields).toMatchObject({ replaces: 7, replacesMessageId: '<foreign@phone.test>' }));
  await wait(3000);
  expect(http.put).toHaveBeenCalledTimes(1);
  expect(http.put.mock.calls[0][0]).toBe('/drafts/11111111-1111-4111-8111-0000000000cc');
  expect(http.put.mock.calls[0][1]).toMatchObject({ replaces: 7, replacesMessageId: '<foreign@phone.test>', text: 'typed elsewhere, edited here' });
});

test('Discard asks first, then DELETEs the draft and closes; an untouched new message is closed without a server call', async () => {
  await openNew();
  press('Discard');
  await screen.findByText('Discard this draft?');
  press('Discard draft');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(http.delete).not.toHaveBeenCalled();

  fireEvent.click(screen.getByLabelText('New message'));
  await screen.findByLabelText('Message');
  type('Message', 'throw me away');
  press('Discard');
  await screen.findByText('Discard this draft?');
  press('Keep writing');
  await gone('Discard this draft?');
  expect(http.delete).not.toHaveBeenCalled();
  http.delete.mockRejectedValueOnce(refused(409, { error: 'no_move' }));
  press('Discard');
  press('Discard draft');
  expect(await screen.findByText(/Could not discard the draft/)).toBeTruthy();
  await gone('Discard this draft?');
  expect(screen.getByLabelText('Message').value).toBe('throw me away');
  press('Discard');
  press('Discard draft');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(http.delete).toHaveBeenCalledTimes(2);
  expect(http.delete.mock.calls[1][0]).toMatch(DRAFT_URL);
  await waitFor(() => expect(idb.records()).toEqual([]));
  await wait(10_000);
  expect(http.put).not.toHaveBeenCalled(); // discarded before the 3 s were up: never saved
}, 30000);

test('a send that fails with nothing sent lets saving carry on under the same draftId; "Edit as a new message" starts a new draft', async () => {
  fake.send
    .mockResolvedValueOnce({ outcome: 'invalid', code: 'bad_recipient' })
    .mockResolvedValueOnce({ outcome: 'uncertain' })
    .mockResolvedValueOnce({ outcome: 'sent', copyPending: false });
  await openNew();
  type('To', 'not-an-address');
  press('Send');
  await screen.findByText('One of the addresses is not a valid email address.');
  type('To', 'bob@y.test');
  await wait(3000);
  expect(http.put).toHaveBeenCalledTimes(1);
  const firstDraft = http.put.mock.calls[0][0];

  press('Send');
  await screen.findByText(/may have been sent/);
  expect(fake.send.mock.calls[1][0].draftId).toBe(firstDraft.slice('/drafts/'.length));
  press('Edit as a new message');
  type('Message', 'second try');
  await wait(3000);
  expect(http.put).toHaveBeenCalledTimes(2);
  expect(http.put.mock.calls[1][0]).toMatch(DRAFT_URL);
  expect(http.put.mock.calls[1][0]).not.toBe(firstDraft);
  press('Send');
  await waitFor(() => expect(fake.send).toHaveBeenCalledTimes(3));
  const [, second, third] = fake.send.mock.calls.map((c) => c[0]);
  expect(third.draftId).not.toBe(second.draftId);
  expect(third.clientId).not.toBe(second.clientId);
});

// F11: these texts exist nowhere but on this device, so one tap must not remove them.
test('the unsaved-drafts banner asks before discarding, names how many, and Keep leaves them all', async () => {
  const { createLocalDrafts } = await import('../localDrafts.js');
  const local = createLocalDrafts();
  for (const n of [1, 2, 3]) {
    await local.put({ draftId: `11111111-1111-4111-8111-00000000000${n}`, fields: { identityId: 'clint', to: '', cc: '', bcc: '', subject: `Note ${n}`, text: `text ${n}` } });
  }
  expect(idb.records()).toHaveLength(3);
  render(<Inbox user={{ id: 'u' }} />);
  expect(await screen.findByText('3 unsaved drafts from this device')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Discard' })).toBeNull();
  press('Discard all');
  // One tap removed nothing.
  expect(await screen.findByText('Discard 3 unsaved drafts?')).toBeTruthy();
  expect(idb.records()).toHaveLength(3);
  press('Keep');
  await gone('Discard 3 unsaved drafts?');
  expect(idb.records()).toHaveLength(3);
  expect(screen.getByText('3 unsaved drafts from this device')).toBeTruthy();
  // Asked again, and answered yes: now they go.
  press('Discard all');
  press('Discard 3 drafts');
  await waitFor(() => expect(idb.records()).toEqual([]));
  await gone('3 unsaved drafts from this device');
});

test('a single unsaved draft: Discard asks too', async () => {
  const { createLocalDrafts } = await import('../localDrafts.js');
  await createLocalDrafts().put({ draftId: '11111111-1111-4111-8111-000000000009', fields: { identityId: 'clint', to: '', cc: '', bcc: '', subject: 'Only', text: 'one' } });
  render(<Inbox user={{ id: 'u' }} />);
  await screen.findByText('1 unsaved draft from this device');
  press('Discard');
  expect(await screen.findByText('Discard this unsaved draft?')).toBeTruthy();
  expect(idb.records()).toHaveLength(1);
  press('Discard draft');
  await waitFor(() => expect(idb.records()).toEqual([]));
});

// ── A draft opened from Drafts, then closed: one step back, no entry left dead (Gemmy #5245) ──
const DRAFT = { draftId: '11111111-1111-4111-8111-0000000000aa', identityId: 'clint', to: [{ name: 'Bob', address: 'bob@y.test' }], cc: [], bcc: [], subject: 'Re: Lunch', text: 'Half written', html: null, inReplyTo: null, replyGone: false, attachments: [], closed: null };
const nav = () => window.history.state?.mailgeek;
async function editDraft() {
  http.get.mockResolvedValue({ data: DRAFT });
  await openMessage('Entwürfe');
  await settle();
  expect(nav()).toMatchObject({ folder: 'Entwürfe', uid: 7, depth: 1 });
  fireEvent.click(screen.getByLabelText('Edit draft'));
  expect((await screen.findByLabelText('Message')).value).toBe('Half written');
  await settle();
  expect(window.history.state.__geekBack).toHaveLength(1);
}
/** On the Drafts list, on the list's own entry: not on the letter's old one with nothing open. */
async function expectOnList() {
  await waitFor(() => expect(screen.queryByLabelText('Message')).toBeNull());
  await settle();
  expect(screen.queryByLabelText('Edit draft')).toBeNull();
  expect(nav()).toEqual({ folder: 'Entwürfe', uid: null, selecting: false, searching: false, depth: 0 });
  expect(window.history.state.__geekBack || []).toEqual([]);
}

test('an edited draft closed with the button: the compose and the letter under it both go, and the list is on its own entry', async () => {
  await editDraft();
  type('Message', 'More written');
  closeCompose();
  await expectOnList();
  // Forward is the letter's entry, not a dead one that shows nothing.
  window.history.forward();
  await settle();
  expect(nav()).toMatchObject({ uid: 7, depth: 1 });
  expect(await screen.findByLabelText('Edit draft')).toBeTruthy();
});

test('an edited draft that is sent: the same single step back to the list', async () => {
  fake.send.mockResolvedValue({ outcome: 'sent', copyPending: false });
  await editDraft();
  type('Message', 'Finished');
  press('Send');
  await waitFor(() => expect(fake.send).toHaveBeenCalledTimes(1));
  await expectOnList();
});

test('an edited draft closed with Back: the same, and Back is not swallowed or doubled', async () => {
  await editDraft();
  type('Message', 'More written');
  window.history.back();
  await expectOnList();
});

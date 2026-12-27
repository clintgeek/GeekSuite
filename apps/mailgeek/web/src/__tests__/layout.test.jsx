// Portrait stacks the two panes, landscape keeps them side by side, a phone
// shows one at a time (Chef #4890). JSDOM has no layout, so these check which
// layout is chosen and that turning the screen keeps what is on it; the look
// itself is checked in a browser. The API module is mocked.
import React from 'react';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { layoutFor, isShort, STACK_MIN_WIDTH } from '../layout.js';

const msg = (uid, subject) => ({ uid, subject, from: [{ name: 'Ann', address: 'ann@x' }], to: [], cc: [], date: '2026-12-24T10:00:00Z', seen: true, flagged: false, attachments: [], blockedImages: 0, text: `body of ${subject}` });
const INBOX = [msg(1, 'First'), msg(2, 'Second'), msg(3, 'Third'), { ...msg(4, 'Letter'), html: '<p>hello</p>' }];

vi.mock('../api.js', () => ({
  api: {}, getSendSetup: vi.fn(async () => { throw Object.assign(new Error('off'), { response: { status: 503 } }); }),
  listFolders: vi.fn(async () => [{ path: 'INBOX', name: 'INBOX', specialUse: '\\Inbox' }]),
  listMessages: vi.fn(async () => ({ total: INBOX.length, messages: INBOX })),
  getMessage: vi.fn(async (folder, uid) => ({ ...INBOX.find((m) => m.uid === uid), folder })),
  setSeen: vi.fn(async () => {}), setFlagged: vi.fn(async () => {}),
  moveMessage: vi.fn(async () => ({ ok: true })), notJunk: vi.fn(async () => ({ ok: true })),
  bulkAction: vi.fn(async (folder, uids) => ({ done: uids, failed: [] })),
  searchMessages: vi.fn(),
  getPushKey: vi.fn(), listPushDevices: vi.fn(async () => []), addPushDevice: vi.fn(), removePushDevice: vi.fn(), sendTestPush: vi.fn(),
}));
vi.mock('@geeksuite/auth', () => ({
  SecondFactorGate: ({ children }) => children,
  getMe: vi.fn(), loginRedirect: vi.fn(), startRefreshTimer: vi.fn(), stopRefreshTimer: vi.fn(),
  setupAxiosInterceptors: vi.fn(),
}));

const { Inbox } = await import('../App.jsx');

const panes = () => document.querySelector('[data-layout]');
const reading = (subject) => screen.queryByText(`body of ${subject}`);
const mark = (subject) => screen.getByRole('checkbox', { name: new RegExp(`, ${subject}$`) });
async function start() {
  render(<Inbox user={{ id: 'u' }} />);
  await screen.findByText('First');
}
async function openIt(subject) {
  fireEvent.click(screen.getByText(subject));
  await screen.findByText(`body of ${subject}`);
}
function turnTo(width, height) {
  act(() => {
    globalThis.setViewportSize(width, height);
    window.dispatchEvent(new Event('resize'));
  });
}
async function back() {
  window.history.back();
  await new Promise((r) => setTimeout(r, 20));
}

beforeEach(() => window.history.replaceState(null, '', '/'));

describe('which layout a screen gets', () => {
  it.each([
    [390, 844, 'phone'], // phone upright
    [844, 390, 'phone'], // phone on its side: still one pane
    [932, 430, 'phone'], // a big phone on its side: wide enough, too short (Gemmy #4922)
    [1024, 499, 'phone'],
    [1024, 768, 'side'], // the shortest landscape tablet
    [STACK_MIN_WIDTH - 1, 1000, 'phone'],
    [STACK_MIN_WIDTH, 1000, 'stacked'],
    [800, 1280, 'stacked'], // tablet upright
    [1024, 1366, 'stacked'],
    [1280, 800, 'side'], // tablet on its side
    [1280, 768, 'side'], // desktop
  ])('%i×%i is %s', (width, height, want) => {
    expect(layoutFor({ width, height })).toBe(want);
  });
});

// Gemmy #4895: the frame's screen-height guess overflows a short pane, which
// scrolls the pane and the frame at once. H3: that was true on the phone and
// side by side too, so every layout sizes the frame to its pane.
describe('which screens are too short for a bar at the foot', () => {
  it.each([
    [390, 844, false], // phone upright
    [844, 390, true], // phone on its side
    [932, 430, true], // a big phone on its side
    [1024, 499, true],
    [1024, 768, false],
    [800, 1280, false],
  ])('%i×%i: %s', (width, height, want) => {
    expect(isShort({ width, height })).toBe(want);
  });
});

describe('an HTML letter', () => {
  let restore;
  beforeEach(() => {
    const was = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight');
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get() { return 500; } });
    // jsdom keeps clientHeight on Element.prototype, so usually there is nothing to put back.
    restore = () => (was ? Object.defineProperty(HTMLElement.prototype, 'clientHeight', was) : delete HTMLElement.prototype.clientHeight);
  });
  afterEach(() => restore());

  it.each([
    ['a phone', 390, 844],
    ['a phone on its side', 844, 390],
    ['a tablet held upright', 800, 1280],
    ['a desktop', 1280, 800],
  ])('gets a frame sized to its pane on %s', async (label, width, height) => {
    globalThis.setViewportSize(width, height);
    await start();
    fireEvent.click(screen.getByText('Letter'));
    expect(await screen.findByTitle('Message')).toHaveStyle({ height: '452px' });
  });

  it('keeps that frame, and its size, when the screen is turned', async () => {
    globalThis.setViewportSize(800, 1280);
    await start();
    fireEvent.click(screen.getByText('Letter'));
    const frame = await screen.findByTitle('Message');
    turnTo(1280, 800);
    expect(screen.getByTitle('Message')).toBe(frame);
    expect(frame).toHaveStyle({ height: '452px' });
  });
});

describe('a tablet held upright', () => {
  beforeEach(() => globalThis.setViewportSize(800, 1280));

  it('gives the list the whole screen, then the letter below the list (F26)', async () => {
    await start();
    expect(panes()).toHaveAttribute('data-layout', 'stacked');
    // No placeholder taking 60% of the screen: one pane until a letter is open.
    expect(screen.queryByText('Pick a message.')).toBeNull();
    expect(panes().children).toHaveLength(1);
    await openIt('Second');
    expect(screen.getByText('Third')).toBeInTheDocument();
    expect(screen.queryByText('Pick a message.')).toBeNull();
    expect(panes().children).toHaveLength(2);
  });

  it('Back clears a selection first, then closes the letter, as side by side does', async () => {
    await start();
    await openIt('Second');
    fireEvent.click(mark('Third'));
    expect(screen.getByRole('status')).toHaveTextContent('1 selected');
    await back();
    await waitFor(() => expect(screen.queryByRole('status')).toBeNull());
    expect(reading('Second')).not.toBeNull();
    await back();
    await waitFor(() => expect(reading('Second')).toBeNull());
    expect(panes().children).toHaveLength(1);
  });

  it('turning it keeps the letter, the selection and the list itself (so its scroll place)', async () => {
    await start();
    await openIt('Second');
    fireEvent.click(mark('Third'));
    const list = screen.getByText('First').closest('ul');
    turnTo(1280, 800);
    expect(panes()).toHaveAttribute('data-layout', 'side');
    expect(screen.getByText('First').closest('ul')).toBe(list);
    expect(reading('Second')).not.toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent('1 selected');
    turnTo(800, 1280);
    expect(panes()).toHaveAttribute('data-layout', 'stacked');
    expect(screen.getByText('First').closest('ul')).toBe(list);
    expect(reading('Second')).not.toBeNull();
  });
});

describe('a phone held upright', () => {
  beforeEach(() => globalThis.setViewportSize(390, 844));

  it('is unchanged: one pane at a time', async () => {
    await start();
    expect(panes()).toBeNull();
    await openIt('Second');
    expect(screen.queryByText('Third')).toBeNull();
  });

  it('turning a phone on its side keeps one pane', async () => {
    await start();
    turnTo(844, 390);
    expect(panes()).toBeNull();
  });
});

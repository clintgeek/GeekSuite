// Portrait stacks the two panes, landscape keeps them side by side, a phone
// shows one at a time (Chef #4890). JSDOM has no layout, so these check which
// layout is chosen and that turning the screen keeps what is on it; the look
// itself is checked in a browser. The API module is mocked.
import React from 'react';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { layoutFor, STACK_MIN_WIDTH } from '../layout.js';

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

describe('a tablet held upright', () => {
  beforeEach(() => globalThis.setViewportSize(800, 1280));

  // Gemmy #4895: the frame's screen-height guess overflows the short pane
  // under the list, which scrolls the pane and the frame at once.
  describe('an HTML letter', () => {
    let restore;
    beforeEach(() => {
      const was = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight');
      Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get() { return 500; } });
      // jsdom keeps clientHeight on Element.prototype, so usually there is nothing to put back.
      restore = () => (was ? Object.defineProperty(HTMLElement.prototype, 'clientHeight', was) : delete HTMLElement.prototype.clientHeight);
    });
    afterEach(() => restore());

    it('gets a frame sized to the pane under the list, and the screen guess back when turned', async () => {
      await start();
      fireEvent.click(screen.getByText('Letter'));
      const frame = await screen.findByTitle('Message');
      expect(frame).toHaveStyle({ height: '452px' });
      turnTo(1280, 800);
      await waitFor(() => expect(screen.getByTitle('Message')).not.toHaveStyle({ height: '452px' }));
      expect(screen.getByTitle('Message')).toBe(frame);
    });
  });

  it('shows the list above an empty desk, then the letter below the list', async () => {
    await start();
    expect(panes()).toHaveAttribute('data-layout', 'stacked');
    expect(screen.getByText('Pick a message.')).toBeInTheDocument();
    await openIt('Second');
    expect(screen.getByText('Third')).toBeInTheDocument();
    expect(screen.queryByText('Pick a message.')).toBeNull();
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
    expect(screen.getByText('Pick a message.')).toBeInTheDocument();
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

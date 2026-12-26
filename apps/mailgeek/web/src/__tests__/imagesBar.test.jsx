// The hidden-images bar (INBOX_SPEC §4.2 item 3): what it says, when it
// shows, and that Show / Always refetch the open message with images.
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const HTML_BLOCKED = '<!doctype html><p>blocked</p>';
const HTML_LOADED = '<!doctype html><p>loaded</p>';
const base = { uid: 1, subject: 'Newsletter', from: [{ name: 'News', address: 'News@Example.test' }], to: [], cc: [], date: '2026-12-24T10:00:00Z', seen: true, flagged: false, attachments: [], text: '', blockedImages: 2 };
let canAlways = true;

vi.mock('../api.js', () => ({
  api: {}, getSendSetup: vi.fn(async () => { throw Object.assign(new Error('off'), { response: { status: 503 } }); }),
  listFolders: vi.fn(async () => [{ path: 'INBOX', name: 'INBOX', specialUse: '\\Inbox' }]),
  listMessages: vi.fn(async () => ({ total: 1, messages: [base] })),
  getMessage: vi.fn(async (folder, uid, opts) => (opts?.images
    ? { ...base, folder, html: HTML_LOADED, remoteImages: 2, remoteImagesLoaded: true, canAlwaysLoadImages: canAlways }
    : { ...base, folder, html: HTML_BLOCKED, remoteImages: 2, remoteImagesLoaded: false, canAlwaysLoadImages: canAlways })),
  addImageSender: vi.fn(async (address) => ({ address: address.toLowerCase() })),
  setSeen: vi.fn(async () => {}), setFlagged: vi.fn(async () => {}), moveMessage: vi.fn(), notJunk: vi.fn(), searchMessages: vi.fn(),
  getPushKey: vi.fn(), listPushDevices: vi.fn(async () => []), addPushDevice: vi.fn(), removePushDevice: vi.fn(), sendTestPush: vi.fn(),
}));
vi.mock('@geeksuite/auth', () => ({
  SecondFactorGate: ({ children }) => children,
  getMe: vi.fn(), loginRedirect: vi.fn(), startRefreshTimer: vi.fn(), stopRefreshTimer: vi.fn(),
  setupAxiosInterceptors: vi.fn(),
}));

const api = await import('../api.js');
const { Inbox, MessageReader } = await import('../App.jsx');
const { default: ImagesBar } = await import('../ImagesBar.jsx');

const frame = () => document.querySelector('iframe[title="Message"]');

async function openIt() {
  render(<Inbox user={{ id: 'u' }} />);
  fireEvent.click(await screen.findByText('Newsletter'));
  await screen.findByText('2 images hidden');
}

beforeEach(() => { vi.clearAllMocks(); canAlways = true; });

it('says how many images are hidden, with Show and Always for the sender, each 44px tall', () => {
  render(<ImagesBar count={1} sender="news@example.test" canAlways onShow={() => {}} onAlways={() => {}} />);
  expect(screen.getByText('1 image hidden')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Show images' })).toHaveStyle({ minHeight: '44px' });
  const always = screen.getByRole('button', { name: 'Always show images from news@example.test' });
  expect(always).toHaveStyle({ minHeight: '44px' });
  expect(always).toHaveTextContent('Always for news@example.test');
});

// M3: the bar was three lines tall on a phone.
it('is one line that never wraps, and the phone shows only the short words', () => {
  render(<ImagesBar count={2} sender="a-very-long-sender-name@a-very-long-domain.example.test" canAlways onShow={() => {}} onAlways={() => {}} />);
  const bar = screen.getByRole('region', { name: 'Hidden images' });
  expect(bar).not.toHaveStyle({ flexWrap: 'wrap' });
  for (const row of bar.children) expect(row).not.toHaveStyle({ flexWrap: 'wrap' });
  // The words a phone leaves out are hidden at the base (phone) width; the names stay whole.
  // (JSDOM does not weigh media queries, so the mark is checked here and the look in a browser.)
  const hides = (el) => el.hasAttribute('data-wide-only');
  const show = screen.getByRole('button', { name: 'Show images' });
  const always = screen.getByRole('button', { name: /^Always show images from a-very-long/ });
  expect(hides([...show.querySelectorAll('span')].find((n) => /images/.test(n.textContent)))).toBe(true);
  expect(hides([...always.querySelectorAll('span')].find((n) => /^ for /.test(n.textContent)))).toBe(true);
});

it('draws nothing when no image is hidden, and no Always when the server cannot keep the list', () => {
  const { container, rerender } = render(<ImagesBar count={0} sender="a@b" canAlways onShow={() => {}} onAlways={() => {}} />);
  expect(container).toBeEmptyDOMElement();
  rerender(<ImagesBar count={2} sender="a@b" canAlways={false} onShow={() => {}} onAlways={() => {}} />);
  expect(screen.getByRole('button', { name: 'Show images' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Always/ })).toBeNull();
});

it('the reader hides the bar once the images are loaded', () => {
  render(<MessageReader message={{ ...base, html: HTML_LOADED, remoteImages: 2, remoteImagesLoaded: true }} loading={false} error="" />);
  expect(screen.queryByText(/hidden/)).toBeNull();
});

it('the reader leaves the bar off when the letter\'s own pictures are showing (Chef #4800)', () => {
  render(<MessageReader message={{ ...base, html: HTML_BLOCKED, remoteImages: 10, remoteImagesLoaded: false, inlineImages: 5, canAlwaysLoadImages: true }} loading={false} error="" onShowImages={() => {}} onAlwaysImages={() => {}} />);
  expect(screen.queryByRole('region', { name: 'Hidden images' })).toBeNull();
  expect(screen.queryByText(/hidden/)).toBeNull();
});

it('the bar still shows when no pictures of the letter\'s own loaded', () => {
  render(<MessageReader message={{ ...base, html: HTML_BLOCKED, remoteImages: 10, remoteImagesLoaded: false, inlineImages: 0 }} loading={false} error="" onShowImages={() => {}} />);
  expect(screen.getByRole('region', { name: 'Hidden images' })).toBeInTheDocument();
});

it('Show images refetches the message with images and the bar goes away', async () => {
  await openIt();
  expect(frame().getAttribute('srcdoc')).toBe(HTML_BLOCKED);
  fireEvent.click(screen.getByRole('button', { name: 'Show images' }));
  await waitFor(() => expect(api.getMessage).toHaveBeenLastCalledWith('INBOX', 1, { images: true }));
  await waitFor(() => expect(frame().getAttribute('srcdoc')).toBe(HTML_LOADED));
  expect(screen.queryByText('2 images hidden')).toBeNull();
  expect(api.addImageSender).not.toHaveBeenCalled();
});

it('Always stores the sender, then shows the images', async () => {
  await openIt();
  fireEvent.click(screen.getByRole('button', { name: 'Always show images from News@Example.test' }));
  await waitFor(() => expect(api.addImageSender).toHaveBeenCalledWith('News@Example.test'));
  await waitFor(() => expect(frame().getAttribute('srcdoc')).toBe(HTML_LOADED));
  expect(api.getMessage).toHaveBeenLastCalledWith('INBOX', 1, { images: true });
});

it('a failed Always says so and leaves the images hidden', async () => {
  api.addImageSender.mockRejectedValueOnce(Object.assign(new Error('x'), { response: { status: 503 } }));
  await openIt();
  fireEvent.click(screen.getByRole('button', { name: /Always show images/ }));
  expect(await screen.findByText('Could not remember this sender. Try again.')).toBeInTheDocument();
  expect(frame().getAttribute('srcdoc')).toBe(HTML_BLOCKED);
});

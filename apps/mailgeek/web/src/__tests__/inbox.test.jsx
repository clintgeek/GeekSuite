import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import MessageBody, { IFRAME_SANDBOX, MIN_SCALE, fitScale, letterHeight } from '../MessageBody.jsx';
import { MessageListView, MessageReader, SearchBox } from '../App.jsx';
import { NotificationsView } from '../Notifications.jsx';
import { pushSupport, deviceLabel, urlBase64ToUint8Array } from '../pushHelpers.js';
import { senderName, shortDate, addressLine, parseMessageLink } from '../format.js';

vi.mock('@geeksuite/auth', () => ({
  SecondFactorGate: ({ children }) => children,
  getMe: vi.fn(), loginRedirect: vi.fn(), startRefreshTimer: vi.fn(), stopRefreshTimer: vi.fn(),
  setupAxiosInterceptors: vi.fn(),
}));

describe('MessageBody', () => {
  // jsdom lays nothing out, so the letter's document is stood in for.
  const letterDoc = (tall, { wide = false } = {}) => ({
    documentElement: { getBoundingClientRect: () => ({ height: tall }), scrollWidth: wide ? 900 : 300, clientWidth: 300 },
  });
  const loaded = (frame, doc) => {
    Object.defineProperty(frame, 'contentDocument', { configurable: true, get: () => doc });
    fireEvent.load(frame);
  };
  it('makes the frame as tall as its letter, so the reader scrolls and the frame does not', () => {
    const { container } = render(<MessageBody html="<!doctype html><p>hi</p>" height={500} />);
    const frame = container.querySelector('iframe');
    expect(getComputedStyle(frame).height).toBe('500px');
    loaded(frame, letterDoc(1234.2));
    expect(getComputedStyle(frame).height).toBe('1235px');
    expect(frame.hasAttribute('data-fitted')).toBe(true);
  });
  it('leaves room for a sideways scrollbar under a letter wider than the frame', () => {
    expect(letterHeight(letterDoc(100, { wide: true }))).toBeGreaterThan(100);
    expect(letterHeight(letterDoc(100))).toBe(100);
  });
  it('keeps the height it was given when the letter cannot be measured', () => {
    const { container } = render(<MessageBody html="<!doctype html><p>hi</p>" height={500} />);
    const frame = container.querySelector('iframe');
    Object.defineProperty(frame, 'contentDocument', { configurable: true, get: () => { throw new Error('blocked'); } });
    fireEvent.load(frame);
    expect(getComputedStyle(frame).height).toBe('500px');
    loaded(frame, letterDoc(0));
    expect(getComputedStyle(frame).height).toBe('500px');
  });
  it('does not keep one letter\'s height for the next', () => {
    const { container, rerender } = render(<MessageBody html="<!doctype html><p>one</p>" height={500} />);
    loaded(container.querySelector('iframe'), letterDoc(900));
    rerender(<MessageBody html="<!doctype html><p>two</p>" height={500} />);
    expect(getComputedStyle(container.querySelector('iframe')).height).toBe('500px');
  });

  // READING_SPEC R6: a letter wider than its room is drawn smaller, whole.
  const roomOf = (container, px) => {
    const box = container.querySelector('[data-letter-box]');
    Object.defineProperty(box, 'clientWidth', { configurable: true, get: () => px });
    return box;
  };
  const wideDoc = (tall, wide, room) => ({
    documentElement: { getBoundingClientRect: () => ({ height: tall }), scrollWidth: wide, clientWidth: room },
  });
  it('draws a letter wider than its room smaller, at the width it asked for', () => {
    const { container } = render(<MessageBody html="<!doctype html><p>wide</p>" height={500} />);
    const box = roomOf(container, 300);
    const frame = container.querySelector('iframe');
    // 588 across and its own 12px edge again on the right: 600.
    loaded(frame, wideDoc(1000, 588, 300));
    expect(getComputedStyle(frame).width).toBe('600px');
    expect(getComputedStyle(frame).transform).toBe('scale(0.5)');
    expect(box.getAttribute('data-scale')).toBe('0.500');
    // The box is as tall as what is drawn (plus its two hairlines), and does not scroll.
    expect(getComputedStyle(box).height).toBe('511px');
    expect(getComputedStyle(box).overflowX).toBe('hidden');
  });
  it('leaves a letter that fits exactly as it was', () => {
    const { container } = render(<MessageBody html="<!doctype html><p>fits</p>" height={500} />);
    const box = roomOf(container, 300);
    const frame = container.querySelector('iframe');
    loaded(frame, wideDoc(800, 300, 300));
    expect(getComputedStyle(frame).width).toBe('100%');
    expect(getComputedStyle(frame).transform).toBe('');
    expect(box.hasAttribute('data-scale')).toBe(false);
  });
  it('stops shrinking at the floor and scrolls sideways for the rest', () => {
    expect(fitScale(600, 300)).toBe(0.5);
    expect(fitScale(300, 300)).toBe(1);
    expect(fitScale(200, 300)).toBe(1); // never drawn larger
    expect(fitScale(0, 300)).toBe(1);
    expect(fitScale(600, 0)).toBe(1);
    expect(fitScale(3000, 300)).toBe(MIN_SCALE);
    const { container } = render(<MessageBody html="<!doctype html><p>huge</p>" height={500} />);
    const box = roomOf(container, 300);
    loaded(container.querySelector('iframe'), wideDoc(1000, 3000, 300));
    expect(getComputedStyle(box).overflowX).toBe('auto');
  });
  it('does not keep one letter\'s width for the next', () => {
    const { container, rerender } = render(<MessageBody html="<!doctype html><p>one</p>" height={500} />);
    roomOf(container, 300);
    loaded(container.querySelector('iframe'), wideDoc(1000, 600, 300));
    rerender(<MessageBody html="<!doctype html><p>two</p>" height={500} />);
    expect(getComputedStyle(container.querySelector('iframe')).transform).toBe('');
  });
  it('opens an HTML letter over the whole screen and closes it again', async () => {
    const msg = { uid: 7, folder: 'INBOX', subject: 'Wide one', from: [{ name: 'A', address: 'a@x' }], to: [], cc: [], date: null, html: '<!doctype html><p>hi</p>', text: '', attachments: [] };
    const { rerender } = render(<MessageReader message={msg} />);
    expect(screen.getAllByTitle('Message')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Full screen' }));
    const dialog = screen.getByRole('dialog', { name: 'Wide one' });
    expect(dialog.querySelector('iframe').getAttribute('sandbox')).toBe(IFRAME_SANDBOX);
    // Another letter is not the one that was opened full screen.
    rerender(<MessageReader message={{ ...msg, uid: 8, subject: 'Next' }} />);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // A plain-text letter has nothing to fit: no button.
    rerender(<MessageReader message={{ ...msg, uid: 9, html: null, text: 'plain' }} />);
    expect(screen.queryByRole('button', { name: 'Full screen' })).toBeNull();
  });

  it('shows HTML only in a sandboxed srcdoc iframe that never allows scripts', () => {
    const { container } = render(<MessageBody html="<!doctype html><p>hi</p>" text="hi" />);
    const frame = container.querySelector('iframe');
    expect(frame).not.toBeNull();
    // Same-origin is there so the page can measure the letter (INBOX_SPEC §4.2
    // item 4). It is safe only while scripts stay off: never both.
    expect(frame.getAttribute('sandbox')).toBe('allow-same-origin allow-popups allow-popups-to-escape-sandbox');
    expect(IFRAME_SANDBOX).not.toMatch(/allow-scripts|allow-forms|allow-top-navigation|allow-modals|allow-downloads/);
    expect(frame.getAttribute('srcdoc')).toContain('<p>hi</p>');
    expect(frame.getAttribute('referrerpolicy')).toBe('no-referrer');
    expect(container.innerHTML).not.toContain('<p>hi</p></div>');
  });

  it('shows plain text as text, never as HTML', () => {
    const { container } = render(<MessageBody html={null} text={'<b>bold?</b>\nline 2'} />);
    expect(container.querySelector('iframe')).toBeNull();
    expect(container.querySelector('b')).toBeNull();
    expect(container.textContent).toContain('<b>bold?</b>');
  });
});

describe('list and reader', () => {
  const items = [
    { uid: 2, subject: 'Unread one', from: [{ name: 'Alice', address: 'a@x' }], date: '2026-12-24T10:00:00Z', seen: false },
    { uid: 1, subject: '', from: [{ name: '', address: 'b@x' }], date: '2025-01-02T10:00:00Z', seen: true },
  ];
  it('lists messages, bolds unread, opens on tap, offers older', () => {
    const onOpen = vi.fn();
    const onMore = vi.fn();
    render(<MessageListView folder="INBOX" folders={[{ path: 'INBOX', name: 'INBOX', unseen: 1 }]} onFolder={() => {}}
      items={items} total={5} loading={false} error="" onOpen={onOpen} onMore={onMore} onRefresh={() => {}} />);
    expect(screen.getByText('Alice')).toBeInTheDocument();
    expect(screen.getByText('(no subject)')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Unread one'));
    expect(onOpen).toHaveBeenCalledWith(items[0]);
    fireEvent.click(screen.getByText('Load older'));
    expect(onMore).toHaveBeenCalled();
  });

  it('reader says how many remote images are hidden', () => {
    render(<MessageReader message={{ subject: 'S', from: [{ name: 'A', address: 'a@x' }], to: [], cc: [], date: null, html: null, text: 't', blockedImages: 3, remoteImages: 3, attachments: [] }}
      loading={false} error="" showBack onBack={() => {}} />);
    expect(screen.getByText('3 images hidden')).toBeInTheDocument();
    expect(screen.getByLabelText('Back to list')).toBeInTheDocument();
  });
});

describe('search', () => {
  const items = [{ uid: 9, subject: 'Invoice 12', from: [{ name: 'Shop', address: 's@x' }], date: null, seen: true }];
  const base = { folder: 'INBOX', folders: [{ path: 'INBOX', name: 'INBOX' }], onFolder: () => {}, loading: false, error: '', onOpen: () => {}, onMore: () => {}, onRefresh: () => {} };

  it('runs the typed query on submit, and an empty submit clears', () => {
    const onSearch = vi.fn();
    const onClear = vi.fn();
    // The field lives in the top bar now (SUITE_FIT_SPEC D1), so it is rendered on its own.
    render(<SearchBox active={false} onSearch={onSearch} onClear={onClear} />);
    const box = screen.getByLabelText('Search your mail');
    fireEvent.change(box, { target: { value: '  invoice ' } });
    fireEvent.submit(screen.getByRole('search'));
    expect(onSearch).toHaveBeenCalledWith('invoice');
    fireEvent.change(box, { target: { value: '   ' } });
    fireEvent.submit(screen.getByRole('search'));
    expect(onClear).toHaveBeenCalled();
  });

  // L1: the X is there as soon as something is typed, and empties the field too.
  it('offers Clear while there is text, and Clear empties the field', () => {
    const onClear = vi.fn();
    render(<SearchBox active={false} onSearch={() => {}} onClear={onClear} />);
    const box = screen.getByLabelText('Search your mail');
    expect(screen.queryByLabelText('Clear search')).toBeNull();
    fireEvent.change(box, { target: { value: 'inv' } });
    fireEvent.click(screen.getByLabelText('Clear search'));
    expect(box.value).toBe('');
    // Nothing was searched, so there is no search to end (Gemmy #5132).
    expect(onClear).not.toHaveBeenCalled();
    expect(screen.queryByLabelText('Clear search')).toBeNull();
  });

  it('Clear ends a search that is showing, and empties the field', () => {
    const onClear = vi.fn();
    render(<SearchBox active onSearch={() => {}} onClear={onClear} />);
    const box = screen.getByLabelText('Search your mail');
    fireEvent.change(box, { target: { value: 'inv' } });
    fireEvent.click(screen.getByLabelText('Clear search'));
    expect(box.value).toBe('');
    expect(onClear).toHaveBeenCalledTimes(1);
  });

  it('shows the match count, the cap, a clear button, and no "Load older"', () => {
    const onClear = vi.fn();
    render(<MessageListView {...base} items={items} total={1} search={{ query: 'invoice', total: 140, truncated: true }} onSearch={() => {}} onClearSearch={onClear} />);
    expect(screen.getByRole('status')).toHaveTextContent('140 matches for “invoice”, newest 1 shown.');
    expect(screen.getByText('Invoice 12')).toBeInTheDocument();
    expect(screen.queryByText('Load older')).toBeNull();
    fireEvent.click(screen.getByLabelText('Clear search'));
    expect(onClear).toHaveBeenCalled();
  });

  it('says plainly when nothing matches', () => {
    render(<MessageListView {...base} items={[]} total={0} search={{ query: 'zzz', total: 0, truncated: false }} onSearch={() => {}} onClearSearch={() => {}} />);
    expect(screen.getByRole('status')).toHaveTextContent('No matches for “zzz”.');
    expect(screen.queryByText('No messages.')).toBeNull();
    // Not a caption over a blank pane (F15): the pane says so too, and where the search looked.
    expect(screen.getByText('Nothing matches.')).toBeInTheDocument();
    expect(screen.getByText('Search looks in this folder only.')).toBeInTheDocument();
  });
});

describe('notifications', () => {
  const base = { busy: false, error: '', info: '', onEnable: vi.fn(), onTest: vi.fn(), onRemove: vi.fn() };

  it('offers to turn on, lists devices, marks this one, removes by tap', () => {
    const onRemove = vi.fn();
    const devices = [{ id: 'a', label: 'Android phone', thisDevice: true, createdAt: '2026-12-25T00:00:00Z' }, { id: 'b', label: 'Mac', thisDevice: false }];
    render(<NotificationsView {...base} support={{ ok: true }} devices={devices} onRemove={onRemove} />);
    expect(screen.getByText('Android phone (This device)')).toBeInTheDocument();
    expect(screen.getByText('Send a test')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Remove Mac'));
    expect(onRemove).toHaveBeenCalledWith(devices[1]);
  });

  it('on iOS outside the Home Screen, explains instead of offering a button', () => {
    render(<NotificationsView {...base} support={{ ok: false, reason: 'ios-home-screen' }} devices={[]} />);
    expect(screen.getByText(/add MailGeek to your Home Screen/)).toBeInTheDocument();
    expect(screen.queryByText('Turn on for this device')).toBeNull();
  });

  it('detects support, labels devices, decodes the VAPID key', () => {
    expect(pushSupport({ navigator: { userAgent: 'iPhone' } })).toEqual({ ok: false, reason: 'ios-home-screen' });
    expect(pushSupport({ navigator: { serviceWorker: {} }, PushManager: {}, Notification: {} })).toEqual({ ok: true });
    expect(deviceLabel('Mozilla/5.0 (Linux; Android 14) Mobile')).toBe('Android phone');
    expect(Array.from(urlBase64ToUint8Array('AQID_-8'))).toEqual([1, 2, 3, 255, 239]);
  });

  it('a notification link opens only an Inbox message with a sane UID', () => {
    expect(parseMessageLink('?folder=INBOX&uid=42')).toEqual({ uid: 42 });
    expect(parseMessageLink('?folder=Spam&uid=42')).toBeNull();
    expect(parseMessageLink('?folder=INBOX&uid=-1')).toBeNull();
    expect(parseMessageLink('?folder=INBOX&uid=abc')).toBeNull();
    expect(parseMessageLink('')).toBeNull();
  });
});

describe('format', () => {
  it('names senders and dates sensibly', () => {
    expect(senderName([{ name: '', address: 'a@x' }])).toBe('a@x');
    expect(senderName([])).toBe('(no sender)');
    expect(addressLine([{ name: 'A', address: 'a@x' }, { name: '', address: 'b@x' }])).toBe('A <a@x>, b@x');
    // An older year is spelled out ("Mar 4, 2020"), not "3/4/20".
    const older = shortDate('2020-03-04T12:00:00Z', new Date('2026-12-24T12:00:00Z'));
    expect(older).toMatch(/2020/);
    expect(older).toMatch(/[A-Za-z]{3}/);
    expect(older).not.toMatch(/\//);
    expect(shortDate('2026-03-04T12:00:00Z', new Date('2026-12-24T12:00:00Z'))).not.toMatch(/2026/);
    expect(shortDate(null)).toBe('');
  });
});

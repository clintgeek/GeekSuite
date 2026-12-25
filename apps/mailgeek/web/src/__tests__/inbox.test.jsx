import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import MessageBody, { IFRAME_SANDBOX } from '../MessageBody.jsx';
import { MessageListView, MessageReader } from '../App.jsx';
import { senderName, shortDate, addressLine } from '../format.js';

vi.mock('@geeksuite/auth', () => ({
  SecondFactorGate: ({ children }) => children,
  getMe: vi.fn(), loginRedirect: vi.fn(), startRefreshTimer: vi.fn(), stopRefreshTimer: vi.fn(),
  setupAxiosInterceptors: vi.fn(),
}));

describe('MessageBody', () => {
  it('shows HTML only in a sandboxed srcdoc iframe with no scripts and no same-origin', () => {
    const { container } = render(<MessageBody html="<!doctype html><p>hi</p>" text="hi" />);
    const frame = container.querySelector('iframe');
    expect(frame).not.toBeNull();
    expect(frame.getAttribute('sandbox')).toBe('allow-popups allow-popups-to-escape-sandbox');
    expect(IFRAME_SANDBOX).not.toMatch(/allow-scripts|allow-same-origin|allow-forms|allow-top-navigation/);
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

  it('reader says how many images were blocked', () => {
    render(<MessageReader message={{ subject: 'S', from: [{ name: 'A', address: 'a@x' }], to: [], cc: [], date: null, html: null, text: 't', blockedImages: 3, attachments: [] }}
      loading={false} error="" showBack onBack={() => {}} onMarkUnread={() => {}} />);
    expect(screen.getByText(/3 images blocked/)).toBeInTheDocument();
    expect(screen.getByLabelText('Back to list')).toBeInTheDocument();
  });
});

describe('search', () => {
  const items = [{ uid: 9, subject: 'Invoice 12', from: [{ name: 'Shop', address: 's@x' }], date: null, seen: true }];
  const base = { folder: 'INBOX', folders: [{ path: 'INBOX', name: 'INBOX' }], onFolder: () => {}, loading: false, error: '', onOpen: () => {}, onMore: () => {}, onRefresh: () => {} };

  it('runs the typed query on submit, and an empty submit clears', () => {
    const onSearch = vi.fn();
    const onClear = vi.fn();
    render(<MessageListView {...base} items={[]} total={0} search={null} onSearch={onSearch} onClearSearch={onClear} />);
    const box = screen.getByLabelText('Search this folder');
    fireEvent.change(box, { target: { value: '  invoice ' } });
    fireEvent.submit(screen.getByRole('search'));
    expect(onSearch).toHaveBeenCalledWith('invoice');
    fireEvent.change(box, { target: { value: '   ' } });
    fireEvent.submit(screen.getByRole('search'));
    expect(onClear).toHaveBeenCalled();
    expect(screen.queryByLabelText('Clear search')).toBeNull();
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
    expect(screen.getByRole('status')).toHaveTextContent('Nothing matches “zzz”.');
    expect(screen.queryByText('No messages.')).toBeNull();
  });
});

describe('format', () => {
  it('names senders and dates sensibly', () => {
    expect(senderName([{ name: '', address: 'a@x' }])).toBe('a@x');
    expect(senderName([])).toBe('(no sender)');
    expect(addressLine([{ name: 'A', address: 'a@x' }, { name: '', address: 'b@x' }])).toBe('A <a@x>, b@x');
    expect(shortDate('2020-03-04T12:00:00Z', new Date('2026-12-24T12:00:00Z'))).toMatch(/20/);
    expect(shortDate(null)).toBe('');
  });
});

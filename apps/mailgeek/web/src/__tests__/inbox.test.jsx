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

describe('format', () => {
  it('names senders and dates sensibly', () => {
    expect(senderName([{ name: '', address: 'a@x' }])).toBe('a@x');
    expect(senderName([])).toBe('(no sender)');
    expect(addressLine([{ name: 'A', address: 'a@x' }, { name: '', address: 'b@x' }])).toBe('A <a@x>, b@x');
    expect(shortDate('2020-03-04T12:00:00Z', new Date('2026-12-24T12:00:00Z'))).toMatch(/20/);
    expect(shortDate(null)).toBe('');
  });
});

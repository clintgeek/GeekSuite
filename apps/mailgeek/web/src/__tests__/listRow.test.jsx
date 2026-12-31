// What a row of the list says about a letter before it is opened: its first
// words, and whether it carries files. Nothing here touches a network.
import React from 'react';
import { render, screen, within, fireEvent } from '@testing-library/react';
import { MessageListView } from '../MessageList.jsx';
import { MessageReader } from '../Reader.jsx';

const FOLDERS = [{ path: 'INBOX', name: 'INBOX', specialUse: '\\Inbox' }];
const ann = { name: 'Ann', address: 'ann@x.test' };
const row = (uid, extra = {}) => ({ uid, subject: `Letter ${uid}`, from: [ann], to: [], date: '2026-12-20T10:00:00Z', seen: true, flagged: false, ...extra });
const base = { folder: 'INBOX', folders: FOLDERS, onFolder: () => {}, loading: false, onOpen: () => {}, onMore: () => {}, total: 2 };
const ROWS = [row(2, { snippet: 'first words of two', hasAttachments: true }), row(1, { snippet: 'first words of one' })];
const rowOf = (uid) => document.querySelector(`[data-row="${uid}"]`);

test('a narrow list gives the first words a line of their own; a wide one puts them beside the subject; off shows none', () => {
  const { rerender } = render(<MessageListView {...base} items={ROWS} snippets="line" />);
  const line = rowOf(1).querySelector('[data-snippet]');
  expect(line).toHaveTextContent('first words of one');
  // Its own line: not inside the subject's.
  expect(line.tagName).toBe('P');
  expect(line.parentElement.contains(screen.getByText('Letter 1'))).toBe(true);
  expect(screen.getByText('Letter 1').contains(line)).toBe(false);

  rerender(<MessageListView {...base} items={ROWS} snippets />);
  expect(screen.getByText(/Letter 1/).contains(rowOf(1).querySelector('[data-snippet]'))).toBe(true);

  rerender(<MessageListView {...base} items={ROWS} />);
  expect(document.querySelector('[data-snippet]')).toBeNull();
});

test('a row with no first words has no empty line', () => {
  render(<MessageListView {...base} items={[row(3)]} total={1} snippets="line" />);
  expect(rowOf(3).querySelector('[data-snippet]')).toBeNull();
});

test('a letter that carries files is marked in the list, and only that one', () => {
  render(<MessageListView {...base} items={ROWS} snippets="line" />);
  expect(within(rowOf(2)).getByTitle('Has attachments')).toBeInTheDocument();
  expect(within(rowOf(1)).queryByTitle('Has attachments')).toBeNull();
});

test('in a conversation, a folded letter that carries files is marked too', () => {
  const letters = [
    { folder: 'INBOX', uid: 1, uidValidity: '7', from: [ann], date: '2026-12-19T10:00:00Z', seen: true, snippet: 'the quote', hasAttachments: true },
    { folder: 'INBOX', uid: 2, uidValidity: '7', from: [ann], date: '2026-12-20T10:00:00Z', seen: true, snippet: 'a reply' },
    { folder: 'INBOX', uid: 3, uidValidity: '7', from: [ann], date: '2026-12-21T10:00:00Z', seen: true, snippet: 'the last word' },
  ];
  const message = { folder: 'INBOX', uid: 3, subject: 'Quote', from: [ann], to: [], cc: [], date: '2026-12-21T10:00:00Z', seen: true, flagged: false, text: 'the last word', attachments: [] };
  render(<MessageReader message={message} thread={{ id: "t", messages: letters }} onShowLetter={() => {}} />);
  expect(within(document.querySelector('[data-folded="1"]')).getByTitle('Has attachments')).toBeInTheDocument();
  expect(within(document.querySelector('[data-folded="2"]')).queryByTitle('Has attachments')).toBeNull();
});

test('a long run of folded letters shows its first and last and one line for the rest; a tap shows them all', () => {
  const letters = Array.from({ length: 8 }, (_, i) => ({ folder: 'INBOX', uid: i + 1, uidValidity: '7', from: [ann], date: `2026-12-${10 + i}T10:00:00Z`, seen: true, snippet: `words ${i + 1}` }));
  const message = { folder: 'INBOX', uid: 8, subject: 'Long', from: [ann], to: [], cc: [], date: '2026-12-17T10:00:00Z', seen: true, flagged: false, text: 'words 8', attachments: [] };
  render(<MessageReader message={message} thread={{ id: 't', messages: letters }} onShowLetter={() => {}} />);
  const folded = () => [...document.querySelectorAll('[data-folded]')].map((el) => el.getAttribute('data-folded'));
  // Seven earlier letters: the first, the last, and five behind one line.
  expect(folded()).toEqual(['1', '7']);
  fireEvent.click(screen.getByRole('button', { name: 'Show 5 more letters' }));
  expect(folded()).toEqual(['1', '2', '3', '4', '5', '6', '7']);
  expect(document.querySelector('[data-folded-more]')).toBeNull();
});

test('a short run is shown whole', () => {
  const letters = Array.from({ length: 5 }, (_, i) => ({ folder: 'INBOX', uid: i + 1, uidValidity: '7', from: [ann], date: `2026-12-${10 + i}T10:00:00Z`, seen: true, snippet: `words ${i + 1}` }));
  const message = { folder: 'INBOX', uid: 5, subject: 'Short', from: [ann], to: [], cc: [], date: '2026-12-14T10:00:00Z', seen: true, flagged: false, text: 'words 5', attachments: [] };
  render(<MessageReader message={message} thread={{ id: 't', messages: letters }} onShowLetter={() => {}} />);
  expect(document.querySelectorAll('[data-folded]')).toHaveLength(4);
  expect(document.querySelector('[data-folded-more]')).toBeNull();
});

test('with a mouse, a row has its own Trash: it files that row without opening it, and is not there while picking, in a search, or where the folder has none', () => {
  const onTrashRow = vi.fn();
  const onOpen = vi.fn();
  const trashOf = (uid) => document.querySelector(`[data-swipe="${uid}"] [data-row-trash]`);
  const { rerender } = render(<MessageListView {...base} items={ROWS} onOpen={onOpen} onTrashRow={onTrashRow} />);
  expect(trashOf(2)).toHaveAttribute('aria-label', 'Trash: Ann, Letter 2');
  // Hidden until a pointer that can hover is over the row, and never a tab stop: the keys have # and Delete.
  expect(trashOf(2)).toHaveStyle({ display: 'none' });
  expect(trashOf(2)).toHaveAttribute('tabindex', '-1');
  fireEvent.click(trashOf(1));
  expect(onTrashRow).toHaveBeenCalledTimes(1);
  expect(onTrashRow).toHaveBeenCalledWith(ROWS[1]);
  expect(onOpen).not.toHaveBeenCalled();

  rerender(<MessageListView {...base} items={ROWS} onTrashRow={onTrashRow} selection={{ active: true, selected: new Set(), can: {}, onToggle: () => {}, onAll: () => {}, onNone: () => {}, onStop: () => {}, onAction: () => {} }} />);
  expect(document.querySelector('[data-row-trash]')).toBeNull();
  rerender(<MessageListView {...base} items={ROWS} onTrashRow={onTrashRow} search={{ query: 'x', total: 2, scope: 'folder' }} />);
  expect(document.querySelector('[data-row-trash]')).toBeNull();
  rerender(<MessageListView {...base} items={ROWS} />);
  expect(document.querySelector('[data-row-trash]')).toBeNull();
});

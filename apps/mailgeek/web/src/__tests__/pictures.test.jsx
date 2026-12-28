// Pictures open in the app (READING_SPEC R5): thumbnails and the full-screen viewer.
import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';

const got = { calls: [] };
vi.mock('../api.js', () => ({
  downloadAttachment: vi.fn(async (...args) => { got.calls.push(args); return new Blob(['x']); }),
}));
const { default: Attachments } = await import('../Attachments.jsx');

const U = (n) => `https://mail.clintgeek.com/img/token${n}.sig`;
const FILES = [
  { index: 0, filename: 'beach.jpg', contentType: 'image/jpeg', size: 2048, preview: 'image', previewUrl: U(0) },
  { index: 1, filename: 'bill.pdf', contentType: 'application/pdf', size: 1024, preview: 'pdf' },
  { index: 2, filename: 'cat.png', contentType: 'image/png', size: 4096, preview: 'image', previewUrl: U(2) },
  // What the sender calls a picture is not one unless the server says so.
  { index: 3, filename: 'photo.jpg', contentType: 'image/jpeg', size: 99 },
  { index: 4, filename: 'drawing.svg', contentType: 'image/svg+xml', size: 99 },
];
beforeEach(() => {
  got.calls = [];
  URL.createObjectURL = vi.fn(() => 'blob:mock');
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());
const thumbs = () => within(screen.getByRole('list', { name: 'Pictures' })).getAllByRole('button');
const stage = () => document.querySelector('[data-stage] img');

test('only the files the server marks as pictures get a thumbnail; a file is shown once, as a thumbnail or in the list', () => {
  render(<Attachments folder="INBOX" uid={7} files={FILES} />);
  expect(thumbs().map((b) => b.getAttribute('aria-label'))).toEqual(['Open picture beach.jpg', 'Open picture cat.png']);
  expect(thumbs().map((b) => b.querySelector('img').getAttribute('src'))).toEqual([U(0), U(2)]);
  // The two pictures are not listed again under their thumbnails; the other three keep their download.
  const listed = within(screen.getByRole('list', { name: 'Attachments' })).getAllByRole('button', { name: /^Download / });
  expect(listed).toHaveLength(3);
  expect(listed.map((x) => x.getAttribute('aria-label')).join(' ')).not.toMatch(/beach\.jpg|cat\.png/);
  // Nothing in the page points an image at a file by any road but its token.
  for (const img of document.querySelectorAll('img')) expect(img.getAttribute('src')).toMatch(/\/img\/token\d\.sig$/);
});

test('a letter with no pictures shows no picture row, as before', () => {
  render(<Attachments folder="INBOX" uid={7} files={[FILES[1], FILES[3]]} />);
  expect(screen.queryByRole('list', { name: 'Pictures' })).toBeNull();
  expect(document.querySelector('img')).toBeNull();
});

test('a tap opens that picture on the whole screen; the arrows and the keys move between the letter\'s pictures and wrap', () => {
  render(<Attachments folder="INBOX" uid={7} files={FILES} />);
  fireEvent.click(thumbs()[1]);
  const viewer = screen.getByRole('dialog');
  expect(viewer).toHaveAttribute('aria-label', 'Picture: cat.png');
  expect(stage().getAttribute('src')).toBe(U(2));
  expect(within(viewer).getByText('2 of 2')).toBeInTheDocument();
  fireEvent.click(within(viewer).getByLabelText('Next picture'));
  expect(stage().getAttribute('src')).toBe(U(0));
  fireEvent.keyDown(stage(), { key: 'ArrowLeft' });
  expect(stage().getAttribute('src')).toBe(U(2));
  fireEvent.keyDown(stage(), { key: 'ArrowRight' });
  expect(stage().getAttribute('src')).toBe(U(0));
  fireEvent.click(within(viewer).getByLabelText('Close picture'));
  return waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});

test('a swipe sideways moves on; a drag mostly up or down, or a short one, does not', () => {
  render(<Attachments folder="INBOX" uid={7} files={FILES} />);
  fireEvent.click(thumbs()[0]);
  const area = document.querySelector('[data-stage]');
  const swipe = (dx, dy = 0) => { fireEvent.touchStart(area, { touches: [{ clientX: 200, clientY: 300 }] }); fireEvent.touchEnd(area, { changedTouches: [{ clientX: 200 + dx, clientY: 300 + dy }] }); };
  swipe(-120);
  expect(stage().getAttribute('src')).toBe(U(2));
  swipe(120);
  expect(stage().getAttribute('src')).toBe(U(0));
  swipe(-20);
  swipe(-80, 200);
  expect(stage().getAttribute('src')).toBe(U(0));
});

test('Download in the viewer saves the picture on screen through the download route', async () => {
  render(<Attachments folder="INBOX" uid={7} files={FILES} />);
  fireEvent.click(thumbs()[1]);
  fireEvent.click(within(screen.getByRole('dialog')).getByLabelText('Download cat.png'));
  await waitFor(() => expect(got.calls).toEqual([['INBOX', 7, 2]]));
});

test('one picture: no arrows and no count', () => {
  render(<Attachments folder="INBOX" uid={7} files={[FILES[0]]} />);
  fireEvent.click(thumbs()[0]);
  const viewer = screen.getByRole('dialog');
  expect(within(viewer).queryByLabelText('Next picture')).toBeNull();
  expect(within(viewer).queryByText(/ of /)).toBeNull();
});

test('a picture whose token has run out: the thumbnail goes, the file stays in the list; in the viewer it says so', () => {
  render(<Attachments folder="INBOX" uid={7} files={FILES} />);
  fireEvent.click(thumbs()[0]);
  fireEvent.error(stage());
  expect(screen.getByRole('alert')).toHaveTextContent('This picture could not be loaded');
  fireEvent.click(within(screen.getByRole('dialog')).getByLabelText('Close picture'));
  expect(screen.queryByRole('button', { name: /Download beach\.jpg/ })).toBeNull();
  fireEvent.error(thumbs()[0].querySelector('img'));
  expect(thumbs().map((b) => b.getAttribute('aria-label'))).toEqual(['Open picture cat.png']);
  expect(screen.getByRole('button', { name: /Download beach\.jpg/ })).toBeInTheDocument();
});

test('a letter whose files are all pictures has no list under the thumbnails', () => {
  render(<Attachments folder="INBOX" uid={7} files={[FILES[0], FILES[2]]} />);
  expect(thumbs()).toHaveLength(2);
  expect(screen.queryByRole('list', { name: 'Attachments' })).toBeNull();
});

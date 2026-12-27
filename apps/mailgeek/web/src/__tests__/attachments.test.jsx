// The letter's files are download buttons (F6). Before: plain labels that did nothing.
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const got = { blob: null, calls: [] };
vi.mock('../api.js', () => ({
  downloadAttachment: vi.fn(async (...args) => { got.calls.push(args); if (got.fail) throw got.fail; return got.blob; }),
}));
const { default: Attachments } = await import('../Attachments.jsx');
const { sizeText, saveName } = await import('../format.js');
const { downloadAttachment } = await import('../api.js');

const FILES = [
  { index: 0, filename: 'menu.pdf', contentType: 'application/pdf', size: 1536 },
  { index: 1, filename: '../evil".html', contentType: 'text/html', size: 0 },
];
let clicked;
beforeEach(() => {
  got.blob = new Blob(['%PDF'], { type: 'text/html' });
  got.calls = []; got.fail = null; clicked = [];
  downloadAttachment.mockClear();
  URL.createObjectURL = vi.fn(() => 'blob:mock');
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function click() { clicked.push({ href: this.getAttribute('href'), download: this.download, target: this.target }); });
});
afterEach(() => vi.restoreAllMocks());

test('each file is a button named for the download, with its size', () => {
  render(<Attachments folder="INBOX" uid={7} files={FILES} />);
  expect(screen.getByRole('list', { name: 'Attachments' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Download menu.pdf, 1.5 KB' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Download ../evil".html' })).toBeInTheDocument();
});

test('a tap fetches that file through the API client and saves it: never opened, never typed as the sender said', async () => {
  render(<Attachments folder="My Folder" uid={7} files={FILES} />);
  fireEvent.click(screen.getByRole('button', { name: /menu\.pdf/ }));
  await waitFor(() => expect(clicked).toHaveLength(1));
  expect(got.calls).toEqual([['My Folder', 7, 0]]);
  expect(clicked[0]).toEqual({ href: 'blob:mock', download: 'menu.pdf', target: '' });
  const saved = URL.createObjectURL.mock.calls[0][0];
  expect(saved.type).toBe('application/octet-stream');
  expect(saved.size).toBe(4);
  // The link is not left in the page.
  expect(document.querySelector('a[download]')).toBeNull();
});

test('the saved name has no path, quote or control character', async () => {
  render(<Attachments folder="INBOX" uid={7} files={FILES} />);
  fireEvent.click(screen.getByRole('button', { name: /evil/ }));
  await waitFor(() => expect(clicked).toHaveLength(1));
  expect(got.calls).toEqual([['INBOX', 7, 1]]);
  expect(clicked[0].download).toBe('evil_.html');
  expect(saveName('a\r\nb/c\\d.txt')).toBe('ab_c_d.txt');
  expect(saveName('')).toBe('attachment');
  expect(saveName('...')).toBe('attachment');
});

test('one download at a time: the others wait while one runs', async () => {
  let release;
  downloadAttachment.mockImplementationOnce(() => new Promise((r) => { release = r; }));
  render(<Attachments folder="INBOX" uid={7} files={FILES} />);
  fireEvent.click(screen.getByRole('button', { name: /menu\.pdf/ }));
  await waitFor(() => expect(screen.getByRole('button', { name: /evil/ })).toBeDisabled());
  fireEvent.click(screen.getByRole('button', { name: /evil/ }));
  expect(downloadAttachment).toHaveBeenCalledTimes(1);
  release(got.blob);
  await waitFor(() => expect(screen.getByRole('button', { name: /evil/ })).toBeEnabled());
});

test('a failed download says so and saves nothing; too large has its own words', async () => {
  const onError = vi.fn();
  render(<Attachments folder="INBOX" uid={7} files={FILES} onError={onError} />);
  got.fail = new Error('network');
  fireEvent.click(screen.getByRole('button', { name: /menu\.pdf/ }));
  await waitFor(() => expect(onError).toHaveBeenCalledWith('Could not download the file. Try again.'));
  await waitFor(() => expect(screen.getByRole('button', { name: /menu\.pdf/ })).toBeEnabled());
  got.fail = { response: { status: 413 } };
  fireEvent.click(screen.getByRole('button', { name: /menu\.pdf/ }));
  await waitFor(() => expect(onError).toHaveBeenCalledWith('This file is too large to download here.'));
  await waitFor(() => expect(screen.getByRole('button', { name: /menu\.pdf/ })).toBeEnabled());
  got.fail = { response: { status: 429 } };
  fireEvent.click(screen.getByRole('button', { name: /menu\.pdf/ }));
  await waitFor(() => expect(onError).toHaveBeenCalledWith('Another download is still running. Try again in a moment.'));
  expect(clicked).toHaveLength(0);
});

test('a file the server gave no index for is listed, not a button; no files, nothing', () => {
  const { container, rerender } = render(<Attachments folder="INBOX" uid={7} files={[{ filename: 'old.txt' }]} />);
  expect(screen.getByText('old.txt')).toBeInTheDocument();
  expect(screen.queryByRole('button')).toBeNull();
  rerender(<Attachments folder="INBOX" uid={7} files={[]} />);
  expect(container).toBeEmptyDOMElement();
});

test('sizeText', () => {
  expect([0, -1, NaN, undefined, 512, 1536, 10 * 1024, 5.25 * 1024 * 1024, 3 * 1024 ** 3].map(sizeText))
    .toEqual(['', '', '', '', '512 B', '1.5 KB', '10 KB', '5.3 MB', '3 GB']);
});

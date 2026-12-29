// DAILY_USE_SPEC: the pieces that stand alone (D1 menu, D4 card, D5 signature text).
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import MoveMenu, { folderNameProblem, moveTargets } from '../MoveMenu.jsx';
import InviteCard, { inviteWhen } from '../InviteCard.jsx';
import { signatureBlock, swapSignature, withSignature } from '../signature.js';
import { moveToFolder, bulkSummary } from '../bulk.js';
import { moveTarget } from '../api.js';

const FOLDERS = [
  { path: 'INBOX', name: 'INBOX', specialUse: '\\Inbox' },
  { path: 'Drafts', name: 'Drafts', specialUse: '\\Drafts' },
  { path: 'Sent', name: 'Sent', specialUse: '\\Sent' },
  { path: 'Archive', name: 'Archive', specialUse: '\\Archive' },
  { path: 'Spam', name: 'Spam', specialUse: '\\Junk' },
  { path: 'Trash', name: 'Trash', specialUse: '\\Trash' },
  { path: 'Receipts', name: 'Receipts', specialUse: null },
];

describe('D1: move to a folder', () => {
  it('offers every folder but the one it is in, Drafts and Sent', () => {
    expect(moveTargets(FOLDERS, 'INBOX').map((f) => f.path)).toEqual(['Archive', 'Spam', 'Trash', 'Receipts']);
    expect(moveTargets(FOLDERS, 'Receipts').map((f) => f.path)).toEqual(['INBOX', 'Archive', 'Spam', 'Trash']);
  });
  it('sends a named target by name and any other folder by its path', () => {
    expect(moveTarget('archive')).toEqual({ to: 'archive' });
    expect(moveTarget({ folder: 'Receipts', label: 'Receipts' })).toEqual({ toFolder: 'Receipts' });
    const action = moveToFolder('Receipts', 'Receipts');
    expect(action.body).toEqual({ action: 'move', toFolder: 'Receipts' });
    expect(bulkSummary(action, { done: [1, 2], failed: [] }).text).toBe('2 moved to Receipts.');
  });
  it('says what is wrong with a folder name before anything is sent', () => {
    expect(folderNameProblem('  ')).not.toBe('');
    expect(folderNameProblem('a/b')).not.toBe('');
    expect(folderNameProblem('a.b')).not.toBe('');
    expect(folderNameProblem('x'.repeat(61))).not.toBe('');
    expect(folderNameProblem('inbox')).not.toBe('');
    expect(folderNameProblem('receipts', FOLDERS)).not.toBe('');
    expect(folderNameProblem('Tax 2026', FOLDERS)).toBe('');
  });
  it('picks a folder, and makes a new one then picks that', async () => {
    const onPick = vi.fn();
    const onCreate = vi.fn(async (name) => ({ path: name, name, specialUse: null }));
    render(<MoveMenu open folders={FOLDERS} from="INBOX" onPick={onPick} onCreate={onCreate} onClose={() => {}} />);
    expect(screen.queryByText('Drafts')).toBeNull();
    fireEvent.click(screen.getByText('Receipts'));
    expect(onPick).toHaveBeenCalledWith(FOLDERS[6]);
    fireEvent.click(screen.getByText('New folder…'));
    fireEvent.change(screen.getByLabelText('Folder name'), { target: { value: 'a/b' } });
    fireEvent.click(screen.getByRole('button', { name: 'Make and move' }));
    expect(onCreate).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Folder name'), { target: { value: ' Tax 2026 ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Make and move' }));
    await waitFor(() => expect(onPick).toHaveBeenLastCalledWith({ path: 'Tax 2026', name: 'Tax 2026', specialUse: null }));
    expect(onCreate).toHaveBeenCalledWith('Tax 2026');
  });
  it('says so when the mail server will not make the folder, and picks nothing', async () => {
    const onPick = vi.fn();
    const onCreate = vi.fn(async () => { throw Object.assign(new Error('x'), { response: { status: 409, data: { error: 'folder_exists' } } }); });
    render(<MoveMenu open folders={FOLDERS} from="INBOX" onPick={onPick} onCreate={onCreate} onClose={() => {}} />);
    fireEvent.click(screen.getByText('New folder…'));
    fireEvent.change(screen.getByLabelText('Folder name'), { target: { value: 'Tax' } });
    fireEvent.click(screen.getByRole('button', { name: 'Make and move' }));
    expect(await screen.findByText('There is already a folder with that name.')).toBeTruthy();
    expect(onPick).not.toHaveBeenCalled();
  });
});

describe('D4: an invite is a card', () => {
  const base = { method: 'REQUEST', summary: 'Winter concert', location: 'School hall', organizer: { name: 'School Office', address: 'office@s.test' }, repeats: false, cancelled: false };
  it('writes a clock time as it was written, and says whose clock', () => {
    const when = inviteWhen({ ...base, kind: 'wall', tz: 'Europe/London', start: '2026-12-17T18:00:00', end: '2026-12-17T19:30:00' }, 'en-GB');
    expect(when).toMatch(/17 Dec 2026/);
    expect(when).toMatch(/18:00/);
    expect(when).toMatch(/19:30/);
    expect(when).toMatch(/\(Europe\/London\)$/);
  });
  it('writes a whole day as a day, and a run of days as its first and last', () => {
    expect(inviteWhen({ kind: 'date', start: '2026-12-17', end: '2026-12-18' }, 'en-GB')).toMatch(/^Thu,? 17 Dec 2026$/);
    expect(inviteWhen({ kind: 'date', start: '2026-12-17', end: '2026-12-20' }, 'en-GB')).toMatch(/17 Dec 2026 – .*19 Dec 2026/);
  });
  it('draws nothing for an invite with no usable start', () => {
    expect(inviteWhen({ kind: 'utc', start: 'never' })).toBe('');
    const { container } = render(<InviteCard invite={{ ...base, kind: 'utc', start: 'never', end: null }} />);
    expect(container.firstChild).toBeNull();
    expect(render(<InviteCard invite={null} />).container.firstChild).toBeNull();
  });
  it('shows what, when, where and who from; a cancellation says so', () => {
    const { rerender } = render(<InviteCard invite={{ ...base, kind: 'utc', start: '2026-12-17T18:00:00Z', end: '2026-12-17T19:30:00Z', repeats: true }} />);
    const card = screen.getByRole('region', { name: 'Calendar invitation' });
    expect(card.textContent).toContain('Winter concert');
    expect(card.textContent).toContain('School hall');
    expect(card.textContent).toContain('School Office');
    expect(card.textContent).toContain('Repeats');
    expect(card.textContent).not.toContain('Cancelled');
    rerender(<InviteCard invite={{ ...base, cancelled: true, kind: 'utc', start: '2026-12-17T18:00:00Z', end: null }} />);
    expect(screen.getByText('Cancelled')).toBeTruthy();
  });
});

describe('D5: the signature in a letter', () => {
  it('goes at the foot of a new letter and above what a reply quotes', () => {
    expect(signatureBlock(' ')).toBe('');
    expect(withSignature('', 'Sam\n')).toBe('\n\n-- \nSam');
    expect(withSignature('\n\nOn Monday, Ann wrote:\n> hi\n', 'Sam')).toBe('\n\n-- \nSam\n\nOn Monday, Ann wrote:\n> hi\n');
    expect(withSignature('', '')).toBe('');
    expect(withSignature('\n\nquoted', '')).toBe('\n\nquoted');
  });
  it('is swapped when the identity changes, where it still stands as it was put in', () => {
    const letter = withSignature('\n\nOn Monday, Ann wrote:\n> hi\n', 'Sam');
    expect(swapSignature(letter, 'Sam', 'Sam Rivers\nPlot 12')).toBe('\n\n-- \nSam Rivers\nPlot 12\n\nOn Monday, Ann wrote:\n> hi\n');
    expect(swapSignature(letter, 'Sam', '')).toBe('\n\nOn Monday, Ann wrote:\n> hi\n');
    expect(swapSignature('\n\n-- \nSam', 'Sam', '')).toBe('');
    expect(swapSignature('Hello\n\n-- \nSam', 'Sam', 'S.')).toBe('Hello\n\n-- \nS.');
    expect(swapSignature('', '', 'Sam')).toBe('\n\n-- \nSam');
  });
  it('leaves alone one the person has edited', () => {
    expect(swapSignature('Hello\n\n-- \nSam (on holiday)', 'Sam', 'S.')).toBe('Hello\n\n-- \nSam (on holiday)');
  });
});

/**
 * Settings › On this device (DOCS/OFFLINE_PLAN.md D9, D11): the words, and
 * the section reading what the device holds.
 */
import React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { screen, waitFor, cleanup, fireEvent } from '@testing-library/react';
import { onDeviceHeadline, onDeviceLines, onDeviceWarning } from '../../offline/onDeviceWords.js';
import { renderWithProviders } from '../testUtils';
import { OnThisDevice } from '../../pages/Settings';
import { savedCopyFor } from '../../offline/savedCopy.js';
import { openDeviceLibrary, pauseDeviceLibrary, getDeviceLibrary } from '../../offline/deviceLibrary.js';
import { LIBRARY_KEY, noteKey, noteRecord } from '../../offline/noteLibrary.js';

const NOW = new Date(2026, 11, 1, 15, 0).getTime();
const READ_AT = new Date(2026, 11, 1, 14, 2).getTime();
const base = { readAt: READ_AT, notes: 412, sketches: 38, waiting: 0, sketchesNotKept: 0, sealed: 0, held: 0, ahead: 0 };

describe('the words', () => {
  it('how much, and when it was read', () => {
    expect(onDeviceHeadline(base)).toBe('412 notes and 38 sketches');
    expect(onDeviceLines(base, NOW)).toEqual(['Read from NoteGeek at 2:02 PM.']);
    expect(onDeviceHeadline({ ...base, notes: 1, sketches: 1 })).toBe('1 note and 1 sketch');
  });
  it('yesterday, and an older date', () => {
    expect(onDeviceLines({ ...base, readAt: READ_AT - 86400e3 }, NOW)[0]).toBe('Read from NoteGeek yesterday, 2:02 PM.');
    expect(onDeviceLines({ ...base, readAt: READ_AT - 5 * 86400e3 }, NOW)[0]).toBe('Read from NoteGeek on Nov 26.');
  });
  it('what is missing, and why', () => {
    expect(onDeviceLines({ ...base, waiting: 3, sketchesNotKept: 12, sealed: 1 }, NOW).slice(1)).toEqual([
      '3 more are still to be read.',
      '12 sketches are not kept: the space for sketches is used.',
      '1 locked note is never kept on a device.',
    ]);
  });
  it('nothing kept yet', () => {
    expect(onDeviceHeadline(null)).toBe('Nothing is kept on this device yet');
    expect(onDeviceWarning(null)).toBe('');
  });
  it('the warning only when the device has what the server does not', () => {
    expect(onDeviceWarning(base)).toBe('');
    expect(onDeviceWarning({ ...base, ahead: 2, held: 1 })).toBe('2 notes here are newer than the server’s copy. 1 note is no longer on the server and stays here for 30 days. Save a copy to keep them.');
  });
});

describe('the section in Settings', () => {
  afterEach(() => { pauseDeviceLibrary(); savedCopyFor(null); cleanup(); vi.restoreAllMocks(); });

  it('says what is here, and saves it to a file with the server down', async () => {
    const copy = savedCopyFor('device-reader');
    const iso = new Date(READ_AT).toISOString();
    const row = (id, over = {}) => ({ id, title: `Note ${id}`, preview: '', type: 'markdown', tags: [], pinned: false, pinnedAt: null, createdAt: iso, updatedAt: iso, isLocked: false, isEncrypted: false, ...over });
    const rows = [row('1'), row('2', { type: 'handwritten' }), row('3', { isLocked: true })];
    await copy.put(LIBRARY_KEY, { rows, tags: [], kept: { 1: { updatedAt: iso, chars: 5 } }, held: {}, ahead: {}, readAt: READ_AT });
    await copy.put(noteKey('1'), noteRecord({ ...rows[0], content: 'hello' }));
    openDeviceLibrary({ id: 'device-reader' }, { query: () => Promise.reject(new TypeError('Failed to fetch')) });
    await waitFor(() => expect(getDeviceLibrary()).not.toBeNull());

    let saved = null;
    const RealBlob = globalThis.Blob;
    URL.createObjectURL = vi.fn((blob) => { saved = blob; return 'blob:x'; });
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    renderWithProviders(<OnThisDevice />);
    expect(await screen.findByText('1 note and 0 sketches')).toBeInTheDocument();
    expect(screen.getByText('1 more is still to be read.')).toBeInTheDocument();
    expect(screen.getByText('1 locked note is never kept on a device.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Save a copy' }));
    expect(await screen.findByText('Saved 1 note to a file.')).toBeInTheDocument();
    expect(saved).toBeInstanceOf(RealBlob);
    const file = JSON.parse(await saved.text());
    expect(file.notes.map((n) => [n.id, n.content, n.status])).toEqual([['1', 'hello', 'kept']]);

    fireEvent.click(screen.getByRole('button', { name: 'Read everything now' }));
    expect(await screen.findByText('Can’t reach NoteGeek. What is here is unchanged.')).toBeInTheDocument();
  });
});

/**
 * Word search over the notes kept on the device (DOCS/OFFLINE_PLAN.md §1,
 * A5): what matches, what a locked note may match on, and the search page
 * answering from the device when the server cannot be asked.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, waitFor, cleanup } from '@testing-library/react';

vi.mock('../../services/api', () => ({
  getNotesApi: vi.fn(),
  createNoteApi: vi.fn(),
  deleteNoteApi: vi.fn(),
  searchNotesApi: vi.fn(),
}));

import { searchNotesApi, getNotesApi } from '../../services/api';
import useNoteStore from '../../store/noteStore';
import SearchResults from '../../components/SearchResults';
import { renderWithProviders } from '../testUtils';
import { savedCopyFor } from '../../offline/savedCopy.js';
import { openDeviceLibrary, pauseDeviceLibrary, getDeviceLibrary } from '../../offline/deviceLibrary.js';
import { LIBRARY_KEY, noteKey, noteRecord } from '../../offline/noteLibrary.js';
import { searchRows, searchText, snippetAround, deviceTexts } from '../../offline/noteSearch.js';

const READ_AT = new Date(2026, 10, 30, 14, 2).getTime();
const iso = (daysAgo) => new Date(Date.UTC(2026, 10, 30) - daysAgo * 86400e3).toISOString();
const row = (id, over = {}) => ({
  id, title: `Note ${id}`, preview: '', type: 'markdown', tags: [], pinned: false, pinnedAt: null,
  createdAt: iso(30), updatedAt: iso(1), isLocked: false, isEncrypted: false, ...over,
});

describe('searchRows', () => {
  const rows = [
    row('title', { title: 'Generator maintenance' }),
    row('body', { title: 'Garage' }),
    row('tag', { title: 'Misc', tags: ['house/generator'] }),
    row('other', { title: 'Groceries' }),
  ];
  const texts = new Map([['body', 'Change the oil in the generator every 50 hours of running.'], ['other', 'Milk, eggs.']]);

  it('finds a word in the title, the tags or the kept text, title first', () => {
    const found = searchRows({ rows, texts, q: 'Generator' });
    expect(found.map((n) => n.id)).toEqual(['title', 'tag', 'body']);
    expect(found.every((n) => n.matchedBy === 'keyword' && n._id === n.id)).toBe(true);
  });

  it('every word must be somewhere in the note', () => {
    expect(searchRows({ rows, texts, q: 'generator oil' }).map((n) => n.id)).toEqual(['body']);
    expect(searchRows({ rows, texts, q: 'generator unicorn' })).toEqual([]);
  });

  it('the snippet is the passage around the word', () => {
    const [hit] = searchRows({ rows, texts, q: 'oil' });
    expect(hit.snippet).toContain('Change the oil in the generator');
  });

  it('`under` keeps it to one tag and what is beneath it', () => {
    expect(searchRows({ rows, texts, q: 'generator', under: 'house' }).map((n) => n.id)).toEqual(['tag']);
  });

  it('a note whose body is not kept matches on its list preview', () => {
    const sketch = row('sk', { type: 'handwritten', title: 'Page', preview: 'call the electrician' });
    expect(searchRows({ rows: [sketch], q: 'electrician' }).map((n) => n.id)).toEqual(['sk']);
  });

  it('a locked or encrypted note matches on title and tags only, never on text (D6)', () => {
    const sealed = [
      row('locked', { title: 'Passwords', isLocked: true, preview: 'hunter2 secret' }),
      row('enc', { title: 'Diary', isEncrypted: true, preview: 'secret thoughts' }),
    ];
    expect(searchRows({ rows: sealed, q: 'secret' })).toEqual([]);
    const byTitle = searchRows({ rows: sealed, q: 'passwords' });
    expect(byTitle.map((n) => n.id)).toEqual(['locked']);
    expect(byTitle[0].snippet).toBeNull();
  });

  it('an empty query finds nothing', () => {
    expect(searchRows({ rows, texts, q: '   ' })).toEqual([]);
  });
});

describe('searchText and snippetAround', () => {
  it('markup tags go, fenced code stays searchable', () => {
    expect(searchText('<p>Hello</p>\n```\nrsync -av src dst\n```', 'markdown')).toBe('Hello ``` rsync -av src dst ```');
  });
  it('a code note keeps its angle brackets', () => {
    expect(searchText('Map<String, Int>', 'code')).toBe('Map<String, Int>');
  });
  it('a long text is cut around the word, on spaces', () => {
    const text = `${'lorem ipsum '.repeat(30)}the breaker panel is in the garage ${'dolor sit '.repeat(30)}`;
    const snippet = snippetAround(text, ['breaker']);
    expect(snippet).toContain('breaker panel');
    expect(snippet.startsWith('…')).toBe(true);
    expect(snippet.endsWith('…')).toBe(true);
    expect(snippet.length).toBeLessThan(200);
  });
});

let user = 0;
/** Sign someone in on a device that already holds these rows and bodies. */
async function deviceWith(rows, bodies = []) {
  user += 1;
  const copy = savedCopyFor(`searcher-${user}`);
  const kept = Object.fromEntries(bodies.map((n) => [n.id, { updatedAt: n.updatedAt, chars: n.content.length }]));
  await copy.put(LIBRARY_KEY, { rows, tags: [], kept, readAt: READ_AT });
  for (const note of bodies) await copy.put(noteKey(note.id), noteRecord(note));
  openDeviceLibrary({ id: `searcher-${user}` }, { query: () => Promise.reject(new TypeError('Failed to fetch')) });
  await waitFor(() => expect(getDeviceLibrary()).not.toBeNull());
  return copy;
}

const ROWS = [row('1', { title: 'Garage' }), row('2', { title: 'Groceries' }), row('3', { title: 'Vault', isLocked: true })];
const BODIES = [
  { ...ROWS[0], content: 'Change the oil in the **generator** every 50 hours.' },
  { ...ROWS[1], content: 'Milk, eggs.' },
];

describe('deviceTexts', () => {
  afterEach(() => { pauseDeviceLibrary(); savedCopyFor(null); });

  it('reads each kept body once, and again only when the kept copy changes', async () => {
    const copy = await deviceWith(ROWS, BODIES);
    const get = vi.spyOn(copy, 'get');
    const library = getDeviceLibrary();
    expect((await deviceTexts(copy, library)).get('1')).toContain('generator');
    const reads = get.mock.calls.length;
    await deviceTexts(copy, library);
    expect(get.mock.calls.length).toBe(reads);

    await copy.put(noteKey('1'), noteRecord({ ...BODIES[0], content: 'Now about the furnace.', updatedAt: iso(0) }));
    const changed = { ...library, kept: { ...library.kept, 1: { updatedAt: iso(0), chars: 22 } } };
    expect((await deviceTexts(copy, changed)).get('1')).toBe('Now about the furnace.');
  });
});

describe('the search page with the server down', () => {
  const initial = useNoteStore.getState();
  beforeEach(() => { vi.clearAllMocks(); useNoteStore.setState(initial, true); });
  afterEach(() => { pauseDeviceLibrary(); savedCopyFor(null); globalThis.reportReachability(true); cleanup(); });

  it('answers from the device, by word, and says so', async () => {
    await deviceWith(ROWS, BODIES);
    searchNotesApi.mockRejectedValue(new TypeError('Failed to fetch'));
    renderWithProviders(<SearchResults />, { route: '/search?q=generator' });

    expect(await screen.findByText('Garage')).toBeInTheDocument();
    expect(screen.queryByText('Groceries')).not.toBeInTheDocument();
    const line = await screen.findByRole('status');
    expect(line.textContent).toMatch(/^Can’t reach NoteGeek\. Showing word matches in your notes from /);
    expect(screen.queryByText(/Failed to fetch/)).not.toBeInTheDocument();
  });

  it('nothing on the device: the error, as before', async () => {
    searchNotesApi.mockRejectedValue(new TypeError('Failed to fetch'));
    await useNoteStore.getState().searchNotes('generator');
    expect(useNoteStore.getState().searchError).toBe('Failed to fetch');
    expect(useNoteStore.getState().searchFromDevice).toBeNull();
  });

  it('server up: its answer is the result and no line is shown', async () => {
    await deviceWith(ROWS, BODIES);
    searchNotesApi.mockResolvedValue({ data: [{ _id: '9', title: 'From the server', type: 'markdown', tags: [] }] });
    await useNoteStore.getState().searchNotes('generator');
    expect(useNoteStore.getState().searchResults.map((n) => n._id)).toEqual(['9']);
    expect(useNoteStore.getState().searchFromDevice).toBeNull();
  });

  it('already known to be down: the device answers without waiting for the request to fail', async () => {
    await deviceWith(ROWS, BODIES);
    globalThis.reportReachability(false);
    // A powered-off box: the request never answers.
    searchNotesApi.mockReturnValue(new Promise(() => {}));
    useNoteStore.getState().searchNotes('generator');
    await waitFor(() => expect(useNoteStore.getState().searchResults.map((n) => n.id)).toEqual(['1']));
    expect(useNoteStore.getState().isSearching).toBe(false);
    expect(useNoteStore.getState().searchFromDevice).toBe(READ_AT);
  });

  it('a newer search is not overwritten by an older one answered from the device', async () => {
    await deviceWith(ROWS, BODIES);
    searchNotesApi.mockRejectedValue(new TypeError('Failed to fetch'));
    const first = useNoteStore.getState().searchNotes('generator');
    const second = useNoteStore.getState().searchNotes('milk');
    await Promise.all([first, second]);
    expect(useNoteStore.getState().searchResults.map((n) => n.id)).toEqual(['2']);
  });

  it('Home, with a server that hangs: the rows the device kept are drawn while it is asked', async () => {
    await deviceWith(ROWS, BODIES);
    // A powered-off box: the request never answers.
    getNotesApi.mockReturnValue(new Promise(() => {}));
    useNoteStore.getState().fetchNotes({ limit: 2 });
    await waitFor(() => expect(useNoteStore.getState().notes.map((n) => n.id)).toEqual(['3', '2']));
    // Not yet known to be a copy: the line waits for the read to fail.
    expect(useNoteStore.getState().listFromDevice).toBeNull();
  });

  it('a server that hangs, not yet known to be down: the device answers after a short wait', async () => {
    await deviceWith(ROWS, BODIES);
    searchNotesApi.mockReturnValue(new Promise(() => {}));
    useNoteStore.getState().searchNotes('generator');
    await waitFor(() => expect(useNoteStore.getState().searchResults.map((n) => n.id)).toEqual(['1']), { timeout: 4500 });
    expect(useNoteStore.getState().isSearching).toBe(false);
    expect(useNoteStore.getState().searchFromDevice).toBe(READ_AT);
  });

  it('a slow server that does answer replaces what the device showed', async () => {
    await deviceWith(ROWS, BODIES);
    let answer;
    searchNotesApi.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    const search = useNoteStore.getState().searchNotes('generator');
    await waitFor(() => expect(useNoteStore.getState().searchFromDevice).toBe(READ_AT), { timeout: 4500 });
    answer({ data: [{ _id: '9', title: 'From the server', type: 'markdown', tags: [] }] });
    await search;
    expect(useNoteStore.getState().searchResults.map((n) => n._id)).toEqual(['9']);
    expect(useNoteStore.getState().searchFromDevice).toBeNull();
  });
});

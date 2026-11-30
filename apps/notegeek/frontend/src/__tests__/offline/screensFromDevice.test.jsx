/**
 * The screens with the server down (DOCS/OFFLINE_PLAN.md A5): the list draws
 * from the rows this device kept and says so; Home does the same; a note's
 * kept body is put into Apollo's cache before its page asks for it.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, waitFor, renderHook, cleanup } from '@testing-library/react';
import { ApolloProvider, ApolloClient, InMemoryCache, ApolloLink, Observable } from '@apollo/client';
import { GET_NOTES_PAGE, GET_NOTE_BY_ID } from '../../graphql/queries';
import { renderWithProviders } from '../testUtils';
import NoteList from '../../components/NoteList';
import { savedCopyFor } from '../../offline/savedCopy.js';
import { openDeviceLibrary, pauseDeviceLibrary, getDeviceLibrary } from '../../offline/deviceLibrary.js';
import { LIBRARY_KEY, noteKey, noteRecord } from '../../offline/noteLibrary.js';
import { useDeviceNote } from '../../offline/useDeviceLibrary.js';

const READ_AT = new Date(2026, 10, 30, 14, 2).getTime();
const iso = (daysAgo) => new Date(Date.now() - daysAgo * 86400e3).toISOString();
const row = (id, over = {}) => ({
  id, title: `Note ${id}`, preview: '', type: 'markdown', tags: [], pinned: false, pinnedAt: null,
  createdAt: iso(30), updatedAt: iso(1), isLocked: false, isEncrypted: false, ...over,
});
const ROWS = [row('1', { title: 'Groceries', tags: ['home'] }), row('2', { title: 'Standup', tags: ['work/daily'] })];
const VARS = { tag: undefined, prefix: undefined, under: undefined, type: null, sort: 'updatedAt_desc', first: 100 };
const down = (variables = VARS) => ({ request: { query: GET_NOTES_PAGE, variables }, error: new TypeError('Failed to fetch') });

let user = 0;
/** Sign someone in on a device that already holds `rows`. */
async function deviceWith(rows, bodies = []) {
  user += 1;
  const copy = savedCopyFor(`chef-${user}`);
  await copy.put(LIBRARY_KEY, { rows, tags: ['home', 'work/daily'], kept: {}, readAt: READ_AT });
  for (const note of bodies) await copy.put(noteKey(note.id), noteRecord(note));
  const deadClient = { query: () => Promise.reject(new TypeError('Failed to fetch')) };
  openDeviceLibrary({ id: `chef-${user}` }, deadClient);
  await waitFor(() => expect(getDeviceLibrary()).not.toBeNull());
  return copy;
}

beforeEach(() => { vi.clearAllMocks(); });
afterEach(() => { pauseDeviceLibrary(); savedCopyFor(null); cleanup(); });

describe('NoteList with the server down', () => {
  it('draws the rows the device kept, and says it is a copy and from when', async () => {
    await deviceWith(ROWS);
    renderWithProviders(<NoteList />, { mocks: [down()] });

    expect(await screen.findByText('Groceries')).toBeInTheDocument();
    expect(screen.getByText('Standup')).toBeInTheDocument();
    const line = await screen.findByRole('status');
    expect(line.textContent).toMatch(/^Can’t reach NoteGeek\. Showing your notes from /);
    expect(screen.queryByText(/Failed to fetch/)).not.toBeInTheDocument();
  });

  it('applies the list\'s own filter to the device rows', async () => {
    await deviceWith(ROWS);
    renderWithProviders(<NoteList under="work" />, { mocks: [down({ ...VARS, under: 'work' })] });

    expect(await screen.findByText('Standup')).toBeInTheDocument();
    expect(screen.queryByText('Groceries')).not.toBeInTheDocument();
  });

  it('nothing kept on the device: the error, as before', async () => {
    renderWithProviders(<NoteList />, { mocks: [down()] });
    await waitFor(() => expect(screen.queryByRole('button', { name: /try again|retry/i })).toBeInTheDocument());
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('server up: its answer replaces the device rows and no line is shown', async () => {
    await deviceWith(ROWS);
    const fresh = [{ id: '9', title: 'From the server', preview: '', type: 'markdown', tags: [], pinned: false, pinnedAt: null, createdAt: iso(2), updatedAt: iso(0) }];
    renderWithProviders(<NoteList />, { mocks: [{ request: { query: GET_NOTES_PAGE, variables: VARS }, result: { data: { notesPage: { notes: fresh, nextCursor: null, hasMore: false } } } }] });

    expect(await screen.findByText('From the server')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('Groceries')).not.toBeInTheDocument());
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });
});

describe('Home with the server down', () => {
  // Found in the browser check 2026-11-30: on a cold start the request fails
  // before the device library has been read, and Home showed an error.
  it('a cold start: the request fails before the device library is read, and Home still gets the kept rows', async () => {
    user += 1;
    const copy = savedCopyFor(`chef-${user}`);
    await copy.put(LIBRARY_KEY, { rows: ROWS, tags: [], kept: {}, readAt: READ_AT });
    // The device answers slower than the request fails, as IndexedDB does on
    // a cold start against a server that refuses at once.
    const get = copy.get.bind(copy);
    copy.get = (key) => new Promise((resolve) => { setTimeout(() => resolve(get(key)), 300); });
    const { default: useNoteStore } = await import('../../store/noteStore');
    useNoteStore.setState({ notes: [], listError: null, listFromDevice: null, isLoadingList: false });
    const deadClient = { query: () => Promise.reject(new TypeError('Failed to fetch')) };

    // Sign-in and the first list request happen together; nothing is awaited between them.
    openDeviceLibrary({ id: `chef-${user}` }, deadClient);
    expect(getDeviceLibrary()).toBeNull();
    await useNoteStore.getState().fetchNotes({ limit: 1 });

    const state = useNoteStore.getState();
    expect(state.notes).toHaveLength(1);
    expect(state.listError).toBeNull();
    expect(state.listFromDevice).toBe(READ_AT);
  });

  it('nothing kept on the device: the error, as before', async () => {
    const { default: useNoteStore } = await import('../../store/noteStore');
    useNoteStore.setState({ notes: [], listError: null, listFromDevice: null, isLoadingList: false });
    await useNoteStore.getState().fetchNotes({ limit: 6 });
    expect(useNoteStore.getState().listError).toBeTruthy();
    expect(useNoteStore.getState().notes).toEqual([]);
  });
});

describe('useDeviceNote: a kept note goes into the cache before its page asks', () => {
  const NOTE = { ...row('n1', { title: 'Kept' }), content: 'the body' };
  const clientWith = () => new ApolloClient({
    cache: new InMemoryCache(),
    link: new ApolloLink(() => new Observable((observer) => observer.error(new TypeError('Failed to fetch')))),
  });
  const wrap = (client) => ({ children }) => <ApolloProvider client={client}>{children}</ApolloProvider>;

  it('a note kept on the device is readable from the cache once the hook says ready', async () => {
    await deviceWith(ROWS, [NOTE]);
    const client = clientWith();
    const { result } = renderHook(() => useDeviceNote('n1'), { wrapper: wrap(client) });

    expect(result.current).toBe(false);
    await waitFor(() => expect(result.current).toBe(true));
    const cached = client.readQuery({ query: GET_NOTE_BY_ID, variables: { id: 'n1' } });
    expect(cached.note).toMatchObject({ id: 'n1', title: 'Kept', content: 'the body', isLocked: false });
    // And it survives the app's own cache clean-up, which drops unreachable notes.
    client.cache.evict({ id: 'ROOT_QUERY', fieldName: 'notesPage' });
    client.cache.gc();
    expect(client.readQuery({ query: GET_NOTE_BY_ID, variables: { id: 'n1' } })?.note?.content).toBe('the body');
  });

  it('a note not kept on the device: ready, with nothing written', async () => {
    await deviceWith(ROWS);
    const client = clientWith();
    const { result } = renderHook(() => useDeviceNote('missing'), { wrapper: wrap(client) });
    await waitFor(() => expect(result.current).toBe(true));
    expect(client.readQuery({ query: GET_NOTE_BY_ID, variables: { id: 'missing' } })).toBeNull();
  });

  it('a note Apollo already has is left alone', async () => {
    await deviceWith(ROWS, [NOTE]);
    const client = clientWith();
    client.writeQuery({ query: GET_NOTE_BY_ID, variables: { id: 'n1' }, data: { note: { ...noteRecord(NOTE), content: 'newer, from the server' } } });
    const { result } = renderHook(() => useDeviceNote('n1'), { wrapper: wrap(client) });
    await waitFor(() => expect(result.current).toBe(true));
    expect(client.readQuery({ query: GET_NOTE_BY_ID, variables: { id: 'n1' } }).note.content).toBe('newer, from the server');
  });

  it('no device store, a new note, or no id: ready at once', () => {
    const client = clientWith();
    expect(renderHook(() => useDeviceNote('n1'), { wrapper: wrap(client) }).result.current).toBe(true);
    expect(renderHook(() => useDeviceNote('new'), { wrapper: wrap(client) }).result.current).toBe(true);
    expect(renderHook(() => useDeviceNote(null), { wrapper: wrap(client) }).result.current).toBe(true);
  });
});

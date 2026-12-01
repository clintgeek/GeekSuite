/**
 * The library kept on this device (DOCS/OFFLINE_PLAN.md A5): which bodies are
 * kept (decisions D2 and D6), the list worked out on the device, and the sync
 * that keeps the copy current.
 */
import { describe, expect, it } from 'vitest';
import { createSavedCopy } from '@geeksuite/offline';
import {
  LIBRARY_KEY, LIBRARY_ROWS, OPENED_KEY, SKETCH_BUDGET_CHARS, HELD_DAYS, deviceSummary, exportDevice,
  bodiesToKeep, localNotes, noteKey, rememberOpened, rememberSaved, syncLibrary,
} from '../../offline/noteLibrary.js';
import { GET_NOTE_BY_ID } from '../../graphql/queries';

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-11-30T12:00:00.000Z').getTime();
const ago = (days) => new Date(NOW - days * DAY).toISOString();
const row = (id, over = {}) => ({
  id, title: `Note ${id}`, preview: '', type: 'markdown', tags: [], pinned: false, pinnedAt: null,
  createdAt: ago(100), updatedAt: ago(1), isLocked: false, isEncrypted: false, ...over,
});
const device = () => createSavedCopy({ app: 'notegeek', userId: 'chef', factory: null });

describe('bodiesToKeep', () => {
  it('every typed note is kept, however old', () => {
    expect(bodiesToKeep({ rows: [row('a', { updatedAt: ago(900) }), row('b')], now: NOW })).toEqual(['a', 'b']);
  });

  it('a locked or an encrypted note is never kept (D6)', () => {
    const rows = [row('a'), row('locked', { isLocked: true }), row('enc', { isEncrypted: true }), row('sk', { type: 'handwritten', isLocked: true, pinned: true })];
    expect(bodiesToKeep({ rows, now: NOW })).toEqual(['a']);
  });

  it('every sketch is wanted: pinned first, then the most recently changed or opened (D2, D10)', () => {
    const rows = [
      row('recent', { type: 'handwritten', updatedAt: ago(10) }),
      row('old', { type: 'handwritten', updatedAt: ago(200) }),
      row('oldPinned', { type: 'handwritten', updatedAt: ago(200), pinned: true }),
      row('oldOpened', { type: 'handwritten', updatedAt: ago(200) }),
    ];
    const kept = bodiesToKeep({ rows, opened: { oldOpened: NOW - 5 * DAY }, now: NOW });
    expect(kept).toEqual(['oldPinned', 'oldOpened', 'recent', 'old']);
  });

  it('sketches fill the budget pinned first, then newest; what does not fit is left out', () => {
    const rows = [
      row('new', { type: 'handwritten', updatedAt: ago(1) }),
      row('older', { type: 'handwritten', updatedAt: ago(20) }),
      row('pin', { type: 'handwritten', updatedAt: ago(60), pinned: true }),
    ];
    const half = SKETCH_BUDGET_CHARS / 2;
    const kept = bodiesToKeep({ rows, now: NOW, sizes: { pin: half, new: half, older: 1000 } });
    expect(kept).toEqual(['pin', 'new']);
  });

  it('a mindmap is rationed like a sketch', () => {
    const big = { m: SKETCH_BUDGET_CHARS + 1 };
    expect(bodiesToKeep({ rows: [row('m', { type: 'mindmap', updatedAt: ago(200) })], now: NOW, sizes: big })).toEqual([]);
  });
});

describe('localNotes: the list the gateway would have answered', () => {
  const rows = [
    row('a', { title: 'banana', tags: ['work'], updatedAt: ago(3), createdAt: ago(30) }),
    row('b', { title: 'Apple', tags: ['daily/2026-11-29'], updatedAt: ago(1), createdAt: ago(10) }),
    row('c', { title: 'cherry', tags: ['work/planning', 'home'], updatedAt: ago(2), createdAt: ago(20), type: 'handwritten' }),
    row('d', { title: 'date', tags: ['fd/1on1/sam'], updatedAt: ago(9), createdAt: ago(5), pinned: true }),
  ];
  const ids = (args) => localNotes(rows, args).map((r) => r.id);

  it('default: pinned first, then most recently updated', () => {
    expect(ids({ sort: 'updatedAt_desc' })).toEqual(['d', 'b', 'c', 'a']);
    expect(ids({})).toEqual(['d', 'b', 'c', 'a']);
  });

  it('created and title sorts, title without regard to case', () => {
    expect(ids({ sort: 'createdAt_desc' })).toEqual(['d', 'b', 'c', 'a']);
    expect(ids({ sort: 'createdAt_asc' })).toEqual(['d', 'a', 'c', 'b']);
    expect(ids({ sort: 'title_asc' })).toEqual(['d', 'b', 'a', 'c']);
  });

  it('under: the tag itself and everything beneath it, not a tag that merely starts the same', () => {
    expect(ids({ under: 'work' })).toEqual(['c', 'a']);
    expect(ids({ under: 'wor' })).toEqual([]);
    expect(ids({ under: 'daily' })).toEqual(['b']);
  });

  it('notUnder leaves whole subtrees out (the Notes list without dailies and 1:1s)', () => {
    expect(ids({ notUnder: ['daily', 'meeting', 'fd/1on1'] })).toEqual(['c', 'a']);
  });

  it('type, exact tag, and limit', () => {
    expect(ids({ type: 'handwritten' })).toEqual(['c']);
    expect(ids({ tag: 'home' })).toEqual(['c']);
    expect(ids({ tag: 'work' })).toEqual(['a']);
    expect(ids({ limit: 2 })).toEqual(['d', 'b']);
  });

  it('tags are compared in the standard spelling', () => {
    expect(localNotes([row('x', { tags: ['Work/Planning'] })], { under: 'work' }).map((r) => r.id)).toEqual(['x']);
  });

  it('no rows: an empty list, not a crash', () => {
    expect(localNotes(null, {})).toEqual([]);
  });
});

/** A server holding `notes` (full notes). `failAfter` makes the nth request and all later ones fail. */
function server(notes, { failAfter = Infinity } = {}) {
  const calls = [];
  let n = 0;
  return {
    calls,
    query: ({ query, variables, fetchPolicy }) => {
      n += 1;
      expect(fetchPolicy).toBe('no-cache');
      if (n > failAfter) return Promise.reject(new TypeError('Failed to fetch'));
      if (query === LIBRARY_ROWS) {
        calls.push('rows');
        return Promise.resolve({ data: {
          notes: notes.map(({ content, ...rest }) => ({ __typename: 'Note', ...rest })),
          noteTags: [...new Set(notes.flatMap((x) => x.tags))].sort(),
        } });
      }
      expect(query).toBe(GET_NOTE_BY_ID);
      calls.push(`body ${variables.id}`);
      const note = notes.find((x) => x.id === variables.id);
      return Promise.resolve({ data: { note: note ? { __typename: 'Note', ...note } : null } });
    },
  };
}
const full = (id, over = {}) => ({ ...row(id, over), content: over.content ?? `body of ${id}` });

describe('syncLibrary', () => {
  it('keeps every row, the tags, and the bodies that belong on the device', async () => {
    const copy = device();
    const notes = [full('a', { tags: ['work'] }), full('locked', { isLocked: true, content: 'SECRET' }), full('sk', { type: 'handwritten', content: 'INK' })];
    const result = await syncLibrary({ client: server(notes), copy, now: () => NOW });

    expect(result).toMatchObject({ ok: true, fetched: 2, removed: 0 });
    const lib = (await copy.get(LIBRARY_KEY)).value;
    expect(lib.rows.map((r) => r.id)).toEqual(['a', 'locked', 'sk']);
    expect(lib.rows[0].__typename).toBeUndefined();
    expect(lib.tags).toEqual(['work']);
    expect(lib.readAt).toBe(NOW);
    expect(Object.keys(lib.kept).sort()).toEqual(['a', 'sk']);
    expect((await copy.get(noteKey('a'))).value).toMatchObject({ __typename: 'Note', id: 'a', content: 'body of a', isLocked: false });
    // D6: the locked note is in the list, and its body is nowhere on the device.
    expect(await copy.get(noteKey('locked'))).toBeNull();
    const everything = JSON.stringify(await Promise.all((await copy.keys()).map((k) => copy.get(k))));
    expect(everything).not.toContain('SECRET');
  });

  it('a sealed note keeps no text at all on the device, even if a preview were sent for it', async () => {
    const copy = device();
    const notes = [full('locked', { isLocked: true, preview: 'SECRET PREVIEW', content: 'x' }), full('enc', { isEncrypted: true, preview: 'SECRET PREVIEW', content: 'x' })];
    await syncLibrary({ client: server(notes), copy, now: () => NOW });
    const lib = (await copy.get(LIBRARY_KEY)).value;
    expect(lib.rows.map((r) => r.preview)).toEqual([null, null]);
    expect(JSON.stringify(lib)).not.toContain('SECRET');
  });

  it('a second pass fetches only what changed', async () => {
    const copy = device();
    const notes = [full('a'), full('b')];
    await syncLibrary({ client: server(notes), copy, now: () => NOW });
    notes[1] = full('b', { updatedAt: ago(0), content: 'b, edited' });
    const client = server(notes);
    const result = await syncLibrary({ client, copy, now: () => NOW });

    expect(client.calls).toEqual(['rows', 'body b']);
    expect(result.fetched).toBe(1);
    expect((await copy.get(noteKey('b'))).value.content).toBe('b, edited');
  });

  it('a note locked since loses its body here at once (D6)', async () => {
    const copy = device();
    await syncLibrary({ client: server([full('a'), full('c')]), copy, now: () => NOW });
    const result = await syncLibrary({ client: server([full('a'), full('c', { isLocked: true })]), copy, now: () => NOW });

    expect(result.removed).toBe(1);
    expect(await copy.get(noteKey('c'))).toBeNull();
    expect(Object.keys((await copy.get(LIBRARY_KEY)).value.kept)).toEqual(['a']);
  });

  it(`a note the server no longer lists is held for ${HELD_DAYS} days, not removed (D9)`, async () => {
    const copy = device();
    await syncLibrary({ client: server([full('a'), full('b', { title: 'Written after the backup' })]), copy, now: () => NOW });
    // The server comes back without `b`: deleted, or restored from an older backup.
    const result = await syncLibrary({ client: server([full('a')]), copy, now: () => NOW });

    expect(result).toMatchObject({ removed: 0, held: 1 });
    expect((await copy.get(noteKey('b'))).value.content).toBe('body of b');
    const lib = (await copy.get(LIBRARY_KEY)).value;
    expect(Object.keys(lib.kept)).toEqual(['a']);
    expect(lib.held.b).toMatchObject({ since: NOW, row: { title: 'Written after the backup' } });

    // Still held a week later; gone after the hold.
    await syncLibrary({ client: server([full('a')]), copy, now: () => NOW + 7 * DAY });
    expect(await copy.get(noteKey('b'))).not.toBeNull();
    const late = await syncLibrary({ client: server([full('a')]), copy, now: () => NOW + (HELD_DAYS + 1) * DAY });
    expect(late.removed).toBe(1);
    expect(await copy.get(noteKey('b'))).toBeNull();
    expect((await copy.get(LIBRARY_KEY)).value.held).toEqual({});
  });

  it('a held note the server lists again is an ordinary kept note again', async () => {
    const copy = device();
    await syncLibrary({ client: server([full('a'), full('b')]), copy, now: () => NOW });
    await syncLibrary({ client: server([full('a')]), copy, now: () => NOW });
    await syncLibrary({ client: server([full('a'), full('b')]), copy, now: () => NOW });
    const lib = (await copy.get(LIBRARY_KEY)).value;
    expect(lib.held).toEqual({});
    expect(Object.keys(lib.kept).sort()).toEqual(['a', 'b']);
  });

  it('a body newer than the server\'s copy is not overwritten, and is marked ahead (D9)', async () => {
    const copy = device();
    await syncLibrary({ client: server([full('a', { updatedAt: ago(0), content: 'this morning' })]), copy, now: () => NOW });
    // Restored from last night's backup: the same note, older.
    const client = server([full('a', { updatedAt: ago(1), content: 'last night' })]);
    await syncLibrary({ client, copy, now: () => NOW });

    expect(client.calls).toEqual(['rows']);
    expect((await copy.get(noteKey('a'))).value.content).toBe('this morning');
    expect((await copy.get(LIBRARY_KEY)).value.ahead).toEqual({ a: { server: ago(1), device: ago(0) } });

    // The file holds both kinds, each saying where it stands.
    await syncLibrary({ client: server([full('a', { updatedAt: ago(1) }), full('b')]), copy, now: () => NOW });
    await syncLibrary({ client: server([full('a', { updatedAt: ago(1) }), full('L', { isLocked: true })]), copy, now: () => NOW });
    const lib = (await copy.get(LIBRARY_KEY)).value;
    const file = await exportDevice(copy, lib, NOW);
    expect(file.notes.map((n) => [n.id, n.status, n.content])).toEqual([['a', 'ahead', 'this morning'], ['b', 'held', 'body of b']]);
    expect(file.notOnDevice).toEqual([{ id: 'L', title: 'Note L', type: 'markdown', why: 'locked' }]);
    expect(deviceSummary(lib)).toMatchObject({ notes: 1, sketches: 0, sealed: 1, held: 1, ahead: 1, waiting: 0, sketchesNotKept: 0 });
  });

  it('the body answer is checked again: a note locked between the two reads is not kept', async () => {
    const copy = device();
    const notes = [full('a')];
    const client = server(notes);
    const original = client.query;
    client.query = (args) => {
      if (args.query === GET_NOTE_BY_ID) return Promise.resolve({ data: { note: { ...full('a'), isLocked: true, content: 'SECRET' } } });
      return original(args);
    };
    await syncLibrary({ client, copy, now: () => NOW });
    expect(await copy.get(noteKey('a'))).toBeNull();
  });

  it('server down from the start: nothing changes, and it says it did not work', async () => {
    const copy = device();
    await syncLibrary({ client: server([full('a')]), copy, now: () => NOW });
    const result = await syncLibrary({ client: server([], { failAfter: 0 }), copy, now: () => NOW + 1 });

    expect(result.ok).toBe(false);
    const lib = (await copy.get(LIBRARY_KEY)).value;
    expect(lib.rows.map((r) => r.id)).toEqual(['a']);
    expect(lib.readAt).toBe(NOW);
  });

  it('server goes away part way: the rows are current and the bodies fetched so far are recorded', async () => {
    const copy = device();
    const result = await syncLibrary({ client: server([full('a'), full('b'), full('c')], { failAfter: 2 }), copy, now: () => NOW });

    expect(result.ok).toBe(false);
    const lib = (await copy.get(LIBRARY_KEY)).value;
    expect(lib.rows).toHaveLength(3);
    expect(Object.keys(lib.kept)).toEqual(['a']);
    expect((await copy.get(noteKey('a'))).value.content).toBe('body of a');
  });

  it('no client or no store: does nothing', async () => {
    expect((await syncLibrary({ client: null, copy: device() })).ok).toBe(false);
    expect((await syncLibrary({ client: server([]), copy: null })).ok).toBe(false);
  });
});

describe('rememberSaved and rememberOpened', () => {
  it('a save the server took updates the kept note and its row without a download', async () => {
    const copy = device();
    await syncLibrary({ client: server([full('a')]), copy, now: () => NOW });
    const kept = await rememberSaved(copy, { id: 'a', title: 'New title', content: 'new body', tags: ['x'], updatedAt: 'u2' });

    expect(kept).toBe(true);
    expect((await copy.get(noteKey('a'))).value).toMatchObject({ title: 'New title', content: 'new body', tags: ['x'], updatedAt: 'u2' });
    const lib = (await copy.get(LIBRARY_KEY)).value;
    expect(lib.kept.a).toEqual({ updatedAt: 'u2', chars: 8 });
    expect(lib.rows[0]).toMatchObject({ title: 'New title', tags: ['x'], updatedAt: 'u2' });
    // So the next sync has nothing to fetch for it.
    const client = server([full('a', { title: 'New title', content: 'new body', tags: ['x'], updatedAt: 'u2' })]);
    await syncLibrary({ client, copy, now: () => NOW });
    expect(client.calls).toEqual(['rows']);
  });

  it('a note whose body is not kept here is left for the sync (answers false)', async () => {
    const copy = device();
    await syncLibrary({ client: server([full('a')]), copy, now: () => NOW });
    expect(await rememberSaved(copy, { id: 'new1', title: 't', content: 'c', tags: [], updatedAt: 'u1' })).toBe(false);
    expect(await copy.get(noteKey('new1'))).toBeNull();
    expect(await rememberSaved(null, { id: 'a' })).toBe(false);
  });

  it('opening is recorded at most once a day', async () => {
    const copy = device();
    await rememberOpened(copy, 'a', NOW);
    await rememberOpened(copy, 'a', NOW + 1000);
    expect((await copy.get(OPENED_KEY)).value).toEqual({ a: NOW });
    await rememberOpened(copy, 'a', NOW + 2 * DAY);
    expect((await copy.get(OPENED_KEY)).value).toEqual({ a: NOW + 2 * DAY });
  });
});

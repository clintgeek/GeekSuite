/**
 * The ink page kept on this device (DOCS/OFFLINE_PLAN.md A4). With the server
 * down a day used to open to "couldn't load the page". It now opens to the
 * copy the device kept, and ink drawn on it is saved against the version that
 * copy was read at.
 */
import { describe, expect, it } from 'vitest';
import { createSavedCopy } from '@geeksuite/offline';
import { DayNoteStore } from '../../store/dayNoteStore.js';
import { CREATE_DAY_NOTE, FIND_DAY_NOTE, SAVE_DAY_NOTE } from '../../graphql/documents.js';
import { dayInkWaitingKey, dayNoteKey } from '../../offline/savedCopy.js';

const DAY = '2026-11-20';
const INK = (n) => `{"store":{"shape:${n}":{"typeName":"shape"}}}`;
const NOTE = (over = {}) => ({ id: 'n1', content: INK(1), createdAt: '2026-11-20T08:00:00.000Z', updatedAt: 'u1', ...over });
const down = () => Promise.reject(new TypeError('Failed to fetch'));

/** A device store with no IndexedDB behind it: lasts as long as the object. */
const device = () => createSavedCopy({ app: 'geekday', userId: 'chef', factory: null });

function client({ find, save, create } = {}) {
  const calls = [];
  return {
    calls,
    query: ({ query }) => {
      expect(query).toBe(FIND_DAY_NOTE);
      calls.push('find');
      return find();
    },
    mutate: ({ mutation, variables }) => {
      calls.push({ op: mutation === CREATE_DAY_NOTE ? 'create' : 'save', variables });
      expect([CREATE_DAY_NOTE, SAVE_DAY_NOTE]).toContain(mutation);
      return mutation === CREATE_DAY_NOTE ? create() : save();
    },
  };
}

const makeStore = (c, copy) => new DayNoteStore({ client: c, dayKey: DAY, getCopy: () => copy, setTimer: () => 1, clearTimer: () => {} });

describe('the ink page kept on the device', () => {
  it('a page read from the server is written to the device', async () => {
    const copy = device();
    const store = makeStore(client({ find: () => Promise.resolve({ data: { notes: [NOTE()] } }) }), copy);
    await store.load();

    const kept = (await copy.get(dayNoteKey(DAY))).value;
    expect(kept).toMatchObject({ noteId: 'n1', content: INK(1), updatedAt: 'u1' });
    expect(kept.readAt).toBeGreaterThan(0);
    expect(store.getState()).toMatchObject({ phase: 'ready', fromDevice: false });
  });

  it('a day with no page is kept as "no page", so it opens blank rather than as an error', async () => {
    const copy = device();
    await makeStore(client({ find: () => Promise.resolve({ data: { notes: [] } }) }), copy).load();
    expect((await copy.get(dayNoteKey(DAY))).value).toMatchObject({ noteId: null, content: null });

    const store = makeStore(client({ find: down }), copy);
    await store.load();
    expect(store.getState()).toMatchObject({ phase: 'ready', content: null, noteId: null, fromDevice: true });
  });

  it('server down: the page opens from the device, marked as its copy, with the time it was read', async () => {
    const copy = device();
    await copy.put(dayNoteKey(DAY), { noteId: 'n1', content: INK(1), updatedAt: 'u1', readAt: 1_000 });
    const store = makeStore(client({ find: down }), copy);
    await store.load();

    expect(store.getState()).toMatchObject({ phase: 'ready', noteId: 'n1', content: INK(1), fromDevice: true, asOf: 1_000 });
  });

  it('server down and nothing kept: the load error, as before', async () => {
    const store = makeStore(client({ find: down }), device());
    await store.load();
    expect(store.getState().phase).toBe('loadError');
  });

  it('no saved copy at all (nobody signed in): the load error, no crash', async () => {
    const store = makeStore(client({ find: down }), null);
    await store.load();
    expect(store.getState().phase).toBe('loadError');
  });

  it('server up: its answer replaces the device copy; the canvas reloads only if the ink differs', async () => {
    const copy = device();
    await copy.put(dayNoteKey(DAY), { noteId: 'n1', content: INK(1), updatedAt: 'u1', readAt: 1_000 });
    let answer;
    const store = makeStore(client({ find: () => new Promise((resolve) => { answer = resolve; }) }), copy);
    const loading = store.load();
    await store.restoring;
    expect(store.getState()).toMatchObject({ phase: 'ready', fromDevice: true });
    const shownAt = store.getState().revision;

    answer({ data: { notes: [NOTE()] } });
    await loading;
    expect(store.getState()).toMatchObject({ fromDevice: false, content: INK(1) });
    expect(store.getState().revision).toBe(shownAt);

    answer = null;
    const again = makeStore(client({ find: () => Promise.resolve({ data: { notes: [NOTE({ content: INK(2), updatedAt: 'u2' })] } }) }), copy);
    await again.load();
    expect(again.getState().content).toBe(INK(2));
    expect((await copy.get(dayNoteKey(DAY))).value).toMatchObject({ content: INK(2), updatedAt: 'u2' });
  });

  it('ink drawn on the device copy is saved against the version that copy was read at', async () => {
    const copy = device();
    await copy.put(dayNoteKey(DAY), { noteId: 'n1', content: INK(1), updatedAt: 'u1', readAt: 1_000 });
    const c = client({ find: down, save: () => Promise.resolve({ data: { updateNote: { id: 'n1', updatedAt: 'u2' } } }) });
    const store = makeStore(c, copy);
    await store.load();

    store.write(INK(2));
    await new Promise((r) => setTimeout(r, 0));
    const save = c.calls.find((call) => call.op === 'save');
    expect(save.variables).toMatchObject({ id: 'n1', content: INK(2), baseUpdatedAt: 'u1' });
    // The server took it: the device copy now holds the new ink and version.
    expect((await copy.get(dayNoteKey(DAY))).value).toMatchObject({ content: INK(2), updatedAt: 'u2' });
    expect(store.getState().fromDevice).toBe(false);
  });

  it('ink that could not be saved does not overwrite the device copy', async () => {
    const copy = device();
    await copy.put(dayNoteKey(DAY), { noteId: 'n1', content: INK(1), updatedAt: 'u1', readAt: 1_000 });
    const store = makeStore(client({ find: down, save: down }), copy);
    await store.load();
    store.write(INK(2));
    await new Promise((r) => setTimeout(r, 0));

    expect(store.getState().save).toBe('error');
    expect((await copy.get(dayNoteKey(DAY))).value).toMatchObject({ content: INK(1), updatedAt: 'u1', readAt: 1_000 });
  });
});

/** Ink the server never accepted (DOCS/OFFLINE_PLAN.md B4). */
describe('ink drawn while the server is down', () => {
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  it('is on the device after it is drawn, and is the page after a "reload", still unsent', async () => {
    const copy = device();
    const first = makeStore(client({ find: () => Promise.resolve({ data: { notes: [NOTE()] } }), save: down }), copy);
    await first.load();
    first.write(INK(2));
    await settle();
    await first.persistNow();
    expect((await copy.get(dayInkWaitingKey(DAY))).value).toMatchObject({ content: INK(2), noteId: 'n1', baseUpdatedAt: 'u1' });

    // The app again, the server still down.
    const c = client({ find: down, save: down });
    const second = makeStore(c, copy);
    await second.load();
    await settle();
    expect(second.getState()).toMatchObject({ phase: 'ready', content: INK(2), noteId: 'n1' });
    expect(second.hasUnsaved()).toBe(true);
  });

  it('is sent when the server is back, against the version it was drawn on, and then nothing waits', async () => {
    const copy = device();
    await copy.put(dayInkWaitingKey(DAY), { content: INK(2), noteId: 'n1', baseUpdatedAt: 'u1', at: 1 });
    const c = client({
      find: () => Promise.resolve({ data: { notes: [NOTE()] } }),
      save: () => Promise.resolve({ data: { updateNote: { updatedAt: 'u2' } } }),
    });
    const store = makeStore(c, copy);
    await store.load();
    await settle();
    await settle();

    const saves = c.calls.filter((x) => x.op === 'save');
    expect(saves.length).toBe(1);
    expect(saves[0].variables).toMatchObject({ id: 'n1', content: INK(2), baseUpdatedAt: 'u1' });
    expect(store.getState()).toMatchObject({ content: INK(2), save: 'saved' });
    expect(store.hasUnsaved()).toBe(false);
    expect(await copy.get(dayInkWaitingKey(DAY))).toBeNull();
    // The server's older page did not replace it on the way.
    expect((await copy.get(dayNoteKey(DAY))).value.content).toBe(INK(2));
  });

  it('first ink on a new day, made while down, creates the page when the server is back', async () => {
    const copy = device();
    await copy.put(dayInkWaitingKey(DAY), { content: INK(5), noteId: null, baseUpdatedAt: null, at: 1 });
    const c = client({
      find: () => Promise.resolve({ data: { notes: [] } }),
      create: () => Promise.resolve({ data: { createNote: { id: 'n9', updatedAt: 'u1' } } }),
    });
    const store = makeStore(c, copy);
    await store.load();
    await settle();
    await settle();
    expect(c.calls.filter((x) => x.op === 'create').length).toBe(1);
    expect(store.getState()).toMatchObject({ noteId: 'n9', content: INK(5), save: 'saved' });
    expect(await copy.get(dayInkWaitingKey(DAY))).toBeNull();
  });

  it('the page changed elsewhere meanwhile: the conflict choice, and the ink stays on the device until it is made', async () => {
    const copy = device();
    await copy.put(dayInkWaitingKey(DAY), { content: INK(2), noteId: 'n1', baseUpdatedAt: 'u1', at: 1 });
    const conflict = { graphQLErrors: [{ extensions: { code: 'CONFLICT', serverNote: { content: INK(7), updatedAt: 'u3' } } }] };
    const store = makeStore(client({ find: down, save: () => Promise.reject(conflict) }), copy);
    await store.load();
    await settle();
    await settle();
    expect(store.getState().save).toBe('conflict');
    expect(await copy.get(dayInkWaitingKey(DAY))).not.toBeNull();
    store.resolveConflict('theirs');
    await settle();
    expect(await copy.get(dayInkWaitingKey(DAY))).toBeNull();
    expect(store.getState().content).toBe(INK(7));
  });
});


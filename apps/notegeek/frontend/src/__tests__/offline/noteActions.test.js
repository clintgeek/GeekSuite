/**
 * Pin, archive and delete while the server can't be reached
 * (DOCS/OFFLINE_PLAN.md B5, second part).
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { savedCopyFor } from '../../offline/savedCopy.js';
import {
  applyNoteActions, applyNoteActionsToRows, waitingPinFor, currentNoteActions, ensureNoteActions, isQueueable, refusedActionWords, runOrQueue, undoQueued,
} from '../../offline/noteActions.js';
import { SET_NOTE_PINNED } from '../../graphql/pinNote';
import { ARCHIVE_NOTES } from '../../graphql/archive';
import { DELETE_NOTE } from '../../graphql/mutations';

const down = () => Promise.reject(new TypeError('Failed to fetch'));
const refusal = (message) => Promise.reject({ message, graphQLErrors: [{ message, extensions: { code: 'BAD_USER_INPUT' } }] });
const opOf = (mutation) => (mutation === SET_NOTE_PINNED ? 'pin' : mutation === ARCHIVE_NOTES ? 'archive' : mutation === DELETE_NOTE ? 'delete' : 'other');

function server(handler) {
  const calls = [];
  return { calls, mutate: ({ mutation, variables }) => { calls.push([opOf(mutation), variables]); return handler(opOf(mutation), variables); } };
}
const ok = () => Promise.resolve({ data: {} });
const pin = (id, pinned) => ({ op: 'setNotePinned', vars: { id, pinned }, mergeKey: `pin:${id}`, label: `Note ${id}`, local: { at: 'now' } });

let user = 0;
beforeEach(() => { user += 1; savedCopyFor(`actor-${user}`); globalThis.reportReachability?.(true); });
afterEach(() => { currentNoteActions()?.stop(); savedCopyFor(null); globalThis.reportReachability?.(true); });

describe('runOrQueue', () => {
  it('server unreachable: the change waits on the device and the caller is told it is queued', async () => {
    const client = server(down);
    const result = await runOrQueue(client, { send: () => client.mutate({ mutation: SET_NOTE_PINNED, variables: { id: 'n1', pinned: true } }), entry: pin('n1', true) });
    expect(result.queued).toBe(true);
    expect(currentNoteActions().getState().waiting).toBe(1);
  });

  it('once known to be down, nothing is tried; a second pin of the same note replaces the first', async () => {
    const client = server(down);
    // (The test setup drops the app's own reachability reports, so the test says it.)
    globalThis.reportReachability(false);
    await runOrQueue(client, { send: () => client.mutate({ mutation: SET_NOTE_PINNED, variables: { id: 'n1', pinned: true } }), entry: pin('n1', true) });
    const tried = client.calls.length;
    expect(tried).toBe(0);
    await runOrQueue(client, { send: () => client.mutate({ mutation: SET_NOTE_PINNED, variables: { id: 'n1', pinned: false } }), entry: pin('n1', false) });
    expect(client.calls.length).toBe(tried);
    const { entries } = currentNoteActions().getState();
    expect(entries.map((e) => e.vars)).toEqual([{ id: 'n1', pinned: false }]);
  });

  it('a refusal is not queued: the caller gets the error', async () => {
    const client = server(() => refusal('Note is locked'));
    await expect(runOrQueue(client, { send: () => client.mutate({ mutation: ARCHIVE_NOTES, variables: { ids: ['n1'] } }), entry: { op: 'archiveNotes', vars: { ids: ['n1'] } } }))
      .rejects.toMatchObject({ message: 'Note is locked' });
    expect(ensureNoteActions(client).getState().waiting).toBe(0);
    expect(isQueueable({ networkError: { statusCode: 401 } })).toBe(false);
    expect(isQueueable({ networkError: { statusCode: 503 } })).toBe(true);
  });

  it('server up: the request is made and nothing is queued', async () => {
    const client = server(ok);
    const result = await runOrQueue(client, { send: () => client.mutate({ mutation: DELETE_NOTE, variables: { id: 'n1' } }), entry: { op: 'deleteNote', vars: { id: 'n1' } } });
    expect(result.queued).toBeUndefined();
    expect(client.calls).toEqual([['delete', { id: 'n1' }]]);
    expect(currentNoteActions().getState().waiting).toBe(0);
  });
});

describe('when the server answers again', () => {
  it('everything is sent in the order it was made, once; a delete of a note already gone counts as done', async () => {
    const off = server(down);
    globalThis.reportReachability(false);
    await runOrQueue(off, { send: () => off.mutate({ mutation: SET_NOTE_PINNED, variables: { id: 'n1', pinned: true } }), entry: pin('n1', true) });
    await runOrQueue(off, { send: down, entry: { op: 'archiveNotes', vars: { ids: ['n2', 'n3'] }, label: '2 notes' } });
    await runOrQueue(off, { send: down, entry: { op: 'deleteNote', vars: { id: 'n4' }, label: 'Old' } });

    const up = server((op) => (op === 'delete' ? refusal('Note not found') : ok()));
    ensureNoteActions(up);
    expect(await currentNoteActions().flush()).toBe('done');
    expect(up.calls).toEqual([['pin', { id: 'n1', pinned: true }], ['archive', { ids: ['n2', 'n3'] }], ['delete', { id: 'n4' }]]);
    const state = currentNoteActions().getState();
    expect(state.waiting).toBe(0);
    expect(state.parked).toBe(0);
  });

  it('a change the server refuses on the way out is kept and named, and the rest go', async () => {
    const off = server(down);
    globalThis.reportReachability(false);
    await runOrQueue(off, { send: () => off.mutate({ mutation: ARCHIVE_NOTES, variables: { ids: ['n1'] } }), entry: { op: 'archiveNotes', vars: { ids: ['n1'] }, label: 'Garage' } });
    await runOrQueue(off, { send: down, entry: pin('n2', true) });
    const up = server((op) => (op === 'archive' ? refusal('Note is locked.') : ok()));
    ensureNoteActions(up);
    await currentNoteActions().flush();
    const parked = currentNoteActions().getState().entries.filter((e) => e.state === 'parked');
    expect(parked.length).toBe(1);
    expect(refusedActionWords(parked[0])).toBe('Couldn’t archive “Garage”: Note is locked.');
    expect(up.calls.map((c) => c[0])).toEqual(['archive', 'pin']);
  });

  it('Undo takes a change that has not been sent off the queue', async () => {
    const off = server(down);
    const { seq } = await runOrQueue(off, { send: () => off.mutate({ mutation: DELETE_NOTE, variables: { id: 'n1' } }), entry: { op: 'deleteNote', vars: { id: 'n1' } } });
    expect(await undoQueued(seq)).toBe(true);
    expect(currentNoteActions().getState().waiting).toBe(0);
    expect(await undoQueued(seq)).toBe(false);
  });
});

describe('applyNoteActions', () => {
  const library = { rows: [{ id: 'n1', title: 'A', pinned: false }, { id: 'n2', title: 'B', pinned: true }, { id: 'n3', title: 'C', pinned: false }], tags: [], kept: {} };

  it('a pinned note is pinned, an archived or deleted one is off the list; the library itself is not changed', () => {
    const out = applyNoteActions(library, [
      { op: 'setNotePinned', vars: { id: 'n1', pinned: true }, local: { at: 'T' } },
      { op: 'setNotePinned', vars: { id: 'n2', pinned: false } },
      { op: 'deleteNote', vars: { id: 'n3' } },
    ]);
    expect(out.rows).toEqual([{ id: 'n1', title: 'A', pinned: true, pinnedAt: 'T' }, { id: 'n2', title: 'B', pinned: false, pinnedAt: null }]);
    expect(library.rows.length).toBe(3);
    expect(applyNoteActions(library, [{ op: 'archiveNotes', vars: { ids: ['n1', 'n2'] } }]).rows.map((r) => r.id)).toEqual(['n3']);
  });

  it('a change the server refused is not shown as done', () => {
    expect(applyNoteActions(library, [{ op: 'deleteNote', vars: { id: 'n3' }, state: 'parked' }])).toBe(library);
  });

  it('nothing waiting: the same object, so nothing re-renders', () => {
    expect(applyNoteActions(library, [])).toBe(library);
  });
});

describe('a list a screen already holds (the server\'s cached page)', () => {
  const rows = [{ id: 'n2', title: 'B', pinned: true }, { id: 'n1', title: 'A', pinned: false }, { id: 'n7', title: 'G', pinned: false }, { id: 'n5', title: 'E', pinned: false }];

  it('an archived note leaves it and a newly pinned one joins the pinned ones at the top', () => {
    const out = applyNoteActionsToRows(rows, [
      { op: 'archiveNotes', vars: { ids: ['n7'] } },
      { op: 'setNotePinned', vars: { id: 'n5', pinned: true } },
    ]);
    expect(out.map((r) => r.id)).toEqual(['n2', 'n5', 'n1']);
  });

  it('nothing waiting: the same array', () => {
    expect(applyNoteActionsToRows(rows, [])).toBe(rows);
  });

  it('the pin a note is waiting for is the newest one; a refused one does not count', () => {
    const entries = [
      { op: 'setNotePinned', vars: { id: 'n5', pinned: true }, local: { at: 'T' } },
      { op: 'setNotePinned', vars: { id: 'n1', pinned: true }, state: 'parked' },
    ];
    expect(waitingPinFor('n5', entries)).toEqual({ pinned: true, pinnedAt: 'T' });
    expect(waitingPinFor('n1', entries)).toBeUndefined();
    expect(waitingPinFor('n9', entries)).toBeUndefined();
  });
});


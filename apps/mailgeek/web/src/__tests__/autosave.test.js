// The autosave on its own (DRAFTS_SPEC §4, §10, [N4]): when a save goes out,
// what happens to the local copy, and what each answer does. Fake timers, a
// fake draft client and an in-memory local store; nothing touches a network.
import { AUTOSAVE_MS, createAutosave, createDraftClient, statusText } from '../draftClient.js';
import { createLocalDrafts } from '../localDrafts.js';
import { fakeIndexedDb } from './fakeIndexedDb.js';

const ID = '11111111-1111-4111-8111-000000000001';
const ok = { ok: true, savedAt: '2026-12-26T12:00:00.000Z', cleaned: true };

function setup(answers = []) {
  const kept = new Map();
  const local = { put: vi.fn((r) => { kept.set(r.draftId, r); }), remove: vi.fn((id) => { kept.delete(id); }) };
  const saves = [];
  const client = { save: vi.fn(async (draftId, fields) => { saves.push(fields); return answers.shift() || ok; }) };
  const statuses = [];
  const auto = createAutosave({ draftId: ID, client, local, onStatus: (s) => statuses.push(s.kind) });
  return { auto, client, local, kept, saves, statuses };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

test('nothing is saved until an edit; then one save, 3 s after the LAST edit', async () => {
  const s = setup();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(s.client.save).not.toHaveBeenCalled();
  s.auto.edited({ text: 'a' });
  await vi.advanceTimersByTimeAsync(2000);
  s.auto.edited({ text: 'ab' });
  await vi.advanceTimersByTimeAsync(AUTOSAVE_MS - 1);
  expect(s.client.save).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(s.saves).toEqual([{ text: 'ab' }]);
  expect(s.statuses).toEqual(['saving', 'saved']);
  expect(s.kept.size).toBe(0); // confirmed: the local copy is cleared
  expect(s.auto.hasUnsaved()).toBe(false);
});

test('flush saves at once; with nothing unsaved it does nothing', async () => {
  const s = setup();
  s.auto.flush();
  expect(s.client.save).not.toHaveBeenCalled();
  s.auto.edited({ text: 'a' });
  s.auto.flush();
  await vi.advanceTimersByTimeAsync(0);
  expect(s.saves).toEqual([{ text: 'a' }]);
  await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
  expect(s.client.save).toHaveBeenCalledTimes(1); // the timer it replaced does not fire as well
});

test('an edit made while a save is in flight keeps the local copy and is saved next; never two saves at once', async () => {
  const s = setup();
  let release;
  s.client.save.mockImplementationOnce(async (id, fields) => { s.saves.push(fields); await new Promise((r) => { release = r; }); return ok; });
  s.auto.edited({ text: 'one' });
  await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
  s.auto.edited({ text: 'two' });
  await vi.advanceTimersByTimeAsync(1000);
  release();
  await vi.advanceTimersByTimeAsync(0);
  expect(s.client.save).toHaveBeenCalledTimes(1);
  expect(s.kept.get(ID).fields).toEqual({ text: 'two' }); // the confirmed save was older than this edit
  await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
  expect(s.saves).toEqual([{ text: 'one' }, { text: 'two' }]);
  expect(s.kept.size).toBe(0);

  // and when the timer fires DURING a save, the newer edit goes out as soon as that save ends
  let release2;
  s.client.save.mockImplementationOnce(async (id, fields) => { s.saves.push(fields); await new Promise((r) => { release2 = r; }); return ok; });
  s.auto.edited({ text: 'three' });
  await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
  s.auto.edited({ text: 'four' });
  await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
  expect(s.client.save).toHaveBeenCalledTimes(3);
  release2();
  await vi.advanceTimersByTimeAsync(0);
  expect(s.saves.slice(2)).toEqual([{ text: 'three' }, { text: 'four' }]);
  expect(s.kept.size).toBe(0);
});

test('a failed save keeps the local copy and is tried again on the next edit or flush, not on a timer', async () => {
  const s = setup([{ ok: false, kind: 'failed' }, { ok: false, kind: 'invalid', code: 'bad_recipient' }]);
  s.auto.edited({ text: 'a' });
  await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
  expect(s.statuses.at(-1)).toBe('failed');
  expect(s.kept.size).toBe(1);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(s.client.save).toHaveBeenCalledTimes(1);
  s.auto.flush();
  await vi.advanceTimersByTimeAsync(0);
  expect(s.client.save).toHaveBeenCalledTimes(2);
  expect(s.statuses.at(-1)).toBe('failed'); // a half-typed address: still only the local copy
  s.auto.edited({ text: 'ab' });
  await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
  expect(s.statuses.at(-1)).toBe('saved');
  expect(s.kept.size).toBe(0);
});

test('409 draft_closed stops saving for good and clears the local copy', async () => {
  const s = setup([{ ok: false, kind: 'closed', reason: 'discarded' }]);
  s.auto.edited({ text: 'a' });
  await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
  expect(s.kept.size).toBe(0);
  s.auto.edited({ text: 'ab' });
  s.auto.flush();
  await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
  expect(s.client.save).toHaveBeenCalledTimes(1);
  expect(s.local.put).toHaveBeenCalledTimes(1);
});

test('pause holds every save (Send pressed); resume saves what was edited; stop ends it and drops the local copy', async () => {
  const s = setup();
  s.auto.edited({ text: 'a' });
  s.auto.pause();
  s.auto.flush();
  await vi.advanceTimersByTimeAsync(AUTOSAVE_MS * 2);
  expect(s.client.save).not.toHaveBeenCalled();
  expect(s.kept.size).toBe(1);
  s.auto.resume();
  await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
  expect(s.client.save).toHaveBeenCalledTimes(1);
  s.auto.edited({ text: 'ab' });
  s.auto.stop();
  await vi.advanceTimersByTimeAsync(AUTOSAVE_MS * 2);
  s.auto.resume();
  s.auto.flush();
  await vi.advanceTimersByTimeAsync(AUTOSAVE_MS * 2);
  expect(s.client.save).toHaveBeenCalledTimes(1);
  expect(s.kept.size).toBe(0);
});

test('W27 [N4] (the autosave itself) a 413 → exactly one PUT, no retry timer, local copy kept; the next edit sends one new PUT', async () => {
  const s = setup([{ ok: false, kind: 'too_long' }, { ok: false, kind: 'too_long' }]);
  s.auto.edited({ text: 'long' });
  await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
  expect(s.client.save).toHaveBeenCalledTimes(1);
  expect(s.statuses.at(-1)).toBe('too_long');
  expect(vi.getTimerCount()).toBe(0);
  s.auto.flush(); // Compose closed, page hidden: still nothing
  await vi.advanceTimersByTimeAsync(60_000);
  expect(s.client.save).toHaveBeenCalledTimes(1);
  expect(s.kept.get(ID).fields).toEqual({ text: 'long' });
  s.auto.edited({ text: 'longer' });
  await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
  expect(s.client.save).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(s.client.save).toHaveBeenCalledTimes(2);
});

test('the status line: what each state reads as', () => {
  expect(statusText({ kind: 'idle' })).toBe('');
  expect(statusText({ kind: 'saving' })).toBe('Saving…');
  expect(statusText({ kind: 'saved', at: Date.UTC(2026, 11, 26, 19, 42) })).toMatch(/^Saved \d{1,2}[:.]\d{2}/);
  expect(statusText({ kind: 'saved', at: 0 }, { files: 2 })).toMatch(/ · attached files not saved$/);
  expect(statusText({ kind: 'failed' })).toBe('Not saved — will retry');
  expect(statusText({ kind: 'too_long' })).toBe('Too long to save to the server · kept on this device');
  expect(statusText({ kind: 'closed', reason: 'sent' })).toBe('Sent');
  expect(statusText({ kind: 'closed', reason: 'discarded' })).toBe('Discarded');
});

test('the draft client: every answer of PUT /api/drafts becomes one plain result; nothing throws', async () => {
  vi.useRealTimers();
  const fail = (status, data) => Object.assign(new Error('x'), { response: { status, data } });
  const http = { put: vi.fn(), delete: vi.fn(), get: vi.fn() };
  const c = createDraftClient(http);
  http.put.mockResolvedValueOnce({ data: { draftId: ID, savedAt: 't', cleaned: false } });
  expect(await c.save(ID, { text: 'a' })).toEqual({ ok: true, savedAt: 't', cleaned: false });
  expect(http.put).toHaveBeenCalledWith(`/drafts/${ID}`, { text: 'a' });
  http.put.mockRejectedValueOnce(fail(409, { error: 'draft_closed', reason: 'discarded' }));
  expect(await c.save(ID, {})).toEqual({ ok: false, kind: 'closed', reason: 'discarded' });
  http.put.mockRejectedValueOnce(fail(413, { error: 'too_large' }));
  expect(await c.save(ID, {})).toEqual({ ok: false, kind: 'too_long' });
  http.put.mockRejectedValueOnce(fail(400, { error: 'bad_recipient' }));
  expect(await c.save(ID, {})).toEqual({ ok: false, kind: 'invalid', code: 'bad_recipient' });
  for (const err of [fail(502, { error: 'imap_unavailable' }), fail(409, { error: 'no_drafts_folder' }), new Error('offline')]) {
    http.put.mockRejectedValueOnce(err);
    expect(await c.save(ID, {})).toEqual({ ok: false, kind: 'failed' });
  }
  http.delete.mockResolvedValueOnce({ data: { moved: 1 } }).mockRejectedValueOnce(fail(409, { error: 'no_move' }));
  expect(await c.discard(ID, 7)).toBe(true);
  expect(http.delete).toHaveBeenCalledWith(`/drafts/${ID}`, { params: { uid: 7 } });
  expect(await c.discard(ID)).toBe(false);
});

test('the local copy: kept in IndexedDB, newest first; a browser without IndexedDB breaks nothing', async () => {
  vi.useRealTimers();
  const idb = fakeIndexedDb();
  const local = createLocalDrafts(idb);
  await local.put({ draftId: 'a', fields: { text: 'old' }, updatedAt: 1 });
  await local.put({ draftId: 'b', fields: { text: 'new' }, updatedAt: 2 });
  expect((await local.all()).map((r) => r.draftId)).toEqual(['b', 'a']);
  expect((await local.get('a')).fields.text).toBe('old');
  await local.remove('a');
  expect(await local.get('a')).toBeNull();
  expect(idb.calls.filter((c) => c[0] === 'open')).toHaveLength(1);

  const none = createLocalDrafts(undefined);
  await none.put({ draftId: 'a', fields: {}, updatedAt: 1 });
  expect(await none.all()).toEqual([]);
  expect(await none.get('a')).toBeNull();
  const broken = createLocalDrafts({ open() { throw new Error('denied'); } });
  await broken.put({ draftId: 'a', fields: {}, updatedAt: 1 });
  expect(await broken.all()).toEqual([]);
});

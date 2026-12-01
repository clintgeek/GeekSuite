/**
 * Unsaved note work is sent when the server can be reached again, whether or
 * not the note is open (DOCS/OFFLINE_PLAN.md B5).
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, cleanup, waitFor } from '@testing-library/react';
import { sendDrafts, registerEditor, refreshWaitingDrafts, getWaitingDrafts, forgetDraftsOnSignOut, signOutQuestion, countUnsentDrafts } from '../../offline/draftSender.js';
import { saveDraft, getDraft, listDrafts, clearDraft, setDraftOwner, __clearAllDraftsForTests, __resetDraftsForTests } from '../../utils/draftStore';
import { CREATE_NOTE, UPDATE_NOTE } from '../../graphql/mutations';
import WaitingNotes, { waitingNotesWords } from '../../components/notes/WaitingNotes';
import { renderWithProviders } from '../testUtils';

const down = () => Promise.reject(new TypeError('Failed to fetch'));
const conflict = (serverNote) => Promise.reject({ graphQLErrors: [{ message: 'Changed elsewhere', extensions: { code: 'CONFLICT', serverNote } }] });
const refusal = (message) => Promise.reject({ message, graphQLErrors: [{ message, extensions: { code: 'BAD_USER_INPUT' } }] });

function server(handler) {
  const calls = [];
  return {
    calls,
    mutate: ({ mutation, variables }) => {
      const op = mutation === CREATE_NOTE ? 'create' : mutation === UPDATE_NOTE ? 'update' : 'other';
      calls.push({ op, variables });
      return handler(op, variables);
    },
  };
}
const ok = (op, variables) => Promise.resolve({ data: op === 'create'
  ? { createNote: { id: 'srv-1', title: variables.title, tags: variables.tags, updatedAt: '2026-12-01T10:00:00.000Z' } }
  : { updateNote: { id: variables.id, title: variables.title, tags: variables.tags, updatedAt: '2026-12-01T10:00:00.000Z' } } });

beforeEach(async () => {
  await __clearAllDraftsForTests();
  __resetDraftsForTests();
  setDraftOwner('chef');
  globalThis.reportReachability?.(true);
});
afterEach(() => { cleanup(); globalThis.reportReachability?.(true); });

describe('sendDrafts', () => {
  it('a new note written while down is created once, under the id kept in its draft', async () => {
    await saveDraft('new:abc', { noteId: null, title: 'Plane notes', content: 'Seat 14C', tags: ['travel'], type: 'markdown' });
    // First try: the server takes it but the answer is lost.
    const lost = server(() => down());
    expect(await sendDrafts(lost)).toMatchObject({ sent: 0, stopped: true });
    const clientId = lost.calls[0].variables.clientId;
    expect(clientId).toMatch(/^ng:/);
    expect((await getDraft('new:abc')).clientId).toBe(clientId);

    const up = server(ok);
    expect(await sendDrafts(up)).toMatchObject({ sent: 1, stopped: false });
    expect(up.calls).toEqual([{ op: 'create', variables: { title: 'Plane notes', content: 'Seat 14C', tags: ['travel'], type: 'markdown', clientId } }]);
    expect(await getDraft('new:abc')).toBeNull();
    // Nothing left to send a second time.
    const again = server(ok);
    await sendDrafts(again);
    expect(again.calls).toEqual([]);
  });

  it('an edit is sent against the version it was made on, and then forgotten', async () => {
    await saveDraft('note:n1', { noteId: 'n1', title: 'Garage', content: 'new text', tags: [], type: 'markdown', baseUpdatedAt: 'u1' });
    const up = server(ok);
    await sendDrafts(up);
    expect(up.calls[0]).toMatchObject({ op: 'update', variables: { id: 'n1', content: 'new text', baseUpdatedAt: 'u1' } });
    expect(await getDraft('note:n1')).toBeNull();
  });

  it('server unreachable: everything stays, and nothing after the failure is tried', async () => {
    await saveDraft('note:n1', { noteId: 'n1', title: 'A', content: 'a', savedAt: 1 });
    await saveDraft('note:n2', { noteId: 'n2', title: 'B', content: 'b', savedAt: 2 });
    const off = server(() => down());
    expect(await sendDrafts(off)).toMatchObject({ sent: 0, stopped: true });
    expect(off.calls.length).toBe(1);
    expect((await listDrafts()).map((d) => d.key)).toEqual(['note:n1', 'note:n2']);
  });

  it('changed on another device: not resolved here; the draft stays, marked, and is not sent again', async () => {
    await saveDraft('note:n1', { noteId: 'n1', title: 'Garage', content: 'mine', baseUpdatedAt: 'u1' });
    const clash = server(() => conflict({ title: 'Garage', content: 'theirs', updatedAt: 'u2' }));
    expect(await sendDrafts(clash)).toMatchObject({ sent: 0, kept: 1 });
    expect(await getDraft('note:n1')).toMatchObject({ content: 'mine', conflict: true });
    const again = server(ok);
    await sendDrafts(again);
    expect(again.calls).toEqual([]);
  });

  it('"changed elsewhere" when the server already holds exactly this text is our own lost answer: done', async () => {
    await saveDraft('note:n1', { noteId: 'n1', title: 'Garage', content: 'mine', baseUpdatedAt: 'u1' });
    const echo = server(() => conflict({ title: 'Garage', content: 'mine', updatedAt: 'u2' }));
    expect(await sendDrafts(echo)).toMatchObject({ sent: 1, kept: 0 });
    expect(await getDraft('note:n1')).toBeNull();
  });

  it('any other refusal keeps the draft with the reason; the ones behind it still go', async () => {
    await saveDraft('note:n1', { noteId: 'n1', title: 'A', content: 'a', savedAt: 1 });
    await saveDraft('note:n2', { noteId: 'n2', title: 'B', content: 'b', savedAt: 2 });
    const picky = server((op, variables) => (variables.id === 'n1' ? refusal('Note is too long') : ok(op, variables)));
    expect(await sendDrafts(picky)).toMatchObject({ sent: 1, kept: 1 });
    expect(await getDraft('note:n1')).toMatchObject({ refused: 'Note is too long' });
    expect(await getDraft('note:n2')).toBeNull();
  });

  it('a draft whose note is open in an editor is left to that editor', async () => {
    await saveDraft('note:n1', { noteId: 'n1', title: 'A', content: 'a' });
    const close = registerEditor(() => 'note:n1');
    const up = server(ok);
    await sendDrafts(up);
    expect(up.calls).toEqual([]);
    close();
    await sendDrafts(up);
    expect(up.calls.length).toBe(1);
  });

  it('text typed after the request left is not thrown away with it', async () => {
    await saveDraft('note:n1', { noteId: 'n1', title: 'A', content: 'first' });
    const slow = server(async (op, variables) => {
      await saveDraft('note:n1', { noteId: 'n1', title: 'A', content: 'first and more' });
      return ok(op, variables);
    });
    await sendDrafts(slow);
    expect((await getDraft('note:n1')).content).toBe('first and more');
  });
});

describe('what the screens are told', () => {
  it('counts what waits, lists new notes so they can be found, and names conflicts and refusals', async () => {
    await saveDraft('new:abc', { noteId: null, title: '', content: 'Seat 14C, window', type: 'markdown' });
    await saveDraft('note:n1', { noteId: 'n1', title: 'Garage', content: 'x' });
    await saveDraft('note:n2', { noteId: 'n2', title: 'Budget', content: 'y', conflict: true });
    await saveDraft('note:n3', { noteId: 'n3', title: 'Essay', content: 'z', refused: 'Note is too long' });
    await refreshWaitingDrafts();
    expect(getWaitingDrafts()).toMatchObject({ waiting: 2 });
    expect(waitingNotesWords(2)).toBe('2 notes have changes waiting to be sent.');

    renderWithProviders(<WaitingNotes />);
    expect(await screen.findByText('2 notes have changes waiting to be sent.')).toBeInTheDocument();
    const fresh = screen.getByText('Seat 14C, window').closest('a');
    expect(fresh.getAttribute('href')).toBe('/notes/new?draft=new%3Aabc');
    expect(screen.getByText('Budget').closest('a').getAttribute('href')).toBe('/notes/n2/edit');
    expect(screen.getByText(/Changed on another device too/)).toBeInTheDocument();
    expect(screen.getByText('Couldn’t be saved: Note is too long. Open it to try again.')).toBeInTheDocument();
  });

  it('nothing waiting: nothing on screen', async () => {
    await refreshWaitingDrafts();
    const { container } = renderWithProviders(<WaitingNotes />);
    await waitFor(() => expect(container.querySelector('[data-waiting-notes]')).toBeNull());
  });
});

/**
 * The first browser check: one person signed out with notes unsent, another
 * signed in on the same device, and the first person's notes were sent under
 * the second person's account.
 */
describe('whose unsent work it is', () => {
  it('another person\'s drafts are never sent, never listed, and never offered', async () => {
    await saveDraft('new:abc', { noteId: null, title: 'Chef\'s private note', content: 'mine' });
    await saveDraft('note:n1', { noteId: 'n1', title: 'Garage', content: 'chef edit' });

    setDraftOwner('heather');
    const up = server(ok);
    expect(await sendDrafts(up)).toMatchObject({ sent: 0 });
    expect(up.calls).toEqual([]);
    await refreshWaitingDrafts();
    expect(getWaitingDrafts()).toMatchObject({ waiting: 0, newNotes: [] });
    // The editor asks for the draft under the same key ('new:default' is
    // shared by everyone's first new note): she gets nothing.
    expect(await getDraft('new:abc')).toBeNull();
    expect(await getDraft('note:n1')).toBeNull();

    // They are still his, for when he signs back in.
    setDraftOwner('chef');
    expect((await listDrafts()).map((d) => d.key).sort()).toEqual(['new:abc', 'note:n1']);
  });

  it('a draft from before drafts had owners is not sent in the background (the editor still offers it)', async () => {
    setDraftOwner(null);
    await saveDraft('note:n1', { noteId: 'n1', title: 'Old', content: 'unowned' });
    setDraftOwner('heather');
    const up = server(ok);
    await sendDrafts(up);
    expect(up.calls).toEqual([]);
    expect(await getDraft('note:n1')).toMatchObject({ content: 'unowned' });
  });

  it('a deliberate sign-out removes that person\'s unsent work, and only theirs', async () => {
    await saveDraft('note:n1', { noteId: 'n1', title: 'Chef', content: 'x' });
    setDraftOwner('heather');
    await saveDraft('note:n2', { noteId: 'n2', title: 'Heather', content: 'y' });
    setDraftOwner('chef');
    expect(await countUnsentDrafts()).toBe(1);
    expect(await forgetDraftsOnSignOut('chef')).toBe(1);
    expect((await listDrafts({ everyone: true })).map((d) => d.owner)).toEqual(['heather']);
  });

  it('two people with a draft under the same key do not replace or clear each other\'s', async () => {
    // 'new:default' is everybody's first new note after a fresh load.
    await saveDraft('new:default', { noteId: null, title: 'Chef', content: 'his' });
    setDraftOwner('heather');
    await saveDraft('new:default', { noteId: null, title: 'Heather', content: 'hers' });
    expect((await getDraft('new:default')).content).toBe('hers');
    await clearDraft('new:default');
    expect(await getDraft('new:default')).toBeNull();
    setDraftOwner('chef');
    expect(await getDraft('new:default')).toMatchObject({ content: 'his', key: 'new:default' });
    expect((await listDrafts()).map((d) => d.key)).toEqual(['new:default']);
  });

  it('restoring and saving a draft from before drafts had owners clears it', async () => {
    setDraftOwner(null);
    await saveDraft('note:n1', { noteId: 'n1', title: 'Old', content: 'unowned' });
    setDraftOwner('chef');
    expect(await getDraft('note:n1')).toMatchObject({ content: 'unowned' });
    await clearDraft('note:n1');
    expect(await getDraft('note:n1')).toBeNull();
  });

  it('sign-out asks first when notes are unsent', () => {
    expect(signOutQuestion(0)).toBe('');
    expect(signOutQuestion(1)).toBe('1 note has changes that have not been sent to NoteGeek yet. Signing out now loses them. Sign out anyway?');
    expect(signOutQuestion(3)).toMatch(/^3 notes have changes/);
  });
});

describe('the screens hear of every change', () => {
  it('a draft cleared by someone other than the sender (an editor that saved after closing) leaves no stale row', async () => {
    await saveDraft('new:abc', { noteId: null, title: 'Plane notes', content: 'x' });
    await refreshWaitingDrafts();
    expect(getWaitingDrafts().newNotes.length).toBe(1);
    await clearDraft('new:abc');
    await waitFor(() => expect(getWaitingDrafts().newNotes.length).toBe(0));
  });
});


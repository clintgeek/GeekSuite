// whenOverlayEntryGone, and the two places that lean on it: the folder menu's
// pick and nothing firing after the list is gone (Gemmy #5245, Server #5252).
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { whenOverlayEntryGone, onOverlayEntry } from '../overlayEntry.js';
import { navState } from '../historyNav.js';

vi.mock('../api.js', () => ({ api: {} }));
vi.mock('@geeksuite/auth', () => ({
  SecondFactorGate: ({ children }) => children,
  getMe: vi.fn(), loginRedirect: vi.fn(), startRefreshTimer: vi.fn(), stopRefreshTimer: vi.fn(), setupAxiosInterceptors: vi.fn(),
}));
const { MessageListView } = await import('../App.jsx');

const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const LIST = navState({ folder: 'INBOX', uid: null, selecting: false }, 0);
const popped = () => new Promise((r) => window.addEventListener('popstate', r, { once: true }));
/** The list's entry, with an overlay's entry on top of it. */
function overlayOpen() {
  window.history.replaceState(LIST, '');
  window.history.pushState({ ...LIST, __geekBack: ['t1'] }, '');
}

describe('whenOverlayEntryGone', () => {
  it('runs at once when no overlay holds the entry', () => {
    window.history.replaceState(LIST, '');
    const fn = vi.fn();
    whenOverlayEntryGone(fn);
    expect(onOverlayEntry()).toBe(false);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('waits for the step back that removes the overlay\'s entry, then runs once, on the mailbox\'s entry', async () => {
    overlayOpen();
    const seen = [];
    const fn = vi.fn(() => seen.push(onOverlayEntry()));
    whenOverlayEntryGone(fn, { timeout: 5000 });
    expect(fn).not.toHaveBeenCalled();
    window.history.back();
    await popped();
    expect(fn).toHaveBeenCalledTimes(1);
    expect(seen).toEqual([false]);
    await tick(60);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('cancelled: nothing runs, on the step back or on the timer', async () => {
    overlayOpen();
    const fn = vi.fn();
    const cancel = whenOverlayEntryGone(fn, { timeout: 40 });
    cancel();
    window.history.back();
    await popped();
    await tick(80);
    expect(fn).not.toHaveBeenCalled();
  });

  it('Back out of the app inside the wait: the change is dropped, not applied late', async () => {
    // An entry that is not the mailbox's, then the overlay's entry directly on it.
    window.history.replaceState(null, '');
    window.history.pushState({ ...LIST, __geekBack: ['t1'] }, '');
    const fn = vi.fn();
    whenOverlayEntryGone(fn, { timeout: 40 });
    window.history.back();
    await popped();
    await tick(80);
    expect(fn).not.toHaveBeenCalled();
  });

  it('a history that never answers: the timer runs it, once', async () => {
    overlayOpen();
    const fn = vi.fn();
    whenOverlayEntryGone(fn, { timeout: 40 });
    await tick(90);
    expect(fn).toHaveBeenCalledTimes(1);
    window.history.back();
    await popped();
    expect(fn).toHaveBeenCalledTimes(1);
  });
});

describe('picking a folder', () => {
  const FOLDERS = [{ path: 'INBOX', name: 'INBOX', specialUse: '\\Inbox' }, { path: 'Archiv', name: 'Archiv', specialUse: '\\Archive' }, { path: 'Papierkorb', name: 'Papierkorb', specialUse: '\\Trash' }];
  const view = (onFolder) => (
    <MessageListView folder="INBOX" folders={FOLDERS} onFolder={onFolder} items={[]} total={0} loading={false} error="" onOpen={() => {}} onMore={() => {}} onRefresh={() => {}} />
  );
  beforeEach(() => window.history.replaceState(LIST, ''));

  it('with the menu closed (a key on the closed box) the folder changes at once: there is no entry to wait for', () => {
    const onFolder = vi.fn();
    const { container } = render(view(onFolder));
    expect(onOverlayEntry()).toBe(false);
    fireEvent.change(container.querySelector('input.MuiSelect-nativeInput'), { target: { value: 'Archiv' } });
    expect(onFolder).toHaveBeenCalledTimes(1); // no 250 ms stall
    expect(onFolder).toHaveBeenCalledWith('Archiv');
  });

  it('from the open menu the folder changes once the menu\'s entry is gone, and only once', async () => {
    const at = [];
    const onFolder = vi.fn(() => at.push(onOverlayEntry()));
    render(view(onFolder));
    fireEvent.mouseDown(screen.getByRole('combobox'));
    await waitFor(() => expect(onOverlayEntry()).toBe(true));
    fireEvent.click(await screen.findByRole('option', { name: /Archiv/ }));
    expect(onFolder).not.toHaveBeenCalled();
    await waitFor(() => expect(onFolder).toHaveBeenCalledTimes(1));
    expect(onFolder).toHaveBeenCalledWith('Archiv');
    expect(at).toEqual([false]);
    await tick(320);
    expect(onFolder).toHaveBeenCalledTimes(1);
  });

  it('the list unmounted inside the wait: the folder change never fires', async () => {
    const onFolder = vi.fn();
    const { unmount } = render(view(onFolder));
    fireEvent.mouseDown(screen.getByRole('combobox'));
    await waitFor(() => expect(onOverlayEntry()).toBe(true));
    fireEvent.click(await screen.findByRole('option', { name: /Archiv/ }));
    unmount();
    await tick(350);
    expect(onFolder).not.toHaveBeenCalled();
  });
});

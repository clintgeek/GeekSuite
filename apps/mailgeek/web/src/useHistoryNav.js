// The mailbox's own Back and Forward (Chef #4832; the rules are in historyNav.js).
// Split out of App.jsx (READING_SPEC, "App.jsx is split first"); nothing here changed.
import React from 'react';
import { navOf, navState, planFor } from './historyNav.js';

/**
 * @param {{ folder: string, uid: number|null, selecting: boolean, searching: boolean }} screen  what is on screen now
 * @param {object[]} items  the rows on screen (an entry for a letter that is not among them is stepped past)
 * @param {{ closeReader: Function, openMessage: Function, stopSelecting: Function, clearSearch: Function }} actions  today's handlers
 */
export function useHistoryNav(screen, items, actions) {
  // Back and forward (Chef #4832; see historyNav.js). The screen leads: when
  // the app opens or closes a layer, the history follows; when the user goes
  // back or forward, the screen follows the entry they land on.
  const screenNow = React.useRef(null);
  screenNow.current = screen;
  const itemsNow = React.useRef(items);
  itemsNow.current = items;
  // The popstate listener is added once; it calls today's handlers, not the first render's.
  const navActions = React.useRef(null);
  navActions.current = actions;
  // Set while the app itself steps back; the entry it lands on is then
  // rewritten to what the screen shows, never acted on.
  const steppingBack = React.useRef(false);
  const stepBack = (by) => { steppingBack.current = true; window.history.go(-by); };
  React.useEffect(() => {
    // Mark the entry the app opened on as the list (depth 0), unless it is
    // already ours (a reload keeps it: the effect below then steps back).
    if (!navOf(window.history.state)) window.history.replaceState({ ...(window.history.state || {}), ...navState(screenNow.current, 0) }, '');
  }, []);
  React.useEffect(() => {
    if (steppingBack.current) return;
    const want = screenNow.current;
    const current = navOf(window.history.state) || { ...want, uid: null, selecting: false, searching: false, depth: 0 };
    const plan = planFor(current, want);
    if (plan.kind === 'push') window.history.pushState(navState(want, plan.depth), '');
    else if (plan.kind === 'replace') window.history.replaceState({ ...(window.history.state || {}), ...navState(want, plan.depth) }, '');
    else if (plan.kind === 'back') stepBack(plan.by);
  }, [screen.folder, screen.uid, screen.selecting, screen.searching]);
  React.useEffect(() => {
    const onPop = (e) => {
      const at = navOf(e.state);
      const shown = screenNow.current;
      if (steppingBack.current) {
        steppingBack.current = false;
        window.history.replaceState({ ...(e.state || {}), ...navState(shown, at ? at.depth : 0) }, '');
        return;
      }
      if (!at) return;
      // An entry an overlay holds (a compose, a menu, a dialog: the suite's
      // back stack marks it) is not the mailbox's to act on. It carries a copy
      // of the mailbox's state from when the overlay opened, which may be
      // stale, and the back stack closes or steps past it by itself: acting
      // here too would step twice (Gemmy #5215).
      if (Array.isArray(e.state?.__geekBack) && e.state.__geekBack.length > 0) return;
      // An entry from another folder, or a letter no longer in the list
      // (moved, deleted): it cannot be shown, so step past it.
      if (at.folder !== shown.folder || (at.uid != null && at.uid !== shown.uid && !itemsNow.current.some((m) => m.uid === at.uid))) {
        stepBack(1);
        return;
      }
      const act = navActions.current;
      // Back off a search's entry ends the search (F15); the letter and the
      // selection it held end with it. Forward never brings a search back:
      // what it found is gone.
      if (!at.searching && shown.searching) { act.clearSearch(); return; }
      if (at.searching && !shown.searching) { stepBack(1); return; }
      // A selection is never brought back by Forward: its picks are gone.
      if (!at.selecting && shown.selecting) act.stopSelecting();
      // Nor is it brought back by Forward onto its entry: step back off it (Gemmy #4856).
      if (at.selecting && !shown.selecting) { stepBack(1); return; }
      if (at.uid == null) { if (shown.uid != null) act.closeReader(); }
      else if (at.uid !== shown.uid) act.openMessage({ uid: at.uid });
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

}

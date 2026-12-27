// Doing something to the mailbox's own history just as an overlay closes.
//
// An open overlay (a compose, the folder menu, a dialog) holds one history
// entry, marked by the suite's back stack with `__geekBack`. Closed by a
// button, it gives that entry back a moment later with a step back of its
// own. A change to the mailbox made in the same breath (another folder, the
// letter under a compose closing) would write to, or step back from, the
// overlay's entry instead of the mailbox's: two steps back at once, or a dead
// entry left ahead (Gemmy #5245). So the change waits until the overlay's
// entry is gone.
import { navOf } from './historyNav.js';

const held = (state) => Array.isArray(state?.__geekBack) && state.__geekBack.length > 0;

/** Is the entry we are on one an overlay holds? */
export function onOverlayEntry(win = window) {
  return held(win.history.state);
}

/**
 * Run `fn` once the overlay's entry is gone: now if we are not on one, else
 * on the step back that lands on an entry of the mailbox's own. If the person
 * leaves the app first (lands on an entry that is not ours), `fn` never runs.
 * `timeout` is for a history that never answers; it too runs `fn` only if we
 * are still in the app. Returns a cancel function (safe to call any time).
 */
export function whenOverlayEntryGone(fn, { timeout = 250, win = window } = {}) {
  if (!onOverlayEntry(win)) { fn(); return () => {}; }
  let done = false;
  let timer = null;
  const stop = () => {
    done = true;
    win.removeEventListener('popstate', onPop);
    clearTimeout(timer);
  };
  function onPop(event) {
    if (done) return;
    if (!navOf(event.state)) { stop(); return; } // left the app: nothing to change
    if (held(event.state)) return; // another overlay's entry: keep waiting
    stop();
    fn();
  }
  win.addEventListener('popstate', onPop);
  timer = setTimeout(() => {
    if (done) return;
    stop();
    if (navOf(win.history.state)) fn();
  }, timeout);
  return () => { if (!done) stop(); };
}

// Back and forward (Chef #4832). Each layer laid over the list — a search,
// an open letter, a selection — is one browser history entry, so the phone's back
// gesture and the browser's Back peel them off before anything leaves the app.
//
// An entry's state is { mailgeek: { folder, uid, selecting, searching, depth } }: what
// the screen showed there, and how many of our entries sit under it (the list
// itself is depth 0). Only entries carrying that key are ours.

export const NAV_KEY = 'mailgeek';

/** Our part of a history state, or null when the entry is not ours. */
export function navOf(state) {
  const nav = state && typeof state === 'object' ? state[NAV_KEY] : null;
  if (!nav || typeof nav !== 'object' || typeof nav.folder !== 'string') return null;
  return {
    folder: nav.folder,
    uid: Number.isInteger(nav.uid) ? nav.uid : null,
    selecting: nav.selecting === true,
    searching: nav.searching === true,
    depth: Number.isInteger(nav.depth) && nav.depth > 0 ? nav.depth : 0,
  };
}

/** How many layers a screen has over the list: a search, an open letter, a selection. */
export function layersOf(screen) {
  return (screen.searching ? 1 : 0) + (screen.uid != null ? 1 : 0) + (screen.selecting ? 1 : 0);
}

export function sameScreen(x, y) {
  return x.folder === y.folder && (x.uid ?? null) === (y.uid ?? null) && Boolean(x.selecting) === Boolean(y.selecting) && Boolean(x.searching) === Boolean(y.searching);
}

/** A history state for this screen at this depth. */
export function navState(screen, depth) {
  return { [NAV_KEY]: { folder: screen.folder, uid: screen.uid ?? null, selecting: Boolean(screen.selecting), searching: Boolean(screen.searching), depth } };
}

/**
 * What to do to the history when the screen changed by the app's own hand
 * (a tap, a move, a folder switch), given the entry we are on.
 *   push    a layer was added
 *   replace same depth, other content (another letter, another folder)
 *   back    layers were removed: go back `by` entries so none is left behind
 *   none    the entry already says this
 */
export function planFor(current, want) {
  if (sameScreen(current, want)) return { kind: 'none' };
  const target = layersOf(want);
  if (target > current.depth) return { kind: 'push', depth: current.depth + 1 };
  if (target === current.depth) return { kind: 'replace', depth: current.depth };
  return { kind: 'back', by: current.depth - target };
}

// The list's two touch gestures (DAILY_USE_SPEC D6 and D7): swipe a row to
// file it, pull the list down to refresh it. Both are extras: every action
// they take has a button.
//
// A gesture is decided once, by its first 10px: more sideways than up and down
// is a swipe (if it began on a row, away from the screen's edge, where the
// system's Back lives); downward with the list at its top is a pull; anything
// else is the page's own scroll and is left alone for the rest of the touch.
//
// The row follows the finger through its style, not through React state: a
// render per touch move is what makes a swipe stutter. State changes only
// when the ground under the row has something new to say.
import React from 'react';

export const SLOP = 10;
export const EDGE = 24;
export const PULL_AT = 64;
export const PULL_MAX = 96;
const SETTLE_MS = 180;

/** How far a row must travel to be filed: a third of it, between 48 and 120px. */
export const swipeThreshold = (width) => Math.min(120, Math.max(48, Math.round((width || 0) / 3)));

/** What the first real movement of a touch is: 'swipe', 'pull', 'scroll', or null while still inside the slop. */
export function gestureOf(dx, dy, { atTop = false } = {}) {
  if (Math.abs(dx) < SLOP && Math.abs(dy) < SLOP) return null;
  if (Math.abs(dx) > Math.abs(dy)) return 'swipe';
  return dy > 0 && atTop ? 'pull' : 'scroll';
}

/** How far the spinner has come down for a finger `dy` below where it began. */
export const pullOf = (dy) => Math.max(0, Math.min(PULL_MAX, (dy - SLOP) * 0.5));

/**
 * @param {object} o
 * @param {React.RefObject<HTMLElement>} o.scroller  the list's scrolling element
 * @param {{ right?: string|null, left?: string|null }|null} o.swipe  what each direction does here; null: rows do not swipe
 * @param {(uid: string, action: string) => any} o.onSwipe  may return a promise; the row is put right when it settles
 * @param {() => void} [o.onRefresh]
 * @param {boolean} [o.refreshing]
 * @returns {{ handlers: object, ground: {uid: string, dir: string, action: string, armed: boolean}|null, pull: number, pulling: boolean, swipedJustNow: () => boolean }}
 */
export function useListGestures({ scroller, swipe, onSwipe, onRefresh, refreshing = false }) {
  const drag = React.useRef(null);
  const [ground, setGround] = React.useState(null);
  const [pull, setPull] = React.useState(0);
  // A pull that asked for a refresh keeps its spinner until the refresh is over.
  const [asked, setAsked] = React.useState(false);
  const sawBusy = React.useRef(false);
  React.useEffect(() => {
    if (!asked) { sawBusy.current = false; return undefined; }
    if (refreshing) { sawBusy.current = true; return undefined; }
    if (sawBusy.current) { setAsked(false); return undefined; }
    // A refresh that never showed as busy: do not spin for ever.
    const t = setTimeout(() => setAsked(false), 1500);
    return () => clearTimeout(t);
  }, [asked, refreshing]);
  const lastSwipe = React.useRef(0);
  const timers = React.useRef(new Set());
  React.useEffect(() => () => { timers.current.forEach(clearTimeout); }, []);
  const later = (fn, ms) => { const t = setTimeout(() => { timers.current.delete(t); fn(); }, ms); timers.current.add(t); };

  const rest = (slide) => { if (slide) { slide.style.transition = ''; slide.style.transform = ''; } };
  const springBack = (d) => {
    if (d.slide) { d.slide.style.transition = `transform ${SETTLE_MS}ms ease-out`; d.slide.style.transform = 'translateX(0)'; }
    later(() => { rest(d.slide); setGround((g) => (g && g.uid === d.uid ? null : g)); }, SETTLE_MS);
  };

  const onTouchStart = (e) => {
    if (e.touches.length !== 1) { drag.current = null; return; }
    const t = e.touches[0];
    drag.current = { x0: t.clientX, y0: t.clientY, mode: null, li: e.target.closest?.('[data-swipe]') || null, atTop: (scroller.current?.scrollTop || 0) <= 0, dx: 0, pull: 0 };
  };
  const onTouchMove = (e) => {
    const d = drag.current;
    if (!d || d.mode === 'scroll') return;
    const t = e.touches[0];
    const dx = t.clientX - d.x0;
    const dy = t.clientY - d.y0;
    if (!d.mode) {
      const kind = gestureOf(dx, dy, { atTop: d.atTop });
      if (!kind) return;
      const wide = typeof window !== 'undefined' ? window.innerWidth : 0;
      const atEdge = d.x0 < EDGE || (wide > 0 && d.x0 > wide - EDGE);
      if (kind === 'swipe' && swipe && d.li && !atEdge) {
        d.mode = 'swipe';
        d.slide = d.li.querySelector('[data-slide]');
        d.uid = d.li.getAttribute('data-swipe');
        d.width = d.li.offsetWidth || wide || 360;
      } else if (kind === 'pull' && onRefresh && !refreshing && !asked) {
        d.mode = 'pull';
      } else {
        d.mode = 'scroll';
        return;
      }
    }
    if (d.mode === 'swipe') {
      const dir = dx > 0 ? 'right' : 'left';
      const action = swipe?.[dir] || null;
      d.dx = action ? dx : 0;
      d.action = action;
      if (d.slide) { d.slide.style.transition = 'none'; d.slide.style.transform = `translateX(${d.dx}px)`; }
      const armed = Boolean(action) && Math.abs(d.dx) >= swipeThreshold(d.width);
      setGround((g) => (g && g.uid === d.uid && g.dir === dir && g.armed === armed ? g : (action ? { uid: d.uid, dir, action, armed } : null)));
    } else if (d.mode === 'pull') {
      d.pull = pullOf(dy);
      setPull(d.pull);
    }
  };
  const finish = (cancelled) => {
    const d = drag.current;
    drag.current = null;
    if (!d || !d.mode || d.mode === 'scroll') return;
    if (d.mode === 'pull') {
      setPull(0);
      if (!cancelled && d.pull >= PULL_AT) { setAsked(true); onRefresh(); }
      return;
    }
    lastSwipe.current = Date.now();
    if (cancelled || !d.action || Math.abs(d.dx) < swipeThreshold(d.width)) { springBack(d); return; }
    // Off the screen the way it was going, then the action. The row is put
    // right when the action settles: gone from the list, or back where it was.
    if (d.slide) { d.slide.style.transition = `transform ${SETTLE_MS}ms ease-out`; d.slide.style.transform = `translateX(${d.dx > 0 ? d.width : -d.width}px)`; }
    const done = () => { rest(d.slide); setGround((g) => (g && g.uid === d.uid ? null : g)); };
    let out;
    try { out = onSwipe(d.uid, d.action); } catch { out = null; }
    Promise.resolve(out).then(done, done);
  };

  return {
    handlers: { onTouchStart, onTouchMove, onTouchEnd: () => finish(false), onTouchCancel: () => finish(true) },
    ground,
    pull,
    pulling: asked,
    /** A tap that ends a swipe is not a tap on the row. */
    swipedJustNow: () => Date.now() - lastSwipe.current < 400,
  };
}

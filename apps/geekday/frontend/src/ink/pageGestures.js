/**
 * pageGestures.js — how the page is moved (DOCS/GEEKDAY_SPEC.md S1, S2).
 *
 *   wheel                  scrolls; with Ctrl / Cmd (and a trackpad pinch,
 *                          which browsers send as Ctrl + wheel) it zooms at
 *                          the pointer; with Shift it scrolls sideways
 *   one finger             pans only a page that cannot be written on
 *                          (read-only); on a page you write on it does nothing
 *   two fingers            pan, when they look deliberate (palmGuard.js);
 *                          they never zoom (Chef, 2026-12-22: it fired by
 *                          accident and was never wanted)
 *   the pen and the mouse  never move the page: they write
 *
 * tldraw's camera stays locked (pageCamera.js), so tldraw itself does none of
 * this and nothing here can fight it. This module only listens: no event is
 * stopped, so tldraw, the lasso, the two-finger tap and the day swipe all
 * still see every touch. Only the wheel's default is prevented (the browser
 * would zoom the whole app on Ctrl + wheel).
 *
 * The hand that writes rests on the glass. A touch that lands while the pen
 * is down, or within PEN_NEAR_MS of the pen being in range, is that hand: it
 * never moves the page, for as long as it stays down. And when the pen
 * touches the glass every finger already down stops moving the page.
 */
import { createPalmGuard } from '@geeksuite/ink';
import { panCamera, zoomCamera } from './pageCamera';

/** A finger must travel this far (CSS px) before it moves the page. */
export const PAN_SLOP_PX = 8;
/** Two fingers must move this far before they scroll. */
export const PINCH_SLOP_PX = 8;
/** A flick slower than this (px / ms) just stops. */
export const FLICK_MIN_SPEED = 0.25;
/** How quickly a flick dies away (ms). */
export const FLICK_DECAY_MS = 325;
const FLICK_STOP_SPEED = 0.02;
const FLICK_SAMPLE_MS = 100;
const WHEEL_ZOOM_PER_PX = 0.01;
const WHEEL_ZOOM_MAX_PX = 60;
const LINE_PX = 16;

const onSurface = (target) => Boolean(target?.closest?.('.tl-canvas, [data-ink-surface]'));

/**
 * @param {HTMLElement} el  the ink container
 * @param {object} deps
 * @param {() => {x: number, y: number, z: number}} deps.getCamera
 * @param {(camera: {x: number, y: number, z: number}) => void} deps.setCamera
 * @param {() => {left: number, top: number, width: number, height: number}} deps.getViewport
 * @param {() => number} deps.getPageHeight
 * @param {() => boolean} deps.fingerPans  does one finger pan (fingers do not draw)?
 * @returns {() => void} detach
 */
export function attachPageGestures(el, { getCamera, setCamera, getViewport, getPageHeight, fingerPans }, {
  now = () => performance.now(),
  raf = (fn) => requestAnimationFrame(fn),
  caf = (id) => cancelAnimationFrame(id),
} = {}) {
  const win = el.ownerDocument?.defaultView || window;
  // Which touches may move the page, and when to put it back (palmGuard.js).
  const guard = createPalmGuard({ now });
  let engaged = false;
  let ref = null; // { x, y }: where the gesture was at the last step
  let samples = []; // recent { t, x, y } of a one-finger pan
  let flick = 0;

  const measure = (list) => (list.length === 1
    ? { x: list[0].x, y: list[0].y }
    : { x: (list[0].x + list[1].x) / 2, y: (list[0].y + list[1].y) / 2 });
  /** The fingers changed: whatever happens next starts from where they are now. */
  const rebase = () => {
    const list = guard.live();
    engaged = false;
    samples = [];
    ref = list.length === 1 || list.length === 2 ? measure(list) : null;
  };
  const stopFlick = () => {
    if (flick) caf(flick);
    flick = 0;
  };
  const move = (next) => {
    const before = getCamera();
    if (next.x === before.x && next.y === before.y && next.z === before.z) return false;
    setCamera(next);
    return true;
  };

  const startFlick = () => {
    const recent = samples.filter((s) => s.t >= samples[samples.length - 1].t - FLICK_SAMPLE_MS);
    if (recent.length < 2) return;
    const first = recent[0];
    const last = recent[recent.length - 1];
    const dt = last.t - first.t;
    if (dt <= 0) return;
    let vx = (last.x - first.x) / dt;
    let vy = (last.y - first.y) / dt;
    if (Math.hypot(vx, vy) < FLICK_MIN_SPEED) return;
    let at = now();
    const step = () => {
      flick = 0;
      const t = now();
      const elapsed = Math.min(64, Math.max(1, t - at));
      at = t;
      const moved = move(panCamera(getCamera(), vx * elapsed, vy * elapsed, getViewport(), getPageHeight()));
      const decay = Math.exp(-elapsed / FLICK_DECAY_MS);
      vx *= decay;
      vy *= decay;
      // Against an edge, or slowed to nothing: done.
      if (moved && Math.hypot(vx, vy) > FLICK_STOP_SPEED) flick = raf(step);
    };
    flick = raf(step);
  };

  /** The pen was seen: the hand already on the glass was a palm, so put the page back. */
  const onPen = (e) => {
    const back = guard.pen(e);
    if (back) move(back);
    if (back || e.type === 'pointerdown') {
      stopFlick();
      rebase();
    }
  };

  const onDown = (e) => {
    stopFlick();
    if (e.pointerType === 'pen') {
      onPen(e);
      return;
    }
    if (e.pointerType !== 'touch' || !onSurface(e.target)) return;
    guard.touchDown(e, getCamera());
    rebase();
  };

  const onMove = (e) => {
    if (e.pointerType === 'pen') {
      onPen(e);
      return;
    }
    if (!guard.count()) return;
    guard.touchMove(e);
    if (guard.isPalm(e.pointerId) || !ref) return;
    const list = guard.live();
    // One finger scrolls only a page that cannot be written on (fingerPans);
    // two scroll when they look deliberate (palmGuard.twoFingerScroll).
    if (list.length === 1 && !fingerPans()) return;
    if (list.length === 2 && !guard.twoFingerScroll()) return;
    if (list.length > 2) return;
    const at = measure(list);
    if (!engaged) {
      const slop = list.length === 1 ? PAN_SLOP_PX : PINCH_SLOP_PX;
      if (Math.hypot(at.x - ref.x, at.y - ref.y) < slop) return;
      // Start from here: the page does not jump by the slop.
      engaged = true;
      ref = at;
      return;
    }
    // Two fingers pan; the spread between them never zooms the page.
    move(panCamera(getCamera(), at.x - ref.x, at.y - ref.y, getViewport(), getPageHeight()));
    if (list.length === 1) {
      samples.push({ t: now(), x: at.x, y: at.y });
      if (samples.length > 12) samples.shift();
    }
    ref = at;
  };

  const onUp = (e) => {
    if (e.pointerType === 'pen') {
      onPen(e);
      return;
    }
    if (!guard.count()) return;
    const solo = guard.live().length === 1 && guard.count() === 1;
    const flickFrom = solo && engaged && e.type === 'pointerup' && fingerPans() ? samples : [];
    guard.touchUp(e);
    rebase();
    if (flickFrom.length) {
      samples = flickFrom;
      startFlick();
      samples = [];
    }
  };

  const onWheel = (e) => {
    if (!onSurface(e.target)) return;
    e.preventDefault();
    stopFlick();
    const viewport = getViewport();
    const unit = e.deltaMode === 1 ? LINE_PX : e.deltaMode === 2 ? viewport.height || 1 : 1;
    const dx = (e.deltaX || 0) * unit;
    const dy = (e.deltaY || 0) * unit;
    const camera = getCamera();
    if (e.ctrlKey || e.metaKey) {
      const by = Math.max(-WHEEL_ZOOM_MAX_PX, Math.min(WHEEL_ZOOM_MAX_PX, dy));
      const point = { x: e.clientX - (viewport.left || 0), y: e.clientY - (viewport.top || 0) };
      move(zoomCamera(camera, camera.z * Math.exp(-by * WHEEL_ZOOM_PER_PX), point, point, viewport, getPageHeight()));
    } else if (e.shiftKey && !dx) {
      move(panCamera(camera, -dy, 0, viewport, getPageHeight()));
    } else {
      move(panCamera(camera, -dx, -dy, viewport, getPageHeight()));
    }
  };

  const passive = { capture: true, passive: true };
  el.addEventListener('pointerdown', onDown, passive);
  win.addEventListener('pointermove', onMove, passive);
  win.addEventListener('pointerup', onUp, passive);
  win.addEventListener('pointercancel', onUp, passive);
  el.addEventListener('wheel', onWheel, { capture: true, passive: false });
  return () => {
    stopFlick();
    el.removeEventListener('pointerdown', onDown, passive);
    win.removeEventListener('pointermove', onMove, passive);
    win.removeEventListener('pointerup', onUp, passive);
    win.removeEventListener('pointercancel', onUp, passive);
    el.removeEventListener('wheel', onWheel, { capture: true });
  };
}

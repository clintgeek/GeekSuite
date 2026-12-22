/**
 * palmGuard.js — which touches may move the page, and when to put it back.
 *
 * Both writing surfaces share it (NoteGeek's sketch, GeekDay's day page).
 * Pure JS: the caller feeds it pointer events and applies what it says.
 *
 * The hand that writes rests on the glass, and it often lands BEFORE the pen
 * is in range, so "was the pen near?" alone is not enough. Four rules:
 *
 *   1. A wide contact (a palm, a knuckle) never moves the page.
 *   2. Two fingers scroll only when they look deliberate: exactly two live
 *      touches, neither wide, at least SCROLL_MIN_GAP_PX apart (a palm
 *      registers as several adjacent points) and no pen nearby.
 *   3. A touch that lands while the pen is near (hovering or down, or within
 *      PALM_PEN_NEAR_MS of either) is a palm for as long as it stays down.
 *   4. If the pen arrives while touches are already down, those touches were
 *      a palm after all: every one of them is marked, and the page goes back
 *      to where it was when the first of them landed (`restore`).
 *
 * Rule 4 only undoes a touch session that is still down. A scroll that ended
 * before the pen came in range is deliberate and is never undone.
 */
export const PALM_CONTACT_PX = 24;
/** A touch landing this soon after the pen was seen is the writing hand. */
export const PALM_PEN_NEAR_MS = 800;
/** Two scrolling fingers must be at least this far apart (CSS px). */
export const SCROLL_MIN_GAP_PX = 60;

const wide = (e) => (e.width || 0) >= PALM_CONTACT_PX || (e.height || 0) >= PALM_CONTACT_PX;

/**
 * @param {object} [opts]
 * @param {() => number} [opts.now]
 */
export function createPalmGuard({ now = () => performance.now() } = {}) {
  const touches = new Map(); // pointerId -> { x, y, palm }
  let lastPenAt = -Infinity;
  let penDown = false;
  let startCamera = null; // the camera when the first of the current touches landed

  const penNear = () => penDown || now() - lastPenAt < PALM_PEN_NEAR_MS;

  return {
    /** A touch landed. `camera` is the page position right now. */
    touchDown(e, camera) {
      if (touches.size === 0) startCamera = camera ? { ...camera } : null;
      touches.set(e.pointerId, { x: e.clientX, y: e.clientY, palm: wide(e) || penNear() });
    },
    touchMove(e) {
      const t = touches.get(e.pointerId);
      if (!t) return;
      t.x = e.clientX;
      t.y = e.clientY;
      if (wide(e)) t.palm = true; // the contact grew: a hand coming down
    },
    touchUp(e) {
      touches.delete(e.pointerId);
      if (touches.size === 0) startCamera = null;
    },
    /**
     * The pen was seen (hover, move, down or up). Returns the camera to put
     * the page back to, or null. Every touch already down becomes a palm.
     */
    pen(e) {
      lastPenAt = now();
      if (e.type === 'pointerdown') penDown = true;
      else if (e.type === 'pointerup' || e.type === 'pointercancel') penDown = false;
      if (touches.size === 0) return null;
      let hadLive = false;
      touches.forEach((t) => { if (!t.palm) hadLive = true; t.palm = true; });
      const back = startCamera;
      startCamera = null;
      // Touches that were already palms moved nothing, so there is nothing to undo.
      return hadLive ? back : null;
    },
    isPalm(pointerId) {
      return Boolean(touches.get(pointerId)?.palm);
    },
    /** The live (non-palm) touches, in landing order. */
    live() {
      return [...touches.entries()].filter(([, t]) => !t.palm).map(([id, t]) => ({ id, x: t.x, y: t.y }));
    },
    /** May exactly these two touches scroll the page now? */
    twoFingerScroll() {
      if (penNear() || touches.size !== 2) return false;
      const live = this.live();
      if (live.length !== 2) return false;
      return Math.hypot(live[0].x - live[1].x, live[0].y - live[1].y) >= SCROLL_MIN_GAP_PX;
    },
    count: () => touches.size,
    reset() { touches.clear(); startCamera = null; penDown = false; lastPenAt = -Infinity; },
  };
}

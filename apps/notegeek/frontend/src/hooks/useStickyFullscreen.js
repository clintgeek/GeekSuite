import { useCallback, useEffect, useRef, useState } from 'react';
import { useBackToClose } from '@geeksuite/ui';

/**
 * useStickyFullscreen — full screen that stays on until it is turned off.
 *
 * The browser's own fullscreen is not ours to keep: it drops it when the
 * tablet is rotated, when the screen sleeps or the clock comes on, when
 * another app comes forward. A sketch that depended on it fell back to the
 * normal page every time the tablet was put down.
 *
 * So "full screen" is the APP's mode (`on`): the caller lays its container
 * over the whole viewport with CSS while it is on. The browser's fullscreen
 * (which hides the system bars) is asked for on top of that, as a nicety:
 * - when the browser takes it away, `on` stays true and nothing moves;
 * - the next touch, pen stroke or key asks for it again (a browser grants
 *   fullscreen only from a user's own action, so it cannot come back sooner).
 *
 * It is the whole document that goes fullscreen, not the container: dialogs
 * and toasts that MUI portals to <body> stay visible.
 *
 * Turning it off: the toggle; Back (one press leaves the browser's
 * fullscreen, the next leaves ours); and on a desktop, Escape (the browser
 * takes Escape for itself, so there a visible exit is read as "leave").
 */

/** A mouse-and-keyboard machine: nothing there takes fullscreen away but the user. */
export const DESKTOP_QUERY = '(hover: hover) and (pointer: fine)';

const isDesktop = () => {
  try { return Boolean(window.matchMedia?.(DESKTOP_QUERY)?.matches); } catch { return false; }
};

const ask = () => {
  const el = document.documentElement;
  if (document.fullscreenElement || typeof el.requestFullscreen !== 'function') return Promise.resolve(false);
  try {
    return Promise.resolve(el.requestFullscreen({ navigationUI: 'hide' })).then(() => true, () => false);
  } catch {
    return Promise.resolve(false);
  }
};

const leave = () => {
  if (!document.fullscreenElement || typeof document.exitFullscreen !== 'function') return;
  try { Promise.resolve(document.exitFullscreen()).catch(() => {}); } catch { /* not in fullscreen after all */ }
};

/**
 * @returns {{ on: boolean, toggle: () => void }}
 * Mark the toggle button `data-fullscreen-toggle`: a press on it is never
 * read as "ask the browser for fullscreen again".
 */
export function useStickyFullscreen() {
  const [on, setOn] = useState(false);
  const onRef = useRef(false);
  // Whether the browser's fullscreen is worth asking for again. False once it
  // has refused (an iPhone has none); true again when it was had and lost.
  const wantRef = useRef(false);
  // Our own exit is on its way: the fullscreenchange it causes is not news.
  const leavingRef = useRef(false);

  const set = useCallback((next) => {
    onRef.current = next;
    setOn(next);
  }, []);

  const turnOff = useCallback(() => {
    if (!onRef.current) return;
    wantRef.current = false;
    leavingRef.current = Boolean(document.fullscreenElement);
    set(false);
    leave();
  }, [set]);

  const toggle = useCallback(() => {
    if (onRef.current) { turnOff(); return; }
    set(true);
    wantRef.current = true;
    ask().then((got) => { if (!got && !document.fullscreenElement) wantRef.current = false; });
  }, [set, turnOff]);

  useBackToClose(on, turnOff);

  useEffect(() => {
    const onChange = () => {
      if (document.fullscreenElement) return;
      if (leavingRef.current) { leavingRef.current = false; return; }
      if (!onRef.current) return;
      // Escape on a desktop, with the page in view: the user left.
      if (isDesktop() && document.visibilityState !== 'hidden') { turnOff(); return; }
      // Rotation, sleep, the clock, another app: stay. `wantRef` is still
      // true (it was granted), so the next touch asks again.
    };
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, [turnOff]);

  useEffect(() => {
    if (!on) return undefined;
    const again = (event) => {
      if (!onRef.current || !wantRef.current || document.fullscreenElement) return;
      if (event.target?.closest?.('[data-fullscreen-toggle]')) return;
      wantRef.current = false;
      ask().then((got) => { if (got) wantRef.current = true; });
    };
    const opts = { capture: true, passive: true };
    // pointerup, not pointerdown: a touch or a pen counts as the user's action only when it lifts.
    window.addEventListener('pointerup', again, opts);
    window.addEventListener('keydown', again, opts);
    return () => {
      window.removeEventListener('pointerup', again, opts);
      window.removeEventListener('keydown', again, opts);
    };
  }, [on]);

  // Leaving the editor leaves fullscreen.
  useEffect(() => () => { if (onRef.current) leave(); }, []);

  return { on, toggle };
}

export default useStickyFullscreen;

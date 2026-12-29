// Vitest + Testing Library setup; mirrors bookgeek web's.
import '@testing-library/jest-dom';
import { afterEach } from 'vitest';
import { cleanup } from '@testing-library/react';
import { undoSend } from '../undoSend.js';

// A send waits six seconds for Undo (DAILY_USE_SPEC D8). Tests that send are
// about what is sent, not the wait: it is off unless a test turns it on.
undoSend.ms = 0;
afterEach(() => { undoSend.ms = 0; });

// jsdom has no matchMedia / ResizeObserver / IntersectionObserver; MUI's
// useMediaQuery, GeekShell/GeekSheet breakpoints and the library sentinel
// all reach for them.
// build.test.js runs in node (it runs a real build): nothing below applies there.
if (typeof window !== 'undefined') {
  // A matchMedia that reads the query. The app asks "wide?" through the suite
  // shell (`max-width:899.95px`), so a stub that answers false to everything
  // would call every test a desktop. Tests are a phone unless they say
  // otherwise: `setViewportWidth(1280)`, reset after each test.
  const PHONE_WIDTH = 390;
  let viewportWidth = PHONE_WIDTH;
  function matches(query) {
    const features = String(query).match(/\(([^()]+)\)/g) || [];
    if (!features.length) return false;
    return features.every((feature) => {
      const [key, raw = ''] = feature.slice(1, -1).split(':').map((part) => part.trim());
      if (key === 'min-width') return viewportWidth >= parseFloat(raw);
      if (key === 'max-width') return viewportWidth <= parseFloat(raw);
      return false;
    });
  }
  window.matchMedia = (query) => ({
    matches: matches(query),
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  });
  globalThis.setViewportWidth = (width) => { viewportWidth = width; window.innerWidth = width; };
  // Width and height together, for the layouts that follow orientation
  // (`setViewportSize(800, 1280)` is a tablet held upright). Height is 768 otherwise.
  const DEFAULT_HEIGHT = 768;
  globalThis.setViewportSize = (width, height) => { globalThis.setViewportWidth(width); window.innerHeight = height; };
  // jsdom starts at 1024 wide; the layout reads window.innerWidth, so the
  // first test of a file must start at the phone size too, not only later ones.
  globalThis.setViewportSize(PHONE_WIDTH, DEFAULT_HEIGHT);
  afterEach(() => globalThis.setViewportSize(PHONE_WIDTH, DEFAULT_HEIGHT));

  // An overlay that is still open when a test ends (a compose, a dialog) gives
  // its history entry back as it unmounts, a moment later. Let that land in
  // the test that caused it, then start the next one on a clean entry.
  // Not a fixed pause: it waits only if an overlay's entry (the suite back
  // stack's `__geekBack` mark) really is the one we are on, and then for the
  // step back that removes it. The second is a stop for a history that never
  // answers, not a timing the tests lean on.
  const onOverlayEntry = () => Array.isArray(window.history.state?.__geekBack) && window.history.state.__geekBack.length > 0;
  afterEach(async () => {
    cleanup();
    if (onOverlayEntry()) {
      await new Promise((resolve) => {
        const done = () => { window.removeEventListener('popstate', check); clearTimeout(stop); resolve(); };
        const check = () => { if (!onOverlayEntry()) done(); };
        const stop = setTimeout(done, 1000);
        window.addEventListener('popstate', check);
      });
    }
    window.history.replaceState(null, '', '/');
  });

  if (!window.ResizeObserver) {
    window.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }

  if (!window.IntersectionObserver) {
    window.IntersectionObserver = class IntersectionObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }

  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = () => {};
  }
}

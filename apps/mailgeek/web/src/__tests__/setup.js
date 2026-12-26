// Vitest + Testing Library setup; mirrors bookgeek web's.
import '@testing-library/jest-dom';
import { afterEach } from 'vitest';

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
  afterEach(() => globalThis.setViewportWidth(PHONE_WIDTH));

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

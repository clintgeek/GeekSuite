/**
 * What the service worker may answer from its own cache. Never the API: a
 * reload on a slow connection used to be handed a five-minute-old answer as a
 * normal 200, so a medication ticked a minute ago came back as an empty box.
 * What the app wants with no signal it keeps itself, per person (src/offline/).
 */
import { describe, it, expect, vi } from 'vitest';

vi.mock('vite', () => ({ defineConfig: (config) => config }));
vi.mock('@vitejs/plugin-react', () => ({ default: () => null }));
vi.mock('@geeksuite/user/vite', () => ({ themePreboot: () => null }));
vi.mock('vite-plugin-pwa', () => ({ VitePWA: (options) => ({ pwa: options }) }));
const { default: config } = await import('../../vite.config.js');
const { runtimeCaching } = config.plugins.flat().find((p) => p?.pwa).pwa.workbox;

/** Workbox takes the first route that matches. */
const handlerFor = (path, destination = '') => runtimeCaching
  .find(({ urlPattern }) => urlPattern({ url: new URL(path, 'https://fit.example.test'), request: { destination } }))?.handler;

describe('the service worker', () => {
  it.each([
    '/api/meds/logs/by-date?date=2026-10-16', '/api/logs/abc', '/api/influx/trends', '/api/fitness/garmin/daily/', '/api/google-health/status',
    '/api/foods/suggest?q=egg', '/api/foods/favorites', '/api/me', '/api/auth/me', '/api/users/me',
  ])('never answers %s from a cache', (path) => expect(handlerFor(path)).toBe('NetworkOnly'));

  it('still keeps pictures, scripts and fonts', () => {
    expect(handlerFor('/icons/a.png', 'image')).toBe('StaleWhileRevalidate');
    expect(handlerFor('/assets/a.woff2', 'font')).toBe('StaleWhileRevalidate');
  });
});

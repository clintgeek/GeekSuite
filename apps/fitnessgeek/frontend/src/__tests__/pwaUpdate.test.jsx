/**
 * New versions arrive as they do in the rest of the suite (TodoGeek): the
 * worker takes over at once, the page reloads into it, and the shared
 * "Updating…" indicator says so. main.jsx does the registering; nothing
 * holds an update back until the app is hidden any more.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect, vi } from 'vitest';

const registerSW = vi.hoisted(() => vi.fn());
vi.mock('virtual:pwa-register', () => ({ registerSW }));
vi.mock('react-dom/client', () => ({ createRoot: () => ({ render: vi.fn() }) }));
vi.mock('../App.jsx', () => ({ default: () => null }));
vi.mock('@geeksuite/api-client', () => ({ GeekSuiteApolloProvider: ({ children }) => children }));

const source = (file) => readFileSync(resolve(__dirname, '../..', file), 'utf8');

describe('app updates', () => {
  it('registers the service worker at startup, straight away', async () => {
    await import('../main.jsx');
    expect(registerSW).toHaveBeenCalledWith({ immediate: true });
  });

  it('the build is autoUpdate: the new worker does not wait', () => {
    const config = source('vite.config.js');
    expect(config).toMatch(/registerType: 'autoUpdate'/);
    expect(config).toMatch(/skipWaiting: true/);
    expect(config).toMatch(/clientsClaim: true/);
  });

  it('the app mounts the shared update indicator', () => {
    expect(source('src/App.jsx')).toMatch(/<GeekUpdateIndicator \/>/);
  });
});

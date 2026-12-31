/**
 * public/push-sw.js, the reminder half of the service worker, run against a
 * fake `self`. The build pulls it into the generated sw.js (importScripts).
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect, vi } from 'vitest';

const source = (file) => readFileSync(resolve(__dirname, '../..', file), 'utf8');
const SCOPE = 'https://fit.example.test/';

function worker(windows = []) {
  const handlers = {};
  const self = {
    registration: { scope: SCOPE, showNotification: vi.fn(async () => {}) },
    clients: { matchAll: vi.fn(async () => windows), openWindow: vi.fn(async () => {}) },
    addEventListener: (type, fn) => { handlers[type] = fn; },
  };
  new Function('self', source('public/push-sw.js'))(self);
  const fire = async (type, event) => {
    let waited;
    handlers[type]({ ...event, waitUntil: (p) => { waited = p; } });
    await waited;
  };
  return { self, fire };
}

const pushed = (payload) => ({ data: { json: () => payload, text: () => JSON.stringify(payload) } });
const tapped = (data) => ({ notification: { data, close: vi.fn() } });
const windowAt = (path) => {
  const client = { url: new URL(path, SCOPE).href, focus: vi.fn(async () => client), navigate: vi.fn(async () => client) };
  return client;
};

describe('a push', () => {
  it('shows the notification the server described', async () => {
    const { self, fire } = worker();
    await fire('push', pushed({ title: 'Lunch', body: 'Nothing logged for lunch yet.', url: '/', tag: 'fitnessgeek-meals-lunch' }));
    expect(self.registration.showNotification).toHaveBeenCalledWith('Lunch', expect.objectContaining({
      body: 'Nothing logged for lunch yet.', tag: 'fitnessgeek-meals-lunch', data: { url: '/' }, icon: '/icons/icon-192.png',
    }));
  });

  it('shows something even when the payload cannot be read', async () => {
    const { self, fire } = worker();
    await fire('push', { data: { json: () => { throw new Error('not json'); }, text: () => 'x' } });
    expect(self.registration.showNotification).toHaveBeenCalledWith('FitnessGeek', expect.objectContaining({ data: { url: '/dashboard' } }));
  });
});

describe('a tap', () => {
  it('opens the app at the address named when no window is open', async () => {
    const { self, fire } = worker();
    const event = tapped({ url: '/weight' });
    await fire('notificationclick', event);
    expect(event.notification.close).toHaveBeenCalled();
    expect(self.clients.openWindow).toHaveBeenCalledWith('/weight');
  });

  it('falls back to Today, and never leaves the app’s own origin', async () => {
    for (const data of [undefined, {}, { url: 'https://elsewhere.example/x' }, { url: '/' }]) {
      const { self, fire } = worker();
      await fire('notificationclick', tapped(data));
      expect(self.clients.openWindow).toHaveBeenCalledWith('/dashboard');
    }
  });

  it('focuses the open window and takes it there', async () => {
    const open = windowAt('/settings');
    const { self, fire } = worker([open]);
    await fire('notificationclick', tapped({ url: '/' }));
    expect(open.focus).toHaveBeenCalled();
    expect(open.navigate).toHaveBeenCalledWith('/dashboard');
    expect(self.clients.openWindow).not.toHaveBeenCalled();
  });

  it('does not reload a window that is already there', async () => {
    const open = windowAt('/dashboard');
    const { fire } = worker([open]);
    await fire('notificationclick', tapped({ url: '/' }));
    expect(open.focus).toHaveBeenCalled();
    expect(open.navigate).not.toHaveBeenCalled();
  });
});

describe('the build', () => {
  it('pulls push-sw.js into the generated worker and does not precache it', () => {
    const config = source('vite.config.js');
    expect(config).toMatch(/importScripts: \['push-sw\.js'\]/);
    expect(config).toMatch(/globIgnores: \[[^\]]*'push-sw\.js'/);
  });
});

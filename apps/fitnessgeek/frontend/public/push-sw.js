/**
 * push-sw.js: the reminder half of FitnessGeek's service worker, modelled on
 * TodoGeek's. VitePWA still generates sw.js; workbox's `importScripts` pulls
 * this in (vite.config.js).
 *
 * The payload is what the gateway's reminderService.payloadFor sends:
 *   { title, body, url, tag }
 */

const HOME = '/dashboard';

/** A path on this app for whatever the notification names; Today otherwise. */
function targetFor(url) {
  try {
    const target = new URL(url || HOME, self.registration.scope);
    if (target.origin !== new URL(self.registration.scope).origin) return HOME;
    // '/' only redirects to Today.
    const path = target.pathname === '/' ? HOME : target.pathname;
    return path + target.search + target.hash;
  } catch {
    return HOME;
  }
}

self.addEventListener('push', (event) => {
  let payload = {};
  try {
    payload = (event.data && event.data.json()) || {};
  } catch {
    // Unreadable, but a push must still show something.
  }

  event.waitUntil(
    self.registration.showNotification(payload.title || 'FitnessGeek', {
      body: payload.body || '',
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      // Today's replaces yesterday's unread one.
      tag: payload.tag || 'fitnessgeek-reminder',
      data: { url: payload.url || HOME },
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = targetFor(event.notification.data && event.notification.data.url);

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => {
      for (const client of windows) {
        if (!client.url.startsWith(self.registration.scope) || !('focus' in client)) continue;
        const at = new URL(client.url);
        // Already there: no reload, so nothing half typed is lost.
        if ('navigate' in client && at.pathname + at.search + at.hash !== target) {
          client.navigate(target).catch(() => {});
        }
        return client.focus();
      }
      return self.clients.openWindow ? self.clients.openWindow(target) : undefined;
    })
  );
});

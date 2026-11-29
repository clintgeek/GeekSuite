/* eslint-env serviceworker */
/**
 * push-sw.js — the reminder half of TodoGeek's service worker.
 *
 * This file is NOT the service worker. VitePWA generates sw.js with workbox
 * (precaching, runtime caching, auto-update) and pulls this in at the top via
 * workbox's `importScripts` option — see vite.config.js. Keeping the handlers
 * here means the generated worker stays generated and we never hand-maintain a
 * precache manifest.
 *
 * The payload is whatever reminderService.buildPayload produced:
 *   { title, body, tags, dueDate, taskId, url }
 *
 * The server cannot know the viewer's timezone, so `body` carries a UTC
 * fallback and the local time is rendered here instead.
 *
 * ## Done and Tomorrow (2026-11-29, UX review §4)
 * The notification carries two buttons, Done and Tomorrow (Android shows
 * them; iOS web push shows the plain notification). They do NOT call the
 * gateway from here: a write needs the double-submit CSRF header read off
 * `document.cookie` and, on some devices, the bearer token kept in
 * localStorage, and a worker can reach neither — nor refresh an expired
 * session. So a button opens the app at `/today?act=done&task=<id>` (or
 * `act=tomorrow`), and the app does it there with its own signed-in client,
 * with the usual Undo (pages/TodayPage.jsx, `useNotificationAction`). A tap on
 * the notification itself opens that task (`/today?task=<id>`).
 */

/** The URL a tap (`action` '' ) or a button ('done' | 'tomorrow') opens. */
function targetFor(data, action) {
  const base = (data && data.url) || '/today';
  const taskId = data && data.taskId;
  if (!taskId) return base;
  let url;
  try {
    url = new URL(base, self.registration.scope);
  } catch {
    return base;
  }
  url.searchParams.set('task', String(taskId));
  if (action === 'done' || action === 'tomorrow') url.searchParams.set('act', action);
  return url.pathname + url.search;
}

self.addEventListener('push', (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = { title: 'TodoGeek', body: event.data ? event.data.text() : '' };
  }

  const title = payload.title || 'TodoGeek reminder';

  // Prefer a locally-formatted due time over the server's UTC fallback.
  let body = payload.body || '';
  if (payload.dueDate) {
    const due = new Date(payload.dueDate);
    if (!Number.isNaN(due.getTime())) {
      const time = due.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
      const tags = (payload.tags || []).map((t) => `#${t}`).join(' ');
      body = [`Due ${time}`, tags].filter(Boolean).join(' · ');
    }
  }

  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      // One notification per task: a re-push for the same task replaces rather
      // than stacks.
      tag: payload.taskId ? `todo-task-${payload.taskId}` : 'todo-reminder',
      data: { url: payload.url || '/today', taskId: payload.taskId || null },
      actions: payload.taskId
        ? [{ action: 'done', title: 'Done' }, { action: 'tomorrow', title: 'Tomorrow' }]
        : [],
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = targetFor(event.notification.data, event.action);

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      // Focus an already-open TodoGeek tab in preference to opening another.
      for (const client of clientList) {
        if (client.url.includes(self.registration.scope) && 'focus' in client) {
          if ('navigate' in client) client.navigate(target).catch(() => {});
          return client.focus();
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow(target);
      return undefined;
    })
  );
});

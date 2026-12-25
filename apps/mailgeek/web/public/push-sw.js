// MailGeek push handler, pulled into the generated service worker
// (vite.config.js workbox.importScripts). Payload: { title, body, url, tag },
// sender and subject only (INBOX_SPEC §4.4). Clicks open same-origin paths only.
function safePath(url) {
  return typeof url === 'string' && url.startsWith('/') && !url.startsWith('//') && !url.includes('\\') ? url : '/';
}

self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = {}; }
  const title = typeof data.title === 'string' && data.title ? data.title.slice(0, 80) : 'MailGeek';
  event.waitUntil(self.registration.showNotification(title, {
    body: typeof data.body === 'string' ? data.body.slice(0, 140) : 'New mail',
    tag: typeof data.tag === 'string' ? data.tag.slice(0, 64) : 'mailgeek',
    icon: '/icons/icon.svg',
    data: { url: safePath(data.url) },
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL(safePath(event.notification.data && event.notification.data.url), self.location.origin).href;
  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const w of wins) {
      if (new URL(w.url).origin === self.location.origin) {
        await w.focus();
        return w.navigate(url).catch(() => undefined);
      }
    }
    return self.clients.openWindow(url);
  })());
});

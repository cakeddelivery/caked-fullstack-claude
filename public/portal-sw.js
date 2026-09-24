/* Portal service worker: push notifications only. It never intercepts fetch or caches anything —
 * the customer portal carries per-order credentials in its URL and must never be cached (see sw.js's own note). */

self.addEventListener('install', () => { self.skipWaiting(); });
self.addEventListener('activate', (event) => { event.waitUntil(self.clients.claim()); });

self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { /* malformed payload: show a generic notice instead of failing silently */ }
  event.waitUntil(self.registration.showNotification(data.title || 'Cak Ed', { body: data.body || '', tag: data.tag, data: { url: data.url || '/' } }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = event.notification.data && event.notification.data.url ? event.notification.data.url : '/';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const client of list) if (client.url === url && 'focus' in client) return client.focus();
      return self.clients.openWindow(url);
    }),
  );
});

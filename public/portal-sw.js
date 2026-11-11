/* Portal service worker: push notifications only. It never intercepts fetch or caches anything —
 * the customer portal carries per-order credentials in its URL and must never be cached (see sw.js's own note). */

self.addEventListener('install', () => { self.skipWaiting(); });
self.addEventListener('activate', (event) => { event.waitUntil(self.clients.claim()); });

// Push notifications and their click handling are shared by every worker of the site.
importScripts('/push-handlers.js');

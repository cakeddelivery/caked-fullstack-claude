/* Cak Ed service worker: keeps the app shell available on slow or lost connections.
 * It never touches the API, private files or customer invoice pages (/portal/<token>), which carry credentials.
 * This file is a TEMPLATE: scripts/build-assets.mjs substitutes __BUILD_HASH__ below with a hash of the built
 * shell assets and writes the result to public/sw.js (gitignored, regenerated every build) — a hand-maintained
 * version string used to need a developer to remember to bump it after every shell-breaking deploy, and at least
 * once already didn't get bumped in time (audit finding, 13 Okt 2026). Edit this file, never public/sw.js. */
const CACHE = 'ce-shell-__BUILD_HASH__';
// Scripts and styles are requested under a versioned, immutable prefix (/assets/v<hash>/...), so they are cached on first use below, not listed here.
const SHELL = ['/', '/fonts/plus-jakarta-sans-latin.woff2', '/manifest.webmanifest', '/icons/icon-192.png'];
const NETWORK_WAIT_MS = 3500;

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => Promise.allSettled(SHELL.map((url) => cache.add(url)))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)))).then(() => self.clients.claim()));
});

const isVersioned = (url) => /^\/assets\/v[0-9a-f]{10}\//.test(url.pathname);

/** Versioned assets never change under the same URL: answer from the cache at once, fill it on first use. */
async function cacheFirst(request) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  const response = await fetch(request);
  if (response.ok) cache.put(request, response.clone());
  return response;
}

const isStatic = (url) => url.pathname.startsWith('/assets/') || url.pathname.startsWith('/icons/') || url.pathname.startsWith('/fonts/') || url.pathname === '/manifest.webmanifest';

/** Fresh when the network answers quickly, cached when it does not (offline, 3G, captive portals). */
async function networkFirst(request, fallbackKey) {
  const cache = await caches.open(CACHE);
  const network = fetch(request).then((response) => {
    if (response.ok) cache.put(fallbackKey ?? request, response.clone());
    return response;
  });
  const timeout = new Promise((resolve) => setTimeout(() => resolve(null), NETWORK_WAIT_MS));
  try {
    const first = await Promise.race([network, timeout]);
    if (first) return first;
    const cached = await cache.match(fallbackKey ?? request);
    return cached ?? network;
  } catch {
    const cached = await cache.match(fallbackKey ?? request);
    if (cached) return cached;
    throw new Error('offline');
  }
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/portal/') || url.pathname.startsWith('/health')) return;

  // The app itself: every navigation to the root shell resolves to the cached "/" when offline.
  if (request.mode === 'navigate') {
    if (url.pathname === '/' || url.pathname === '/index.html') event.respondWith(networkFirst(request, '/'));
    return;
  }
  if (isVersioned(url)) event.respondWith(cacheFirst(request));
  else if (isStatic(url)) event.respondWith(networkFirst(request));
});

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
      for (const client of list) if (client.url.startsWith(self.location.origin) && 'focus' in client) return client.focus();
      return self.clients.openWindow(url);
    }),
  );
});

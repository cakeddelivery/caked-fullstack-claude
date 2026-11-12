/* Push handling shared by every service worker of the site (the staff/driver app, the customer invoice, the marketplace):
 * each one loads this with importScripts('/push-handlers.js'), so a notification looks and behaves the same everywhere.
 * Never cache this file in a service worker's shell list: it must update together with the worker. */

/* Every push must show a notification: iOS and Chrome revoke the permission of a site that receives a push and stays silent. */
self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch (error) { /* malformed payload: show a generic notice instead of failing silently */ }
  const options = {
    body: data.body || '',
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    data: { url: data.url || '/' },
  };
  // Same tag = one notification per conversation or order: a new message replaces the old one and still makes the phone ring.
  if (data.tag) { options.tag = data.tag; options.renotify = true; }
  // An order offer must not slip by: it stays on screen until tapped and vibrates longer (where the phone allows it).
  if (data.urgent) { options.requireInteraction = true; options.vibrate = [400, 150, 400, 150, 600]; }
  event.waitUntil(self.registration.showNotification(data.title || 'Cak Ed', options));
});

/* Where the tapped notification must lead. A window of this site that is already open is reused and moved to the target page;
 * if the browser refuses to navigate it (an uncontrolled window, some iOS versions) the page is told to go there itself
 * (see the 'ce-open' message listener in the app), and only when there is no window at all is a new one opened. */
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const wanted = event.notification.data && event.notification.data.url ? event.notification.data.url : '/';
  const target = new URL(wanted, self.location.origin).href;
  event.waitUntil((async () => {
    const windows = (await self.clients.matchAll({ type: 'window', includeUncontrolled: true })).filter((client) => client.url.indexOf(self.location.origin) === 0);
    const pick = windows.find((client) => client.url === target) || windows.find((client) => client.visibilityState === 'visible') || windows[0];
    if (!pick) { await self.clients.openWindow(target); return; }
    try { await pick.focus(); } catch (error) { /* focus may be refused; navigation below still prepares the page */ }
    if (pick.url === target) return;
    try { if ('navigate' in pick) { await pick.navigate(target); return; } } catch (error) { /* fall through */ }
    try { pick.postMessage({ type: 'ce-open', url: target }); return; } catch (error) { /* fall through */ }
    await self.clients.openWindow(target);
  })());
});

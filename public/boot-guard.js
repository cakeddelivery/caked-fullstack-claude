/* Safety net for a blank page. Classic script, no inline code (the CSP forbids it).
 * A blank screen happens when the page shell comes from the phone's cache while the server is restarting (a deploy): the
 * scripts and styles then fail to load, nothing draws, and only the unstyled "Lewati Ke Konten" link is left.
 * 1. If the app has drawn nothing a few seconds after load, reload by itself a few times (the server is usually back within
 *    a minute), then show a short message with a clean reload. The message is styled from script, so it also reads well when the CSS is missing.
 * 2. A screen module that fails to load after a deploy (old page, new files) reloads the page once instead of staying blank.
 * 3. The skip link focuses the content without changing the address, so it never turns the URL into /#main. */
(function () {
  var KEY = 'ce-boot-retries';
  var CHUNK_KEY = 'ce-chunk-reload';
  var MAX_RETRIES = 6;
  function read(store, key) { try { return Number(store.getItem(key) || 0); } catch (error) { return 0; } }
  function write(store, key, value) { try { store.setItem(key, String(value)); } catch (error) { /* storage blocked */ } }
  function clear(store, key) { try { store.removeItem(key); } catch (error) { /* storage blocked */ } }

  document.addEventListener('click', function (event) {
    var link = event.target && event.target.closest ? event.target.closest('a.skip-link') : null;
    if (!link) return;
    event.preventDefault();
    var target = document.getElementById((link.getAttribute('href') || '').replace(/^#/, ''));
    if (target) { if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1'); target.focus(); }
  });

  window.addEventListener('unhandledrejection', function (event) {
    var message = String((event.reason && (event.reason.message || event.reason)) || '');
    if (!/dynamically imported module|importing a module script failed|error loading dynamically|failed to fetch dynamically/i.test(message)) return;
    if (Date.now() - read(sessionStorage, CHUNK_KEY) < 60000) return;
    write(sessionStorage, CHUNK_KEY, Date.now());
    window.location.reload();
  });

  function showMessage(app) {
    var main = document.createElement('main');
    main.className = 'ce-auth';
    main.style.cssText = 'font-family:system-ui,sans-serif;max-width:420px;margin:0 auto;padding:24px 16px;text-align:center';
    var title = document.createElement('h1');
    title.style.cssText = 'font-size:20px;margin:0 0 8px';
    title.textContent = 'Halaman belum dapat dimuat';
    var text = document.createElement('p');
    text.style.cssText = 'color:#555;margin:0 0 16px;line-height:1.4';
    text.textContent = 'Koneksi terputus atau aplikasi sedang diperbarui. Coba muat ulang. Bila tetap kosong, tekan tombol muat ulang bersih.';
    var buttonStyle = 'display:block;width:100%;box-sizing:border-box;padding:14px;margin:0 0 10px;border-radius:12px;font-size:16px;font-weight:700;';
    var reload = document.createElement('button');
    reload.type = 'button';
    reload.style.cssText = buttonStyle + 'border:0;background:#6834a6;color:#fff';
    reload.textContent = 'Muat ulang';
    reload.addEventListener('click', function () { clear(sessionStorage, KEY); window.location.reload(); });
    var clean = document.createElement('button');
    clean.type = 'button';
    clean.style.cssText = buttonStyle + 'border:1px solid #6834a6;background:#fff;color:#6834a6';
    clean.textContent = 'Muat ulang bersih';
    clean.addEventListener('click', function () {
      var jobs = [];
      if (navigator.serviceWorker && navigator.serviceWorker.getRegistrations) jobs.push(navigator.serviceWorker.getRegistrations().then(function (list) { return Promise.all(list.map(function (item) { return item.unregister(); })); }));
      if (window.caches && caches.keys) jobs.push(caches.keys().then(function (keys) { return Promise.all(keys.map(function (key) { return caches.delete(key); })); }));
      Promise.all(jobs).catch(function () { return undefined; }).then(function () { clear(sessionStorage, KEY); window.location.reload(); });
    });
    main.append(title, text, reload, clean);
    app.append(main);
  }

  function check() {
    var app = document.getElementById('app');
    if (!app) return;
    if (app.childElementCount > 0) { clear(sessionStorage, KEY); return; }
    var tries = read(sessionStorage, KEY);
    if (tries < MAX_RETRIES) { write(sessionStorage, KEY, tries + 1); window.location.reload(); return; }
    showMessage(app);
  }

  window.addEventListener('load', function () { window.setTimeout(check, 4000); });
})();

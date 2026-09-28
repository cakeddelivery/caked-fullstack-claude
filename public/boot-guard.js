/* Safety net for a blank page: if the app has drawn nothing a few seconds after the page finished loading (a script failed to
 * load or crashed), show a short message with a clean reload instead of leaving the screen empty. Classic script, no inline code. */
window.addEventListener('load', function () {
  window.setTimeout(function () {
    var app = document.getElementById('app');
    if (!app || app.childElementCount > 0) return;
    var section = document.createElement('section');
    section.className = 'ce-auth-card';
    var body = document.createElement('div');
    body.className = 'ce-auth-body';
    var title = document.createElement('h1');
    title.textContent = 'Halaman belum dapat dimuat';
    var text = document.createElement('p');
    text.className = 'ce-muted';
    text.textContent = 'Koneksi terputus atau berkas aplikasi belum termuat. Coba muat ulang. Bila tetap kosong, tekan tombol muat ulang bersih.';
    var reload = document.createElement('button');
    reload.type = 'button';
    reload.className = 'ce-btn ce-btn-primary ce-btn-full ce-btn-lg';
    reload.textContent = 'Muat ulang';
    reload.addEventListener('click', function () { window.location.reload(); });
    var clean = document.createElement('button');
    clean.type = 'button';
    clean.className = 'ce-btn ce-btn-ghost ce-btn-full';
    clean.textContent = 'Muat ulang bersih';
    clean.addEventListener('click', function () {
      var jobs = [];
      if (navigator.serviceWorker && navigator.serviceWorker.getRegistrations) jobs.push(navigator.serviceWorker.getRegistrations().then(function (list) { return Promise.all(list.map(function (item) { return item.unregister(); })); }));
      if (window.caches && caches.keys) jobs.push(caches.keys().then(function (keys) { return Promise.all(keys.map(function (key) { return caches.delete(key); })); }));
      Promise.all(jobs).catch(function () { return undefined; }).then(function () { window.location.reload(); });
    });
    body.append(title, text, reload, clean);
    section.append(body);
    var main = document.createElement('main');
    main.className = 'ce-auth';
    main.append(section);
    app.append(main);
  }, 3000);
});

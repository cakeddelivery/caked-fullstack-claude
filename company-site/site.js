(function () {
  document.getElementById('year').textContent = new Date().getFullYear();

  // On the staging copy (staging.caked.id) the marketplace and portal links lead to their staging hosts, so a change can be tried end to end.
  if (location.hostname.indexOf('staging.') === 0) {
    document.querySelectorAll('a[href^="https://"]').forEach(function (link) {
      var href = link.getAttribute('href') || '';
      var match = /^https:\/\/(app|driver|merchant)\.caked\.id(\/.*)?$/.exec(href);
      if (match) link.setAttribute('href', 'https://staging-' + match[1] + '.caked.id' + (match[2] || '/'));
    });
  }
  var toggle = document.getElementById('navToggle');
  var nav = document.getElementById('nav');
  toggle.addEventListener('click', function () {
    var open = nav.classList.toggle('is-open');
    toggle.setAttribute('aria-expanded', String(open));
  });
  nav.querySelectorAll('a').forEach(function (link) {
    link.addEventListener('click', function () { nav.classList.remove('is-open'); toggle.setAttribute('aria-expanded', 'false'); });
  });

  // Hero content the Admin can change (Pengaturan > Situs Company Profile). The page already holds the default text,
  // so a missing or broken config file simply leaves it as is.
  fetch('/site-config/site-config.json', { cache: 'no-cache' })
    .then(function (response) { return response.ok ? response.json() : null; })
    .then(function (config) {
      if (!config || typeof config !== 'object') return;
      var text = function (id, value) { if (typeof value === 'string' && value.trim()) document.getElementById(id).textContent = value; };
      text('heroTitle', config.hero_title);
      text('heroDesc', config.hero_description);
      text('heroPrimary', config.primary_label);
      text('heroSecondary', config.secondary_label);
      if (typeof config.banner_file === 'string' && /^banner-hero\.(jpg|png)$/.test(config.banner_file)) {
        var version = encodeURIComponent(String(config.version || ''));
        document.documentElement.style.setProperty('--hero-banner', 'url("/site-config/' + config.banner_file + '?v=' + version + '")');
      }
    })
    .catch(function () { /* keep defaults */ });
})();

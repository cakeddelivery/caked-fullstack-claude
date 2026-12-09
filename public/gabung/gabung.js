// Hanya satu tombol "Gabung Sekarang" terlihat sekaligus: tombol atas dan tombol bawah layar
// disembunyikan selama banner atau bagian ajakan di akhir halaman sedang terlihat.
(function () {
  var bar = document.getElementById('stickyCta');
  var hero = document.querySelector('.hero');
  var cta = document.querySelector('.cta');
  var root = document.documentElement;
  if (!hero || !('IntersectionObserver' in window)) { if (bar) bar.classList.add('show'); return; }
  var inHero = true, inCta = false;
  function sync() {
    var covered = inHero || inCta;
    root.classList.toggle('btn-covered', covered);
    if (bar) bar.classList.toggle('show', !covered);
  }
  var io = new IntersectionObserver(function (entries) {
    entries.forEach(function (e) { if (e.target === hero) inHero = e.isIntersecting; else inCta = e.isIntersecting; });
    sync();
  }, { threshold: 0 });
  io.observe(hero); if (cta) io.observe(cta);
  sync();
})();

// Kartu muncul halus saat di-scroll (animasi masuk).
(function () {
  var items = document.querySelectorAll('.card');
  if (!items.length || !('IntersectionObserver' in window) || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  document.documentElement.classList.add('js');
  var io = new IntersectionObserver(function (entries) {
    entries.forEach(function (e) { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } });
  }, { threshold: 0.12 });
  items.forEach(function (el, i) { el.classList.add('reveal'); el.style.transitionDelay = (i % 4) * 70 + 'ms'; io.observe(el); });
})();

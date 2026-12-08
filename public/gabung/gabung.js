// Tombol Daftar Sekarang di bawah layar baru muncul setelah banner (dengan tombolnya sendiri) tidak terlihat, supaya tidak dobel.
(function () {
  var bar = document.getElementById('stickyCta');
  var hero = document.querySelector('.hero');
  if (!bar || !hero || !('IntersectionObserver' in window)) { if (bar) bar.classList.add('show'); return; }
  new IntersectionObserver(function (entries) { bar.classList.toggle('show', !entries[0].isIntersecting); }, { threshold: 0 }).observe(hero);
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

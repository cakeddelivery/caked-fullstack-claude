/** PWA yang dibuka lama (HP tidak menutup aplikasinya) terus memakai kode lama setelah ada rilis baru.
 * Saat aplikasi kembali ke layar, bandingkan versi aset halaman ini dengan versi terbaru dari server;
 * bila beda, muat ulang. Kalau gagal (offline), diam saja. */
const currentVersion = (): string | null => {
  const script = Array.from(document.scripts).map((item) => item.src).find((src) => /\/assets\/v[0-9a-f]+\//.test(src));
  return script ? (/\/assets\/(v[0-9a-f]+)\//.exec(script)?.[1] ?? null) : null;
};

export function watchForNewVersion(): void {
  const running = currentVersion();
  if (!running) return;
  let lastCheck = Date.now();
  const check = async (): Promise<void> => {
    if (document.visibilityState !== 'visible' || !navigator.onLine || Date.now() - lastCheck < 30_000) return;
    lastCheck = Date.now();
    try {
      const response = await fetch(location.pathname + location.search, { cache: 'no-store', headers: { accept: 'text/html' } });
      const latest = /\/assets\/(v[0-9a-f]+)\//.exec(await response.text())?.[1];
      if (latest && latest !== running) location.reload();
    } catch { /* offline: coba lagi nanti */ }
  };
  document.addEventListener('visibilitychange', () => { void check(); });
  window.addEventListener('pageshow', () => { void check(); });
  window.setInterval(() => { void check(); }, 600_000);
}

import { errorState, skeleton } from './components.js';
import { mount } from './dom.js';

/**
 * A page whose code is downloaded on first use (Panduan Dan FAQ). Without this the screen stayed blank while the file was on
 * its way, and stayed blank for good when it did not arrive (audit 28 Des 2026). Retry reloads the page: a browser may keep
 * a failed module download and answer the next import with the same failure.
 */
export function lazyView<T>(host: HTMLElement, load: () => Promise<T>, render: (module: T) => void): void {
  mount(host, skeleton(4));
  void load().then(
    (module) => { if (host.isConnected) render(module); },
    () => { if (host.isConnected) mount(host, errorState('Halaman Ini Belum Bisa Dibuka. Periksa Koneksi Internet, Lalu Coba Lagi.', () => { window.location.reload(); })); },
  );
}

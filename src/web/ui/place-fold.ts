import type { OutletCandidate, OutletMatch } from '../../shared/outlet-match.js';
import { button } from './components.js';
import { h, mount, type Child } from './dom.js';

/**
 * Blok satu tempat pada order banyak tempat, bisa dilipat dan dibuka (Cak Ed, 1 Jan 2027). Kepalanya menyebut nama tempat, ringkasan isinya,
 * dan tombol Buka/Tutup; order satu tempat tidak dilipat dan tidak berkepala.
 */
export type PlaceFold = { root: HTMLDetailsElement; paint(title: string, meta: string, foldable: boolean): void };

export function placeFold(body: readonly Child[], className = 'ce-stop'): PlaceFold {
  const title = h('strong', { class: 'ce-stop-title' });
  const meta = h('small', { class: 'ce-place-meta' });
  const head = h('summary', { class: 'ce-place-head', hidden: true }, h('span', { class: 'ce-place-name' }, title, meta), h('span', { class: 'ce-place-toggle', 'aria-hidden': 'true' }));
  const root = h('details', { class: 'ce-place ' + className, open: true }, head, h('div', { class: 'ce-place-body' }, body)) as HTMLDetailsElement;
  return {
    root,
    paint(name, summary, foldable) {
      if (title.textContent !== name) title.textContent = name;
      if (meta.textContent !== summary) meta.textContent = summary;
      head.hidden = !foldable;
      if (!className) root.classList.toggle('ce-stop', foldable);
      if (!foldable) root.open = true;
    },
  };
}

/** Keterangan di bawah nama outlet yang diisi chat: terdaftar, baru, atau pilih salah satu yang mirip. */
export function outletMatchNote<T extends OutletCandidate>(host: HTMLElement, match: OutletMatch<T> | null, onPick: (outlet: T) => void): void {
  host.hidden = !match;
  if (!match) { mount(host); return; }
  if (match.kind === 'found') {
    const complete = match.outlet.address && match.outlet.region_name;
    mount(host, h('small', { class: 'ce-hint ce-hint-success' }, complete ? 'Outlet Terdaftar. Alamat Dan Region Terisi.' : 'Outlet Terdaftar. Alamat Atau Region Belum Tersimpan, Lengkapi.'));
  } else if (match.kind === 'new') {
    mount(host, h('small', { class: 'ce-hint ce-hint-warning' }, 'Outlet Baru, Belum Ada Di Daftar. Lengkapi Alamat Dan Region.'));
  } else {
    mount(host, h('small', { class: 'ce-hint ce-hint-warning' }, 'Ada Outlet Bernama Mirip. Pilih Yang Benar, Atau Biarkan Sebagai Outlet Baru:'),
      h('div', { class: 'ce-choice-row' }, match.options.map((item) => button(h('span', { class: 'ce-chatread-choice' }, item.name, item.address ? h('small', null, item.address) : null), { size: 'sm', onClick: () => onPick(item) }))));
  }
}

/** Jumlah baris barang, untuk ringkasan di kepala blok. */
export const detailCount = (text: string): string | null => { const count = text.split('\n').filter((line) => line.trim()).length; return count ? count + ' Baris Pesanan' : null; };

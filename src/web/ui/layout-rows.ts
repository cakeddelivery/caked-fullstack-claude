import { progressBar } from './components.js';
import { h, type Child } from './dom.js';

/** Dua kartu atau lebih sebaris (Cak Ed, 21 Des 2026): kartu berbagi lebar dan tidak meninggalkan ruang kosong; `wide` = kartu pertama dua kali lebih lebar di layar lebar. */
export const cols = (children: readonly (HTMLElement | null)[], wide = false): HTMLElement => h('div', { class: 'ce-cols' + (wide ? ' ce-cols-21' : '') }, children);
/** Baris dengan batang pembagian: nama, nilai, dan batang selebar bagiannya, rapat satu baris per layanan atau kategori. */
export function shareRows(rows: readonly { label: string; value: string; percent: number; onClick?: () => void }[]): HTMLElement {
  return h('div', { class: 'ce-svr' }, rows.map((row) => {
    const inner = [h('span', { class: 'ce-svr-name' }, row.label), h('strong', { class: 'ce-svr-val' }, row.value), progressBar(row.percent, row.label)];
    return row.onClick ? h('button', { type: 'button', class: 'ce-svr-row ce-link-row', onClick: row.onClick }, inner) : h('div', { class: 'ce-svr-row' }, inner);
  }));
}

/** Baris daftar rapat: nama dan nilai di satu baris, keterangan kecil di bawahnya; menggantikan tabel yang di HP berubah jadi kartu tinggi. */
export function compactRows(rows: readonly { name: Child; sub?: Child; value: Child; onClick?: () => void; ariaLabel?: string }[]): HTMLElement {
  return h('div', { class: 'ce-lrows' }, rows.map((row) => {
    const inner = [h('span', { class: 'ce-lrow-name' }, row.name), h('strong', { class: 'ce-lrow-val' }, row.value), row.sub ? h('small', { class: 'ce-lrow-sub' }, row.sub) : null];
    return row.onClick ? h('button', { type: 'button', class: 'ce-lrow', 'aria-label': row.ariaLabel, onClick: row.onClick }, inner) : h('div', { class: 'ce-lrow' }, inner);
  }));
}


/** Angka uang singkat untuk sumbu dan label grafik: 1,5 jt, 250 rb. */
export const compactRp = (value: number): string => (value >= 1_000_000 ? (value / 1_000_000).toFixed(1).replace('.', ',') + ' jt' : value >= 1_000 ? Math.round(value / 1_000) + ' rb' : String(value));

/** Kartu angka mini rata tengah. Angka selalu satu baris: ukurannya mengikuti angka terpanjang, jadi "Rp 4.500.000" tidak patah di tengah. */
export function miniTiles(items: readonly { label: string; value: string; note?: string; hot?: boolean }[], className = ''): HTMLElement {
  const figure = (value: string): boolean => /^[−+-]?\s?(Rp\s?)?[\d.,/\s]+$/.test(value);
  const longest = Math.max(4, ...items.filter((item) => figure(item.value)).map((item) => item.value.length));
  const box = h('div', { class: 'ce-ms' + (className ? ' ' + className : '') }, items.map((item) => h('div', { class: 'ce-ms-tile' + (item.hot ? ' is-hot' : '') },
    h('small', null, item.label), h('strong', { class: figure(item.value) ? 'is-figure' : '' }, item.value), item.note ? h('small', { class: 'ce-ms-note' }, item.note) : null)));
  box.style.setProperty('--ms-chars', String(longest));
  return box;
}

import { badge, dataTable, emptyState } from '../ui/components.js';
import { h } from '../ui/dom.js';
import { rupiah } from '../ui/format.js';

export type KlasemenRow = { rank: number; driver_id: string; code: string; name: string; orders: number; fee: number; mitra: number; is_me?: boolean };
export type KlasemenCategory = { category: 'ORDERS' | 'FEE' | 'MITRA'; label: string; prize: number; rows: KlasemenRow[]; winner: string | null };
export type Klasemen = { month: string; month_label: string; is_current: boolean; closed: boolean; generated_at: string; driver_count: number; config: { orders_prize: number; fee_prize: number }; categories: KlasemenCategory[] };

const MEDAL = ['🥇', '🥈', '🥉'];
export const rankLabel = (rank: number): string => (MEDAL[rank - 1] ?? '') + ' ' + rank;

/** One standings table per category: rank, driver, orders and ongkir. The driver's own row (driver portal) is highlighted. */
export function klasemenTable(category: KlasemenCategory, limit?: number): HTMLElement {
  if (!category.rows.length) return emptyState('chart', 'Belum Ada Order Selesai', 'Klasemen Terisi Setelah Ada Order Selesai Bulan Ini.');
  const rows = limit ? category.rows.slice(0, limit) : category.rows;
  const mitra = category.category === 'MITRA';
  return dataTable([{ label: '#', num: true, phone: 'lead' }, { label: 'Driver', title: true }, { label: mitra ? 'Order Mitra RS' : 'Order', num: true, ...(category.category === 'FEE' ? {} : { phone: 'value' as const }) }, ...(mitra ? [] : [{ label: 'Ongkir', num: true, ...(category.category === 'FEE' ? { phone: 'value' as const } : {}) }])],
    rows.map((row) => [rankLabel(row.rank), h('div', null, h('strong', null, row.name), row.is_me ? badge('Anda', 'info') : null, h('small', { class: 'ce-hint ce-block' }, row.code)), String(mitra ? row.mitra : row.orders), ...(mitra ? [] : [rupiah(row.fee)])]));
}

const esc = (value: string): string => value.replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char] ?? char);
const rp = (value: number): string => 'Rp ' + value.toLocaleString('id-ID');

/** A printable standings page in its own window; "Cetak / Simpan PDF" uses the browser's print dialog (Save as PDF). */
export function openKlasemenPreview(data: Klasemen): void {
  const win = window.open('', '_blank');
  if (!win) { window.alert('Izinkan Jendela Baru Agar Pratinjau PDF Bisa Dibuka.'); return; }
  const section = (category: KlasemenCategory) => {
    const prize = category.prize > 0 ? '<p class="prize">Hadiah juara: ' + rp(category.prize) + '</p>' : '';
    const body = category.rows.length
      ? category.rows.map((row) => '<tr' + (row.rank <= 1 ? ' class="top"' : '') + '><td class="n">' + row.rank + '</td><td>' + esc(row.name) + '<small>' + esc(row.code) + '</small></td><td class="n">' + (category.category === 'MITRA' ? row.mitra : row.orders) + '</td><td class="n">' + (category.category === 'MITRA' ? '-' : rp(row.fee)) + '</td></tr>').join('')
      : '<tr><td colspan="4">Belum ada order selesai.</td></tr>';
    return '<h2>' + esc(category.label) + '</h2>' + prize + '<table><thead><tr><th class="n">#</th><th>Driver</th><th class="n">' + (category.category === 'MITRA' ? 'Order Mitra RS' : 'Order') + '</th><th class="n">' + (category.category === 'MITRA' ? '' : 'Ongkir') + '</th></tr></thead><tbody>' + body + '</tbody></table>';
  };
  const printed = new Date().toLocaleString('id-ID', { dateStyle: 'long', timeStyle: 'short', timeZone: 'Asia/Jakarta' });
  win.document.write('<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Klasemen Driver ' + esc(data.month_label) + '</title><style>'
    + 'body{font:14px/1.45 system-ui,sans-serif;margin:24px;color:#111}h1{font-size:20px;margin:0}h2{font-size:16px;margin:22px 0 4px}p{margin:2px 0;color:#555}.prize{color:#0a6;font-weight:600}'
    + 'table{width:100%;border-collapse:collapse;margin-top:8px}th,td{padding:6px 8px;border-bottom:1px solid #ddd;text-align:left}th{background:#f3f3f3}.n{text-align:right;width:1%;white-space:nowrap}small{display:block;color:#777;font-size:11px}.top td{font-weight:700;background:#fff8e1}'
    + '.bar{margin-bottom:16px}button{font:inherit;padding:8px 16px;border:0;border-radius:8px;background:#0a6;color:#fff;cursor:pointer}@media print{.bar{display:none}body{margin:12mm}}</style></head><body>'
    + '<div class="bar"><button onclick="window.print()">Cetak / Simpan PDF</button></div>'
    + '<h1>Klasemen Driver · ' + esc(data.month_label) + '</h1><p>' + (data.is_current ? 'Peringkat sementara (bulan berjalan)' : 'Hasil akhir bulan') + ' · ' + data.driver_count + ' driver · dicetak ' + esc(printed) + ' WIB</p>'
    + data.categories.map(section).join('') + '</body></html>');
  win.document.close();
}

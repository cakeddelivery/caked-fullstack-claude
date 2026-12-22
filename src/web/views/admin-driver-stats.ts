import { get } from '../ui/api.js';
import { h, mount } from '../ui/dom.js';
import { miniTiles } from '../ui/layout-rows.js';

/**
 * Data Driver, tata letak padat (Cak Ed, 21 Des 2026): empat kartu angka dan Status BID dalam satu baris di atas daftar,
 * supaya halaman tidak dimulai dengan ruang kosong. Angkanya dari ringkasan dashboard yang sama dengan Beranda.
 */
type Overview = { drivers?: { total: number; on_bid: number; stay: number; on_progress: number; on_break: number; off_bid: number }; queues: Record<string, number> };

const SEGMENTS = [
  { key: 'stay', label: 'STAY', cls: 'is-stay' },
  { key: 'on_progress', label: 'ON PROG.', cls: 'is-prog' },
  { key: 'on_break', label: 'BREAK', cls: 'is-break' },
  { key: 'off_bid', label: 'OFF BID', cls: 'is-off' },
] as const;

export function driverStats(): HTMLElement {
  const box = h('div', { class: 'ce-dstat' });
  void get<Overview>('admin/dashboard?days=1').then(({ data }) => {
    const drivers = data.drivers;
    if (!drivers) return;
    const low = data.queues.low_balances ?? 0;
    const docs = data.queues.documents_expiring ?? 0;
    const total = Math.max(1, drivers.stay + drivers.on_progress + drivers.on_break + drivers.off_bid);
    const bar = h('div', { class: 'ce-sbar', role: 'img', 'aria-label': 'Status BID: ' + SEGMENTS.map((segment) => segment.label + ' ' + drivers[segment.key]).join(', ') },
      SEGMENTS.map((segment) => { const part = h('span', { class: 'ce-sbar-part ' + segment.cls }); part.style.flexGrow = String(drivers[segment.key]); return drivers[segment.key] > 0 ? part : null; }));
    mount(box,
      miniTiles([
        { label: 'Total Driver', value: String(drivers.total), note: 'Aktif Dan Training' },
        { label: 'ON BID', value: String(drivers.on_bid), note: drivers.stay + ' STAY · ' + drivers.on_progress + ' ON PROG.' },
        { label: 'Saldo Minim', value: String(low), note: 'Tidak Bisa ON BID', hot: low > 0 },
        { label: 'Dokumen ≤30 Hari', value: String(docs), note: 'SIM Atau STNK', hot: docs > 0 },
      ], 'ce-ms-4'),
      h('section', { class: 'ce-sbar-card', 'aria-label': 'Status BID' },
        h('strong', { class: 'ce-sbar-title' }, 'Status BID · ' + total + ' Driver'),
        bar,
        h('div', { class: 'ce-sbar-leg' }, SEGMENTS.map((segment) => h('span', null, h('i', { class: 'ce-sbar-dot ' + segment.cls }), segment.label + ' ', h('b', null, String(drivers[segment.key])))))));
  }).catch(() => { /* ringkasan hanya pelengkap; daftar driver tetap tampil */ });
  return box;
}

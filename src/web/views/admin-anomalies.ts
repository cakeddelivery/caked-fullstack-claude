import type { AppContext } from '../session.js';
import { get } from '../ui/api.js';
import { badge, button, dataTable, emptyState, errorState, pageHead, skeleton } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { clock } from '../ui/format.js';
import { kpiCard, kpiGrid } from './admin-kpi.js';

type Type = 'DUPLICATE_PROOF' | 'FAST_COMPLETE' | 'REPEAT_CUSTOMER';
type Item = { type: Type; severity: 'HIGH' | 'MEDIUM'; driver_id: string; driver_code: string; driver_name: string; title: string; detail: string; count: number; last_at: string; refs: string[] };
type Data = { generated_at: string; totals: Record<Type, number>; items: Item[] };

const TYPES: { key: Type; label: string; hint: string }[] = [
  { key: 'DUPLICATE_PROOF', label: 'Bukti TF Dobel', hint: 'Foto Bukti Top-Up Yang Sama Dipakai Lebih Dari Sekali' },
  { key: 'FAST_COMPLETE', label: 'Order Terlalu Cepat', hint: 'Order Selesai Hanya Beberapa Menit Setelah Dibuat' },
  { key: 'REPEAT_CUSTOMER', label: 'Pelanggan Berulang', hint: 'Banyak Order Driver Yang Sama Ke Nomor Yang Sama' },
];

/** Peringatan anomali dasar (Cak Ed, 12 Nov 2026): hanya penanda untuk diperiksa admin, tidak mengubah saldo atau status siapa pun. */
export function renderAdminAnomalies(host: HTMLElement, _app: AppContext, navigate: (path: string) => void): void {
  const kpis = h('div', null);
  const list = h('div', { class: 'ce-stack' });
  const stamp = h('p', { class: 'ce-muted ce-keep' });
  let filter: Type | 'ALL' = 'ALL';
  let data: Data | null = null;

  function draw(): void {
    if (!data) return;
    const current = data;
    mount(kpis, kpiGrid(TYPES.map((type, index) => kpiCard((['orange', 'skin', 'purple'] as const)[index]!, 'alert', type.label, String(current.totals[type.key]), type.hint, () => { filter = filter === type.key ? 'ALL' : type.key; draw(); }))));
    const rows = current.items.filter((item) => filter === 'ALL' || item.type === filter);
    mount(list, rows.length
      ? dataTable([{ label: 'Driver', title: true }, { label: 'Temuan' }, { label: 'Rincian' }, { label: 'Terakhir' }, { label: 'Aksi', action: true }],
        rows.map((item) => [
          h('div', null, h('strong', null, item.driver_name), h('small', { class: 'ce-hint ce-block' }, item.driver_code)),
          h('div', null, badge(TYPES.find((type) => type.key === item.type)!.label, item.severity === 'HIGH' ? 'danger' : 'warning'), h('small', { class: 'ce-hint ce-block' }, item.title)),
          h('small', null, item.detail),
          clock(item.last_at),
          button('Buka Driver', { size: 'sm', icon: 'eye', onClick: () => navigate('/driver?q=' + encodeURIComponent(item.driver_code)) }),
        ]))
      : emptyState('check', 'Tidak Ada Peringatan', 'Belum Ada Pola Yang Perlu Diperiksa Pada Periode Ini.'));
    mount(stamp, 'Diperbarui ' + clock(current.generated_at) + '.', h('span', { class: 'ce-desc-hide' }, ' Aturan Sederhana: Bukti TF Dengan Isi File Sama (90 Hari), Tiga Order Atau Lebih Selesai Di Bawah 3 Menit (14 Hari), Lima Order Atau Lebih Ke Pelanggan Yang Sama (7 Hari). Hanya Penanda, Bukan Bukti Kecurangan.'));
  }

  async function load(): Promise<void> {
    mount(list, skeleton(4));
    try { data = (await get<Data>('admin/anomalies')).data; draw(); }
    catch (error) { mount(list, errorState(error instanceof Error ? error.message : 'Peringatan Anomali Tidak Dapat Dimuat.', () => { void load(); })); }
  }

  mount(host, h('div', { class: 'ce-stack' },
    pageHead('Peringatan Anomali', 'Pola Yang Perlu Diperiksa: Bukti TF Dobel, Order Terlalu Cepat, Dan Pelanggan Berulang.', button('Muat Ulang', { icon: 'refresh', onClick: () => { void load(); } })),
    kpis, list, stamp));
  void load();
}

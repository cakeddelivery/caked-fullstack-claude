import type { AppContext } from '../session.js';
import { get } from '../ui/api.js';
import { badge, button, countLabel, dataTable, emptyState, errorState, field, pageHead, skeleton, type Tone } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { clock, rupiah } from '../ui/format.js';
import { scoreText } from '../ui/rating-text.js';
import { kpiCard, kpiGrid } from './admin-kpi.js';

type Flag = { code: string; label: string; points: number };
type Level = 'HIGH' | 'MEDIUM' | 'LOW';
type Row = {
  driver_id: string; driver_code: string; full_name: string; status: string; bid_status: string; balance: number; completed_30d: number; cancelled_30d: number;
  rating_average: number | null; rating_count: number; penalty_count: number; penalty_amount: number; on_bid_days_14d: number; check_in_days_14d: number; days_since_online: number | null;
  complaints_30d: number; open_complaints: number; risk_level: Level; risk_score: number; flags: Flag[];
};
type Board = { generated_at: string; window_days: number; totals: Record<Level, number>; drivers: Row[] };

const LEVEL: Record<Level, { label: string; tone: Tone }> = { HIGH: { label: 'Tinggi', tone: 'danger' }, MEDIUM: { label: 'Sedang', tone: 'warning' }, LOW: { label: 'Aman', tone: 'success' } };
const FILTERS: { key: Level | 'ALL'; label: string }[] = [{ key: 'ALL', label: 'Semua' }, { key: 'HIGH', label: 'Tinggi' }, { key: 'MEDIUM', label: 'Sedang' }, { key: 'LOW', label: 'Aman' }];

/** Admin overview of which drivers need attention, built from balance, fines, cancellations, ratings, attendance and customer complaints. */
export function renderAdminDriverRisk(host: HTMLElement, _app: AppContext, navigate: (path: string) => void): void {
  let level: Level | 'ALL' = 'ALL';
  let board: Board | null = null;
  const search = field({ name: 'q', label: 'Cari Nama Atau Kode Driver', type: 'search', placeholder: 'Ketik Kata Kunci…' });
  const kpis = h('div', null);
  const pills = h('div', { class: 'ce-tabs ce-seg', role: 'group', 'aria-label': 'Tingkat Risiko' });
  const list = h('div', { class: 'ce-stack' });
  const stamp = h('p', { class: 'ce-muted ce-keep' });

  function draw(): void {
    if (!board) return;
    const data = board;
    mount(kpis, kpiGrid([
      kpiCard('orange', 'alert', 'Risiko Tinggi', String(data.totals.HIGH), 'Perlu Ditindak Segera', () => { level = 'HIGH'; draw(); }),
      kpiCard('skin', 'bell', 'Risiko Sedang', String(data.totals.MEDIUM), 'Pantau Minggu Ini', () => { level = 'MEDIUM'; draw(); }),
      kpiCard('mint', 'check', 'Aman', String(data.totals.LOW), 'Tidak Ada Tanda Masalah', () => { level = 'LOW'; draw(); }),
      kpiCard('purple', 'users', 'Total Driver', String(data.totals.HIGH + data.totals.MEDIUM + data.totals.LOW), 'Aktif Dan Training', () => { level = 'ALL'; draw(); }),
    ]));
    mount(pills, FILTERS.map((item) => h('button', { type: 'button', class: 'ce-tab', 'aria-pressed': String(level === item.key), onClick: () => { level = item.key; draw(); } }, countLabel(item.label, item.key === 'ALL' ? data.totals.HIGH + data.totals.MEDIUM + data.totals.LOW : data.totals[item.key]))));
    const needle = search.value().trim().toLowerCase();
    const rows = data.drivers.filter((row) => (level === 'ALL' || row.risk_level === level) && (!needle || row.full_name.toLowerCase().includes(needle) || row.driver_code.toLowerCase().includes(needle)));
    mount(list, rows.length
      ? dataTable([{ label: 'Driver', title: true }, { label: 'Risiko' }, { label: 'Alasan' }, { label: 'Saldo', num: true }, { label: 'Order ' + data.window_days + ' hari' }, { label: 'Rating ' + data.window_days + ' hari' }, { label: 'Aksi', action: true }],
        rows.map((row) => [
          h('div', null, h('strong', null, row.full_name), h('small', { class: 'ce-hint ce-block' }, row.driver_code + (row.status === 'TRAINING' ? ' · Training' : ''))),
          badge(LEVEL[row.risk_level].label, LEVEL[row.risk_level].tone),
          row.flags.length ? h('div', { class: 'ce-badges ce-risk-flags' }, row.flags.map((flag) => badge(flag.label, flag.points >= 2 ? 'danger' : 'warning'))) : h('span', { class: 'ce-muted' }, 'Tidak Ada'),
          rupiah(row.balance),
          row.completed_30d + ' Selesai · ' + row.cancelled_30d + ' batal',
          row.rating_average === null ? 'Belum Ada' : scoreText(row.rating_average) + ' (' + row.rating_count + ')',
          button('Buka Driver', { size: 'sm', icon: 'eye', onClick: () => navigate('/driver?q=' + encodeURIComponent(row.driver_code)) }),
        ]))
      : emptyState('check', 'Tidak Ada Driver Di Sini', needle ? 'Coba Kata Kunci Lain.' : 'Tidak Ada Driver Pada Tingkat Risiko Ini.'));
    mount(stamp, 'Diperbarui ' + clock(data.generated_at) + '.', h('span', { class: 'ce-desc-hide' }, ' Dihitung dari saldo, denda, order dibatalkan driver, ulasan, absen 14 hari, dan keluhan pelanggan ' + data.window_days + ' Hari Terakhir. Penandaan Ini Hanya Penanda, Tidak Mengubah Status Atau Saldo Driver.'));
  }

  async function load(): Promise<void> {
    mount(list, skeleton(4));
    try {
      board = (await get<Board>('admin/drivers/risk-board')).data;
      draw();
    } catch (error) { mount(list, errorState(error instanceof Error ? error.message : 'Papan Risiko Tidak Dapat Dimuat.', () => { void load(); })); }
  }

  let timer = 0;
  search.input.addEventListener('input', () => { window.clearTimeout(timer); timer = window.setTimeout(draw, 200); });
  mount(host, h('div', { class: 'ce-stack' },
    pageHead('Papan Risiko', 'Driver Yang Perlu Perhatian, Dari Saldo, Denda, Pembatalan, Ulasan, Absen, Dan Keluhan.', button('Muat Ulang', { icon: 'refresh', onClick: () => { void load(); } })),
    kpis, h('div', { class: 'ce-toolbar' }, pills, h('div', { class: 'ce-toolbar-search' }, search.root)), list, stamp));
  void load();
}

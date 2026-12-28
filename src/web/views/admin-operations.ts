import type { AppContext } from '../session.js';
import { liveRefresh } from '../ui/realtime.js';
import { get } from '../ui/api.js';
import { badge, button, card, dataTable, emptyState, errorState, pageHead, skeleton, stat } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { clock } from '../ui/format.js';
import { icon } from '../ui/icons.js';
import { STATUS_LABEL } from './order-meta.js';

type Dashboard = {
  generated_at: string; business_date: string; slow_order_minutes: number;
  orders: { created_today: number; completed_today: number; cancelled_today: number; active_now: number; active_by_status: Record<string, number> };
  slow_orders: { order_code: string; status: string; customer_name: string; driver_name: string | null; driver_code: string | null; minutes_in_status: number; pickup_address: string | null; destination_address: string | null }[];
  drivers: { total: number; on_bid: number; stay: number; on_progress: number; on_break: number; off_bid: number; blocked_by_balance: number };
  merchants: { active_outlets: number; active_products: number; orders_from_outlets_today: number; top_outlets_today: { name: string | null; orders: number }[] };
  sla: {
    stages: { status: string; threshold_minutes: number; active: number; late: number; urgent: number; longest_minutes: number; average_minutes_today: number | null; p90_minutes_today: number | null; samples_today: number }[];
    breaches: { order_id: string; order_code: string; status: string; reason: string; customer_name: string; driver_name: string | null; driver_code: string | null; driver_whatsapp: string | null; minutes_in_status: number; threshold_minutes: number; severity: 'warning' | 'urgent' }[];
    total_late: number; total_urgent: number;
  };
};

const STAGES = ['ASSIGNED', 'GOING_TO_PICKUP', 'ARRIVED_PICKUP', 'PICKED_UP', 'GOING_TO_CUSTOMER', 'ARRIVED_CUSTOMER'] as const;
const waLink = (number: string): string => 'https://wa.me/' + number.replace(/\D/g, '');
const minutesText = (minutes: number): string => (minutes < 60 ? minutes + ' menit' : Math.floor(minutes / 60) + ' jam ' + (minutes % 60) + ' menit');

/** Operations overview: how orders are flowing, how loaded the drivers are, and which merchants are busy. */
export function renderAdminOperations(host: HTMLElement, _app: AppContext, navigate: (path: string) => void): void {
  const root = h('div', { class: 'ce-stack' });
  mount(host, root);
  mount(root, pageHead('Dashboard Operasional', 'Alur Order, Beban Driver, Dan Merchant Yang Sedang Ramai.'), skeleton(5));

  async function load(): Promise<void> {
    try {
      const { data } = await get<Dashboard>('admin/operations/dashboard');
      const notices: HTMLElement[] = [];
      if (data.slow_orders.length) notices.push(h('div', { class: 'ce-inline-notice ce-inline-notice-warning', role: 'status' }, icon('alert', { size: 18 }), h('span', null, data.slow_orders.length + ' Order Aktif Belum Ada Progres Lebih Dari ' + data.slow_order_minutes + ' menit.'), button('Lihat Order', { icon: 'package', onClick: () => navigate('/order') })));
      if (data.drivers.blocked_by_balance > 0) notices.push(h('div', { class: 'ce-inline-notice', role: 'status' }, icon('wallet', { size: 18 }), h('span', null, data.drivers.blocked_by_balance + ' Driver Bersaldo Minus Tidak Dapat ON BID Atau Membuat Order. Top-up Ditangani Admin Keuangan.')));

      const stageRows = STAGES.filter((stage) => (data.orders.active_by_status[stage] ?? 0) > 0);
      const other = Object.entries(data.orders.active_by_status).filter(([status]) => !(STAGES as readonly string[]).includes(status));

      mount(root,
        pageHead('Dashboard Operasional', 'Alur Order, Beban Driver, Dan Merchant Yang Sedang Ramai.', button('Muat Ulang', { icon: 'refresh', onClick: () => { void load(); } })),
        ...notices,
        card('Order Hari Ini · ' + data.business_date, h('div', { class: 'ce-stat-grid' }, stat('Order Dibuat', String(data.orders.created_today)), stat('Sedang Berjalan', String(data.orders.active_now)), stat('Selesai', String(data.orders.completed_today)), stat('Dibatalkan', String(data.orders.cancelled_today)))),
        h('div', { class: 'ce-split-even' },
          card('Driver', h('div', { class: 'ce-stack' }, h('div', { class: 'ce-stat-grid' }, stat('Total Driver ON', String(data.drivers.on_bid), 'STAY + ON PROGRESS'), stat('STAY', String(data.drivers.stay), 'Antrean Menunggu Order'), stat('ON PROGRESS', String(data.drivers.on_progress)), stat('BREAK', String(data.drivers.on_break)), stat('OFF BID', String(data.drivers.off_bid)), stat('Saldo Minus', String(data.drivers.blocked_by_balance), 'Tidak Dapat ON BID')),
            button('Buka Live Tracking', { icon: 'radar', onClick: () => navigate('/live') }))),
          card('Merchant (Outlet Dan Toko)', h('div', { class: 'ce-stack' }, h('div', { class: 'ce-stat-grid' }, stat('Outlet Aktif', String(data.merchants.active_outlets)), stat('Produk Aktif', String(data.merchants.active_products)), stat('Order Dari Outlet', String(data.merchants.orders_from_outlets_today), 'Hari Ini')),
            data.merchants.top_outlets_today.length
              ? dataTable([{ label: 'Outlet', title: true }, { label: 'Order Hari Ini', num: true }, { label: 'Aksi', action: true }],
                data.merchants.top_outlets_today.map((row, index) => [
                  h('div', null, h('strong', null, row.name ?? 'Tanpa Nama'), index === 0 ? badge('Teramai', 'brand') : null),
                  String(row.orders),
                  button('Buka Outlet', { size: 'sm', onClick: () => navigate('/master?tab=outlets') }),
                ]))
              : h('p', { class: 'ce-muted ce-keep' }, 'Belum Ada Order Dari Outlet Hari Ini. Order Yang Memilih Outlet Saat Dibuat Akan Dihitung Di Sini.')))),
        card('Order Yang Sedang Berjalan Menurut Tahap', stageRows.length || other.length
          ? h('div', { class: 'ce-stat-grid' }, [...stageRows.map((stage) => stat(STATUS_LABEL[stage] ?? stage, String(data.orders.active_by_status[stage]))), ...other.map(([status, total]) => stat(STATUS_LABEL[status] ?? status, String(total)))])
          : emptyState('package', 'Tidak Ada Order Berjalan', 'Order Yang Dibuat Driver Akan Muncul Di Sini Lengkap Dengan Tahapnya.')),
        card('Batas Waktu Tiap Tahap', h('div', { class: 'ce-stack' },
          h('p', { class: 'ce-muted ce-desc-hide' }, 'Order Aktif Yang Berada Di Satu Tahap Lebih Lama Dari Batasnya Ditandai. Rata-rata Dan 90% Order Dihitung Dari Order Hari Ini Yang Sudah Melewati Tahap Itu.'),
          dataTable([{ label: 'Tahap', title: true }, { label: 'Batas', num: true }, { label: 'Aktif', num: true }, { label: 'Terlambat', num: true }, { label: 'Rata-rata Hari Ini', num: true }, { label: '90% Order Selesai Dalam', num: true }],
            data.sla.stages.map((stage) => [
              h('strong', null, STATUS_LABEL[stage.status] ?? stage.status),
              stage.threshold_minutes + ' menit',
              String(stage.active),
              stage.late ? badge(stage.late + (stage.urgent ? ' · ' + stage.urgent + ' mendesak' : ''), stage.urgent ? 'danger' : 'warning') : '0',
              stage.average_minutes_today === null ? '—' : Math.round(stage.average_minutes_today) + ' Menit (' + stage.samples_today + ' order)',
              stage.p90_minutes_today === null ? '—' : Math.round(stage.p90_minutes_today) + ' menit',
            ])))),
        card('Order Yang Perlu Perhatian', data.sla.breaches.length
          ? dataTable([{ label: 'Order', title: true }, { label: 'Masalah' }, { label: 'Driver' }, { label: 'Sudah' }, { label: 'Aksi', action: true }],
            data.sla.breaches.map((row) => [
              h('div', null, h('strong', null, row.order_code), h('small', { class: 'ce-hint ce-block' }, row.customer_name)),
              h('div', null, badge(row.reason, row.severity === 'urgent' ? 'danger' : 'warning'), h('small', { class: 'ce-hint ce-block' }, STATUS_LABEL[row.status] ?? row.status)),
              row.driver_name ? h('div', null, row.driver_name, h('small', { class: 'ce-hint ce-block' }, row.driver_code ?? '')) : h('span', { class: 'ce-muted' }, 'Tanpa Driver'),
              h('span', null, minutesText(row.minutes_in_status), h('small', { class: 'ce-hint ce-block' }, 'batas ' + row.threshold_minutes + ' menit')),
              h('div', { class: 'ce-stack' },
                button('Lihat Order', { size: 'sm', icon: 'package', onClick: () => navigate('/order?q=' + encodeURIComponent(row.order_code)) }),
                row.driver_whatsapp ? h('a', { class: 'ce-btn ce-btn-secondary ce-btn-sm', href: waLink(row.driver_whatsapp), target: '_blank', rel: 'noopener noreferrer' }, icon('whatsapp', { size: 14 }), ' Hubungi Driver') : null),
            ]))
          : emptyState('check', 'Semua Order Berjalan Lancar', 'Order Yang Melewati Batas Waktu Tahapnya Akan Tampil Di Sini.')),
        h('p', { class: 'ce-muted ce-desc-hide' }, 'Diperbarui ' + clock(data.generated_at) + '. Angka uang dan saldo driver ada di menu Keuangan.'));
    } catch (error) { mount(root, errorState(error instanceof Error ? error.message : 'Dashboard Operasional Tidak Dapat Dimuat.', () => { mount(root, skeleton(5)); void load(); })); }
  }
  void load();
  // Driver counts (ON BID, STAY, ON PROGRESS) and order flow update at once on a server signal; no timer existed before, so 60 s is the new safety net.
  liveRefresh(root, ['queue', 'orders'], load, 60_000);
}

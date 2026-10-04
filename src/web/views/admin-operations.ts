import type { AppContext } from '../session.js';
import { get } from '../ui/api.js';
import { badge, button, card, dataTable, emptyState, errorState, pageHead, skeleton, stat } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { clock } from '../ui/format.js';
import { icon } from '../ui/icons.js';
import { STATUS_LABEL, statusTone } from './order-meta.js';

type Dashboard = {
  generated_at: string; business_date: string; slow_order_minutes: number;
  orders: { created_today: number; completed_today: number; cancelled_today: number; active_now: number; active_by_status: Record<string, number> };
  slow_orders: { order_code: string; status: string; customer_name: string; driver_name: string | null; driver_code: string | null; minutes_in_status: number; pickup_address: string | null; destination_address: string | null }[];
  drivers: { total: number; on_bid: number; stay: number; on_progress: number; on_break: number; off_bid: number; blocked_by_balance: number };
  merchants: { active_outlets: number; active_products: number; orders_from_outlets_today: number; top_outlets_today: { name: string | null; orders: number }[] };
};

const STAGES = ['ASSIGNED', 'GOING_TO_PICKUP', 'ARRIVED_PICKUP', 'PICKED_UP', 'GOING_TO_CUSTOMER', 'ARRIVED_CUSTOMER'] as const;
const minutesText = (minutes: number): string => (minutes < 60 ? minutes + ' menit' : Math.floor(minutes / 60) + ' jam ' + (minutes % 60) + ' menit');

/** Operations overview: how orders are flowing, how loaded the drivers are, and which merchants are busy. */
export function renderAdminOperations(host: HTMLElement, _app: AppContext, navigate: (path: string) => void): void {
  const root = h('div', { class: 'ce-stack' });
  mount(host, root);
  mount(root, pageHead('Dashboard Operasional', 'Alur order, beban driver, dan merchant yang sedang ramai.'), skeleton(5));

  async function load(): Promise<void> {
    try {
      const { data } = await get<Dashboard>('admin/operations/dashboard');
      const notices: HTMLElement[] = [];
      if (data.slow_orders.length) notices.push(h('div', { class: 'ce-inline-notice ce-inline-notice-warning', role: 'status' }, icon('alert', { size: 18 }), h('span', null, data.slow_orders.length + ' order aktif belum ada progres lebih dari ' + data.slow_order_minutes + ' menit.'), button('Lihat order', { icon: 'package', onClick: () => navigate('/order') })));
      if (data.drivers.blocked_by_balance > 0) notices.push(h('div', { class: 'ce-inline-notice', role: 'status' }, icon('wallet', { size: 18 }), h('span', null, data.drivers.blocked_by_balance + ' driver bersaldo minus tidak dapat ON BID atau membuat order. Top-up ditangani Finance.')));

      const stageRows = STAGES.filter((stage) => (data.orders.active_by_status[stage] ?? 0) > 0);
      const other = Object.entries(data.orders.active_by_status).filter(([status]) => !(STAGES as readonly string[]).includes(status));

      mount(root,
        pageHead('Dashboard Operasional', 'Alur order, beban driver, dan merchant yang sedang ramai.', button('Muat ulang', { icon: 'refresh', onClick: () => { void load(); } })),
        ...notices,
        card('Order hari ini · ' + data.business_date, h('div', { class: 'ce-stat-grid' }, stat('Order dibuat', String(data.orders.created_today)), stat('Sedang berjalan', String(data.orders.active_now)), stat('Selesai', String(data.orders.completed_today)), stat('Dibatalkan', String(data.orders.cancelled_today)))),
        h('div', { class: 'ce-split-even' },
          card('Driver', h('div', { class: 'ce-stack' }, h('div', { class: 'ce-stat-grid' }, stat('Total driver ON', String(data.drivers.on_bid), 'STAY + ON PROGRESS'), stat('STAY', String(data.drivers.stay), 'Antrean menunggu order'), stat('ON PROGRESS', String(data.drivers.on_progress)), stat('BREAK', String(data.drivers.on_break)), stat('OFF BID', String(data.drivers.off_bid)), stat('Saldo minus', String(data.drivers.blocked_by_balance), 'Tidak dapat ON BID')),
            button('Buka Live Tracking', { icon: 'radar', onClick: () => navigate('/live') }))),
          card('Merchant (outlet dan toko)', h('div', { class: 'ce-stack' }, h('div', { class: 'ce-stat-grid' }, stat('Outlet aktif', String(data.merchants.active_outlets)), stat('Produk aktif', String(data.merchants.active_products)), stat('Order dari outlet', String(data.merchants.orders_from_outlets_today), 'Hari ini')),
            data.merchants.top_outlets_today.length
              ? dataTable([{ label: 'Outlet', title: true }, { label: 'Order hari ini', num: true }, { label: 'Aksi', action: true }],
                data.merchants.top_outlets_today.map((row, index) => [
                  h('div', null, h('strong', null, row.name ?? 'Tanpa nama'), index === 0 ? badge('Teramai', 'brand') : null),
                  String(row.orders),
                  button('Buka outlet', { size: 'sm', onClick: () => navigate('/master?tab=outlets') }),
                ]))
              : h('p', { class: 'ce-muted' }, 'Belum ada order dari outlet hari ini. Order yang memilih outlet saat dibuat akan dihitung di sini.')))),
        card('Order yang sedang berjalan menurut tahap', stageRows.length || other.length
          ? h('div', { class: 'ce-stat-grid' }, [...stageRows.map((stage) => stat(STATUS_LABEL[stage] ?? stage, String(data.orders.active_by_status[stage]))), ...other.map(([status, total]) => stat(STATUS_LABEL[status] ?? status, String(total)))])
          : emptyState('package', 'Tidak ada order berjalan', 'Order yang dibuat driver akan muncul di sini lengkap dengan tahapnya.')),
        card('Order yang perlu perhatian', data.slow_orders.length
          ? dataTable([{ label: 'Order', title: true }, { label: 'Pelanggan' }, { label: 'Driver' }, { label: 'Status' }, { label: 'Tanpa progres' }, { label: 'Aksi', action: true }],
            data.slow_orders.map((row) => [
              h('strong', null, row.order_code),
              row.customer_name,
              row.driver_name ? row.driver_name + (row.driver_code ? ' (' + row.driver_code + ')' : '') : h('span', { class: 'ce-muted' }, 'Tanpa driver'),
              badge(STATUS_LABEL[row.status] ?? row.status, statusTone(row.status)),
              minutesText(row.minutes_in_status),
              button('Lihat order', { size: 'sm', icon: 'package', onClick: () => navigate('/order?q=' + encodeURIComponent(row.order_code)) }),
            ]))
          : emptyState('check', 'Semua order berjalan lancar', 'Order aktif yang tidak ada progres lebih dari ' + data.slow_order_minutes + ' menit akan tampil di sini.')),
        h('p', { class: 'ce-muted' }, 'Diperbarui ' + clock(data.generated_at) + '. Angka uang dan saldo driver ada di menu Keuangan.'));
    } catch (error) { mount(root, errorState(error instanceof Error ? error.message : 'Dashboard operasional tidak dapat dimuat.', () => { mount(root, skeleton(5)); void load(); })); }
  }
  void load();
}

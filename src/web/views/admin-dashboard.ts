import type { AppContext } from '../session.js';
import { get } from '../ui/api.js';
import { badge, button, card, errorState, progressBar, skeleton, stat } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { dateTime, rupiah } from '../ui/format.js';
import { icon, type IconName } from '../ui/icons.js';

type Overview = {
  business_date: string; days: number;
  today?: { orders_created: number; completed: number; cancelled: number; active: number; omset: number; commission?: number };
  trend?: { date: string; completed: number; omset: number }[];
  top_drivers?: { driver_id: string; driver_code: string; full_name: string; completed: number; omset: number }[];
  drivers?: { total: number; on_bid: number; stay: number; on_progress: number; on_break: number; off_bid: number };
  queues: Record<string, number>;
  last_close?: { business_date: string; status: string; trigger: string; finished_at: string | null } | null;
};

const QUEUES: { key: string; label: string; icon: IconName; path: string }[] = [
  { key: 'driver_applications', label: 'Pendaftaran driver', icon: 'users', path: '/driver/verifikasi' },
  { key: 'driver_changes', label: 'Perubahan data driver', icon: 'shield', path: '/driver/perubahan' },
  { key: 'deposits', label: 'Top-up saldo', icon: 'wallet', path: '/keuangan' },
  { key: 'claims', label: 'Klaim transfer', icon: 'file', path: '/keuangan' },
  { key: 'messages_failed', label: 'Pesan WA gagal', icon: 'bell', path: '/pesan' },
];

const shortDay = (date: string): string => new Date(date + 'T12:00:00+07:00').toLocaleDateString('id-ID', { weekday: 'short', day: 'numeric', timeZone: 'Asia/Jakarta' });

export function renderAdminDashboard(host: HTMLElement, _app: AppContext, navigate: (path: string) => void): void {
  mount(host, h('div', { class: 'ce-stack' }, h('h1', { class: 'ce-page-title' }, 'Dashboard'), skeleton(5)));
  void (async () => {
    try {
      const { data } = await get<Overview>('admin/dashboard?days=7');
      const parts: (HTMLElement | null)[] = [];

      const queues = QUEUES.filter((item) => item.key in data.queues);
      if (queues.length) {
        parts.push(h('div', { class: 'ce-queue-grid' }, queues.map((item) => {
          const total = data.queues[item.key] ?? 0;
          return h('button', { type: 'button', class: 'ce-queue' + (total > 0 ? ' is-pending' : ''), onClick: () => navigate(item.path) }, icon(item.icon, { size: 22 }), h('strong', null, String(total)), h('span', null, item.label));
        })));
      }
      if ((data.queues.negative_balances ?? 0) > 0) parts.push(h('div', { class: 'ce-inline-notice', role: 'status' }, icon('alert', { size: 18 }), h('span', null, data.queues.negative_balances + ' driver bersaldo minus dan tidak dapat ON BID atau membuat order.'), button('Lihat', { onClick: () => navigate('/keuangan') })));

      if (data.today) {
        const today = data.today;
        parts.push(card('Hari ini · ' + data.business_date, h('div', { class: 'ce-stat-grid' },
          stat('Order dibuat', String(today.orders_created)), stat('Selesai', String(today.completed)), stat('Dibatalkan', String(today.cancelled)), stat('Sedang berjalan', String(today.active)),
          stat('Omset (ongkir + charge)', rupiah(today.omset)), today.commission === undefined ? null : stat('Komisi', rupiah(today.commission)))));
      }

      if (data.drivers) {
        const d = data.drivers;
        parts.push(card('Driver', h('div', { class: 'ce-stat-grid' }, stat('Aktif terverifikasi', String(d.total)), stat('ON BID', String(d.on_bid)), stat('STAY', String(d.stay)), stat('ON PROGRESS', String(d.on_progress)), stat('BREAK', String(d.on_break)), stat('OFF BID', String(d.off_bid)))));
      }

      if (data.trend) {
        const peak = Math.max(1, ...data.trend.map((row) => row.completed));
        parts.push(card('Order selesai ' + data.days + ' hari terakhir', h('div', { class: 'ce-stack' }, data.trend.map((row) =>
          h('div', { class: 'ce-trend-row' }, h('span', null, shortDay(row.date)), progressBar((row.completed / peak) * 100, 'Order selesai ' + shortDay(row.date)), h('strong', null, row.completed + ' · ' + rupiah(row.omset)))))));
      }

      if (data.top_drivers?.length) {
        parts.push(card('Driver teratas', h('div', { class: 'ce-list' }, data.top_drivers.map((row, index) =>
          h('article', { class: 'ce-list-item' }, h('div', null, h('strong', null, (index + 1) + '. ' + row.full_name), h('small', null, row.driver_code)), h('div', { class: 'ce-ledger-amount' }, h('strong', null, row.completed + ' order'), h('small', null, rupiah(row.omset))))))));
      }

      if (data.last_close !== undefined) {
        parts.push(card('Penutupan harian 23:59', data.last_close
          ? h('div', { class: 'ce-row-between' }, h('span', { class: 'ce-truncate' }, data.last_close.business_date + ' · ' + (data.last_close.trigger === 'SCHEDULE' ? 'otomatis' : 'manual') + ' · ' + dateTime(data.last_close.finished_at)), data.last_close.status === 'COMPLETED' ? badge('Selesai', 'success') : badge(data.last_close.status, 'danger'))
          : h('p', { class: 'ce-muted' }, 'Belum ada penutupan harian.')));
      }

      mount(host, h('div', { class: 'ce-stack' }, h('h1', { class: 'ce-page-title' }, 'Dashboard'), parts));
    } catch (error) { mount(host, errorState(error instanceof Error ? error.message : 'Dashboard tidak dapat dimuat.', () => renderAdminDashboard(host, _app, navigate))); }
  })();
}

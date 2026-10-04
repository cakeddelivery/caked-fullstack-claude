import type { AppContext } from '../session.js';
import { get, type PageInfo } from '../ui/api.js';
import { badge, button, dataTable, emptyState, errorState, field, pageHead, progressBar, skeleton, withBusy } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { dateTime, rupiah } from '../ui/format.js';
import { pageSize } from '../ui/paging.js';
import { routeQuery } from '../ui/router.js';

type Customer = {
  id: string; name: string; whatsapp_number: string; created_at: string; completed_orders: number; last_order_at: string | null;
  reward: { program: { name: string; min_orders: number; window_days: number } | null; progress: { orders_in_cycle: number; min_orders: number } | null; available: { amount: number } | null; claimed: { amount: number } | null };
};

/** Customers are created by driver orders; this list shows their loyalty progress and any reward waiting to be used. */
export function renderAdminCustomers(host: HTMLElement, _app: AppContext): void {
  let cursor: string | null = null;
  let rows: Customer[] = [];
  const search = field({ name: 'q', label: 'Cari nama atau nomor WhatsApp', type: 'search', value: routeQuery('q') ?? '' });
  const list = h('div', { class: 'ce-stack' });
  const more = button('Muat berikutnya', { onClick: (_event, target) => { void withBusy(target, () => load(true)); } });
  more.hidden = true;
  let timer = 0;
  search.input.addEventListener('input', () => { window.clearTimeout(timer); timer = window.setTimeout(() => { void load(false); }, 300); });

  async function load(append: boolean): Promise<void> {
    if (!append) { rows = []; mount(list, skeleton(3)); }
    try {
      const q = search.value();
      const { data, page } = await get<Customer[]>('admin/customers?limit=' + pageSize(15) + (q ? '&q=' + encodeURIComponent(q) : '') + (append && cursor ? '&cursor=' + encodeURIComponent(cursor) : ''));
      rows = append ? rows.concat(data) : data;
      if (!rows.length) {
        mount(list, emptyState('users', 'Pelanggan tidak ditemukan', q ? 'Coba kata kunci lain.' : 'Pelanggan muncul otomatis saat driver membuat order.'));
      } else {
        mount(list, dataTable(
          [{ label: 'Nama', title: true }, { label: 'WhatsApp' }, { label: 'Order selesai', num: true }, { label: 'Terakhir order' }, { label: 'Loyalty dan reward' }, { label: 'Aksi', action: true }],
          rows.map((row) => {
            const progress = row.reward.progress;
            return [
              h('strong', null, row.name),
              row.whatsapp_number,
              String(row.completed_orders),
              dateTime(row.last_order_at),
              h('div', { class: 'ce-stack' },
                progress ? h('div', null, progressBar((progress.orders_in_cycle / progress.min_orders) * 100, 'Progres loyalty ' + row.name), h('small', { class: 'ce-hint' }, progress.orders_in_cycle + ' dari ' + progress.min_orders + ' order menuju gratis ongkir')) : h('span', { class: 'ce-muted' }, 'Belum ada program'),
                row.reward.available ? badge('Reward siap diklaim ' + rupiah(row.reward.available.amount), 'success', 'star') : null,
                row.reward.claimed ? badge('Reward diklaim ' + rupiah(row.reward.claimed.amount) + ' · dipakai di order berikutnya', 'info', 'star') : null),
              button('Lihat order', { size: 'sm', icon: 'package', onClick: () => { window.location.hash = '/order?q=' + encodeURIComponent(row.name); } }),
            ];
          }),
        ));
      }
      const info: PageInfo | null = page;
      cursor = info?.next_cursor ?? null;
      more.hidden = !info?.has_more || !cursor;
    } catch (error) { mount(list, errorState(error instanceof Error ? error.message : 'Data tidak dapat dimuat.', () => { void load(false); })); }
  }
  mount(host, h('div', { class: 'ce-stack' }, pageHead('Pelanggan', 'Daftar pelanggan, progres loyalty, dan reward yang belum dipakai.'), h('div', { class: 'ce-toolbar' }, h('div', { class: 'ce-toolbar-search' }, search.root)), list, more));
  void load(false);
}

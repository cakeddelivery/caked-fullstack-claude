import type { AppContext } from '../session.js';
import { get, type PageInfo } from '../ui/api.js';
import { badge, button, emptyState, errorState, field, progressBar, skeleton, withBusy } from '../ui/components.js';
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
  const search = field({ name: 'q', label: 'Cari nama atau nomor WhatsApp', type: 'search', value: routeQuery('q') ?? '' });
  const list = h('div', { class: 'ce-list' });
  const more = button('Muat berikutnya', { onClick: (_event, target) => { void withBusy(target, () => load(true)); } });
  more.hidden = true;
  let timer = 0;
  search.input.addEventListener('input', () => { window.clearTimeout(timer); timer = window.setTimeout(() => { void load(false); }, 300); });

  async function load(append: boolean): Promise<void> {
    if (!append) mount(list, skeleton(3));
    try {
      const q = search.value();
      const { data, page } = await get<Customer[]>('admin/customers?limit=' + pageSize(15) + (q ? '&q=' + encodeURIComponent(q) : '') + (append && cursor ? '&cursor=' + encodeURIComponent(cursor) : ''));
      if (!append) mount(list);
      if (!data.length && !append) list.append(emptyState('users', 'Pelanggan tidak ditemukan', q ? 'Coba kata kunci lain.' : 'Pelanggan muncul otomatis saat driver membuat order.'));
      for (const row of data) {
        const progress = row.reward.progress;
        list.append(h('article', { class: 'ce-list-item' },
          h('div', null, h('strong', null, row.name), h('small', null, row.whatsapp_number), h('small', null, row.completed_orders + ' order selesai · terakhir ' + dateTime(row.last_order_at)),
            progress ? h('div', { class: 'ce-stack' }, progressBar((progress.orders_in_cycle / progress.min_orders) * 100, 'Progres loyalty ' + row.name), h('small', { class: 'ce-hint' }, progress.orders_in_cycle + ' dari ' + progress.min_orders + ' order menuju gratis ongkir')) : null,
            row.reward.available ? badge('Reward siap diklaim ' + rupiah(row.reward.available.amount), 'success', 'star') : null, row.reward.claimed ? badge('Reward diklaim ' + rupiah(row.reward.claimed.amount) + ' · dipakai di order berikutnya', 'info', 'star') : null)));
      }
      const info: PageInfo | null = page;
      cursor = info?.next_cursor ?? null;
      more.hidden = !info?.has_more || !cursor;
    } catch (error) { mount(list, errorState(error instanceof Error ? error.message : 'Data tidak dapat dimuat.', () => { void load(false); })); }
  }
  mount(host, h('div', { class: 'ce-stack' }, h('h1', { class: 'ce-page-title' }, 'Pelanggan'), h('div', { class: 'ce-filter-row' }, search.root), list, more));
  void load(false);
}

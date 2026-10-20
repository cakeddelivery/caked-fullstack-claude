import type { AppContext } from '../session.js';
import { get, type PageInfo } from '../ui/api.js';
import { badge, button, card, emptyState, errorState, field, keyValues, openDialog, pageHead, progressBar, skeleton, withBusy } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { dateTime, rupiah } from '../ui/format.js';
import { pageSize } from '../ui/paging.js';
import { routeQuery } from '../ui/router.js';
import { openOrder, type Row as OrderRow } from './admin-orders.js';
import { STATUS_ICON, STATUS_LABEL, statusTone } from './order-meta.js';

type Customer = {
  id: string; name: string; whatsapp_number: string; created_at: string; completed_orders: number; last_order_at: string | null;
  reward: { program: { name: string; min_orders: number; window_days: number } | null; progress: { orders_in_cycle: number; min_orders: number } | null; available: { amount: number } | null; claimed: { amount: number } | null };
};

/** Every order this customer has placed, in its own panel (not a name-based search of the main Order page, which
 * could pick up a different customer sharing the same name — Owner, 12 Okt 2026). */
function openCustomerOrders(customer: Customer, app: AppContext): void {
  let cursor: string | null = null;
  let rows: OrderRow[] = [];
  const list = h('div', { class: 'ce-list' }, skeleton(3));
  const more = button('Muat berikutnya', { onClick: (_event, target) => { void withBusy(target, () => load(true)); } });
  more.hidden = true;
  openDialog({ title: 'Order ' + customer.name, body: h('div', { class: 'ce-stack' }, list, more), variant: 'drawer', closeAlign: 'left' });

  async function load(append: boolean): Promise<void> {
    if (!append) { rows = []; mount(list, skeleton(3)); }
    try {
      const { data, page } = await get<OrderRow[]>('admin/orders?customer_id=' + customer.id + '&limit=' + pageSize(20) + (append && cursor ? '&cursor=' + encodeURIComponent(cursor) : ''));
      rows = append ? rows.concat(data) : data;
      if (!rows.length) {
        mount(list, emptyState('package', 'Belum ada order', 'Pelanggan ini belum pernah membuat order.'));
      } else {
        mount(list, rows.map((row) => h('button', { type: 'button', class: 'ce-list-item ce-tappable-row', onClick: () => openOrder(row, app, () => { void load(false); }) },
          h('div', null,
            h('div', { class: 'ce-row-between' }, h('strong', null, row.order_code), badge(STATUS_LABEL[row.status] ?? row.status, statusTone(row.status), STATUS_ICON[row.status] ?? 'package')),
            h('span', null, row.destination.address),
            h('small', null, dateTime(row.created_at))),
          h('strong', { class: 'ce-money' }, rupiah(row.total_amount)))));
      }
      const info: PageInfo | null = page;
      cursor = info?.next_cursor ?? null;
      more.hidden = !info?.has_more || !cursor;
    } catch (error) { mount(list, errorState(error instanceof Error ? error.message : 'Order tidak dapat dimuat.', () => { void load(false); })); }
  }
  void load(false);
}

/** Full detail behind a tap, so the list row itself can stay down to what matters at a glance (Owner, 12 Okt 2026). */
function openCustomerDetail(customer: Customer, app: AppContext): void {
  const progress = customer.reward.progress;
  const body = h('div', { class: 'ce-stack' },
    card('Ringkasan', keyValues([
      ['WhatsApp', customer.whatsapp_number],
      ['Order selesai', String(customer.completed_orders)],
      ['Terakhir order', dateTime(customer.last_order_at)],
    ])),
    card('Loyalty dan reward', h('div', { class: 'ce-stack' },
      progress
        ? h('div', null, progressBar((progress.orders_in_cycle / progress.min_orders) * 100, 'Progres loyalty ' + customer.name), h('small', { class: 'ce-hint' }, progress.orders_in_cycle + ' dari ' + progress.min_orders + ' order menuju gratis ongkir'))
        : h('span', { class: 'ce-muted' }, 'Belum ada program'),
      customer.reward.available ? badge('Reward siap diklaim ' + rupiah(customer.reward.available.amount), 'success', 'star') : null,
      customer.reward.claimed ? badge('Reward diklaim ' + rupiah(customer.reward.claimed.amount) + ' · dipakai di order berikutnya', 'info', 'star') : null)),
    button('Lihat order', { icon: 'package', onClick: () => openCustomerOrders(customer, app) }));
  openDialog({ title: customer.name, body, variant: 'drawer', closeAlign: 'left' });
}

/** Customers are created by driver orders; this list shows their loyalty progress and any reward waiting to be used. */
export function renderAdminCustomers(host: HTMLElement, app: AppContext): void {
  let cursor: string | null = null;
  let rows: Customer[] = [];
  const search = field({ name: 'q', label: 'Cari nama atau nomor WhatsApp', type: 'search', placeholder: 'Ketik kata kunci…', value: routeQuery('q') ?? '' });
  const list = h('div', { class: 'ce-list' });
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
        mount(list, rows.map((row) => {
          const progress = row.reward.progress;
          const rewardBadge = row.reward.available ? badge('Reward siap', 'success', 'star') : row.reward.claimed ? badge('Reward diklaim', 'info', 'star') : null;
          return h('button', { type: 'button', class: 'ce-list-item ce-tappable-row', onClick: () => openCustomerDetail(row, app) },
            h('div', null,
              h('div', { class: 'ce-row-between' }, h('strong', null, row.name), rewardBadge),
              h('small', null, row.whatsapp_number + (progress ? ' · ' + progress.orders_in_cycle + '/' + progress.min_orders + ' order loyalty' : ''))));
        }));
      }
      const info: PageInfo | null = page;
      cursor = info?.next_cursor ?? null;
      more.hidden = !info?.has_more || !cursor;
    } catch (error) { mount(list, errorState(error instanceof Error ? error.message : 'Data tidak dapat dimuat.', () => { void load(false); })); }
  }
  mount(host, h('div', { class: 'ce-stack' }, pageHead('Pelanggan', 'Daftar pelanggan, progres loyalty, dan reward yang belum dipakai.'), h('div', { class: 'ce-toolbar' }, h('div', { class: 'ce-toolbar-search' }, search.root)), list, more));
  void load(false);
}

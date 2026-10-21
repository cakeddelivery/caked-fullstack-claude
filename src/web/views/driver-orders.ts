import type { AppContext } from '../session.js';
import { get, type PageInfo } from '../ui/api.js';
import { badge, button, emptyState, errorState, skeleton, withBusy } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { dateTime, rupiah } from '../ui/format.js';
import { PAYMENT_LABEL, STATUS_ICON, STATUS_LABEL, statusTone } from './order-meta.js';
import { pageSize } from '../ui/paging.js';

export type OrderRow = {
  id: string; order_code: string; status: string; next_progress: string | null; customer_name: string; destination: { address: string; region_name: string | null }; total_amount: number;
  payment_method: string; payment_status: string; created_at: string; auto_completed?: boolean; my_role?: 'MAIN' | 'BONCENGAN'; invoice: { number: string; status: string } | null;
};

export function orderCard(row: OrderRow, open: (id: string) => void): HTMLElement {
  return h('article', { class: 'ce-list-item ce-order-card ce-tappable-row', role: 'button', tabindex: '0', onClick: () => open(row.id),
      onKeydown: (event: KeyboardEvent) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); open(row.id); } } },
    h('div', null,
      h('div', { class: 'ce-row-between' }, h('strong', null, row.order_code), badge(STATUS_LABEL[row.status] ?? row.status, statusTone(row.status), STATUS_ICON[row.status] ?? 'package'), row.auto_completed ? badge('Selesai otomatis', 'warning') : null, row.my_role === 'BONCENGAN' ? badge('Boncengan', 'info', 'user') : null),
      h('span', null, row.customer_name),
      h('small', null, row.destination.address),
      h('small', null, PAYMENT_LABEL[row.payment_method] ?? row.payment_method + ' · ' + dateTime(row.created_at)),
      h('div', { class: 'ce-row-between' }, h('strong', { class: 'ce-money' }, rupiah(row.total_amount)), button(row.next_progress ? 'Lanjutkan' : 'Lihat', { variant: row.next_progress ? 'primary' : 'secondary', icon: 'chevron', onClick: (event) => { event.stopPropagation(); open(row.id); } }))));
}

/** "Riwayat" tab of the legacy app: active orders first, finished ones behind a tab. */
export function renderDriverOrders(host: HTMLElement, _app: AppContext, navigate: (path: string) => void): void {
  let scope: 'active' | 'history' = 'active';
  let cursor: string | null = null;
  const tabs = h('div', { class: 'ce-tabs', role: 'group', 'aria-label': 'Filter order' });
  const list = h('div', { class: 'ce-list' });
  const more = button('Muat berikutnya', { onClick: (_event, target) => { void withBusy(target, () => load(true)); } });
  more.hidden = true;
  const drawTabs = () => mount(tabs, (['active', 'history'] as const).map((value) => h('button', { type: 'button', class: 'ce-tab', 'aria-pressed': String(scope === value), onClick: () => { scope = value; drawTabs(); void load(false); } }, value === 'active' ? 'Aktif' : 'Riwayat')));

  async function load(append: boolean): Promise<void> {
    if (!append) mount(list, skeleton(3));
    try {
      const { data, page } = await get<OrderRow[]>('driver/orders?limit=' + pageSize(15) + '&scope=' + scope + (append && cursor ? '&cursor=' + encodeURIComponent(cursor) : ''));
      if (!append) mount(list);
      if (!data.length && !append) list.append(emptyState('package', scope === 'active' ? 'Belum ada order aktif' : 'Belum ada riwayat', scope === 'active' ? 'Ketuk tombol + untuk membuat order baru.' : 'Order yang selesai atau dibatalkan tampil di sini.', scope === 'active' ? button('Order baru', { variant: 'primary', icon: 'plus', onClick: () => navigate('/order-baru') }) : undefined));
      for (const row of data) list.append(orderCard(row, (id) => navigate('/order/' + id)));
      const info: PageInfo | null = page;
      cursor = info?.next_cursor ?? null;
      more.hidden = !info?.has_more || !cursor;
    } catch (error) { mount(list, errorState(error instanceof Error ? error.message : 'Data tidak dapat dimuat.', () => { void load(false); })); }
  }

  // The bottom nav's own "+" FAB is the one way to start a new order (Owner decision, 4 Okt 2026: this header
  // button was a duplicate of it, always visible on screen at the same time).
  mount(host, h('div', { class: 'ce-stack' }, h('h1', { class: 'ce-page-title' }, 'Riwayat Order'), tabs, list, more));
  drawTabs();
  void load(false);
}

import type { AppContext } from '../session.js';
import { liveRefresh } from '../ui/realtime.js';
import { type PageInfo } from '../ui/api.js';
import { getCached } from '../ui/offline-cache.js';
import { subscribe as subscribeQueue } from '../ui/offline-queue.js';
import { queuedOrderRows } from './queued-order.js';
import { badge, button, countLabel, emptyState, errorState, skeleton, tabCount } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { dateTime, rupiah } from '../ui/format.js';
import { PAYMENT_LABEL, STATUS_ICON, STATUS_LABEL, statusTone } from './order-meta.js';
import { pageSize } from '../ui/paging.js';
import { pageParam, pager, sessionValue } from '../ui/pager.js';
import { orderFilterBar } from '../ui/order-filter.js';

export type OrderRow = {
  id: string; order_code: string; status: string; next_progress: string | null; customer_name: string; destination: { address: string; region_name: string | null }; total_amount: number;
  payment_method: string; payment_status: string; created_at: string; auto_completed?: boolean; my_role?: 'MAIN' | 'BONCENGAN'; invoice: { number: string; status: string } | null;
  service_code?: string | null; service_name?: string | null;
};

// An order card that was not on screen in an earlier render of this session slides in and is highlighted for a moment
// (Owner, 12 Nov 2026). The first render of the session only records ids, so nothing flashes when the list first opens.
const seenOrderIds = new Set<string>();
let listPrimed = false;
let primeScheduled = false;
let primedAtStart = false;
function isNewOrder(id: string): boolean {
  if (!primeScheduled) { primeScheduled = true; primedAtStart = listPrimed; queueMicrotask(() => { listPrimed = true; primeScheduled = false; }); }
  const fresh = primedAtStart && !seenOrderIds.has(id);
  seenOrderIds.add(id);
  return fresh;
}

export function orderCard(row: OrderRow, open: (id: string) => void): HTMLElement {
  return h('article', { class: 'ce-list-item ce-order-card ce-tappable-row' + (isNewOrder(row.id) ? ' is-new' : ''), role: 'button', tabindex: '0', onClick: () => open(row.id),
      onKeydown: (event: KeyboardEvent) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); open(row.id); } } },
    h('div', { class: 'ce-oc-main' },
      h('div', { class: 'ce-row-wrap' }, h('strong', null, row.customer_name), row.service_name ? badge(row.service_name, 'neutral') : null),
      h('small', null, row.destination.address),
      h('small', null, row.order_code + ' · ' + dateTime(row.created_at) + ' · ' + (PAYMENT_LABEL[row.payment_method] ?? row.payment_method))),
    h('div', { class: 'ce-oc-side' },
      h('strong', null, rupiah(row.total_amount)),
      badge(STATUS_LABEL[row.status] ?? row.status, statusTone(row.status), STATUS_ICON[row.status] ?? 'package'),
      row.auto_completed ? badge('Selesai Otomatis', 'warning') : null, row.my_role === 'BONCENGAN' ? badge('Boncengan', 'info', 'user') : null));
}

/** "Riwayat" tab of the legacy app: active orders first, finished ones behind a tab. */
export function renderDriverOrders(host: HTMLElement, _app: AppContext, navigate: (path: string) => void): void {
  const scopeMemory = sessionValue('driver-orders', ['active', 'history'] as const, 'active');
  let scope: 'active' | 'history' = scopeMemory.get();
  const tabs = h('div', { class: 'ce-tabs', role: 'group', 'aria-label': 'Filter Order' });
  const list = h('div', { class: 'ce-list' });
  // Halaman bernomor dan filter (Cak Ed, 22 Nov 2026, poin 11); the page and filter survive opening an order and coming back.
  const filter = orderFilterBar({ name: 'driver-orders', driver: false, onChange: () => { pages.reset(); void load(); } });
  const pages = pager(() => 'driver-orders:' + scope + filter.query(), () => { void load(); list.scrollIntoView?.({ block: 'start' }); });
  let counts: Record<string, number> = {};
  const drawTabs = () => mount(tabs, (['active', 'history'] as const).map((value) => h('button', { type: 'button', class: 'ce-tab', 'aria-pressed': String(scope === value), onClick: () => { scope = value; scopeMemory.set(value); drawTabs(); pages.reset(); void load(); } }, countLabel(value === 'active' ? 'Aktif' : 'Riwayat', tabCount(counts, value)))));

  async function load(quiet = false): Promise<void> {
    if (!quiet) mount(list, skeleton(3));
    try {
      const limit = pageSize(15);
      const path = 'driver/orders?limit=' + limit + '&scope=' + scope + filter.query() + pageParam(pages.page());
      const { data, page, fromCache } = await getCached<OrderRow[]>(path);
      if (page?.counts) { counts = page.counts; drawTabs(); }
      const first = pages.page() === 1;
      mount(list);
      if (first && scope === 'active') list.append(...queuedOrderRows(navigate));
      if (fromCache) list.append(h('small', { class: 'ce-hint ce-keep' }, 'Tidak Ada Sinyal. Daftar Terakhir Yang Tersimpan Di HP.'));
      if (!data.length && !(first && scope === 'active' && queuedOrderRows(navigate).length)) list.append(emptyState('package', scope === 'active' ? 'Belum Ada Order Aktif' : 'Belum Ada Riwayat', scope === 'active' ? 'Ketuk Tombol + Untuk Membuat Order Baru.' : 'Order Yang Selesai Atau Dibatalkan Tampil Di Sini.', scope === 'active' ? button('Order Baru', { variant: 'primary', icon: 'plus', onClick: () => navigate('/order-baru') }) : undefined));
      for (const row of data) list.append(orderCard(row, (id) => navigate('/order/' + id)));
      const info: PageInfo | null = page;
      pages.set({ has_more: Boolean(info?.has_more), total: counts[scope], limit });
    } catch (error) { mount(list, errorState(error instanceof Error ? error.message : 'Data Tidak Dapat Dimuat.', () => { void load(); })); }
  }

  // The bottom nav's own "+" FAB is the one way to start a new order (Owner decision, 4 Okt 2026: this header
  // button was a duplicate of it, always visible on screen at the same time).
  mount(host, h('div', { class: 'ce-stack' }, h('h1', { class: 'ce-page-title' }, 'Riwayat Order'), tabs, filter.root, list, pages.root));
  drawTabs();
  void load();
  // A new order assigned by Admin, a status change or a cancellation shows up at once (signal from the server; the 15 s timer is the fallback).
  liveRefresh(host, ['orders'], () => load(true), 15_000);
  // Orders waiting for a signal appear, move or disappear here without leaving the page.
  let sentBefore = queuedOrderRows(navigate).length;
  const unsubscribe = subscribeQueue(() => {
    if (!host.isConnected) { unsubscribe(); return; }
    const now = queuedOrderRows(navigate).length;
    if (now !== sentBefore) { sentBefore = now; void load(); }
  });
}

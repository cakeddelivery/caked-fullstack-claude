import type { AppContext } from '../session.js';
import { get, type PageInfo } from '../ui/api.js';
import { badge, button, card, dataTable, emptyState, errorState, field, keyValues, listTotal, openDialog, pageHead, progressBar, skeleton } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { dateTime, rupiah } from '../ui/format.js';
import { pageSize } from '../ui/paging.js';
import { routeQuery } from '../ui/router.js';
import { openOrder, type Row as OrderRow } from './admin-orders.js';
import { STATUS_ICON, STATUS_LABEL, statusTone } from './order-meta.js';
import { pageParam, pager } from '../ui/pager.js';

type Customer = {
  id: string; name: string; whatsapp_number: string; created_at: string; completed_orders: number; last_order_at: string | null; address: string | null; region_name: string | null; has_account: boolean;
  reward: { program: { name: string; min_orders: number; window_days: number } | null; progress: { orders_in_cycle: number; min_orders: number } | null; available: { amount: number } | null; claimed: { amount: number } | null };
};

/** Every order this customer has placed, in its own panel (not a name-based search of the main Order page, which
 * could pick up a different customer sharing the same name — Owner, 12 Okt 2026). */
function openCustomerOrders(customer: Customer, app: AppContext): void {
  let rows: OrderRow[] = [];
  const list = h('div', { class: 'ce-list' }, skeleton(3));
  const more = pager('admin-customers:1', () => { void load(true); });
  openDialog({ title: 'Order ' + customer.name, body: h('div', { class: 'ce-stack' }, list, more.root), variant: 'drawer', closeAlign: 'left' });

  async function load(append: boolean): Promise<void> {
    if (!append) { rows = []; mount(list, skeleton(3)); }
    try {
      const { data, page } = await get<OrderRow[]>('admin/orders?customer_id=' + customer.id + '&limit=' + pageSize(20) + pageParam(more.page()));
      rows = data;
      if (!rows.length) {
        mount(list, emptyState('package', 'Belum Ada Order', 'Pelanggan Ini Belum Pernah Membuat Order.'));
      } else {
        mount(list, rows.map((row) => h('button', { type: 'button', class: 'ce-list-item ce-tappable-row', onClick: () => openOrder(row, app, () => { void load(false); }) },
          h('div', null,
            h('div', { class: 'ce-row-between' }, h('strong', null, row.order_code), badge(STATUS_LABEL[row.status] ?? row.status, statusTone(row.status), STATUS_ICON[row.status] ?? 'package')),
            h('span', null, row.destination.address),
            h('small', null, dateTime(row.created_at))),
          h('strong', { class: 'ce-money' }, rupiah(row.total_amount)))));
      }
      const info: PageInfo | null = page;
      more.set({ has_more: Boolean(info?.has_more), total: info?.total, limit: info?.limit ?? 20 });
    } catch (error) { mount(list, errorState(error instanceof Error ? error.message : 'Order Tidak Dapat Dimuat.', () => { void load(false); })); }
  }
  void load(false);
}

/** Full detail behind a tap, so the list row itself can stay down to what matters at a glance (Owner, 12 Okt 2026). */
function openCustomerDetail(customer: Customer, app: AppContext): void {
  const progress = customer.reward.progress;
  const body = h('div', { class: 'ce-stack' },
    card('Ringkasan', keyValues([
      ['WhatsApp', customer.whatsapp_number],
      ['Akun', customer.has_account ? 'Terdaftar' : 'Tamu (Belum Mendaftar)'],
      ['Alamat', customer.address ?? '—'],
      ['Region', customer.region_name ?? '—'],
      ['Bergabung', dateTime(customer.created_at)],
      ['Order Selesai', String(customer.completed_orders)],
      ['Terakhir Order', dateTime(customer.last_order_at)],
    ])),
    card('Loyalty Dan Reward', h('div', { class: 'ce-stack' },
      progress
        ? h('div', null, progressBar((progress.orders_in_cycle / progress.min_orders) * 100, 'Progres Loyalty ' + customer.name), h('small', { class: 'ce-hint' }, progress.orders_in_cycle + ' dari ' + progress.min_orders + ' Order Menuju Gratis Ongkir'))
        : h('span', { class: 'ce-muted' }, 'Belum Ada Program'),
      customer.reward.available ? badge('Reward Siap Diklaim ' + rupiah(customer.reward.available.amount), 'success', 'star') : null,
      customer.reward.claimed ? badge('Reward Diklaim ' + rupiah(customer.reward.claimed.amount) + ' · Dipakai Di Order Berikutnya', 'info', 'star') : null)),
    button('Lihat Order', { icon: 'package', onClick: () => openCustomerOrders(customer, app) }));
  openDialog({ title: customer.name, body, variant: 'drawer', closeAlign: 'left' });
}

/** Customers sign up with a WhatsApp code or are created by driver orders; this list shows who they are, their loyalty progress and any reward waiting to be used. */
export function renderAdminCustomers(host: HTMLElement, app: AppContext): void {
  let rows: Customer[] = [];
  const search = field({ name: 'q', label: 'Cari Nama Atau Nomor WhatsApp', type: 'search', placeholder: 'Ketik Kata Kunci…', value: routeQuery('q') ?? '' });
  // Cak Ed, 22 Des 2026: Akun is a tab on the row beside the search icon; Order, Reward, and Region open from the filter button.
  let accountFilter = '';
  const accountTabs = h('div', { class: 'ce-tabs ce-seg', role: 'group', 'aria-label': 'Filter Akun' });
  const ACCOUNT_OPTIONS = [['', 'Semua'], ['REGISTERED', 'Terdaftar'], ['GUEST', 'Tamu']] as const;
  const drawAccountTabs = () => mount(accountTabs, ACCOUNT_OPTIONS.map(([value, label]) => h('button', { type: 'button', class: 'ce-tab', 'aria-pressed': String(accountFilter === value), onClick: () => { accountFilter = value; drawAccountTabs(); more.reset(); void load(false); } }, label)));
  const orders = field({ name: 'orders', label: 'Order', options: [{ value: 'HAS', label: 'Pernah Order' }, { value: 'NONE', label: 'Belum Pernah Order' }], placeholder: 'Semua' });
  const reward = field({ name: 'reward', label: 'Reward', options: [{ value: 'AVAILABLE', label: 'Siap Diklaim' }, { value: 'CLAIMED', label: 'Sudah Diklaim' }], placeholder: 'Semua Reward' });
  const region = field({ name: 'region', label: 'Region', type: 'search', placeholder: 'Nama Desa/Kelurahan…' });
  const list = h('div', { class: 'ce-stack' });
  const more = pager('admin-customers:2', () => { void load(true); });
  let timer = 0;
  const reload = () => { window.clearTimeout(timer); timer = window.setTimeout(() => { more.reset(); void load(false); }, 300); };
  for (const item of [search, region]) item.input.addEventListener('input', reload);
  for (const item of [orders, reward]) item.input.addEventListener('change', () => { more.reset(); paintFilterButton(); void load(false); });
  region.input.addEventListener('input', () => paintFilterButton());

  const COLUMNS = [
    { label: 'Pelanggan', title: true }, { label: 'Akun' }, { label: 'Alamat' }, { label: 'Order Selesai', num: true }, { label: 'Terakhir Order' }, { label: 'Loyalty' }, { label: 'Aksi', action: true },
  ] as const;
  function draw(): void {
    mount(list, dataTable(COLUMNS, rows.map((row) => {
      const progress = row.reward.progress;
      const rewardBadge = row.reward.available ? badge('Reward Siap', 'success', 'star') : row.reward.claimed ? badge('Reward Diklaim', 'info', 'star') : null;
      return [
        h('span', null, h('strong', null, row.name), h('small', { class: 'ce-hint ce-block' }, row.whatsapp_number)),
        badge(row.has_account ? 'Terdaftar' : 'Tamu', row.has_account ? 'success' : 'neutral'),
        row.address || row.region_name ? h('span', null, row.region_name ?? '', row.address ? h('small', { class: 'ce-hint ce-block ce-clamp-1' }, row.address) : null) : '—',
        String(row.completed_orders),
        row.last_order_at ? dateTime(row.last_order_at) : '—',
        h('span', null, progress ? progress.orders_in_cycle + '/' + progress.min_orders : '—', rewardBadge ? h('span', { class: 'ce-block' }, rewardBadge) : null),
        button('Detail', { size: 'sm', onClick: () => openCustomerDetail(row, app) }),
      ];
    })));
  }

  const filterPanel = h('div', { class: 'ce-ofilter-panel', hidden: true }, h('div', { class: 'ce-list-filters' }, orders.root, reward.root, region.root));
  const filterButton = h('button', { type: 'button', class: 'ce-icon-btn ce-ofilter-toggle ce-fbar-keep', 'aria-label': 'Buka Filter Order, Reward, Dan Region', 'aria-expanded': 'false' }, icon('maximize', { size: 18 }));
  function paintFilterButton(): void {
    const open = !filterPanel.hidden;
    filterButton.replaceChildren(icon(open ? 'minimize' : 'maximize', { size: 18 }));
    filterButton.setAttribute('aria-expanded', String(open));
    filterButton.setAttribute('aria-label', (open ? 'Tutup' : 'Buka') + ' Filter Order, Reward, Dan Region');
    filterButton.classList.toggle('is-set', Boolean(orders.value() || reward.value() || region.value()));
  }
  filterButton.addEventListener('click', () => { filterPanel.hidden = !filterPanel.hidden; paintFilterButton(); });
  const total = listTotal('Pelanggan');
  async function load(append: boolean): Promise<void> {
    if (!append) { rows = []; mount(list, skeleton(3)); }
    try {
      const params = new URLSearchParams({ limit: String(pageSize(20)) });
      for (const [key, item] of [['q', search], ['orders', orders], ['reward', reward], ['region', region]] as const) if (item.value()) params.set(key, item.value());
      if (accountFilter) params.set('account', accountFilter);
      if (more.page() > 1) params.set('page', String(more.page()));
      const { data, page } = await get<Customer[]>('admin/customers?' + params.toString());
      rows = data;
      total.set(page?.total);
      if (!rows.length) mount(list, emptyState('users', 'Pelanggan Tidak Ditemukan', 'Ubah Kata Kunci Atau Filter.'));
      else draw();
      const info: PageInfo | null = page;
      more.set({ has_more: Boolean(info?.has_more), total: info?.total, limit: info?.limit ?? 20 });
    } catch (error) { mount(list, errorState(error instanceof Error ? error.message : 'Data Tidak Dapat Dimuat.', () => { void load(false); })); }
  }
  mount(host, h('div', { class: 'ce-stack' }, pageHead('Daftar Pelanggan', 'Pelanggan, Akun, Alamat, Progres Loyalty, Dan Reward Yang Belum Dipakai.'),
    h('div', { class: 'ce-toolbar' }, accountTabs, filterButton, h('div', { class: 'ce-toolbar-search' }, search.root)), filterPanel, total.root, list, more.root));
  drawAccountTabs();
  void load(false);
}

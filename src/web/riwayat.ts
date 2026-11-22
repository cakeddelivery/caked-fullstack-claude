import './ui/no-zoom.js';
import { credentials, get, onSessionExpired, post, restoreSession, type PageInfo } from './ui/api.js';
import { badge, button, emptyState, errorState, skeleton, toast, withBusy } from './ui/components.js';
import { h, mount } from './ui/dom.js';
import { dateTime, rupiah } from './ui/format.js';
import { pageSize } from './ui/paging.js';
import { companyUrl } from './ui/portal.js';
import { brandHeader, otpFlow } from './views/login.js';
import { PAYMENT_LABEL, STATUS_ICON, STATUS_LABEL, statusTone } from './views/order-meta.js';

type OrderRow = {
  id: string; order_code: string; status: string; destination: { address: string; region_name: string | null }; total_amount: number;
  payment_method: string; created_at: string; invoice: { number: string; status: string } | null; service_name?: string | null;
};

const root = document.getElementById('app');
if (!root) throw new Error('App Container Missing');

function showLoading(): void {
  mount(root!, h('main', { class: 'ce-auth', id: 'main' }, h('section', { class: 'ce-auth-card' }, brandHeader('RIWAYAT ORDER', 'Memuat Sesi Anda…'))));
}

function showUnreachable(): void {
  mount(root!, h('main', { class: 'ce-auth', id: 'main' }, h('section', { class: 'ce-auth-card' }, brandHeader('RIWAYAT ORDER', 'Tidak Dapat Terhubung Ke Layanan.'),
    h('div', { class: 'ce-auth-body' }, h('p', { class: 'ce-muted' }, 'Periksa Koneksi Internet Lalu Coba Lagi.'), button('Coba Lagi', { variant: 'primary', icon: 'refresh', full: true, onClick: () => { void boot(); } })))));
}

/** WhatsApp OTP is frozen: say so and point to what still works, instead of a form whose code will never arrive. */
function showFrozen(): void {
  const company = companyUrl();
  mount(root!, h('main', { class: 'ce-auth', id: 'main' },
    h('section', { class: 'ce-auth-card' },
      brandHeader('RIWAYAT ORDER CAK ED', 'Masuk Dengan Kode WhatsApp Sedang Dinonaktifkan Sementara.'),
      h('div', { class: 'ce-auth-body' },
        h('p', { class: 'ce-muted' }, 'Untuk Melihat Pesanan Anda, Buka Link Invoice Yang Dikirim Admin Atau Driver, Lalu Tekan Lihat Riwayat Pesanan Saya Di Bagian Bawah Invoice. Atau Hubungi Cak Ed.'),
        h('a', { class: 'ce-btn ce-btn-primary ce-btn-full', href: '/' }, 'Kembali Ke Marketplace'),
        company ? h('a', { class: 'ce-btn ce-btn-ghost ce-btn-full', href: company }, 'Hubungi Cak Ed') : null))));
}

function showLogin(notice?: string): void {
  credentials.clear();
  void get<{ whatsapp_otp?: boolean }>('auth/capabilities', { anonymous: true }).then(({ data }) => { if (data.whatsapp_otp === false) showFrozen(); }).catch(() => undefined);
  const noticeEl = h('div', { class: 'ce-inline-notice', role: 'status', hidden: !notice }, notice ?? '');
  const flow = otpFlow('whatsapp', noticeEl, async () => { await showHistory(); });
  mount(root!, h('main', { class: 'ce-auth', id: 'main' },
    h('section', { class: 'ce-auth-card' },
      brandHeader('RIWAYAT ORDER CAK ED', 'Masuk Dengan Nomor WhatsApp Anda Untuk Melihat Riwayat Pesanan.'),
      h('div', { class: 'ce-auth-body' }, noticeEl, flow.requestForm, flow.verifyForm)),
  ));
  flow.focus();
}

async function logout(): Promise<void> {
  try { await post('auth/logout', {}); } catch { /* the session may already be gone; local sign-out still applies */ }
  credentials.announceLogout();
  showLogin('Anda Berhasil Keluar.');
}

function orderRow(row: OrderRow, open: (id: string) => void): HTMLElement {
  return h('article', { class: 'ce-list-item ce-tappable-row', role: 'button', tabindex: '0', onClick: () => open(row.id),
      onKeydown: (event: KeyboardEvent) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); open(row.id); } } },
    h('div', null,
      h('div', { class: 'ce-row-between' }, h('strong', null, row.order_code), badge(STATUS_LABEL[row.status] ?? row.status, statusTone(row.status), STATUS_ICON[row.status] ?? 'package')),
      h('span', null, row.destination.address),
      h('small', null, (row.service_name ? row.service_name + ' · ' : '') + (PAYMENT_LABEL[row.payment_method] ?? row.payment_method) + ' · ' + dateTime(row.created_at))),
    h('strong', { class: 'ce-money' }, rupiah(row.total_amount)));
}

async function showHistory(): Promise<void> {
  let scope: 'active' | 'history' = 'active';
  let cursor: string | null = null;
  const tabs = h('div', { class: 'ce-tabs', role: 'group', 'aria-label': 'Filter Order' });
  const list = h('div', { class: 'ce-list' });
  const more = button('Muat Berikutnya', { onClick: (_event, target) => { void withBusy(target, () => load(true)); } });
  more.hidden = true;
  const drawTabs = () => mount(tabs, (['active', 'history'] as const).map((value) => h('button', { type: 'button', class: 'ce-tab', 'aria-pressed': String(scope === value), onClick: () => { scope = value; drawTabs(); void load(false); } }, value === 'active' ? 'Aktif' : 'Riwayat')));

  async function openOrder(orderId: string): Promise<void> {
    try {
      const { data } = await post<{ portal_url: string }>('customer/orders/' + orderId + '/portal-link', {});
      window.location.href = data.portal_url;
    } catch (error) { toast(error instanceof Error ? error.message : 'Tidak Dapat Membuka Order Ini.', 'error'); }
  }

  async function load(append: boolean): Promise<void> {
    if (!append) mount(list, skeleton(3));
    try {
      const { data, page } = await get<OrderRow[]>('customer/orders?limit=' + pageSize(15) + '&scope=' + scope + (append && cursor ? '&cursor=' + encodeURIComponent(cursor) : ''));
      if (!append) mount(list);
      if (!data.length && !append) list.append(emptyState('package', scope === 'active' ? 'Belum Ada Order Aktif' : 'Belum Ada Riwayat', 'Pesanan Anda Akan Muncul Di Sini.'));
      for (const row of data) list.append(orderRow(row, (id) => { void openOrder(id); }));
      const info: PageInfo | null = page;
      cursor = info?.next_cursor ?? null;
      more.hidden = !info?.has_more || !cursor;
    } catch (error) { mount(list, errorState(error instanceof Error ? error.message : 'Data Tidak Dapat Dimuat.', () => { void load(false); })); }
  }

  mount(root!, h('div', { class: 'ce-portal' },
    h('div', { class: 'ce-row-between' }, h('h1', { class: 'ce-page-title' }, 'Riwayat Order'), button('Keluar', { variant: 'ghost', icon: 'logout', onClick: () => { void logout(); } })),
    tabs, list, more,
  ));
  drawTabs();
  void load(false);
}

onSessionExpired(() => showLogin('Sesi Berakhir. Masuk Kembali Untuk Melanjutkan.'));

async function boot(): Promise<void> {
  showLoading();
  const state = await restoreSession();
  if (state === 'unreachable') { showUnreachable(); return; }
  if (state === 'denied') { showLogin(); return; }
  try { await showHistory(); } catch { if (credentials.token) showUnreachable(); else showLogin(); }
}

void boot();

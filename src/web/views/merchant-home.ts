import type { AppContext } from '../session.js';
import { ApiError, get, patch } from '../ui/api.js';
import { badge, errorState, keyValues, skeleton, toast } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { dateTime, rupiah } from '../ui/format.js';
import { icon } from '../ui/icons.js';

type Profile = {
  name: string; merchant_type: 'FOOD' | 'SHOP'; verification_status: 'PENDING' | 'VERIFIED' | 'REJECTED';
  rating_summary: { average: number; count: number }; balance_amount: number; logo_url: string | null; cover_url?: string | null;
};
type Branch = { id: string; name: string; operating_status: 'OPEN' | 'CLOSED' };
type Order = { id: string; order_code: string; merchant_prep_status: 'NEW' | 'PREPARING' | 'READY' | null; customer_name: string; items: { quantity: number }[]; created_at: string };
type FinanceSummary = { order_count: number; gross_sales: number; admin_fee_total: number };

const VERIFICATION_TONE = { PENDING: 'warning', VERIFIED: 'success', REJECTED: 'danger' } as const;
const VERIFICATION_LABEL = { PENDING: 'Menunggu Verifikasi', VERIFIED: 'Terverifikasi', REJECTED: 'Ditolak' } as const;
const PREP_LABEL = { NEW: 'Baru', PREPARING: 'Diproses', READY: 'Siap Diambil' } as const;
const PREP_TONE = { NEW: 'info', PREPARING: 'warning', READY: 'success' } as const;
const go = (path: string): void => { window.location.hash = path; };
const initials = (name: string): string => name.split(/\s+/).slice(0, 2).map((word) => word[0]?.toUpperCase() ?? '').join('');

/** Buka/tutup sementara: one switch when the merchant has a single branch (the common case); with several branches
 * each one keeps its own status, so the header only reports how many are open and links to Cabang. */
function storeStatus(branches: Branch[], reload: () => void): HTMLElement {
  if (branches.length !== 1) {
    const open = branches.filter((row) => row.operating_status === 'OPEN').length;
    return h('button', { type: 'button', class: 'ce-mh-status', onClick: () => go('/cabang') },
      h('span', null, branches.length ? 'Cabang Buka: ' + open + ' dari ' + branches.length : 'Belum Ada Cabang'), icon('chevron', { size: 18 }));
  }
  const branch = branches[0]!;
  const input = h('input', { type: 'checkbox', role: 'switch', checked: branch.operating_status === 'OPEN', 'aria-label': 'Status Toko Buka' });
  const label = h('span', null, 'Status Toko: ' + (branch.operating_status === 'OPEN' ? 'Buka' : 'Tutup Sementara'));
  input.addEventListener('change', () => {
    const next = input.checked ? 'OPEN' : 'CLOSED';
    input.disabled = true;
    void patch('merchant/branches/' + branch.id, { operating_status: next }).then(
      () => { toast(next === 'OPEN' ? 'Toko Dibuka.' : 'Toko Ditutup Sementara.', 'success'); reload(); },
      (error: unknown) => { input.checked = !input.checked; input.disabled = false; toast(error instanceof Error ? error.message : 'Status Tidak Dapat Diubah.', 'error'); },
    );
  });
  return h('label', { class: 'ce-mh-status' }, label, h('span', { class: 'ce-mh-switch' }, input, h('span', { 'aria-hidden': 'true' })));
}

/** Beranda Merchant: only rearranges data the portal already had (profil, cabang, order aktif, ringkasan 30 hari). */
export function renderMerchantHome(host: HTMLElement, _app: AppContext): void {
  mount(host, h('div', { class: 'ce-stack' }, skeleton(4)));
  void load();

  async function load(): Promise<void> {
    let profile: Profile;
    try {
      ({ data: profile } = await get<Profile>('merchant/profile'));
    } catch (error) {
      if (error instanceof ApiError && error.code === 'FORBIDDEN') { go('/saya'); return; }
      mount(host, errorState(error instanceof Error ? error.message : 'Beranda Tidak Dapat Dimuat.', () => { void load(); }));
      return;
    }
    const [branches, orders, finance] = await Promise.all([
      get<Branch[]>('merchant/branches').then(({ data }) => data, () => [] as Branch[]),
      get<Order[]>('merchant/orders?limit=50&scope=active').then(({ data }) => data, () => null),
      get<FinanceSummary>('merchant/finance-summary?days=30').then(({ data }) => data, () => null),
    ]);

    const count = (status: 'NEW' | 'PREPARING' | 'READY'): string => (orders ? String(orders.filter((row) => row.merchant_prep_status === status).length) : '—');
    const logo = profile.logo_url ? h('img', { class: 'ce-store-logo-img', src: profile.logo_url, alt: 'Logo Usaha' }) : h('span', { class: 'ce-store-logo-initials' }, initials(profile.name));
    const subtitle = branches.length === 1 ? 'Cabang ' + branches[0]!.name : branches.length > 1 ? branches.length + ' cabang' : 'Belum Ada Cabang';
    const latest = orders?.slice(0, 3) ?? [];

    mount(host, h('div', { class: 'ce-mh-home' },
      h('header', { class: 'ce-mh-hero is-home' },
        h('div', { class: 'ce-mh-hero-id' },
          h('div', { class: 'ce-store-logo ce-store-logo-lg' }, logo),
          h('div', null, h('strong', null, profile.name), h('small', null, subtitle),
            badge(VERIFICATION_LABEL[profile.verification_status], VERIFICATION_TONE[profile.verification_status]))),
        storeStatus(branches, () => { void load(); })),
      h('div', { class: 'ce-mh-home-body' },
        profile.cover_url === null ? h('section', { class: 'ce-inline-notice ce-notice-action', role: 'alert' },
          h('strong', null, 'Foto Tampak Depan Outlet Wajib Diisi'),
          h('p', { class: 'ce-desc-hide' }, 'Unggah Dari Menu Saya Supaya Toko Tampil Lengkap Di Marketplace.'),
          h('button', { type: 'button', class: 'ce-mh-link', onClick: () => go('/saya') }, 'Buka Menu Saya')) : null,
        h('section', { class: 'ce-mh-counts', 'aria-label': 'Order Aktif' },
          [['NEW', 'Order Baru'], ['PREPARING', 'Diproses'], ['READY', 'Siap Diambil']].map(([status, label]) => h('button', { type: 'button', onClick: () => go('/order') },
            h('strong', { class: status === 'NEW' ? 'is-accent' : '' }, count(status as 'NEW')), h('small', null, label)))),
        h('section', { class: 'ce-mh-group' }, h('h2', null, 'Ringkasan Penjualan'), h('small', { class: 'ce-muted' }, '30 Hari Terakhir'),
          keyValues([
            ['Order Selesai', finance ? String(finance.order_count) : '—'],
            ['Total Penjualan', finance ? rupiah(finance.gross_sales) : '—'],
            ['Biaya Admin', finance ? '− ' + rupiah(finance.admin_fee_total) : '—'],
            ['Saldo Berjalan', rupiah(profile.balance_amount)],
            ['Rating', profile.rating_summary.count > 0 ? '★ ' + profile.rating_summary.average.toFixed(1).replace('.', ',') + ' / 5,0' : 'Belum Ada Penilaian'],
          ])),
        h('div', { class: 'ce-row-between' }, h('h2', { class: 'ce-mh-section-title' }, 'Order Masuk'), h('button', { type: 'button', class: 'ce-mh-link', onClick: () => go('/order') }, 'Lihat Semua')),
        latest.length
          ? h('div', { class: 'ce-list' }, latest.map((order) => h('button', { type: 'button', class: 'ce-mh-order', onClick: () => go('/order') },
            h('div', null, h('strong', null, order.order_code + ' · ' + order.items.reduce((sum, item) => sum + item.quantity, 0) + ' item'), h('small', null, order.customer_name + ' · ' + dateTime(order.created_at))),
            order.merchant_prep_status ? badge(PREP_LABEL[order.merchant_prep_status], PREP_TONE[order.merchant_prep_status], 'package') : null)))
          : h('p', { class: 'ce-muted ce-keep' }, orders ? 'Belum Ada Order Aktif.' : 'Order Tidak Dapat Dimuat.'),
      ),
    ));
  }
}

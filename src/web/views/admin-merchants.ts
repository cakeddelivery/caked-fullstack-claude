import { get, patch } from '../ui/api.js';
import { badge, button, emptyState, errorState, field, formDialog, pageHead, skeleton, type Tone } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { authImage } from '../ui/files.js';
import { icon } from '../ui/icons.js';
import { merchantApplicationsTab } from './admin-merchant-applications.js';

type ClaimStatus = 'UNCLAIMED' | 'CLAIM_PENDING' | 'CLAIMED' | 'INACTIVE';
type MerchantOutlet = {
  id: string; name: string; service_family: string | null; address: string; region_name: string | null; latitude: number | null; longitude: number | null; maps_url: string | null;
  whatsapp_number: string | null; owner_whatsapp: string | null; open_time: string | null; close_time: string | null; open_now: boolean | null;
  front_photo_file_id: string | null; menu_photo_file_id: string | null; status: 'ACTIVE' | 'INACTIVE'; claim_status: ClaimStatus; merchant_name: string | null; collector_name: string | null; created_at: string;
};
type Listing = { counts: Record<'ALL' | ClaimStatus, number>; items: MerchantOutlet[] };

const FILTERS: { value: 'ALL' | ClaimStatus; label: string }[] = [
  { value: 'ALL', label: 'Semua' }, { value: 'UNCLAIMED', label: 'Belum diklaim' }, { value: 'CLAIM_PENDING', label: 'Menunggu klaim' }, { value: 'CLAIMED', label: 'Sudah diklaim' }, { value: 'INACTIVE', label: 'Nonaktif' },
];
const CLAIM: Record<ClaimStatus, { label: string; tone: Tone }> = {
  UNCLAIMED: { label: 'Belum diklaim', tone: 'neutral' }, CLAIM_PENDING: { label: 'Menunggu klaim', tone: 'warning' }, CLAIMED: { label: 'Sudah diklaim', tone: 'success' }, INACTIVE: { label: 'Nonaktif', tone: 'danger' },
};
const FAMILY: Record<string, string> = { FOOD: 'Ed Food', SHOP: 'Ed Shop' };

function editOutlet(outlet: MerchantOutlet, onSaved: () => void): void {
  const open = field({ name: 'open_time', label: 'Jam buka (WIB)', maxlength: 5, inputmode: 'numeric', placeholder: '08:00', value: outlet.open_time ?? '', hint: 'Format 24 jam. Kosongkan kedua jam bila belum diketahui.' });
  const close = field({ name: 'close_time', label: 'Jam tutup (WIB)', maxlength: 5, inputmode: 'numeric', placeholder: '22:00', value: outlet.close_time ?? '', hint: 'Contoh 22:00 atau 24:00.' });
  const wa = field({ name: 'whatsapp_number', label: 'WhatsApp outlet (menerima pesanan driver)', type: 'tel', inputmode: 'tel', maxlength: 24, value: outlet.whatsapp_number ?? '' });
  const owner = field({ name: 'owner_whatsapp', label: 'WhatsApp penanggung jawab / pemilik', type: 'tel', inputmode: 'tel', maxlength: 24, value: outlet.owner_whatsapp ?? '' });
  const status = field({ name: 'status', label: 'Status', options: [{ value: 'ACTIVE', label: 'Aktif' }, { value: 'INACTIVE', label: 'Nonaktif' }], value: outlet.status });
  formDialog({
    title: 'Ubah ' + outlet.name, fields: [open, close, wa, owner, status], submitLabel: 'Simpan', successMessage: 'Data outlet disimpan.', variant: 'drawer',
    onSubmit: async () => {
      const hours = open.value().trim() || close.value().trim() ? { open_time: open.value().trim(), close_time: close.value().trim() } : { open_time: null, close_time: null };
      await patch('admin/outlets/' + outlet.id, { ...hours, whatsapp_number: wa.value().trim() || null, owner_whatsapp: owner.value().trim() || null, status: status.value() });
      onSaved();
    },
  });
}

function outletCard(outlet: MerchantOutlet, canEdit: boolean, onSaved: () => void): HTMLElement {
  const claim = CLAIM[outlet.claim_status];
  const closed = outlet.open_now === false;
  const media = h('div', { class: 'ce-outlet-media' + (closed ? ' is-closed' : '') },
    outlet.front_photo_file_id ? authImage(outlet.front_photo_file_id, 'Tampak depan ' + outlet.name) : h('div', { class: 'ce-outlet-nophoto' }, icon('shop', { size: 28 })),
    closed ? h('span', { class: 'ce-outlet-closed' }, 'Tutup') : null);
  const hours = outlet.open_time && outlet.close_time
    ? h('p', { class: 'ce-outlet-hours' + (outlet.open_now ? ' is-open' : '') }, icon('history', { size: 14 }), h('span', null, 'Buka ' + outlet.open_time + ' – ' + outlet.close_time + ' WIB'))
    : h('p', { class: 'ce-outlet-hours' }, icon('history', { size: 14 }), h('span', null, 'Jam operasional belum diisi'));
  return h('article', { class: 'ce-outlet' },
    media,
    h('div', { class: 'ce-outlet-body' },
      h('strong', { class: 'ce-outlet-name' }, outlet.name),
      h('div', { class: 'ce-badges' }, outlet.service_family ? badge(FAMILY[outlet.service_family] ?? outlet.service_family, 'info') : null, badge(claim.label, claim.tone)),
      h('p', { class: 'ce-outlet-meta' }, outlet.address + (outlet.region_name ? ' · ' + outlet.region_name : '')),
      hours,
      h('p', { class: 'ce-outlet-meta' }, 'WhatsApp outlet: ' + (outlet.whatsapp_number ?? '—')),
      h('p', { class: 'ce-outlet-meta' }, 'WhatsApp pemilik: ' + (outlet.owner_whatsapp ?? '—')),
      outlet.merchant_name ? h('p', { class: 'ce-outlet-meta' }, 'Merchant: ' + outlet.merchant_name) : null,
      outlet.collector_name ? h('small', { class: 'ce-hint' }, 'Dikumpulkan oleh ' + outlet.collector_name) : null,
      h('div', { class: 'ce-outlet-actions' },
        outlet.maps_url ? h('a', { class: 'ce-btn ce-btn-sm ce-btn-secondary', href: outlet.maps_url, target: '_blank', rel: 'noreferrer' }, 'Peta') : null,
        canEdit ? button('Ubah', { size: 'sm', onClick: () => editOutlet(outlet, onSaved) }) : null)));
}

function outletsTab(panel: HTMLElement, canEdit: boolean): void {
  let filter: 'ALL' | ClaimStatus = 'ALL';
  const search = field({ name: 'q', label: 'Cari outlet', type: 'search', placeholder: 'Nama atau alamat…' });
  const tabs = h('div', { class: 'ce-tabs ce-seg', role: 'group', 'aria-label': 'Kategori status outlet' });
  const list = h('div', { class: 'ce-stack' });
  let timer: number | undefined;
  async function load(): Promise<void> {
    mount(list, skeleton(3));
    try {
      const q = search.value().trim();
      const { data } = await get<Listing>('admin/merchant-outlets?limit=100' + (filter === 'ALL' ? '' : '&status=' + filter) + (q ? '&q=' + encodeURIComponent(q) : ''));
      mount(tabs, FILTERS.map((item) => h('button', { type: 'button', class: 'ce-tab', 'aria-pressed': String(filter === item.value), onClick: () => { filter = item.value; void load(); } }, item.label + ' (' + data.counts[item.value] + ')')));
      mount(list, data.items.length
        ? h('div', { class: 'ce-outlet-grid' }, data.items.map((item) => outletCard(item, canEdit, () => { void load(); })))
        : emptyState('shop', 'Belum ada outlet', 'Outlet hasil collect data driver akan tampil di sini.'));
    } catch (error) { mount(list, errorState(error instanceof Error ? error.message : 'Data outlet tidak dapat dimuat.', () => { void load(); })); }
  }
  search.input.addEventListener('input', () => { window.clearTimeout(timer); timer = window.setTimeout(() => { void load(); }, 300); });
  mount(panel, pageHead('Daftar Outlet', 'Outlet hasil collect data, dikelompokkan menurut status klaim pemilik.'), h('div', { class: 'ce-toolbar' }, tabs, h('div', { class: 'ce-toolbar-search' }, search.root)), list);
  void load();
}

/** Owner, 21 Okt 2026: Merchant menu = outlet directory by claim status + merchant registrations (foundation for the later Merchant portal). */
export function renderAdminMerchants(host: HTMLElement, canEdit: boolean): void {
  let tab: 'outlet' | 'pendaftaran' = 'outlet';
  const panel = h('div', { class: 'ce-stack' });
  const tabs = h('div', { class: 'ce-tabs ce-seg', role: 'group', 'aria-label': 'Bagian Merchant' });
  function draw(): void {
    mount(tabs, ([['outlet', 'Daftar Outlet'], ['pendaftaran', 'Pendaftaran Merchant']] as const).map(([value, label]) =>
      h('button', { type: 'button', class: 'ce-tab', 'aria-pressed': String(tab === value), onClick: () => { tab = value; draw(); } }, label)));
    if (tab === 'outlet') outletsTab(panel, canEdit); else merchantApplicationsTab(panel, canEdit);
  }
  mount(host, h('div', { class: 'ce-stack' }, tabs, panel));
  draw();
}

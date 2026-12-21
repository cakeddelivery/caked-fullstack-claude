import { get, patch } from '../ui/api.js';
import { badge, button, emptyState, errorState, field, formDialog, pageHead, skeleton, type Tone } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { authImage } from '../ui/files.js';
import { icon } from '../ui/icons.js';
import { openStoreCatalogDialog } from '../ui/store-catalog.js';
import { halfHourOptions } from '../ui/time-options.js';
import { merchantApplicationsTab } from './admin-merchant-applications.js';
import { outletPointField, withRegionList } from '../ui/outlet-point-tools.js';
import { deleteOutlet, mergeOutlet, openOutletTidy } from './outlet-tidy.js';

type ClaimStatus = 'UNCLAIMED' | 'CLAIM_PENDING' | 'CLAIMED' | 'INACTIVE';
type MerchantOutlet = {
  id: string; name: string; service_family: string | null; address: string; region_name: string | null; latitude: number | null; longitude: number | null; maps_url: string | null;
  whatsapp_number: string | null; owner_whatsapp: string | null; open_time: string | null; close_time: string | null; open_now: boolean | null;
  front_photo_file_id: string | null; menu_photo_file_id: string | null; status: 'ACTIVE' | 'INACTIVE'; claim_status: ClaimStatus; merchant_name: string | null; merchant_id: string | null; merchant_slug: string | null; merchant_type: 'FOOD' | 'SHOP' | null; collector_name: string | null; created_at: string;
};
type Listing = { counts: Record<'ALL' | ClaimStatus, number>; items: MerchantOutlet[] };

const FILTERS: { value: 'ALL' | ClaimStatus; label: string }[] = [
  { value: 'ALL', label: 'Semua' }, { value: 'UNCLAIMED', label: 'Belum Diklaim' }, { value: 'CLAIM_PENDING', label: 'Menunggu Klaim' }, { value: 'CLAIMED', label: 'Sudah Diklaim' }, { value: 'INACTIVE', label: 'Nonaktif' },
];
const CLAIM: Record<ClaimStatus, { label: string; tone: Tone }> = {
  UNCLAIMED: { label: 'Belum Diklaim', tone: 'neutral' }, CLAIM_PENDING: { label: 'Menunggu Klaim', tone: 'warning' }, CLAIMED: { label: 'Sudah Diklaim', tone: 'success' }, INACTIVE: { label: 'Nonaktif', tone: 'danger' },
};
const FAMILY: Record<string, string> = { FOOD: 'Ed Food', SHOP: 'Ed Shop' };

function editOutlet(outlet: MerchantOutlet, onSaved: () => void): void {
  const name = field({ name: 'name', label: 'Nama Outlet', required: true, maxlength: 120, value: outlet.name, capitalize: true, hint: 'Format: Nama Brand - Desa/Cabang.' });
  const address = field({ name: 'address', label: 'Alamat', required: true, multiline: true, maxlength: 500, value: outlet.address, capitalize: true });
  const region = field({ name: 'region_name', label: 'Region', maxlength: 120, value: outlet.region_name ?? '', capitalize: true, hint: 'Pilih Dari Daftar Region Master Ongkir.', placeholder: 'Ketik Huruf Pertama, Lalu Pilih Dari Daftar' });
  withRegionList(region);
  const latitude = field({ name: 'latitude', label: 'Latitude', type: 'number', value: outlet.latitude === null ? '' : String(outlet.latitude) });
  const longitude = field({ name: 'longitude', label: 'Longitude', type: 'number', value: outlet.longitude === null ? '' : String(outlet.longitude) });
  const open = field({ name: 'open_time', label: 'Jam Buka (WIB)', options: halfHourOptions(outlet.open_time ?? ''), placeholder: 'Belum Diisi', value: outlet.open_time ?? '', hint: 'Pilih Jam Dan Menit (Per 30 Menit). Kosongkan Kedua Jam Bila Belum Diketahui.' });
  const close = field({ name: 'close_time', label: 'Jam Tutup (WIB)', options: halfHourOptions(outlet.close_time ?? ''), placeholder: 'Belum Diisi', value: outlet.close_time ?? '', hint: 'Pilih Jam Dan Menit; 24:00 Untuk Tengah Malam.' });
  const wa = field({ name: 'whatsapp_number', label: 'WhatsApp Outlet (Menerima Pesanan Driver)', type: 'tel', inputmode: 'tel', maxlength: 24, value: outlet.whatsapp_number ?? '' });
  const owner = field({ name: 'owner_whatsapp', label: 'WhatsApp Penanggung Jawab / Pemilik', type: 'tel', inputmode: 'tel', maxlength: 24, value: outlet.owner_whatsapp ?? '' });
  // Cak Ed, 7 Des 2026: the outlet's service decides where drivers find it (Food outlets do not show under Shop). Unclassified shows under both.
  const family = field({ name: 'service_family', label: 'Layanan Outlet', buttons: true, options: [{ value: 'FOOD', label: 'Ed Food' }, { value: 'SHOP', label: 'Ed Shop' }], value: outlet.service_family && FAMILY[outlet.service_family] ? outlet.service_family : '', hint: outlet.service_family ? 'Menentukan Di Layanan Mana Driver Menemukan Outlet Ini.' : 'Belum Dikategorikan: Outlet Muncul Di Ed Food Dan Ed Shop. Pilih Salah Satu.' });
  const status = field({ name: 'status', label: 'Status', options: [{ value: 'ACTIVE', label: 'Aktif' }, { value: 'INACTIVE', label: 'Nonaktif' }], value: outlet.status });
  formDialog({
    title: 'Ubah ' + outlet.name, fields: [name, address, region, outletPointField({ outletId: outlet.id, region, latitude, longitude }), latitude, longitude, family, open, close, wa, owner, status], submitLabel: 'Simpan', successMessage: 'Data Outlet Disimpan.', variant: 'drawer',
    onSubmit: async () => {
      const hours = open.value().trim() || close.value().trim() ? { open_time: open.value().trim(), close_time: close.value().trim() } : { open_time: null, close_time: null };
      await patch('admin/outlets/' + outlet.id, { ...(family.value() ? { service_family: family.value() } : {}), name: name.value().trim(), address: address.value().trim(), ...(region.value().trim() ? { region_name: region.value().trim() } : {}), ...(latitude.value().trim() && longitude.value().trim() ? { latitude: Number(latitude.value()), longitude: Number(longitude.value()) } : {}), ...hours, whatsapp_number: wa.value().trim() || null, owner_whatsapp: owner.value().trim() || null, status: status.value() });
      onSaved();
    },
  });
}

function outletCard(outlet: MerchantOutlet, canEdit: boolean, onSaved: () => void): HTMLElement {
  const claim = CLAIM[outlet.claim_status];
  const closed = outlet.open_now === false;
  const media = h('div', { class: 'ce-outlet-media' + (closed ? ' is-closed' : '') },
    outlet.front_photo_file_id ? authImage(outlet.front_photo_file_id, 'Tampak Depan ' + outlet.name) : h('div', { class: 'ce-outlet-nophoto' }, icon('shop', { size: 28 })),
    closed ? h('span', { class: 'ce-outlet-closed' }, 'Tutup') : null);
  const hours = outlet.open_time && outlet.close_time
    ? h('p', { class: 'ce-outlet-hours' + (outlet.open_now ? ' is-open' : '') }, icon('history', { size: 14 }), h('span', null, 'Buka ' + outlet.open_time + ' – ' + outlet.close_time + ' WIB'))
    : h('p', { class: 'ce-outlet-hours' }, icon('history', { size: 14 }), h('span', null, 'Jam Operasional Belum Diisi'));
  // Only the numbers that exist are shown, on one line, instead of two lines of dashes.
  const contacts = [outlet.whatsapp_number ? 'WA Outlet ' + outlet.whatsapp_number : '', outlet.owner_whatsapp ? 'WA Pemilik ' + outlet.owner_whatsapp : ''].filter(Boolean);
  return h('article', { class: 'ce-outlet' },
    media,
    h('div', { class: 'ce-outlet-body' },
      h('strong', { class: 'ce-outlet-name' }, outlet.name),
      h('div', { class: 'ce-badges' }, outlet.service_family ? badge(FAMILY[outlet.service_family] ?? outlet.service_family, 'info') : null, badge(claim.label, claim.tone)),
      h('p', { class: 'ce-outlet-meta ce-clamp-2' }, outlet.address + (outlet.region_name ? ' · ' + outlet.region_name : '')),
      hours,
      contacts.length ? h('p', { class: 'ce-outlet-meta' }, contacts.join(' · ')) : null,
      outlet.merchant_name ? h('p', { class: 'ce-outlet-meta' }, 'Merchant: ' + outlet.merchant_name) : null,
      outlet.collector_name ? h('small', { class: 'ce-hint' }, 'Dikumpulkan Oleh ' + outlet.collector_name) : null,
      h('div', { class: 'ce-outlet-actions' },
        outlet.maps_url ? h('a', { class: 'ce-btn ce-btn-sm ce-btn-secondary', href: outlet.maps_url, target: '_blank', rel: 'noreferrer' }, 'Peta') : null,
        outlet.merchant_id && outlet.merchant_slug ? button('Katalog Dan QR', { size: 'sm', icon: 'download', onClick: () => openStoreCatalogDialog({ id: outlet.merchant_id!, slug: outlet.merchant_slug!, name: outlet.merchant_name ?? outlet.name, merchant_type: outlet.merchant_type ?? 'FOOD' }) }) : null,
        canEdit ? button('Ubah', { size: 'sm', onClick: () => editOutlet(outlet, onSaved) }) : null,
        canEdit && !outlet.merchant_id ? button('Gabung', { size: 'sm', variant: 'secondary', onClick: () => mergeOutlet(outlet, onSaved) }) : null,
        canEdit && !outlet.merchant_id ? button('Hapus', { size: 'sm', variant: 'ghost', onClick: () => { void deleteOutlet(outlet, onSaved); } }) : null)),
    // On a phone the buttons fold into this menu so the card stays two lines tall (Cak Ed, 22 Des 2026).
    h('button', { type: 'button', class: 'ce-icon-btn ce-outlet-more', 'aria-label': 'Aksi ' + outlet.name, 'aria-expanded': 'false', onClick: (event: MouseEvent) => toggleOutletMenu(event.currentTarget as HTMLElement) }, icon('more', { size: 20 })));
}

let outletMenuBound = false;
function closeOutletMenus(except?: Element | null): void {
  for (const open of Array.from(document.querySelectorAll('.ce-outlet.is-menu'))) {
    if (open === except) continue;
    open.classList.remove('is-menu');
    open.querySelector('.ce-outlet-more')?.setAttribute('aria-expanded', 'false');
  }
}
function toggleOutletMenu(trigger: HTMLElement): void {
  const card = trigger.closest('.ce-outlet');
  if (!card) return;
  if (!outletMenuBound) { outletMenuBound = true; document.addEventListener('click', (event) => { if (!(event.target instanceof Element) || !event.target.closest('.ce-outlet-more')) closeOutletMenus(); }); }
  closeOutletMenus(card);
  const on = card.classList.toggle('is-menu');
  trigger.setAttribute('aria-expanded', String(on));
}

function outletsTab(panel: HTMLElement, canEdit: boolean): void {
  let filter: 'ALL' | ClaimStatus = 'ALL';
  const search = field({ name: 'q', label: 'Cari Outlet', type: 'search', placeholder: 'Nama Atau Alamat…' });
  const tabs = h('div', { class: 'ce-tabs ce-seg', role: 'group', 'aria-label': 'Kategori Status Outlet' });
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
        : emptyState('shop', 'Belum Ada Outlet', 'Outlet Hasil Collect Data Driver Akan Tampil Di Sini.'));
    } catch (error) { mount(list, errorState(error instanceof Error ? error.message : 'Data Outlet Tidak Dapat Dimuat.', () => { void load(); })); }
  }
  search.input.addEventListener('input', () => { window.clearTimeout(timer); timer = window.setTimeout(() => { void load(); }, 300); });
  mount(panel, pageHead('Daftar Outlet', 'Outlet Hasil Collect Data, Dikelompokkan Menurut Status Klaim Pemilik.', canEdit ? button('Rapikan Dobel', { variant: 'secondary', onClick: () => openOutletTidy(() => { void load(); }) }) : null), h('div', { class: 'ce-toolbar' }, tabs, h('div', { class: 'ce-toolbar-search' }, search.root)), list);
  void load();
}

/** Owner, 21 Okt 2026: Merchant menu = outlet directory by claim status + merchant registrations (foundation for the later Merchant portal).
 * Owner, 25 Okt 2026: each is its own sub menu in the sidebar, so the page shows only the chosen one. */
export function renderAdminMerchants(host: HTMLElement, canEdit: boolean, tab: 'outlet' | 'pendaftaran'): void {
  const panel = h('div', { class: 'ce-stack' });
  mount(host, panel);
  if (tab === 'outlet') outletsTab(panel, canEdit); else merchantApplicationsTab(panel, canEdit);
}

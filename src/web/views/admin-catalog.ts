import type { AppContext } from '../session.js';
import { merchantCategoriesTab } from './admin-merchant-categories.js';
import { get, patch, post, type PageInfo } from '../ui/api.js';
import { badge, button, countLabel, dataTable, emptyState, errorState, field, formDialog, openDialog, pageHead, skeleton, tabCount, type Field } from '../ui/components.js';
import { h, mount, type Child } from '../ui/dom.js';
import { dateTime, rupiah } from '../ui/format.js';
import { pageSize } from '../ui/paging.js';
import { attachRegionCombobox, findRegion, type RegionOption } from '../ui/region-combobox.js';
import type { HubSection } from './admin-hub.js';
import { merchantApplicationsTab } from './admin-merchant-applications.js';
import { pageParam, pager } from '../ui/pager.js';
import { deleteOutlet, mergeOutlet, openOutletTidy } from './outlet-tidy.js';

type Area = { id: string; name: string; status: string };
/** Riwayat perubahan outlet (Cak Ed, 22 Nov 2026, poin 24): who created or changed it, and what changed. */
type OutletChange = { id: string; action: 'CREATED' | 'UPDATED'; before: Record<string, unknown> | null; after: Record<string, unknown> | null; created_at: string; actor_name: string | null; driver_code: string | null };
const OUTLET_FIELD: Record<string, string> = { name: 'Nama', address: 'Alamat', region_name: 'Region', service_family: 'Jenis Usaha', status: 'Status', whatsapp_number: 'WhatsApp', owner_whatsapp: 'WhatsApp Pemilik', open_time: 'Jam Buka', close_time: 'Jam Tutup', maps_url: 'Maps', latitude: 'Latitude', longitude: 'Longitude' };
async function openOutletLog(outlet: { id: string; name: string }): Promise<void> {
  const body = h('div', { class: 'ce-stack' }, skeleton(3));
  openDialog({ title: 'Riwayat ' + outlet.name, variant: 'sheet', body });
  try {
    const { data } = await get<OutletChange[]>('admin/outlets/' + outlet.id + '/changes');
    if (!data.length) { mount(body, emptyState('clock', 'Belum Ada Riwayat', 'Outlet Ini Dibuat Sebelum Riwayat Perubahan Dicatat.')); return; }
    mount(body, h('div', { class: 'ce-list' }, data.map((row) => {
      const keys = Object.keys(row.after ?? {}).filter((key) => OUTLET_FIELD[key]);
      const lines = keys.map((key) => OUTLET_FIELD[key] + ': ' + (row.action === 'UPDATED' ? String(row.before?.[key] ?? '—') + ' → ' : '') + String(row.after?.[key] ?? '—'));
      return h('article', { class: 'ce-list-item' }, h('div', null,
        h('strong', null, (row.action === 'CREATED' ? 'Dibuat' : 'Diubah') + ' Oleh ' + (row.actor_name ?? 'Sistem') + (row.driver_code ? ' (' + row.driver_code + ')' : '')),
        h('small', null, dateTime(row.created_at)), ...lines.map((line) => h('small', null, line))));
    })));
  } catch (error) { mount(body, errorState(error instanceof Error ? error.message : 'Riwayat Tidak Dapat Dimuat.')); }
}

type Outlet = { id: string; area_id: string; name: string; service_family: string | null; address: string; region_name: string | null; latitude: number | null; longitude: number | null; maps_url: string | null; status: 'ACTIVE' | 'INACTIVE'; created_by?: { name: string; driver_code: string | null } | null };
type Product = { id: string; name: string; product_type: string; category: string | null; sku: string | null; unit: string; price: number; description: string | null; status: 'ACTIVE' | 'INACTIVE'; sort_order: number };
type MerchantBranch = { id: string; name: string; address: string; merchant_name: string; region_name: string | null; tariff_type: 'LAMKOT' | 'NO_LAMKOT' | null };

const STATUS_OPTIONS = [{ value: 'ACTIVE', label: 'Aktif' }, { value: 'INACTIVE', label: 'Nonaktif' }] as const;
const TYPE_OPTIONS = [{ value: 'FOOD', label: 'Makanan' }, { value: 'DRINK', label: 'Minuman' }, { value: 'GOODS', label: 'Barang' }, { value: 'SERVICE', label: 'Jasa' }] as const;
const TYPE_LABEL: Record<string, string> = { FOOD: 'Makanan', DRINK: 'Minuman', GOODS: 'Barang', SERVICE: 'Jasa' };

const withValue = (item: Field, value: string): Field => { item.input.value = value; return item; };
const optional = (value: string): string | undefined => (value ? value : undefined);
/** Add and edit forms open as a drawer so the list remains the main thing on the page. */
const drawerForm = (options: Parameters<typeof formDialog>[0]) => formDialog({ ...options, variant: 'drawer' });
const activeBadge = (active: boolean): HTMLElement => badge(active ? 'Aktif' : 'Nonaktif', active ? 'success' : 'neutral');

// ---- Outlets ----------------------------------------------------------------------------------

/** Region ongkir is always one of the Master Data regions: the field searches that list as the Admin types (Owner, 25 Okt 2026). */
function withRegionList(region: Field): () => RegionOption[] {
  let options: RegionOption[] = [];
  attachRegionCombobox(region, () => options);
  void get<RegionOption[]>('marketplace/service-regions?detail=1', { anonymous: true }).then(({ data }) => { options = data; }, () => undefined);
  return () => options;
}

async function openOutlet(outlet: Outlet | null, onSaved: () => void): Promise<void> {
  const areas = (await get<Area[]>('admin/areas')).data.filter((area) => area.status === 'ACTIVE');
  const area = withValue(field({ name: 'area_id', label: 'Area', required: true, options: areas.map((item) => ({ value: item.id, label: item.name })) }), outlet?.area_id ?? areas[0]?.id ?? '');
  const name = field({ name: 'name', label: 'Nama Outlet / Toko', required: true, maxlength: 120, value: outlet?.name ?? '', capitalize: true });
  const family = field({ name: 'service_family', label: 'Jenis Usaha', maxlength: 40, value: outlet?.service_family ?? '', placeholder: 'Mis. FOOD, TOKO' });
  const address = field({ name: 'address', label: 'Alamat', required: true, multiline: true, maxlength: 500, value: outlet?.address ?? '', capitalize: true });
  const region = field({ name: 'region_name', label: 'Region Ongkir', maxlength: 120, value: outlet?.region_name ?? '', hint: 'Dipakai Sebagai Region Asal Saat Driver Memilih Outlet Ini.', capitalize: true, placeholder: 'Ketik Huruf Pertama, Lalu Pilih Dari Daftar' });
  withRegionList(region);
  const latitude = field({ name: 'latitude', label: 'Latitude', type: 'number', value: outlet?.latitude === null || outlet?.latitude === undefined ? '' : String(outlet.latitude) });
  const longitude = field({ name: 'longitude', label: 'Longitude', type: 'number', value: outlet?.longitude === null || outlet?.longitude === undefined ? '' : String(outlet.longitude) });
  const maps = field({ name: 'maps_url', label: 'Link Google Maps', type: 'url', maxlength: 500, value: outlet?.maps_url ?? '' });
  const status = withValue(field({ name: 'status', label: 'Status', options: STATUS_OPTIONS }), outlet?.status ?? 'ACTIVE');
  const fields = outlet ? [name, family, address, region, latitude, longitude, maps, status] : [area, name, family, address, region, latitude, longitude, maps];
  drawerForm({
    title: outlet ? 'Ubah Outlet' : 'Tambah Outlet', fields, submitLabel: 'Simpan', successMessage: 'Outlet Disimpan.',
    onSubmit: async () => {
      const body = {
        name: name.value(), address: address.value(), ...(optional(family.value()) ? { service_family: family.value() } : {}), ...(optional(region.value()) ? { region_name: region.value() } : {}),
        ...(latitude.value() ? { latitude: Number(latitude.value()) } : {}), ...(longitude.value() ? { longitude: Number(longitude.value()) } : {}), ...(optional(maps.value()) ? { maps_url: maps.value() } : {}),
      };
      if (outlet) await patch('admin/outlets/' + outlet.id, { ...body, status: status.value() }); else await post('admin/outlets', { ...body, area_id: area.value() });
      onSaved();
    },
  });
}

function outletsTab(host: HTMLElement, canWrite: boolean): void {
  let status: 'ACTIVE' | 'INACTIVE' = 'ACTIVE';
  let rows: Outlet[] = [];
  const search = field({ name: 'q', label: 'Cari Nama Atau Alamat', type: 'search', placeholder: 'Ketik Kata Kunci…' });
  const tabs = h('div', { class: 'ce-tabs ce-seg', role: 'group', 'aria-label': 'Status Outlet' });
  const list = h('div', { class: 'ce-stack' });
  const more = pager('admin-catalog:1', () => { void load(true); });
  let counts: Record<string, number> = {};
  const drawTabs = () => mount(tabs, (['ACTIVE', 'INACTIVE'] as const).map((value) => h('button', { type: 'button', class: 'ce-tab', 'aria-pressed': String(status === value), onClick: () => { status = value; drawTabs(); more.reset(); void load(false); } }, countLabel(value === 'ACTIVE' ? 'Aktif' : 'Nonaktif', tabCount(counts, value)))));
  let timer = 0;
  search.input.addEventListener('input', () => { window.clearTimeout(timer); timer = window.setTimeout(() => { more.reset(); void load(false); }, 300); });

  async function load(append: boolean): Promise<void> {
    if (!append) { rows = []; mount(list, skeleton(3)); }
    try {
      const q = search.value();
      const { data, page } = await get<Outlet[]>('admin/outlets?status=' + status + '&limit=' + pageSize(15) + (q ? '&q=' + encodeURIComponent(q) : '') + pageParam(more.page()));
      rows = data;
      if (page?.counts) { counts = page.counts; drawTabs(); }
      if (!rows.length) {
        mount(list, emptyState('pin', 'Belum Ada Outlet', 'Outlet Langganan Mempercepat Pengisian Alamat Jemput Oleh Driver.'));
      } else {
        const columns = [{ label: 'Nama', title: true }, { label: 'Alamat' }, { label: 'Region' }, { label: 'Jenis Usaha' }, { label: 'Diinput Oleh' }, { label: 'Status' }, { label: 'Riwayat', action: true }, ...(canWrite ? [{ label: 'Aksi', action: true }] : [])];
        mount(list, dataTable(columns, rows.map((row) => [
          h('strong', null, row.name),
          h('span', { class: 'ce-cell-clip' }, row.address),
          row.region_name ?? h('span', { class: 'ce-muted' }, 'Tanpa Region'),
          row.service_family ?? '—',
          row.created_by ? row.created_by.name + (row.created_by.driver_code ? ' (' + row.created_by.driver_code + ')' : '') : h('span', { class: 'ce-muted' }, '—'),
          activeBadge(row.status === 'ACTIVE'),
          button('Riwayat', { size: 'sm', variant: 'ghost', onClick: () => { void openOutletLog(row); } }),
          ...(canWrite ? [h('div', { class: 'ce-outlet-actions' },
            button('Ubah', { size: 'sm', onClick: () => { void openOutlet(row, () => { void load(false); }); } }),
            button('Gabung', { size: 'sm', variant: 'secondary', onClick: () => mergeOutlet(row, () => { void load(false); }) }),
            button('Hapus', { size: 'sm', variant: 'ghost', onClick: () => { void deleteOutlet(row, () => { void load(false); }); } }))] : []),
        ])));
      }
      const info: PageInfo | null = page;
      more.set({ has_more: Boolean(info?.has_more), total: info?.total, limit: info?.limit ?? 20 });
    } catch (error) { mount(list, errorState(error instanceof Error ? error.message : 'Data Tidak Dapat Dimuat.', () => { void load(false); })); }
  }
  mount(host, pageHead('Outlet Dan Toko', 'Outlet Langganan Dipakai Driver Untuk Mengisi Alamat Jemput Dengan Cepat.', canWrite ? h('div', { class: 'ce-outlet-actions' }, button('Rapikan Dobel', { variant: 'secondary', onClick: () => openOutletTidy(() => { void load(false); }) }), button('Tambah Outlet', { variant: 'primary', icon: 'plus', onClick: () => { void openOutlet(null, () => { void load(false); }); } })) : null),
    h('div', { class: 'ce-toolbar' }, tabs, h('div', { class: 'ce-toolbar-search' }, search.root)), list, more.root);
  drawTabs();
  void load(false);
}

// ---- Products ---------------------------------------------------------------------------------

function openProduct(product: Product | null, onSaved: () => void): void {
  const name = field({ name: 'name', label: 'Nama Produk', required: true, maxlength: 160, value: product?.name ?? '', capitalize: true });
  const type = withValue(field({ name: 'product_type', label: 'Jenis', required: true, options: TYPE_OPTIONS }), product?.product_type ?? 'GOODS');
  const category = field({ name: 'category', label: 'Kategori', maxlength: 60, value: product?.category ?? '', capitalize: true });
  const sku = field({ name: 'sku', label: 'SKU', maxlength: 40, value: product?.sku ?? '' });
  const unit = field({ name: 'unit', label: 'Satuan', required: true, maxlength: 20, value: product?.unit ?? 'Pcs', capitalize: true });
  const price = field({ name: 'price', label: 'Harga (Rp)', type: 'number', required: true, inputmode: 'numeric', min: 0, value: product ? String(product.price) : '' });
  const description = field({ name: 'description', label: 'Deskripsi', multiline: true, maxlength: 500, value: product?.description ?? '', capitalize: true });
  const order = field({ name: 'sort_order', label: 'Urutan Tampil', type: 'number', min: 0, inputmode: 'numeric', value: String(product?.sort_order ?? 0) });
  const status = withValue(field({ name: 'status', label: 'Status', options: STATUS_OPTIONS }), product?.status ?? 'ACTIVE');
  drawerForm({
    title: product ? 'Ubah Produk' : 'Tambah Produk', fields: [name, type, category, sku, unit, price, description, order, status], submitLabel: 'Simpan', successMessage: 'Produk Disimpan.',
    intro: 'Perubahan Harga Tidak Mengubah Order Yang Sudah Dibuat.',
    onSubmit: async () => {
      const body = {
        name: name.value(), product_type: type.value(), unit: unit.value(), price: Number(price.value()), sort_order: Number(order.value() || 0), status: status.value(),
        ...(optional(category.value()) ? { category: category.value() } : {}), ...(optional(sku.value()) ? { sku: sku.value() } : {}), ...(optional(description.value()) ? { description: description.value() } : {}),
      };
      if (product) await patch('admin/products/' + product.id, body); else await post('admin/products', body);
      onSaved();
    },
  });
}

function productsTab(host: HTMLElement, canWrite: boolean): void {
  let status: 'ACTIVE' | 'INACTIVE' = 'ACTIVE';
  let rows: Product[] = [];
  const search = field({ name: 'q', label: 'Cari Nama Atau SKU', type: 'search', placeholder: 'Ketik Kata Kunci…' });
  const tabs = h('div', { class: 'ce-tabs ce-seg', role: 'group', 'aria-label': 'Status Produk' });
  const list = h('div', { class: 'ce-stack' });
  const more = pager('admin-catalog:2', () => { void load(true); });
  let counts: Record<string, number> = {};
  const drawTabs = () => mount(tabs, (['ACTIVE', 'INACTIVE'] as const).map((value) => h('button', { type: 'button', class: 'ce-tab', 'aria-pressed': String(status === value), onClick: () => { status = value; drawTabs(); more.reset(); void load(false); } }, countLabel(value === 'ACTIVE' ? 'Aktif' : 'Nonaktif', tabCount(counts, value)))));
  let timer = 0;
  search.input.addEventListener('input', () => { window.clearTimeout(timer); timer = window.setTimeout(() => { more.reset(); void load(false); }, 300); });

  async function load(append: boolean): Promise<void> {
    if (!append) { rows = []; mount(list, skeleton(3)); }
    try {
      const q = search.value();
      const { data, page } = await get<Product[]>('admin/products?status=' + status + '&limit=' + pageSize(15) + (q ? '&q=' + encodeURIComponent(q) : '') + pageParam(more.page()));
      rows = data;
      if (page?.counts) { counts = page.counts; drawTabs(); }
      if (!rows.length) {
        mount(list, emptyState('package', 'Belum Ada Produk', 'Produk Katalog Dipilih Driver Saat Membuat Order Dan Harganya Dihitung Server.'));
      } else {
        const columns = [{ label: 'Nama', title: true }, { label: 'Jenis' }, { label: 'Kategori' }, { label: 'Satuan' }, { label: 'Harga', num: true }, ...(canWrite ? [{ label: 'Aksi', action: true }] : [])];
        mount(list, dataTable(columns, rows.map((row) => [
          h('strong', null, row.name),
          TYPE_LABEL[row.product_type] ?? row.product_type,
          row.category ?? '—',
          row.unit,
          rupiah(row.price),
          ...(canWrite ? [button('Ubah', { size: 'sm', onClick: () => openProduct(row, () => { void load(false); }) })] : []),
        ])));
      }
      const info: PageInfo | null = page;
      more.set({ has_more: Boolean(info?.has_more), total: info?.total, limit: info?.limit ?? 20 });
    } catch (error) { mount(list, errorState(error instanceof Error ? error.message : 'Data Tidak Dapat Dimuat.', () => { void load(false); })); }
  }
  mount(host, pageHead('Produk', 'Katalog Produk Untuk Toko Dan Merchant Yang Aktif.', canWrite ? button('Tambah Produk', { variant: 'primary', icon: 'plus', onClick: () => openProduct(null, () => { void load(false); }) }) : null),
    h('div', { class: 'ce-toolbar' }, tabs, h('div', { class: 'ce-toolbar-search' }, search.root)), list, more.root);
  drawTabs();
  void load(false);
}

// ---- Merchant branches: ongkir region assignment (Owner decision, 27 Sep 2026) -----------------
// A Merchant never sets their own branch's region/tariff (they could pick a cheaper one to undercut
// their customers' ongkir) — only an Admin, from Master Ongkir, exactly like an outlet's region_name.

function openBranchRegion(branch: MerchantBranch, onSaved: () => void): void {
  const region = field({ name: 'region_name', label: 'Region Ongkir', required: true, maxlength: 120, value: branch.region_name ?? '', hint: 'Dipakai Sebagai Region Asal Saat Menghitung Ongkir Order Marketplace Dari Cabang Ini.', capitalize: true, placeholder: 'Ketik Huruf Pertama, Lalu Pilih Dari Daftar' });
  const regions = withRegionList(region);
  const tariff = withValue(field({ name: 'tariff_type', label: 'Jenis Tarif', required: true, options: [{ value: 'LAMKOT', label: 'LAMKOT (Dalam Kota)' }, { value: 'NO_LAMKOT', label: 'NO LAMKOT (Luar Kota)' }] }), branch.tariff_type ?? 'LAMKOT');
  drawerForm({
    title: 'Region Ongkir · ' + branch.name, fields: [region, tariff], submitLabel: 'Simpan', successMessage: 'Region Cabang Tersimpan.',
    intro: 'Cabang Ini Milik ' + branch.merchant_name + '. Region dan tarif menentukan ongkir order Marketplace yang berasal dari sini.',
    onSubmit: async () => {
      const known = regions().length ? findRegion(regions(), region.value()) : undefined;
      if (regions().length && !known) { region.setError('Pilih Region Dari Daftar.'); throw new Error('Pilih Region Ongkir Dari Daftar.'); }
      await patch('admin/merchant-branches/' + branch.id + '/region', { region_name: known?.name ?? region.value(), tariff_type: tariff.value() }); onSaved();
    },
  });
}

function merchantBranchesTab(host: HTMLElement, canWrite: boolean): void {
  let onlyNeedsRegion = true;
  let rows: MerchantBranch[] = [];
  const tabs = h('div', { class: 'ce-tabs ce-seg', role: 'group', 'aria-label': 'Filter Cabang Merchant' });
  const search = field({ name: 'q', label: 'Cari Cabang Atau Merchant', maxlength: 80, placeholder: 'Nama Cabang, Merchant, Atau Alamat' });
  const list = h('div', { class: 'ce-stack' });
  const more = pager('admin-catalog:3', () => { void load(true); });
  let counts: Record<string, number> = {};
  const drawTabs = () => mount(tabs, [[true, 'Perlu Region'], [false, 'Semua Cabang']].map(([value, label]) => h('button', { type: 'button', class: 'ce-tab', 'aria-pressed': String(onlyNeedsRegion === value), onClick: () => { onlyNeedsRegion = value as boolean; drawTabs(); more.reset(); void load(false); } }, countLabel(label as string, tabCount(counts, value ? 'needs_region' : 'all')))));

  async function load(append: boolean): Promise<void> {
    if (!append) { rows = []; mount(list, skeleton(3)); }
    try {
      const params = [onlyNeedsRegion ? 'needs_region=true' : '', search.value() ? 'q=' + encodeURIComponent(search.value()) : '', 'limit=' + pageSize(25), more.page() > 1 ? 'page=' + more.page() : ''].filter(Boolean).join('&');
      const { data, page } = await get<MerchantBranch[]>('admin/merchant-branches?' + params);
      rows = data;
      if (page?.counts) { counts = page.counts; drawTabs(); }
      if (!rows.length) {
        mount(list, emptyState('pin', search.value() ? 'Tidak Ada Hasil' : onlyNeedsRegion ? 'Semua Cabang Sudah Punya Region' : 'Belum Ada Cabang Merchant', search.value() ? 'Coba Kata Kunci Lain.' : onlyNeedsRegion ? 'Tidak Ada Cabang Merchant Yang Menunggu Region Ongkir.' : 'Cabang Muncul Di Sini Setelah Pemilik Merchant Membuat Profil.'));
      } else {
        const columns = [{ label: 'Cabang', title: true }, { label: 'Merchant' }, { label: 'Alamat' }, { label: 'Region Dan Tarif' }, ...(canWrite ? [{ label: 'Aksi', action: true }] : [])];
        mount(list, dataTable(columns, rows.map((row) => {
          const cells: Child[] = [
            h('strong', null, row.name), row.merchant_name, h('span', { class: 'ce-cell-clip' }, row.address),
            row.region_name ? row.region_name + ' · ' + (row.tariff_type === 'NO_LAMKOT' ? 'NO LAMKOT' : 'LAMKOT') : h('span', { class: 'ce-muted' }, 'Belum Ada Region'),
          ];
          if (canWrite) cells.push(button(row.region_name ? 'Ubah' : 'Atur Region', { size: 'sm', onClick: () => openBranchRegion(row, () => { void load(false); }) }));
          return cells;
        })));
      }
      const info: PageInfo | null = page;
      more.set({ has_more: Boolean(info?.has_more), total: info?.total, limit: info?.limit ?? 20 });
    } catch (error) { mount(list, errorState(error instanceof Error ? error.message : 'Data Tidak Dapat Dimuat.', () => { void load(false); })); }
  }
  const searchForm = h('div', { class: 'ce-toolbar-search' }, search.root);
  search.input.addEventListener('keydown', (event) => { if ((event as KeyboardEvent).key === 'Enter') { event.preventDefault(); more.reset(); void load(false); } });
  mount(host, pageHead('Cabang Merchant', 'Atur Region Ongkir Tiap Cabang. Merchant Tidak Bisa Mengubahnya Sendiri.'),
    h('div', { class: 'ce-toolbar' }, tabs, searchForm), list, more.root);
  drawTabs();
  void load(false);
}

/** Outlet, product and Merchant-branch sections of the Master Data hub. */
export function catalogSections(app: AppContext): HubSection[] {
  const canWrite = app.identity.permissions.includes('catalog.manage');
  const group = 'Katalog Merchant';
  return [
    { id: 'outlets', label: 'Outlet Dan Toko', group, icon: 'shop', render: (panel) => { outletsTab(panel, canWrite); } },
    { id: 'products', label: 'Produk', group, icon: 'package', render: (panel) => { productsTab(panel, canWrite); } },
    { id: 'merchant-applications', label: 'Pendaftaran Merchant', group, icon: 'shield', render: (panel) => { merchantApplicationsTab(panel, canWrite); } },
    { id: 'merchant-branches', label: 'Cabang Merchant', group, icon: 'pin', render: (panel) => { merchantBranchesTab(panel, canWrite); } },
    { id: 'merchant-categories', label: 'Kategori Merchant', group, icon: 'sliders', render: (panel) => { merchantCategoriesTab(panel, canWrite); } },
  ];
}

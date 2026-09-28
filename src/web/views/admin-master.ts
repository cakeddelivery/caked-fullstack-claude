import type { AppContext } from '../session.js';
import { get, patch, post, put, type PageInfo } from '../ui/api.js';
import { badge, button, card, emptyState, errorState, field, formDialog, keyValues, skeleton, toast, withBusy, type Field } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { dateTime, rupiah } from '../ui/format.js';
import { pageSize } from '../ui/paging.js';

type Area = { id: string; code: string; name: string; status: string };
type Tariff = { id: string; area_id: string; region_name: string; tariff_type: 'LAMKOT' | 'NO_LAMKOT'; amount: number; status: string };
type Service = { id: string; code: string; name: string; service_family: string; fare_ratio: number; minimum_fare: number; same_direction_surcharge: number; status: string; commission_percent: number | null };
type Charge = { id: string; code: string; name: string; calculation: 'RATIO' | 'FIXED'; ratio_percent: number | null; minimum_amount: number; fixed_amount: number | null; threshold_amount: number | null; status: string };
type Unit = { id: string; service_family: string; name: string; sort_order: number; status: string };
type SizeTier = { id: string; kind: 'DIMENSION' | 'WEIGHT'; min_value: number; max_value: number; amount: number; status: string };
type QuantityTier = { id: string; service_code: string; min_qty: number; max_qty: number | null; ratio_percent: number; status: string };
const FAMILY_LABEL: Record<string, string> = { MARKETPLACE: 'Food & Shop', DELIVERY: 'Send', RIDE: 'Bike & Car' };
type Settings = {
  operating_hours: { opens_at: string; closes_at: string; night_starts_at: string; night_ends_at: string } | null;
  geofence: { name: string; latitude: number; longitude: number; radius_m: number; enforced: boolean } | null;
};

const TABS = [
  { id: 'ongkir', label: 'Ongkir' }, { id: 'layanan', label: 'Layanan dan komisi' }, { id: 'biaya', label: 'Biaya tambahan' }, { id: 'satuan', label: 'Satuan & Qty Layanan' },
  { id: 'operasional', label: 'Jam dan geofence' }, { id: 'area', label: 'Area' }, { id: 'merchant', label: 'Biaya Merchant' },
] as const;
type TabId = (typeof TABS)[number]['id'];

const num = (value: string): number => Number(value.replace(',', '.'));
const tariffLabel = (type: string): string => (type === 'LAMKOT' ? 'LAMKOT' : 'NO LAMKOT');

export function renderAdminMaster(host: HTMLElement, app: AppContext): void {
  const canWrite = app.identity.permissions.includes('masterdata.manage');
  let tab: TabId = 'ongkir';
  const tabs = h('div', { class: 'ce-tabs', role: 'group', 'aria-label': 'Bagian master data' });
  const body = h('div', { class: 'ce-stack' });
  const drawTabs = () => mount(tabs, TABS.map((item) => h('button', { type: 'button', class: 'ce-tab', 'aria-pressed': String(tab === item.id), onClick: () => { tab = item.id; drawTabs(); void show(); } }, item.label)));
  const notice = canWrite ? null : h('p', { class: 'ce-inline-notice' }, 'Anda dapat melihat data ini. Perubahan tarif, layanan, dan komisi hanya oleh Owner.');

  async function show(): Promise<void> {
    mount(body, skeleton(4));
    try {
      if (tab === 'ongkir') await renderTariffs(body, canWrite);
      else if (tab === 'layanan') await renderServices(body, canWrite);
      else if (tab === 'biaya') await renderCharges(body, canWrite);
      else if (tab === 'satuan') await renderUnitsAndTiers(body, canWrite);
      else if (tab === 'operasional') await renderAreaSettings(body, canWrite);
      else if (tab === 'area') await renderAreas(body, canWrite, () => { void show(); });
      else await renderMerchantFee(body, canWrite);
    } catch (error) { mount(body, errorState(error instanceof Error ? error.message : 'Data tidak dapat dimuat.', () => { void show(); })); }
  }

  mount(host, h('div', { class: 'ce-stack' }, h('h1', { class: 'ce-page-title' }, 'Ongkir dan Layanan'), notice, tabs, body));
  drawTabs();
  void show();
}

// ---- Ongkir ---------------------------------------------------------------------------------

async function renderTariffs(host: HTMLElement, canWrite: boolean): Promise<void> {
  const areas = (await get<Area[]>('admin/areas')).data.filter((area) => area.status === 'ACTIVE');
  let cursor: string | null = null;
  let status: 'ACTIVE' | 'INACTIVE' = 'ACTIVE';
  const search = field({ name: 'q', label: 'Cari region', type: 'search' });
  const type = field({ name: 'tariff_type', label: 'Tipe', options: [{ value: 'LAMKOT', label: 'LAMKOT' }, { value: 'NO_LAMKOT', label: 'NO LAMKOT' }], placeholder: 'Semua tipe' });
  const list = h('div', { class: 'ce-list' });
  const more = button('Muat berikutnya', { onClick: (_event, target) => { void withBusy(target, () => load(true)); } });
  more.hidden = true;
  const statusTabs = h('div', { class: 'ce-tabs', role: 'group', 'aria-label': 'Status tarif' });
  const drawStatus = () => mount(statusTabs, (['ACTIVE', 'INACTIVE'] as const).map((value) => h('button', { type: 'button', class: 'ce-tab', 'aria-pressed': String(status === value), onClick: () => { status = value; drawStatus(); void load(false); } }, value === 'ACTIVE' ? 'Aktif' : 'Nonaktif')));
  let timer = 0;
  search.input.addEventListener('input', () => { window.clearTimeout(timer); timer = window.setTimeout(() => { void load(false); }, 300); });
  type.input.addEventListener('change', () => { void load(false); });

  function editTariff(row: Tariff): void {
    const amount = field({ name: 'amount', label: 'Ongkir dasar (Rp)', type: 'number', min: 1, required: true, value: String(row.amount) });
    formDialog({ title: 'Ubah tarif · ' + row.region_name, fields: [amount], submitLabel: 'Simpan', successMessage: 'Tarif diperbarui.',
      onSubmit: async () => { await patch('admin/setup-charges/' + row.id, { amount: Number(amount.value()) }); await load(false); } });
  }
  async function toggleTariff(row: Tariff, target: HTMLButtonElement): Promise<void> {
    await withBusy(target, async () => { await patch('admin/setup-charges/' + row.id, { status: row.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE' }); toast(row.status === 'ACTIVE' ? 'Tarif dinonaktifkan.' : 'Tarif diaktifkan kembali.', 'success'); await load(false); }, (error) => toast(error.message, 'error'));
  }
  function addTariff(): void {
    const area = field({ name: 'area_id', label: 'Area', required: true, options: areas.map((item) => ({ value: item.id, label: item.name })) });
    if (areas.length === 1) area.input.value = areas[0]!.id;
    const name = field({ name: 'region_name', label: 'Nama region tujuan', required: true, maxlength: 120, hint: 'Contoh: Lamongan Kota. Penulisan huruf besar/kecil dan tanda baca tidak membedakan region.', capitalize: true });
    const kind = field({ name: 'tariff_type', label: 'Tipe tarif', required: true, options: [{ value: 'LAMKOT', label: 'LAMKOT' }, { value: 'NO_LAMKOT', label: 'NO LAMKOT' }] });
    const amount = field({ name: 'amount', label: 'Ongkir dasar (Rp)', type: 'number', min: 1, required: true });
    formDialog({ title: 'Tambah tarif ongkir', fields: [area, name, kind, amount], submitLabel: 'Tambah tarif', successMessage: 'Tarif ditambahkan.',
      onSubmit: async () => { await post('admin/setup-charges', { area_id: area.value(), region_name: name.value(), tariff_type: kind.value(), amount: Number(amount.value()) }, { idempotent: true }); await load(false); } });
  }

  async function load(append: boolean): Promise<void> {
    if (!append) mount(list, skeleton(3));
    try {
      const params = new URLSearchParams({ limit: String(pageSize(20)), status });
      if (search.value()) params.set('q', search.value());
      if (type.value()) params.set('tariff_type', type.value());
      if (append && cursor) params.set('cursor', cursor);
      const { data, page } = await get<Tariff[]>('admin/setup-charges?' + params.toString());
      if (!append) mount(list);
      if (!data.length && !append) list.append(emptyState('route', 'Belum ada tarif', status === 'ACTIVE' ? 'Tambahkan tarif ongkir per region agar driver dapat membuat order.' : 'Tidak ada tarif nonaktif.'));
      for (const row of data) {
        list.append(h('article', { class: 'ce-list-item' },
          h('div', null, h('strong', null, row.region_name), h('div', { class: 'ce-badges' }, badge(tariffLabel(row.tariff_type), row.tariff_type === 'LAMKOT' ? 'brand' : 'info', 'route')), h('small', null, 'Ongkir dasar ' + rupiah(row.amount))),
          canWrite ? h('div', { class: 'ce-actions' }, button('Ubah', { size: 'sm', onClick: () => editTariff(row) }), button(row.status === 'ACTIVE' ? 'Nonaktifkan' : 'Aktifkan', { size: 'sm', variant: row.status === 'ACTIVE' ? 'danger' : 'secondary', onClick: (_event, target) => { void toggleTariff(row, target); } })) : null));
      }
      const info: PageInfo | null = page;
      cursor = info?.next_cursor ?? null;
      more.hidden = !info?.has_more || !cursor;
    } catch (error) { mount(list, errorState(error instanceof Error ? error.message : 'Data tidak dapat dimuat.', () => { void load(false); })); }
  }

  mount(host, canWrite ? button('Tambah tarif', { variant: 'primary', size: 'sm', icon: 'plus', onClick: addTariff }) : null, h('div', { class: 'ce-filter-row' }, search.root, type.root), statusTabs, list, more);
  drawStatus();
  await load(false);
}

// ---- Layanan dan komisi ---------------------------------------------------------------------

async function renderServices(host: HTMLElement, canWrite: boolean): Promise<void> {
  const { data } = await get<Service[]>('admin/service-types');
  const reload = () => { void renderServices(host, canWrite); };

  function edit(row: Service): void {
    const name = field({ name: 'name', label: 'Nama layanan', required: true, maxlength: 80, value: row.name, capitalize: true });
    const ratio = field({ name: 'fare_ratio', label: 'Pengali tarif', type: 'number', required: true, min: 0.1, max: 10, hint: 'Ongkir = tarif dasar × pengali (1 = tanpa perubahan).', value: String(row.fare_ratio) });
    const minimum = field({ name: 'minimum_fare', label: 'Ongkir minimum (Rp)', type: 'number', required: true, min: 0, value: String(row.minimum_fare) });
    const surcharge = field({ name: 'same_direction_surcharge', label: 'Tambahan rute SEJALAN (Rp)', type: 'number', required: true, min: 0, hint: 'Berlaku hanya untuk tarif NO LAMKOT rute SEJALAN.', value: String(row.same_direction_surcharge) });
    const state = field({ name: 'status', label: 'Status', options: [{ value: 'ACTIVE', label: 'Aktif' }, { value: 'INACTIVE', label: 'Nonaktif' }], value: row.status });
    formDialog({ title: 'Ubah layanan · ' + row.name, fields: [name, ratio, minimum, surcharge, state], submitLabel: 'Simpan', successMessage: 'Layanan diperbarui.',
      onSubmit: async () => { await patch('admin/service-types/' + row.id, { name: name.value(), fare_ratio: num(ratio.value()), minimum_fare: Number(minimum.value()), same_direction_surcharge: Number(surcharge.value()), status: state.value() }); reload(); } });
  }
  function commission(row: Service): void {
    const percent = field({ name: 'percent', label: 'Komisi driver (%)', type: 'number', required: true, min: 0, max: 100, hint: 'Berlaku untuk order baru. Perubahan dicatat sebagai versi baru; order lama tidak berubah.', value: String(row.commission_percent ?? 15) });
    formDialog({ title: 'Komisi · ' + row.name, fields: [percent], submitLabel: 'Simpan komisi', successMessage: 'Komisi diperbarui.', onSubmit: async () => { await put('admin/service-types/' + row.id + '/commission', { percent: num(percent.value()) }); reload(); } });
  }

  mount(host, h('div', { class: 'ce-list' }, data.map((row) => h('article', { class: 'ce-list-item' },
    h('div', null, h('strong', null, row.name), h('div', { class: 'ce-badges' }, badge(row.status === 'ACTIVE' ? 'Aktif' : 'Nonaktif', row.status === 'ACTIVE' ? 'success' : 'neutral')),
      keyValues([['Pengali tarif', '× ' + row.fare_ratio], ['Ongkir minimum', rupiah(row.minimum_fare)], ['Tambahan SEJALAN', rupiah(row.same_direction_surcharge)], ['Komisi driver', row.commission_percent === null ? '—' : row.commission_percent + '%']])),
    canWrite ? h('div', { class: 'ce-actions' }, button('Ubah layanan', { size: 'sm', onClick: () => edit(row) }), button('Ubah komisi', { variant: 'primary', size: 'sm', onClick: () => commission(row) })) : null))));
}

// ---- Biaya tambahan -------------------------------------------------------------------------

async function renderCharges(host: HTMLElement, canWrite: boolean): Promise<void> {
  const { data } = await get<Charge[]>('admin/additional-charges');
  const reload = () => { void renderCharges(host, canWrite); };

  function describe(row: Charge): string {
    if (row.calculation === 'FIXED') return rupiah(row.fixed_amount ?? 0) + ' (nominal tetap)';
    return (row.ratio_percent ?? 0) + '% dari ongkir, minimum ' + rupiah(row.minimum_amount) + (row.threshold_amount ? ', berlaku jika ongkir ≥ ' + rupiah(row.threshold_amount) : '');
  }
  function edit(row: Charge): void {
    const fields: Field[] = [];
    if (row.calculation === 'FIXED') fields.push(field({ name: 'fixed_amount', label: 'Nominal tetap (Rp)', type: 'number', required: true, min: 0, value: String(row.fixed_amount ?? 0) }));
    else {
      fields.push(field({ name: 'ratio_percent', label: 'Persentase dari ongkir (%)', type: 'number', required: true, min: 0, max: 100, value: String(row.ratio_percent ?? 0) }));
      fields.push(field({ name: 'minimum_amount', label: 'Minimum (Rp)', type: 'number', required: true, min: 0, value: String(row.minimum_amount) }));
    }
    if (row.code === 'NIGHT') fields.push(field({ name: 'threshold_amount', label: 'Berlaku jika ongkir minimal (Rp)', type: 'number', required: true, min: 0, value: String(row.threshold_amount ?? 0) }));
    const state = field({ name: 'status', label: 'Status', options: [{ value: 'ACTIVE', label: 'Aktif' }, { value: 'INACTIVE', label: 'Nonaktif' }], value: row.status });
    formDialog({ title: 'Ubah · ' + row.name, fields: [...fields, state], submitLabel: 'Simpan', successMessage: 'Biaya tambahan diperbarui.', onSubmit: async () => {
      const body: Record<string, unknown> = { status: state.value() };
      for (const item of fields) body[item.name] = num(item.value());
      await patch('admin/additional-charges/' + row.code, body);
      reload();
    } });
  }

  mount(host, h('div', { class: 'ce-list' }, data.map((row) => h('article', { class: 'ce-list-item' },
    h('div', null, h('strong', null, row.name), h('small', null, describe(row)), h('div', { class: 'ce-badges' }, badge(row.status === 'ACTIVE' ? 'Aktif' : 'Nonaktif', row.status === 'ACTIVE' ? 'success' : 'neutral'))),
    canWrite ? button('Ubah', { size: 'sm', onClick: () => edit(row) }) : null))));
}

// ---- Satuan per layanan dan tarif berdasar jumlah order --------------------------------------

async function renderUnitsAndTiers(host: HTMLElement, canWrite: boolean): Promise<void> {
  const [{ data: units }, { data: tiers }, { data: services }, { data: sizeTiers }] = await Promise.all([
    get<Unit[]>('admin/master/units'), get<QuantityTier[]>('admin/master/quantity-tiers'), get<Service[]>('admin/service-types'), get<SizeTier[]>('admin/master/item-size-tiers'),
  ]);
  const reload = () => { void renderUnitsAndTiers(host, canWrite); };
  const serviceName = (code: string) => services.find((item) => item.code === code)?.name ?? code;

  function addUnit(): void {
    const family = field({ name: 'service_family', label: 'Keluarga layanan', required: true, options: Object.entries(FAMILY_LABEL).map(([value, label]) => ({ value, label })) });
    const name = field({ name: 'name', label: 'Nama satuan', required: true, maxlength: 40, hint: 'Contoh: Porsi, Pcs, Box, Karton.', capitalize: true });
    const sortOrder = field({ name: 'sort_order', label: 'Urutan tampil', type: 'number', min: 0, value: '0' });
    formDialog({ title: 'Tambah satuan', fields: [family, name, sortOrder], submitLabel: 'Tambah', successMessage: 'Satuan ditambahkan.',
      onSubmit: async () => { await post('admin/master/units', { service_family: family.value(), name: name.value(), sort_order: Number(sortOrder.value()) || 0 }, { idempotent: true }); reload(); } });
  }
  function editUnit(row: Unit): void {
    const name = field({ name: 'name', label: 'Nama satuan', required: true, maxlength: 40, value: row.name, capitalize: true });
    const sortOrder = field({ name: 'sort_order', label: 'Urutan tampil', type: 'number', min: 0, value: String(row.sort_order) });
    const status = field({ name: 'status', label: 'Status', options: [{ value: 'ACTIVE', label: 'Aktif' }, { value: 'INACTIVE', label: 'Nonaktif' }], value: row.status });
    formDialog({ title: 'Ubah satuan · ' + row.name, fields: [name, sortOrder, status], submitLabel: 'Simpan', successMessage: 'Satuan diperbarui.',
      onSubmit: async () => { await patch('admin/master/units/' + row.id, { name: name.value(), sort_order: Number(sortOrder.value()) || 0, status: status.value() }); reload(); } });
  }
  function addTier(): void {
    const service = field({ name: 'service_code', label: 'Layanan', required: true, options: services.map((item) => ({ value: item.code, label: item.name })) });
    const minQty = field({ name: 'min_qty', label: 'Qty dari', type: 'number', required: true, min: 0, value: '1' });
    const maxQty = field({ name: 'max_qty', label: 'Qty sampai (kosongkan jika tak terbatas)', type: 'number', min: 0 });
    const ratio = field({ name: 'ratio_percent', label: 'Rasio (%) dari ongkir', type: 'number', required: true, min: 0, value: '0', hint: 'Ongkir dibulatkan ke atas kelipatan Rp1.000 dulu, baru dikalikan rasio ini.' });
    formDialog({ title: 'Tambah tingkatan qty', fields: [service, minQty, maxQty, ratio], submitLabel: 'Tambah', successMessage: 'Tingkatan ditambahkan.',
      onSubmit: async () => { await post('admin/master/quantity-tiers', { service_code: service.value(), min_qty: Number(minQty.value()), max_qty: maxQty.value() ? Number(maxQty.value()) : null, ratio_percent: num(ratio.value()) }, { idempotent: true }); reload(); } });
  }
  function editTier(row: QuantityTier): void {
    const minQty = field({ name: 'min_qty', label: 'Qty dari', type: 'number', required: true, min: 0, value: String(row.min_qty) });
    const maxQty = field({ name: 'max_qty', label: 'Qty sampai (kosongkan jika tak terbatas)', type: 'number', min: 0, value: row.max_qty === null ? '' : String(row.max_qty) });
    const ratio = field({ name: 'ratio_percent', label: 'Rasio (%) dari ongkir', type: 'number', required: true, min: 0, value: String(row.ratio_percent) });
    const status = field({ name: 'status', label: 'Status', options: [{ value: 'ACTIVE', label: 'Aktif' }, { value: 'INACTIVE', label: 'Nonaktif' }], value: row.status });
    formDialog({ title: 'Ubah tingkatan · ' + serviceName(row.service_code), fields: [minQty, maxQty, ratio, status], submitLabel: 'Simpan', successMessage: 'Tingkatan diperbarui.',
      onSubmit: async () => { await patch('admin/master/quantity-tiers/' + row.id, { min_qty: Number(minQty.value()), max_qty: maxQty.value() ? Number(maxQty.value()) : null, ratio_percent: num(ratio.value()), status: status.value() }); reload(); } });
  }

  const SIZE_KIND_LABEL = { DIMENSION: 'Dimensi (P × L × T ÷ 6000, dalam kg volumetrik)', WEIGHT: 'Berat aktual (kg)' } as const;
  function addSizeTier(): void {
    const kind = field({ name: 'kind', label: 'Jenis', required: true, buttons: true, options: [{ value: 'DIMENSION', label: 'Dimensi' }, { value: 'WEIGHT', label: 'Berat' }], value: 'DIMENSION' });
    const min = field({ name: 'min_value', label: 'Dari (kg, termasuk)', type: 'number', required: true, min: 0, value: '10' });
    const max = field({ name: 'max_value', label: 'Sampai (kg, tidak termasuk)', type: 'number', required: true, min: 0, value: '20', hint: 'Tingkatan tertinggi juga menerima nilai persis di batas atasnya; di atas itu order Ed Send ditolak.' });
    const amount = field({ name: 'amount', label: 'Charge (Rp)', type: 'number', required: true, min: 0, value: '5000' });
    formDialog({ title: 'Tambah tingkatan validasi barang', fields: [kind, min, max, amount], submitLabel: 'Tambah', successMessage: 'Tingkatan ditambahkan.',
      onSubmit: async () => { await post('admin/master/item-size-tiers', { kind: kind.value(), min_value: num(min.value()), max_value: num(max.value()), amount: Number(amount.value()) }, { idempotent: true }); reload(); } });
  }
  function editSizeTier(row: SizeTier): void {
    const min = field({ name: 'min_value', label: 'Dari (kg, termasuk)', type: 'number', required: true, min: 0, value: String(row.min_value) });
    const max = field({ name: 'max_value', label: 'Sampai (kg, tidak termasuk)', type: 'number', required: true, min: 0, value: String(row.max_value) });
    const amount = field({ name: 'amount', label: 'Charge (Rp)', type: 'number', required: true, min: 0, value: String(row.amount) });
    const status = field({ name: 'status', label: 'Status', options: [{ value: 'ACTIVE', label: 'Aktif' }, { value: 'INACTIVE', label: 'Nonaktif' }], value: row.status });
    formDialog({ title: 'Ubah tingkatan · ' + (row.kind === 'DIMENSION' ? 'Dimensi' : 'Berat'), fields: [min, max, amount, status], submitLabel: 'Simpan', successMessage: 'Tingkatan diperbarui.',
      onSubmit: async () => { await patch('admin/master/item-size-tiers/' + row.id, { min_value: num(min.value()), max_value: num(max.value()), amount: Number(amount.value()), status: status.value() }); reload(); } });
  }

  const byFamily = new Map<string, Unit[]>();
  for (const row of units) byFamily.set(row.service_family, [...(byFamily.get(row.service_family) ?? []), row]);
  const byService = new Map<string, QuantityTier[]>();
  for (const row of tiers) byService.set(row.service_code, [...(byService.get(row.service_code) ?? []), row]);

  mount(host, h('div', { class: 'ce-stack' },
    card('Satuan per keluarga layanan', h('div', { class: 'ce-stack' },
      ...[...byFamily.entries()].map(([family, rows]) => h('div', null, h('div', { class: 'ce-section-title' }, FAMILY_LABEL[family] ?? family),
        h('div', { class: 'ce-list' }, rows.map((row) => h('div', { class: 'ce-row-between' },
          h('span', null, row.name, row.status === 'INACTIVE' ? ' (nonaktif)' : ''),
          canWrite ? button('Ubah', { size: 'sm', onClick: () => editUnit(row) }) : null))))),
      canWrite ? button('Tambah satuan', { variant: 'primary', size: 'sm', icon: 'plus', onClick: addUnit }) : null)),
    card('Tarif berdasar jumlah order (per layanan)', h('div', { class: 'ce-stack' },
      h('p', { class: 'ce-muted' }, 'Biaya tambahan dihitung dari rasio × ongkir (dibulatkan ke atas kelipatan Rp1.000), berdasarkan jumlah order (qty) pada order tersebut.'),
      ...(services.length ? services.map((service) => {
        const rows = byService.get(service.code) ?? [];
        return h('div', null, h('div', { class: 'ce-section-title' }, service.name),
          rows.length ? h('div', { class: 'ce-list' }, rows.map((row) => h('div', { class: 'ce-row-between' },
            h('span', null, 'Qty ' + row.min_qty + '–' + (row.max_qty ?? '∞') + ' · ' + row.ratio_percent + '%' + (row.status === 'INACTIVE' ? ' (nonaktif)' : '')),
            canWrite ? button('Ubah', { size: 'sm', onClick: () => editTier(row) }) : null)))
            : h('p', { class: 'ce-muted' }, 'Belum ada tingkatan untuk layanan ini.'));
      }) : [h('p', { class: 'ce-muted' }, 'Belum ada layanan.')]),
      canWrite ? button('Tambah tingkatan', { variant: 'primary', size: 'sm', icon: 'plus', onClick: addTier }) : null)),
    card('Validasi barang Ed Send (dimensi dan berat)', h('div', { class: 'ce-stack' },
      h('p', { class: 'ce-muted' }, 'Driver mengisi panjang, lebar, tinggi, dan berat di "Validasi Barang". Charge diambil dari tingkatan di bawah; bila dimensi dan berat sama-sama kena, yang terbesar berlaku. Nilai di atas batas tertinggi ditolak.'),
      ...(['DIMENSION', 'WEIGHT'] as const).map((kind) => {
        const rows = sizeTiers.filter((row) => row.kind === kind);
        return h('div', null, h('div', { class: 'ce-section-title' }, SIZE_KIND_LABEL[kind]),
          rows.length ? h('div', { class: 'ce-list' }, rows.map((row) => h('div', { class: 'ce-row-between' },
            h('span', null, row.min_value + '–' + row.max_value + ' kg · ' + rupiah(row.amount) + (row.status === 'INACTIVE' ? ' (nonaktif)' : '')),
            canWrite ? button('Ubah', { size: 'sm', onClick: () => editSizeTier(row) }) : null)))
            : h('p', { class: 'ce-muted' }, 'Belum ada tingkatan: tidak ada charge dan tidak ada batas.'));
      }),
      canWrite ? button('Tambah tingkatan validasi', { variant: 'primary', size: 'sm', icon: 'plus', onClick: addSizeTier }) : null))));
}

// ---- Jam operasional dan geofence -----------------------------------------------------------

async function renderAreaSettings(host: HTMLElement, canWrite: boolean): Promise<void> {
  const areas = (await get<Area[]>('admin/areas')).data.filter((area) => area.status === 'ACTIVE');
  if (!areas.length) { mount(host, emptyState('pin', 'Belum ada area aktif', 'Tambahkan area terlebih dahulu.')); return; }
  const picker = field({ name: 'area', label: 'Area', options: areas.map((item) => ({ value: item.id, label: item.name })) });
  picker.input.value = areas[0]!.id;
  const panel = h('div', { class: 'ce-stack' });

  async function load(): Promise<void> {
    mount(panel, skeleton(3));
    const areaId = picker.value();
    const { data } = await get<Settings>('admin/areas/' + areaId + '/settings');
    const hours = data.operating_hours ?? { opens_at: '07:00', closes_at: '22:00', night_starts_at: '18:00', night_ends_at: '22:00' };
    const fence = data.geofence;

    const opens = field({ name: 'opens_at', label: 'Jam buka', type: 'time', required: true, value: hours.opens_at });
    const closes = field({ name: 'closes_at', label: 'Jam tutup', type: 'time', required: true, value: hours.closes_at });
    const nightStart = field({ name: 'night_starts_at', label: 'Malam mulai', type: 'time', required: true, value: hours.night_starts_at });
    const nightEnd = field({ name: 'night_ends_at', label: 'Malam selesai', type: 'time', required: true, value: hours.night_ends_at });
    const name = field({ name: 'name', label: 'Nama titik pusat', required: true, maxlength: 80, value: fence?.name ?? 'Titik Nol', capitalize: true });
    const lat = field({ name: 'latitude', label: 'Lintang', type: 'number', required: true, hint: 'Contoh: -7.120524', value: fence ? String(fence.latitude) : '' });
    const lng = field({ name: 'longitude', label: 'Bujur', type: 'number', required: true, hint: 'Contoh: 112.415671', value: fence ? String(fence.longitude) : '' });
    const radius = field({ name: 'radius_m', label: 'Radius (meter)', type: 'number', required: true, min: 50, max: 100000, value: fence ? String(fence.radius_m) : '10000' });
    const enforce = field({ name: 'enforced', label: 'Penegakan', required: true, options: [{ value: 'true', label: 'Wajib di dalam radius untuk absensi' }, { value: 'false', label: 'Hanya tampilkan jarak (tidak memblokir)' }], value: String(fence?.enforced ?? false) });
    for (const item of [opens, closes, nightStart, nightEnd, name, lat, lng, radius, enforce]) if (!canWrite) item.input.setAttribute('disabled', '');

    const saveHours = button('Simpan jam operasional', { variant: 'primary', icon: 'check', onClick: (_event, target) => {
      void withBusy(target, async () => { await put('admin/areas/' + areaId + '/operating-hours', { opens_at: opens.value(), closes_at: closes.value(), night_starts_at: nightStart.value(), night_ends_at: nightEnd.value() }); toast('Jam operasional disimpan.', 'success'); },
        (error) => toast(error.message + (error.code === 'ELEVATION_REQUIRED' ? ' Buka Profil Saya lalu aktifkan Verifikasi tambahan Owner.' : ''), 'error'));
    } });
    const saveFence = button('Simpan geofence', { variant: 'primary', icon: 'pin', onClick: (_event, target) => {
      void withBusy(target, async () => { await put('admin/areas/' + areaId + '/geofence', { name: name.value(), latitude: num(lat.value()), longitude: num(lng.value()), radius_m: Number(radius.value()), enforced: enforce.value() === 'true' }); toast('Geofence disimpan.', 'success'); },
        (error) => toast(error.message + (error.code === 'ELEVATION_REQUIRED' ? ' Buka Profil Saya lalu aktifkan Verifikasi tambahan Owner.' : ''), 'error'));
    } });

    mount(panel,
      card('Jam operasional', h('div', { class: 'ce-form' }, opens.root, closes.root, nightStart.root, nightEnd.root, canWrite ? saveHours : null), { footer: h('small', null, 'Jam malam dipakai sebagai saran otomatis untuk charge malam pada order.') }),
      card('Geofence absensi', h('div', { class: 'ce-form' }, name.root, lat.root, lng.root, radius.root, enforce.root, canWrite ? saveFence : null), { footer: h('small', null, 'Titik pusat dan radius tempat driver boleh absen. Kosongkan penegakan bila hanya ingin memantau.') }));
  }

  picker.input.addEventListener('change', () => { void load(); });
  mount(host, picker.root, panel);
  await load();
}

// ---- Area -----------------------------------------------------------------------------------

async function renderAreas(host: HTMLElement, canWrite: boolean, reload: () => void): Promise<void> {
  const { data } = await get<Area[]>('admin/areas');
  function add(): void {
    const code = field({ name: 'code', label: 'Kode area', required: true, maxlength: 12, hint: 'Huruf besar, angka, - atau _ (2–12 karakter).' });
    const name = field({ name: 'name', label: 'Nama area', required: true, maxlength: 80, capitalize: true });
    formDialog({ title: 'Tambah area', fields: [code, name], submitLabel: 'Tambah area', successMessage: 'Area ditambahkan.', onSubmit: async () => { await post('admin/areas', { code: code.value(), name: name.value() }, { idempotent: true }); reload(); } });
  }
  function rename(row: Area): void {
    const name = field({ name: 'name', label: 'Nama area', required: true, maxlength: 80, value: row.name, capitalize: true });
    formDialog({ title: 'Ubah area · ' + row.code, fields: [name], submitLabel: 'Simpan', successMessage: 'Area diperbarui.', onSubmit: async () => { await patch('admin/areas/' + row.id, { name: name.value() }); reload(); } });
  }
  async function toggle(row: Area, target: HTMLButtonElement): Promise<void> {
    await withBusy(target, async () => { await patch('admin/areas/' + row.id, { status: row.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE' }); reload(); }, (error) => toast(error.message, 'error'));
  }
  mount(host, canWrite ? button('Tambah area', { variant: 'primary', size: 'sm', icon: 'plus', onClick: add }) : null, h('div', { class: 'ce-list' }, data.map((row) => h('article', { class: 'ce-list-item' },
    h('div', null, h('strong', null, row.name), h('small', null, 'Kode ' + row.code), h('div', { class: 'ce-badges' }, badge(row.status === 'ACTIVE' ? 'Aktif' : 'Nonaktif', row.status === 'ACTIVE' ? 'success' : 'neutral'))),
    canWrite ? h('div', { class: 'ce-actions' }, button('Ubah', { size: 'sm', onClick: () => rename(row) }), button(row.status === 'ACTIVE' ? 'Nonaktifkan' : 'Aktifkan', { size: 'sm', variant: row.status === 'ACTIVE' ? 'danger' : 'secondary', onClick: (_event, target) => { void toggle(row, target); } })) : null))));
}

// ---- Biaya Merchant (Owner decision, 27 Sep 2026: flat Rp per transaksi Marketplace, Owner-only) ---------------

type MerchantFeeRow = { id: string; amount: number; status: string; effective_start: string; effective_end: string | null };

async function renderMerchantFee(host: HTMLElement, canWrite: boolean): Promise<void> {
  const { data } = await get<MerchantFeeRow[]>('admin/merchant-fee');
  const active = data.find((row) => row.status === 'ACTIVE');
  const reload = () => { void renderMerchantFee(host, canWrite); };

  function edit(): void {
    const amount = field({ name: 'amount', label: 'Biaya admin per transaksi (Rp)', type: 'number', required: true, min: 0, value: String(active?.amount ?? 500), hint: 'Dipotong dari pendapatan Merchant, bukan ditambahkan ke tagihan Customer. Berlaku untuk order baru; order lama tidak berubah.' });
    formDialog({ title: 'Ubah biaya admin Merchant', fields: [amount], submitLabel: 'Simpan', successMessage: 'Biaya admin diperbarui.', onSubmit: async () => { await put('admin/merchant-fee', { amount: Number(amount.value()) }); reload(); } });
  }

  mount(host,
    card('Biaya admin per transaksi', keyValues([['Nominal saat ini', active ? rupiah(active.amount) : '—'], ['Berlaku sejak', active ? dateTime(active.effective_start) : '—']]),
      { action: canWrite ? button('Ubah', { size: 'sm', icon: 'sliders', onClick: edit }) : null }),
    data.length > 1 ? card('Riwayat perubahan', h('div', { class: 'ce-list' }, data.map((row) => h('article', { class: 'ce-list-item' },
      h('div', null, h('strong', null, rupiah(row.amount)), h('small', null, dateTime(row.effective_start) + (row.effective_end ? ' – ' + dateTime(row.effective_end) : ' – sekarang'))),
      badge(row.status === 'ACTIVE' ? 'Aktif' : 'Digantikan', row.status === 'ACTIVE' ? 'success' : 'neutral'))))) : null);
}

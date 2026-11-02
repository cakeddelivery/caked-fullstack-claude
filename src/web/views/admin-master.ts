import { UNIT_GROUP } from './order-meta.js';
import type { AppContext } from '../session.js';
import { get, patch, post, put, type PageInfo } from '../ui/api.js';
import { badge, button, card, dataTable, emptyState, errorState, field, formDialog, friendlyError, keyValues, openDialog, pageHead, skeleton, toast, withBusy, type Field } from '../ui/components.js';
import { h, mount, type Child } from '../ui/dom.js';
import { dateTime, rupiah } from '../ui/format.js';
import { pageSize } from '../ui/paging.js';
import type { HubSection } from './admin-hub.js';

type Area = { id: string; code: string; name: string; status: string };
type Tariff = { id: string; area_id: string; region_name: string; tariff_type: 'LAMKOT' | 'NO_LAMKOT'; amount: number; status: string };
type Service = { id: string; code: string; name: string; service_family: string; fare_ratio: number; minimum_fare: number; same_direction_surcharge: number; status: string; commission_percent: number | null };
type Charge = { id: string; code: string; name: string; calculation: 'RATIO' | 'FIXED'; ratio_percent: number | null; minimum_amount: number; fixed_amount: number | null; threshold_amount: number | null; status: string };
type Unit = { id: string; service_family: string; name: string; sort_order: number; status: string };
type SizeTier = { id: string; kind: 'DIMENSION' | 'WEIGHT'; min_value: number; max_value: number; amount: number; status: string };
type QuantityTier = { id: string; service_code: string; unit: string | null; min_qty: number; max_qty: number | null; ratio_percent: number; kind: 'ORDER' | 'ITEM'; amount_per_item: number; status: string };
const FAMILY_LABEL: Record<string, string> = { FOOD: 'Food', SHOP: 'Shop', DELIVERY: 'Send', BIKE: 'Bike', CAR: 'Car' };
type Settings = {
  operating_hours: { opens_at: string; closes_at: string; night_starts_at: string; night_ends_at: string } | null;
  geofence: { name: string; latitude: number; longitude: number; radius_m: number; enforced: boolean } | null;
};

const num = (value: string): number => Number(value.replace(',', '.'));
/** Every add/edit form on the Master Data hub opens as a drawer, so the list stays the main thing on the page. */
const drawerForm = (options: Parameters<typeof formDialog>[0]) => formDialog({ ...options, variant: 'drawer' });
const tariffLabel = (type: string): string => (type === 'LAMKOT' ? 'LAMKOT' : 'NO LAMKOT');

/** Tariff, service and operating-area sections of the Master Data hub (one hub, so no tab bar of its own). */
export function masterSections(app: AppContext): HubSection[] {
  const canWrite = app.identity.permissions.includes('masterdata.manage');
  const group = 'Tarif dan layanan';
  const notice = canWrite ? null : h('p', { class: 'ce-inline-notice' }, 'Anda dapat melihat data ini. Perubahan tarif, layanan, dan komisi hanya oleh Owner.');
  const wrap = (render: (body: HTMLElement, refresh: () => void) => Promise<void>) => async (panel: HTMLElement, refresh: () => void) => { const body = h('div', { class: 'ce-stack' }); await render(body, refresh); mount(panel, notice ? notice.cloneNode(true) as HTMLElement : null, body); };
  return [
    { id: 'ongkir', label: 'Ongkir per wilayah', group, icon: 'route', render: wrap((body) => renderTariffs(body, canWrite)) },
    { id: 'layanan', label: 'Layanan dan komisi', group, icon: 'package', render: wrap((body) => renderServices(body, canWrite)) },
    { id: 'biaya', label: 'Biaya tambahan', group, icon: 'sliders', render: wrap((body) => renderCharges(body, canWrite)) },
    { id: 'satuan', label: 'Satuan dan tarif jumlah', group, icon: 'file', render: wrap((body) => renderUnitsAndTiers(body, canWrite)) },
    { id: 'operasional', label: 'Jam dan geofence', group: 'Operasional', icon: 'gauge', render: wrap((body) => renderAreaSettings(body, canWrite)) },
    { id: 'area', label: 'Area', group: 'Operasional', icon: 'pin', render: wrap((body, refresh) => renderAreas(body, canWrite, refresh)) },
    { id: 'merchant', label: 'Biaya Merchant', group: 'Operasional', icon: 'shop', render: wrap((body) => renderMerchantFee(body, canWrite)) },
  ];
}

// ---- Ongkir ---------------------------------------------------------------------------------

async function renderTariffs(host: HTMLElement, canWrite: boolean): Promise<void> {
  const areas = (await get<Area[]>('admin/areas')).data.filter((area) => area.status === 'ACTIVE');
  let cursor: string | null = null;
  let status: 'ACTIVE' | 'INACTIVE' = 'ACTIVE';
  const search = field({ name: 'q', label: 'Cari region', type: 'search', placeholder: 'Ketik kata kunci…' });
  let rows: Tariff[] = [];
  const list = h('div', { class: 'ce-stack' });
  const more = button('Muat berikutnya', { onClick: (_event, target) => { void withBusy(target, () => load(true)); } });
  more.hidden = true;
  const statusTabs = h('div', { class: 'ce-tabs ce-seg', role: 'group', 'aria-label': 'Status tarif' });
  const drawStatus = () => mount(statusTabs, (['ACTIVE', 'INACTIVE'] as const).map((value) => h('button', { type: 'button', class: 'ce-tab', 'aria-pressed': String(status === value), onClick: () => { status = value; drawStatus(); void load(false); } }, value === 'ACTIVE' ? 'Aktif' : 'Nonaktif')));
  let timer = 0;
  search.input.addEventListener('input', () => { window.clearTimeout(timer); timer = window.setTimeout(() => { void load(false); }, 300); });

  function editTariff(row: Tariff): void {
    const amount = field({ name: 'amount', label: 'Ongkir dasar (Rp)', type: 'number', min: 1, required: true, value: String(row.amount) });
    drawerForm({ title: 'Ubah tarif · ' + row.region_name, fields: [amount], submitLabel: 'Simpan', successMessage: 'Tarif diperbarui.', variant: 'drawer',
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
    drawerForm({ title: 'Tambah tarif ongkir', fields: [area, name, kind, amount], submitLabel: 'Tambah tarif', successMessage: 'Tarif ditambahkan.', variant: 'drawer',
      onSubmit: async () => { await post('admin/setup-charges', { area_id: area.value(), region_name: name.value(), tariff_type: kind.value(), amount: Number(amount.value()) }, { idempotent: true }); await load(false); } });
  }

  async function load(append: boolean): Promise<void> {
    if (!append) { rows = []; mount(list, skeleton(3)); }
    try {
      const params = new URLSearchParams({ limit: String(pageSize(20)), status });
      if (search.value()) params.set('q', search.value());
      if (append && cursor) params.set('cursor', cursor);
      const { data, page } = await get<Tariff[]>('admin/setup-charges?' + params.toString());
      rows = append ? rows.concat(data) : data;
      if (!rows.length) {
        mount(list, emptyState('route', 'Belum ada tarif', status === 'ACTIVE' ? 'Tambahkan tarif ongkir per region agar driver dapat membuat order.' : 'Tidak ada tarif nonaktif.',
          canWrite && status === 'ACTIVE' ? button('Tambah tarif', { variant: 'primary', size: 'sm', icon: 'plus', onClick: addTariff }) : undefined));
      } else {
        const columns = [{ label: 'Wilayah', title: true }, { label: 'Tipe' }, { label: 'Ongkir dasar', num: true }, ...(canWrite ? [{ label: 'Aksi', action: true }] : [])];
        mount(list, dataTable(columns, rows.map((row) => {
          const cells: Child[] = [h('strong', null, row.region_name), badge(tariffLabel(row.tariff_type), row.tariff_type === 'LAMKOT' ? 'brand' : 'info', 'route'), rupiah(row.amount)];
          if (canWrite) {
            const toggle = button(row.status === 'ACTIVE' ? 'Nonaktifkan' : 'Aktifkan', { size: 'sm', variant: 'ghost', onClick: (_event, target) => { void toggleTariff(row, target); } });
            if (row.status === 'ACTIVE') toggle.classList.add('ce-btn-text-danger');
            cells.push(h('div', { class: 'ce-actions' }, button('Ubah', { size: 'sm', onClick: () => editTariff(row) }), toggle));
          }
          return cells;
        })));
      }
      const info: PageInfo | null = page;
      cursor = info?.next_cursor ?? null;
      more.hidden = !info?.has_more || !cursor;
    } catch (error) { mount(list, errorState(error instanceof Error ? error.message : 'Data tidak dapat dimuat.', () => { void load(false); })); }
  }

  mount(host,
    pageHead('Ongkir per wilayah', 'Tarif dasar pengiriman tiap desa atau kelurahan.', canWrite ? button('Tambah tarif', { variant: 'primary', icon: 'plus', onClick: addTariff }) : null),
    h('div', { class: 'ce-toolbar' }, statusTabs, h('div', { class: 'ce-toolbar-search' }, search.root)),
    list, more);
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
    const percent = field({ name: 'percent', label: 'Komisi driver (%)', type: 'number', required: true, min: 0, max: 100, hint: 'Berlaku untuk order baru. Perubahan dicatat sebagai versi baru; order lama tidak berubah.', value: String(row.commission_percent ?? 15) });
    const state = field({ name: 'status', label: 'Status', options: [{ value: 'ACTIVE', label: 'Aktif' }, { value: 'INACTIVE', label: 'Nonaktif' }], value: row.status });
    drawerForm({ title: 'Ubah · ' + row.name, fields: [name, ratio, minimum, surcharge, percent, state], submitLabel: 'Simpan', successMessage: 'Layanan diperbarui.', variant: 'drawer',
      onSubmit: async () => {
        await patch('admin/service-types/' + row.id, { name: name.value(), fare_ratio: num(ratio.value()), minimum_fare: Number(minimum.value()), same_direction_surcharge: Number(surcharge.value()), status: state.value() });
        if (num(percent.value()) !== (row.commission_percent ?? 15)) await put('admin/service-types/' + row.id + '/commission', { percent: num(percent.value()) });
        reload();
      } });
  }

  mount(host, data.length
    ? dataTable([{ label: 'Layanan', title: true }, { label: 'Status' }, { label: 'Pengali tarif', num: true }, { label: 'Ongkir minimum', num: true }, { label: 'Tambahan SEJALAN', num: true }, { label: 'Komisi driver', num: true }, ...(canWrite ? [{ label: 'Aksi', action: true }] : [])],
      data.map((row) => [
        h('strong', null, row.name),
        badge(row.status === 'ACTIVE' ? 'Aktif' : 'Nonaktif', row.status === 'ACTIVE' ? 'success' : 'neutral'),
        '× ' + row.fare_ratio,
        rupiah(row.minimum_fare),
        rupiah(row.same_direction_surcharge),
        row.commission_percent === null ? '—' : row.commission_percent + '%',
        ...(canWrite ? [button('Ubah', { size: 'sm', onClick: () => edit(row) })] : []),
      ]))
    : emptyState('package', 'Belum ada layanan', 'Layanan dibuat oleh sistem saat pertama kali dijalankan.'));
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
    drawerForm({ title: 'Ubah · ' + row.name, fields: [...fields, state], submitLabel: 'Simpan', successMessage: 'Biaya tambahan diperbarui.', variant: 'drawer', onSubmit: async () => {
      const body: Record<string, unknown> = { status: state.value() };
      for (const item of fields) body[item.name] = num(item.value());
      await patch('admin/additional-charges/' + row.code, body);
      reload();
    } });
  }

  mount(host, data.length
    ? dataTable([{ label: 'Biaya', title: true }, { label: 'Perhitungan' }, { label: 'Status' }, ...(canWrite ? [{ label: 'Aksi', action: true }] : [])],
      data.map((row) => [
        h('strong', null, row.name),
        describe(row),
        badge(row.status === 'ACTIVE' ? 'Aktif' : 'Nonaktif', row.status === 'ACTIVE' ? 'success' : 'neutral'),
        ...(canWrite ? [button('Ubah', { size: 'sm', onClick: () => edit(row) })] : []),
      ]))
    : emptyState('sliders', 'Belum ada biaya tambahan', 'Biaya tambahan dibuat oleh sistem saat pertama kali dijalankan.'));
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
    drawerForm({ title: 'Tambah satuan', fields: [family, name, sortOrder], submitLabel: 'Tambah', successMessage: 'Satuan ditambahkan.',
      onSubmit: async () => { await post('admin/master/units', { service_family: family.value(), name: name.value(), sort_order: Number(sortOrder.value()) || 0 }, { idempotent: true }); reload(); } });
  }
  function editUnit(row: Unit): void {
    const name = field({ name: 'name', label: 'Nama satuan', required: true, maxlength: 40, value: row.name, capitalize: true });
    const sortOrder = field({ name: 'sort_order', label: 'Urutan tampil', type: 'number', min: 0, value: String(row.sort_order) });
    const status = field({ name: 'status', label: 'Status', options: [{ value: 'ACTIVE', label: 'Aktif' }, { value: 'INACTIVE', label: 'Nonaktif' }], value: row.status });
    drawerForm({ title: 'Ubah satuan · ' + row.name, fields: [name, sortOrder, status], submitLabel: 'Simpan', successMessage: 'Satuan diperbarui.',
      onSubmit: async () => { await patch('admin/master/units/' + row.id, { name: name.value(), sort_order: Number(sortOrder.value()) || 0, status: status.value() }); reload(); } });
  }
  // Satuan (Owner, 6 Okt 2026): a tier belongs to one satuan of the service, or to every satuan when left as "Semua satuan".
  const UNIT_ALL = 'ALL';
  const orderTiers = tiers.filter((row) => row.kind !== 'ITEM');
  const familyOfService = (code: string): string | null => UNIT_GROUP[code] ?? null;
  const unitOptions = (family: string | null) => [{ value: UNIT_ALL, label: 'Semua satuan' }, ...units.filter((item) => !family || item.service_family === family).map((item) => ({ value: item.name, label: item.name }))];
  // Layanan first as buttons, then Satuan listing only that service's satuan (Owner, 2 Nov 2026).
  function addTier(preset: Unit | null = null): void {
    const family = preset?.service_family ?? null;
    const serviceChoices = services.filter((item) => !family || familyOfService(item.code) === family);
    const service = field({ name: 'service_code', label: 'Layanan', required: true, buttons: true, options: serviceChoices.map((item) => ({ value: item.code, label: item.name })), value: serviceChoices[0]?.code ?? '' });
    const unit = field({ name: 'unit', label: 'Satuan', required: true, options: unitOptions(familyOfService(service.value())), value: preset?.name ?? UNIT_ALL });
    const fillUnits = (): void => {
      const select = unit.input as HTMLSelectElement;
      const keep = select.value;
      const options = unitOptions(familyOfService(service.value()));
      select.replaceChildren(...options.map((option) => h('option', { value: option.value }, option.label)));
      select.value = options.some((option) => option.value === keep) ? keep : UNIT_ALL;
    };
    service.input.addEventListener('change', fillUnits);
    const minQty = field({ name: 'min_qty', label: 'Qty dari', type: 'number', required: true, min: 0, value: '1' });
    const maxQty = field({ name: 'max_qty', label: 'Qty sampai (kosongkan jika tak terbatas)', type: 'number', min: 0 });
    const ratio = field({ name: 'ratio_percent', label: 'Rasio (%) dari ongkir', type: 'number', required: true, min: 0, value: '0', hint: 'Ongkir dibulatkan ke atas kelipatan Rp1.000 dulu, baru dikalikan rasio ini.' });
    drawerForm({ title: 'Tambah tingkatan qty', fields: [service, unit, minQty, maxQty, ratio], submitLabel: 'Tambah', successMessage: 'Tingkatan ditambahkan.',
      onSubmit: async () => { await post('admin/master/quantity-tiers', { service_code: service.value(), unit: unit.value() === UNIT_ALL ? null : unit.value(), min_qty: Number(minQty.value()), max_qty: maxQty.value() ? Number(maxQty.value()) : null, ratio_percent: num(ratio.value()) }, { idempotent: true }); reload(); } });
  }
  function editTier(row: QuantityTier): void {
    const unit = field({ name: 'unit', label: 'Satuan', required: true, options: unitOptions(familyOfService(row.service_code)), value: row.unit ?? UNIT_ALL });
    const minQty = field({ name: 'min_qty', label: 'Qty dari', type: 'number', required: true, min: 0, value: String(row.min_qty) });
    const maxQty = field({ name: 'max_qty', label: 'Qty sampai (kosongkan jika tak terbatas)', type: 'number', min: 0, value: row.max_qty === null ? '' : String(row.max_qty) });
    const ratio = field({ name: 'ratio_percent', label: 'Rasio (%) dari ongkir', type: 'number', required: true, min: 0, value: String(row.ratio_percent) });
    const status = field({ name: 'status', label: 'Status', options: [{ value: 'ACTIVE', label: 'Aktif' }, { value: 'INACTIVE', label: 'Nonaktif' }], value: row.status });
    drawerForm({ title: 'Ubah tingkatan · ' + serviceName(row.service_code), fields: [unit, minQty, maxQty, ratio, status], submitLabel: 'Simpan', successMessage: 'Tingkatan diperbarui.',
      onSubmit: async () => { await patch('admin/master/quantity-tiers/' + row.id, { unit: unit.value() === UNIT_ALL ? null : unit.value(), min_qty: Number(minQty.value()), max_qty: maxQty.value() ? Number(maxQty.value()) : null, ratio_percent: num(ratio.value()), status: status.value() }); reload(); } });
  }
  // Biaya jumlah item (Owner, 21 Okt 2026): Rp per item mulai item ke-N; contoh mulai item ke-6 Rp1.000, 8 item = 3 x Rp1.000 = Rp3.000.
  function addItemTier(): void {
    const service = field({ name: 'service_code', label: 'Layanan', required: true, options: services.map((item) => ({ value: item.code, label: item.name })), value: services.find((item) => item.code === 'ED_SHOP')?.code ?? '' });
    const minQty = field({ name: 'min_qty', label: 'Mulai dikenai charge di item ke-', type: 'number', required: true, min: 1, value: '6', hint: 'Contoh 6: item 1–5 gratis, item ke-6 dan seterusnya kena charge.' });
    const amount = field({ name: 'amount_per_item', label: 'Charge per item (Rp)', type: 'number', required: true, min: 1, value: '1000' });
    drawerForm({ title: 'Tambah biaya jumlah item', fields: [service, minQty, amount], submitLabel: 'Tambah', successMessage: 'Biaya jumlah item ditambahkan.',
      onSubmit: async () => { await post('admin/master/quantity-tiers', { kind: 'ITEM', service_code: service.value(), unit: null, min_qty: Number(minQty.value()), max_qty: null, ratio_percent: 0, amount_per_item: Number(amount.value()) }, { idempotent: true }); reload(); } });
  }
  function editItemTier(row: QuantityTier): void {
    const minQty = field({ name: 'min_qty', label: 'Mulai dikenai charge di item ke-', type: 'number', required: true, min: 1, value: String(row.min_qty) });
    const amount = field({ name: 'amount_per_item', label: 'Charge per item (Rp)', type: 'number', required: true, min: 1, value: String(row.amount_per_item) });
    const status = field({ name: 'status', label: 'Status', options: [{ value: 'ACTIVE', label: 'Aktif' }, { value: 'INACTIVE', label: 'Nonaktif' }], value: row.status });
    drawerForm({ title: 'Ubah biaya jumlah item · ' + serviceName(row.service_code), fields: [minQty, amount, status], submitLabel: 'Simpan', successMessage: 'Biaya jumlah item diperbarui.',
      onSubmit: async () => { await patch('admin/master/quantity-tiers/' + row.id, { min_qty: Number(minQty.value()), amount_per_item: Number(amount.value()), status: status.value() }); reload(); } });
  }
  /** Detail on a satuan row: the quantity tiers of that satuan for every service of its family. */
  function openUnitDetail(unitRow: Unit): void {
    const rows = orderTiers.filter((item) => item.unit === unitRow.name && familyOfService(item.service_code) === unitRow.service_family);
    const table = rows.length
      ? dataTable([{ label: 'Layanan', title: true }, { label: 'Qty', num: true }, { label: 'Rasio', num: true }, { label: 'Status' }, ...writeColumn],
        rows.map((row) => [serviceName(row.service_code), row.min_qty + '–' + (row.max_qty ?? '∞'), row.ratio_percent + '%',
          badge(row.status === 'ACTIVE' ? 'Aktif' : 'Nonaktif', row.status === 'ACTIVE' ? 'success' : 'neutral'),
          ...(canWrite ? [button('Ubah', { size: 'sm', onClick: () => editTier(row) })] : [])]))
      : h('p', { class: 'ce-muted' }, 'Belum ada tingkatan qty untuk satuan ini.');
    openDialog({ title: 'Tarif · ' + unitRow.name + ' (' + (FAMILY_LABEL[unitRow.service_family] ?? unitRow.service_family) + ')', variant: 'sheet',
      body: [h('p', { class: 'ce-muted' }, 'Biaya tambahan = rasio × ongkir, dibulatkan ke atas kelipatan Rp1.000, berdasarkan jumlah order (qty) untuk satuan ini.'), table],
      footer: canWrite ? button('Tambah tingkatan', { variant: 'primary', icon: 'plus', full: true, onClick: () => addTier(unitRow) }) : null });
  }

  const SIZE_KIND_LABEL = { DIMENSION: 'Dimensi (P × L × T ÷ 6000, dalam kg volumetrik)', WEIGHT: 'Berat aktual (kg)' } as const;
  function addSizeTier(): void {
    const kind = field({ name: 'kind', label: 'Jenis', required: true, buttons: true, options: [{ value: 'DIMENSION', label: 'Dimensi' }, { value: 'WEIGHT', label: 'Berat' }], value: 'DIMENSION' });
    const min = field({ name: 'min_value', label: 'Dari (kg, termasuk)', type: 'number', required: true, min: 0, value: '10' });
    const max = field({ name: 'max_value', label: 'Sampai (kg, tidak termasuk)', type: 'number', required: true, min: 0, value: '20', hint: 'Tingkatan tertinggi juga menerima nilai persis di batas atasnya; di atas itu order Ed Send ditolak.' });
    const amount = field({ name: 'amount', label: 'Charge (Rp)', type: 'number', required: true, min: 0, value: '5000' });
    drawerForm({ title: 'Tambah tingkatan validasi barang', fields: [kind, min, max, amount], submitLabel: 'Tambah', successMessage: 'Tingkatan ditambahkan.',
      onSubmit: async () => { await post('admin/master/item-size-tiers', { kind: kind.value(), min_value: num(min.value()), max_value: num(max.value()), amount: Number(amount.value()) }, { idempotent: true }); reload(); } });
  }
  function editSizeTier(row: SizeTier): void {
    const min = field({ name: 'min_value', label: 'Dari (kg, termasuk)', type: 'number', required: true, min: 0, value: String(row.min_value) });
    const max = field({ name: 'max_value', label: 'Sampai (kg, tidak termasuk)', type: 'number', required: true, min: 0, value: String(row.max_value) });
    const amount = field({ name: 'amount', label: 'Charge (Rp)', type: 'number', required: true, min: 0, value: String(row.amount) });
    const status = field({ name: 'status', label: 'Status', options: [{ value: 'ACTIVE', label: 'Aktif' }, { value: 'INACTIVE', label: 'Nonaktif' }], value: row.status });
    drawerForm({ title: 'Ubah tingkatan · ' + (row.kind === 'DIMENSION' ? 'Dimensi' : 'Berat'), fields: [min, max, amount, status], submitLabel: 'Simpan', successMessage: 'Tingkatan diperbarui.',
      onSubmit: async () => { await patch('admin/master/item-size-tiers/' + row.id, { min_value: num(min.value()), max_value: num(max.value()), amount: Number(amount.value()), status: status.value() }); reload(); } });
  }

  const itemTiers = tiers.filter((row) => row.kind === 'ITEM');
  const writeColumn = canWrite ? [{ label: 'Aksi', action: true }] : [];
  const addButton = (label: string, onClick: () => void) => (canWrite ? button(label, { variant: 'primary', size: 'sm', icon: 'plus', onClick }) : null);

  mount(host, h('div', { class: 'ce-stack' },
    card('Satuan dan tarif jumlah order', h('div', { class: 'ce-stack' },
      h('p', { class: 'ce-muted' }, 'Tiap satuan punya tarif jumlah order sendiri. Buka Detail untuk mengatur tingkatan qty satuan itu.'),
      dataTable([{ label: 'Keluarga', title: true }, { label: 'Satuan' }, { label: 'Urutan', num: true }, { label: 'Status' }, { label: 'Aksi', action: true }],
        units.map((row) => [
          FAMILY_LABEL[row.service_family] ?? row.service_family,
          h('strong', null, row.name),
          String(row.sort_order),
          badge(row.status === 'ACTIVE' ? 'Aktif' : 'Nonaktif', row.status === 'ACTIVE' ? 'success' : 'neutral'),
          h('div', { class: 'ce-actions' }, ...(canWrite ? [button('Ubah', { size: 'sm', onClick: () => editUnit(row) })] : []), button('Detail', { size: 'sm', icon: 'eye', onClick: () => openUnitDetail(row) })),
        ]))), { action: addButton('Tambah satuan', addUnit) }),
    // Every quantity tier in one list, with its satuan, so a tier for one satuan shows up right after it is added (Owner, 2 Nov 2026).
    card('Tingkatan jumlah order', h('div', { class: 'ce-stack' },
      h('p', { class: 'ce-muted' }, 'Tingkatan "Semua satuan" dipakai bila satuan tidak punya tingkatan sendiri.'),
      orderTiers.length
        ? dataTable([{ label: 'Layanan', title: true }, { label: 'Satuan' }, { label: 'Qty', num: true }, { label: 'Rasio', num: true }, { label: 'Status' }, ...writeColumn],
          [...orderTiers].sort((a, b) => serviceName(a.service_code).localeCompare(serviceName(b.service_code)) || (a.unit ?? '').localeCompare(b.unit ?? '') || a.min_qty - b.min_qty).map((row) => [
            serviceName(row.service_code),
            row.unit ?? 'Semua satuan',
            row.min_qty + '–' + (row.max_qty ?? '∞'),
            row.ratio_percent + '%',
            badge(row.status === 'ACTIVE' ? 'Aktif' : 'Nonaktif', row.status === 'ACTIVE' ? 'success' : 'neutral'),
            ...(canWrite ? [button('Ubah', { size: 'sm', onClick: () => editTier(row) })] : []),
          ]))
        : h('p', { class: 'ce-muted' }, services.length ? 'Belum ada tingkatan qty.' : 'Belum ada layanan.')), { action: addButton('Tambah tingkatan', () => addTier(null)) }),
    card('Biaya jumlah item (Ed Shop)', h('div', { class: 'ce-stack' },
      h('p', { class: 'ce-muted' }, 'Jumlah item = jumlah jenis produk yang dibeli (beras, telur, tepung = 3). Mulai item ke-N tiap item dikenai charge tetap, mis. mulai item ke-6 Rp1.000: 8 item = Rp3.000.'),
      itemTiers.length
        ? dataTable([{ label: 'Layanan', title: true }, { label: 'Mulai item ke-', num: true }, { label: 'Per item', num: true }, { label: 'Status' }, ...writeColumn],
          itemTiers.map((row) => [
            serviceName(row.service_code),
            String(row.min_qty),
            rupiah(row.amount_per_item),
            badge(row.status === 'ACTIVE' ? 'Aktif' : 'Nonaktif', row.status === 'ACTIVE' ? 'success' : 'neutral'),
            ...(canWrite ? [button('Ubah', { size: 'sm', onClick: () => editItemTier(row) })] : []),
          ]))
        : h('p', { class: 'ce-muted' }, 'Belum ada aturan biaya jumlah item.')), { action: addButton('Tambah aturan', addItemTier) }),
    card('Validasi barang Ed Send (dimensi dan berat)', h('div', { class: 'ce-stack' },
      h('p', { class: 'ce-muted' }, 'Driver mengisi panjang, lebar, tinggi, dan berat di "Validasi Barang". Charge diambil dari tingkatan di bawah; bila dimensi dan berat sama-sama kena, yang terbesar berlaku. Nilai di atas batas tertinggi ditolak.'),
      sizeTiers.length
        ? dataTable([{ label: 'Jenis', title: true }, { label: 'Dari–sampai (kg)' }, { label: 'Charge', num: true }, { label: 'Status' }, ...writeColumn],
          sizeTiers.map((row) => [
            SIZE_KIND_LABEL[row.kind],
            row.min_value + '–' + row.max_value,
            rupiah(row.amount),
            badge(row.status === 'ACTIVE' ? 'Aktif' : 'Nonaktif', row.status === 'ACTIVE' ? 'success' : 'neutral'),
            ...(canWrite ? [button('Ubah', { size: 'sm', onClick: () => editSizeTier(row) })] : []),
          ]))
        : h('p', { class: 'ce-muted' }, 'Belum ada tingkatan: tidak ada charge dan tidak ada batas.')), { action: addButton('Tambah tingkatan', addSizeTier) })));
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
        (error) => toast(friendlyError(error), 'error'));
    } });
    const saveFence = button('Simpan geofence', { variant: 'primary', icon: 'pin', onClick: (_event, target) => {
      void withBusy(target, async () => { await put('admin/areas/' + areaId + '/geofence', { name: name.value(), latitude: num(lat.value()), longitude: num(lng.value()), radius_m: Number(radius.value()), enforced: enforce.value() === 'true' }); toast('Geofence disimpan.', 'success'); },
        (error) => toast(friendlyError(error), 'error'));
    } });

    mount(panel,
      card('Jam operasional', h('div', { class: 'ce-form' }, h('div', { class: 'ce-form-row' }, opens.root, closes.root), h('div', { class: 'ce-form-row' }, nightStart.root, nightEnd.root), canWrite ? saveHours : null),
        { className: 'ce-settings', footer: h('small', null, 'Jam malam dipakai sebagai saran otomatis untuk charge malam pada order.') }),
      card('Geofence absensi', h('div', { class: 'ce-form' }, name.root, h('div', { class: 'ce-form-row' }, lat.root, lng.root), h('div', { class: 'ce-form-row' }, radius.root, enforce.root), canWrite ? saveFence : null),
        { className: 'ce-settings', footer: h('small', null, 'Titik pusat dan radius tempat driver boleh absen. Kosongkan penegakan bila hanya ingin memantau.') }));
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
    drawerForm({ title: 'Tambah area', fields: [code, name], submitLabel: 'Tambah area', successMessage: 'Area ditambahkan.', onSubmit: async () => { await post('admin/areas', { code: code.value(), name: name.value() }, { idempotent: true }); reload(); } });
  }
  function rename(row: Area): void {
    const name = field({ name: 'name', label: 'Nama area', required: true, maxlength: 80, value: row.name, capitalize: true });
    drawerForm({ title: 'Ubah area · ' + row.code, fields: [name], submitLabel: 'Simpan', successMessage: 'Area diperbarui.', onSubmit: async () => { await patch('admin/areas/' + row.id, { name: name.value() }); reload(); } });
  }
  async function toggle(row: Area, target: HTMLButtonElement): Promise<void> {
    await withBusy(target, async () => { await patch('admin/areas/' + row.id, { status: row.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE' }); reload(); }, (error) => toast(error.message, 'error'));
  }
  const actions = (row: Area) => h('div', { class: 'ce-actions' }, button('Ubah', { size: 'sm', onClick: () => rename(row) }),
    button(row.status === 'ACTIVE' ? 'Nonaktifkan' : 'Aktifkan', { size: 'sm', variant: 'ghost', onClick: (_event, target) => { void toggle(row, target); } }));
  mount(host, card('Area operasional', data.length
    ? dataTable([{ label: 'Nama', title: true }, { label: 'Kode' }, { label: 'Status' }, ...(canWrite ? [{ label: 'Aksi', action: true }] : [])],
      data.map((row) => [h('strong', null, row.name), row.code, badge(row.status === 'ACTIVE' ? 'Aktif' : 'Nonaktif', row.status === 'ACTIVE' ? 'success' : 'neutral'), ...(canWrite ? [actions(row)] : [])]))
    : emptyState('pin', 'Belum ada area', 'Tambahkan area operasional pertama.'), { action: canWrite ? button('Tambah area', { variant: 'primary', size: 'sm', icon: 'plus', onClick: add }) : null }));
}

// ---- Biaya Merchant (Owner decision, 27 Sep 2026: flat Rp per transaksi Marketplace, Owner-only) ---------------

type MerchantFeeRow = { id: string; amount: number; status: string; effective_start: string; effective_end: string | null };

async function renderMerchantFee(host: HTMLElement, canWrite: boolean): Promise<void> {
  const { data } = await get<MerchantFeeRow[]>('admin/merchant-fee');
  const active = data.find((row) => row.status === 'ACTIVE');
  const reload = () => { void renderMerchantFee(host, canWrite); };

  function edit(): void {
    const amount = field({ name: 'amount', label: 'Biaya admin per transaksi (Rp)', type: 'number', required: true, min: 0, value: String(active?.amount ?? 500), hint: 'Dipotong dari pendapatan Merchant, bukan ditambahkan ke tagihan Customer. Berlaku untuk order baru; order lama tidak berubah.' });
    drawerForm({ title: 'Ubah biaya admin Merchant', fields: [amount], submitLabel: 'Simpan', successMessage: 'Biaya admin diperbarui.', onSubmit: async () => { await put('admin/merchant-fee', { amount: Number(amount.value()) }); reload(); } });
  }

  mount(host,
    card('Biaya admin per transaksi', keyValues([['Nominal saat ini', active ? rupiah(active.amount) : '—'], ['Berlaku sejak', active ? dateTime(active.effective_start) : '—']]),
      { className: 'ce-settings', action: canWrite ? button('Ubah', { size: 'sm', icon: 'sliders', onClick: edit }) : null }),
    data.length > 1 ? card('Riwayat perubahan', dataTable([{ label: 'Nominal', title: true, num: true }, { label: 'Berlaku' }, { label: 'Status' }],
      data.map((row) => [
        rupiah(row.amount),
        dateTime(row.effective_start) + (row.effective_end ? ' – ' + dateTime(row.effective_end) : ' – sekarang'),
        badge(row.status === 'ACTIVE' ? 'Aktif' : 'Digantikan', row.status === 'ACTIVE' ? 'success' : 'neutral'),
      ]))) : null);
}

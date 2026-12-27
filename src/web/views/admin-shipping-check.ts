import { UNIT_GROUP } from './order-meta.js';
import { needsDimensions } from './item-check-dialog.js';
import { suggestTariffType } from '../ui/tariff-suggest.js';
import { get, post } from '../ui/api.js';
import { attachRegionCombobox, type RegionOption } from '../ui/region-combobox.js';
import { button, card, dataTable, field, pageHead } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { rainDetector } from '../ui/rain-detector.js';
import { routeFareTrial } from '../ui/route-fare-trial.js';
import { ROUTE_LABEL } from '../ui/route-detect-trial.js';
import { placePoints, type PlacePoints } from '../ui/place-points.js';
import type { MapConfig } from '../ui/live-map.js';
import { lineLabel, rupiah } from '../ui/format.js';
import { type AppContext } from '../session.js';

type CheckLine = { kind: string; label: string; amount: number };
type CheckResult = { delivery_fee: number; additional_charge: number; total_amount: number; lines: CheckLine[]; window: { night: boolean; out_of_operation: boolean } };
type MasterUnit = { service_family: string; name: string; status: string };
type RouteName = 'SEARAH' | 'SEJALAN' | 'BEDA_ARAH';
type PlaceRow = {
  key: string; label: string; region: string; region_source: 'POINT' | 'NAMA'; tariff_type: 'LAMKOT' | 'NO_LAMKOT'; tariff: number | null; final_destination: boolean;
  route: RouteName | null; suggested_route: RouteName | null; offset_m: number | null; angle_deg: number | null; basis: string | null; amount: number; note: string; needs_review: boolean; reasons: string[];
};
type Analysis = {
  tariff_type: 'LAMKOT' | 'NO_LAMKOT'; origin: { region: string; tariff_type: string }; destination_region: string; base_region: string | null;
  final_destination: { key: string; region: string; tariff: number | null } | null; extra_stops: number; extra_stop_amount: number;
  places: PlaceRow[]; geometry: [number, number][] | null; leg: { distance_km: number; duration_minutes: number } | null;
  zero?: 'AREA' | 'ASAL'; route_error?: string | null; osrm_host?: string;
  legs?: { from: string; to: string; distance_km: number; duration_minutes: number }[]; exclude_applied?: boolean | null; avoid?: string | null;
};

const SERVICES = [{ value: 'ED_FOOD', label: 'Ed Food' }, { value: 'ED_SHOP', label: 'Ed Shop' }, { value: 'ED_SEND', label: 'Ed Send' }, { value: 'ED_BIKE', label: 'Ed Bike' }, { value: 'ED_CAR', label: 'Ed Car' }];
const ROUTES = [{ value: 'BEDA_ARAH', label: 'Beda Arah' }, { value: 'SEARAH', label: 'Searah' }, { value: 'SEJALAN', label: 'Sejalan' }];
/** The satuan list follows the service's family in the master data (Food & Shop, Send, Bike & Car). */
const FAMILY_OF: Record<string, string> = UNIT_GROUP;

/**
 * Cek Ongkir for Ops Admin (Owner, 5 Okt 2026; layout 6 Okt 2026): a read-only price check. The form is on the left (desktop) and
 * the result table on the right; on phones the result sits just above the bottom navigation. The route is asked only for
 * NO LAMKOT. Nothing is saved, and payment, notes, customer, and the chat are not asked.
 */
export function renderAdminShippingCheck(host: HTMLElement, app: AppContext): void {
  let regions: RegionOption[] = [];
  let units: MasterUnit[] = [];
  const service = field({ name: 'service_code', label: 'Layanan', required: true, buttons: true, options: SERVICES, value: 'ED_FOOD' });
  const destination = field({ name: 'destination_region', label: 'Region Tujuan', required: true, maxlength: 120, placeholder: 'Ketik Lalu Pilih Dari Daftar' });
  const tariff = field({ name: 'tariff_type', label: 'Tipe Tarif', required: true, buttons: true, options: [{ value: 'LAMKOT', label: 'LAMKOT' }, { value: 'NO_LAMKOT', label: 'NO LAMKOT' }], value: 'LAMKOT' });
  const origin = field({ name: 'origin_region', label: 'Region Asal', maxlength: 120, placeholder: 'Isi Untuk Memeriksa Tipe NO LAMKOT' });
  const route = field({ name: 'route', label: 'Rute', buttons: true, options: ROUTES, value: 'BEDA_ARAH' });
  // Empty with a "0" placeholder, not a literal 0 to delete first (Owner, 7 Okt 2026: same pattern as the pickup popup).
  const itemCount = field({ name: 'item_count', label: 'Jumlah Item (Ed Shop)', type: 'number', inputmode: 'numeric', min: 0, value: '', placeholder: '0' });
  const count = field({ name: 'order_count', label: 'Jumlah Order', type: 'number', inputmode: 'numeric', min: 0, value: '', placeholder: '0' });
  // Satuan sits right of Jumlah order: the quantity tier of the chosen service and satuan is priced (Owner, 6 Okt 2026).
  const unit = field({ name: 'order_unit', label: 'Satuan', options: [{ value: 'Pcs', label: 'Pcs' }], value: 'Pcs' });
  const length = field({ name: 'length_cm', label: 'Panjang (Cm)', type: 'number', inputmode: 'decimal', min: 0, placeholder: '0' });
  const width = field({ name: 'width_cm', label: 'Lebar (Cm)', type: 'number', inputmode: 'decimal', min: 0, placeholder: '0' });
  const height = field({ name: 'height_cm', label: 'Tinggi (Cm)', type: 'number', inputmode: 'decimal', min: 0, placeholder: '0' });
  const weight = field({ name: 'weight_kg', label: 'Berat (Kg)', type: 'number', inputmode: 'decimal', min: 0, placeholder: '0' });
  // Charge hujan stays off until the admin switches it on (Cak Ed, 8 Dec 2026); the weather reading is shown as information only.
  const rain = rainDetector({ pickupRegion: () => origin.value(), destinationRegion: () => destination.value(), onChange: () => scheduleCheck(), auto: false });
  const roundTrip = field({ name: 'round_trip', label: 'Pulang-pergi (PP)', buttons: true, options: [{ value: 'no', label: 'Tidak' }, { value: 'yes', label: 'Ya' }], value: 'no' });

  // Metode penentuan ongkir (Cak Ed, 8 Des 2026): by region names or by points on the map; both can add any number of places.
  const method = field({ name: 'method', label: 'Metode Penentuan Ongkir', buttons: true, options: [{ value: 'REGION', label: 'Region' }, { value: 'POINT', label: 'Titik Koordinat' }], value: 'REGION' });
  const overrides = new Map<string, RouteName>();
  const extraRegions: { key: string; fld: ReturnType<typeof field>; node: HTMLElement }[] = [];
  const extrasHost = h('div', { class: 'ce-stack' });
  let extraCounter = 0;
  let points: PlacePoints | null = null;
  const pointsHost = h('div', { class: 'ce-stack' });
  const regionBlock = h('div', { class: 'ce-stack' });
  const resultBlock = h('div', { class: 'ce-stack ce-ship-inline', 'aria-live': 'polite' });

  attachRegionCombobox(destination, () => regions);
  attachRegionCombobox(origin, () => regions);

  const originBlock = h('div', { class: 'ce-stack' }, origin.root);
  const routeBlock = h('div', { class: 'ce-stack' }, route.root);
  // P/L/T only for Dus Karton and Besi/Pipa/Kayu, same as the driver's Validasi Barang (Cak Ed, 8 Des 2026); weight stays for every Ed Send satuan.
  const sizeRow = h('div', { class: 'ce-three' }, length.root, width.root, height.root);
  const dimensions = h('div', { class: 'ce-stack' }, sizeRow, weight.root);
  const result = resultBlock;

  /** Fills the satuan select with the units of the chosen service's family, keeping the current choice when it still exists. */
  const fillUnits = (): void => {
    const family = FAMILY_OF[service.value()] ?? 'FOOD';
    const options = units.filter((item) => item.service_family === family && item.status === 'ACTIVE').map((item) => item.name);
    const list = options.length ? options : ['Pcs'];
    const current = unit.value();
    unit.input.replaceChildren(...list.map((name) => h('option', { value: name }, name)));
    (unit.input as HTMLSelectElement).value = list.includes(current) ? current : list[0]!;
  };

  const sync = (): void => {
    const noLamkot = tariff.value() === 'NO_LAMKOT';
    routeBlock.hidden = !noLamkot;
    dimensions.hidden = service.value() !== 'ED_SEND';
    sizeRow.hidden = !needsDimensions(unit.value());
    itemCount.root.hidden = service.value() !== 'ED_SHOP';
    fillUnits();
    scheduleCheck();
  };
  unit.input.addEventListener('change', () => { sizeRow.hidden = !needsDimensions(unit.value()); });
  tariff.input.addEventListener('change', sync);
  service.input.addEventListener('change', sync);

  let timer = 0;
  let token = 0;
  function scheduleCheck(): void {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => { void runCheck(); }, 350);
  }
  const sizeOf = (): { length_cm: number; width_cm: number; height_cm: number; weight_kg: number } | undefined => service.value() === 'ED_SEND' && weight.value() && (sizeRow.hidden || (length.value() && width.value() && height.value()))
    ? { length_cm: sizeRow.hidden ? 0.1 : Number(length.value()), width_cm: sizeRow.hidden ? 0.1 : Number(width.value()), height_cm: sizeRow.hidden ? 0.1 : Number(height.value()), weight_kg: Number(weight.value()) } : undefined;
  const timingOf = (data: CheckResult): string => [data.window.night ? 'Jam Malam Berlaku' : 'Bukan Jam Malam', data.window.out_of_operation ? 'Di Luar Jam Operasional' : 'Dalam Jam Operasional'].join(', ');
  // The total is the summary line: on phones the breakdown opens on tap (Owner, 28 Okt 2026); the result sits at the bottom of Alamat Tujuan (Cak Ed, 8 Des 2026).
  const totalCard = (data: CheckResult): HTMLElement => h('details', { class: 'ce-card ce-ship-result', open: true },
    h('summary', { class: 'ce-quote-total' }, h('span', null, 'Total Tagihan Pelanggan'), h('strong', null, rupiah(data.total_amount))),
    h('div', { class: 'ce-stack ce-ship-detail' },
      dataTable([{ label: 'Komponen', title: true }, { label: 'Nominal', num: true }], data.lines.map((line) => [lineLabel(line), rupiah(line.amount)])),
      h('small', { class: 'ce-hint ce-desc-hide' }, timingOf(data) + '. Jam dihitung dari jam server (WIB). Cek ini tidak menyimpan order.')));

  /** The places table: Rute (Searah, Sejalan, Beda Arah) with its nominal for every added place; the Rute can be corrected by hand. */
  const placesTable = (analysis: Analysis, keys: string[]): HTMLElement => {
    const rows = analysis.places.map((row, index) => {
      const key = keys[index] ?? row.key;
      const rute: HTMLElement | string = row.final_destination || row.route === null ? (row.final_destination ? 'Tujuan Terakhir' : 'LAMKOT') : (() => {
        const select = h('select', { class: 'ce-select', 'aria-label': 'Rute ' + row.label }, ...(['SEARAH', 'SEJALAN', 'BEDA_ARAH'] as RouteName[]).map((value) => h('option', { value, selected: value === row.route }, ROUTE_LABEL[value]))) as HTMLSelectElement;
        select.addEventListener('change', () => { overrides.set(key, select.value as RouteName); scheduleCheck(); });
        return select;
      })();
      const detail = row.offset_m === null ? '' : ' (Simpang ' + row.offset_m.toLocaleString('id-ID') + ' m, Sudut ' + String(row.angle_deg ?? 0).replace('.', ',') + '°)';
      return [row.label + ' - ' + row.region, rute, row.final_destination ? rupiah(row.tariff ?? 0) + ' (Ongkir Utama)' : rupiah(row.amount), h('small', { class: 'ce-hint ce-ship-keep' }, row.note + detail + (row.basis === 'ESTIMASI_GARIS_LURUS' ? ', Estimasi Garis Lurus' : ''))];
    });
    const notes = analysis.places.flatMap((row) => (row.needs_review ? row.reasons.map((reason) => row.label + ': ' + reason) : []));
    return h('div', { class: 'ce-stack' },
      h('strong', null, 'Rute Tempat Tambahan'),
      h('small', { class: 'ce-hint ce-desc-hide' }, 'Tujuan terakhir otomatis region dengan ongkir tertinggi: ' + (analysis.final_destination?.region ?? '-') + '. Tiap tempat lain dinilai terhadap jalur dari titik nol ke tujuan terakhir.'),
      dataTable([{ label: 'Tempat', title: true }, { label: 'Rute' }, { label: 'Nominal', num: true }, { label: 'Keterangan' }], rows),
      ...notes.map((note) => h('small', { class: 'ce-hint ce-ship-keep' }, 'Perlu dicek HRD - ' + note)));
  };

  async function runCheck(): Promise<void> {
    const mine = ++token;
    const byPoint = method.value() === 'POINT';
    const regionExtras = extraRegions.map((item) => ({ key: item.key, region: item.fld.value().trim() }));
    const noExtras = !byPoint && regionExtras.length === 0;
    try {
      if (noExtras) {
        // One destination by region: the plain check, as before.
        const dest = destination.value().trim();
        if (dest.length < 2) { mount(result, h('p', { class: 'ce-muted ce-keep' }, 'Isi Region Tujuan Untuk Melihat Ongkir Dan Charge.')); return; }
        const noLamkot = tariff.value() === 'NO_LAMKOT';
        if (noLamkot && origin.value().trim().length < 2) { mount(result, h('p', { class: 'ce-muted ce-keep' }, 'Isi Region Asal Untuk Tarif NO LAMKOT.')); return; }
        const dims = sizeOf();
        const { data } = await post<CheckResult>('admin/shipping-check', {
          service_code: service.value(), tariff_type: tariff.value(), destination_region: dest,
          ...(noLamkot ? { route: route.value() } : {}), ...(origin.value().trim() ? { origin_region: origin.value().trim() } : {}),
          order_count: Number(count.value()) || 0, item_count: service.value() === 'ED_SHOP' ? Number(itemCount.value()) || 0 : 0, order_unit: unit.value(), rain: rain.on(), round_trip: roundTrip.value() === 'yes',
          ...(dims ? { item_check: dims } : {}),
        });
        if (mine !== token) return;
        mount(result, totalCard(data));
        return;
      }
      // Several places or a point on the map: regions and Rute come from the analysis, then the price from the plain check.
      let places: { origin: Record<string, unknown>; destination: Record<string, unknown>; extras: Record<string, unknown>[] };
      let keys: string[];
      if (byPoint) {
        const at = points;
        const o = at?.origin(); const d = at?.destination();
        if (!at || !o || !d) { mount(result, h('p', { class: 'ce-muted ce-keep' }, 'Pilih Titik Nol Dan Tujuan Di Peta Untuk Melihat Ongkir.')); return; }
        const extraPoints = at.extras();
        if (extraPoints.some((item) => !item.point)) { mount(result, h('p', { class: 'ce-muted ce-keep' }, 'Ada Tempat Tambahan Yang Belum Dipilih Di Peta.')); return; }
        keys = extraPoints.map((item) => item.key);
        places = { origin: { ...o }, destination: { ...d }, extras: extraPoints.map((item) => ({ ...item.point!, ...(overrides.has(item.key) ? { route: overrides.get(item.key) } : {}) })) };
      } else {
        const dest = destination.value().trim(); const from = origin.value().trim();
        if (dest.length < 2 || from.length < 2) { mount(result, h('p', { class: 'ce-muted ce-keep' }, 'Isi Region Asal Dan Region Tujuan Untuk Menghitung Tempat Tambahan.')); return; }
        if (regionExtras.some((item) => item.region.length < 2)) { mount(result, h('p', { class: 'ce-muted ce-keep' }, 'Ada Tempat Tambahan Yang Regionnya Belum Diisi.')); return; }
        keys = regionExtras.map((item) => item.key);
        places = { origin: { region_name: from }, destination: { region_name: dest }, extras: regionExtras.map((item) => ({ region_name: item.region, ...(overrides.has(item.key) ? { route: overrides.get(item.key) } : {}) })) };
      }
      const { data: analysis } = await post<Analysis>('admin/route-places/analyze', { service_code: service.value(), ...places });
      if (mine !== token) return;
      if (byPoint) {
        points?.drawRoute(analysis.geometry);
        // The derived regions feed the weather check (refreshed only when they changed, so the check cannot loop).
        const changed = origin.input.value !== analysis.origin.region || destination.input.value !== analysis.destination_region;
        origin.input.value = analysis.origin.region; destination.input.value = analysis.destination_region;
        if (changed) rain.refresh();
      }
      routeBlock.hidden = analysis.tariff_type !== 'NO_LAMKOT';
      const dims = sizeOf();
      const { data } = await post<CheckResult>('admin/shipping-check', {
        service_code: service.value(), tariff_type: analysis.tariff_type, destination_region: analysis.destination_region, origin_region: analysis.origin.region,
        ...(analysis.tariff_type === 'NO_LAMKOT' ? { route: route.value() } : {}),
        ...(analysis.base_region ? { base_region: analysis.base_region } : {}), extra_stops: analysis.extra_stops, extra_stop_amount: analysis.extra_stop_amount,
        order_count: Number(count.value()) || 0, item_count: service.value() === 'ED_SHOP' ? Number(itemCount.value()) || 0 : 0, order_unit: unit.value(), rain: rain.on(), round_trip: roundTrip.value() === 'yes',
        ...(dims ? { item_check: dims } : {}),
      });
      if (mine !== token) return;
      mount(result, h('div', { class: 'ce-stack' }, totalCard(data), placesTable(analysis, keys),
        ...(analysis.route_error ? [h('small', { class: 'ce-hint-danger ce-ship-keep' }, 'Garis rute belum muncul: ' + analysis.route_error)] : []),
        ...(analysis.zero === 'AREA' ? [h('small', { class: 'ce-hint ce-desc-hide' }, 'Rute dinilai dari titik nol area, bukan dari alamat asal.')] : []),
        ...(analysis.leg ? [h('small', { class: 'ce-hint' }, 'Jalur lewat semua tempat: ' + analysis.leg.distance_km.toLocaleString('id-ID') + ' Km, sekitar ' + analysis.leg.duration_minutes.toLocaleString('id-ID') + ' Menit (hanya perkiraan).')] : []),
        ...((analysis.legs ?? []).map((item) => h('small', { class: 'ce-hint' }, item.from + ' ke ' + item.to + ': ' + item.distance_km.toLocaleString('id-ID') + ' Km, ' + item.duration_minutes.toLocaleString('id-ID') + ' Menit'))),
        ...(analysis.avoid ? [h('small', { class: 'ce-hint ce-ship-keep' }, analysis.exclude_applied ? 'Rute motor tidak lewat jalan tol.' : 'Peringatan: server rute' + (analysis.osrm_host ? ' (' + analysis.osrm_host + ')' : '') + ' belum bisa menghindari jalan tol, jalur bisa lewat tol. Pastikan Alamat Server Motor di Pengaturan Tarif Rute berisi server motor sendiri, bukan server umum.')] : [])));
    } catch (error) {
      if (mine !== token) return;
      mount(result, h('div', { class: 'ce-quote-error' }, error instanceof Error ? error.message : 'Ongkir Belum Dapat Dihitung.'));
    }
  }

  // Tipe follows the master data of both regions (Owner, 21 Okt 2026); the admin can still pick it by hand afterwards.
  const suggest = (): void => {
    const next = suggestTariffType(regions, origin.value(), destination.value());
    if (!next || next === tariff.value()) return;
    tariff.input.value = next;
    tariff.input.dispatchEvent(new Event('change', { bubbles: true }));
  };
  destination.input.addEventListener('input', suggest);
  origin.input.addEventListener('input', suggest);
  rain.root.addEventListener('change', scheduleCheck);
  for (const item of [destination, origin]) { item.input.addEventListener('input', () => rain.refresh()); item.input.addEventListener('change', () => rain.refresh()); }

  for (const item of [destination, origin, route, count, itemCount, unit, length, width, height, weight, roundTrip]) {
    item.input.addEventListener('input', scheduleCheck);
    item.input.addEventListener('change', scheduleCheck);
  }

  /** Titik Koordinat: the map loads once, the first time the method is chosen. */
  const ensurePoints = (): void => {
    if (points) return;
    void get<MapConfig | null>('public/map-config', { anonymous: true }).then(({ data }) => data, () => null).then((config) => {
      if (points) return;
      points = placePoints({ styleUrl: config?.style_url ?? null, attribution: config?.attribution ?? null });
      points.onChange(() => { for (const key of [...overrides.keys()]) if (!points?.extras().some((item) => item.key === key)) overrides.delete(key); scheduleCheck(); });
      mount(pointsHost, points.root);
      scheduleCheck();
    });
  };
  const applyMethod = (): void => {
    const byPoint = method.value() === 'POINT';
    regionBlock.hidden = byPoint;
    pointsHost.hidden = !byPoint;
    overrides.clear();
    if (byPoint) ensurePoints();
    refreshVisibility();
    scheduleCheck();
  };
  /** The tariff type is only asked for a single destination by region; with places or points the analysis derives it. */
  function refreshVisibility(): void {
    const plain = method.value() === 'REGION' && extraRegions.length === 0;
    tariff.root.hidden = !plain;
    if (plain) sync();
  }
  const renderExtras = (): void => {
    extraRegions.forEach((item, index) => { const label = item.fld.root.querySelector('label'); if (label) label.textContent = 'Region Tempat ' + String(index + 1); });
    extrasHost.replaceChildren(...extraRegions.map((item) => item.node));
  };
  const addExtraRegion = (): void => {
    extraCounter += 1;
    const key = 'X' + String(extraCounter);
    const fld = field({ name: 'extra_' + key, label: 'Region Tempat', maxlength: 120, placeholder: 'Ketik Lalu Pilih Dari Daftar', capitalize: true });
    attachRegionCombobox(fld, () => regions);
    fld.input.addEventListener('input', scheduleCheck); fld.input.addEventListener('change', scheduleCheck);
    const node = h('div', { class: 'ce-stack' }, fld.root, button('Hapus Tempat Ini', { size: 'sm', variant: 'ghost', onClick: () => {
      extraRegions.splice(extraRegions.findIndex((item) => item.key === key), 1); overrides.delete(key); renderExtras(); refreshVisibility(); scheduleCheck();
    } }));
    extraRegions.push({ key, fld, node });
    renderExtras(); refreshVisibility(); scheduleCheck();
  };
  method.input.addEventListener('change', applyMethod);
  const addRegionButton = button('Tambah Tempat', { icon: 'plus', variant: 'ghost', size: 'sm', onClick: () => addExtraRegion() });
  regionBlock.append(destination.root, tariff.root, originBlock, extrasHost, addRegionButton);

  const form = h('form', { class: 'ce-form', novalidate: true },
    card('Layanan', [service.root]),
    // The result sits at the bottom of this section (Cak Ed, 8 Des 2026).
    card('Alamat Tujuan', [method.root, regionBlock, pointsHost, routeBlock, resultBlock]),
    card('Detail Barang & Charge Khusus', h('div', { class: 'ce-stack ce-ship-grid' }, h('div', { class: 'ce-two' }, count.root, unit.root), itemCount.root, dimensions, rain.root, roundTrip.root)),
  );
  routeBlock.hidden = true;
  pointsHost.hidden = true;
  dimensions.hidden = true;
  itemCount.root.hidden = true;

  // The older per-km experiment stays below, folded; its map only starts when it is opened.
  const experiment = h('details', { class: 'ce-stack' }, h('summary', null, 'Percobaan Ongkir Per Km (OSRM)'));
  experiment.addEventListener('toggle', () => {
    if ((experiment as HTMLDetailsElement).open && experiment.childElementCount === 1) experiment.append(routeFareTrial({ service: () => service.value(), origin: () => origin.value(), destination: () => destination.value(), canConfigure: app.identity.permissions.includes('masterdata.manage') }));
  });

  mount(host, h('div', { class: 'ce-stack ce-shipcheck' },
    pageHead('Cek Ongkir', 'Hitung Ongkir Dan Charge Tanpa Membuat Order.', button('Hapus Isian', { variant: 'ghost', icon: 'refresh', onClick: () => {
      destination.input.value = ''; origin.input.value = ''; count.input.value = '';
      extraRegions.length = 0; overrides.clear(); renderExtras(); points?.clear(); refreshVisibility(); scheduleCheck();
    } })),
    h('div', { class: 'ce-shipping-form-col' }, form),
    experiment));
  mount(result, h('p', { class: 'ce-muted ce-keep' }, 'Isi Region Tujuan Untuk Melihat Ongkir Dan Charge.'));
  fillUnits();
  void get<RegionOption[]>('marketplace/service-regions?detail=1', { anonymous: true }).then(({ data }) => { regions = data; }, () => undefined);
  void get<MasterUnit[]>('admin/master/units').then(({ data }) => { units = data; fillUnits(); }, () => undefined);
}

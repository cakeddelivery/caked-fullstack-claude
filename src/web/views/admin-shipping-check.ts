import { UNIT_GROUP } from './order-meta.js';
import { suggestTariffType } from '../ui/tariff-suggest.js';
import { get, post } from '../ui/api.js';
import { attachRegionCombobox, type RegionOption } from '../ui/region-combobox.js';
import { button, card, dataTable, field, pageHead } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { rainDetector } from '../ui/rain-detector.js';
import { routeFareTrial } from '../ui/route-fare-trial.js';
import { routeDetectTrial } from '../ui/route-detect-trial.js';
import { lineLabel, rupiah } from '../ui/format.js';
import { type AppContext } from '../session.js';

type CheckLine = { kind: string; label: string; amount: number };
type CheckResult = { delivery_fee: number; additional_charge: number; total_amount: number; lines: CheckLine[]; window: { night: boolean; out_of_operation: boolean } };
type MasterUnit = { service_family: string; name: string; status: string };

const SERVICES = [{ value: 'ED_FOOD', label: 'Ed Food' }, { value: 'ED_SHOP', label: 'Ed Shop' }, { value: 'ED_SEND', label: 'Ed Send' }, { value: 'ED_BIKE', label: 'Ed Bike' }, { value: 'ED_CAR', label: 'Ed Car' }];
const ROUTES = [{ value: 'BEDA_ARAH', label: 'Beda Arah' }, { value: 'SEARAH', label: 'Searah' }, { value: 'SEJALAN', label: 'Sejalan' }];
/** The satuan list follows the service's family in the master data (Food & Shop, Send, Bike & Car). */
const FAMILY_OF: Record<string, string> = UNIT_GROUP;

/**
 * Cek Ongkir for Ops Admin (Owner, 5 Okt 2026; layout 6 Okt 2026): a read-only price check. The form is on the left (desktop) and
 * the result table on the right; on phones the result sits just above the bottom navigation. The route is asked only for
 * NO LAMKOT. Nothing is saved, and payment, notes, customer, and the chat are not asked.
 */
export function renderAdminShippingCheck(host: HTMLElement, _app: AppContext): void {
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
  // Charge hujan follows the weather at the destination region (Cak Ed, 29 Nov 2026); the admin can overrule it.
  const rain = rainDetector({ pickupRegion: () => origin.value(), destinationRegion: () => destination.value(), onChange: () => scheduleCheck() });
  const roundTrip = field({ name: 'round_trip', label: 'Pulang-pergi (PP)', buttons: true, options: [{ value: 'no', label: 'Tidak' }, { value: 'yes', label: 'Ya' }], value: 'no' });

  attachRegionCombobox(destination, () => regions);
  attachRegionCombobox(origin, () => regions);

  const originBlock = h('div', { class: 'ce-stack' }, origin.root);
  const routeBlock = h('div', { class: 'ce-stack' }, route.root);
  const dimensions = h('div', { class: 'ce-stack' }, h('div', { class: 'ce-three' }, length.root, width.root, height.root), weight.root);
  const result = h('div', { class: 'ce-stack', 'aria-live': 'polite' });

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
    itemCount.root.hidden = service.value() !== 'ED_SHOP';
    fillUnits();
    scheduleCheck();
  };
  tariff.input.addEventListener('change', sync);
  service.input.addEventListener('change', sync);

  let timer = 0;
  let token = 0;
  function scheduleCheck(): void {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => { void runCheck(); }, 350);
  }
  async function runCheck(): Promise<void> {
    const mine = ++token;
    const dest = destination.value().trim();
    if (dest.length < 2) { mount(result, h('p', { class: 'ce-muted' }, 'Isi Region Tujuan Untuk Melihat Ongkir Dan Charge.')); return; }
    const noLamkot = tariff.value() === 'NO_LAMKOT';
    if (noLamkot && origin.value().trim().length < 2) { mount(result, h('p', { class: 'ce-muted' }, 'Isi Region Asal Untuk Tarif NO LAMKOT.')); return; }
    const dims = service.value() === 'ED_SEND' && length.value() && width.value() && height.value() && weight.value()
      ? { length_cm: Number(length.value()), width_cm: Number(width.value()), height_cm: Number(height.value()), weight_kg: Number(weight.value()) }
      : undefined;
    try {
      const { data } = await post<CheckResult>('admin/shipping-check', {
        service_code: service.value(), tariff_type: tariff.value(), destination_region: dest,
        ...(noLamkot ? { route: route.value() } : {}), ...(origin.value().trim() ? { origin_region: origin.value().trim() } : {}),
        order_count: Number(count.value()) || 0, item_count: service.value() === 'ED_SHOP' ? Number(itemCount.value()) || 0 : 0, order_unit: unit.value(), rain: rain.on(), round_trip: roundTrip.value() === 'yes',
        ...(dims ? { item_check: dims } : {}),
      });
      if (mine !== token) return;
      const timing = [data.window.night ? 'Jam Malam Berlaku' : 'Bukan Jam Malam', data.window.out_of_operation ? 'Di Luar Jam Operasional' : 'Dalam Jam Operasional'].join(', ');
      // The total is the summary line: on phones the result is a slim bar over the bottom navigation and the breakdown opens on tap, so it never covers the form (Owner, 28 Okt 2026).
      mount(result, h('details', { class: 'ce-card ce-ship-result', open: window.matchMedia('(min-width: 1024px)').matches },
        h('summary', { class: 'ce-quote-total' }, h('span', null, 'Total Tagihan Pelanggan'), h('strong', null, rupiah(data.total_amount))),
        h('div', { class: 'ce-stack ce-ship-detail' },
          dataTable([{ label: 'Komponen', title: true }, { label: 'Nominal', num: true }],
            data.lines.map((line) => [lineLabel(line), rupiah(line.amount)])),
          h('small', { class: 'ce-hint' }, timing + '. Jam dihitung dari jam server (WIB). Cek ini tidak menyimpan order.'))));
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

  const form = h('form', { class: 'ce-form', novalidate: true },
    card('Layanan', [service.root]),
    card('Alamat Tujuan', [destination.root, tariff.root, originBlock, routeBlock]),
    card('Detail Barang & Charge Khusus', h('div', { class: 'ce-stack ce-ship-grid' }, h('div', { class: 'ce-two' }, count.root, unit.root), itemCount.root, dimensions, rain.root, roundTrip.root)),
  );
  routeBlock.hidden = true;
  dimensions.hidden = true;
  itemCount.root.hidden = true;

  mount(host, h('div', { class: 'ce-stack ce-shipcheck' },
    pageHead('Cek Ongkir', 'Hitung Ongkir Dan Charge Tanpa Membuat Order.', button('Hapus Isian', { variant: 'ghost', icon: 'refresh', onClick: () => { destination.input.value = ''; origin.input.value = ''; count.input.value = ''; scheduleCheck(); } })),
    h('div', { class: 'ce-shipping-split' },
      h('div', { class: 'ce-shipping-form-col' }, form),
      h('aside', { class: 'ce-shipping-result-col' }, result)),
    routeFareTrial({ service: () => service.value(), origin: () => origin.value(), destination: () => destination.value() }),
    routeDetectTrial({ service: () => service.value() })));
  mount(result, h('p', { class: 'ce-muted' }, 'Isi Region Tujuan Untuk Melihat Ongkir Dan Charge.'));
  fillUnits();
  void get<RegionOption[]>('marketplace/service-regions?detail=1', { anonymous: true }).then(({ data }) => { regions = data; }, () => undefined);
  void get<MasterUnit[]>('admin/master/units').then(({ data }) => { units = data; fillUnits(); }, () => undefined);
}

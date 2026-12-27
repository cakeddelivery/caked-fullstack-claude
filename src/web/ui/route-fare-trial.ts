import { get, post, put } from './api.js';
import { button, card, dataTable, field } from './components.js';
import { h, mount } from './dom.js';
import { rupiah } from './format.js';
import type { MapConfig } from './live-map.js';
import { ROUTE_LABEL, RULE_LABEL, type Detection } from './route-detect-trial.js';
import { POINT_LABEL, routeTrialMap, type LatLng, type PointKey } from './route-trial-map.js';

type PointRegion = { region_name: string | null; match: 'INSIDE' | 'OVERLAP' | 'NONE'; tariffs: { LAMKOT: number | null; NO_LAMKOT: number | null } };
type TrialResult = {
  distance_km: number; duration_minutes: number; per_km: number; minimum: number; base_fare: number; pengali: number; route_fee: number;
  region_fee: number | null; region_note: string | null; difference: number | null; difference_percent: number | null;
  geometry: [number, number][]; origin: PointRegion; destination: PointRegion;
};
type RouteFareConfig = { per_km: number; minimum: number; osrm_url: string; osrm_car_url?: string; osrm_motor_url?: string; marketplace_route?: boolean };
type Located = { match: 'NONE' | 'INSIDE' | 'OVERLAP'; regions: { region_name: string }[] };

const regionText = (region: PointRegion): string => {
  if (region.match === 'NONE' || !region.region_name) return 'Di Luar Peta Region';
  const tariffs = [region.tariffs.LAMKOT !== null ? 'LAMKOT ' + rupiah(region.tariffs.LAMKOT) : '', region.tariffs.NO_LAMKOT !== null ? 'NO LAMKOT ' + rupiah(region.tariffs.NO_LAMKOT) : ''].filter(Boolean);
  return region.region_name + (tariffs.length ? ' (' + tariffs.join(', ') + ')' : ' (Belum Ada Tarif)');
};

/**
 * Uji Ongkir Rute (Cak Ed, 7 Des 2026, tahap 1; peta digabung 8 Des 2026): one map, tap to place Asal (0) and Tujuan (C), plus an optional Tempat B between them.
 * Hitung Rute draws the road route in purple and shows the distance, the Rute ongkir, each point's region with its tariffs (Peta Region + Master Ongkir),
 * the old region-tariff ongkir beside it and, when Tempat B is set, the Rute suggestion (Searah, Sejalan, Beda Arah) from the Rute otomatis rules. Read-only.
 */
export function routeFareTrial(context: { service: () => string; origin: () => string; destination: () => string; canConfigure: boolean }): HTMLElement {
  const result = h('div', { class: 'ce-stack', 'aria-live': 'polite' }, h('p', { class: 'ce-muted ce-keep' }, 'Taruh Titik Asal Dan Tujuan Di Peta, Lalu Tekan Hitung Rute.'));
  const perKm = field({ name: 'per_km', label: 'Tarif Per Km (Rp)', type: 'number', inputmode: 'numeric', min: 100, value: '1950' });
  const minimum = field({ name: 'minimum', label: 'Minimum (Rp)', type: 'number', inputmode: 'numeric', min: 0, value: '7000' });
  const osrm = field({ name: 'osrm_url', label: 'Alamat Server OSRM', maxlength: 200, value: 'https://router.project-osrm.org' });
  const osrmCar = field({ name: 'osrm_car_url', label: 'Server OSRM Mobil (Layanan Car)', maxlength: 200, placeholder: 'Kosong = pakai alamat di atas' });
  const osrmMotor = field({ name: 'osrm_motor_url', label: 'Server OSRM Motor (Layanan Lain)', maxlength: 200, placeholder: 'Kosong = pakai alamat di atas' });
  const marketplaceRoute = field({ name: 'marketplace_route', label: 'Ongkir Rute Di Marketplace', options: [{ value: 'false', label: 'Mati (Ongkir Region)' }, { value: 'true', label: 'Nyala (Ongkir Jarak Jalan)' }], value: 'false' });
  const settingsNote = h('small', { class: 'ce-hint ce-desc-hide' }, 'Ongkir = jarak jalan x tarif per km, dibulatkan ke atas Rp1.000, lalu dikali pengali layanan.');
  const chips: Record<PointKey, HTMLElement> = { origin: h('span', null, '-'), via: h('span', null, '-'), to: h('span', null, '-') };
  const chipRow = h('div', { class: 'ce-route-chips' }, ...(['origin', 'via', 'to'] as PointKey[]).map((key) => h('div', { class: 'ce-route-chip ce-route-chip-' + key }, h('b', null, POINT_LABEL[key] + ': '), chips[key])));
  const mapHost = h('div', { class: 'ce-stack' });
  let trial: ReturnType<typeof routeTrialMap> | null = null;
  const tokens: Record<PointKey, number> = { origin: 0, via: 0, to: 0 };

  // The region of a point shows as soon as it is placed (Peta Region), before the route is calculated.
  const showRegion = (key: PointKey, point: LatLng | null): void => {
    const mine = ++tokens[key];
    if (!point) { chips[key].textContent = '-'; return; }
    chips[key].textContent = 'Mencari Region…';
    void get<Located>('admin/region-map/locate?lat=' + point.latitude.toFixed(6) + '&lng=' + point.longitude.toFixed(6)).then(({ data }) => {
      if (mine !== tokens[key]) return;
      chips[key].textContent = data.match === 'NONE' ? 'Di Luar Peta Region' : data.regions.map((region) => region.region_name).join(' / ') + (data.match === 'OVERLAP' ? ' (Tumpang Tindih)' : '');
    }, () => { if (mine === tokens[key]) chips[key].textContent = 'Region Belum Bisa Dibaca'; });
  };

  void get<MapConfig | null>('public/map-config', { anonymous: true }).then(({ data }) => data, () => null).then((config) => {
    trial = routeTrialMap({ styleUrl: config?.style_url ?? null, attribution: config?.attribution ?? null });
    trial.onChange((key, point) => { showRegion(key, point); });
    mount(mapHost, trial.root);
  });
  // Pengaturan Tarif Rute is a setting: only the Owner sees and reads it (Cak Ed, 27 Des 2026); the trial itself uses the saved values.
  if (context.canConfigure) void get<RouteFareConfig>('admin/settings/route-fare').then(({ data }) => { perKm.input.value = String(data.per_km); minimum.input.value = String(data.minimum); osrm.input.value = data.osrm_url; osrmCar.input.value = data.osrm_car_url ?? ''; osrmMotor.input.value = data.osrm_motor_url ?? ''; marketplaceRoute.input.value = String(data.marketplace_route === true); }, () => undefined);

  const run = async (): Promise<void> => {
    const origin = trial?.point('origin') ?? null;
    const to = trial?.point('to') ?? null;
    const via = trial?.point('via') ?? null;
    if (!origin || !to) { mount(result, h('div', { class: 'ce-quote-error' }, 'Titik Asal Dan Titik Tujuan Harus Ditaruh Dulu.')); return; }
    mount(result, h('p', { class: 'ce-muted ce-keep' }, 'Menghitung Rute...'));
    try {
      const typedFrom = context.origin().trim();
      const typedTo = context.destination().trim();
      const [{ data }, detected] = await Promise.all([
        post<TrialResult>('admin/route-fare/test', { from: origin, to, service_code: context.service(), ...(typedFrom.length >= 2 && typedTo.length >= 2 ? { origin_region: typedFrom, destination_region: typedTo } : {}) }),
        via ? post<Detection>('admin/route-detect/test', { origin, via, to, service_code: context.service() }).then(({ data: detection }) => ({ detection, error: null as string | null }), (error: unknown) => ({ detection: null, error: error instanceof Error ? error.message : 'Rute Belum Dapat Ditentukan.' })) : Promise.resolve(null),
      ]);
      trial?.drawRoute(data.geometry);
      const sign = (value: number): string => (value > 0 ? '+' : '') + rupiah(value);
      const rows: (readonly [string, string])[] = [
        ['Jarak Jalan (OSRM)', data.distance_km.toLocaleString('id-ID') + ' Km (' + data.duration_minutes.toLocaleString('id-ID') + ' Menit)'],
        ['Region Asal (0)', regionText(data.origin)],
        ['Region Tujuan (C)', regionText(data.destination)],
        ['Tarif Per Km', rupiah(data.per_km)],
        ['Ongkir Dasar (Dibulatkan Ke Atas)', rupiah(data.base_fare)],
        ['Pengali Layanan', 'x' + String(data.pengali).replace('.', ',')],
        ['Ongkir Rute', rupiah(data.route_fee)],
        ['Ongkir Tarif Region (Cara Lama)', data.region_fee === null ? (data.region_note ?? 'Region Asal Atau Tujuan Belum Dikenali, Isi Di Formulir Atas Untuk Membandingkan.') : rupiah(data.region_fee)],
        ...(data.difference === null ? [] : [['Selisih Rute - Region', sign(data.difference) + (data.difference_percent === null ? '' : ' (' + String(data.difference_percent).replace('.', ',') + '%)')] as const]),
      ];
      const detection = detected?.detection ?? null;
      const detectRows: (readonly [string, string])[] = detection ? [
        ['Saran Rute (0→B→C)', ROUTE_LABEL[detection.route] + (detection.basis === 'ESTIMASI_GARIS_LURUS' ? ' (Estimasi Garis Lurus)' : '')],
        ['Aturan Yang Kena', RULE_LABEL[detection.rule] ?? detection.rule],
        ['Jarak Simpang B Dari Jalur', detection.offset_m.toLocaleString('id-ID') + ' m'],
        ['Sudut 0→B Dan 0→C', String(detection.angle_deg).replace('.', ',') + '°'],
        ['Perlu Dicek HRD', detection.needs_review ? 'Ya' : 'Tidak'],
      ] : [];
      const table = (list: readonly (readonly [string, string])[]) => dataTable([{ label: 'Komponen', title: true }, { label: 'Nilai', num: true }], list.map(([label, value]) => [label, value]));
      mount(result, h('div', { class: 'ce-stack' }, table(rows),
        via ? h('div', { class: 'ce-stack' }, h('b', null, 'Identifikasi Rute'), detection ? table(detectRows) : h('div', { class: 'ce-quote-error' }, detected?.error ?? 'Rute Belum Dapat Ditentukan.'),
          ...(detection ? detection.reasons.map((reason) => h('small', { class: 'ce-hint' }, reason)) : []))
          : h('small', { class: 'ce-hint ce-desc-hide' }, 'Identifikasi Rute (Searah, Sejalan, Beda Arah) Butuh Tempat B Di Antara Asal Dan Tujuan. Pilih "Tempat B (Opsional)" Lalu Ketuk Peta.')));
    } catch (error) {
      mount(result, h('div', { class: 'ce-quote-error' }, error instanceof Error ? error.message : 'Rute Belum Dapat Dihitung.'));
    }
  };
  const save = async (): Promise<void> => {
    try {
      await put('admin/settings/route-fare', { per_km: Number(perKm.value()), minimum: Number(minimum.value()), osrm_url: osrm.value().trim(), osrm_car_url: osrmCar.value().trim(), osrm_motor_url: osrmMotor.value().trim(), marketplace_route: marketplaceRoute.value() === 'true' });
      settingsNote.textContent = 'Pengaturan Tersimpan.';
    } catch (error) {
      settingsNote.textContent = error instanceof Error ? error.message : 'Pengaturan Belum Tersimpan.';
    }
  };

  return card('Uji Ongkir Rute (Percobaan)', h('div', { class: 'ce-stack' },
    h('p', { class: 'ce-muted ce-desc-hide' }, 'Percobaan Staging: Ongkir Dari Titik Asal Ke Tujuan Mengikuti Jarak Jalan, Bukan Garis Lurus. Tidak Membuat Order.'),
    mapHost, chipRow, button('Hitung Rute', { icon: 'route', onClick: () => { void run(); } }), result,
    context.canConfigure ? h('details', { class: 'ce-stack' }, h('summary', null, 'Pengaturan Tarif Rute'), perKm.root, minimum.root, osrm.root, osrmCar.root, osrmMotor.root, marketplaceRoute.root, button('Simpan Pengaturan', { variant: 'ghost', onClick: () => { void save(); } }), settingsNote) : null));
}

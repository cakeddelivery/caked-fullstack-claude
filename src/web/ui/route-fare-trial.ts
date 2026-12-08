import { get, post, put } from './api.js';
import { button, card, dataTable, field } from './components.js';
import { h, mount } from './dom.js';
import { rupiah } from './format.js';
import { locationPicker, type LatLng, type LocationPickerField } from './location-picker.js';
import type { MapConfig } from './live-map.js';

type TrialResult = {
  distance_km: number; duration_minutes: number; per_km: number; minimum: number; base_fare: number; pengali: number; route_fee: number;
  region_fee: number | null; region_note: string | null; difference: number | null; difference_percent: number | null;
};
<<<<<<< HEAD
type RouteFareConfig = { per_km: number; minimum: number; osrm_url: string; osrm_car_url?: string; osrm_motor_url?: string };
=======
type RouteFareConfig = { per_km: number; minimum: number; osrm_url: string };
>>>>>>> origin/main

/**
 * Uji Ongkir Rute (Cak Ed, 7 Des 2026, tahap 1): the admin picks point A and point B on the map and sees the road distance (OSRM), the
 * Rute ongkir and, when the Cek Ongkir form has both regions, the region-tariff ongkir next to it. Read-only: no order is created.
 */
export function routeFareTrial(context: { service: () => string; origin: () => string; destination: () => string }): HTMLElement {
  const result = h('div', { class: 'ce-stack', 'aria-live': 'polite' }, h('p', { class: 'ce-muted' }, 'Pilih Titik A Dan Titik B, Lalu Tekan Hitung Rute.'));
  const pickers: LocationPickerField[] = [];
  const pickerHost = h('div', { class: 'ce-stack' });
  const perKm = field({ name: 'per_km', label: 'Tarif Per Km (Rp)', type: 'number', inputmode: 'numeric', min: 100, value: '1950' });
  const minimum = field({ name: 'minimum', label: 'Minimum (Rp)', type: 'number', inputmode: 'numeric', min: 0, value: '7000' });
  const osrm = field({ name: 'osrm_url', label: 'Alamat Server OSRM', maxlength: 200, value: 'https://router.project-osrm.org' });
<<<<<<< HEAD
  const osrmCar = field({ name: 'osrm_car_url', label: 'Server OSRM Mobil (Layanan Car)', maxlength: 200, placeholder: 'Kosong = pakai alamat di atas' });
  const osrmMotor = field({ name: 'osrm_motor_url', label: 'Server OSRM Motor (Layanan Lain)', maxlength: 200, placeholder: 'Kosong = pakai alamat di atas' });
=======
>>>>>>> origin/main
  const settingsNote = h('small', { class: 'ce-hint' }, 'Ongkir = jarak jalan x tarif per km, dibulatkan ke atas Rp1.000, lalu dikali pengali layanan.');

  void get<MapConfig | null>('public/map-config', { anonymous: true }).then(({ data }) => data, () => null).then((config) => {
    for (const label of ['Titik A (Jemput)', 'Titik B (Tujuan)']) {
      const picker = locationPicker({ label, hint: 'Geser Peta Sampai Pin Tepat Di Titik.', styleUrl: config?.style_url ?? null, attribution: config?.attribution ?? null, simple: true });
      pickers.push(picker);
      pickerHost.append(picker.root);
    }
  });
<<<<<<< HEAD
  void get<RouteFareConfig>('admin/settings/route-fare').then(({ data }) => { perKm.input.value = String(data.per_km); minimum.input.value = String(data.minimum); osrm.input.value = data.osrm_url; osrmCar.input.value = data.osrm_car_url ?? ''; osrmMotor.input.value = data.osrm_motor_url ?? ''; }, () => undefined);
=======
  void get<RouteFareConfig>('admin/settings/route-fare').then(({ data }) => { perKm.input.value = String(data.per_km); minimum.input.value = String(data.minimum); osrm.input.value = data.osrm_url; }, () => undefined);
>>>>>>> origin/main

  const run = async (): Promise<void> => {
    const [a, b] = pickers.map((picker) => picker.current()) as [LatLng | null, LatLng | null];
    if (!a || !b) { mount(result, h('div', { class: 'ce-quote-error' }, 'Titik A Dan Titik B Harus Dipilih Dulu.')); return; }
    mount(result, h('p', { class: 'ce-muted' }, 'Menghitung Rute...'));
    try {
      const origin = context.origin().trim();
      const destination = context.destination().trim();
      const { data } = await post<TrialResult>('admin/route-fare/test', {
        from: a, to: b, service_code: context.service(), ...(origin.length >= 2 && destination.length >= 2 ? { origin_region: origin, destination_region: destination } : {}),
      });
      const sign = (value: number): string => (value > 0 ? '+' : '') + rupiah(value);
      const rows: (readonly [string, string])[] = [
        ['Jarak Jalan (OSRM)', data.distance_km.toLocaleString('id-ID') + ' Km (' + data.duration_minutes.toLocaleString('id-ID') + ' Menit)'],
        ['Tarif Per Km', rupiah(data.per_km)],
        ['Ongkir Dasar (Dibulatkan Ke Atas)', rupiah(data.base_fare)],
        ['Pengali Layanan', 'x' + String(data.pengali).replace('.', ',')],
        ['Ongkir Rute', rupiah(data.route_fee)],
        ['Ongkir Tarif Region (Cara Lama)', data.region_fee === null ? (data.region_note ?? 'Isi Region Asal Dan Tujuan Di Formulir Untuk Membandingkan.') : rupiah(data.region_fee)],
        ...(data.difference === null ? [] : [['Selisih Rute - Region', sign(data.difference) + (data.difference_percent === null ? '' : ' (' + String(data.difference_percent).replace('.', ',') + '%)')] as const]),
      ];
      mount(result, dataTable([{ label: 'Komponen', title: true }, { label: 'Nilai', num: true }], rows.map(([label, value]) => [label, value])));
    } catch (error) {
      mount(result, h('div', { class: 'ce-quote-error' }, error instanceof Error ? error.message : 'Rute Belum Dapat Dihitung.'));
    }
  };
  const save = async (): Promise<void> => {
    try {
<<<<<<< HEAD
      await put('admin/settings/route-fare', { per_km: Number(perKm.value()), minimum: Number(minimum.value()), osrm_url: osrm.value().trim(), osrm_car_url: osrmCar.value().trim(), osrm_motor_url: osrmMotor.value().trim() });
=======
      await put('admin/settings/route-fare', { per_km: Number(perKm.value()), minimum: Number(minimum.value()), osrm_url: osrm.value().trim() });
>>>>>>> origin/main
      settingsNote.textContent = 'Pengaturan Tersimpan.';
    } catch (error) {
      settingsNote.textContent = error instanceof Error ? error.message : 'Pengaturan Belum Tersimpan.';
    }
  };

  return card('Uji Ongkir Rute (Percobaan)', h('div', { class: 'ce-stack' },
    h('p', { class: 'ce-muted' }, 'Percobaan Staging: Ongkir Dari Titik A Ke Titik B Mengikuti Jarak Jalan, Bukan Garis Lurus. Tidak Membuat Order.'),
    pickerHost, button('Hitung Rute', { icon: 'route', onClick: () => { void run(); } }), result,
<<<<<<< HEAD
    h('details', { class: 'ce-stack' }, h('summary', null, 'Pengaturan Tarif Rute'), perKm.root, minimum.root, osrm.root, osrmCar.root, osrmMotor.root, button('Simpan Pengaturan', { variant: 'ghost', onClick: () => { void save(); } }), settingsNote)));
=======
    h('details', { class: 'ce-stack' }, h('summary', null, 'Pengaturan Tarif Rute'), perKm.root, minimum.root, osrm.root, button('Simpan Pengaturan', { variant: 'ghost', onClick: () => { void save(); } }), settingsNote)));
>>>>>>> origin/main
}

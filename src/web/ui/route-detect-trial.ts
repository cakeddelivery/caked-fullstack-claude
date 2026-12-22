import { get, post } from './api.js';
import { button, card, dataTable, field } from './components.js';
import { h, mount } from './dom.js';
import { attachRegionCombobox, type RegionOption } from './region-combobox.js';

export type Detection = {
  route: 'SEARAH' | 'SEJALAN' | 'BEDA_ARAH'; rule: string; basis: 'JALAN' | 'ESTIMASI_GARIS_LURUS'; offset_m: number; angle_deg: number;
  distance_km: { origin_via: number | null; via_to: number | null; origin_to: number | null }; needs_review: boolean; reasons: string[];
};
export const ROUTE_LABEL: Record<Detection['route'], string> = { SEARAH: 'Searah', SEJALAN: 'Sejalan', BEDA_ARAH: 'Beda Arah' };
export const RULE_LABEL: Record<string, string> = {
  TEPI_JALAN: 'B Tepat Di Tepi Jalur (Simpang 20 m Atau Kurang)', BELOK_DEKAT: 'B Perlu Belok Sedikit (Simpang 20 Sampai 100 m)',
  SEARAH_SUDUT: 'Simpang Lebih Dari 100 m, Sudut 45° Atau Kurang', BEDA_ARAH_SUDUT: 'Simpang Lebih Dari 100 m, Sudut Lebih Dari 45°', BEDA_ARAH_BELOK_JAUH: 'Belokan Lebih Dari 20% Jarak 0 Ke C',
};
const km = (value: number | null): string => (value === null ? '-' : value.toLocaleString('id-ID') + ' Km');

/** Uji Rute Otomatis (percobaan staging): pick Titik Nol, B and C by region name; shows the suggested Rute and why. Saves nothing. */
export function routeDetectTrial(context: { service: () => string }): HTMLElement {
  let regionOptions: RegionOption[] = [];
  const names = ['Titik Nol (0)', 'Tempat B', 'Tujuan Akhir (C)'];
  const fields = names.map((label) => {
    const f = field({ name: label, label, maxlength: 120, placeholder: 'Ketik Nama Wilayah…', capitalize: true });
    attachRegionCombobox(f, () => regionOptions);
    return f;
  });
  void get<RegionOption[]>('marketplace/service-regions?detail=1', { anonymous: true }).then(({ data }) => { regionOptions = data; }, () => undefined);
  const result = h('div', { class: 'ce-stack', 'aria-live': 'polite' }, h('p', { class: 'ce-muted ce-keep' }, 'Isi Tiga Wilayah, Lalu Tekan Tentukan Rute.'));

  const run = async (): Promise<void> => {
    const [a, b, c] = fields.map((f) => f.value().trim());
    if (!a || !b || !c) { mount(result, h('div', { class: 'ce-quote-error' }, 'Ketiga Wilayah Harus Diisi.')); return; }
    mount(result, h('p', { class: 'ce-muted ce-keep' }, 'Menghitung…'));
    try {
      const { data } = await post<Detection>('admin/route-detect/test', { origin: { region_name: a }, via: { region_name: b }, to: { region_name: c }, service_code: context.service() });
      const rows: (readonly [string, string])[] = [
        ['Saran Rute', ROUTE_LABEL[data.route] + (data.basis === 'ESTIMASI_GARIS_LURUS' ? ' (Estimasi Garis Lurus)' : '')],
        ['Aturan Yang Kena', RULE_LABEL[data.rule] ?? data.rule],
        ['Jarak Simpang B Dari Jalur', data.offset_m.toLocaleString('id-ID') + ' m'],
        ['Sudut 0→B Dan 0→C', String(data.angle_deg).replace('.', ',') + '°'],
        ['Jarak Jalan 0→B / B→C / 0→C', km(data.distance_km.origin_via) + ' / ' + km(data.distance_km.via_to) + ' / ' + km(data.distance_km.origin_to)],
        ['Perlu Dicek HRD', data.needs_review ? 'Ya' : 'Tidak'],
      ];
      mount(result, h('div', { class: 'ce-stack' }, dataTable([{ label: 'Komponen', title: true }, { label: 'Nilai' }], rows.map(([label, value]) => [label, value])),
        ...data.reasons.map((reason) => h('small', { class: 'ce-hint' }, reason))));
    } catch (error) {
      mount(result, h('div', { class: 'ce-quote-error' }, error instanceof Error ? error.message : 'Rute Belum Dapat Ditentukan.'));
    }
  };

  return card('Uji Rute Otomatis (Percobaan)', h('div', { class: 'ce-stack' },
    h('p', { class: 'ce-muted ce-desc-hide' }, 'Percobaan Staging: Sistem Menyarankan Searah, Sejalan Atau Beda Arah Dari Rute Jalan. Titik Diambil Dari Tengah Region. Tidak Mengubah Order Atau Ongkir.'),
    ...fields.map((f) => f.root), button('Tentukan Rute', { icon: 'route', onClick: () => { void run(); } }), result));
}

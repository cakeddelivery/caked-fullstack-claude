import { get } from './api.js';
import { button } from './components.js';
import { h, mount } from './dom.js';
import type { MapConfig } from './live-map.js';
import { locationPicker, type LatLng } from './location-picker.js';

type Located = { match: 'NONE' | 'INSIDE' | 'OVERLAP'; regions: { region_name: string; confidence: number }[] };

/**
 * Peta Region tahap B (Cak Ed, 29 Nov 2026, uji coba Owner): the destination is pinned on the map and the region (so the fare) comes from the
 * Peta Region boundary the pin falls in. A pin outside every mapped boundary leaves the region to be chosen by hand, as before.
 */
export function destinationPoint(setRegion: (name: string) => void): { root: HTMLElement; value: () => LatLng | null; destroy: () => void } {
  let point: LatLng | null = null;
  let token = 0;
  let timer = 0;
  const result = h('div', { class: 'ce-inline-notice', role: 'status' }, 'Geser Peta Sampai Pin Tepat Di Alamat Tujuan. Region Dan Ongkir Terisi Otomatis.');
  const host = h('div', { class: 'ce-stack' });

  async function lookup(at: LatLng): Promise<void> {
    const mine = ++token;
    try {
      const { data } = await get<Located>('admin/region-map/locate?lat=' + at.latitude.toFixed(6) + '&lng=' + at.longitude.toFixed(6));
      if (mine !== token) return;
      if (data.match === 'NONE') { mount(result, 'Titik Ini Belum Masuk Peta Region. Pilih Region Tujuan Secara Manual Di Bawah.'); return; }
      if (data.match === 'INSIDE') { setRegion(data.regions[0]!.region_name); mount(result, h('span', null, 'Region Dari Peta: ', h('strong', null, data.regions[0]!.region_name))); return; }
      mount(result, h('div', { class: 'ce-stack' }, h('span', null, 'Titik Ini Masuk ' + data.regions.length + ' Peta Region. Pilih Yang Benar:'),
        h('div', { class: 'ce-actions' }, ...data.regions.map((item) => button(item.region_name, { size: 'sm', onClick: () => { setRegion(item.region_name); mount(result, h('span', null, 'Region Dari Peta: ', h('strong', null, item.region_name))); } })))));
    } catch { if (mine === token) mount(result, 'Region Dari Peta Belum Bisa Dicek. Pilih Region Tujuan Secara Manual.'); }
  }

  const open = button('Pilih Titik Tujuan Di Peta', { size: 'sm', icon: 'pin', onClick: () => {
    open.hidden = true;
    void get<MapConfig | null>('public/map-config').then(({ data }) => {
      const picker = locationPicker({ label: 'Titik Tujuan', hint: 'Uji Coba Owner: Titik Disimpan Di Order Untuk Pengecekan Saat Driver Tiba.', styleUrl: data?.style_url ?? null, attribution: data?.attribution ?? null,
        onChange: (next) => { point = next; window.clearTimeout(timer); if (next) timer = window.setTimeout(() => { void lookup(next); }, 400); } });
      mount(host, picker.root);
    }, () => { mount(host, h('p', { class: 'ce-hint' }, 'Peta Tidak Bisa Dimuat. Pilih Region Secara Manual.')); });
  } });

  const root = h('fieldset', { class: 'ce-stack ce-region-picker' }, h('legend', null, 'Titik Tujuan (Uji Coba)'), open, host, result);
  return { root, value: () => point, destroy: () => { token++; window.clearTimeout(timer); } };
}

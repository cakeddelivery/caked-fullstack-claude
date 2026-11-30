import { get } from './api.js';
import { button, openDialog, type Field } from './components.js';
import { h } from './dom.js';
import type { MapConfig } from './live-map.js';
import { locationPicker, type LatLng } from './location-picker.js';

type Located = { match: 'NONE' | 'INSIDE' | 'OVERLAP'; regions: { region_name: string }[] };

/**
 * Driver Order Baru (Cak Ed, 30 Nov 2026): the driver picks the region from the dropdown; Pilih Di Peta is one small helper under it (the map opens in a popup) so the form stays short. The region is validated later on the spot (Validasi Region / progress).
 */
export function regionQuick(region: Field): HTMLElement {
  const status = h('small', { class: 'ce-hint', role: 'status', hidden: true });
  const say = (text: string): void => { status.hidden = false; status.textContent = text; };
  const choose = (name: string): void => {
    region.input.value = name; region.setError(null);
    region.input.dispatchEvent(new Event('input', { bubbles: true })); region.input.dispatchEvent(new Event('change', { bubbles: true }));
  };
  async function lookup(at: LatLng): Promise<string | null> {
    say('Mencari Wilayah…');
    try {
      const { data } = await get<Located>('marketplace/locate?lat=' + at.latitude.toFixed(6) + '&lng=' + at.longitude.toFixed(6), { anonymous: true });
      if (data.match === 'INSIDE') { choose(data.regions[0]!.region_name); say('Terisi Dari Peta: ' + data.regions[0]!.region_name); return data.regions[0]!.region_name; }
      say(data.match === 'NONE' ? 'Wilayah Lokasi Ini Belum Ada Di Peta. Pilih Dari Daftar.' : 'Lokasi Masuk ' + data.regions.length + ' Wilayah. Pilih Dari Daftar.');
    } catch { say('Wilayah Belum Bisa Dibaca. Pilih Dari Daftar.'); }
    return null;
  }
  const onMap = button('Pilih Di Peta', { size: 'sm', variant: 'ghost', icon: 'route', onClick: () => {
    void get<MapConfig | null>('public/map-config', { anonymous: true }).then(({ data }) => {
      let point: LatLng | null = null;
      const picker = locationPicker({ label: 'Geser Peta Sampai Pin Tepat Di Lokasi', hint: 'Wilayah Terisi Dari Titik Pin.', styleUrl: data?.style_url ?? null, attribution: data?.attribution ?? null, onChange: (next) => { point = next; }, simple: true });
      const use = button('Pakai Titik Ini', { variant: 'primary', icon: 'check', full: true, onClick: () => { if (point) void lookup(point); dialog.close(); } });
      const dialog = openDialog({ title: 'Pilih Di Peta', variant: 'sheet', guard: false, body: [picker.root], footer: [use] });
    }, () => say('Peta Tidak Bisa Dimuat. Pilih Dari Daftar.'));
  } });
  region.root.append(h('div', { class: 'ce-region-quick' }, onMap), status);
  return region.root;
}

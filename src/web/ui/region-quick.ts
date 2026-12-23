import { get } from './api.js';
import { button, openDialog, toast, type Field } from './components.js';
import { h } from './dom.js';
import type { MapConfig } from './live-map.js';
import { locationPicker, type LatLng } from './location-picker.js';
import { distanceMeters } from '../../shared/geo.js';
import { distanceText, REGION_PIN_MAX_M } from '../../shared/region-check.js';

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

/**
 * Validasi Region (Cak Ed, 30 Nov 2026, 20.44 WIB): the driver confirms the region by placing a pin on the map; the region at the pin shows
 * as the map moves, and Pakai Region Ini returns it with the pin. The map opens at `driver`, where the server allows the pin to be. Resolves null
 * when closed or when the map cannot be loaded.
 */
export function pickRegionOnMap(title: string, driver: LatLng): Promise<{ region: string; point: LatLng } | null> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (value: { region: string; point: LatLng } | null): void => { if (!done) { done = true; resolve(value); } };
    void get<MapConfig | null>('public/map-config', { anonymous: true }).then(({ data }) => {
      let current: { region: string; point: LatLng } | null = null;
      let token = 0;
      let timer = 0;
      const found = h('div', { class: 'ce-inline-notice', role: 'status' }, 'Geser Peta Sampai Pin Tepat Di Lokasi Anda.');
      const use = button('Pakai Region Ini', { variant: 'primary', icon: 'check', full: true, onClick: () => { finish(current); dialog.close(); } });
      use.disabled = true;
      const show = async (at: LatLng): Promise<void> => {
        const mine = ++token;
        const away = distanceMeters({ lat: at.latitude, lng: at.longitude }, { lat: driver.latitude, lng: driver.longitude });
        if (away > REGION_PIN_MAX_M) { found.textContent = 'Pin ' + distanceText(away) + ' Dari Posisi Anda. Paling Jauh ' + distanceText(REGION_PIN_MAX_M) + '.'; return; }
        found.textContent = 'Mencari Region Di Titik Ini…';
        try {
          const { data: located } = await get<Located>('marketplace/locate?lat=' + at.latitude.toFixed(6) + '&lng=' + at.longitude.toFixed(6), { anonymous: true });
          if (mine !== token) return;
          const name = located.regions[0]?.region_name ?? null;
          current = name ? { region: name, point: at } : null;
          found.textContent = name ? 'Region Di Titik Ini: ' + located.regions.map((item) => item.region_name).join(' / ') : 'Titik Ini Belum Ada Di Peta Region. Geser Ke Titik Lain.';
        } catch { if (mine === token) { current = null; found.textContent = 'Region Belum Bisa Dibaca. Coba Geser Lagi.'; } }
        use.disabled = !current;
      };
      const picker = locationPicker({ label: 'Titik Lokasi Anda', hint: 'Region Mengikuti Titik Pin.', styleUrl: data?.style_url ?? null, attribution: data?.attribution ?? null, simple: true,
        onChange: (next) => { window.clearTimeout(timer); token += 1; current = null; use.disabled = true; if (next) timer = window.setTimeout(() => { void show(next); }, 400); } });
      picker.setPoint(driver);
      const dialog = openDialog({ title, variant: 'sheet', guard: false, body: [picker.root, found], footer: [use], onClose: () => finish(null) });
    }, () => { toast('Peta Tidak Bisa Dimuat. Pilih Dari Daftar.', 'error'); finish(null); });
  });
}

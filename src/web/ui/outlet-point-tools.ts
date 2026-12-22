import { get } from './api.js';
import { button, toast, type Field } from './components.js';
import { h, mount } from './dom.js';
import { attachRegionCombobox, type RegionOption } from './region-combobox.js';
import type { MapConfig } from './live-map.js';
import { locationPicker, type LatLng } from './location-picker.js';

/** Region of an outlet is one of the Master Data regions: the field searches that list as the Admin types (Owner, 25 Okt 2026). */
export function withRegionList(region: Field): () => RegionOption[] {
  let options: RegionOption[] = [];
  attachRegionCombobox(region, () => options);
  void get<RegionOption[]>('marketplace/service-regions?detail=1', { anonymous: true }).then(({ data }) => { options = data; }, () => undefined);
  return () => options;
}

type Sighting = { latitude: number; longitude: number; accuracy_m: number | null; order_id: string; at: string };
type Located = { match: 'NONE' | 'INSIDE' | 'OVERLAP'; regions: { region_name: string }[] };

const setValue = (field: Field, value: string): void => {
  field.input.value = value;
  field.input.dispatchEvent(new Event('input', { bubbles: true }));
  field.input.dispatchEvent(new Event('change', { bubbles: true }));
};

/**
 * Pilih Di Peta and Saran Dari Lokasi Driver for the outlet forms of Admin (Cak Ed, 1 Des 2026). Pilih Di Peta fills the point and the region at the
 * pin; the suggestion is where a driver stood when pressing Tiba at this outlet, which fills the point (and the region when it is still empty).
 */
export function outletPointTools(options: { outletId?: string | undefined; region: Field; latitude: Field; longitude: Field }): HTMLElement {
  const suggestions = h('div', { class: 'ce-stack' });
  const status = h('small', { class: 'ce-hint', role: 'status', hidden: true });
  const say = (text: string): void => { status.hidden = false; status.textContent = text; };
  async function regionAt(latitude: number, longitude: number): Promise<void> {
    try {
      const { data } = await get<Located>('marketplace/locate?lat=' + latitude.toFixed(6) + '&lng=' + longitude.toFixed(6), { anonymous: true });
      if (data.match === 'INSIDE') { setValue(options.region, data.regions[0]!.region_name); say('Titik Dan Region Terisi: ' + data.regions[0]!.region_name); return; }
      say(data.match === 'NONE' ? 'Titik Terisi. Wilayahnya Belum Ada Di Peta, Pilih Region Dari Daftar.' : 'Titik Terisi. Lokasi Masuk Beberapa Wilayah, Pilih Region Dari Daftar.');
    } catch { say('Titik Terisi. Region Belum Bisa Dibaca, Pilih Dari Daftar.'); }
  }
  const useDriverPoint = (item: Sighting): void => {
    setValue(options.latitude, String(item.latitude)); setValue(options.longitude, String(item.longitude));
    if (options.region.value().trim()) say('Titik Terisi Dari Lokasi Driver.'); else void regionAt(item.latitude, item.longitude);
  };
  // Pilih Di Peta opens inside the drawer itself (Cak Ed, 1 Des 2026): no popup over the form.
  const mapBox = h('div', { class: 'ce-stack', hidden: true });
  let built = false;
  const buildMap = async (): Promise<void> => {
    let config: MapConfig | null = null;
    try { config = (await get<MapConfig | null>('public/map-config', { anonymous: true })).data; } catch { say('Peta Tidak Bisa Dimuat. Isi Latitude Dan Longitude Manual.'); return; }
    let current: LatLng | null = null;
    let found: { region: string | null } = { region: null };
    let token = 0;
    let timer = 0;
    const note = h('small', { class: 'ce-hint', role: 'status' }, 'Geser Peta Sampai Pin Tepat Di Outlet.');
    const use = button('Pakai Titik Ini', { variant: 'primary', icon: 'check', full: true, onClick: () => {
      if (!current) return;
      setValue(options.latitude, current.latitude.toFixed(6)); setValue(options.longitude, current.longitude.toFixed(6));
      if (found.region) setValue(options.region, found.region);
      say(found.region ? 'Titik Dan Region Terisi Dari Peta: ' + found.region : 'Titik Terisi Dari Peta. Pilih Region Dari Daftar.');
      mapBox.hidden = true;
    } });
    use.disabled = true;
    const show = async (at: LatLng): Promise<void> => {
      const mine = ++token;
      note.textContent = 'Mencari Region Di Titik Ini…';
      try {
        const { data } = await get<Located>('marketplace/locate?lat=' + at.latitude.toFixed(6) + '&lng=' + at.longitude.toFixed(6), { anonymous: true });
        if (mine !== token) return;
        found = { region: data.match === 'INSIDE' ? data.regions[0]!.region_name : null };
        note.textContent = data.regions.length ? 'Region Di Titik Ini: ' + data.regions.map((item) => item.region_name).join(' / ') : 'Titik Ini Belum Ada Di Peta Region. Titik Tetap Bisa Dipakai.';
      } catch { if (mine === token) { found = { region: null }; note.textContent = 'Region Belum Bisa Dibaca. Titik Tetap Bisa Dipakai.'; } }
    };
    const picker = locationPicker({ label: 'Titik Outlet', hint: 'Region Mengikuti Titik Pin.', styleUrl: config?.style_url ?? null, attribution: config?.attribution ?? null, simple: true,
      onChange: (next) => { window.clearTimeout(timer); current = next; use.disabled = !next; if (next) timer = window.setTimeout(() => { void show(next); }, 400); } });
    mount(mapBox, picker.root, note, use);
  };
  const onMap = button('Pilih Di Peta', { size: 'sm', variant: 'secondary', icon: 'route', onClick: () => {
    mapBox.hidden = !mapBox.hidden;
    if (!mapBox.hidden && !built) { built = true; void buildMap(); }
  } });
  if (options.outletId) {
    void get<Sighting[]>('admin/outlets/' + options.outletId + '/sightings').then(({ data }) => {
      if (!data.length) { mount(suggestions, h('small', { class: 'ce-hint ce-keep' }, 'Belum Ada Lokasi Driver Saat Tiba Di Outlet Ini.')); return; }
      mount(suggestions, h('small', { class: 'ce-hint ce-keep' }, 'Saran Titik Dari Lokasi Driver Saat Tiba:'),
        ...data.slice(0, 3).map((item) => button(item.latitude.toFixed(6) + ', ' + item.longitude.toFixed(6) + (item.accuracy_m ? ' (±' + Math.round(item.accuracy_m) + ' m)' : '') + ' · ' + new Date(item.at).toLocaleDateString('id-ID', { day: 'numeric', month: 'short' }),
          { size: 'sm', variant: 'ghost', icon: 'pin', onClick: () => useDriverPoint(item) })));
    }, () => { toast('Saran Titik Driver Belum Bisa Dimuat.', 'info'); });
  }
  return h('div', { class: 'ce-stack' }, h('div', { class: 'ce-outlet-actions' }, onMap), mapBox, suggestions, status);
}

/** The tools as a form member (no value of its own), so they sit between the fields of formDialog. */
export function outletPointField(options: { outletId?: string | undefined; region: Field; latitude: Field; longitude: Field }): Field {
  return { root: outletPointTools(options), input: options.latitude.input, name: 'point_tools', value: () => '', setError: () => undefined };
}

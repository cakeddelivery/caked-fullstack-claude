import { get } from './api.js';
import { button, toast, type Field } from './components.js';
import { h, mount } from './dom.js';
import { attachRegionCombobox, type RegionOption } from './region-combobox.js';
import { pickRegionOnMap } from './region-quick.js';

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
  const onMap = button('Pilih Di Peta', { size: 'sm', variant: 'secondary', icon: 'route', onClick: () => {
    void pickRegionOnMap('Pilih Titik Outlet Di Peta').then((picked) => {
      if (!picked) return;
      setValue(options.latitude, picked.point.latitude.toFixed(6)); setValue(options.longitude, picked.point.longitude.toFixed(6));
      setValue(options.region, picked.region);
      say('Titik Dan Region Terisi Dari Peta: ' + picked.region);
    });
  } });
  if (options.outletId) {
    void get<Sighting[]>('admin/outlets/' + options.outletId + '/sightings').then(({ data }) => {
      if (!data.length) { mount(suggestions, h('small', { class: 'ce-hint' }, 'Belum Ada Lokasi Driver Saat Tiba Di Outlet Ini.')); return; }
      mount(suggestions, h('small', { class: 'ce-hint' }, 'Saran Titik Dari Lokasi Driver Saat Tiba:'),
        ...data.slice(0, 3).map((item) => button(item.latitude.toFixed(6) + ', ' + item.longitude.toFixed(6) + (item.accuracy_m ? ' (±' + Math.round(item.accuracy_m) + ' m)' : '') + ' · ' + new Date(item.at).toLocaleDateString('id-ID', { day: 'numeric', month: 'short' }),
          { size: 'sm', variant: 'ghost', icon: 'pin', onClick: () => useDriverPoint(item) })));
    }, () => { toast('Saran Titik Driver Belum Bisa Dimuat.', 'info'); });
  }
  return h('div', { class: 'ce-stack' }, h('div', { class: 'ce-outlet-actions' }, onMap), suggestions, status);
}

/** The tools as a form member (no value of its own), so they sit between the fields of formDialog. */
export function outletPointField(options: { outletId?: string | undefined; region: Field; latitude: Field; longitude: Field }): Field {
  return { root: outletPointTools(options), input: options.latitude.input, name: 'point_tools', value: () => '', setError: () => undefined };
}

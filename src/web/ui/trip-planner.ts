import { get } from './api.js';
import { addressSuggestions } from './address-suggest.js';
import { button, field, openDialog } from './components.js';
import { h, mount } from './dom.js';
import { icon } from './icons.js';
import { loadLibrary, type MapConfig } from './live-map.js';
import type { LatLng } from './location-picker.js';
import { attachRegionCombobox, type RegionOption } from './region-combobox.js';
import { regionLocator } from './region-locator.js';
import { attachRegionSuggestion } from './region-suggest-ui.js';
import { markerElement } from './route-trial-map.js';

export type TripStop = { address: string; region: string; point: LatLng | null };
export type TripKey = 'from' | 'to';
export type SavedPlace = { label: string; address: string; region: string; point: LatLng | null };
export type StopSpec = { key: TripKey; title: string; empty: string; addressLabel: string };
export type TripPlanner = {
  root: HTMLElement;
  stop: (key: TripKey) => TripStop | null;
  /** Fills a stop without opening its sheet (the customer's own saved address). */
  fill: (key: TripKey, value: TripStop) => void;
  /** Which stops the trip has (one for Ed-Random, two otherwise); every chosen stop is forgotten. */
  setStops: (specs: StopSpec[]) => void;
  /** The road line between the two points, [lng, lat] pairs; null draws nothing. */
  drawRoute: (line: [number, number][] | null) => void;
  setFare: (text: string | null) => void;
  setError: (key: TripKey, message: string | null) => void;
  open: (key: TripKey) => void;
};

const LAMONGAN: [number, number] = [112.4094, -7.1194];

type TripMap = {
  on(event: string, handler: () => void): void;
  addSource(id: string, source: unknown): void;
  addLayer(layer: unknown): void;
  getSource(id: string): { setData(data: unknown): void } | undefined;
  fitBounds(bounds: [[number, number], [number, number]], options: unknown): void;
  jumpTo(options: unknown): void;
  resize(): void;
};
type TripMarker = { setLngLat(position: [number, number]): TripMarker; addTo(map: unknown): TripMarker; remove(): void };

/**
 * Titik asal dan tujuan pelanggan (Cak Ed, 23 Des 2026): one map on top that shows both points, the road route between them and the
 * ongkir, and under it one row per point. Tapping a row opens a sheet with the saved addresses, address suggestions, "Lokasi Saya",
 * a draggable pin and the region read from the point.
 */
export function tripPlanner(options: { regions: () => RegionOption[]; saved: () => Promise<SavedPlace[]>; onChange: () => void }): TripPlanner {
  let specs: StopSpec[] = [];
  const stops = new Map<TripKey, TripStop>();
  const errors = new Map<TripKey, string>();
  let line: [number, number][] | null = null;

  let map: TripMap | null = null;
  let markerClass: (new (options: unknown) => TripMarker) | null = null;
  const markers = new Map<TripKey, TripMarker>();
  let ready = false;

  const mapHost = h('div', { class: 'ce-trip-map' });
  const fare = h('div', { class: 'ce-trip-fare', role: 'status', hidden: true });
  const mapNote = h('small', { class: 'ce-hint', hidden: true });
  const rows = h('div', { class: 'ce-trip-stops' });
  const root = h('section', { class: 'ce-mp-card ce-trip' }, h('div', { class: 'ce-trip-map-box' }, mapHost, fare), mapNote, rows);

  function drawMap(): void {
    if (!map || !ready || !markerClass) return;
    map.getSource('trip-route')?.setData({ type: 'FeatureCollection', features: line && line.length > 1 ? [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: line } }] : [] });
    const shown: [number, number][] = [];
    for (const key of ['from', 'to'] as const) {
      const at = specs.some((spec) => spec.key === key) ? stops.get(key)?.point : null;
      let marker = markers.get(key);
      if (!at) { marker?.remove(); markers.delete(key); continue; }
      const position: [number, number] = [at.longitude, at.latitude];
      shown.push(position);
      if (marker) marker.setLngLat(position);
      else { marker = new markerClass({ element: markerElement(key === 'from' ? 'origin' : 'to'), anchor: 'center' }).setLngLat(position).addTo(map); markers.set(key, marker); }
    }
    map.resize();
    const all = [...shown, ...(line ?? [])];
    if (shown.length === 1 && all.length === 1) map.jumpTo({ center: shown[0], zoom: 15 });
    else if (all.length > 1) {
      const lng = all.map((item) => item[0]); const lat = all.map((item) => item[1]);
      map.fitBounds([[Math.min(...lng), Math.min(...lat)], [Math.max(...lng), Math.max(...lat)]], { padding: { top: 76, bottom: 52, left: 40, right: 40 }, maxZoom: 16, duration: 0 });
    }
  }

  async function startMap(): Promise<void> {
    try {
      const { data } = await get<MapConfig | null>('public/map-config', { anonymous: true });
      if (!data) throw new Error('no map');
      const library = await loadLibrary();
      // Not interactive: the page scrolls over it, and it always frames the chosen points by itself.
      const created = new library.Map({ container: mapHost, style: data.style_url, center: LAMONGAN, zoom: 13, interactive: false, attributionControl: { compact: true, customAttribution: data.attribution } }) as unknown as TripMap;
      markerClass = library.Marker as unknown as new (options: unknown) => TripMarker;
      map = created;
      created.on('load', () => {
        created.addSource('trip-route', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
        created.addLayer({ id: 'trip-route-casing', type: 'line', source: 'trip-route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#ffffff', 'line-width': 9, 'line-opacity': 0.9 } });
        created.addLayer({ id: 'trip-route-line', type: 'line', source: 'trip-route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#51159b', 'line-width': 5 } });
        ready = true;
        // The source line starts folded behind its "i" button so it does not cover the route.
        mapHost.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show');
        mapHost.querySelector('.maplibregl-ctrl-attrib')?.removeAttribute('open');
        drawMap();
      });
    } catch {
      mapHost.hidden = true;
      mapNote.hidden = false;
      mapNote.textContent = 'Peta Belum Tersedia. Alamat Tetap Bisa Diisi.';
    }
  }

  function drawRows(): void {
    mount(rows, specs.map((spec) => {
      const stop = stops.get(spec.key);
      const error = errors.get(spec.key);
      return h('button', { type: 'button', class: 'ce-trip-stop', 'data-stop': spec.key, 'data-filled': String(Boolean(stop)), 'data-invalid': String(Boolean(error)), onClick: () => open(spec.key) },
        h('span', { class: 'ce-trip-dot', 'aria-hidden': 'true' }),
        h('span', { class: 'ce-trip-stop-text' },
          h('small', null, spec.title),
          h('strong', null, stop ? stop.address : spec.empty),
          stop ? h('span', null, 'Wilayah ' + stop.region + (stop.point ? '' : ' · Titik Di Peta Belum Ada')) : null,
          error ? h('span', { class: 'ce-field-error' }, error) : null),
        h('span', { class: 'ce-trip-edit', 'aria-hidden': 'true' }, stop ? 'Ubah' : 'Pilih'));
    }));
  }

  function set(key: TripKey, value: TripStop): void {
    stops.set(key, value);
    errors.delete(key);
    line = null;
    drawRows();
    drawMap();
    options.onChange();
  }

  function open(key: TripKey): void {
    const spec = specs.find((item) => item.key === key);
    if (!spec) return;
    const current = stops.get(key);
    const address = addressSuggestions(field({ name: key + '_address', label: spec.addressLabel, required: true, multiline: true, maxlength: 500, capitalize: true }));
    const region = field({ name: key + '_region', label: 'Wilayah', required: true, maxlength: 120, placeholder: 'Ketik Nama Wilayah…', capitalize: true });
    const locator = regionLocator(region, { address, mineHint: 'Cari Di Kolom Alamat, Pakai Lokasi Saya, Atau Geser Pin Di Peta.' });
    attachRegionCombobox(region, options.regions);
    attachRegionSuggestion(address, region, () => options.regions().map((item) => item.name), { quietWhenNone: true });
    const apply = (value: { address: string; region: string; point: LatLng | null }): void => {
      address.input.value = value.address; address.setError(null);
      region.input.value = value.region; region.setError(null);
      region.input.dispatchEvent(new Event('change', { bubbles: true }));
      if (value.point) locator.setPoint(value.point, false); else locator.clear();
    };
    const chips = h('div', { class: 'ce-mp-pills', role: 'group', 'aria-label': 'Alamat Tersimpan', hidden: true });
    void options.saved().then((found) => {
      if (!found.length) return;
      chips.hidden = false;
      mount(chips, found.map((place) => h('button', { type: 'button', class: 'ce-mp-pill', onClick: () => apply(place) }, place.label)));
    });
    const done = button('Pakai Titik Ini', { variant: 'primary', icon: 'check', full: true });
    const dialog = openDialog({ title: spec.title, variant: 'sheet', guard: false, body: h('div', { class: 'ce-stack' }, chips, address.root, locator.root), footer: h('div', { class: 'ce-stack ce-mp-dialog-actions' }, done) });
    done.addEventListener('click', () => {
      address.setError(null); region.setError(null);
      if (address.value().length < 5) { address.setError('Tulis Alamat Atau Patokan, Minimal 5 Huruf.'); address.input.focus(); return; }
      if (!region.value()) { region.setError('Pilih Wilayah.'); region.input.focus(); return; }
      const at = locator.point();
      dialog.close();
      set(key, { address: address.value(), region: region.value(), point: at ? { latitude: Number(at.latitude.toFixed(6)), longitude: Number(at.longitude.toFixed(6)) } : null });
    });
    if (current) apply(current);
  }

  void startMap();
  return {
    root,
    stop: (key) => stops.get(key) ?? null,
    fill: (key, value) => { if (!stops.has(key)) set(key, value); },
    setStops: (next) => { specs = next; stops.clear(); errors.clear(); line = null; fare.hidden = true; drawRows(); drawMap(); },
    drawRoute: (next) => { line = next; drawMap(); },
    setFare: (text) => { fare.hidden = !text; mount(fare, text ? [icon('pin', { size: 14 }), h('strong', null, text)] : []); },
    setError: (key, message) => { if (message) errors.set(key, message); else errors.delete(key); drawRows(); },
    open,
  };
}

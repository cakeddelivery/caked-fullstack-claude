import { button, type Field } from './components.js';
import { h } from './dom.js';
import { icon } from './icons.js';
import { loadLibrary } from './live-map.js';
import { markerElement } from './route-trial-map.js';

export type LatLng = { latitude: number; longitude: number };
export type LocationPickerField = Field & { input: HTMLInputElement; value: () => string; current: () => LatLng | null; /** Moves the map (and the pin under it) to a point, e.g. a searched place; the customer can still drag the map afterwards. */ setPoint: (point: LatLng) => void; /** Draws the road route of the trip on this map (Cak Ed, 14 Des 2026): a purple line plus the origin dot. The pin under the centre stays the destination and the map does not move. */ setRoute: (line: [number, number][] | null, origin: LatLng | null) => void };

// Lamongan is the default view when the phone gives no location (Owner, 5 Okt 2026: the pin starts at the phone's location).
const FALLBACK_CENTER: LatLng = { latitude: -7.1194, longitude: 112.4094 };

type PickerMap = {
  on(event: string, handler: () => void): void;
  getCenter(): { lat: number; lng: number };
  jumpTo(options: { center: [number, number]; zoom?: number }): void;
  remove(): void;
  addSource(id: string, source: unknown): void;
  addLayer(layer: unknown): void;
  getSource(id: string): { setData(data: unknown): void } | undefined;
  project(position: [number, number]): { x: number; y: number };
  getZoom(): number;
  getContainer(): HTMLElement;
};
type OriginMarker = { setLngLat(position: [number, number]): OriginMarker; addTo(map: unknown): OriginMarker; remove(): void };

/**
 * Pin on a map: the map moves under a fixed centre pin, and the centre is the outlet's location. It starts at the phone's
 * current location, with a button to jump back to it. Without a map (no WebGL, or the library fails) it falls back to
 * two number boxes, so registration never stops on the map.
 */
export function locationPicker(options: { label: string; hint: string; styleUrl: string | null; attribution: string | null; onChange?: (point: LatLng | null) => void; simple?: boolean }): LocationPickerField {
  let current: LatLng | null = null;
  let map: PickerMap | null = null;
  let markerClass: (new (options: unknown) => OriginMarker) | null = null;
  let originMarker: OriginMarker | null = null;
  let route: { line: [number, number][] | null; origin: LatLng | null } = { line: null, origin: null };
  let routeReady = false;
  let fitPending = false; // zoom out once to show the whole route: after a new origin or after the pin is placed (search, saved address)
  const status = h('small', { class: 'ce-hint', role: 'status' }, 'Titik Lokasi Belum Dipilih.');
  const errorNode = h('small', { class: 'ce-field-error' });
  const hidden = h('input', { type: 'hidden', name: 'pin' }) as HTMLInputElement;

  const setCurrent = (point: LatLng | null): void => {
    current = point;
    hidden.value = point ? point.latitude.toFixed(6) + ',' + point.longitude.toFixed(6) : '';
    status.textContent = point ? 'Titik: ' + point.latitude.toFixed(6) + ', ' + point.longitude.toFixed(6) : 'Titik Lokasi Belum Dipilih.';

    options.onChange?.(point);
  };

  const mapHost = h('div', { class: 'ce-location-map' });
  const centerPin = h('span', { class: 'ce-location-center', 'aria-hidden': 'true' }, icon('pin', { size: 32 }));
  const numbers = h('div', { class: 'ce-location-numbers', hidden: true });
  const latBox = h('input', { type: 'number', step: 'any', inputmode: 'decimal', 'aria-label': 'Lintang' }) as HTMLInputElement;
  const lngBox = h('input', { type: 'number', step: 'any', inputmode: 'decimal', 'aria-label': 'Bujur' }) as HTMLInputElement;
  const applyNumbers = (): void => {
    if (latBox.value && lngBox.value) setCurrent({ latitude: Number(latBox.value), longitude: Number(lngBox.value) });
  };
  latBox.addEventListener('change', applyNumbers);
  lngBox.addEventListener('change', applyNumbers);
  numbers.append(h('label', null, 'Lintang', latBox), h('label', null, 'Bujur', lngBox));

  const moveTo = (point: LatLng): void => {
    if (map) map.jumpTo({ center: [point.longitude, point.latitude], zoom: 16 });
    fitPending = true;
    setCurrent(point);
    latBox.value = String(point.latitude); lngBox.value = String(point.longitude);
  };

  const useMyLocation = (): void => {
    if (!navigator.geolocation) { status.textContent = 'Lokasi Tidak Tersedia Di Perangkat Ini. Isi Koordinat Secara Manual.'; numbers.hidden = false; return; }
    status.textContent = 'Mencari Lokasi Anda…';
    navigator.geolocation.getCurrentPosition(
      (position) => moveTo({ latitude: position.coords.latitude, longitude: position.coords.longitude }),
      () => { status.textContent = 'Lokasi Belum Diizinkan. Geser Peta Ke Posisi Outlet, Atau Isi Koordinat.'; },
      { enableHighAccuracy: true, timeout: 12_000, maximumAge: 60_000 },
    );
  };
  const locateButton = button('Pakai Lokasi Saya', { variant: 'secondary', icon: 'pin', full: true, onClick: () => useMyLocation() });

  // Zooms out (never in) until the whole route fits, keeping the centre where it is: the centre is the destination pin, so it must not move.
  const fitRoute = (target: PickerMap, line: [number, number][]): boolean => {
    const box = target.getContainer();
    const halfWidth = box.clientWidth / 2 - 36; const halfHeight = box.clientHeight / 2 - 36;
    if (halfWidth <= 0 || halfHeight <= 0) return false; // map not visible yet: try again on the next draw
    const centre = target.getCenter();
    const middle = target.project([centre.lng, centre.lat]);
    let ratio = 1;
    for (const position of line) {
      const at = target.project(position);
      ratio = Math.max(ratio, Math.abs(at.x - middle.x) / halfWidth, Math.abs(at.y - middle.y) / halfHeight);
    }
    if (ratio > 1) target.jumpTo({ center: [centre.lng, centre.lat], zoom: Math.max(3, target.getZoom() - Math.log2(ratio)) });
    return true;
  };

  const drawRoute = (): void => {
    if (!map || !routeReady || !markerClass) return;
    const { line, origin } = route;
    map.getSource('lp-route')?.setData({ type: 'FeatureCollection', features: line && line.length > 1 ? [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: line } }] : [] });
    if (origin && line && line.length > 1) {
      if (originMarker) originMarker.setLngLat([origin.longitude, origin.latitude]);
      else originMarker = new markerClass({ element: markerElement('origin'), anchor: 'center' }).setLngLat([origin.longitude, origin.latitude]).addTo(map);
      if (fitPending && fitRoute(map, line)) fitPending = false;
    } else if (originMarker) { originMarker.remove(); originMarker = null; }
  };

  // Start at the phone's location; without permission the map still opens at the fallback centre.
  const start = async (): Promise<void> => {
    try {
      if (!options.styleUrl) throw new Error('no style');
      const library = await loadLibrary();
      const center = current ?? FALLBACK_CENTER;
      const created = new library.Map({ container: mapHost, style: options.styleUrl, center: [center.longitude, center.latitude], zoom: current ? 16 : 14, attributionControl: { compact: true, customAttribution: options.attribution ?? undefined } }) as unknown as PickerMap;
      map = created;
      markerClass = library.Marker as unknown as new (options: unknown) => OriginMarker;
      created.on('load', () => {
        created.addSource('lp-route', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
        created.addLayer({ id: 'lp-route-casing', type: 'line', source: 'lp-route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#ffffff', 'line-width': 9, 'line-opacity': 0.9 } });
        created.addLayer({ id: 'lp-route-line', type: 'line', source: 'lp-route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#51159b', 'line-width': 5 } });
        routeReady = true;
        drawRoute();
      });
      created.on('moveend', () => { const point = created.getCenter(); setCurrent({ latitude: point.lat, longitude: point.lng }); latBox.value = String(point.lat); lngBox.value = String(point.lng); });
      if (!current) useMyLocation(); // a searched place or saved address already set the pin
    } catch {
      numbers.hidden = options.simple === true;
      status.textContent = options.simple ? 'Peta Belum Tersedia. Pilih Region Dari Daftar.' : 'Peta Belum Tersedia. Isi Koordinat Outlet, Atau Pakai Lokasi Saya.';
    }
  };

  const root = h('div', { class: 'ce-field ce-location-field' },
    h('label', null, options.label),
    h('div', { class: 'ce-location-box' }, mapHost, centerPin),
    numbers,
    // simple (driver Order Baru, Cak Ed 30 Nov 2026): only the map, no Lintang/Bujur boxes and no Lokasi Saya.
    options.simple ? null : locateButton,
    status, hidden, errorNode,
    h('small', { class: 'ce-hint' }, options.hint));
  void start();

  return {
    root, input: hidden, name: 'pin',
    value: () => hidden.value,
    current: () => current,
    setPoint: (point: LatLng) => { moveTo(point); },
    setRoute: (line, origin) => {
      const before = route.origin;
      if (origin && (!before || before.latitude !== origin.latitude || before.longitude !== origin.longitude)) fitPending = true;
      route = { line, origin }; drawRoute();
    },
    setError(message) { errorNode.textContent = message ?? ''; },
  } as LocationPickerField;
}

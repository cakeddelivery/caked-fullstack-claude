import { h } from './dom.js';
import { button } from './components.js';
import { loadLibrary } from './live-map.js';

export type LatLng = { latitude: number; longitude: number };
export type PointKey = 'origin' | 'via' | 'to';
export const POINT_LABEL: Record<PointKey, string> = { origin: 'Asal (0)', via: 'Tempat B (Opsional)', to: 'Tujuan (C)' };
const POINT_LETTER: Record<PointKey, string> = { origin: '0', via: 'B', to: 'C' };

export type LngLat = [number, number];
export type RMarker = { setLngLat(position: LngLat): RMarker; addTo(map: RMap): RMarker; remove(): void; getLngLat(): { lng: number; lat: number }; on(event: string, handler: () => void): void };
export type RMap = {
  on(event: string, handler: (payload: { lngLat: { lng: number; lat: number } }) => void): void;
  addSource(id: string, source: unknown): void; addLayer(layer: unknown): void;
  getSource(id: string): { setData(data: unknown): void } | undefined;
  fitBounds(bounds: [LngLat, LngLat], options: unknown): void; addControl(control: unknown, position?: string): void;
};
export type RLibrary = { Map: new (options: unknown) => RMap; Marker: new (options: unknown) => RMarker; NavigationControl: new (options?: unknown) => unknown };

const FINISH_FLAG_SVG = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M6 3v18" stroke="#fff" stroke-width="2" stroke-linecap="round"/><path d="M7 4h12v9H7z" fill="#fff"/><path d="M7 4h4v3H7zM15 4h4v3h-4zM11 7h4v3h-4zM7 10h4v3H7zM15 10h4v3h-4z" fill="#51159b"/></svg>';

/** Marker look per point: 0 a pulsing purple circle with a white dot in the middle, B a floating violet diamond, C a bouncing purple circle with a finish flag (each animated by CSS on the inner span, never on the marker root MapLibre positions). */
export function markerElement(key: PointKey, text?: string): HTMLElement {
  const inner = h('span', { class: 'ce-route-pin-shape' });
  if (key === 'via') inner.append(h('b', null, text ?? POINT_LETTER.via));
  else if (key === 'to') inner.innerHTML = FINISH_FLAG_SVG; // constant markup, no user input
  else inner.append(h('i', { class: 'ce-route-pin-dot' }));
  return h('div', { class: 'ce-route-pin ce-route-pin-' + key, title: POINT_LABEL[key] }, h('span', { class: 'ce-route-pin-ring' }), inner);
}

export type RouteTrialMap = {
  root: HTMLElement;
  point: (key: PointKey) => LatLng | null;
  clearVia: () => void;
  drawRoute: (line: LngLat[] | null) => void;
  onChange: (handler: (key: PointKey, point: LatLng | null) => void) => void;
  active: () => PointKey;
};

/**
 * One map for the whole trial (Cak Ed, 8 Des 2026): tap the map to place the active point (Asal 0, Tujuan C, and an optional Tempat B between them),
 * drag a pin to adjust, and the road route is drawn as a thick purple line. Pins are distinct and animated.
 */
export function routeTrialMap(options: { styleUrl: string | null; attribution: string | null }): RouteTrialMap {
  const points: Partial<Record<PointKey, LatLng>> = {};
  const markers: Partial<Record<PointKey, RMarker>> = {};
  const handlers: ((key: PointKey, point: LatLng | null) => void)[] = [];
  let active: PointKey = 'origin';
  let map: RMap | null = null;
  let lib: RLibrary | null = null;
  let pendingLine: LngLat[] | null = null;
  const status = h('small', { class: 'ce-hint', role: 'status' }, 'Pilih Asal Lalu Ketuk Peta. Pin Bisa Digeser.');
  const mapHost = h('div', { class: 'ce-route-map' });
  const toggles = new Map<PointKey, HTMLButtonElement>();

  const syncToggles = (): void => {
    for (const [key, node] of toggles) { node.classList.toggle('is-active', key === active); node.setAttribute('aria-pressed', String(key === active)); }
    status.textContent = 'Ketuk Peta Untuk Menaruh ' + POINT_LABEL[active] + '. Pin Bisa Digeser.';
  };
  const choose = (key: PointKey): void => { active = key; syncToggles(); };
  const emit = (key: PointKey): void => { for (const handler of handlers) handler(key, points[key] ?? null); };

  const place = (key: PointKey, at: LatLng): void => {
    points[key] = at;
    if (!map || !lib) return;
    if (markers[key]) markers[key]!.setLngLat([at.longitude, at.latitude]);
    else {
      const marker = new lib.Marker({ element: markerElement(key), draggable: true, anchor: key === 'to' ? 'bottom' : 'center' });
      marker.setLngLat([at.longitude, at.latitude]).addTo(map);
      marker.on('dragend', () => { const next = marker.getLngLat(); points[key] = { latitude: next.lat, longitude: next.lng }; emit(key); });
      markers[key] = marker;
    }
    emit(key);
  };

  const buttons = (['origin', 'to', 'via'] as PointKey[]).map((key) => {
    const node = button(POINT_LABEL[key], { size: 'sm', variant: 'ghost', onClick: () => choose(key) });
    node.classList.add('ce-route-toggle');
    toggles.set(key, node);
    return node;
  });
  const clearVia = (): void => {
    markers.via?.remove(); delete markers.via; delete points.via; emit('via');
  };
  const removeVia = button('Hapus Tempat B', { size: 'sm', variant: 'ghost', onClick: () => clearVia() });

  const applyLine = (line: LngLat[] | null): void => {
    const source = map?.getSource('rf-route');
    if (!source) { pendingLine = line; return; }
    source.setData({ type: 'FeatureCollection', features: line && line.length > 1 ? [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: line } }] : [] });
    if (line && line.length > 1 && map) {
      const lngs = line.map((p) => p[0]); const lats = line.map((p) => p[1]);
      map.fitBounds([[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]], { padding: 70, duration: 700, maxZoom: 16 });
    }
  };

  const start = async (): Promise<void> => {
    try {
      if (!options.styleUrl) throw new Error('no style');
      lib = (await loadLibrary()) as unknown as RLibrary;
      const created = new lib.Map({
        container: mapHost, style: options.styleUrl, center: [112.4094, -7.1194], zoom: 12, cooperativeGestures: true,
        attributionControl: { compact: true, customAttribution: options.attribution ?? undefined },
      });
      map = created;
      created.addControl(new lib.NavigationControl({ showCompass: false }), 'top-right');
      created.on('load', () => {
        created.addSource('rf-route', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
        // White casing under the purple line keeps it readable on any map colour.
        created.addLayer({ id: 'rf-route-casing', type: 'line', source: 'rf-route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#ffffff', 'line-width': 10, 'line-opacity': 0.9 } });
        created.addLayer({ id: 'rf-route-line', type: 'line', source: 'rf-route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#51159b', 'line-width': 6 } });
        if (pendingLine) { applyLine(pendingLine); pendingLine = null; }
      });
      created.on('click', (event) => {
        place(active, { latitude: event.lngLat.lat, longitude: event.lngLat.lng });
        if (active === 'origin' && !points.to) choose('to');
      });
    } catch {
      status.textContent = 'Peta Belum Tersedia Di Perangkat Ini.';
    }
  };

  const root = h('div', { class: 'ce-stack' },
    h('div', { class: 'ce-route-toggles', role: 'group', 'aria-label': 'Titik Yang Ditaruh' }, ...buttons, removeVia),
    h('div', { class: 'ce-route-map-box' }, mapHost), status);
  syncToggles();
  void start();

  return {
    root, point: (key) => points[key] ?? null, clearVia, drawRoute: applyLine, active: () => active,
    onChange: (handler) => { handlers.push(handler); },
  };
}

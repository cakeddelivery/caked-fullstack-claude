import { h } from './dom.js';
import { loadLibrary } from './live-map.js';
import { markerElement, type LatLng, type LngLat, type RLibrary, type RMap, type RMarker } from './route-trial-map.js';

export type RoutePreviewMap = {
  root: HTMLElement;
  /** Shows the pins and the purple road line; hides the whole map until both points exist. */
  update: (from: LatLng | null, to: LatLng | null, line: LngLat[] | null) => void;
};

/**
 * Read-only map of the customer's trip (Cak Ed, 14 Des 2026): the origin dot, the destination finish flag and the purple road line between them,
 * fitted to the screen. It only draws; the points are set by the address pickers above it.
 */
export function routePreviewMap(options: { styleUrl: string | null; attribution: string | null }): RoutePreviewMap {
  const mapHost = h('div', { class: 'ce-route-map ce-route-preview' });
  const root = h('div', { class: 'ce-route-map-box', hidden: true }, mapHost);
  let map: RMap | null = null;
  let lib: RLibrary | null = null;
  let ready = false;
  let latest: { from: LatLng | null; to: LatLng | null; line: LngLat[] | null } = { from: null, to: null, line: null };
  const markers: Partial<Record<'origin' | 'to', RMarker>> = {};

  const apply = (): void => {
    if (!map || !lib || !ready) return;
    const { from, to, line } = latest;
    const set = (key: 'origin' | 'to', at: LatLng | null): void => {
      if (!at) { markers[key]?.remove(); delete markers[key]; return; }
      if (!markers[key]) markers[key] = new lib!.Marker({ element: markerElement(key), anchor: key === 'to' ? 'bottom' : 'center' }).setLngLat([at.longitude, at.latitude]).addTo(map!);
      else markers[key]!.setLngLat([at.longitude, at.latitude]);
    };
    set('origin', from); set('to', to);
    map.getSource('rp-route')?.setData({ type: 'FeatureCollection', features: line && line.length > 1 ? [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: line } }] : [] });
    const all: LngLat[] = [...(line && line.length > 1 ? line : []), ...(from ? [[from.longitude, from.latitude] as LngLat] : []), ...(to ? [[to.longitude, to.latitude] as LngLat] : [])];
    if (all.length) {
      const lngs = all.map((p) => p[0]); const lats = all.map((p) => p[1]);
      map.fitBounds([[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]], { padding: 50, duration: 600, maxZoom: 16 });
    }
  };

  const start = async (): Promise<void> => {
    try {
      if (!options.styleUrl) throw new Error('no style');
      lib = (await loadLibrary()) as unknown as RLibrary;
      const center: LngLat = latest.from ? [latest.from.longitude, latest.from.latitude] : [112.4094, -7.1194];
      const created = new lib.Map({ container: mapHost, style: options.styleUrl, center, zoom: 13, cooperativeGestures: true, attributionControl: { compact: true, customAttribution: options.attribution ?? undefined } });
      map = created;
      created.on('load', () => {
        created.addSource('rp-route', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
        created.addLayer({ id: 'rp-route-casing', type: 'line', source: 'rp-route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#ffffff', 'line-width': 9, 'line-opacity': 0.9 } });
        created.addLayer({ id: 'rp-route-line', type: 'line', source: 'rp-route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#51159b', 'line-width': 5 } });
        ready = true;
        apply();
      });
    } catch { root.hidden = true; }
  };

  return {
    root,
    update(from, to, line) {
      latest = { from, to, line };
      root.hidden = !(from && to);
      if (!from || !to) { apply(); return; }
      if (!map) void start(); else apply();
    },
  };
}

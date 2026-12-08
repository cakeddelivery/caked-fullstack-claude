import { h } from './dom.js';
import { button } from './components.js';
import { loadLibrary } from './live-map.js';
import { markerElement, type LngLat, type RLibrary, type RMap, type RMarker } from './route-trial-map.js';

export type LatLng = { latitude: number; longitude: number };
export const ORIGIN_KEY = 'P0';
export const DESTINATION_KEY = 'D0';

type Row = { key: string; label: string; removable: boolean };

export type PlacePoints = {
  root: HTMLElement;
  /** The point of every row, null when it is not placed yet. */
  origin: () => LatLng | null;
  destination: () => LatLng | null;
  /** Added places in the order they were added, with their stable key (X1, X2, ...). */
  extras: () => { key: string; point: LatLng | null }[];
  onChange: (handler: () => void) => void;
  drawRoute: (line: LngLat[] | null) => void;
  clear: () => void;
};

/**
 * Cek Ongkir, metode Titik Koordinat (Cak Ed, 8 Des 2026): one map with a row per point: Titik Nol, Tujuan and any number of Tempat Tambahan.
 * Choose a row, tap the map to place its pin, drag a pin to adjust. The road route to the final destination is drawn as a purple line.
 */
export function placePoints(options: { styleUrl: string | null; attribution: string | null }): PlacePoints {
  const rows: Row[] = [{ key: ORIGIN_KEY, label: 'Titik Nol (0)', removable: false }, { key: DESTINATION_KEY, label: 'Tujuan', removable: false }];
  const points = new Map<string, LatLng>();
  const markers = new Map<string, RMarker>();
  const handlers: (() => void)[] = [];
  let active = ORIGIN_KEY;
  let counter = 0;
  let map: RMap | null = null;
  let lib: RLibrary | null = null;
  let pendingLine: LngLat[] | null = null;
  const status = h('small', { class: 'ce-hint', role: 'status' });
  const mapHost = h('div', { class: 'ce-route-map' });
  const list = h('div', { class: 'ce-route-chips' });
  const emit = (): void => { for (const handler of handlers) handler(); };

  const pinKind = (key: string): 'origin' | 'via' | 'to' => (key === ORIGIN_KEY ? 'origin' : key === DESTINATION_KEY ? 'to' : 'via');
  const pinText = (key: string): string => String(Math.max(1, rows.filter((row) => row.removable).findIndex((row) => row.key === key) + 1));
  const writePoint = (key: string, at: LatLng): void => {
    points.set(key, at);
    if (!map || !lib) return;
    const existing = markers.get(key);
    if (existing) { existing.setLngLat([at.longitude, at.latitude]); return; }
    const kind = pinKind(key);
    const marker = new lib.Marker({ element: markerElement(kind, kind === 'via' ? pinText(key) : undefined), draggable: true, anchor: kind === 'to' ? 'bottom' : 'center' });
    marker.setLngLat([at.longitude, at.latitude]).addTo(map);
    marker.on('dragend', () => { const next = marker.getLngLat(); points.set(key, { latitude: next.lat, longitude: next.lng }); render(); emit(); });
    markers.set(key, marker);
  };
  const place = (key: string, at: LatLng): void => {
    writePoint(key, at);
    // After the titik nol comes the tujuan; after that the next empty row, if any.
    const next = rows.find((row) => !points.has(row.key));
    if (next) active = next.key;
    render(); emit();
  };

  function render(): void {
    // One wrapping row of chips (Cak Ed, 8 Des 2026): tap a chip to put its point on the map; a check mark shows a point is set; the x removes an added place.
    const items = rows.map((row) => {
      const at = points.get(row.key);
      const choose = h('button', { type: 'button', class: 'ce-route-chip-btn', 'aria-pressed': String(row.key === active), title: at ? at.latitude.toFixed(6) + ', ' + at.longitude.toFixed(6) : 'Belum dipilih' }, row.label + (at ? ' ✓' : ''));
      choose.addEventListener('click', () => { active = row.key; render(); });
      const chip = h('span', { class: 'ce-route-chip' + (row.key === active ? ' is-active' : '') }, choose);
      if (row.removable) {
        const remove = h('button', { type: 'button', class: 'ce-route-chip-x', 'aria-label': 'Hapus ' + row.label }, '×');
        remove.addEventListener('click', () => removeRow(row.key));
        chip.append(remove);
      }
      return chip;
    });
    list.replaceChildren(...items);
    const current = rows.find((row) => row.key === active);
    status.textContent = 'Ketuk Peta Untuk Menaruh ' + (current?.label ?? '') + '. Pin Bisa Digeser.';
  }
  function removeRow(key: string): void {
    const at = rows.findIndex((row) => row.key === key);
    if (at < 0) return;
    rows.splice(at, 1);
    points.delete(key);
    markers.get(key)?.remove(); markers.delete(key);
    if (active === key) active = rows[Math.min(at, rows.length - 1)]!.key;
    // Pin numbers follow the rows, so redraw the remaining extra pins.
    for (const [other, marker] of [...markers]) {
      if (pinKind(other) !== 'via') continue;
      const position = marker.getLngLat();
      marker.remove(); markers.delete(other);
      writePoint(other, { latitude: position.lat, longitude: position.lng });
    }
    render(); emit();
  }
  const addRow = (): void => {
    counter += 1;
    const key = 'X' + String(counter);
    rows.push({ key, label: 'Tempat ' + String(rows.filter((row) => row.removable).length + 1), removable: true });
    active = key;
    // Later rows keep a readable name after a removal.
    let n = 0; for (const row of rows) if (row.removable) { n += 1; row.label = 'Tempat ' + String(n); }
    render();
  };

  const applyLine = (line: LngLat[] | null): void => {
    const source = map?.getSource('pp-route');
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
        created.addSource('pp-route', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
        created.addLayer({ id: 'pp-route-casing', type: 'line', source: 'pp-route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#ffffff', 'line-width': 10, 'line-opacity': 0.9 } });
        created.addLayer({ id: 'pp-route-line', type: 'line', source: 'pp-route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#51159b', 'line-width': 6 } });
        if (pendingLine) { applyLine(pendingLine); pendingLine = null; }
        for (const [key, at] of points) writePoint(key, at);
      });
      created.on('click', (event) => place(active, { latitude: event.lngLat.lat, longitude: event.lngLat.lng }));
    } catch {
      status.textContent = 'Peta Belum Tersedia Di Perangkat Ini.';
    }
  };

  const root = h('div', { class: 'ce-stack' }, list, button('Tambah Tempat', { icon: 'plus', variant: 'ghost', size: 'sm', onClick: () => addRow() }),
    h('div', { class: 'ce-route-map-box' }, mapHost), status);
  render();
  void start();

  return {
    root,
    origin: () => points.get(ORIGIN_KEY) ?? null,
    destination: () => points.get(DESTINATION_KEY) ?? null,
    extras: () => rows.filter((row) => row.removable).map((row) => ({ key: row.key, point: points.get(row.key) ?? null })),
    onChange: (handler) => { handlers.push(handler); },
    drawRoute: applyLine,
    clear: () => {
      for (const marker of markers.values()) marker.remove();
      markers.clear(); points.clear();
      for (let i = rows.length - 1; i >= 0; i -= 1) if (rows[i]!.removable) rows.splice(i, 1);
      active = ORIGIN_KEY; applyLine(null); render(); emit();
    },
  };
}

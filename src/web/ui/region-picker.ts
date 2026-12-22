import { get } from './api.js';
import { badge, button, friendlyError } from './components.js';
import { h, mount } from './dom.js';
import { loadLibrary, type MapConfig } from './live-map.js';

/**
 * Peta Region while adding a region to Master Ongkir (Cak Ed, 23 Nov 2026). A region is not always a desa, so the admin gets the public
 * boundaries that fit the name (desa first, then the kecamatan), picks one on the map, or draws the boundary by hand. Leaving it empty is
 * allowed: the region then waits in Peta Region > Belum Dipetakan.
 */
type Geometry = { type: 'Polygon'; coordinates: number[][][] } | { type: 'MultiPolygon'; coordinates: number[][][][] };
type Suggestion = { source_ref: string; name: string; level: 'Desa' | 'Kecamatan'; kecamatan: string | null; kabupaten: string | null; score: number; geometry: Geometry };
export type RegionPick = { geometry: Geometry; source_ref: string | null; source_name: string | null; label: string };
type LngLat = [number, number];
type MapApi = {
  on(event: string, handler: (event: { lngLat: { lng: number; lat: number } }) => void): void; addSource(id: string, source: unknown): void; addLayer(layer: unknown): void;
  getSource(id: string): { setData(data: unknown): void } | undefined; fitBounds(bounds: [LngLat, LngLat], options: unknown): void; getCanvas(): HTMLCanvasElement; remove(): void; loaded(): boolean;
};
const EMPTY = { type: 'FeatureCollection', features: [] };
const CENTER: LngLat = [112.4167, -7.1167];

function boundsOf(geometry: Geometry): [LngLat, LngLat] {
  const points = (geometry.type === 'Polygon' ? geometry.coordinates : geometry.coordinates.flat()).flat() as number[][];
  const lngs = points.map((point) => point[0]!); const lats = points.map((point) => point[1]!);
  return [[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]];
}

export function regionPicker(regionName: () => string): { root: HTMLElement; value: () => RegionPick | null; destroy: () => void } {
  let pick: RegionPick | null = null;
  let suggestions: Suggestion[] = [];
  let drawing: LngLat[] | null = null;
  let map: MapApi | null = null;
  let ready: Promise<MapApi | null> | null = null;

  const status = h('p', { class: 'ce-hint ce-desc-hide', role: 'status' }, 'Opsional. Cari Otomatis Dari Data Publik Atau Gambar Manual. Bila Dikosongkan, Region Muncul Di Peta Region > Belum Dipetakan.');
  const list = h('div', { class: 'ce-stack' });
  const drawBar = h('div', { class: 'ce-actions', hidden: true });
  const canvas = h('div', { class: 'ce-region-map ce-region-map-small', role: 'application', 'aria-label': 'Peta Region Baru', hidden: true });
  const chosen = h('p', { class: 'ce-inline-notice', hidden: true });

  const show = (data: unknown) => map?.getSource('suggest')?.setData(data);
  function paint(): void {
    show({ type: 'FeatureCollection', features: suggestions.map((item) => ({ type: 'Feature', properties: { picked: pick?.source_ref === item.source_ref ? 1 : 0, name: item.name }, geometry: item.geometry })) });
    const points = drawing ?? [];
    map?.getSource('draft')?.setData(points.length < 2 ? (pick && !pick.source_ref ? { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: pick.geometry }] } : EMPTY)
      : { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: points.length >= 3 ? { type: 'Polygon', coordinates: [[...points, points[0]!]] } : { type: 'LineString', coordinates: points } }] });
    chosen.hidden = !pick; chosen.textContent = pick ? 'Peta Dipilih: ' + pick.label : '';
  }

  async function ensureMap(): Promise<MapApi | null> {
    ready ??= (async () => {
      canvas.hidden = false;
      try {
        const config = (await get<MapConfig | null>('public/map-config')).data;
        if (!config) { mount(canvas, h('p', { class: 'ce-hint ce-keep' }, 'Server Peta Belum Diatur.')); return null; }
        const lib = await loadLibrary();
        const instance = new lib.Map({ container: canvas, style: config.style_url, center: CENTER, zoom: 10, attributionControl: { compact: true }, cooperativeGestures: true }) as unknown as MapApi;
        await new Promise<void>((resolve) => instance.on('load', () => resolve()));
        instance.addSource('suggest', { type: 'geojson', data: EMPTY });
        instance.addLayer({ id: 'suggest-fill', type: 'fill', source: 'suggest', paint: { 'fill-color': ['case', ['==', ['get', 'picked'], 1], '#6834a6', '#f59b46'], 'fill-opacity': ['case', ['==', ['get', 'picked'], 1], 0.3, 0.12] } });
        instance.addLayer({ id: 'suggest-line', type: 'line', source: 'suggest', paint: { 'line-color': ['case', ['==', ['get', 'picked'], 1], '#6834a6', '#f59b46'], 'line-width': ['case', ['==', ['get', 'picked'], 1], 2.5, 1.2] } });
        instance.addSource('draft', { type: 'geojson', data: EMPTY });
        instance.addLayer({ id: 'draft-fill', type: 'fill', source: 'draft', filter: ['==', '$type', 'Polygon'], paint: { 'fill-color': '#ad3344', 'fill-opacity': 0.2 } });
        instance.addLayer({ id: 'draft-line', type: 'line', source: 'draft', paint: { 'line-color': '#ad3344', 'line-width': 2.5, 'line-dasharray': [2, 1] } });
        instance.on('click', (event) => { if (!drawing) return; drawing.push([event.lngLat.lng, event.lngLat.lat]); renderDrawBar(); paint(); });
        map = instance;
        return instance;
      } catch { mount(canvas, h('p', { class: 'ce-hint ce-keep' }, 'Peta Tidak Bisa Dimuat. Region Tetap Bisa Disimpan Tanpa Peta.')); return null; }
    })();
    return ready;
  }

  function use(item: Suggestion): void {
    drawing = null; renderDrawBar();
    pick = { geometry: item.geometry, source_ref: item.source_ref, source_name: item.name, label: item.level + ' ' + item.name + (item.level === 'Desa' && item.kecamatan ? ', Kec. ' + item.kecamatan : '') + ' (Data Publik)' };
    map?.fitBounds(boundsOf(item.geometry), { padding: 32, maxZoom: 15, duration: 400 });
    renderList(); paint();
  }

  function renderList(): void {
    mount(list, ...suggestions.map((item) => h('div', { class: 'ce-actions' },
      h('span', null, h('strong', null, item.level + ' ' + item.name), item.kecamatan && item.level === 'Desa' ? ' · Kec. ' + item.kecamatan : '', item.kabupaten ? ' · ' + item.kabupaten : ''),
      badge(item.score + '%', item.score >= 95 ? 'success' : item.score >= 85 ? 'warning' : 'neutral'),
      button(pick?.source_ref === item.source_ref ? 'Dipakai' : 'Pakai Peta Ini', { size: 'sm', variant: pick?.source_ref === item.source_ref ? 'primary' : 'secondary', icon: 'check', onClick: () => use(item) }))));
  }

  function renderDrawBar(): void {
    drawBar.hidden = !drawing;
    if (!drawing) return;
    mount(drawBar,
      h('span', { class: 'ce-hint' }, drawing.length + ' Titik. Ketuk Peta Untuk Menambah Titik.'),
      button('Hapus Titik Terakhir', { size: 'sm', onClick: () => { drawing?.pop(); renderDrawBar(); paint(); } }),
      button('Batal', { size: 'sm', variant: 'ghost', onClick: () => { drawing = null; map?.getCanvas().style.setProperty('cursor', ''); renderDrawBar(); paint(); } }),
      button('Pakai Gambar Ini', { size: 'sm', variant: 'primary', icon: 'check', onClick: () => {
        if (!drawing || drawing.length < 3) { status.textContent = 'Minimal 3 Titik Untuk Membentuk Batas.'; return; }
        pick = { geometry: { type: 'Polygon', coordinates: [[...drawing, drawing[0]!]] }, source_ref: null, source_name: null, label: 'Digambar Manual (' + drawing.length + ' Titik)' };
        drawing = null; map?.getCanvas().style.setProperty('cursor', ''); renderDrawBar(); renderList(); paint();
      } }));
  }

  const search = button('Cari Peta Otomatis', { size: 'sm', icon: 'search', onClick: () => { void (async () => {
    const name = regionName().trim();
    if (name.length < 3) { status.textContent = 'Tulis Nama Region Dulu, Contoh: Sukorame, Lamongan, Lamongan.'; return; }
    search.disabled = true; status.textContent = 'Mencari Di Data Publik. Bisa Sampai 1 Menit Bila Server Peta Sibuk.';
    void ensureMap();
    try {
      const { data } = await get<{ items: Suggestion[]; searched: string }>('admin/region-map/suggest?name=' + encodeURIComponent(name), { timeoutMs: 240_000 });
      suggestions = data.items;
      status.textContent = suggestions.length ? suggestions.length + ' Peta Ditemukan' + (data.searched ? ' Di ' + data.searched : '') + '. Pilih Yang Benar, Atau Gambar Manual.' : 'Tidak Ada Peta Yang Cocok Di Data Publik' + (data.searched ? ' (' + data.searched + ')' : '') + '. Silakan Gambar Manual.';
      await ensureMap();
      const best = suggestions[0];
      if (best && best.level === 'Desa' && best.score === 100 && !pick) use(best);
      else { renderList(); paint(); if (best) map?.fitBounds(boundsOf(best.geometry), { padding: 32, maxZoom: 14, duration: 400 }); }
    } catch (error) { status.textContent = friendlyError(error as never) + ' Anda Tetap Bisa Gambar Manual.'; }
    finally { search.disabled = false; }
  })(); } });
  const draw = button('Gambar Manual', { size: 'sm', icon: 'pin', onClick: () => { void (async () => {
    const instance = await ensureMap();
    if (!instance) return;
    drawing = []; instance.getCanvas().style.setProperty('cursor', 'crosshair'); renderDrawBar(); paint();
    canvas.scrollIntoView({ block: 'center', behavior: 'smooth' });
  })(); } });
  const clear = button('Kosongkan', { size: 'sm', variant: 'ghost', onClick: () => { pick = null; drawing = null; renderDrawBar(); renderList(); paint(); } });

  const root = h('fieldset', { class: 'ce-stack ce-region-picker' }, h('legend', null, 'Peta Region'), status, h('div', { class: 'ce-actions' }, search, draw, clear), list, drawBar, canvas, chosen);
  return { root, value: () => pick, destroy: () => { map?.remove(); map = null; } };
}

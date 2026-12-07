import { getObjectUrl } from './api.js';
import { h, mount } from './dom.js';
import { gacorBadge } from './gacor-badge.js';
/**
 * Live Tracking map: MapLibre GL JS with the vector style from the configured server (OpenFreeMap by default).
 * The library is served from /vendor (never a CDN) and only loaded when the Live Tracking page opens.
 */
export type MapConfig = { style_url: string; attribution: string };
export type MapPin = { id: string; kind: 'stay' | 'progress' | 'break'; text: string; title: string; detail: string; latitude: number; longitude: number; stale: boolean; link: string; orders?: { id: string; code: string; status: string; route: string }[]; name?: string; photo_file_id?: string | null; gacor?: boolean };
export type MapCenter = { name: string; latitude: number; longitude: number; radius_m: number } | null;
export type LiveMap = { update(pins: MapPin[], center: MapCenter): void; recenter(): void; destroy(): void; onTileError(handler: (message: string | null) => void): void; onOrderClick(handler: (orderId: string) => void): void; resize(): void };

// The slice of MapLibre this file uses. The library ships its own types, but it is loaded at run time from /vendor.
type LngLat = [number, number];
type Marker = { setLngLat(position: LngLat): Marker; addTo(map: MapLike): Marker; remove(): void; getElement(): HTMLElement; setPopup(popup: unknown): Marker };
type MapLike = {
  on(event: string, handler: (payload?: unknown) => void): void; addSource(id: string, source: unknown): void; addLayer(layer: unknown): void; getSource(id: string): { setData(data: unknown): void } | undefined;
  fitBounds(bounds: [LngLat, LngLat], options: unknown): void; easeTo(options: unknown): void; resize(): void; remove(): void; addControl(control: unknown, position?: string): void;
};
export type Library = {
  Map: new (options: unknown) => MapLike; Marker: new (options: unknown) => Marker; Popup: new (options: unknown) => { setDOMContent(node: Node): unknown };
  NavigationControl: new (options?: unknown) => unknown; ScaleControl: new (options?: unknown) => unknown; FullscreenControl: new (options?: { container?: HTMLElement }) => unknown;
};

const BASE = '/vendor/maplibre/';
let loading: Promise<Library> | null = null;

export function loadLibrary(): Promise<Library> {
  loading ??= (async () => {
    if (!document.querySelector('link[data-maplibre]')) {
      const link = document.createElement('link');
      link.rel = 'stylesheet'; link.href = BASE + 'maplibre-gl.css'; link.setAttribute('data-maplibre', '');
      document.head.appendChild(link);
    }
    const url = BASE + 'maplibre-gl.mjs';
    const module = (await import(/* @vite-ignore */ url)) as { default?: Library } & Library;
    return module.default ?? module;
  })().catch((error: unknown) => { loading = null; throw error; });
  return loading;
}

/** A circle of `radius` metres as a GeoJSON polygon, for the geofence outline. */
function circle(centre: { latitude: number; longitude: number }, radius: number): unknown {
  const points: LngLat[] = [];
  const dLat = radius / 110_540; const dLng = radius / (111_320 * Math.cos((centre.latitude * Math.PI) / 180));
  for (let step = 0; step <= 64; step += 1) { const angle = (step / 64) * 2 * Math.PI; points.push([centre.longitude + dLng * Math.cos(angle), centre.latitude + dLat * Math.sin(angle)]); }
  return { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [points] } };
}
const EMPTY = { type: 'FeatureCollection', features: [] };
const photoUrls = new Map<string, Promise<string | null>>();
function photoOf(fileId: string): Promise<string | null> {
  if (!photoUrls.has(fileId)) photoUrls.set(fileId, getObjectUrl('files/' + encodeURIComponent(fileId)).catch(() => null));
  return photoUrls.get(fileId)!;
}
/** Driver photo in a round frame; initials when there is no selfie yet. */
function pinPhoto(pin: MapPin): HTMLElement {
  const initials = (pin.name ?? pin.title).split(/\s+/).slice(0, 2).map((word) => word[0]?.toUpperCase() ?? '').join('');
  const frame = h('span', { class: 'ce-map-pin-photo', 'aria-hidden': 'true' }, initials);
  if (pin.photo_file_id) void photoOf(pin.photo_file_id).then((url) => { if (url) mount(frame, h('img', { src: url, alt: '' })); });
  return frame;
}

/** Jakarta-wide default when the admin hasn't configured a centre point for this area yet. */
const FALLBACK_CENTER: LngLat = [113.9, -0.8];
const FALLBACK_ZOOM = 4;

/** Short, human-readable form of whatever MapLibre/the browser threw — shown on-screen, not just logged, so a
 * failure on a device nobody can attach devtools to (Owner's phone, 12 Okt 2026) can still be read and reported. */
function describe(error: unknown): string {
  if (error instanceof Error) return error.message || error.name;
  if (error && typeof error === 'object' && 'message' in error) return String((error as { message: unknown }).message);
  if (typeof error === 'string') return error;
  return 'Tidak Ada Detail Dari Browser';
}

/** Cheap feature check so a device with WebGL truly disabled (some iOS Low Power Mode / data-saver states) gets a
 * specific reason immediately, instead of waiting out MapLibre's own 10 detik timeout twice. */
function hasWebGl(): boolean {
  try {
    const canvas = document.createElement('canvas');
    return Boolean(canvas.getContext('webgl2') ?? canvas.getContext('webgl') ?? canvas.getContext('experimental-webgl'));
  } catch { return false; }
}

export type LiveMapResult = { map: LiveMap; reason: null } | { map: null; reason: string };

/**
 * `map` is null when the library, WebGL, or the style itself is unavailable, so the caller falls back to the plain
 * plot; `reason` is always a short message the caller can show on-screen (not just console.error) — a style that
 * fails to load (blocked origin, DNS, the tile server being down, or WebGL unavailable on the device) never makes
 * MapLibre throw, so without this the caller would show an empty map forever with no way to tell anything was wrong
 * (Owner, 7 Okt 2026: this was the cause of the blank Live Tracking map).
 *
 * Owner, 12 Okt 2026: opens one attempt at the admin's own centre point (not a hardcoded Indonesia-wide view) so
 * there's no visible jump once data arrives, and retries the style load once — a transient network/WAF hiccup on
 * the first cross-origin fetch (different from opening the style URL directly in a browser tab, which never goes
 * through CORS at all) shouldn't need a full page reload to recover from.
 */
export async function createLiveMap(host: HTMLElement, config: MapConfig, initialCenter?: { latitude: number; longitude: number } | null): Promise<LiveMapResult> {
  if (!hasWebGl()) {
    const reason = 'WebGL Tidak Tersedia Di Browser/Perangkat Ini (Coba Matikan Mode Hemat Daya, Atau Ganti Browser).';
    console.error('[live-map]', reason);
    return { map: null, reason };
  }

  let lib: Library;
  try { lib = await loadLibrary(); } catch (error) {
    const reason = 'Gagal Memuat Pustaka Peta: ' + describe(error);
    console.error('[live-map] gagal memuat library MapLibre:', error);
    return { map: null, reason };
  }

  const startCenter: LngLat = initialCenter ? [initialCenter.longitude, initialCenter.latitude] : FALLBACK_CENTER;
  const startZoom = initialCenter ? 13 : FALLBACK_ZOOM;

  async function attempt(): Promise<{ map: MapLike; reason: null } | { map: null; reason: string }> {
    let map: MapLike;
    try {
      map = new lib.Map({
        container: host, center: startCenter, zoom: startZoom, attributionControl: { compact: true }, cooperativeGestures: true,
        // The vector style is loaded from its own URL; the style carries the attribution shown on the map.
        style: config.style_url,
      });
    } catch (error) {
      const reason = 'Gagal Membuat Instance Peta: ' + describe(error);
      console.error('[live-map] gagal membuat instance peta:', error);
      return { map: null, reason };
    }
    let lastError: unknown;
    const loaded = await new Promise<boolean>((resolve) => {
      const timeout = setTimeout(() => resolve(false), 10_000);
      map.on('load', () => { clearTimeout(timeout); resolve(true); });
      map.on('error', (event: unknown) => {
        clearTimeout(timeout);
        lastError = (event as { error?: unknown })?.error ?? event;
        resolve(false);
      });
    });
    if (!loaded) {
      const reason = lastError ? describe(lastError) : 'Timeout 10 Detik — Tidak Ada Respons Dari Server Peta (Koneksi, CORS, Atau Server Peta).';
      console.error('[live-map] peta gagal dimuat (style/tile/sprite/glyphs):', lastError ?? '(Timeout 10 Detik, Tidak Ada Event Error Spesifik)');
      map.remove();
      return { map: null, reason };
    }
    return { map, reason: null };
  }

  let created = await attempt();
  if (!created.map) { created = await attempt(); } // one retry: a transient first-fetch hiccup shouldn't force the SVG fallback.
  if (!created.map) return created;
  const map: MapLike = created.map;
  // A container with no on-screen size yet when the map was constructed (e.g. mid layout pass) can leave MapLibre's
  // internal canvas sized 0x0 even after 'load' fires — nothing ever paints, but no error is raised either. One
  // resize() once the container is definitely in the layout clears that up cheaply either way (Owner, 12 Okt 2026).
  requestAnimationFrame(() => map.resize());

  map.addControl(new lib.NavigationControl({ showCompass: false }), 'top-right');
  map.addControl(new lib.ScaleControl({ unit: 'metric' }), 'bottom-left');
  map.addSource('fence', { type: 'geojson', data: EMPTY });
  map.addLayer({ id: 'fence-fill', type: 'fill', source: 'fence', paint: { 'fill-color': '#6834a6', 'fill-opacity': 0.06 } });
  map.addLayer({ id: 'fence-line', type: 'line', source: 'fence', paint: { 'line-color': '#6834a6', 'line-width': 2, 'line-dasharray': [3, 2] } });

  let framed = false; let latest: { pins: MapPin[]; center: MapCenter } = { pins: [], center: null };
  const markers = new Map<string, Marker>();
  let orderHandler: ((orderId: string) => void) | null = null;

  // The 'load'/'error' pair above only covers the FIRST fetch of the style. Once that succeeds, MapLibre keeps
  // fetching tiles in the background (panning, re-centering, periodic refresh) with no further caller-visible
  // signal — a later fetch failing (typically a flaky connection, since tiles are never cached by the PWA's
  // service worker the way the app shell is) just leaves whatever last painted, and once that scrolls out of
  // view the canvas shows nothing but its own background colour. Admins then see an unexplained blank purple
  // box with no indication it is a connectivity hiccup, not the app or server (Owner report, 13 Okt 2026).
  // 'idle' (nothing left to load, no pending errors) is treated as recovery.
  let tileErrorHandler: ((message: string | null) => void) | null = null;
  let tileErrorActive = false;
  function reportStuck(detail: string): void {
    tileErrorActive = true;
    tileErrorHandler?.('Koneksi Ke Server Peta Sempat Terputus (' + detail + ') — Biasanya Jaringan Perangkat Ini, Bukan Server Cak Ed. Mencoba Menyambung Ulang Otomatis.');
  }
  map.on('error', (event: unknown) => {
    const detail = describe((event as { error?: unknown })?.error ?? event);
    console.error('[live-map] gagal memuat ubin peta setelah peta tampil:', detail);
    window.clearTimeout(stallTimer);
    reportStuck(detail);
  });
  map.on('idle', () => { window.clearTimeout(stallTimer); if (tileErrorActive) { tileErrorActive = false; tileErrorHandler?.(null); } });

  // A slow/congested connection (weak mobile signal, data-saver throttling) often never fires MapLibre's own
  // 'error' at all — the tile fetch just never resolves, so the listeners above never trigger and the canvas sits
  // blank indefinitely with nothing shown (Owner report, 13 Okt 2026: happened on 4G with 2 of 4 signal bars,
  // right after the 'error'-only fix above shipped). Treat "nothing painted ~8s after a viewport change" as the
  // same situation as an explicit error, since from the admin's side it looks identical either way.
  let stallTimer = 0;
  function armStallWatch(): void {
    window.clearTimeout(stallTimer);
    stallTimer = window.setTimeout(() => { if (!tileErrorActive) reportStuck('Koneksi Lambat, Belum Ada Respons Dalam 8 Detik'); }, 8_000);
  }
  armStallWatch(); // tiles for the first viewport may still be in flight even though 'load' already fired.

  function frame(): void {
    const points: LngLat[] = latest.pins.map((pin) => [pin.longitude, pin.latitude]);
    if (latest.center) points.push([latest.center.longitude, latest.center.latitude]);
    if (!points.length) return;
    armStallWatch();
    if (points.length === 1) { map.easeTo({ center: points[0], zoom: 15, duration: 0 }); return; }
    const lngs = points.map((point) => point[0]); const lats = points.map((point) => point[1]);
    map.fitBounds([[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]], { padding: 56, maxZoom: 16, duration: 0 });
  }

  function apply(): void {
    map.getSource('fence')?.setData(latest.center && latest.center.radius_m > 0 ? circle(latest.center, latest.center.radius_m) : EMPTY);
    const seen = new Set<string>();
    for (const pin of latest.pins) {
      seen.add(pin.id);
      let marker = markers.get(pin.id);
      if (!marker) {
        const element = document.createElement('button');
        element.type = 'button';
        marker = new lib.Marker({ element }).setLngLat([pin.longitude, pin.latitude]).addTo(map);
        markers.set(pin.id, marker);
      }
      const element = marker.getElement();
      // Add and remove only our own classes: MapLibre put 'maplibregl-marker' (position: absolute, top/left 0) on this element, and overwriting
      // className dropped it, so the pin sat in normal flow and was shifted by a fixed number of pixels, which looked like drifting when zooming.
      element.classList.remove('ce-map-pin-stay', 'ce-map-pin-progress', 'ce-map-pin-break');
      element.classList.add('ce-map-pin', 'ce-map-pin-' + pin.kind);
      element.classList.toggle('is-gacor', Boolean(pin.gacor));
      element.classList.toggle('is-stale', pin.stale);
      // Photo and queue number are one unit (the number sits on the photo's corner); the driver's name follows (Owner, 6 Okt 2026).
      element.replaceChildren(h('span', { class: 'ce-map-pin-stack' }, pinPhoto(pin), h('span', { class: 'ce-map-pin-queue' }, pin.text), pin.gacor ? h('span', { class: 'ce-map-pin-emblem' }, gacorBadge(34)) : null), h('span', { class: 'ce-map-pin-name' }, pin.name ?? pin.title));
      element.setAttribute('aria-label', pin.title + (pin.gacor ? ' (Gacor)' : '') + '. ' + pin.detail);
      marker.setLngLat([pin.longitude, pin.latitude]);
      const card = document.createElement('div'); card.className = 'ce-map-popup';
      const name = document.createElement('strong'); name.textContent = pin.title + (pin.gacor ? ' · Gacor' : '');
      const info = document.createElement('span'); info.textContent = pin.detail;
      const link = document.createElement('a'); link.href = pin.link; link.target = '_blank'; link.rel = 'noopener noreferrer'; link.textContent = 'Buka Di Google Maps';
      card.append(name, info);
      if (pin.orders?.length) {
        const list = document.createElement('ul'); list.className = 'ce-map-popup-orders';
        for (const item of pin.orders) {
          const row = document.createElement('li'); const open = document.createElement('button'); open.type = 'button';
          const code = document.createElement('strong'); code.textContent = item.code;
          const meta = document.createElement('span'); meta.textContent = item.status + ' · ' + item.route;
          open.append(code, meta); open.addEventListener('click', () => orderHandler?.(item.id)); row.append(open); list.append(row);
        }
        const title = document.createElement('small'); title.textContent = 'Order Yang Sedang Dikerjakan (' + pin.orders.length + ')';
        card.append(title, list);
      } else if (pin.kind === 'stay') { const none = document.createElement('small'); none.textContent = 'Belum Ada Order Yang Dikerjakan.'; card.append(none); }
      card.append(link);
      marker.setPopup(new lib.Popup({ offset: 20, closeButton: false }).setDOMContent(card));
    }
    for (const [id, marker] of markers) if (!seen.has(id)) { marker.remove(); markers.delete(id); }
    // Frame once per data set; after that the admin's own pan and zoom are respected.
    if (!framed && (latest.pins.length || latest.center)) { framed = true; frame(); }
  }

  return {
    map: {
      update(pins, center) { latest = { pins, center }; apply(); },
      recenter() { frame(); },
      destroy() { window.clearTimeout(stallTimer); for (const marker of markers.values()) marker.remove(); markers.clear(); map.remove(); },
      onTileError(handler) { tileErrorHandler = handler; },
      onOrderClick(handler) { orderHandler = handler; },
      resize() { map.resize(); },
    },
    reason: null,
  };
}

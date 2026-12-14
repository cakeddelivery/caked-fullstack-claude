import { get } from './api.js';
import { button, type Field } from './components.js';
import { h, mount } from './dom.js';
import type { MapConfig } from './live-map.js';
import { locationPicker, type LatLng, type LocationPickerField } from './location-picker.js';

type Located = { match: 'NONE' | 'INSIDE' | 'OVERLAP'; regions: { region_name: string }[] };
export type RegionLocator = { root: HTMLElement; point: () => LatLng | null; showManual: () => void; /** Forgets the pin (e.g. the customer switches to another address). */ clear: () => void; /** Puts the pin on a place (searched, saved or typed); with lookup the region is read from it again. */ setPoint: (at: LatLng, lookup?: boolean) => void; /** Draws the trip's road route on this locator's map (kept until the map exists). */ setRoute: (line: [number, number][] | null, origin: LatLng | null) => void };

const made = new WeakMap<Field, RegionLocator>();

/**
 * Peta Region tahap B (Cak Ed, 30 Nov 2026): the region is read from the location first. "Lokasi Saya" reads the phone position, "Pilih Di
 * Peta" is the option to drag a pin, and the region field only shows when the map finds no region (or the user asks to type it). The fare keeps
 * following the region field, so nothing changes for orders without a location. One locator per field, so a form that redraws keeps it.
 */
export function regionLocator(region: Field, options: { mineHint?: string; address?: Field } = {}): RegionLocator {
  const known = made.get(region);
  if (known) return known;
  let point: LatLng | null = null;
  let manual = false;
  let token = 0;
  let timer = 0;
  const status = h('div', { class: 'ce-inline-notice', role: 'status', hidden: true });
  const mapHost = h('div', { class: 'ce-stack' });
  let picker: LocationPickerField | null = null;
  let quietUntil = 0;
  let tripRoute: { line: [number, number][] | null; origin: LatLng | null } = { line: null, origin: null };

  const choose = (name: string): void => {
    region.input.value = name; region.setError(null);
    region.input.dispatchEvent(new Event('input', { bubbles: true })); region.input.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const showManual = (): void => { manual = true; sync(); };
  const say = (...children: (Node | string)[]): void => { status.hidden = false; mount(status, ...children); };
  function sync(): void {
    region.root.hidden = !manual;
    typeButton.hidden = manual;
    if (!manual && region.value()) say(h('span', null, 'Wilayah: ', h('strong', null, region.value())));
  }

  async function lookup(at: LatLng): Promise<void> {
    const mine = ++token;
    say('Mencari Wilayah Dari Lokasi…');
    try {
      const { data } = await get<Located>('marketplace/locate?lat=' + at.latitude.toFixed(6) + '&lng=' + at.longitude.toFixed(6), { anonymous: true });
      if (mine !== token) return;
      if (data.match === 'NONE') { say('Wilayah Untuk Lokasi Ini Belum Ditemukan. Pilih Wilayah Sendiri Di Bawah.'); showManual(); region.input.focus(); return; }
      if (data.match === 'INSIDE') { choose(data.regions[0]!.region_name); say(h('span', null, 'Wilayah: ', h('strong', null, data.regions[0]!.region_name))); sync(); return; }
      say(h('div', { class: 'ce-stack' }, h('span', null, 'Lokasi Ini Masuk ' + data.regions.length + ' Wilayah. Pilih Yang Benar:'),
        h('div', { class: 'ce-actions' }, ...data.regions.map((item) => button(item.region_name, { size: 'sm', onClick: () => { choose(item.region_name); say(h('span', null, 'Wilayah: ', h('strong', null, item.region_name))); sync(); } })))));
    } catch { if (mine === token) { say('Wilayah Belum Bisa Dibaca Dari Lokasi. Pilih Wilayah Sendiri Di Bawah.'); showManual(); } }
  }

  const mine = button('Lokasi Saya', { variant: 'primary', size: 'sm', icon: 'pin', onClick: () => {
    if (!navigator.geolocation) { say('Lokasi Tidak Tersedia Di Perangkat Ini. Pilih Di Peta Atau Pilih Wilayah Sendiri.'); return; }
    say('Membaca Lokasi Anda…');
    navigator.geolocation.getCurrentPosition(
      (position) => { setPoint({ latitude: position.coords.latitude, longitude: position.coords.longitude }); },
      () => say('Izin Lokasi Belum Diberikan. Pilih Di Peta Atau Pilih Wilayah Sendiri.'),
      { enableHighAccuracy: true, timeout: 12_000, maximumAge: 30_000 },
    );
  } });
  /** Opens the draggable pin map (once); an initial point puts the pin there instead of at the phone's position. */
  function openMap(initial?: LatLng): void {
    onMap.hidden = true;
    void get<MapConfig | null>('public/map-config', { anonymous: true }).then(({ data }) => {
      picker = locationPicker({ label: 'Geser Peta Sampai Pin Tepat Di Lokasi', hint: 'Wilayah Terisi Otomatis Dari Titik Pin.', styleUrl: data?.style_url ?? null, attribution: data?.attribution ?? null,
        onChange: (next) => { point = next; announce(); if (Date.now() < quietUntil) return; window.clearTimeout(timer); if (next) timer = window.setTimeout(() => { void lookup(next); }, 500); } });
      mount(mapHost, picker.root);
      picker.setRoute(tripRoute.line, tripRoute.origin);
      if (initial) picker.setPoint(initial);
    }, () => { say('Peta Tidak Bisa Dimuat. Pilih Wilayah Sendiri Di Bawah.'); showManual(); });
  }
  const onMap = button('Pilih Di Peta', { size: 'sm', icon: 'pin', onClick: () => { openMap(); } });
  /** Tells the form the point moved (it re-prices the ongkir rute); the region field's own change event only fires when the region itself changes. */
  function announce(): void { region.input.dispatchEvent(new CustomEvent('pointchange')); }
  function setPoint(at: LatLng, doLookup = true): void {
    point = at;
    announce();
    quietUntil = doLookup ? 0 : Date.now() + 2000;
    if (picker) picker.setPoint(at); else openMap(at);
    if (doLookup) void lookup(at);
  }
  const typed = options.address;
  typed?.input.addEventListener('change', () => {
    const lat = Number(typed.input.dataset.lat); const lng = Number(typed.input.dataset.lng);
    if (typed.input.dataset.lat && Number.isFinite(lat) && Number.isFinite(lng)) setPoint({ latitude: lat, longitude: lng });
  });
  const typeButton = button('Pilih Wilayah Sendiri', { size: 'sm', variant: 'ghost', onClick: () => { showManual(); region.input.focus(); } });

  // A missing region on submit shows the field with its error, so the user is never stuck on a hidden field.
  const setError = region.setError.bind(region);
  region.setError = (message) => { setError(message); if (message) showManual(); };
  region.input.addEventListener('change', sync);

  const root = h('div', { class: 'ce-stack ce-region-locator' },
    h('div', { class: 'ce-actions' }, mine, onMap, typeButton),
    options.mineHint ? h('small', { class: 'ce-hint' }, options.mineHint) : null,
    mapHost, status, region.root);
  sync();
  const locator = { root, point: () => point, showManual, setPoint, clear: () => { point = null; announce(); }, setRoute: (line: [number, number][] | null, origin: LatLng | null) => { tripRoute = { line, origin }; picker?.setRoute(line, origin); } };
  made.set(region, locator);
  return locator;
}

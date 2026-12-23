import { badge, button, card, openDialog, toast, withBusy } from './components.js';
import { h, mount } from './dom.js';
import { readGps, RECENT_MS, type GpsFault, type Position } from './gps.js';
import { icon } from './icons.js';

/**
 * Camera, location permission and GPS for the driver app (Cak Ed, 29 Nov and 22 Des 2026). The browser owns the permissions and the phone owns the
 * GPS switch; this module only reads them, asks from a button the driver taps, and shows how to switch them on when the phone does not ask by itself.
 * 'unknown' means the browser cannot tell (older iPhone browsers); for the camera the app then never blocks the driver.
 */
export type PermissionState = 'granted' | 'prompt' | 'denied' | 'unsupported' | 'unknown';

export async function permissionState(kind: 'camera' | 'location'): Promise<PermissionState> {
  if (kind === 'camera' && !navigator.mediaDevices?.getUserMedia) return 'unsupported';
  if (kind === 'location' && !('geolocation' in navigator)) return 'unsupported';
  try {
    const status = await navigator.permissions.query({ name: (kind === 'camera' ? 'camera' : 'geolocation') as PermissionName });
    return status.state;
  } catch {
    return 'unknown';
  }
}

/** Opens the browser's own camera prompt. Resolves the state afterwards (a refused prompt leaves 'denied'). */
async function requestCamera(): Promise<PermissionState> {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
    stream.getTracks().forEach((track) => track.stop());
    return 'granted';
  } catch {
    const state = await permissionState('camera');
    return state === 'unknown' ? 'denied' : state;
  }
}

const isApple = (): boolean => /iphone|ipad|ipod/i.test(navigator.userAgent);
const installed = (): boolean => window.matchMedia('(display-mode: standalone)').matches;
/** An app on the home screen has no address bar; its permissions are the ones of the same address in the browser. */
const siteSettings = (what: string): string => (installed() ? 'Buka ' + location.host + ' Di Chrome, Ketuk Ikon' : 'Ketuk Ikon') + ' Di Samping Alamat Situs, Pilih Izin, Lalu Izinkan ' + what + '.';

/** "GPS off" and "blocked for this site" look the same to a web page, so both steps are listed for them. */
function gpsSteps(fault: GpsFault): string[] {
  if (fault === 'UNSUPPORTED') return ['Buka Aplikasi Driver Di HP Yang Punya GPS.'];
  if (fault === 'TIMEOUT') return ['Pastikan Lokasi (GPS) Di HP Menyala.', 'Pindah Ke Tempat Yang Lebih Terbuka, Lalu Ketuk Coba Lagi.'];
  if (isApple()) return ['Buka Pengaturan > Privasi & Keamanan > Layanan Lokasi, Lalu Nyalakan.', 'Di Daftar Yang Sama Pilih Situs Web Safari, Pilih Saat Menggunakan Aplikasi, Nyalakan Lokasi Akurat.', 'Kembali Ke Sini, Lalu Ketuk Coba Lagi.'];
  if (fault === 'INACCURATE') return ['Buka Pengaturan HP > Lokasi, Lalu Nyalakan Akurasi Lokasi.', siteSettings('Lokasi Akurat'), 'Kembali Ke Sini, Lalu Ketuk Coba Lagi.'];
  return ['Tarik Layar HP Dari Atas Ke Bawah, Lalu Nyalakan Lokasi (GPS).', siteSettings('Lokasi'), 'Kembali Ke Sini, Lalu Ketuk Coba Lagi.'];
}
const cameraSteps = (): string[] => (isApple() ? ['Buka Pengaturan > Aplikasi > Safari > Kamera, Pilih Izinkan.', 'Kembali Ke Sini, Lalu Muat Ulang Aplikasi.'] : [siteSettings('Kamera'), 'Kembali Ke Sini, Lalu Muat Ulang Aplikasi.']);

type DeviceState = { camera: boolean; position: Position | null };
type Location = { step: 'ASK' } | { step: 'READING' } | { step: 'ON'; position: Position } | { step: 'OFF'; fault: GpsFault };

/** One row for the camera and one for the location, each with its state and, while it is off, the button and the steps to switch it on. */
export function deviceRows(options: { camera: boolean; onChange?: (state: DeviceState) => void }): { root: HTMLElement; start: () => Promise<DeviceState>; retry: () => void } {
  const root = h('div', { class: 'ce-stack' });
  let camera: PermissionState = 'unknown';
  let place: Location = { step: 'READING' };
  const state = (): DeviceState => ({ camera: !options.camera || camera === 'granted' || camera === 'unknown', position: place.step === 'ON' ? place.position : null });
  const changed = (): void => { draw(); options.onChange?.(state()); };

  async function read(): Promise<void> {
    const reading = await readGps(undefined, true, RECENT_MS);
    place = reading.on ? { step: 'ON', position: reading.position } : { step: 'OFF', fault: reading.fault };
    changed();
  }
  const row = (name: string, iconName: 'camera' | 'pin', on: boolean, label: string, ...rest: (HTMLElement | null)[]): HTMLElement => h('article', { class: 'ce-list-item ce-device-row' },
    h('div', { class: 'ce-device-head' }, icon(iconName, { size: 20 }), h('strong', null, name), badge(label, on ? 'success' : 'danger', on ? 'check' : 'alert')), ...rest);
  const steps = (items: string[]): HTMLElement => h('ol', { class: 'ce-gps-steps' }, items.map((step) => h('li', null, step)));

  function cameraRow(): HTMLElement {
    if (camera === 'granted') return row('Kamera', 'camera', true, 'Aktif');
    if (camera === 'unknown') return row('Kamera', 'camera', true, 'Diminta Saat Foto');
    if (camera === 'prompt') return row('Kamera', 'camera', false, 'Belum Aktif', button('Aktifkan Kamera', { variant: 'primary', icon: 'camera', full: true, onClick: (_event, target) => { void withBusy(target, async () => { camera = await requestCamera(); }).then(changed); } }));
    return row('Kamera', 'camera', false, camera === 'unsupported' ? 'Tidak Didukung' : 'Diblokir', steps(cameraSteps()));
  }
  function locationRow(): HTMLElement {
    if (place.step === 'ON') return row('Lokasi HP', 'pin', true, 'Aktif, ±' + place.position.accuracy_m + ' m');
    if (place.step === 'READING') return h('article', { class: 'ce-list-item ce-device-row' }, h('div', { class: 'ce-device-head' }, icon('pin', { size: 20 }), h('strong', null, 'Lokasi HP'), badge('Membaca…', 'neutral')));
    const ask = place.step === 'ASK';
    const again = button(ask ? 'Aktifkan Lokasi' : 'Coba Lagi', { variant: 'primary', icon: ask ? 'pin' : 'refresh', full: true, onClick: (_event, target) => { void withBusy(target, read); } });
    if (place.step === 'ASK') return row('Lokasi HP', 'pin', false, 'Belum Aktif', h('p', { class: 'ce-hint ce-keep' }, 'Ketuk Tombol Ini, Lalu Pilih Izinkan Dan Nyalakan Lokasi Bila HP Bertanya.'), again);
    return row('Lokasi HP', 'pin', false, place.fault === 'TIMEOUT' ? 'Belum Terbaca' : place.fault === 'INACCURATE' ? 'Kurang Akurat' : place.fault === 'UNSUPPORTED' ? 'Tidak Didukung' : 'Mati Atau Diblokir', steps(gpsSteps(place.fault)), again);
  }
  function draw(): void { mount(root, options.camera ? cameraRow() : null, locationRow()); }

  return {
    root,
    /** Not asked yet: the button explains the browser's question first, because a question that comes out of nowhere gets refused. */
    async start() {
      draw();
      if (options.camera) camera = await permissionState('camera');
      if (await permissionState('location') === 'prompt') { place = { step: 'ASK' }; draw(); } else await read();
      return state();
    },
    /** Back from the phone's settings: look again without a tap. */
    retry() { if (options.camera && !state().camera) void permissionState('camera').then((next) => { camera = next; changed(); }); if (place.step === 'OFF') void read(); },
  };
}

/** Settings page: Pengaturan > Izin Kamera Dan Lokasi. */
export function devicePermissionCard(): HTMLElement {
  const rows = deviceRows({ camera: true });
  void rows.start();
  return card('Izin Kamera Dan Lokasi', [
    h('p', { class: 'ce-muted' }, 'Kamera Dipakai Untuk Foto Absen, Nota, Dan Bukti Charge Hujan. Lokasi Dipakai Untuk Antrean, Absen, Dan Posisi Order. Untuk ON BID, Kamera Dan GPS HP Harus Aktif.'),
    rows.root,
  ]);
}

/**
 * Cak Ed, 22 Des 2026: no ON BID and no new order while the phone's GPS is off. Resolves the position just read. When something is off, one sheet
 * shows what to switch on and closes by itself as soon as everything works; null means the driver closed it before that.
 */
export async function ensureDevice(options: { title: string; camera: boolean }): Promise<Position | null> {
  let settle: (position: Position | null) => void = () => undefined;
  const result = new Promise<Position | null>((resolve) => { settle = resolve; });
  let close: () => void = () => undefined;
  const ready = (state: DeviceState): boolean => state.camera && state.position !== null;
  const rows = deviceRows({ camera: options.camera, onChange: (state) => { if (!ready(state)) return; settle(state.position); window.setTimeout(() => close(), 500); } });
  const slow = window.setTimeout(() => toast('Membaca Lokasi HP…', 'info'), 1_200);
  const first = await rows.start();
  window.clearTimeout(slow);
  if (ready(first)) return first.position;
  const onReturn = (): void => { if (!document.hidden) rows.retry(); };
  document.addEventListener('visibilitychange', onReturn);
  const dialog = openDialog({ title: options.title, variant: 'sheet', guard: false, onClose: () => { document.removeEventListener('visibilitychange', onReturn); settle(null); },
    body: rows.root, footer: button('Nanti Saja', { variant: 'ghost', full: true, onClick: () => dialog.close() }) });
  close = dialog.close;
  return result;
}

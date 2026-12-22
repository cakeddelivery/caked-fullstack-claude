import { button, card, openDialog, toast } from './components.js';
import { h } from './dom.js';
import { icon } from './icons.js';

/**
 * Camera and location permission for the driver app (Cak Ed, 29 Nov 2026). The browser owns the permission; this module only reads
 * its state, asks for it from a button the driver taps, and tells the driver how to switch it on again when it was blocked.
 * 'unknown' means the browser cannot tell (older iPhone browsers); the app then never blocks the driver.
 */
export type PermissionKind = 'camera' | 'location';
export type PermissionState = 'granted' | 'prompt' | 'denied' | 'unsupported' | 'unknown';

const NAME: Record<PermissionKind, string> = { camera: 'Kamera', location: 'Lokasi' };

export async function permissionState(kind: PermissionKind): Promise<PermissionState> {
  if (kind === 'camera' && !navigator.mediaDevices?.getUserMedia) return 'unsupported';
  if (kind === 'location' && !('geolocation' in navigator)) return 'unsupported';
  try {
    const status = await navigator.permissions.query({ name: (kind === 'camera' ? 'camera' : 'geolocation') as PermissionName });
    return status.state;
  } catch {
    return 'unknown';
  }
}

/** Opens the browser's own permission prompt. Resolves the state afterwards (a refused prompt leaves 'denied'). */
export async function requestPermission(kind: PermissionKind): Promise<PermissionState> {
  try {
    if (kind === 'camera') {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      stream.getTracks().forEach((track) => track.stop());
    } else {
      await new Promise<void>((resolve, reject) => navigator.geolocation.getCurrentPosition(() => resolve(), (error) => reject(error), { timeout: 10_000, maximumAge: 60_000 }));
    }
    return 'granted';
  } catch (error) {
    const state = await permissionState(kind);
    if (state !== 'granted' && state !== 'unknown') return state;
    // A position that merely timed out is not a refusal: the permission itself was given.
    return kind === 'location' && (error as GeolocationPositionError)?.code === 3 ? 'granted' : state === 'unknown' ? 'denied' : state;
  }
}

function stateText(kind: PermissionKind, state: PermissionState): { text: string; tone: 'ok' | 'bad' | 'ask' } {
  if (state === 'granted') return { text: 'Aktif', tone: 'ok' };
  if (state === 'unsupported') return { text: 'Tidak Didukung Perangkat Ini', tone: 'bad' };
  if (state === 'denied') return { text: 'Diblokir. Aktifkan Lewat Pengaturan Situs Di Browser (Ikon Gembok Di Samping Alamat), Lalu Buka Ulang Aplikasi.', tone: 'bad' };
  return { text: 'Belum Diaktifkan. Ketuk Aktifkan, Lalu Pilih Izinkan Untuk ' + NAME[kind] + '.', tone: 'ask' };
}

/** One row per permission with an Aktifkan button while it is not on yet. `onChange` fires after every attempt. */
export function permissionRows(onChange?: () => void): HTMLElement {
  const root = h('div', { class: 'ce-stack' });
  async function draw(): Promise<void> {
    const rows = await Promise.all((['camera', 'location'] as const).map(async (kind) => {
      const state = await permissionState(kind);
      const info = stateText(kind, state);
      const action = state === 'prompt' || state === 'unknown'
        ? button('Aktifkan ' + NAME[kind], { variant: 'primary', icon: kind === 'camera' ? 'camera' : 'pin', full: true, onClick: (_event, target) => {
            target.disabled = true;
            void requestPermission(kind).then((next) => {
              if (next !== 'granted') toast('Izin ' + NAME[kind] + ' Belum Diberikan.', 'error'); else toast('Izin ' + NAME[kind] + ' Aktif.', 'success');
              void draw(); onChange?.();
            });
          } })
        : null;
      return h('article', { class: 'ce-list-item' },
        h('div', { class: 'ce-row' }, icon(kind === 'camera' ? 'camera' : 'pin', { size: 18 }), h('strong', null, NAME[kind])),
        h('small', { class: 'ce-hint', role: 'status' }, (state === 'unknown' ? 'Status Tidak Bisa Dibaca Di Browser Ini. ' : '') + info.text),
        action);
    }));
    root.replaceChildren(...rows);
  }
  void draw();
  return root;
}

/** Settings page: Pengaturan > Izin Kamera Dan Lokasi. */
export function devicePermissionCard(): HTMLElement {
  return card('Izin Kamera Dan Lokasi', [
    h('p', { class: 'ce-muted' }, 'Kamera Dipakai Untuk Foto Absen, Nota, Dan Bukti Charge Hujan. Lokasi Dipakai Untuk Antrean, Absen, Dan Posisi Order. Untuk ON BID, Kedua Izin Ini Harus Aktif.'),
    permissionRows(),
  ]);
}

/**
 * Gate before ON BID: resolves true when both permissions are on (or the browser cannot tell). Otherwise a sheet explains and
 * lets the driver switch them on right there; it resolves false when the driver closes it without both on.
 */
export async function ensureDevicePermissions(): Promise<boolean> {
  const states = await Promise.all((['camera', 'location'] as const).map(permissionState));
  if (states.every((state) => state === 'granted' || state === 'unknown')) return true;
  return new Promise<boolean>((resolve) => {
    let settled = false;
    const finish = (value: boolean): void => { if (!settled) { settled = true; resolve(value); } };
    const proceed = button('Lanjut ON BID', { variant: 'primary', icon: 'check', full: true, onClick: () => { finish(true); dialog.close(); } });
    proceed.hidden = true;
    const rows = permissionRows(() => {
      void Promise.all((['camera', 'location'] as const).map(permissionState)).then((next) => { proceed.hidden = !next.every((state) => state === 'granted' || state === 'unknown'); });
    });
    const dialog = openDialog({ title: 'Aktifkan Izin Dulu', variant: 'sheet', guard: false, onClose: () => finish(false),
      body: [h('p', { class: 'ce-muted ce-keep' }, 'ON BID Hanya Bisa Bila Izin Kamera Dan Lokasi Sudah Aktif, Supaya Foto Dan Posisi Order Tercatat.'), rows],
      footer: [proceed, button('Batal', { variant: 'ghost', full: true, onClick: () => dialog.close() })] });
  });
}

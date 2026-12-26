import { ApiError } from './api.js';
import { stepPosition } from './best-position.js';
import { button, toast } from './components.js';
import { ensureDevice } from './device-permissions.js';
import { h } from './dom.js';
import { type Position } from './gps.js';
import { icon } from './icons.js';
import { locationReporter } from './location-reporter.js';

/** Shows how to switch the GPS on. Once a position is read, the server is told and new orders of a driver who is ON BID open again; null when closed before that. */
export async function turnOnGps(): Promise<Position | null> {
  const position = await ensureDevice({ title: 'Nyalakan GPS HP', camera: false });
  if (position && !await locationReporter.accept(position)) toast('Posisi Belum Terkirim. Dicoba Lagi Otomatis.', 'error');
  return position;
}
/** For a driver who is already ON BID with the GPS off: true once new orders are really open again. */
export const unlockGps = async (): Promise<boolean> => (await turnOnGps()) !== null && locationReporter.gpsLost() === null;

/**
 * The position that goes with a progress step (Cak Ed, 24 Des 2026: no progress while the GPS is off). Shows how to switch it on; throws when the
 * driver closes that, so a popup with a photo or a nota stays open.
 */
export async function progressPosition(progress: string): Promise<Position> {
  const here = (locationReporter.gpsLost() ? null : await stepPosition(progress)) ?? await turnOnGps();
  if (!here) throw new ApiError('GPS HP Mati. Nyalakan Lokasi Di HP Untuk Melanjutkan Progress.', 0, 'GPS_OFF');
  return here;
}

/** Red bar above every driver page while the GPS is off during ON BID. */
export function gpsBar(): { root: HTMLElement; stop: () => void } {
  const action = button('Nyalakan', { size: 'sm', onClick: () => { action.disabled = true; void unlockGps().then((on) => { action.disabled = false; if (on) toast('GPS Menyala. Order Dibuka Lagi.', 'success'); }); } });
  const root = h('div', { class: 'ce-gps-bar', role: 'alert', hidden: true }, icon('pin', { size: 18 }), h('strong', null, 'GPS Mati, Order Dikunci'), action);
  const stop = locationReporter.onGps((fault) => { root.hidden = fault === null; });
  return { root, stop };
}

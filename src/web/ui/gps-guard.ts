import { button, toast } from './components.js';
import { ensureDevice } from './device-permissions.js';
import { h } from './dom.js';
import { icon } from './icons.js';
import { locationReporter } from './location-reporter.js';

/** For a driver who is already ON BID with the GPS off: once a position is read, the server is told and new orders open again. */
export async function unlockGps(): Promise<boolean> {
  const position = await ensureDevice({ title: 'Nyalakan GPS HP', camera: false });
  if (!position) return false;
  await locationReporter.accept(position);
  return true;
}

/** Red bar above every driver page while the GPS is off during ON BID. */
export function gpsBar(): { root: HTMLElement; stop: () => void } {
  const action = button('Nyalakan', { size: 'sm', onClick: () => { action.disabled = true; void unlockGps().then((on) => { action.disabled = false; if (on) toast('GPS Menyala. Order Baru Dibuka Lagi.', 'success'); }); } });
  const root = h('div', { class: 'ce-gps-bar', role: 'alert', hidden: true }, icon('pin', { size: 18 }), h('strong', null, 'GPS Mati, Order Baru Dikunci'), action);
  const stop = locationReporter.onGps((fault) => { root.hidden = fault === null; });
  return { root, stop };
}

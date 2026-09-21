import { post } from './api.js';
import { toast } from './components.js';

const INTERVAL_MS = 30_000;
let timer = 0;
let running = false;
let denied = false;
let lastSent = 0;

function send(): void {
  if (!running || document.visibilityState !== 'visible' || !('geolocation' in navigator)) return;
  navigator.geolocation.getCurrentPosition(
    (position) => {
      lastSent = Date.now();
      // A refused or rate-limited report is normal (OFF BID, too soon), so failures are silent.
      void post('driver/location', { latitude: position.coords.latitude, longitude: position.coords.longitude, accuracy_m: position.coords.accuracy }).catch(() => undefined);
    },
    (error) => {
      if (error.code !== error.PERMISSION_DENIED || denied) return;
      denied = true;
      stop();
      toast('Izin lokasi ditolak, jadi admin operasional tidak dapat melihat posisi Anda. Aktifkan izin lokasi di pengaturan browser lalu buka ulang aplikasi.', 'info');
    },
    { enableHighAccuracy: true, timeout: 10_000, maximumAge: 15_000 },
  );
}

function start(): void {
  if (running || denied) return;
  running = true;
  send();
  timer = window.setInterval(send, INTERVAL_MS);
}

function stop(): void {
  running = false;
  window.clearInterval(timer);
}

// A phone that was asleep or in another app reports again as soon as the app is back in front.
document.addEventListener('visibilitychange', () => { if (running && document.visibilityState === 'visible' && Date.now() - lastSent > INTERVAL_MS / 2) send(); });

/**
 * Shares the driver's position with operations while ON BID or on BREAK, and only then.
 * Browsers pause pages in the background, so tracking runs while the app is open and in front.
 */
export const locationReporter = {
  sync(bidStatus: 'OFF_BID' | 'ON_BID' | 'BREAK'): void { if (bidStatus === 'OFF_BID') stop(); else start(); },
  stop,
};

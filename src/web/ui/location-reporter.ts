import { post } from './api.js';
import { toast } from './components.js';

/**
 * Battery test switch (per phone, off by default). Open the driver app once with ?locmode=A|B|C|D (optionally &locsec=60&lochigh=0),
 * the choice is kept in localStorage; ?locmode=reset clears it. Without it the app behaves as C: a fix every 30 s, high accuracy.
 *   A = no location at all (baseline)   B = one fix when ON BID starts, then none
 *   C = getCurrentPosition every locsec (default 30 s)   D = watchPosition kept on, posted every locsec
 */
type TestMode = 'A' | 'B' | 'C' | 'D';
function readTest(): { mode: TestMode; intervalMs: number; high: boolean } {
  const store = (key: string, value?: string | null): string | null => {
    try {
      if (value === null) localStorage.removeItem(key); else if (value !== undefined) localStorage.setItem(key, value);
      return localStorage.getItem(key);
    } catch { return value ?? null; }
  };
  const query = new URLSearchParams(location.search);
  for (const key of ['locmode', 'locsec', 'lochigh']) {
    const value = query.get(key);
    if (value === 'reset') for (const name of ['locmode', 'locsec', 'lochigh']) store('ce.' + name, null);
    else if (value !== null) store('ce.' + key, value);
  }
  const mode = (store('ce.locmode') ?? 'C').toUpperCase();
  const seconds = Number(store('ce.locsec') ?? 30);
  return { mode: ['A', 'B', 'C', 'D'].includes(mode) ? (mode as TestMode) : 'C', intervalMs: Number.isFinite(seconds) && seconds >= 10 && seconds <= 600 ? seconds * 1000 : 30_000, high: store('ce.lochigh') !== '0' };
}
const TEST = readTest();
const INTERVAL_MS = TEST.intervalMs;
let timer = 0;
let watchId: number | null = null;
let onceDone = false;
/** Counts fixes posted this session so a test run can confirm the mode really ran (read it in the console). */
const stats = { mode: TEST.mode, intervalMs: INTERVAL_MS, high: TEST.high, sent: 0 };
(window as unknown as { ceLocStats: typeof stats }).ceLocStats = stats;
let running = false;
let denied = false;
let lastSent = 0;

function send(): void {
  if (!running || document.visibilityState !== 'visible' || !('geolocation' in navigator)) return;
  navigator.geolocation.getCurrentPosition(
    (position) => {
      lastSent = Date.now(); stats.sent += 1;
      // A refused or rate-limited report is normal (OFF BID, too soon), so failures are silent.
      void post('driver/location', { latitude: position.coords.latitude, longitude: position.coords.longitude, accuracy_m: position.coords.accuracy }).catch(() => undefined);
    },
    (error) => {
      if (error.code !== error.PERMISSION_DENIED || denied) return;
      denied = true;
      stop();
      toast('Izin Lokasi Ditolak, Jadi Admin Operasional Tidak Dapat Melihat Posisi Anda. Aktifkan Izin Lokasi Di Pengaturan Browser Lalu Buka Ulang Aplikasi.', 'info');
    },
    { enableHighAccuracy: TEST.high, timeout: 10_000, maximumAge: 15_000 },
  );
}

function watch(): void {
  if (watchId !== null || !('geolocation' in navigator)) return;
  watchId = navigator.geolocation.watchPosition(
    (position) => {
      if (!running || Date.now() - lastSent < INTERVAL_MS) return;
      lastSent = Date.now(); stats.sent += 1;
      void post('driver/location', { latitude: position.coords.latitude, longitude: position.coords.longitude, accuracy_m: position.coords.accuracy }).catch(() => undefined);
    },
    (error) => { if (error.code === error.PERMISSION_DENIED) { denied = true; stop(); } },
    { enableHighAccuracy: TEST.high, maximumAge: 0 },
  );
}

function start(): void {
  if (running || denied || TEST.mode === 'A') return;
  running = true;
  if (TEST.mode === 'B') { if (!onceDone) { onceDone = true; send(); } return; }
  if (TEST.mode === 'D') { watch(); return; }
  send();
  timer = window.setInterval(send, INTERVAL_MS);
}

function stop(): void {
  running = false;
  window.clearInterval(timer);
  if (watchId !== null) { navigator.geolocation.clearWatch(watchId); watchId = null; }
}

// A phone that was asleep or in another app reports again as soon as the app is back in front.
document.addEventListener('visibilitychange', () => { if (running && TEST.mode === 'C' && document.visibilityState === 'visible' && Date.now() - lastSent > INTERVAL_MS / 2) send(); });

/**
 * Shares the driver's position with operations while ON BID or on BREAK, and only then.
 * Browsers pause pages in the background, so tracking runs while the app is open and in front.
 */
export const locationReporter = {
  sync(bidStatus: 'OFF_BID' | 'ON_BID' | 'BREAK'): void { if (bidStatus === 'OFF_BID') stop(); else start(); },
  stop,
};

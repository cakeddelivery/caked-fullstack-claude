import { post } from './api.js';
import { createGpsWatch, readGps, type GpsFault, type Position } from './gps.js';

/**
 * Battery test switch (per phone, off by default). Open the driver app once with ?locmode=C|D (optionally &locsec=60&lochigh=0),
 * the choice is kept in localStorage; ?locmode=reset clears it. Without it the app behaves as C: a fix every 30 s, high accuracy.
 *   C = getCurrentPosition every locsec (default 30 s)   D = watchPosition kept on, posted every locsec
 * The old modes A and B sent no position at all. They are gone since 22 Des 2026: ON BID without GPS is forbidden.
 */
function readTest(): { mode: 'C' | 'D'; intervalMs: number; high: boolean } {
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
  const seconds = Number(store('ce.locsec') ?? 30);
  return { mode: (store('ce.locmode') ?? 'C').toUpperCase() === 'D' ? 'D' : 'C', intervalMs: Number.isFinite(seconds) && seconds >= 10 && seconds <= 600 ? seconds * 1000 : 30_000, high: store('ce.lochigh') !== '0' };
}
const TEST = readTest();
/** While the GPS is off (or one reading just failed) the next reading comes soon, so new orders open again right after it is switched on. */
const RECHECK_MS = 5_000;
/** Counts fixes posted this session so a test run can confirm the mode really ran (read it in the console). */
const stats = { mode: TEST.mode, intervalMs: TEST.intervalMs, high: TEST.high, sent: 0 };
(window as unknown as { ceLocStats: typeof stats }).ceLocStats = stats;

let timer = 0;
let watchId: number | null = null;
let running = false;
let reading = false;
let bid: 'OFF_BID' | 'ON_BID' | 'BREAK' = 'OFF_BID';
let lastSent = 0;
/** The server knows the GPS is off; a failed report is repeated with the next reading. */
let toldOff = false;

const listeners = new Set<(fault: GpsFault | null) => void>();
const gps = createGpsWatch(() => announce());
const visibleFault = (): GpsFault | null => (bid === 'ON_BID' ? gps.lost() : null);
let announced: GpsFault | null = null;
function announce(): void {
  const fault = visibleFault();
  if (fault === announced) return;
  announced = fault;
  for (const listener of listeners) listener(fault);
}

/** A refused or rate-limited report is normal (OFF BID, too soon), so failures are silent. */
async function sendPosition(position: Position): Promise<boolean> {
  lastSent = Date.now(); stats.sent += 1;
  try {
    const { data } = await post<{ accepted: boolean; reason?: string }>('driver/location', position);
    // Too vague a position leaves the lock on the server closed; the other refusals (too soon, OFF BID) only come when there is no lock.
    if (data.reason === 'LOW_ACCURACY') return false;
    toldOff = false;
    return true;
  } catch { return false; }
}
/** The GPS works. While new orders are locked the red bar stays until the server took the position, because only that opens them again. */
async function report(position: Position): Promise<boolean> {
  if (!gps.lost()) gps.note(null);
  const taken = await sendPosition(position);
  if (taken && running) gps.note(null);
  return taken;
}
async function tellOff(): Promise<void> {
  const fault = gps.lost();
  if (!fault || toldOff) return;
  await post('driver/location/off', { reason: fault }).then(() => { toldOff = true; }, () => undefined);
}

async function check(): Promise<void> {
  if (!running || reading) return;
  window.clearTimeout(timer);
  if (document.visibilityState === 'visible') {
    reading = true;
    const result = await readGps(navigator.geolocation, TEST.high);
    reading = false;
    if (!running) return;
    if (result.on) await report(result.position); else { gps.note(result.fault); await tellOff(); }
    if (!running) return;
  }
  schedule();
}
function schedule(): void {
  window.clearTimeout(timer);
  if (TEST.mode === 'D' && !gps.unsure()) return;
  timer = window.setTimeout(() => { void check(); }, gps.unsure() ? RECHECK_MS : TEST.intervalMs);
}

/** Test mode D: the phone pushes positions; any error is judged by a normal reading. */
function watch(): void {
  if (watchId !== null || !navigator.geolocation) return;
  watchId = navigator.geolocation.watchPosition(
    ({ coords }) => { if (running && Date.now() - lastSent >= TEST.intervalMs) void sendPosition({ latitude: coords.latitude, longitude: coords.longitude, accuracy_m: Math.round(coords.accuracy) }); },
    () => { void check(); },
    { enableHighAccuracy: TEST.high, maximumAge: 0 },
  );
}

function start(): void {
  if (running) return;
  running = true;
  if (TEST.mode === 'D') watch();
  void check();
}

function stop(): void {
  running = false; toldOff = false; bid = 'OFF_BID';
  window.clearTimeout(timer);
  if (watchId !== null) { navigator.geolocation.clearWatch(watchId); watchId = null; }
  gps.reset();
  announce();
}

// A phone that was asleep or in another app reports again as soon as the app is back in front.
document.addEventListener('visibilitychange', () => { if (running && document.visibilityState === 'visible' && (gps.unsure() || Date.now() - lastSent > TEST.intervalMs / 2)) void check(); });

/**
 * Shares the driver's position with operations while ON BID or on BREAK, and only then, and watches whether the phone's GPS is still on:
 * switched off during ON BID, new orders are locked until a position arrives again (Cak Ed, 22 Des 2026).
 * Browsers pause pages in the background, so this runs while the app is open and in front.
 */
export const locationReporter = {
  sync(bidStatus: 'OFF_BID' | 'ON_BID' | 'BREAK'): void { if (bidStatus === 'OFF_BID') { stop(); return; } bid = bidStatus; start(); announce(); },
  stop,
  /** Why new orders are locked right now, or null. */
  gpsLost: visibleFault,
  onGps(listener: (fault: GpsFault | null) => void): () => void { listeners.add(listener); listener(visibleFault()); return () => { listeners.delete(listener); }; },
  /** A position read elsewhere (the "Nyalakan GPS HP" sheet): opens the lock at once instead of at the next reading. False when the server did not take it yet. */
  async accept(position: Position): Promise<boolean> { if (!running) return true; const taken = await report(position); if (running) schedule(); return taken; },
};

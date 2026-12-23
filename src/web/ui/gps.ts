/**
 * Reading the phone's GPS (Cak Ed, 22 Des 2026): the browser's permission says nothing about whether the phone's Lokasi is on, so the only proof is a fresh position.
 * No screen code here, so the rules can be tested without a phone.
 */
export type Position = { latitude: number; longitude: number; accuracy_m: number };
/** DENIED: Lokasi is off or blocked for this site (Android and iPhone answer the same for both). OFF: the phone has no position to give. */
export type GpsFault = 'DENIED' | 'OFF' | 'INACCURATE' | 'TIMEOUT' | 'UNSUPPORTED';
export type GpsReading = { on: true; position: Position } | { on: false; fault: GpsFault };

/** Mirrors MAX_ACCURACY_M in src/modules/drivers/operations.ts. */
const MAX_ACCURACY_M = 1_500;
const FAULT_OF_CODE: Record<number, GpsFault> = { 1: 'DENIED', 2: 'OFF', 3: 'TIMEOUT' };

function ask(geolocation: Geolocation, options: PositionOptions): Promise<GpsReading> {
  return new Promise((resolve) => {
    geolocation.getCurrentPosition(
      ({ coords }) => resolve(coords.accuracy > MAX_ACCURACY_M ? { on: false, fault: 'INACCURATE' } : { on: true, position: { latitude: coords.latitude, longitude: coords.longitude, accuracy_m: Math.round(coords.accuracy) } }),
      (error) => resolve({ on: false, fault: FAULT_OF_CODE[error.code] ?? 'OFF' }),
      options,
    );
  });
}

/** A screen the driver is waiting on: after this long, a position the phone read within the last minute is good enough. */
const WAIT_MS = 1_800;
export const RECENT_MS = 60_000;

/**
 * A fresh position (maximumAge 0: an old one would hide that the GPS was just switched off). Indoors the satellites can take many seconds, so the
 * precise and the ordinary (Wi-Fi and cell) reading run at the same time and the first position wins (Cak Ed, 24 Des 2026: two seconds at most).
 * With `recentMs`, a phone that has answered nothing after WAIT_MS may also hand over a position that young. A phone whose Lokasi is off has
 * answered with an error long before that.
 */
export function readGps(geolocation: Geolocation | undefined = navigator.geolocation, high = true, recentMs = 0): Promise<GpsReading> {
  if (!geolocation) return Promise.resolve({ on: false, fault: 'UNSUPPORTED' });
  return new Promise((resolve) => {
    let done = false;
    let failed = 0;
    let waiting: ReturnType<typeof setTimeout> | undefined;
    const finish = (reading: GpsReading): void => {
      if (done) return;
      done = true;
      clearTimeout(waiting);
      resolve(reading);
    };
    let last: GpsReading | null = null;
    const take = (options: PositionOptions, ordinary: boolean): void => {
      void ask(geolocation, options).then((reading) => {
        // Blocked is certain at once; any other fault waits for the other reading, and the ordinary one has the last word.
        if (reading.on || reading.fault === 'DENIED') { finish(reading); return; }
        if (ordinary || !last) last = reading;
        if (++failed === 2) finish(last);
      });
    };
    take({ enableHighAccuracy: high, timeout: 12_000, maximumAge: 0 }, false);
    take({ enableHighAccuracy: false, timeout: 8_000, maximumAge: 0 }, true);
    if (recentMs > 0) waiting = setTimeout(() => {
      // One failure already in hand (no signal) is no reason to trust an old position.
      if (failed > 0) return;
      void ask(geolocation, { enableHighAccuracy: false, timeout: 100, maximumAge: recentMs }).then((reading) => { if (reading.on && failed === 0) finish(reading); });
    }, WAIT_MS);
  });
}

/** Starts the phone looking before the driver taps ON BID, so the position is ready by then. Never brings up the browser's permission question. */
export function warmGps(): void {
  void navigator.permissions?.query({ name: 'geolocation' }).then((status) => { if (status.state === 'granted') return readGps(); return undefined; }).catch(() => undefined);
}

/** How much one failed reading counts; the GPS is called off at 4. A blocked phone is certain at once, a slow signal needs four in a row (about two minutes). */
const WEIGHT: Record<GpsFault, number> = { DENIED: 4, UNSUPPORTED: 4, OFF: 2, INACCURATE: 2, TIMEOUT: 1 };

/** Turns a series of readings into "GPS off" and "GPS on again"; `onChange` gets the fault, or null once it works again. */
export function createGpsWatch(onChange: (fault: GpsFault | null) => void) {
  let doubt = 0;
  let lost: GpsFault | null = null;
  return {
    note(fault: GpsFault | null): void {
      if (fault === null) { doubt = 0; if (lost) { lost = null; onChange(null); } return; }
      if (lost) return;
      doubt += WEIGHT[fault];
      if (doubt >= 4) { lost = fault; onChange(fault); }
    },
    lost: () => lost,
    /** Some reading failed but not enough of them yet: the next one should come soon. */
    unsure: () => doubt > 0,
    reset(): void { doubt = 0; lost = null; },
  };
}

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

/** A fresh position (maximumAge 0: an old one would hide that the GPS was just switched off). Indoors the precise reading can fail, so the ordinary one gets a turn too. */
export async function readGps(geolocation: Geolocation | undefined = navigator.geolocation, high = true): Promise<GpsReading> {
  if (!geolocation) return { on: false, fault: 'UNSUPPORTED' };
  const precise = await ask(geolocation, { enableHighAccuracy: high, timeout: 12_000, maximumAge: 0 });
  if (precise.on || precise.fault === 'DENIED') return precise;
  return ask(geolocation, { enableHighAccuracy: false, timeout: 8_000, maximumAge: 0 });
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

/**
 * Charge hujan from weather data (Cak Ed, 16 Nov 2026, poin 16): rain counts when the free Open-Meteo service reports at least
 * 0,5 mm in the last hour at the driver's position. When the service is down or says dry, the driver may ask with a photo and the
 * Admin OPS or HRD decides.
 */
export const RAIN_THRESHOLD_MM = 0.5;

export type RainReading = { available: true; mm: number; raining: boolean } | { available: false };

export async function readRain(latitude: number, longitude: number): Promise<RainReading> {
  const url = 'https://api.open-meteo.com/v1/forecast?latitude=' + latitude.toFixed(4) + '&longitude=' + longitude.toFixed(4) + '&current=precipitation&timezone=auto';
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (!response.ok) return { available: false };
    const body = (await response.json()) as { current?: { precipitation?: unknown } };
    const mm = body.current?.precipitation;
    if (typeof mm !== 'number' || !Number.isFinite(mm)) return { available: false };
    return { available: true, mm, raining: mm >= RAIN_THRESHOLD_MM };
  } catch {
    return { available: false };
  }
}

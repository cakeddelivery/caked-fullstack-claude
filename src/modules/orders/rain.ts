/**
 * Charge hujan from weather data (Cak Ed, 16 Nov 2026, poin 16; revised 22 Nov 2026): rain counts when the free Open-Meteo service
 * reports rain at the driver's position at a rate of at least 0,5 mm per hour, read from its newest finished 15-minute slot (the
 * finest step the service has). The reading is a recommendation; the driver may also switch the charge on by hand with a camera photo.
 */
export const RAIN_THRESHOLD_MM = 0.5;
/** Minutes in one Open-Meteo `minutely_15` slot. */
export const RAIN_SLOT_MINUTES = 15;

export type RainReading = { available: true; mm: number; mm_per_hour: number; raining: boolean } | { available: false };

/**
 * Picks the newest 15-minute slot that has already ended from an Open-Meteo `minutely_15` answer. Each value is the rain of the
 * 15 minutes before its time stamp. Times are local to the place (`timezone=auto`), so they are compared with the answer's own
 * `utc_offset_seconds`.
 */
export function rainFromMinutely15(body: unknown, now: Date): RainReading {
  const data = body as { utc_offset_seconds?: unknown; minutely_15?: { time?: unknown; precipitation?: unknown } } | null;
  const times = data?.minutely_15?.time;
  const values = data?.minutely_15?.precipitation;
  if (!Array.isArray(times) || !Array.isArray(values) || times.length !== values.length) return { available: false };
  const offset = typeof data?.utc_offset_seconds === 'number' ? data.utc_offset_seconds : 0;
  let best: { at: number; mm: number } | null = null;
  for (let index = 0; index < times.length; index++) {
    const time = times[index];
    const mm = values[index];
    if (typeof time !== 'string' || typeof mm !== 'number' || !Number.isFinite(mm)) continue;
    const at = Date.parse(time + 'Z') - offset * 1000;
    if (!Number.isFinite(at) || at > now.getTime()) continue;
    if (!best || at > best.at) best = { at, mm };
  }
  // A slot older than an hour says nothing about the rain now.
  if (!best || now.getTime() - best.at > 60 * 60_000) return { available: false };
  const mm = Math.max(0, Math.round(best.mm * 100) / 100);
  const perHour = Math.round(mm * (60 / RAIN_SLOT_MINUTES) * 100) / 100;
  return { available: true, mm, mm_per_hour: perHour, raining: perHour >= RAIN_THRESHOLD_MM };
}

export async function readRain(latitude: number, longitude: number, now = new Date()): Promise<RainReading> {
  const url = 'https://api.open-meteo.com/v1/forecast?latitude=' + latitude.toFixed(4) + '&longitude=' + longitude.toFixed(4)
    + '&minutely_15=precipitation&past_minutely_15=4&forecast_minutely_15=1&timezone=auto';
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (!response.ok) return { available: false };
    return rainFromMinutely15(await response.json(), now);
  } catch {
    return { available: false };
  }
}

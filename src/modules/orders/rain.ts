/**
 * Charge hujan from weather data (Cak Ed, 16 Nov 2026, poin 16; revised 22 Nov 2026): rain counts when the free Open-Meteo service
 * reports rain at the driver's position at a rate of at least 0,1 mm per hour (Cak Ed, 29 Nov 2026: lowered from 0,5), read from its newest finished 15-minute slot (the
 * finest step the service has). The reading is a recommendation; the driver may also switch the charge on by hand with a camera photo.
 */
export const RAIN_THRESHOLD_MM = 0.1;
/** Minutes in one Open-Meteo `minutely_15` slot. */
export const RAIN_SLOT_MINUTES = 15;

export type RainReading = { available: true; mm: number; mm_per_hour: number; raining: boolean } | { available: false };

/**
 * Cak Ed, 29 Nov 2026 ("di lapangan hujan tapi charge hujan tidak mendeteksi"): Open-Meteo has no measured 15-minute rain for Indonesia;
 * the 15-minute values are cut from hourly model data about 10 km wide, so a local shower is often shown as 0 in the one newest slot.
 * The reading therefore also looks at the second newest slot, at the hourly rain of the hour that is running now, and at the
 * weather code of this moment (drizzle, rain, showers and thunderstorm count as rain), and takes the strongest signal.
 */
export const RAIN_WEATHER_CODES = new Set([51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82, 95, 96, 99]);
const FORECAST_FIELDS = '&minutely_15=precipitation&past_minutely_15=4&forecast_minutely_15=1&hourly=precipitation&past_hours=1&forecast_hours=2&current=weather_code&timezone=auto';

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

type Series = { time?: unknown; [key: string]: unknown };
/** The values of one Open-Meteo series with their instants (UTC ms), oldest first; broken entries are skipped. */
function series(block: unknown, field: string, offsetSeconds: number): { at: number; value: number }[] {
  const data = block as Series | null | undefined;
  const times = data?.time;
  const values = data?.[field];
  if (!Array.isArray(times) || !Array.isArray(values) || times.length !== values.length) return [];
  const out: { at: number; value: number }[] = [];
  for (let index = 0; index < times.length; index++) {
    const time = times[index];
    const value = values[index];
    if (typeof time !== 'string' || typeof value !== 'number' || !Number.isFinite(value)) continue;
    const at = Date.parse(time + 'Z') - offsetSeconds * 1000;
    if (Number.isFinite(at)) out.push({ at, value });
  }
  return out.sort((a, b) => a.at - b.at);
}

/** Combines the 15-minute, hourly and weather-code signals of one Open-Meteo answer (see RAIN_WEATHER_CODES). */
export function rainFromForecast(body: unknown, now: Date): RainReading {
  const data = body as { utc_offset_seconds?: unknown; minutely_15?: unknown; hourly?: unknown; current?: { weather_code?: unknown } } | null;
  const offset = typeof data?.utc_offset_seconds === 'number' ? data.utc_offset_seconds : 0;
  const nowMs = now.getTime();
  const rates: number[] = [];
  // The two newest finished 15-minute slots (the last half hour), each turned into mm per hour.
  const slots = series(data?.minutely_15, 'precipitation', offset).filter((slot) => slot.at <= nowMs && nowMs - slot.at <= 60 * 60_000);
  for (const slot of slots.slice(-2)) rates.push(Math.round(slot.value * (60 / RAIN_SLOT_MINUTES) * 100) / 100);
  // The hour that is running now: its stamp is the end of the hour, so it is the first hourly entry after now.
  const hours = series(data?.hourly, 'precipitation', offset);
  const running = hours.find((hour) => hour.at > nowMs && hour.at - nowMs <= 60 * 60_000);
  if (running) rates.push(Math.round(running.value * 100) / 100);
  const code = data?.current?.weather_code;
  const codeRain = typeof code === 'number' && RAIN_WEATHER_CODES.has(code);
  if (!rates.length && typeof code !== 'number') return { available: false };
  const perHour = rates.length ? Math.max(0, ...rates) : 0;
  const newestSlot = slots.at(-1)?.value;
  const mm = Math.round((newestSlot !== undefined ? Math.max(0, newestSlot) : perHour / (60 / RAIN_SLOT_MINUTES)) * 100) / 100;
  return { available: true, mm, mm_per_hour: perHour, raining: perHour >= RAIN_THRESHOLD_MM || codeRain };
}

export async function readRain(latitude: number, longitude: number, now = new Date()): Promise<RainReading> {
  const url = 'https://api.open-meteo.com/v1/forecast?latitude=' + latitude.toFixed(4) + '&longitude=' + longitude.toFixed(4)
    + FORECAST_FIELDS;
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (!response.ok) return { available: false };
    return rainFromForecast(await response.json(), now);
  } catch {
    return { available: false };
  }
}

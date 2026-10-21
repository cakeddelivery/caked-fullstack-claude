import { isWithinHours } from './time.js';

/** Jam operasional in WIB, 24-hour HH:MM. The closing time may be 24:00 (midnight); opening may not. */
export const OPEN_TIME_PATTERN = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
export const CLOSE_TIME_PATTERN = /^(([01][0-9]|2[0-3]):[0-5][0-9]|24:00)$/;

/** Open or closed right now (WIB), or null when the outlet has no hours yet. */
export function openNow(openTime: string | null, closeTime: string | null, now: Date = new Date()): boolean | null {
  if (!openTime || !closeTime) return null;
  return isWithinHours(openTime, closeTime, now);
}

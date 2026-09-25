const TIME_ZONE = 'Asia/Jakarta';
const money = new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 });

export const rupiah = (value: unknown): string => (typeof value === 'number' && Number.isFinite(value) ? money.format(value) : 'Rp 0');
/** +62xxxxxxxxxx -> 0xxxxxxxxxx, the format drivers/admins actually type into a phone field; the server always
 * normalizes back to +62 on save regardless of which format the field shows. */
export const localPhone = (value: string): string => (value.startsWith('+62') ? '0' + value.slice(3) : value);
const asDate = (value: unknown): Date | null => {
  const parsed = typeof value === 'string' || typeof value === 'number' ? new Date(value) : value instanceof Date ? value : null;
  return parsed && !Number.isNaN(parsed.getTime()) ? parsed : null;
};
export const dateTime = (value: unknown): string => {
  const date = asDate(value);
  return date ? date.toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short', timeZone: TIME_ZONE }) : '—';
};
export const dateOnly = (value: unknown): string => {
  const date = asDate(value);
  return date ? date.toLocaleDateString('id-ID', { dateStyle: 'long', timeZone: TIME_ZONE }) : '—';
};
export const clock = (value: unknown): string => {
  const date = asDate(value);
  return date ? date.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', timeZone: TIME_ZONE, hour12: false }) : '--:--';
};
/** Operational day key in Asia/Jakarta, YYYY-MM-DD. */
export const dayKey = (value: Date = new Date()): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(value);

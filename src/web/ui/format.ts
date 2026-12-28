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
/** "22 Des 2026": for lists on a phone, where the full month name breaks the line. */
export const dateShort = (value: unknown): string => {
  const date = asDate(value);
  return date ? date.toLocaleDateString('id-ID', { dateStyle: 'medium', timeZone: TIME_ZONE }) : '—';
};
/** A half-open period [start, end) as its first and last day: a week ending Monday 00.00 reads as ending on Sunday. */
export const periodDays = (start: string, end: string): string => {
  const last = new Date(Math.max(Date.parse(start), Date.parse(end) - 1));
  return dateShort(start) + ' – ' + dateShort(last);
};
/** "2026-12" -> "Desember 2026"; anything else is shown as it came. */
export const monthName = (period: string): string => (/^\d{4}-\d{2}$/.test(period)
  ? new Date(period + '-15T12:00:00+07:00').toLocaleDateString('id-ID', { month: 'long', year: 'numeric', timeZone: TIME_ZONE }) : period);
export const clock = (value: unknown): string => {
  const date = asDate(value);
  return date ? date.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', timeZone: TIME_ZONE, hour12: false }) : '--:--';
};
/** Operational day key in Asia/Jakarta, YYYY-MM-DD. */
export const dayKey = (value: Date = new Date()): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(value);
/** "22.41", or "Besok 07.30" when it falls after midnight: for a moment at most a day ahead. */
export const untilClock = (value: unknown, now: Date = new Date()): string => {
  const date = asDate(value);
  return (date && dayKey(date) !== dayKey(now) ? 'Besok ' : '') + clock(value);
};
/** Title Case for system-generated labels (fee lines, charges, discounts): every word starts with a capital letter; words that are already capitalised or abbreviations stay as they are. */
export const titleCase = (value: string): string =>
  value.replace(/(^|[\s(\/])([a-zà-ÿ])/g, (_match, pre: string, letter: string) => pre + letter.toUpperCase());
/** Product lines carry the Merchant's own product name, so only the fee, charge and discount lines are title-cased. */
export const lineLabel = (line: { kind?: string; label: string }): string => (line.kind === 'PRODUCT' ? line.label : titleCase(line.label));
/** The amount of an invoice line: a discount is stored as a positive number, but it lowers the bill. */
export const lineMoney = (line: { kind?: string; amount: number }): string => (line.kind === 'DISCOUNT' ? '- ' : '') + rupiah(line.amount);

const TIME_ZONE = 'Asia/Jakarta';
const dayFormat = new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' });
const hourMinuteFormat = new Intl.DateTimeFormat('en-GB', { timeZone: TIME_ZONE, hour: '2-digit', minute: '2-digit', hour12: false });

/** Operational day (YYYY-MM-DD) in Asia/Jakarta. Timestamps stay UTC; only the day boundary is Jakarta-local. */
export const businessDate = (value: Date = new Date()): string => dayFormat.format(value);

/** [hour, minute] in Asia/Jakarta, for scheduling and staleness checks tied to the 23:59 close. */
export const jakartaHourMinute = (value: Date = new Date()): [number, number] => {
  const [hour, minute] = hourMinuteFormat.format(value).split(':').map(Number);
  return [hour ?? 0, minute ?? 0];
};

/** The business date immediately before the given one (Jakarta has no daylight saving, so 24h back is always safe). */
export const previousBusinessDate = (date: string): string => businessDate(new Date(new Date(date + 'T00:00:00+07:00').getTime() - 60 * 1000));

/** The business date `days` after the given one; a negative number counts back. */
export const shiftBusinessDate = (date: string, days: number): string => businessDate(new Date(new Date(date + 'T12:00:00+07:00').getTime() + days * 86_400_000));

/** 0=Sunday..6=Saturday, in Asia/Jakarta — for per-day-of-week schedules (e.g. merchant_branch_hours). */
export function jakartaDayOfWeek(value: Date = new Date()): number {
  const weekday = new Intl.DateTimeFormat('en-US', { timeZone: TIME_ZONE, weekday: 'short' }).format(value);
  return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(weekday);
}

/** True when today (Asia/Jakarta) is one of the branch's routine days off (0=Sunday..6=Saturday). */
export function isClosedDay(closedDays: readonly number[] | null | undefined, now: Date = new Date()): boolean {
  return !!closedDays?.length && closedDays.includes(jakartaDayOfWeek(now));
}

/** True when `now` (Asia/Jakarta) falls within [opensAt, closesAt), handling an overnight window (e.g. opens 18:00,
 * closes 02:00). Either bound unset means no schedule is enforced — always "open" for that purpose. */
export function isWithinHours(opensAt: string | null | undefined, closesAt: string | null | undefined, now: Date = new Date()): boolean {
  if (!opensAt || !closesAt) return true;
  const [hour, minute] = jakartaHourMinute(now);
  const current = hour * 60 + minute;
  const [openHour, openMinute] = opensAt.split(':').map(Number);
  const [closeHour, closeMinute] = closesAt.split(':').map(Number);
  const start = (openHour ?? 0) * 60 + (openMinute ?? 0);
  const end = (closeHour ?? 0) * 60 + (closeMinute ?? 0);
  return start <= end ? current >= start && current < end : current >= start || current < end;
}

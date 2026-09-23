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

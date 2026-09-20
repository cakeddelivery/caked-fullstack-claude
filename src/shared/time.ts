const TIME_ZONE = 'Asia/Jakarta';
const dayFormat = new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' });

/** Operational day (YYYY-MM-DD) in Asia/Jakarta. Timestamps stay UTC; only the day boundary is Jakarta-local. */
export const businessDate = (value: Date = new Date()): string => dayFormat.format(value);

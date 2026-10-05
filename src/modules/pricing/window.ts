export type OperatingWindow = { opensAt: string; closesAt: string; nightStartsAt: string; nightEndsAt: string };

const toMinutes = (clock: string): number => {
  const [hours, minutes] = clock.split(':').map(Number);
  return (hours ?? 0) * 60 + (minutes ?? 0);
};

/** True when `now` falls inside [start, end), also across midnight (e.g. 18:00 to 06:00). */
function within(now: number, start: number, end: number): boolean {
  return start <= end ? now >= start && now < end : now >= start || now < end;
}

/**
 * Night and out-of-hours charges are decided by the clock, never typed by the driver (Owner, 4 Okt 2026).
 * Times come from the area's operating hours in Asia/Jakarta; with no hours on file nothing is charged automatically.
 */
export function serviceWindow(hours: OperatingWindow | null | undefined, now: Date): { night: boolean; out_of_operation: boolean } {
  if (!hours) return { night: false, out_of_operation: false };
  const clock = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(now);
  const current = toMinutes(clock);
  const opens = toMinutes(hours.opensAt);
  const closes = toMinutes(hours.closesAt);
  return {
    night: within(current, toMinutes(hours.nightStartsAt), toMinutes(hours.nightEndsAt)),
    // Equal open and close times mean the area never closes, so nothing is out of hours.
    out_of_operation: opens !== closes && !within(current, opens, closes),
  };
}

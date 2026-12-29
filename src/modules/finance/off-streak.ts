import { and, eq, gte, lt, or } from 'drizzle-orm';
import type { Database, Transaction } from '../../db/client.js';
import { driverStatusEvents } from '../../db/schema.js';
import { businessDate } from '../../shared/time.js';
import { attendanceAddDays } from './attendance-fees.js';
import { mitraWorkDays } from './mitra-reward.js';

/** Owner, 12 Nov 2026: whole-day OFF fees stop after this many consecutive OFF days; the minus saldo becomes an arrears to settle before resign or reactivation. */
export const MAX_OFF_FEE_DAYS = 7;

/** `driverId:day` keys of every day with ON BID/BREAK evidence in [fromDate, toDate] (Jakarta days). */
export async function workedDays(db: Database | Transaction, fromDate: string, toDate: string): Promise<Set<string>> {
  const events = await db.select().from(driverStatusEvents).where(and(
    gte(driverStatusEvents.occurredAt, new Date(fromDate + 'T00:00:00+07:00')), lt(driverStatusEvents.occurredAt, new Date(attendanceAddDays(toDate, 1) + 'T00:00:00+07:00')),
    or(eq(driverStatusEvents.toState, 'ON_BID'), eq(driverStatusEvents.toState, 'BREAK'), eq(driverStatusEvents.fromState, 'ON_BID'), eq(driverStatusEvents.fromState, 'BREAK'))));
  return new Set([...events.map((event) => event.driverId + ':' + businessDate(event.occurredAt)), ...await mitraWorkDays(db, fromDate, toDate)]);
}

/** Consecutive whole-day OFF days ending the day before `date`, counted back (at most MAX_OFF_FEE_DAYS) but not before `floor`, the driver's first chargeable day. */
export function offStreakBefore(worked: Set<string>, driverId: string, date: string, floor: string | null): number {
  let streak = 0;
  for (let back = 1; back <= MAX_OFF_FEE_DAYS; back += 1) {
    const day = attendanceAddDays(date, -back);
    if ((floor && day < floor) || worked.has(driverId + ':' + day)) break;
    streak += 1;
  }
  return streak;
}

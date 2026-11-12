import { and, eq, gte, lt, or, sql } from 'drizzle-orm';
import type { Database, Transaction } from '../../db/client.js';
import { driverBalanceEntries, driverFeeRules, driverStatusEvents, drivers, orders } from '../../db/schema.js';
import { businessDate } from '../../shared/time.js';
import { postEntry } from './ledger.js';

export function attendanceWeekStart(date: string): string {
  // Use the calendar date at UTC noon, not midnight Jakarta (which is the preceding UTC day).
  const anchor = new Date(date + 'T12:00:00Z');
  anchor.setUTCDate(anchor.getUTCDate() - ((anchor.getUTCDay() + 6) % 7));
  return anchor.toISOString().slice(0, 10);
}
export const attendanceAddDays = (date: string, days: number): string => businessDate(new Date(new Date(date + 'T00:00:00+07:00').getTime() + days * 86400000));

/** Whole-day absence: no working shift evidence, not the final OFF transition of a working day. */
export async function attendanceForWeek(db: Database | Transaction, start: string) {
  const lower = new Date(start + 'T00:00:00+07:00');
  const upper = new Date(attendanceAddDays(start, 7) + 'T00:00:00+07:00');
  const events = await db.select().from(driverStatusEvents).where(and(gte(driverStatusEvents.occurredAt, lower), lt(driverStatusEvents.occurredAt, upper), or(eq(driverStatusEvents.toState, 'ON_BID'), eq(driverStatusEvents.toState, 'BREAK'), eq(driverStatusEvents.fromState, 'ON_BID'), eq(driverStatusEvents.fromState, 'BREAK'))));
  const completed = await db.select().from(orders).where(and(eq(orders.status, 'COMPLETED'), gte(orders.completedAt, lower), lt(orders.completedAt, upper)));
  const worked = new Set(events.map((e) => e.driverId + ':' + businessDate(e.occurredAt)));
  const on = new Set(events.filter((e) => e.toState === 'ON_BID' || e.fromState === 'ON_BID').map((e) => e.driverId + ':' + businessDate(e.occurredAt)));
  const deliveries = new Set(completed.filter((o) => o.assignedDriverId && o.completedAt).map((o) => o.assignedDriverId + ':' + businessDate(o.completedAt!)));
  return { worked, on, deliveries };
}

/**
 * `feesFrom`: the first day this driver can be charged (the fee start date, or the day after their first approved top-up, whichever is later).
 * Days before it are not counted at all, so the first whole-day OFF AFTER it is the free one. The Sunday-only shortfall fine needs the whole week.
 */
export function offChargeDays(driverId: string, start: string, attendance: Awaited<ReturnType<typeof attendanceForWeek>>, through: string, feesFrom: string | null = null) {
  const days = Array.from({ length: 7 }, (_, i) => attendanceAddDays(start, i)).filter((d) => d <= through);
  const off = days.filter((d) => (!feesFrom || d >= feesFrom) && !attendance.worked.has(driverId + ':' + d));
  const additional = off.slice(1);
  const sunday = attendanceAddDays(start, 6);
  const wholeWeek = !feesFrom || feesFrom <= start;
  const soleSundayFine = wholeWeek && off.length === 1 && off[0] === sunday && !days.slice(0, 6).every((d) => attendance.on.has(driverId + ':' + d) && attendance.deliveries.has(driverId + ':' + d));
  return { additional, soleSundayFine };
}

/** Shares ledger keys with ON-day close. Lock before checking cap so concurrent close jobs cannot overspend it. */
export async function postOffFees(tx: Transaction, driver: typeof drivers.$inferSelect, date: string, start: string, runBy: string | null, additional: boolean) {
  await tx.select({ id: drivers.id }).from(drivers).where(eq(drivers.id, driver.id)).for('update');
  const rules = await tx.select().from(driverFeeRules).where(eq(driverFeeRules.status, 'ACTIVE'));
  const rule = (code: string) => rules.find((r) => r.code === code);
  const common = { driverId: driver.id, businessDate: date, createdBy: runBy, metadata: { week_start: start, off_day: true } };
  const absence = rule('WEEKLY_ABSENCE_PENALTY');
  let absenceAmount = 0;
  if (absence?.amount && await postEntry(tx, { ...common, type: 'WEEKLY_ABSENCE_PENALTY', amount: -absence.amount, description: 'Denda Bolos minggu ' + start })) absenceAmount = absence.amount;
  const totals = { absence: absenceAmount, dues: 0, penalties: 0, bpjstk: 0 };
  if (!additional) return totals; // Sole Sunday shortfall retains only the existing absence fine.
  const dues = rule('DAILY_DUES');
  if (dues?.amount && await postEntry(tx, { ...common, type: 'DAILY_DUES', amount: -dues.amount, description: 'Iuran operasional ' + date })) totals.dues = dues.amount;
  // Denda Target only applies to a day the driver was ON BID (Owner, 12 Nov 2026); a whole-day OFF gets Denda Bolos, iuran and BPJSTK.
  const bpjs = rule('BPJSTK_DAILY');
  if (driver.bpjstkActive && bpjs?.amount) {
    const month = date.slice(0, 7) + '-01';
    const next = new Date(month + 'T12:00:00Z'); next.setUTCMonth(next.getUTCMonth() + 1);
    const [used] = await tx.select({ amount: sql<number>`coalesce(sum(-${driverBalanceEntries.amount}), 0)::int` }).from(driverBalanceEntries).where(and(eq(driverBalanceEntries.driverId, driver.id), eq(driverBalanceEntries.entryType, 'DAILY_BPJSTK'), gte(driverBalanceEntries.businessDate, month), lt(driverBalanceEntries.businessDate, next.toISOString().slice(0, 10))));
    const amount = Math.min(bpjs.amount, Math.max(0, (bpjs.monthlyCap ?? bpjs.amount * 30) - Number(used?.amount ?? 0)));
    if (amount && await postEntry(tx, { ...common, type: 'DAILY_BPJSTK', amount: -amount, description: 'BPJSTK harian ' + date })) totals.bpjstk = amount;
  }
  return totals;
}

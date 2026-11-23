import { and, eq, gte, inArray, lt, sql } from 'drizzle-orm';
import type { Database, Transaction } from '../../db/client.js';
import { driverBalanceEntries } from '../../db/schema.js';

/** Monthly BPJSTK bill a driver pays through daily deductions (Owner, 12 Nov 2026: Rp28.400). Used when the rule has no target set. */
export const BPJSTK_MONTHLY_DEFAULT = 28_400;

type BpjsRule = { amount: number; monthlyCap: number | null };

export const bpjstkMonthlyTarget = (rule: BpjsRule) => (rule.monthlyCap && rule.monthlyCap > 0 ? rule.monthlyCap : BPJSTK_MONTHLY_DEFAULT);

/**
 * Today's BPJSTK deduction: the daily amount, but never more than what is still owed this month.
 * Once the month's deductions reach the bill, charging stops; the last deduction is just the remainder
 * (e.g. Rp1.400 instead of Rp1.500), so the driver never overpays (Owner, 12 Nov 2026).
 */
export const bpjstkChargeFor = (rule: BpjsRule, paidThisMonth: number) => Math.max(0, Math.min(rule.amount, bpjstkMonthlyTarget(rule) - Math.max(0, paidThisMonth)));

const monthBounds = (date: string) => {
  const start = date.slice(0, 7) + '-01';
  const next = new Date(start + 'T12:00:00Z');
  next.setUTCMonth(next.getUTCMonth() + 1);
  return { start, end: next.toISOString().slice(0, 10) };
};

/** Net BPJSTK deducted per driver in the calendar month of `date` (reversals count back). */
export async function bpjstkPaidThisMonth(db: Database | Transaction, driverIds: string[], date: string): Promise<Map<string, number>> {
  if (!driverIds.length) return new Map();
  const { start, end } = monthBounds(date);
  const rows = await db.select({ driverId: driverBalanceEntries.driverId, paid: sql<number>`coalesce(sum(-${driverBalanceEntries.amount}), 0)::int` })
    .from(driverBalanceEntries)
    .where(and(inArray(driverBalanceEntries.driverId, driverIds), eq(driverBalanceEntries.entryType, 'DAILY_BPJSTK'), gte(driverBalanceEntries.businessDate, start), lt(driverBalanceEntries.businessDate, end)))
    .groupBy(driverBalanceEntries.driverId);
  return new Map(rows.map((row) => [row.driverId, Number(row.paid)]));
}

const lastDayOf = (date: string) => new Date(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)), 0)).getUTCDate();

/**
 * Monthly BPJSTK drivers (Cak Ed, 23 Nov 2026): the bill falls on the day-of-month of `start`, from `start` onward.
 * A start day the month does not have (29-31) falls on that month's last day instead.
 */
export function monthlyBpjstkDue(start: string | null | undefined, date: string): boolean {
  if (!start || !/^\d{4}-\d{2}-\d{2}$/.test(start) || date < start) return false;
  return Number(date.slice(8, 10)) === Math.min(Number(start.slice(8, 10)), lastDayOf(date));
}

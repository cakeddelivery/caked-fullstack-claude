import { eq } from 'drizzle-orm';
import type { Database, Transaction } from '../../db/client.js';
import { appSettings, driverBalanceEntries } from '../../db/schema.js';
import { sql } from 'drizzle-orm';

export const FEES_START_KEY = 'fees_start_date';

/**
 * First business day (YYYY-MM-DD, Jakarta) on which driver dues, fines and absence fees may be charged. Unset means no
 * limit. The trial reset (1 Nov 2026) wiped the close-run and attendance records, so the schedulers' catch-up read every
 * earlier day as a whole-day absence and charged it; days before this date are never charged.
 */
export async function feesStartDate(db: Database | Transaction): Promise<string | null> {
  const [row] = await db.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, FEES_START_KEY));
  return typeof row?.value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(row.value) ? row.value : null;
}

/** Business date of each driver's first approved top-up. A driver without one has never put money in and is not charged for whole-day OFF (Owner, 12 Nov 2026). */
export async function firstTopUpDates(db: Database | Transaction): Promise<Map<string, string>> {
  const rows = await db.select({ driverId: driverBalanceEntries.driverId, date: sql<string>`min(${driverBalanceEntries.businessDate})` }).from(driverBalanceEntries).where(eq(driverBalanceEntries.entryType, 'DEPOSIT')).groupBy(driverBalanceEntries.driverId);
  return new Map(rows.map((row) => [row.driverId, row.date]));
}

/** First day whole-day OFF fees may be charged to a driver: the later of the fee start date and the day after their first top-up; null when they never topped up. */
export function driverFeesFrom(globalFrom: string | null, firstTopUp: string | undefined, nextDay: (date: string) => string): string | null {
  if (!firstTopUp) return null;
  const afterTopUp = nextDay(firstTopUp);
  return globalFrom && globalFrom > afterTopUp ? globalFrom : afterTopUp;
}

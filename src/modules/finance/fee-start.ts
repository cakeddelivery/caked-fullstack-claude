import { eq } from 'drizzle-orm';
import type { Database, Transaction } from '../../db/client.js';
import { appSettings } from '../../db/schema.js';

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

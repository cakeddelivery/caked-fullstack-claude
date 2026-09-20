import { sql } from 'drizzle-orm';
import type { Transaction } from '../../db/client.js';
import { drivers } from '../../db/schema.js';

/** DRE-MMYY-nnnn, numbered per month. The advisory lock keeps two approvals from taking the same number. */
export async function nextDriverCode(tx: Transaction, now: Date = new Date()): Promise<string> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('driver_code'))`);
  const prefix = 'DRE-' + String(now.getUTCMonth() + 1).padStart(2, '0') + String(now.getUTCFullYear()).slice(2) + '-';
  const [row] = await tx.select({ total: sql<number>`count(*)::int` }).from(drivers).where(sql`${drivers.driverCode} like ${prefix + '%'}`);
  return prefix + String((row?.total ?? 0) + 1).padStart(4, '0');
}

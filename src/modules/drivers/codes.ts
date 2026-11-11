import { sql } from 'drizzle-orm';
import type { Transaction } from '../../db/client.js';
import { drivers } from '../../db/schema.js';

/** DRE-MMYY-nnnn, numbered per month. The advisory lock keeps two approvals from taking the same number. */
export async function nextDriverCode(tx: Transaction, now: Date = new Date()): Promise<string> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('driver_code'))`);
  const prefix = 'DRE-' + String(now.getUTCMonth() + 1).padStart(2, '0') + String(now.getUTCFullYear()).slice(2) + '-';
  // Highest number in use, not a row count: the Owner can rename IDs (driver import), which would make a count hand out a code that already exists.
  const [row] = await tx.select({ last: sql<number>`coalesce(max(substring(${drivers.driverCode} from ${prefix.length + 1}::int)::int), 0)::int` }).from(drivers).where(sql`${drivers.driverCode} ~ ${'^' + prefix + '[0-9]+$'}`);
  return prefix + String((row?.last ?? 0) + 1).padStart(4, '0');
}

import { sql } from 'drizzle-orm';
import type { Database } from '../../db/client.js';

export type RetentionResult = Record<string, number>;

const DAY = 24 * 60 * 60_000;
export const AUDIT_RETENTION_DAYS = 365;
// Deleted in slices so one nightly pass never holds a long lock on a busy table.
const BATCH = 5000;

async function purge(db: Database, table: string, condition: ReturnType<typeof sql>): Promise<number> {
  let total = 0;
  for (let pass = 0; pass < 20; pass += 1) {
    const rows = await db.execute<{ id: string }>(sql`delete from ${sql.raw(table)} where id in (select id from ${sql.raw(table)} where ${condition} limit ${BATCH}) returning id`);
    total += rows.length;
    if (rows.length < BATCH) break;
  }
  return total;
}

/**
 * Removes only data that has no business value once it is old (audit kesiapan rilis, 8 Nov 2026): used or expired login codes,
 * finished retry keys, delivered or abandoned WhatsApp queue rows, and audit log rows older than 12 months (Cak Ed, 12 Nov 2026; the nightly
 * database backups in R2 still hold older ones). Ledgers, orders and sessions are never touched.
 */
export async function purgeOldData(db: Database, now: Date = new Date()): Promise<RetentionResult> {
  const ago = (days: number) => new Date(now.getTime() - days * DAY).toISOString();
  return {
    otp_challenges: await purge(db, 'otp_challenges', sql`expires_at < ${ago(7)}`),
    email_otp_challenges: await purge(db, 'email_otp_challenges', sql`expires_at < ${ago(7)}`),
    // Holds the sign-up form of people who never finished, so it goes sooner than the plain codes.
    wa_login_challenges: await purge(db, 'wa_login_challenges', sql`expires_at < ${ago(1)}`),
    step_up_challenges: await purge(db, 'step_up_challenges', sql`expires_at < ${ago(7)}`),
    idempotency_records: await purge(db, 'idempotency_records', sql`status = 'COMPLETED' and created_at < ${ago(30)}`),
    notification_outbox_sent: await purge(db, 'notification_outbox', sql`status = 'SENT' and created_at < ${ago(90)}`),
    audit_logs: await purge(db, 'audit_logs', sql`occurred_at < ${ago(AUDIT_RETENTION_DAYS)}`),
    notification_outbox_failed: await purge(db, 'notification_outbox', sql`status in ('FAILED', 'EXPIRED') and created_at < ${ago(180)}`),
  };
}

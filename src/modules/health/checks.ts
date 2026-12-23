import { statfsSync } from 'node:fs';
import { and, eq, gte, lt, sql } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { dailyCloseRuns, notificationOutbox } from '../../db/schema.js';
import { within } from '../../shared/within.js';
import { businessDate, jakartaHourMinute, previousBusinessDate } from '../../shared/time.js';

export type HealthCheck = { status: 'ok' | 'fail'; detail?: unknown };
export type HealthChecks = Record<string, HealthCheck>;

// Backlogs beyond these counts point to a stuck outbox worker or a dead notification provider, not normal traffic noise.
const OUTBOX_FAILED_THRESHOLD = 5;
// Only recent failures count: old ones that were never retried say nothing about whether delivery works today, and counting them forever kept the check red for good.
const OUTBOX_FAILED_WINDOW_MS = 24 * 60 * 60_000;
const OUTBOX_STUCK_PENDING_THRESHOLD = 20;
const OUTBOX_STUCK_AGE_MS = 10 * 60_000;
const DISK_FREE_RATIO_MIN = 0.1;
/** A pool with no free connection never answers and never fails, so waiting has an end here (staging, 23 Des 2026). */
const DATABASE_ANSWER_MS = 5_000;
/** Early warning: below this the Owner gets one WhatsApp per day, long before the 10% emergency line (audit kesiapan rilis, 8 Nov 2026). */
export const DISK_FREE_RATIO_WARN = 0.2;

/** Free-space ratio of the root disk, or null where the platform cannot tell. */
export function diskFreeRatio(): number | null {
  try { const free = statfsSync('/'); return Number(free.bavail) / Number(free.blocks); } catch { return null; }
}

/**
 * Staging runs without scheduled jobs, so WhatsApp messages from test orders stay PENDING for good. That backlog must not turn
 * /health/ready red there (it failed the staging deploy on 14 Des 2026), so the outbox is only reported, not judged, on a staging host.
 */
function onStagingHost(): boolean {
  try { return new URL(process.env.ALLOWED_ORIGIN ?? '').hostname.startsWith('staging'); } catch { return false; }
}

/** The checks behind /health/ready, shared with the alert scheduler so the page and the WhatsApp alert never disagree. */
export async function runHealthChecks(db: Database, answerWithinMs = DATABASE_ANSWER_MS): Promise<HealthChecks> {
  const checks: HealthChecks = {};
  const databaseChecks = readDatabaseChecks(db);
  const late: HealthChecks = { db: { status: 'fail', detail: { reason: 'TIMEOUT' } } };
  Object.assign(checks, await within(answerWithinMs, databaseChecks, late));
  try {
    const free = statfsSync('/');
    const freeRatio = Number(free.bavail) / Number(free.blocks);
    checks.disk = { status: freeRatio < DISK_FREE_RATIO_MIN ? 'fail' : 'ok', detail: { free_ratio: Math.round(freeRatio * 100) / 100 } };
  } catch { /* statfsSync unsupported on this platform (e.g. local Windows dev) — skip rather than report a false failure */ }
  return checks;
}

/** Never throws: each check catches its own failure. */
async function readDatabaseChecks(db: Database): Promise<HealthChecks> {
  const checks: HealthChecks = {};
  try {
    await db.execute(sql`select id from users limit 0`);
    await db.execute(sql`select id from sessions limit 0`);
    await db.execute(sql`select id from otp_challenges limit 0`);
    await db.execute(sql`select id from audit_logs limit 0`);
    await db.execute(sql`select id from orders limit 0`);
    await db.execute(sql`select id from drivers limit 0`);
    await db.execute(sql`select id from setup_charges limit 0`);
    checks.db = { status: 'ok' };
  } catch { checks.db = { status: 'fail' }; }
  try {
    const [failed] = await db.select({ count: sql<number>`count(*)::int` }).from(notificationOutbox).where(and(eq(notificationOutbox.status, 'FAILED'), gte(notificationOutbox.createdAt, new Date(Date.now() - OUTBOX_FAILED_WINDOW_MS))));
    const [stuck] = await db.select({ count: sql<number>`count(*)::int` }).from(notificationOutbox).where(and(eq(notificationOutbox.status, 'PENDING'), lt(notificationOutbox.createdAt, new Date(Date.now() - OUTBOX_STUCK_AGE_MS))));
    const failedCount = failed?.count ?? 0; const stuckCount = stuck?.count ?? 0;
    checks.outbox = { status: !onStagingHost() && (failedCount > OUTBOX_FAILED_THRESHOLD || stuckCount > OUTBOX_STUCK_PENDING_THRESHOLD) ? 'fail' : 'ok', detail: { failed: failedCount, stuck_pending: stuckCount } };
  } catch { checks.outbox = { status: 'fail' }; }
  try {
    const [hour] = jakartaHourMinute();
    if (hour >= 1) {
      const yesterday = previousBusinessDate(businessDate());
      const [run] = await db.select({ status: dailyCloseRuns.status, startedAt: dailyCloseRuns.startedAt }).from(dailyCloseRuns).where(eq(dailyCloseRuns.businessDate, yesterday));
      // A missing row is not itself a failure — the scheduler's catch-up runs it within a minute of restart (and
      // tests never start the scheduler at all). Only a persisted FAILED row, or a RUNNING one stuck well past the
      // scheduler's own re-entry window, indicates a real problem worth waking someone up for.
      const stuckRunning = run?.status === 'RUNNING' && Date.now() - run.startedAt.getTime() > 15 * 60_000;
      const failed = run?.status === 'FAILED' || stuckRunning;
      checks.daily_close = { status: failed ? 'fail' : 'ok', detail: { business_date: yesterday, status: run?.status ?? 'MISSING' } };
    } else checks.daily_close = { status: 'ok', detail: { skipped: 'before 01:00 WIB catch-up window' } };
  } catch { checks.daily_close = { status: 'fail' }; }
  return checks;
}

export const isHealthy = (checks: HealthChecks): boolean => Object.values(checks).every((check) => check.status === 'ok');

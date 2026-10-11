import { and, eq, gte, isNotNull, lt, sql } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { driverFeeRules, driverStatusEvents, driverWeeklyCloseRuns, drivers, orders } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import { AppError } from '../../shared/errors.js';
import { businessDate, jakartaDayOfWeek, jakartaHourMinute } from '../../shared/time.js';
import { postEntry } from './ledger.js';

/** Monday of the ISO week (Asia/Jakarta) containing `date`. Same math as merchant-settlement.ts's own weekStart. */
function weekStart(date: string): string {
  const anchor = new Date(date + 'T00:00:00+07:00');
  const isoDay = anchor.getUTCDay() === 0 ? 7 : anchor.getUTCDay(); // 1=Mon..7=Sun
  anchor.setUTCDate(anchor.getUTCDate() - (isoDay - 1));
  return businessDate(anchor);
}
function addDays(date: string, days: number): string {
  return businessDate(new Date(new Date(date + 'T00:00:00+07:00').getTime() + days * 24 * 60 * 60 * 1000));
}
/** The six Senin-Sabtu business dates of the week starting `weekStartDate`; Minggu itself is never evaluated. */
const weekdays = (weekStartDate: string): string[] => Array.from({ length: 6 }, (_, index) => addDays(weekStartDate, index));
const dayColumn = (column: unknown) => sql<string>`to_char((${column} at time zone 'Asia/Jakarta')::date, 'YYYY-MM-DD')`;

export type WeeklyAttendanceSummary = { week_start: string; drivers_processed: number; drivers_fined: number; days_fined: number; penalty_total: number };

/**
 * Weekly ON BID attendance close (Owner, 11 Okt 2026). One free non-qualifying day per week (Senin-Minggu); every
 * Senin-Sabtu day beyond that which isn't ON BID with >=1 order selesai costs WEEKLY_ABSENCE_PENALTY, posted with
 * that day's own business_date so it is idempotent per driver+day exactly like the daily close entries are.
 * Minggu itself is never counted or charged. Only drivers active for the whole week (joined before it started) are
 * evaluated, so a driver who joined mid-week is never penalised for days before they existed.
 */
export async function runWeeklyAttendanceClose(db: Database, input: { weekStartDate?: string | undefined; trigger: 'SCHEDULE' | 'MANUAL'; runBy: string | null; requestId: string }): Promise<WeeklyAttendanceSummary & { already_done: boolean }> {
  const start = input.weekStartDate ?? weekStart(businessDate());
  if (start > weekStart(businessDate())) throw new AppError(422, 'WEEKLY_CLOSE_FUTURE', 'Minggu penutupan tidak boleh di masa depan.');
  const days = weekdays(start);
  const rangeStart = new Date(start + 'T00:00:00+07:00');
  const rangeEnd = new Date(addDays(start, 6) + 'T00:00:00+07:00'); // start of Minggu: excludes it from the window

  const claimed = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'weekly-attendance:' + start}))`);
    const [existing] = await tx.select().from(driverWeeklyCloseRuns).where(eq(driverWeeklyCloseRuns.weekStart, start));
    if (existing?.status === 'COMPLETED') return { done: existing.summary as WeeklyAttendanceSummary };
    if (existing?.status === 'RUNNING' && Date.now() - existing.startedAt.getTime() < 10 * 60 * 1000) throw new AppError(409, 'WEEKLY_CLOSE_RUNNING', 'Penutupan mingguan sedang berjalan.');
    if (existing) await tx.update(driverWeeklyCloseRuns).set({ status: 'RUNNING', trigger: input.trigger, startedAt: new Date(), finishedAt: null, runBy: input.runBy }).where(eq(driverWeeklyCloseRuns.id, existing.id));
    else await tx.insert(driverWeeklyCloseRuns).values({ weekStart: start, status: 'RUNNING', trigger: input.trigger, runBy: input.runBy });
    return { done: null };
  });
  if (claimed.done) return { ...claimed.done, already_done: true };

  try {
    const summary = await db.transaction(async (tx) => {
      const [rule] = await tx.select().from(driverFeeRules).where(and(eq(driverFeeRules.code, 'WEEKLY_ABSENCE_PENALTY'), eq(driverFeeRules.status, 'ACTIVE')));
      const summary: WeeklyAttendanceSummary = { week_start: start, drivers_processed: 0, drivers_fined: 0, days_fined: 0, penalty_total: 0 };
      if (!rule || rule.amount <= 0) return summary;

      const candidates = await tx.select({ id: drivers.id }).from(drivers)
        .where(and(eq(drivers.status, 'ACTIVE'), eq(drivers.verificationStatus, 'VERIFIED'), lt(drivers.joinedAt, rangeStart)));
      if (!candidates.length) return summary;
      const driverIds = candidates.map((row) => row.id);

      const onBidRows = await tx.select({ driverId: driverStatusEvents.driverId, day: dayColumn(driverStatusEvents.occurredAt) }).from(driverStatusEvents)
        .where(and(eq(driverStatusEvents.toState, 'ON_BID'), gte(driverStatusEvents.occurredAt, rangeStart), lt(driverStatusEvents.occurredAt, rangeEnd)))
        .groupBy(driverStatusEvents.driverId, dayColumn(driverStatusEvents.occurredAt));
      const onBidSet = new Set(onBidRows.map((row) => row.driverId + '|' + row.day));

      const completedRows = await tx.select({ driverId: orders.assignedDriverId, day: dayColumn(orders.completedAt), total: sql<number>`count(*)::int` }).from(orders)
        .where(and(eq(orders.status, 'COMPLETED'), isNotNull(orders.assignedDriverId), gte(orders.completedAt, rangeStart), lt(orders.completedAt, rangeEnd)))
        .groupBy(orders.assignedDriverId, dayColumn(orders.completedAt));
      const completedMap = new Map(completedRows.map((row) => [row.driverId + '|' + row.day, row.total]));

      for (const driverId of driverIds) {
        summary.drivers_processed += 1;
        const nonQualifying = days.filter((day) => !onBidSet.has(driverId + '|' + day) || (completedMap.get(driverId + '|' + day) ?? 0) < 1);
        if (nonQualifying.length <= 1) continue; // within the 1 free day per week — no fine
        const fined = nonQualifying.slice(1); // the first non-qualifying day is the free allowance
        let driverFined = false;
        for (const day of fined) {
          const entry = await postEntry(tx, {
            driverId, type: 'WEEKLY_ABSENCE_PENALTY', amount: -rule.amount, businessDate: day, description: 'Denda Bolos ' + day,
            metadata: { week_start: start, trigger: input.trigger },
          });
          if (entry) { summary.days_fined += 1; summary.penalty_total += rule.amount; driverFined = true; }
        }
        if (driverFined) summary.drivers_fined += 1;
      }
      await writeAudit(tx, { correlationId: input.requestId, actorId: input.runBy, source: input.trigger === 'SCHEDULE' ? 'system' : 'human', action: 'finance.weekly_attendance_close', entityType: 'driver_weekly_close', entityId: null, after: summary });
      return summary;
    });
    await db.update(driverWeeklyCloseRuns).set({ status: 'COMPLETED', summary, finishedAt: new Date() }).where(eq(driverWeeklyCloseRuns.weekStart, start));
    return { ...summary, already_done: false };
  } catch (error) {
    await db.update(driverWeeklyCloseRuns).set({ status: 'FAILED', finishedAt: new Date() }).where(eq(driverWeeklyCloseRuns.weekStart, start));
    throw error;
  }
}

/** Polls once a minute like the daily close; fires at Minggu 23:59 WIB for the week just finished, and catches up
 * the previous week if a tick was missed. Idempotent, so a restart or a missed minute only delays it. */
export function startWeeklyAttendanceScheduler(db: Database, log: { info: (message: string) => void; error: (message: string) => void }): () => void {
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      const now = new Date();
      const today = businessDate(now);
      const thisWeek = weekStart(today);
      const previousWeek = addDays(thisWeek, -7);
      const [missed] = await db.select({ status: driverWeeklyCloseRuns.status }).from(driverWeeklyCloseRuns).where(eq(driverWeeklyCloseRuns.weekStart, previousWeek));
      if (!missed) await runWeeklyAttendanceClose(db, { weekStartDate: previousWeek, trigger: 'SCHEDULE', runBy: null, requestId: 'weekly-attendance-catch-up' });
      const [hour, minute] = jakartaHourMinute(now);
      if (jakartaDayOfWeek(now) === 0 && hour === 23 && minute >= 59) await runWeeklyAttendanceClose(db, { weekStartDate: thisWeek, trigger: 'SCHEDULE', runBy: null, requestId: 'weekly-attendance-' + thisWeek });
    } catch (error) {
      log.error('Weekly attendance close failed: ' + (error instanceof Error ? error.message : 'unknown'));
    } finally { busy = false; }
  };
  const timer = setInterval(() => void tick(), 60_000);
  timer.unref();
  return () => clearInterval(timer);
}

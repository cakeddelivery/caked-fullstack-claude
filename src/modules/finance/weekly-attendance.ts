import { and, eq, gte, lt, lte, sql } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { driverLeaves, driverWeeklyCloseRuns, drivers } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import { AppError } from '../../shared/errors.js';
import { businessDate, jakartaDayOfWeek, jakartaHourMinute } from '../../shared/time.js';

import { driverFeesFrom, feesStartDate, firstTopUpDates } from './fee-start.js';
import { MAX_OFF_FEE_DAYS, offStreakBefore, workedDays } from './off-streak.js';
import { attendanceAddDays as addDays, attendanceWeekStart as weekStart, attendanceForWeek, leaveOn, offChargeDays, postOffFees } from './attendance-fees.js';

export type WeeklyAttendanceSummary = { week_start: string; drivers_processed: number; drivers_fined: number; penalty_total: number };

/** Weekly reconciliation for completed Jakarta Monday–Sunday weeks.
 * First weekday OFF is exempt; each subsequent OFF receives all configured OFF fees.
 * Sole Sunday OFF keeps the historical absence-only fine unless Mon–Sat each qualify.
 * Midweek joiners retain the existing exclusion. No historical backfill is triggered.
 */
export async function runWeeklyAttendanceClose(db: Database, input: { weekStartDate?: string | undefined; trigger: 'SCHEDULE' | 'MANUAL'; runBy: string | null; requestId: string }): Promise<WeeklyAttendanceSummary & { already_done: boolean }> {
  const start = input.weekStartDate ?? weekStart(businessDate());
  if (start > weekStart(businessDate())) throw new AppError(422, 'WEEKLY_CLOSE_FUTURE', 'Minggu penutupan tidak boleh di masa depan.');
  const sunday = addDays(start, 6);
  if (sunday > businessDate() || (sunday === businessDate() && jakartaHourMinute()[0] * 60 + jakartaHourMinute()[1] < 1439)) throw new AppError(422, 'WEEKLY_CLOSE_INCOMPLETE', 'Minggu yang dipilih belum selesai.');
  const rangeStart = new Date(start + 'T00:00:00+07:00');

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
      const summary: WeeklyAttendanceSummary = { week_start: start, drivers_processed: 0, drivers_fined: 0, penalty_total: 0 };
      const feesFrom = await feesStartDate(tx);
      const topUps = await firstTopUpDates(tx);
      const lookback = await workedDays(tx, addDays(start, -MAX_OFF_FEE_DAYS), sunday);
      const attendance = await attendanceForWeek(tx, start);
      // Approved izin of the week (Cak Ed, 22 Nov 2026): an izin day charges only what its verifier left ticked.
      const leaveRows = await tx.select().from(driverLeaves).where(and(eq(driverLeaves.status, 'APPROVED'), gte(driverLeaves.startDate, addDays(start, -14)), lte(driverLeaves.startDate, sunday)));
      const candidates = await tx.select().from(drivers).where(and(eq(drivers.status, 'ACTIVE'), eq(drivers.verificationStatus, 'VERIFIED'), lt(drivers.joinedAt, rangeStart)));
      for (const driver of candidates) {
        summary.drivers_processed += 1;
        const driverFrom = driverFeesFrom(feesFrom, topUps.get(driver.id), (day) => addDays(day, 1));
        if (!driverFrom) continue; // never topped up: no whole-day OFF fees yet
        const charges = offChargeDays(driver.id, start, attendance, sunday, driverFrom);
        let fined = false;
        for (const date of charges.soleSundayFine ? [sunday] : charges.additional) {
          if (offStreakBefore(lookback, driver.id, date, driverFrom) >= MAX_OFF_FEE_DAYS) continue; // fees stopped after 7 OFF days in a row
          const totals = await postOffFees(tx, driver, date, start, input.runBy, !charges.soleSundayFine, leaveOn(leaveRows, date).get(driver.id) ?? null);
          if (totals.absence) { fined = true; summary.penalty_total += totals.absence; }
        }
        if (fined) summary.drivers_fined += 1;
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

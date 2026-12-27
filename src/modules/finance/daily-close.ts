import { and, eq, gte, inArray, isNotNull, isNull, lt, lte, ne, sql } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { dailyCloseRuns, driverFeeRules, driverLeaves, driverRewardLevels, drivers, driverStatusEvents, orders } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import { AppError } from '../../shared/errors.js';
import { businessDate, jakartaHourMinute, previousBusinessDate } from '../../shared/time.js';
import { applyBidStatus } from '../drivers/operations.js';
import { mainOmsetSql, partnerOmsetSql, postEntry } from './ledger.js';
import { targetPenaltyDue } from './target-penalty.js';
import { runKasbonInstallments } from './driver-kasbon.js';
import { attendanceAddDays, attendanceWeekStart, attendanceForWeek, leaveOn, offChargeDays, postOffFees } from './attendance-fees.js';
import { isOperationalDriver } from '../drivers/status.js';
import { autoCompleteOpenOrders } from '../orders/auto-complete.js';
import { driverFeesFrom, feesStartDate, firstTopUpDates } from './fee-start.js';
import { MAX_OFF_FEE_DAYS, offStreakBefore, workedDays } from './off-streak.js';
import { queueAdminNotice } from '../notifications/triggers.js';
import { bpjstkChargeFor, bpjstkMonthlyTarget, bpjstkPaidThisMonth, monthlyBpjstkDue } from './bpjstk-cap.js';

/** Jakarta has no daylight saving, so a business day is exactly [00:00, 24:00) at UTC+7. */
export const dayRange = (date: string) => {
  const start = new Date(date + 'T00:00:00+07:00');
  return { start, end: new Date(start.getTime() + 24 * 60 * 60 * 1000) };
};

export type CloseSummary = { business_date: string; drivers_processed: number; drivers_off_bid: number; dues: number; penalties: number; bpjstk: number; rewards: number; forced_off_active_orders: number; auto_completed_orders?: number };

/**
 * Nightly close (23:59 WIB). ON days retain existing fees; second and later whole-day OFF receive configured OFF fees. Every posting is idempotent per
 * driver and day, so re-running a failed close never double-charges.
 */
export async function runDailyClose(db: Database, input: { date?: string | undefined; trigger: 'SCHEDULE' | 'MANUAL'; runBy: string | null; requestId: string }): Promise<CloseSummary & { already_done: boolean }> {
  const date = input.date ?? businessDate();
  if (date > businessDate()) throw new AppError(422, 'DAILY_CLOSE_FUTURE', 'Tanggal penutupan tidak boleh di masa depan.');
  const { start, end } = dayRange(date);
  const isToday = date === businessDate();

  const claimed = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('daily-close'))`);
    const [existing] = await tx.select().from(dailyCloseRuns).where(eq(dailyCloseRuns.businessDate, date));
    if (existing?.status === 'COMPLETED') return { done: existing.summary as CloseSummary };
    if (existing?.status === 'RUNNING' && Date.now() - existing.startedAt.getTime() < 10 * 60 * 1000) throw new AppError(409, 'DAILY_CLOSE_RUNNING', 'Penutupan harian sedang berjalan.');
    if (existing) await tx.update(dailyCloseRuns).set({ status: 'RUNNING', trigger: input.trigger, startedAt: new Date(), finishedAt: null, runBy: input.runBy }).where(eq(dailyCloseRuns.id, existing.id));
    else await tx.insert(dailyCloseRuns).values({ businessDate: date, status: 'RUNNING', trigger: input.trigger, runBy: input.runBy });
    return { done: null };
  });
  if (claimed.done) {
    // An early manual close marks the day done without the kasbon installments; the 23:59 run still takes them.
    if (input.trigger === 'SCHEDULE') await runKasbonInstallments(db, date, input.runBy);
    return { ...claimed.done, already_done: true };
  }

  try {
    const feesFrom = await feesStartDate(db);
    if (feesFrom && date < feesFrom) {
      // Before the fee start date nothing is charged and no shift is touched; the day is recorded as closed so catch-up stops.
      const empty: CloseSummary = { business_date: date, drivers_processed: 0, drivers_off_bid: 0, dues: 0, penalties: 0, bpjstk: 0, rewards: 0, forced_off_active_orders: 0 };
      await db.update(dailyCloseRuns).set({ status: 'COMPLETED', summary: empty, finishedAt: new Date() }).where(eq(dailyCloseRuns.businessDate, date));
      return { ...empty, already_done: false };
    }
    // Shared master data and the day's stats are read once, up front, as a snapshot for the whole batch — same as
    // before. What changed (Owner audit 12 Okt 2026) is that each driver's postings now commit in their own short
    // transaction instead of all drivers sharing one transaction for the whole batch: `postEntry`/`applyBidStatus`
    // both take a row lock (`for('update')`) that Postgres holds until commit, so one mega-transaction held every
    // processed driver's row locked for the ENTIRE remaining batch duration — capable of blocking a commission
    // posting from an order completing concurrently in that window. Each posting was already documented as
    // idempotent per driver and day specifically so the close can be re-run safely; per-driver transactions lean
    // on that same guarantee — a crash mid-batch leaves earlier drivers committed and only needs the remainder
    // re-run, rather than losing the whole batch to one rolled-back mega-transaction.
    const rules = await db.select().from(driverFeeRules).where(eq(driverFeeRules.status, 'ACTIVE'));
    const rule = (code: string) => rules.find((row) => row.code === code);
    const levels = await db.select().from(driverRewardLevels).where(eq(driverRewardLevels.status, 'ACTIVE'));

    const started = await db.selectDistinct({ id: driverStatusEvents.driverId }).from(driverStatusEvents).where(and(eq(driverStatusEvents.toState, 'ON_BID'), gte(driverStatusEvents.occurredAt, start), lt(driverStatusEvents.occurredAt, end)));
    const stillOn = isToday ? await db.select({ id: drivers.id }).from(drivers).where(ne(drivers.bidStatus, 'OFF_BID')) : [];
    const driverIds = [...new Set([...started.map((row) => row.id), ...stillOn.map((row) => row.id)])];
    const summary: CloseSummary = { business_date: date, drivers_processed: 0, drivers_off_bid: 0, dues: 0, penalties: 0, bpjstk: 0, rewards: 0, forced_off_active_orders: 0 };

    const week = attendanceWeekStart(date);
    const attendance = await attendanceForWeek(db, week);
    const topUps = await firstTopUpDates(db);
    const lookback = await workedDays(db, attendanceAddDays(date, -MAX_OFF_FEE_DAYS), date);
    // Approved izin covering this day (poin 13): the day is charged by the verifier's checklist instead.
    const leaves = leaveOn(await db.select().from(driverLeaves).where(and(eq(driverLeaves.status, 'APPROVED'), gte(driverLeaves.startDate, attendanceAddDays(date, -14)), lte(driverLeaves.startDate, date))), date);
    const offCandidates = await db.select().from(drivers).where(and(eq(drivers.status, 'ACTIVE'), eq(drivers.verificationStatus, 'VERIFIED'), lt(drivers.joinedAt, new Date(week + 'T00:00:00+07:00'))));
    // An early manual close must not declare the remaining hours a whole-day absence.
    const [closeHour, closeMinute] = jakartaHourMinute();
    for (const driver of !isToday || closeHour * 60 + closeMinute >= 1439 ? offCandidates : []) {
      if (driverIds.includes(driver.id)) continue;
      const driverFrom = driverFeesFrom(feesFrom, topUps.get(driver.id), (day) => attendanceAddDays(day, 1));
      if (!driverFrom) continue; // never topped up: no whole-day OFF fees yet
      const streak = offStreakBefore(lookback, driver.id, date, driverFrom);
      if (streak >= MAX_OFF_FEE_DAYS) continue; // 8th OFF day in a row or later: fees stopped until resign or reactivation
      const charges = offChargeDays(driver.id, week, attendance, date, driverFrom);
      if (streak === MAX_OFF_FEE_DAYS - 1 && date >= driverFrom) {
        // Day 7 of an unbroken OFF stretch: tell the admins once; the arrears must be settled before resign or reactivation.
        await db.transaction((tx) => queueAdminNotice(tx, { permission: 'drivers.manage', template: 'ADMIN_DRIVER_OFF_7', pushTitle: 'Driver 7 Hari OFF BID', pushBody: 'Satu driver sudah 7 hari OFF BID berturut-turut.', path: '/driver', dedupeKey: 'driver-off7:' + driver.id + ':' + date, entityType: 'driver', entityId: driver.id, values: { nama: driver.username ?? driver.driverCode, nominal: 'Rp' + driver.balanceAmount.toLocaleString('id-ID') } }));
      }
      if (!charges.additional.includes(date) && !charges.soleSundayFine) continue;
      const totals = await db.transaction((tx) => postOffFees(tx, driver, date, week, input.runBy, !charges.soleSundayFine, leaves.get(driver.id) ?? null));
      summary.drivers_processed += 1;
      summary.dues += totals.dues;
      summary.penalties += totals.penalties;
      summary.bpjstk += totals.bpjstk;
    }

    // Cak Ed, 23 Nov 2026: monthly BPJSTK drivers pay the whole monthly bill on their chosen day, whether or not they were ON BID.
    // Training drivers are exempt; a minus saldo is allowed like every other deduction. Idempotent per driver and day.
    const monthlyRule = rule('BPJSTK_DAILY');
    if (monthlyRule) {
      const monthly = await db.select().from(drivers).where(and(eq(drivers.status, 'ACTIVE'), isNull(drivers.deletedAt), isNotNull(drivers.bpjstkMonthlyStart), lte(drivers.bpjstkMonthlyStart, date)));
      const amount = bpjstkMonthlyTarget(monthlyRule);
      for (const driver of monthly) {
        if (!monthlyBpjstkDue(driver.bpjstkMonthlyStart, date) || amount <= 0) continue;
        await db.transaction(async (tx) => {
          if (await postEntry(tx, { driverId: driver.id, businessDate: date, createdBy: input.runBy, type: 'DAILY_BPJSTK', amount: -amount, description: 'BPJS Ketenagakerjaan bulanan ' + date, metadata: { monthly: true, trigger: input.trigger } })) summary.bpjstk += amount;
        });
      }
    }

    // Owner, 20 Okt 2026: orders still open at 23:59 are completed by the system before the day's totals, fees and rewards are computed.
    if (isToday || input.trigger === 'SCHEDULE') summary.auto_completed_orders = await autoCompleteOpenOrders(db, driverIds, input.requestId);

    if (driverIds.length > 0) {
      // Omset follows each driver's share: a Boncengan order is split between the two drivers (Owner, 1 Nov 2026), not given whole to the first.
      const stats = await db.select({ driverId: orders.assignedDriverId, total: sql<number>`count(*)::int`, omset: sql<number>`coalesce(sum(${mainOmsetSql}), 0)::int` })
        .from(orders).where(and(inArray(orders.assignedDriverId, driverIds), eq(orders.status, 'COMPLETED'), gte(orders.completedAt, start), lt(orders.completedAt, end))).groupBy(orders.assignedDriverId);
      const partnerStats = await db.select({ driverId: orders.boncenganDriverId, total: sql<number>`count(*)::int`, omset: sql<number>`coalesce(sum(${partnerOmsetSql}), 0)::int` })
        .from(orders).where(and(inArray(orders.boncenganDriverId, driverIds), eq(orders.status, 'COMPLETED'), gte(orders.completedAt, start), lt(orders.completedAt, end))).groupBy(orders.boncenganDriverId);
      const dayStats = new Map<string | null, { total: number; omset: number }>(stats.map((row) => [row.driverId, { total: row.total, omset: row.omset }]));
      // A cancelled order whose ongkir was paid (shop found closed, Cak Ed 8 Nov 2026) counts as the driver's order for reward and denda.
      const closedShop = await db.select({ driverId: orders.assignedDriverId, total: sql<number>`count(*)::int`, omset: sql<number>`coalesce(sum(${orders.cancellationFeeAmount}), 0)::int` })
        .from(orders).where(and(inArray(orders.assignedDriverId, driverIds), eq(orders.status, 'CANCELLED'), isNotNull(orders.closedShopPlaceCount), gte(orders.cancelledAt, start), lt(orders.cancelledAt, end))).groupBy(orders.assignedDriverId);
      for (const row of closedShop) dayStats.set(row.driverId, { total: (dayStats.get(row.driverId)?.total ?? 0) + row.total, omset: (dayStats.get(row.driverId)?.omset ?? 0) + row.omset });
      // A Boncengan order counts in full for both drivers (Owner, 1 Nov 2026).
      for (const row of partnerStats) dayStats.set(row.driverId, { total: (dayStats.get(row.driverId)?.total ?? 0) + row.total, omset: (dayStats.get(row.driverId)?.omset ?? 0) + row.omset });
      const rows = await db.select().from(drivers).where(inArray(drivers.id, driverIds));

      const bpjs = rule('BPJSTK_DAILY');
      const bpjsPaidMap = await bpjstkPaidThisMonth(db, driverIds, date);

      for (const driver of rows) {
        if (!isOperationalDriver(driver.status)) continue;
        const day = dayStats.get(driver.id) ?? { total: 0, omset: 0 };
        const common = { driverId: driver.id, businessDate: date, createdBy: input.runBy, metadata: { day_orders: day.total, day_omset: day.omset, trigger: input.trigger } };

        await db.transaction(async (tx) => {
          summary.drivers_processed += 1;

          // Training drivers are exempt from dues, fines, BPJS and rewards (Owner, 20 Okt 2026); they still end the shift below.
          const charged = driver.status === 'ACTIVE';
          // Privilege switches (poin 15): iuran and denda can be switched off per driver; BPJSTK still applies.
          const dues = charged && !driver.duesExempt ? rule('DAILY_DUES') : undefined;
          if (dues && dues.amount > 0 && await postEntry(tx, { ...common, type: 'DAILY_DUES', amount: -dues.amount, description: 'Iuran operasional ' + date })) summary.dues += dues.amount;

          const penalty = charged && !driver.penaltyExempt ? rule('DAILY_PENALTY') : undefined;
          // Cak Ed, 22 Nov 2026 (poin 14): tiers by order count and omset, see target-penalty.ts.
          if (penalty && penalty.amount > 0 && targetPenaltyDue(day.total, day.omset)
            && await postEntry(tx, { ...common, type: 'DAILY_PENALTY', amount: -penalty.amount, description: 'Denda target harian ' + date })) summary.penalties += penalty.amount;

          if (charged && bpjs && bpjs.amount > 0 && driver.bpjstkActive) {
            const paidSoFar = bpjsPaidMap.get(driver.id) ?? 0;
            const charge = bpjstkChargeFor(bpjs, paidSoFar);
            if (charge > 0 && await postEntry(tx, { ...common, type: 'DAILY_BPJSTK', amount: -charge, description: 'BPJS Ketenagakerjaan ' + date })) summary.bpjstk += charge;
          }

          let reward = 0;
          let levelName = '';
          for (const level of charged ? levels : []) {
            const hit = (level.minOrders > 0 && day.total >= level.minOrders) || (level.minDeliveryTotal > 0 && day.omset >= level.minDeliveryTotal);
            const value = Math.round(day.omset * (Number(level.rewardPercent) / 100));
            if (hit && value > reward) { reward = value; levelName = level.name; }
          }
          if (reward > 0 && await postEntry(tx, { ...common, type: 'DAILY_REWARD', amount: reward, description: 'Reward ' + levelName + ' ' + date, metadata: { ...common.metadata, level: levelName } })) summary.rewards += reward;

          // Shift ends at close for everyone (Owner decision, 28 Sep 2026: every day needs a fresh ON BID). A driver with
          // a live order goes OFF BID too; the order stays assigned and its progress can still be updated.
          if (driver.bidStatus !== 'OFF_BID' && (isToday || input.trigger === 'SCHEDULE')) {
            if (driver.currentActiveOrderCount > 0) summary.forced_off_active_orders += 1;
            await applyBidStatus(tx, driver.id, 'OFF_BID', { source: 'SYSTEM', actorId: null, requestId: input.requestId, reason: 'Tutup hari otomatis ' + date });
            summary.drivers_off_bid += 1;
          }
        });
      }
    }
    // Kasbon installments (23 Des 2026) come last, after the day's reward has reached the saldo. Also on OFF days.
    if (!isToday || input.trigger === 'SCHEDULE' || closeHour * 60 + closeMinute >= 1439) await runKasbonInstallments(db, date, input.runBy);
    await writeAudit(db, { correlationId: input.requestId, actorId: input.runBy, source: input.trigger === 'SCHEDULE' ? 'system' : 'human', action: 'finance.daily_close', entityType: 'daily_close', entityId: null, after: summary });
    await db.update(dailyCloseRuns).set({ status: 'COMPLETED', summary, finishedAt: new Date() }).where(eq(dailyCloseRuns.businessDate, date));
    return { ...summary, already_done: false };
  } catch (error) {
    await db.update(dailyCloseRuns).set({ status: 'FAILED', finishedAt: new Date() }).where(eq(dailyCloseRuns.businessDate, date));
    throw error;
  }
}

const previousDay = previousBusinessDate;

/** Polls once a minute; the close is idempotent, so a restart around 23:59 or a missed tick only delays it. */
/**
 * Whether yesterday's close still has to be (re)run: never started, FAILED, or stuck in RUNNING (the app was restarted mid-close).
 * A restart or deploy around 23:59 therefore never leaves the day open (audit kesiapan rilis, 8 Nov 2026). runDailyClose re-claims
 * a RUNNING row only after 10 minutes and every posting is idempotent, so retrying is safe. FAILED is retried at most every 15 minutes.
 */
export function needsCatchUp(run: { status: string; startedAt: Date } | undefined, nowMs: number): boolean {
  if (!run) return true;
  if (run.status === 'COMPLETED') return false;
  const age = nowMs - run.startedAt.getTime();
  return run.status === 'RUNNING' ? age > 10 * 60 * 1000 : age > 15 * 60 * 1000;
}

export function startDailyCloseScheduler(db: Database, log: { info: (message: string) => void; error: (message: string) => void }): () => void {
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      const now = new Date();
      const today = businessDate(now);
      const [hour, minute] = jakartaHourMinute(now);
      const due = hour === 23 && minute >= 59;
      const yesterday = previousDay(today);
      const [missed] = await db.select({ status: dailyCloseRuns.status, startedAt: dailyCloseRuns.startedAt }).from(dailyCloseRuns).where(eq(dailyCloseRuns.businessDate, yesterday));
      if (needsCatchUp(missed, Date.now())) await runDailyClose(db, { date: yesterday, trigger: 'SCHEDULE', runBy: null, requestId: 'daily-close-catch-up' });
      if (due) await runDailyClose(db, { date: today, trigger: 'SCHEDULE', runBy: null, requestId: 'daily-close-' + today });
    } catch (error) {
      log.error('Daily close failed: ' + (error instanceof Error ? error.message : 'unknown'));
    } finally { busy = false; }
  };
  const timer = setInterval(() => void tick(), 60_000);
  timer.unref();
  return () => clearInterval(timer);
}

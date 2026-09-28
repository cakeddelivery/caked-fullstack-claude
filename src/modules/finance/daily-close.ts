import { and, eq, gte, inArray, lt, ne, sql } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { dailyCloseRuns, driverBalanceEntries, driverFeeRules, driverRewardLevels, drivers, driverStatusEvents, orders } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import { AppError } from '../../shared/errors.js';
import { businessDate, jakartaHourMinute, previousBusinessDate } from '../../shared/time.js';
import { applyBidStatus } from '../drivers/operations.js';
import { postEntry } from './ledger.js';

/** Jakarta has no daylight saving, so a business day is exactly [00:00, 24:00) at UTC+7. */
export const dayRange = (date: string) => {
  const start = new Date(date + 'T00:00:00+07:00');
  return { start, end: new Date(start.getTime() + 24 * 60 * 60 * 1000) };
};

export type CloseSummary = { business_date: string; drivers_processed: number; drivers_off_bid: number; dues: number; penalties: number; bpjstk: number; rewards: number; forced_off_active_orders: number };

/**
 * Nightly close (23:59 WIB). Only drivers who were ON that day are charged. Every posting is idempotent per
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
  if (claimed.done) return { ...claimed.done, already_done: true };

  try {
    const summary = await db.transaction(async (tx) => {
      const rules = await tx.select().from(driverFeeRules).where(eq(driverFeeRules.status, 'ACTIVE'));
      const rule = (code: string) => rules.find((row) => row.code === code);
      const levels = await tx.select().from(driverRewardLevels).where(eq(driverRewardLevels.status, 'ACTIVE'));

      const started = await tx.selectDistinct({ id: driverStatusEvents.driverId }).from(driverStatusEvents).where(and(eq(driverStatusEvents.toState, 'ON_BID'), gte(driverStatusEvents.occurredAt, start), lt(driverStatusEvents.occurredAt, end)));
      const stillOn = isToday ? await tx.select({ id: drivers.id }).from(drivers).where(ne(drivers.bidStatus, 'OFF_BID')) : [];
      const driverIds = [...new Set([...started.map((row) => row.id), ...stillOn.map((row) => row.id)])];
      const summary: CloseSummary = { business_date: date, drivers_processed: 0, drivers_off_bid: 0, dues: 0, penalties: 0, bpjstk: 0, rewards: 0, forced_off_active_orders: 0 };
      if (driverIds.length === 0) return summary;

      const stats = await tx.select({ driverId: orders.assignedDriverId, total: sql<number>`count(*)::int`, omset: sql<number>`coalesce(sum(${orders.deliveryFeeAmount} + ${orders.additionalChargeAmount}), 0)::int` })
        .from(orders).where(and(inArray(orders.assignedDriverId, driverIds), eq(orders.status, 'COMPLETED'), gte(orders.completedAt, start), lt(orders.completedAt, end))).groupBy(orders.assignedDriverId);
      const dayStats = new Map(stats.map((row) => [row.driverId, row]));
      const rows = await tx.select().from(drivers).where(inArray(drivers.id, driverIds));

      const bpjs = rule('BPJSTK_DAILY');
      const monthStart = date.slice(0, 7) + '-01';
      const bpjsPaidRows = bpjs?.monthlyCap
        ? await tx.select({ driverId: driverBalanceEntries.driverId, paid: sql<number>`coalesce(sum(abs(${driverBalanceEntries.amount})), 0)::int` })
            .from(driverBalanceEntries)
            .where(and(inArray(driverBalanceEntries.driverId, driverIds), eq(driverBalanceEntries.entryType, 'DAILY_BPJSTK'), gte(driverBalanceEntries.businessDate, monthStart), lt(driverBalanceEntries.businessDate, date)))
            .groupBy(driverBalanceEntries.driverId)
        : [];
      const bpjsPaidMap = new Map(bpjsPaidRows.map((row) => [row.driverId, row.paid]));

      for (const driver of rows) {
        if (driver.status !== 'ACTIVE') continue;
        const day = dayStats.get(driver.id) ?? { total: 0, omset: 0 };
        const common = { driverId: driver.id, businessDate: date, createdBy: input.runBy, metadata: { day_orders: day.total, day_omset: day.omset, trigger: input.trigger } };
        summary.drivers_processed += 1;

        const dues = rule('DAILY_DUES');
        if (dues && dues.amount > 0 && await postEntry(tx, { ...common, type: 'DAILY_DUES', amount: -dues.amount, description: 'Iuran operasional ' + date })) summary.dues += dues.amount;

        const penalty = rule('DAILY_PENALTY');
        // Legacy rule: the fine applies only when BOTH targets are missed.
        if (penalty && penalty.amount > 0 && day.total < (penalty.minOrders ?? 0) && day.omset < (penalty.minDeliveryTotal ?? 0)
          && await postEntry(tx, { ...common, type: 'DAILY_PENALTY', amount: -penalty.amount, description: 'Denda target harian ' + date })) summary.penalties += penalty.amount;

        if (bpjs && bpjs.amount > 0 && driver.bpjstkActive) {
          const paidSoFar = bpjsPaidMap.get(driver.id) ?? 0;
          const charge = bpjs.monthlyCap ? Math.max(0, Math.min(bpjs.amount, bpjs.monthlyCap - paidSoFar)) : bpjs.amount;
          if (charge > 0 && await postEntry(tx, { ...common, type: 'DAILY_BPJSTK', amount: -charge, description: 'BPJS Ketenagakerjaan ' + date })) summary.bpjstk += charge;
        }

        let reward = 0;
        let levelName = '';
        for (const level of levels) {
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
      }
      await writeAudit(tx, { correlationId: input.requestId, actorId: input.runBy, source: input.trigger === 'SCHEDULE' ? 'system' : 'human', action: 'finance.daily_close', entityType: 'daily_close', entityId: null, after: summary });
      return summary;
    });
    await db.update(dailyCloseRuns).set({ status: 'COMPLETED', summary, finishedAt: new Date() }).where(eq(dailyCloseRuns.businessDate, date));
    return { ...summary, already_done: false };
  } catch (error) {
    await db.update(dailyCloseRuns).set({ status: 'FAILED', finishedAt: new Date() }).where(eq(dailyCloseRuns.businessDate, date));
    throw error;
  }
}

const previousDay = previousBusinessDate;

/** Polls once a minute; the close is idempotent, so a restart around 23:59 or a missed tick only delays it. */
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
      const [missed] = await db.select({ status: dailyCloseRuns.status }).from(dailyCloseRuns).where(eq(dailyCloseRuns.businessDate, yesterday));
      if (!missed) await runDailyClose(db, { date: yesterday, trigger: 'SCHEDULE', runBy: null, requestId: 'daily-close-catch-up' });
      if (due) await runDailyClose(db, { date: today, trigger: 'SCHEDULE', runBy: null, requestId: 'daily-close-' + today });
    } catch (error) {
      log.error('Daily close failed: ' + (error instanceof Error ? error.message : 'unknown'));
    } finally { busy = false; }
  };
  const timer = setInterval(() => void tick(), 60_000);
  timer.unref();
  return () => clearInterval(timer);
}

import { and, eq, gte, lt, sql } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { merchantBranches, merchants, merchantSettlements, orders } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import { AppError } from '../../shared/errors.js';
import { businessDate, jakartaHourMinute } from '../../shared/time.js';
import { attendanceAddDays as addDays, attendanceWeekStart as weekStart } from './attendance-fees.js';
import { storeSalesSum } from '../orders/store-payable.js';

/** Weeks run Monday-Sunday, Asia/Jakarta: Merchant is billed weekly, not daily like Driver (Owner decision, 27 Sep 2026). */
const weekRange = (weekStartDate: string) => ({ start: new Date(weekStartDate + 'T00:00:00+07:00'), end: new Date(addDays(weekStartDate, 7) + 'T00:00:00+07:00') });

/** Until 23 Des 2026 a week ran Tuesday-Monday and could be posted before it ended. An order those rows already counted is left out here,
 * so no order is settled twice; one completed after such an early posting still counts. */
const notYetSettled = (start: string) => sql`not exists (select 1 from ${merchantSettlements} where ${merchantSettlements.merchantId} = ${merchantBranches.merchantId} and ${merchantSettlements.kind} = 'AUTO'
  and ${merchantSettlements.periodStart} <> ${weekRange(start).start.toISOString()}::timestamptz and ${orders.completedAt} >= ${merchantSettlements.periodStart} and ${orders.completedAt} < least(${merchantSettlements.periodEnd}, ${merchantSettlements.createdAt}))`;

export type SettlementSummary = { week_start: string; merchants_processed: number; total_net_amount: number };

/** Posts one AUTO settlement row per Merchant with at least one COMPLETED order in the given week, adding that
 * week's net amount (gross sales after the store's own promo, minus admin fee) onto merchants.balanceAmount. Idempotent per (merchant, week) via
 * the unique index — a repeated or caught-up run for the same week is a no-op for merchants already posted.
 * Only finished weeks are settled (default: last week): a week has one row, so orders completed after an early run would never be paid out. */
export async function runWeeklyMerchantSettlement(db: Database, input: { weekStartDate?: string | undefined; now?: Date; trigger: 'SCHEDULE' | 'MANUAL'; runBy: string | null; requestId: string }): Promise<SettlementSummary> {
  const thisWeek = weekStart(businessDate(input.now));
  const start = weekStart(input.weekStartDate ?? addDays(thisWeek, -7));
  if (start >= thisWeek) throw new AppError(422, 'SETTLEMENT_WEEK_OPEN', 'Minggu ini belum selesai. Tagihan dihitung setelah Minggu berakhir.');
  const { start: periodStart, end: periodEnd } = weekRange(start);

  // Short-lived lock, same shape as daily-close.ts's own per-driver split (Owner audit 12 Okt 2026 fixed that
  // sibling job; this mirrors it for its weekly counterpart — perf audit, 13 Okt 2026). Previously: one
  // mega-transaction held this SAME advisory lock for every merchant in the run — growing with merchant count
  // (an actively-growing Marketplace feature) and blocking any concurrent order from updating
  // merchants.balanceAmount for ANY merchant in that run, not just the one being settled. The lock here only
  // needs to cover reading a consistent stats snapshot; each merchant's settlement row + balance update now posts
  // in its own short transaction below, re-reading that merchant's current balance with `for('update')` (not the
  // stale up-front snapshot) and leaning on the existing unique (merchantId, periodStart) constraint for
  // idempotency, exactly like each driver's postings already do in daily-close.ts.
  const stats = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'merchant-settlement:' + start}))`);
    return tx.select({
      merchantId: merchantBranches.merchantId, orderCount: sql<number>`count(*)::int`,
      grossSales: storeSalesSum, adminFeeTotal: sql<number>`coalesce(sum(coalesce(${orders.merchantFeeAmount}, 0)), 0)::int`,
    }).from(orders).innerJoin(merchantBranches, eq(merchantBranches.id, orders.merchantBranchId))
      .where(and(eq(orders.status, 'COMPLETED'), gte(orders.completedAt, periodStart), lt(orders.completedAt, periodEnd), notYetSettled(start)))
      .groupBy(merchantBranches.merchantId);
  });
  if (!stats.length) return { week_start: start, merchants_processed: 0, total_net_amount: 0 };

  // Same -Rp50.000 floor as the manual correction path (finance/service.ts adjustMerchantBalance), but AUTO can
  // never reject — a merchant with completed orders that week must always get a settlement row — so it clamps
  // instead, with a note recording how much was written off (Owner decision, 12 Okt 2026: previously unenforced
  // here at all, found in a security audit).
  const MERCHANT_BALANCE_FLOOR = -50_000;
  let processed = 0;
  let totalNet = 0;
  for (const stat of stats) {
    const netAmount = stat.grossSales - stat.adminFeeTotal;
    const posted = await db.transaction(async (tx) => {
      const [merchant] = await tx.select({ balanceAmount: merchants.balanceAmount }).from(merchants).where(eq(merchants.id, stat.merchantId)).for('update');
      const balanceBefore = merchant?.balanceAmount ?? 0;
      const rawBalanceAfter = balanceBefore + netAmount;
      const balanceAfter = Math.max(rawBalanceAfter, MERCHANT_BALANCE_FLOOR);
      const clamped = balanceAfter !== rawBalanceAfter;
      const [inserted] = await tx.insert(merchantSettlements).values({
        merchantId: stat.merchantId, kind: 'AUTO', periodStart, periodEnd, orderCount: stat.orderCount,
        grossSales: stat.grossSales, adminFeeTotal: stat.adminFeeTotal, netAmount, balanceBefore, balanceAfter,
        ...(clamped ? { note: 'Lantai saldo -Rp50.000 diterapkan otomatis; Rp' + (balanceAfter - rawBalanceAfter) + ' tidak tercatat di saldo.' } : {}),
        createdBy: input.runBy,
      }).onConflictDoNothing({ target: [merchantSettlements.merchantId, merchantSettlements.periodStart], where: sql`${merchantSettlements.kind} = 'AUTO'` }).returning({ id: merchantSettlements.id });
      if (!inserted) return null; // already settled for this merchant+week (idempotent re-run / catch-up)
      await tx.update(merchants).set({ balanceAmount: balanceAfter, updatedAt: new Date() }).where(eq(merchants.id, stat.merchantId));
      await writeAudit(tx, {
        correlationId: input.requestId, actorId: input.runBy, source: input.trigger === 'SCHEDULE' ? 'system' : 'human',
        action: 'finance.merchant_settlement', entityType: 'merchant_settlement', entityId: inserted.id,
        after: { merchant_id: stat.merchantId, period_start: start, net_amount: netAmount, balance_after: balanceAfter, ...(clamped ? { floor_clamped: true, raw_balance_after: rawBalanceAfter } : {}) },
      });
      return true;
    });
    if (!posted) continue;
    processed += 1;
    totalNet += netAmount;
  }
  return { week_start: start, merchants_processed: processed, total_net_amount: totalNet };
}

/** Polls hourly; catches up the just-finished week once a new week has started, same shape as daily-close's own
 * catch-up-then-run-if-due pattern. Idempotent, so a missed tick or restart never double-posts. */
export function startWeeklyMerchantSettlementScheduler(db: Database, log: { info: (message: string) => void; error: (message: string) => void }): () => void {
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      const [, minute] = jakartaHourMinute();
      if (minute >= 5) return; // run once shortly after each hour turns over, cheap enough to just gate on the tick itself
      const previousWeek = addDays(weekStart(businessDate()), -7);
      await runWeeklyMerchantSettlement(db, { weekStartDate: previousWeek, trigger: 'SCHEDULE', runBy: null, requestId: 'merchant-settlement-' + previousWeek });
    } catch (error) {
      log.error('Weekly merchant settlement failed: ' + (error instanceof Error ? error.message : 'unknown'));
    } finally { busy = false; }
  };
  const timer = setInterval(() => void tick(), 60_000);
  timer.unref();
  return () => clearInterval(timer);
}

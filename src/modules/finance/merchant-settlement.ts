import { and, eq, gte, inArray, lt, sql } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { merchantBranches, merchants, merchantSettlements, orders } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import { AppError } from '../../shared/errors.js';
import { businessDate, jakartaHourMinute } from '../../shared/time.js';

/** ISO week (Monday-Sunday), Asia/Jakarta — Merchant is billed weekly, not daily like Driver (Owner decision, 27
 * Sep 2026). Reuses the same fixed-offset-day math as daily-close.ts's dayRange, just walked back to Monday. */
function weekStart(date: string): string {
  const anchor = new Date(date + 'T00:00:00+07:00');
  const isoDay = anchor.getUTCDay() === 0 ? 7 : anchor.getUTCDay(); // 1=Mon..7=Sun
  anchor.setUTCDate(anchor.getUTCDate() - (isoDay - 1));
  return businessDate(anchor);
}
function addDays(date: string, days: number): string {
  return businessDate(new Date(new Date(date + 'T00:00:00+07:00').getTime() + days * 24 * 60 * 60 * 1000));
}
const weekRange = (weekStartDate: string) => ({ start: new Date(weekStartDate + 'T00:00:00+07:00'), end: new Date(addDays(weekStartDate, 7) + 'T00:00:00+07:00') });

export type SettlementSummary = { week_start: string; merchants_processed: number; total_net_amount: number };

/** Posts one AUTO settlement row per Merchant with at least one COMPLETED order in the given week, adding that
 * week's net amount (gross sales minus admin fee) onto merchants.balanceAmount. Idempotent per (merchant, week) via
 * the unique index — a repeated or caught-up run for the same week is a no-op for merchants already posted. */
export async function runWeeklyMerchantSettlement(db: Database, input: { weekStartDate?: string | undefined; trigger: 'SCHEDULE' | 'MANUAL'; runBy: string | null; requestId: string }): Promise<SettlementSummary> {
  const start = input.weekStartDate ?? weekStart(businessDate());
  if (start > weekStart(businessDate())) throw new AppError(422, 'SETTLEMENT_FUTURE', 'Minggu penyelesaian tidak boleh di masa depan.');
  const { start: periodStart, end: periodEnd } = weekRange(start);

  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'merchant-settlement:' + start}))`);
    const stats = await tx.select({
      merchantId: merchantBranches.merchantId, orderCount: sql<number>`count(*)::int`,
      grossSales: sql<number>`coalesce(sum(${orders.subtotalAmount}), 0)::int`, adminFeeTotal: sql<number>`coalesce(sum(coalesce(${orders.merchantFeeAmount}, 0)), 0)::int`,
    }).from(orders).innerJoin(merchantBranches, eq(merchantBranches.id, orders.merchantBranchId))
      .where(and(eq(orders.status, 'COMPLETED'), gte(orders.completedAt, periodStart), lt(orders.completedAt, periodEnd)))
      .groupBy(merchantBranches.merchantId);
    if (!stats.length) return { week_start: start, merchants_processed: 0, total_net_amount: 0 };

    const merchantIds = stats.map((row) => row.merchantId);
    const rows = await tx.select({ id: merchants.id, balanceAmount: merchants.balanceAmount }).from(merchants).where(inArray(merchants.id, merchantIds));
    const balanceById = new Map(rows.map((row) => [row.id, row.balanceAmount]));

    let processed = 0;
    let totalNet = 0;
    for (const stat of stats) {
      const balanceBefore = balanceById.get(stat.merchantId) ?? 0;
      const netAmount = stat.grossSales - stat.adminFeeTotal;
      const balanceAfter = balanceBefore + netAmount;
      const [inserted] = await tx.insert(merchantSettlements).values({
        merchantId: stat.merchantId, kind: 'AUTO', periodStart, periodEnd, orderCount: stat.orderCount,
        grossSales: stat.grossSales, adminFeeTotal: stat.adminFeeTotal, netAmount, balanceBefore, balanceAfter, createdBy: input.runBy,
      }).onConflictDoNothing({ target: [merchantSettlements.merchantId, merchantSettlements.periodStart], where: sql`${merchantSettlements.kind} = 'AUTO'` }).returning({ id: merchantSettlements.id });
      if (!inserted) continue; // already settled for this merchant+week (idempotent re-run / catch-up)
      await tx.update(merchants).set({ balanceAmount: balanceAfter, updatedAt: new Date() }).where(eq(merchants.id, stat.merchantId));
      await writeAudit(tx, {
        correlationId: input.requestId, actorId: input.runBy, source: input.trigger === 'SCHEDULE' ? 'system' : 'human',
        action: 'finance.merchant_settlement', entityType: 'merchant_settlement', entityId: inserted.id,
        after: { merchant_id: stat.merchantId, period_start: start, net_amount: netAmount, balance_after: balanceAfter },
      });
      processed += 1;
      totalNet += netAmount;
    }
    return { week_start: start, merchants_processed: processed, total_net_amount: totalNet };
  });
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
      const currentWeek = weekStart(businessDate());
      const previousWeek = weekStart(addDays(currentWeek, -1));
      await runWeeklyMerchantSettlement(db, { weekStartDate: previousWeek, trigger: 'SCHEDULE', runBy: null, requestId: 'merchant-settlement-' + previousWeek });
    } catch (error) {
      log.error('Weekly merchant settlement failed: ' + (error instanceof Error ? error.message : 'unknown'));
    } finally { busy = false; }
  };
  const timer = setInterval(() => void tick(), 60_000);
  timer.unref();
  return () => clearInterval(timer);
}

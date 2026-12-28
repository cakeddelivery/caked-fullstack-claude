import { and, asc, desc, eq, gt, gte, inArray, isNotNull, lte, sql } from 'drizzle-orm';
import { serviceAllowed, VOUCHER_RULE_CODE } from '../vouchers/codes.js';
import type { Database, Transaction } from '../../db/client.js';
import { orders, rewardRedemptions, rewardRules, rewards } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import { AppError } from '../../shared/errors.js';

type Store = Database | Transaction;
export const LOYALTY_CODE = 'FREE_SHIPPING_LOYALTY';
/** Rewards that are not a Voucher Potongan Ongkir: a voucher must never start a new loyalty cycle, fill the loyalty claim slot, or show as the loyalty reward. */
const notVoucher = sql`${rewards.ruleId} not in (select id from reward_rules where code = ${VOUCHER_RULE_CODE})`;
const roundUp = (value: number, unit: number): number => (value > 0 ? Math.ceil(value / unit) * unit : 0);

/**
 * Loyalty is for real customers: an order whose customer number is the WhatsApp number of the driver who ran it (or of the boncengan partner) is the driver
 * ordering for themselves, so it never counts toward a free-shipping reward (Cak Ed, 12 Nov 2026). The reward amount follows the same orders.
 */
export const notSelfOrder = sql`not exists (select 1 from drivers d inner join users u on u.id = d.user_id where d.id in (${orders.assignedDriverId}, ${orders.boncenganDriverId}) and u.whatsapp_number = ${orders.customerWhatsappSnapshot})`;

export async function isSelfOrder(store: Store, orderId: string): Promise<boolean> {
  const [row] = await store.select({ id: orders.id }).from(orders).where(and(eq(orders.id, orderId), sql`not (${notSelfOrder})`));
  return Boolean(row);
}

/** Overdue rewards are closed lazily, so a stale balance can never be applied or claimed. */
export async function expireDue(tx: Transaction, customerId: string): Promise<void> {
  await tx.update(rewards).set({ status: 'EXPIRED' }).where(and(eq(rewards.customerId, customerId), inArray(rewards.status, ['AVAILABLE', 'CLAIMED']), isNotNull(rewards.expiresAt), lte(rewards.expiresAt, new Date())));
}

export async function loyaltyRule(store: Store) {
  const [rule] = await store.select().from(rewardRules).where(and(eq(rewardRules.code, LOYALTY_CODE), eq(rewardRules.status, 'ACTIVE')));
  return rule ?? null;
}

/**
 * A cycle starts after the previous reward was earned, so a customer earns again only after another full
 * set of completed orders (the legacy app re-issued a reward on every order once the threshold was met).
 */
async function cycleOrders(store: Store, customerId: string, windowDays: number) {
  const [last] = await store.select({ earnedAt: rewards.earnedAt }).from(rewards).where(and(eq(rewards.customerId, customerId), notVoucher)).orderBy(desc(rewards.earnedAt)).limit(1);
  const windowStart = new Date(Date.now() - windowDays * 86_400_000);
  return store.select({ id: orders.id, deliveryFee: orders.deliveryFeeAmount }).from(orders).where(and(
    eq(orders.customerId, customerId), eq(orders.status, 'COMPLETED'), gte(orders.completedAt, windowStart), notSelfOrder, last ? gt(orders.completedAt, last.earnedAt) : undefined,
  ));
}

/** Called when an order completes. Creates at most one reward per source order (unique index). */
export async function evaluateAfterCompletion(tx: Transaction, order: { id: string; customerId: string }, requestId: string): Promise<void> {
  const rule = await loyaltyRule(tx);
  if (!rule) return;
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'reward:' + order.customerId}))`);
  const inCycle = await cycleOrders(tx, order.customerId, rule.windowDays);
  if (inCycle.length < rule.minOrders) return;
  const amount = roundUp(inCycle.reduce((sum, row) => sum + row.deliveryFee, 0) * (Number(rule.rewardPercent) / 100), rule.roundTo);
  if (amount <= 0) return;
  const expiresAt = rule.validityDays ? new Date(Date.now() + rule.validityDays * 86_400_000) : null;
  const [created] = await tx.insert(rewards).values({
    // earnedAt is taken after the source order's completedAt so that order closes this cycle instead of opening the next one.
    customerId: order.customerId, ruleId: rule.id, amount, expiresAt, sourceOrderId: order.id, earnedAt: new Date(),
    ruleSnapshot: { code: rule.code, min_orders: rule.minOrders, window_days: rule.windowDays, reward_percent: Number(rule.rewardPercent), round_to: rule.roundTo, validity_days: rule.validityDays, qualifying_orders: inCycle.length },
  }).onConflictDoNothing({ target: rewards.sourceOrderId }).returning({ id: rewards.id });
  if (created) await writeAudit(tx, { correlationId: requestId, actorId: null, source: 'system', action: 'reward.earned', entityType: 'reward', entityId: created.id, after: { customer_id: order.customerId, amount, qualifying_orders: inCycle.length } });
}

/** Sent to the customer's invoice page: the percentage behind the reward is internal and must stay out of it (Owner, 28 Dec 2026). */
export async function customerRewardSummary(store: Store, customerId: string) {
  const rule = await loyaltyRule(store);
  const now = new Date();
  const open = await store.select().from(rewards).where(and(eq(rewards.customerId, customerId), notVoucher, inArray(rewards.status, ['AVAILABLE', 'CLAIMED']))).orderBy(asc(rewards.earnedAt));
  const live = open.filter((row) => !row.expiresAt || row.expiresAt > now);
  const cycle = rule ? await cycleOrders(store, customerId, rule.windowDays) : [];
  const available = live.find((row) => row.status === 'AVAILABLE');
  const claimed = live.find((row) => row.status === 'CLAIMED');
  return {
    program: rule ? { name: rule.name, min_orders: rule.minOrders, window_days: rule.windowDays } : null,
    progress: rule ? { orders_in_cycle: Math.min(cycle.length, rule.minOrders), min_orders: rule.minOrders } : null,
    available: available ? { id: available.id, amount: available.amount, expires_at: available.expiresAt } : null,
    claimed: claimed ? { id: claimed.id, amount: claimed.amount, expires_at: claimed.expiresAt } : null,
  };
}

/**
 * Batched form of customerRewardSummary for a whole page of customers at once — same per-customer rules, but as a
 * fixed number of grouped queries instead of 2-3 queries repeated per row (the admin Pelanggan list's N+1, Owner
 * audit 12 Okt 2026).
 */
export async function customerRewardSummaries(store: Store, customerIds: string[]): Promise<Map<string, Awaited<ReturnType<typeof customerRewardSummary>>>> {
  const result = new Map<string, Awaited<ReturnType<typeof customerRewardSummary>>>();
  if (customerIds.length === 0) return result;
  const rule = await loyaltyRule(store);
  const now = new Date();

  const openRows = await store.select().from(rewards).where(and(inArray(rewards.customerId, customerIds), notVoucher, inArray(rewards.status, ['AVAILABLE', 'CLAIMED']))).orderBy(asc(rewards.earnedAt));
  const openByCustomer = new Map<string, typeof openRows>();
  for (const row of openRows) {
    const list = openByCustomer.get(row.customerId);
    if (list) list.push(row); else openByCustomer.set(row.customerId, [row]);
  }

  const cycleCountByCustomer = new Map<string, number>();
  if (rule) {
    const windowStart = new Date(Date.now() - rule.windowDays * 86_400_000);
    const lastRows = await store.select({ customerId: rewards.customerId, lastEarnedAt: sql<Date>`max(${rewards.earnedAt})` }).from(rewards)
      .where(and(inArray(rewards.customerId, customerIds), notVoucher)).groupBy(rewards.customerId);
    const lastByCustomer = new Map(lastRows.map((row) => [row.customerId, row.lastEarnedAt]));
    const completedRows = await store.select({ customerId: orders.customerId, completedAt: orders.completedAt }).from(orders)
      .where(and(inArray(orders.customerId, customerIds), eq(orders.status, 'COMPLETED'), gte(orders.completedAt, windowStart), notSelfOrder));
    for (const row of completedRows) {
      const last = lastByCustomer.get(row.customerId);
      if (last && row.completedAt && row.completedAt <= last) continue;
      cycleCountByCustomer.set(row.customerId, (cycleCountByCustomer.get(row.customerId) ?? 0) + 1);
    }
  }

  for (const customerId of customerIds) {
    const open = openByCustomer.get(customerId) ?? [];
    const live = open.filter((row) => !row.expiresAt || row.expiresAt > now);
    const available = live.find((row) => row.status === 'AVAILABLE');
    const claimed = live.find((row) => row.status === 'CLAIMED');
    const cycleLength = cycleCountByCustomer.get(customerId) ?? 0;
    result.set(customerId, {
      program: rule ? { name: rule.name, min_orders: rule.minOrders, window_days: rule.windowDays } : null,
      progress: rule ? { orders_in_cycle: Math.min(cycleLength, rule.minOrders), min_orders: rule.minOrders } : null,
      available: available ? { id: available.id, amount: available.amount, expires_at: available.expiresAt } : null,
      claimed: claimed ? { id: claimed.id, amount: claimed.amount, expires_at: claimed.expiresAt } : null,
    });
  }
  return result;
}

export async function claimReward(tx: Transaction, customerId: string, requestId: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'reward:' + customerId}))`);
  await expireDue(tx, customerId);
  const [alreadyClaimed] = await tx.select({ id: rewards.id }).from(rewards).where(and(eq(rewards.customerId, customerId), notVoucher, eq(rewards.status, 'CLAIMED')));
  if (alreadyClaimed) throw new AppError(409, 'REWARD_ALREADY_CLAIMED', 'Reward Anda sudah diklaim dan akan dipakai otomatis pada order berikutnya.');
  const [reward] = await tx.select().from(rewards).where(and(eq(rewards.customerId, customerId), eq(rewards.status, 'AVAILABLE'))).orderBy(asc(rewards.earnedAt)).limit(1).for('update');
  if (!reward) throw new AppError(404, 'REWARD_NOT_AVAILABLE', 'Belum ada reward yang bisa diklaim.');
  await tx.update(rewards).set({ status: 'CLAIMED', claimedAt: new Date() }).where(eq(rewards.id, reward.id));
  await writeAudit(tx, { correlationId: requestId, actorId: null, action: 'reward.claimed', entityType: 'reward', entityId: reward.id, before: { status: 'AVAILABLE' }, after: { status: 'CLAIMED', amount: reward.amount } });
  return { id: reward.id, amount: reward.amount };
}

/**
 * The reward a new order would use, without spending it. Free shipping is applied to the ongkir plus charges, never beyond.
 * A Voucher Potongan Ongkir may be limited to some services, so the caller passes the order's service; of the usable rewards
 * the one that ends first is spent first.
 */
export async function pickClaimedReward(store: Store, customerId: string, maxDiscount: number, lock = false, serviceCode: string | null = null) {
  const query = store.select().from(rewards).where(and(eq(rewards.customerId, customerId), eq(rewards.status, 'CLAIMED'))).orderBy(sql`${rewards.expiresAt} asc nulls last`, asc(rewards.earnedAt));
  const rows = await (lock ? query.for('update') : query);
  const now = new Date();
  const reward = rows.find((row) => (!row.expiresAt || row.expiresAt > now) && serviceAllowed((row.ruleSnapshot as { service_codes?: string[] | null } | null)?.service_codes ?? null, serviceCode));
  if (!reward) return null;
  return { reward, discount: Math.min(reward.amount, Math.max(0, maxDiscount)) };
}

export async function redeemReward(tx: Transaction, reward: { id: string }, customerId: string, orderId: string, discount: number, requestId: string, actorId: string | null): Promise<void> {
  await tx.update(rewards).set({ status: 'REDEEMED' }).where(eq(rewards.id, reward.id));
  await tx.insert(rewardRedemptions).values({ rewardId: reward.id, orderId, customerId, discountAmount: discount });
  await writeAudit(tx, { correlationId: requestId, actorId, action: 'reward.redeemed', entityType: 'reward', entityId: reward.id, after: { order_id: orderId, discount } });
}

/** A cancelled order gives the reward back, unless it expired in the meantime. */
export async function restoreRewardForOrder(tx: Transaction, orderId: string, requestId: string, actorId: string | null): Promise<void> {
  const [redemption] = await tx.select().from(rewardRedemptions).where(and(eq(rewardRedemptions.orderId, orderId), eq(rewardRedemptions.status, 'APPLIED'))).for('update');
  if (!redemption) return;
  const [reward] = await tx.select().from(rewards).where(eq(rewards.id, redemption.rewardId)).for('update');
  await tx.update(rewardRedemptions).set({ status: 'VOID', voidedAt: new Date() }).where(eq(rewardRedemptions.id, redemption.id));
  const expired = Boolean(reward?.expiresAt && reward.expiresAt <= new Date());
  if (reward) await tx.update(rewards).set({ status: expired ? 'EXPIRED' : 'CLAIMED' }).where(eq(rewards.id, reward.id));
  await writeAudit(tx, { correlationId: requestId, actorId, action: 'reward.restored', entityType: 'reward', entityId: redemption.rewardId, after: { order_id: orderId, status: expired ? 'EXPIRED' : 'CLAIMED' } });
}

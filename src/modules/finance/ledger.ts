import { emit, keys } from '../realtime/hub.js';
import { and, eq, sql } from 'drizzle-orm';
import type { Database, Transaction } from '../../db/client.js';
import { driverBalanceEntries, drivers, orders } from '../../db/schema.js';
import { AppError } from '../../shared/errors.js';
import { businessDate } from '../../shared/time.js';
import { applyBidStatus } from '../drivers/operations.js';
import { DEFAULT_MIN_ON_BID_BALANCE, minOnBidBalance } from './min-balance.js';

export type EntryType = 'ORDER_COMMISSION' | 'DAILY_DUES' | 'DAILY_PENALTY' | 'DAILY_BPJSTK' | 'DAILY_REWARD' | 'WEEKLY_ABSENCE_PENALTY' | 'DEPOSIT' | 'ADJUSTMENT' | 'BALANCE_REFUND' | 'COLLECTOR_FEE' | 'MONTHLY_REWARD' | 'PROMO_REIMBURSEMENT' | 'KASBON_PAYMENT' | 'CASH_ADMIN_FEE';

export type LedgerPost = {
  driverId: string;
  type: EntryType;
  /** Positive credits the balance, negative debits it. */
  amount: number;
  businessDate: string;
  description: string;
  orderId?: string | undefined;
  depositId?: string | undefined;
  metadata?: Record<string, unknown> | undefined;
  createdBy?: string | null | undefined;
};

// Deduped one-per-driver-per-businessDate: a weekly close still posts one row per violating day, so it shares
// the same re-run-safe idempotency as the daily entries even though the job itself runs once a week.
const DAILY: readonly EntryType[] = ['DAILY_DUES', 'DAILY_PENALTY', 'DAILY_BPJSTK', 'DAILY_REWARD', 'WEEKLY_ABSENCE_PENALTY'];

/**
 * The only writer of driver balance. The driver row is locked so concurrent postings serialise, and
 * commission / daily entries are idempotent: posting the same one twice returns null instead of a duplicate.
 */
export async function postEntry(tx: Transaction, post: LedgerPost) {
  if (!Number.isInteger(post.amount) || post.amount === 0) return null;
  const [driver] = await tx.select({ id: drivers.id, balance: drivers.balanceAmount }).from(drivers).where(eq(drivers.id, post.driverId)).for('update');
  if (!driver) throw new AppError(404, 'NOT_FOUND', 'Driver tidak ditemukan.');
  if (post.orderId && (post.type === 'ORDER_COMMISSION' || post.type === 'PROMO_REIMBURSEMENT' || post.type === 'CASH_ADMIN_FEE')) {
    const [existing] = await tx.select({ id: driverBalanceEntries.id }).from(driverBalanceEntries).where(and(eq(driverBalanceEntries.orderId, post.orderId), eq(driverBalanceEntries.entryType, post.type), eq(driverBalanceEntries.driverId, post.driverId)));
    if (existing) return null;
  }
  if (DAILY.includes(post.type)) {
    const [existing] = await tx.select({ id: driverBalanceEntries.id }).from(driverBalanceEntries).where(and(eq(driverBalanceEntries.driverId, post.driverId), eq(driverBalanceEntries.entryType, post.type), eq(driverBalanceEntries.businessDate, post.businessDate)));
    if (existing) return null;
  }
  const balanceAfter = driver.balance + post.amount;
  const [entry] = await tx.insert(driverBalanceEntries).values({
    driverId: post.driverId, entryType: post.type, amount: post.amount, balanceAfter, businessDate: post.businessDate, orderId: post.orderId ?? null, depositId: post.depositId ?? null,
    description: post.description, metadata: post.metadata ?? {}, createdBy: post.createdBy ?? null,
    // clock_timestamp(), not the transaction's now(): entries of one transaction keep their posting order in the mutation list and audit.
    createdAt: sql`clock_timestamp()` as unknown as Date,
  }).returning();
  await tx.update(drivers).set({ balanceAmount: balanceAfter, updatedAt: new Date() }).where(eq(drivers.id, post.driverId));
  emit('wallet', [keys.driver(post.driverId), keys.staff]);
  if ((post.type === 'DAILY_REWARD' || post.type === 'MONTHLY_REWARD') && post.amount > 0) emit('cue_driver_reward', [keys.driver(post.driverId)]);
  // A posting that drops the balance to the block threshold takes an ON BID driver off the road immediately.
  if (post.amount < 0 && balanceAfter < await minOnBidBalance(tx)) {
    const [current] = await tx.select({ bid: drivers.bidStatus }).from(drivers).where(eq(drivers.id, post.driverId));
    if (current?.bid === 'ON_BID') await applyBidStatus(tx, post.driverId, 'BREAK', { source: 'SYSTEM', actorId: null, requestId: 'ledger-low-balance', reason: 'Saldo Rp' + balanceAfter.toLocaleString('id-ID') + ' mencapai batas minimal' });
  }
  return entry!;
}

/** What one driver owes of an order's commission. A Boncengan order splits the ongkir main/boncengan (60:40), so each driver pays the commission of their own share (Owner, 21 Okt 2026). */
export function commissionShares(order: { commissionAmount: number; assignedDriverId: string | null; boncenganDriverId: string | null; boncenganMainPercent: number | null }): { driverId: string; amount: number; role: 'MAIN' | 'BONCENGAN' }[] {
  if (!order.assignedDriverId) return [];
  if (!order.boncenganDriverId || !order.boncenganMainPercent) return [{ driverId: order.assignedDriverId, amount: order.commissionAmount, role: 'MAIN' }];
  const boncengan = Math.round(order.commissionAmount * (100 - order.boncenganMainPercent) / 100);
  return [{ driverId: order.assignedDriverId, amount: order.commissionAmount - boncengan, role: 'MAIN' }, { driverId: order.boncenganDriverId, amount: boncengan, role: 'BONCENGAN' }];
}

type SharedOrder = Parameters<typeof commissionShares>[0];
/** What the company gives back to each driver of an order: the voucher, game prize or Gratis Ongkir that was cut from the ongkir, split like the ongkir (Cak Ed, 22 Des 2026). */
export const promoShares = (order: SharedOrder & { rewardDiscountAmount: number }) => commissionShares({ ...order, commissionAmount: order.rewardDiscountAmount });

/**
 * The saldo side of a finished order. The discount goes in before the commission comes out, so a driver near the minimum saldo is not sent to BREAK
 * for a moment by money that is already theirs.
 */
export async function postOrderSettlement(tx: Transaction, order: SharedOrder & { id: string; orderCode: string; rewardDiscountAmount: number; commissionPercent: string; pricingSnapshot?: unknown }, by: { userId: string | null; autoCompleted?: boolean }, now: Date): Promise<void> {
  const day = businessDate(now);
  const suffix = (role: 'MAIN' | 'BONCENGAN') => { const notes = [role === 'BONCENGAN' ? 'boncengan' : '', by.autoCompleted ? 'selesai otomatis' : ''].filter(Boolean); return notes.length ? ' (' + notes.join(', ') + ')' : ''; };
  const auto = by.autoCompleted ? { auto_completed: true } : {};
  for (const share of promoShares(order)) {
    await postEntry(tx, { driverId: share.driverId, type: 'PROMO_REIMBURSEMENT', amount: share.amount, businessDate: day, orderId: order.id, description: 'Ganti potongan ongkir order ' + order.orderCode + suffix(share.role), createdBy: by.userId, metadata: { reward_discount: order.rewardDiscountAmount, role: share.role, ...auto } });
  }
  for (const share of commissionShares(order)) {
    await postEntry(tx, { driverId: share.driverId, type: 'ORDER_COMMISSION', amount: -share.amount, businessDate: day, orderId: order.id, description: 'Komisi order ' + order.orderCode + suffix(share.role), createdBy: by.userId, metadata: { commission_percent: Number(order.commissionPercent), role: share.role, ...auto } });
  }
  // The driver collected the Biaya Admin with the order's money; when Admin handled it, it is Cak Ed's and comes out of the saldo.
  const fee = companyFeeOf(order);
  if (fee > 0 && order.assignedDriverId) await postEntry(tx, { driverId: order.assignedDriverId, type: 'CASH_ADMIN_FEE', amount: -fee, businessDate: day, orderId: order.id, description: 'Biaya Admin order ' + order.orderCode + ' (dikelola Admin)', createdBy: by.userId, metadata: auto });
}

/**
 * How a finished Boncengan order's money is shared (Owner, 1 Nov 2026): ongkir plus charges are split main/boncengan (60:40) before the commission,
 * and each driver's omset and commission follow their own share. Without a boncengan the main driver has everything.
 */
export function boncenganSplit(order: { deliveryFeeAmount: number; additionalChargeAmount: number; commissionAmount: number; rewardDiscountAmount: number; assignedDriverId: string | null; boncenganDriverId: string | null; boncenganMainPercent: number | null }) {
  const gross = order.deliveryFeeAmount + order.additionalChargeAmount;
  const split = order.boncenganDriverId && order.boncenganMainPercent;
  const partnerGross = split ? Math.round(gross * (100 - order.boncenganMainPercent!) / 100) : 0;
  const shareOf = (shares: ReturnType<typeof commissionShares>, role: 'MAIN' | 'BONCENGAN') => shares.find((item) => item.role === role)?.amount ?? 0;
  const commissionOf = (role: 'MAIN' | 'BONCENGAN') => shareOf(commissionShares(order), role);
  // The part of each driver's share that comes through the saldo instead of the customer's cash.
  const promoOf = (role: 'MAIN' | 'BONCENGAN') => shareOf(promoShares(order), role);
  return {
    main_percent: split ? order.boncenganMainPercent! : 100,
    main: { gross: gross - partnerGross, commission: commissionOf('MAIN'), net: gross - partnerGross - commissionOf('MAIN'), promo: promoOf('MAIN') },
    partner: { gross: partnerGross, commission: commissionOf('BONCENGAN'), net: partnerGross - commissionOf('BONCENGAN'), promo: promoOf('BONCENGAN') },
  };
}

/** Parkir of an order: passed on to the parking attendant, so it is never omset (Cak Ed, 22 Nov 2026, poin 19). */
export const orderParkingSql = sql`coalesce(round((${orders.pricingSnapshot} -> 'inputs' ->> 'parking_amount')::numeric), 0)`;
/** The part of an order's charges that is Cak Ed's alone (Biaya Admin of a Tarik/Setor handled by Admin). */
export const companyFeeOf = (order: { pricingSnapshot?: unknown }): number => (order.pricingSnapshot as { company_fee?: number } | null | undefined)?.company_fee ?? 0;
export const orderCompanyFeeSql = sql`coalesce(round((${orders.pricingSnapshot} ->> 'company_fee')::numeric), 0)`;
/** Omset of an order: ongkir + charge + biaya tambahan, without parkir, purchases and Cak Ed's own Biaya Admin (Cak Ed, 22 Nov 2026, poin 19; 27 Des 2026). */
export const orderOmsetSql = sql`(${orders.deliveryFeeAmount} + ${orders.additionalChargeAmount} - ${orderParkingSql} - ${orderCompanyFeeSql})`;
/** SQL for the omset the main driver of an order keeps: the omset minus the boncengan's share. Matches boncenganSplit() less the parkir. */
export const mainOmsetSql = sql`(${orderOmsetSql} - case when ${orders.boncenganDriverId} is null then 0 else round((${orders.deliveryFeeAmount} + ${orders.additionalChargeAmount}) * (100 - coalesce(${orders.boncenganMainPercent}, 100)) / 100.0) end)`;
/** SQL for the omset a boncengan driver earns of an order (use with `boncenganDriverId = driver`). */
export const partnerOmsetSql = sql`round((${orders.deliveryFeeAmount} + ${orders.additionalChargeAmount}) * (100 - coalesce(${orders.boncenganMainPercent}, 100)) / 100.0)`;

/** Owner decisions: a warning at or below Rp10.000 (28 Sep 2026), and a hard stop (no ON BID, forced BREAK) below the minimum saldo, an admin setting that defaults to Rp8.500 (4 Nov 2026). */
export const LOW_BALANCE_WARNING = 10_000;
export { DEFAULT_MIN_ON_BID_BALANCE };

/** A balance at or below the block threshold stops new work until the driver tops up and Admin Keuangan verifies it. */
export async function assertBalanceAllowsWork(tx: Transaction | Database, driverId: string): Promise<void> {
  const [driver] = await tx.select({ balance: drivers.balanceAmount }).from(drivers).where(eq(drivers.id, driverId));
  const minimum = await minOnBidBalance(tx);
  if (driver && driver.balance < minimum) throw new AppError(422, 'BALANCE_TOO_LOW', 'Saldo Anda Rp' + driver.balance.toLocaleString('id-ID') + ' (saldo minimal ON BID Rp' + minimum.toLocaleString('id-ID') + '). Lakukan top-up saldo dan tunggu verifikasi Admin Keuangan sebelum melanjutkan.', { balance: driver.balance, minimum_balance: minimum });
}

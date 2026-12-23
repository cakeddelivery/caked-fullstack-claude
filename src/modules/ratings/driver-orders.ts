// What counts as an order of a driver, and which cancellation is held against a driver. Skor Gabungan, Skor Mutu, Gacor and Papan Risiko
// read it here, so the same driver never has two different counts (audit Rating Driver, 23 Des 2026).
import { and, eq, isNull, notInArray, or, sql, type SQL } from 'drizzle-orm';
import type { Database, Transaction } from '../../db/client.js';
import { orders } from '../../db/schema.js';

type Store = Database | Transaction;

/**
 * Reasons for which a driver presses Batalkan without being at fault: the shop, the product, the address or the customer. They stay in the order's
 * history and in the check of repeated cancellations (orders/cancel.ts), but lower no score: the same principle as the rating reasons outside the
 * driver's control (Cak Ed, 16 Nov 2026). Any other reason, one the Owner adds later included, is the driver's own.
 */
export const CANCEL_REASONS_NOT_DRIVER = ['LOCATION_NOT_FOUND', 'CUSTOMER_NOT_RESPONDING', 'CUSTOMER_CHANGED_MIND', 'MERCHANT_CLOSED', 'OUTLET_NOT_FOUND', 'PRODUCT_EMPTY', 'MERCHANT_REJECTED'] as const;

/** Orders cancelled by the driver for a reason of the driver's own. */
export const cancelledByDriver = (): SQL => and(eq(orders.status, 'CANCELLED'), eq(orders.cancelledByType, 'DRIVER'), isNull(orders.deletedAt),
  or(isNull(orders.cancellationReasonCode), notInArray(orders.cancellationReasonCode, [...CANCEL_REASONS_NOT_DRIVER])))!;

/** Every finished order of these drivers, counted like Klasemen and the daily reward: their own, the ones they rode along on (a Boncengan order counts in full for both), and a cancelled trip whose ongkir was paid. */
const finishedOrders = (driverIds: string[]): SQL => sql`
  select assigned_driver_id as driver_id, case when status = 'COMPLETED' then completed_at else cancelled_at end as finished_at from orders
    where assigned_driver_id in ${driverIds} and deleted_at is null and (status = 'COMPLETED' or (status = 'CANCELLED' and closed_shop_place_count is not null))
  union all
  select boncengan_driver_id, completed_at from orders where boncengan_driver_id in ${driverIds} and deleted_at is null and status = 'COMPLETED'`;

/** Finished orders per driver since a moment, or of all time. */
export async function finishedOrderTotals(store: Store, driverIds: string[], since?: Date): Promise<Map<string, number>> {
  if (!driverIds.length) return new Map();
  const from = since ? sql`where finished_at >= ${since.toISOString()}::timestamptz` : sql``;
  const rows = await store.execute(sql`select driver_id, count(*)::int as total from (${finishedOrders(driverIds)}) finished ${from} group by driver_id`) as unknown as { driver_id: string; total: number }[];
  return new Map(rows.map((row) => [row.driver_id, row.total]));
}

/** The same orders per business day, for a period that starts later for one driver than for another. */
export async function finishedOrdersByDay(store: Store, driverIds: string[], since: Date): Promise<{ driver_id: string; day: string; total: number }[]> {
  if (!driverIds.length) return [];
  return await store.execute(sql`select driver_id, to_char(finished_at at time zone 'Asia/Jakarta', 'YYYY-MM-DD') as day, count(*)::int as total from (${finishedOrders(driverIds)}) finished
    where finished_at >= ${since.toISOString()}::timestamptz group by 1, 2`) as unknown as { driver_id: string; day: string; total: number }[];
}

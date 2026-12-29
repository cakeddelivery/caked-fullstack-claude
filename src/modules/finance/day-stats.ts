import { and, eq, gte, inArray, isNotNull, lt, sql } from 'drizzle-orm';
import type { Database, Transaction } from '../../db/client.js';
import { orders } from '../../db/schema.js';
import { mainOmsetSql, partnerOmsetSql } from './ledger.js';

export type DayStats = { total: number; omset: number };

/** Each driver's regular orders and omset of one day, the basis of the daily reward and denda target. */
export async function dayStatsFor(db: Database | Transaction, driverIds: string[], start: Date, end: Date): Promise<Map<string | null, DayStats>> {
  // Omset follows each driver's share: a Boncengan order is split between the two drivers (Owner, 1 Nov 2026), not given whole to the first.
  const stats = await db.select({ driverId: orders.assignedDriverId, total: sql<number>`count(*)::int`, omset: sql<number>`coalesce(sum(${mainOmsetSql}), 0)::int` })
    .from(orders).where(and(inArray(orders.assignedDriverId, driverIds), eq(orders.status, 'COMPLETED'), gte(orders.completedAt, start), lt(orders.completedAt, end))).groupBy(orders.assignedDriverId);
  const partnerStats = await db.select({ driverId: orders.boncenganDriverId, total: sql<number>`count(*)::int`, omset: sql<number>`coalesce(sum(${partnerOmsetSql}), 0)::int` })
    .from(orders).where(and(inArray(orders.boncenganDriverId, driverIds), eq(orders.status, 'COMPLETED'), gte(orders.completedAt, start), lt(orders.completedAt, end))).groupBy(orders.boncenganDriverId);
  const dayStats = new Map<string | null, DayStats>(stats.map((row) => [row.driverId, { total: row.total, omset: row.omset }]));
  // A cancelled order whose ongkir was paid (shop found closed, Cak Ed 8 Nov 2026) counts as the driver's order for reward and denda.
  const closedShop = await db.select({ driverId: orders.assignedDriverId, total: sql<number>`count(*)::int`, omset: sql<number>`coalesce(sum(${orders.cancellationFeeAmount}), 0)::int` })
    .from(orders).where(and(inArray(orders.assignedDriverId, driverIds), eq(orders.status, 'CANCELLED'), isNotNull(orders.closedShopPlaceCount), gte(orders.cancelledAt, start), lt(orders.cancelledAt, end))).groupBy(orders.assignedDriverId);
  // A Boncengan order counts in full for both drivers (Owner, 1 Nov 2026).
  for (const row of [...closedShop, ...partnerStats]) dayStats.set(row.driverId, { total: (dayStats.get(row.driverId)?.total ?? 0) + row.total, omset: (dayStats.get(row.driverId)?.omset ?? 0) + row.omset });
  return dayStats;
}

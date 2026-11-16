// Order duration as part of the driver's quality (Cak Ed, 16 Nov 2026, poin 20): a slow order counts against the driver only when the delay is the driver's
// own. Waiting at the outlet (ARRIVED_PICKUP to PICKED_UP) is taken out of the time, and the time is compared with the usual time of the same region
// (same rule as the driver list in the marketplace), so a far region is never "late" by itself. Scheduled, multi-stop, closed-shop and auto-completed
// orders are left out. An order finished far faster than usual is flagged as suspicious (progress tapped without really driving).
import { and, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import type { Database, Transaction } from '../../db/client.js';
import { orders } from '../../db/schema.js';
import { buildDurationTable, regionFee, referenceRegion, typicalMinutes, WAIT_HISTORY_DAYS, type DurationTable } from '../orders/driver-request.js';
import { pickupStops, type PickupSnapshot } from '../orders/pickup-progress.js';

type Store = Database | Transaction;

/** Late: slower than this many times the usual time AND at least this many minutes slower. */
export const LATE_FACTOR = 1.5;
export const LATE_MIN_EXTRA_MINUTES = 15;
/** Suspicious: faster than this share of the usual time, for orders whose usual time is at least FAST_MIN_TYPICAL minutes. */
export const FAST_FACTOR = 0.25;
export const FAST_MIN_TYPICAL = 12;
/** The driver's own orders of the last DURATION_WINDOW_DAYS are judged. */
export const DURATION_WINDOW_DAYS = 30;

export type DurationVerdict = 'LATE' | 'FAST' | 'OK' | 'UNKNOWN';
export type DurationStat = { considered: number; late: number; fast: number };

export function judgeDuration(minutes: number, typical: number | null): DurationVerdict {
  if (typical === null) return 'UNKNOWN';
  if (minutes > typical * LATE_FACTOR && minutes - typical >= LATE_MIN_EXTRA_MINUTES) return 'LATE';
  if (typical >= FAST_MIN_TYPICAL && minutes < typical * FAST_FACTOR) return 'FAST';
  return 'OK';
}

type Snapshot = { region_name?: string | null };

/** Late and suspiciously fast orders per driver (only drivers with at least one judged order appear). */
export async function driverDurationStats(store: Store, now = new Date()): Promise<Map<string, DurationStat>> {
  const since = new Date(now.getTime() - WAIT_HISTORY_DAYS * 86_400_000);
  const windowStart = now.getTime() - DURATION_WINDOW_DAYS * 86_400_000;
  const rows = await store.select({
    areaId: orders.areaId, driverId: orders.assignedDriverId, pickup: orders.pickupSnapshot, destination: orders.destinationSnapshot, completedAt: orders.completedAt,
    assignedAt: sql<number | null>`(select extract(epoch from max(oa.assigned_at))::float8 from order_assignments oa where oa.order_id = "orders"."id")`,
    arrivedAt: sql<number | null>`(select extract(epoch from min(oe.occurred_at))::float8 from order_events oe where oe.order_id = "orders"."id" and oe.to_status = 'ARRIVED_PICKUP')`,
    pickedAt: sql<number | null>`(select extract(epoch from min(oe.occurred_at))::float8 from order_events oe where oe.order_id = "orders"."id" and oe.to_status = 'PICKED_UP')`,
  }).from(orders).where(and(eq(orders.status, 'COMPLETED'), isNull(orders.autoCompletedAt), isNull(orders.deletedAt), isNull(orders.scheduledPickupAt), isNull(orders.closedShopPlaceCount), isNotNull(orders.assignedDriverId),
    sql`${orders.completedAt} >= ${since.toISOString()}::timestamptz`)).orderBy(sql`${orders.completedAt} desc`).limit(4000);

  const measured = rows.flatMap((row) => {
    if (!row.completedAt || !row.assignedAt || pickupStops(row.pickup as PickupSnapshot) > 1) return [];
    const waiting = row.arrivedAt && row.pickedAt && row.pickedAt > row.arrivedAt ? (row.pickedAt - row.arrivedAt) / 60 : 0;
    const minutes = (row.completedAt.getTime() - row.assignedAt * 1000) / 60_000 - waiting;
    return [{ areaId: row.areaId, driverId: row.driverId!, completedAt: row.completedAt, minutes, pickup: ((row.pickup ?? {}) as Snapshot).region_name ?? null, destination: ((row.destination ?? {}) as Snapshot).region_name ?? null }];
  });
  const tables = new Map<string, { table: DurationTable; fee: (region: string) => number }>();
  for (const areaId of new Set(measured.map((row) => row.areaId))) {
    const fee = await regionFee(store, areaId);
    tables.set(areaId, { fee, table: buildDurationTable(measured.filter((row) => row.areaId === areaId), fee) });
  }
  const result = new Map<string, DurationStat>();
  for (const row of measured) {
    if (row.completedAt.getTime() < windowStart) continue;
    const entry = tables.get(row.areaId)!;
    const typical = typicalMinutes(entry.table, referenceRegion(row.pickup, row.destination, entry.fee));
    const verdict = judgeDuration(row.minutes, typical?.minutes ?? null);
    if (verdict === 'UNKNOWN') continue;
    const stat = result.get(row.driverId) ?? { considered: 0, late: 0, fast: 0 };
    stat.considered += 1;
    if (verdict === 'LATE') stat.late += 1;
    if (verdict === 'FAST') stat.fast += 1;
    result.set(row.driverId, stat);
  }
  return result;
}

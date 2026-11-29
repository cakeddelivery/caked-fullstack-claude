import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { drivers, orderEvents, orders, users } from '../../db/schema.js';
import { queueAdminNotice } from '../notifications/triggers.js';
import { OUTLET_SEARCH_LIMIT_MINUTES } from './pickup-progress.js';

/**
 * Outlet Menyusul (Cak Ed, 29 Nov 2026): a driver who has searched for the outlet longer than 60 minutes without setting it is an anomaly.
 * Admin OPS, HRD and Owner (everyone who may correct orders) are told once per order; the driver is never blocked, they may still set the
 * outlet or cancel with "Outlet tidak ditemukan". Returns how many orders were flagged.
 */
export async function flagLongOutletSearches(db: Database, now = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - OUTLET_SEARCH_LIMIT_MINUTES * 60_000).toISOString();
  const rows = await db.select({ id: orders.id, code: orders.orderCode, driverId: orders.assignedDriverId, startedAt: sql<string>`${orders.pickupSnapshot}->>'search_started_at'` }).from(orders)
    .where(and(eq(orders.status, 'GOING_TO_PICKUP'), isNull(orders.deletedAt), sql`${orders.pickupSnapshot}->>'outlet_pending' = 'true'`, sql`${orders.pickupSnapshot}->>'search_started_at' <= ${cutoff}`));
  let flagged = 0;
  for (const row of rows) {
    await db.transaction(async (tx) => {
      const [already] = await tx.select({ id: orderEvents.id }).from(orderEvents).where(and(eq(orderEvents.orderId, row.id), eq(orderEvents.eventType, 'order.outlet_search_late'))).limit(1);
      // A rejected outlet starts a new search; an alert is sent once per start time.
      if (already) {
        const [latest] = await tx.select({ at: orderEvents.occurredAt }).from(orderEvents).where(and(eq(orderEvents.orderId, row.id), eq(orderEvents.eventType, 'order.outlet_search_late'))).orderBy(sql`${orderEvents.occurredAt} desc`).limit(1);
        if (latest && latest.at.getTime() >= new Date(row.startedAt).getTime()) return;
      }
      const [driver] = row.driverId ? await tx.select({ name: users.displayName }).from(drivers).innerJoin(users, eq(users.id, drivers.userId)).where(inArray(drivers.id, [row.driverId])) : [];
      const minutes = Math.max(OUTLET_SEARCH_LIMIT_MINUTES, Math.round((now.getTime() - new Date(row.startedAt).getTime()) / 60_000));
      await queueAdminNotice(tx, {
        permission: 'orders.correct', template: 'ADMIN_OUTLET_SEARCH_LATE', pushTitle: 'Order Anomali: Mencari Outlet Lama', pushBody: 'Order ' + row.code + ': lebih dari ' + OUTLET_SEARCH_LIMIT_MINUTES + ' menit belum menetapkan outlet.',
        path: '/order?q=' + encodeURIComponent(row.code), dedupeKey: 'outlet-late:' + row.id + ':' + row.startedAt, entityType: 'order', entityId: row.id,
        values: { nama: driver?.name ?? 'Driver', kode_order: row.code, menit: String(minutes) },
      });
      await tx.insert(orderEvents).values({ orderId: row.id, eventType: 'order.outlet_search_late', fromStatus: 'GOING_TO_PICKUP', toStatus: 'GOING_TO_PICKUP', actorType: 'SYSTEM', actorId: null, source: 'SYSTEM', occurredAt: now, metadata: { note: 'Mencari outlet lebih dari ' + OUTLET_SEARCH_LIMIT_MINUTES + ' menit', minutes } });
      flagged += 1;
    });
  }
  return flagged;
}

/** Checks once a minute; one failed pass never stops the next. */
export function startOutletSearchWorker(db: Database, log: { error: (message: string) => void }): () => void {
  let busy = false;
  const timer = setInterval(() => {
    if (busy) return;
    busy = true;
    flagLongOutletSearches(db).catch((error: unknown) => log.error('Outlet search check failed: ' + (error instanceof Error ? error.message : 'unknown'))).finally(() => { busy = false; });
  }, 60_000);
  timer.unref();
  return () => clearInterval(timer);
}

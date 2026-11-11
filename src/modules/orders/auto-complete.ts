import { emit, keys } from '../realtime/hub.js';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { invoices, orderEvents, orders, payments } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import { businessDate } from '../../shared/time.js';
import { syncDriverState } from '../drivers/operations.js';
import { commissionShares, postEntry } from '../finance/ledger.js';
import { evaluateAfterCompletion } from '../rewards/service.js';

/** Orders a driver has taken on and can still move forward; WAITING_ADMIN and unassigned orders have no driver to settle with. */
const OPEN_ASSIGNED = ['ASSIGNED', 'ACCEPTED', 'GOING_TO_PICKUP', 'ARRIVED_PICKUP', 'PICKED_UP', 'GOING_TO_CUSTOMER', 'ARRIVED_CUSTOMER'] as const;

/**
 * 23:59 close (Owner, 20 Okt 2026): a driver must finish every order before going OFF BID, so whatever is still open when the
 * day closes is completed by the system. The commission is deducted as for any completed order and the payment is treated as received.
 * The order carries `auto_completed_at` so every screen can label it. One transaction per order keeps a single failure from blocking the rest.
 */
export async function autoCompleteOpenOrders(db: Database, driverIds: string[], requestId: string): Promise<number> {
  if (driverIds.length === 0) return 0;
  const open = await db.select({ id: orders.id }).from(orders)
    .where(and(inArray(orders.assignedDriverId, driverIds), inArray(orders.status, [...OPEN_ASSIGNED]), isNull(orders.deletedAt)));
  let completedCount = 0;
  for (const { id } of open) {
    await db.transaction(async (tx) => {
      const [order] = await tx.select().from(orders).where(eq(orders.id, id)).for('update');
      if (!order || !order.assignedDriverId || !(OPEN_ASSIGNED as readonly string[]).includes(order.status)) return;
      const now = new Date();
      await tx.update(orders).set({ status: 'COMPLETED', stateVersion: order.stateVersion + 1, completedAt: now, autoCompletedAt: now, paymentStatus: 'VERIFIED', updatedAt: now }).where(eq(orders.id, order.id));
      await tx.insert(orderEvents).values({ orderId: order.id, eventType: 'order.auto_completed', fromStatus: order.status, toStatus: 'COMPLETED', actorType: 'SYSTEM', actorId: null, source: 'SYSTEM', occurredAt: now, metadata: { auto_completed: true, reason: 'Tutup hari otomatis: order belum diselesaikan driver.' } });
      await tx.update(invoices).set({ status: 'FINAL', finalizedAt: now, updatedAt: now }).where(and(eq(invoices.orderId, order.id), eq(invoices.status, 'DRAFT')));
      await tx.update(payments).set({ status: 'VERIFIED', updatedAt: now }).where(eq(payments.orderId, order.id));
      await writeAudit(tx, { correlationId: requestId, actorId: null, source: 'system', action: 'order.auto_completed', entityType: 'order', entityId: order.id, before: { status: order.status }, after: { status: 'COMPLETED', payment_status: 'VERIFIED' } });
      emit('orders', [keys.order(order.id), keys.staff]);
      await syncDriverState(tx, order.assignedDriverId);
      for (const share of commissionShares(order)) {
        await postEntry(tx, { driverId: share.driverId, type: 'ORDER_COMMISSION', amount: -share.amount, businessDate: businessDate(now), orderId: order.id, description: 'Komisi order ' + order.orderCode + (share.role === 'BONCENGAN' ? ' (boncengan, selesai otomatis)' : ' (selesai otomatis)'), createdBy: null, metadata: { commission_percent: Number(order.commissionPercent), auto_completed: true, role: share.role } });
      }
      if (order.boncenganDriverId) await syncDriverState(tx, order.boncenganDriverId);
      await evaluateAfterCompletion(tx, { id: order.id, customerId: order.customerId }, requestId);
      completedCount += 1;
    });
  }
  return completedCount;
}

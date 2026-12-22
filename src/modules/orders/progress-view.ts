import { and, asc, eq, or, sql } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { orderEvents, serviceTypes, type orders } from '../../db/schema.js';
import { isProgressEvent } from '../../shared/order-progress.js';
import { pickupNames, pickupStops, type PickupSnapshot } from './pickup-progress.js';

/**
 * The steps of one order for the customer and the Merchant (Cak Ed, 22 Des 2026): which step, at what hour. Actors, notes and reasons stay
 * behind; `ownPlaceOnly` also keeps back the names of places another store or the driver added to the order.
 */
export async function orderProgressView(db: Database, order: typeof orders.$inferSelect, options: { ownPlaceOnly?: boolean } = {}) {
  const [[service], rows] = await Promise.all([
    db.select({ code: serviceTypes.code, family: serviceTypes.serviceFamily }).from(serviceTypes).where(eq(serviceTypes.id, order.serviceTypeId)),
    db.select({ event_type: orderEvents.eventType, from_status: orderEvents.fromStatus, to_status: orderEvents.toStatus, at: orderEvents.occurredAt }).from(orderEvents)
      .where(and(eq(orderEvents.orderId, order.id), or(eq(orderEvents.eventType, 'order.progress'), sql`${orderEvents.fromStatus} is distinct from ${orderEvents.toStatus}`))).orderBy(asc(orderEvents.occurredAt)),
  ]);
  const pickup = order.pickupSnapshot as PickupSnapshot;
  const total = pickupStops(pickup);
  const pastPickup = ['PICKED_UP', 'GOING_TO_CUSTOMER', 'ARRIVED_CUSTOMER', 'COMPLETED'].includes(order.status);
  return {
    service_code: service?.code ?? null, service_family: service?.family ?? null,
    stops: { total, picked: pickup?.picked_stops ?? (pastPickup ? total : 0), names: pickupNames(pickup).map((name, index) => (options.ownPlaceOnly && index > 0 ? null : name)) },
    events: rows.filter((row) => isProgressEvent(row) && row.to_status).map((row) => ({ status: row.to_status!, at: row.at })),
  };
}

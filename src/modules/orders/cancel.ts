// Cancellation shared by driver, admin, Merchant and customer, split out of service.ts (12 Nov 2026), unchanged.
import { and, eq, gte, sql } from 'drizzle-orm';
import type { Transaction } from '../../db/client.js';
import { cancelReasons, driverLocations, invoiceItems, merchantBranches, invoices, orderAssignments, orderEvents, orders, payments } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import { AppError } from '../../shared/errors.js';
import type { CashDetail } from '../../shared/cash-service.js';
import { businessDate } from '../../shared/time.js';
import { syncDriverState } from '../drivers/operations.js';
import { postEntry } from '../finance/ledger.js';
import { pushOrderProgress } from '../notifications/customer-push.js';
import { emit, keys } from '../realtime/hub.js';
import { restoreRewardForOrder } from '../rewards/service.js';
import { raiseFraudFlag, REPEATED_CANCEL_THRESHOLD } from '../fraud/service.js';
import { distanceMeters } from '../../shared/geo.js';
import { TERMINAL } from './pickup-progress.js';
import { closeDispatch } from './dispatch.js';
import { cancelStage, isNoLamkotOrder, isPositionRegion, originRegionOf, positionFee } from './cancel-billing.js';
/** Shared by driver, admin, and Merchant-reject cancellation so all three apply the same reasons, fee and side
 * effects. Merchant rejection always carries fee 0 (never the Customer's or Driver's fault) — enforced by only
 * ever calling this with the MERCHANT_REJECTED reason (feePercent 0), never by a special-case here. */
/** Ongkir when a driver finds the shop closed (Cak Ed, 8 Nov 2026): 2 places Rp3.000, 3 places Rp7.000, then Rp2.000 per extra place. */
export const CLOSED_SHOP_MIN_PLACES = 2;
export const CLOSED_SHOP_MAX_PLACES = 10;
export function closedShopFee(places: number): number {
  if (places < 3) return 3000;
  return 7000 + (places - 3) * 2000;
}

export async function cancelInTx(tx: Transaction, order: typeof orders.$inferSelect, input: { reason_code: string; note?: string | undefined; place_count?: number | undefined; position_region?: string | undefined; position_lat?: number | undefined; position_lng?: number | undefined }, by: { type: 'DRIVER' | 'ADMIN' | 'MERCHANT' | 'CUSTOMER'; actorId: string }, requestId: string) {
  if ((TERMINAL as readonly string[]).includes(order.status)) throw new AppError(422, 'ORDER_INVALID_STATE', order.status === 'COMPLETED' ? 'Pesanan yang sudah selesai tidak dapat dibatalkan.' : 'Pesanan sudah berstatus akhir.', { current_status: order.status });
  // Tarik handled by Admin: the driver already holds Cak Ed's money, so only Admin may cancel, after getting it back.
  const cash = order.cashDetail as CashDetail | null;
  if (cash?.kind === 'TARIK' && cash.admin_proof_file_id && by.type !== 'ADMIN') throw new AppError(422, 'CASH_ALREADY_TRANSFERRED', 'Admin sudah mentransfer uangnya ke driver. Hubungi Admin untuk membatalkan order ini.');
  const [reason] = await tx.select().from(cancelReasons).where(and(eq(cancelReasons.code, input.reason_code), eq(cancelReasons.status, 'ACTIVE')));
  if (!reason || !reason.allowedActors.split(',').includes(by.type)) throw new AppError(422, 'CANCEL_REASON_INVALID', 'Alasan pembatalan tidak valid.', [{ field: 'reason_code', code: 'invalid_enum_value' }]);
  if (reason.code === 'OTHER' && !input.note) throw new AppError(400, 'VALIDATION_ERROR', 'Jelaskan alasan pembatalan.', [{ field: 'note', code: 'too_small' }]);
  // Driver found the shop closed, or every product empty (poin 17): the trip is paid by the places visited and counts as the driver's order (Cak Ed, 8 Nov 2026).
  const closedShop = (reason.code === 'MERCHANT_CLOSED' || reason.code === 'PRODUCT_EMPTY') && by.type === 'DRIVER';
  let places = closedShop && (input.place_count ?? 1) >= 2 ? input.place_count! : null;
  let fee = places !== null ? closedShopFee(places) : Math.round(order.deliveryFeeAmount * (reason.feePercent / 100));
  // 1 place on a NO LAMKOT order, or a cancellation the customer asked for: billed by where the driver was (poin 8, 17, 19). Such an order carries an ongkir and counts as the driver's order.
  let positionRegion: string | null = null;
  const stage = cancelStage(order.status);
  const byPosition = places === null && isNoLamkotOrder(order) && ((closedShop && (input.place_count ?? 1) < 2) || (reason.code === 'CUSTOMER_CHANGED_MIND' && (by.type === 'DRIVER' || by.type === 'CUSTOMER')));
  if (byPosition && (closedShop || stage !== 'FREE')) {
    const origin = originRegionOf(order);
    if (stage === 'TRANSIT' && by.type === 'DRIVER' && !closedShop && !input.position_region) throw new AppError(400, 'VALIDATION_ERROR', 'Pilih region posisi terakhir driver.', [{ field: 'position_region', code: 'too_small' }]);
    const driverRegion = by.type === 'DRIVER' ? input.position_region : undefined;
    const picked = stage === 'TRANSIT' || closedShop ? (driverRegion ?? origin) : origin;
    if (picked && picked !== 'LAMKOT' && !(await isPositionRegion(tx, order, picked))) throw new AppError(422, 'REGION_NOT_PRICED', 'Region tidak memiliki tarif NO LAMKOT.', [{ field: 'position_region', code: 'invalid_enum_value' }]);
    positionRegion = picked === 'LAMKOT' ? null : picked;
    // N13 (audit 21 Nov): the region a driver names is not verified against GPS, so a doubtful one is only marked "Dicurigai" (never blocked, Cak Ed's rule).
    if (by.type === 'DRIVER' && stage === 'TRANSIT' && positionRegion && positionRegion !== origin && order.assignedDriverId) {
      const [ping] = await tx.select({ lat: driverLocations.latitude, lng: driverLocations.longitude, at: driverLocations.recordedAt }).from(driverLocations).where(eq(driverLocations.driverId, order.assignedDriverId));
      const branchId = (order.pickupSnapshot as { merchant_branch_id?: string } | null)?.merchant_branch_id;
      const [branch] = branchId ? await tx.select({ lat: merchantBranches.latitude, lng: merchantBranches.longitude }).from(merchantBranches).where(eq(merchantBranches.id, branchId)) : [];
      const stale = !ping || Date.now() - new Date(ping.at).getTime() > 20 * 60_000;
      const nearPickup = !stale && branch?.lat && branch.lng ? distanceMeters({ lat: Number(ping!.lat), lng: Number(ping!.lng) }, { lat: Number(branch.lat), lng: Number(branch.lng) }) : null;
      if (stale || (nearPickup !== null && nearPickup < 1_500)) await raiseFraudFlag(tx, { kind: 'CANCEL_REGION_MISMATCH', requestId, actorId: by.actorId, entityType: 'order', entityId: order.id, driverId: order.assignedDriverId, details: { order_code: order.orderCode, declared_region: positionRegion, origin_region: origin, reason: stale ? 'GPS_MISSING_OR_STALE' : 'NEAR_PICKUP', distance_to_pickup_m: nearPickup } });
    }
    const billed = await positionFee(tx, order, positionRegion);
    if (billed > 0) { fee = billed; places = 1; } else fee = 0;
  }
  const closedCommission = places !== null ? Math.round(fee * Number(order.commissionPercent) / 100) : null;
  const now = new Date();
  const [updated] = await tx.update(orders).set({ status: 'CANCELLED', stateVersion: order.stateVersion + 1, cancelledAt: now, updatedAt: now, cancellationReasonCode: reason.code, cancellationNote: input.note ?? null, cancelledByType: by.type, cancellationFeeAmount: fee, ...(places !== null ? { closedShopPlaceCount: places, commissionAmount: closedCommission! } : {}) }).where(eq(orders.id, order.id)).returning();
  emit('orders', [keys.order(order.id), keys.driver(order.assignedDriverId ?? ''), keys.staff]);
  await pushOrderProgress(tx, order, 'CANCELLED');
  const [invoice] = await tx.select().from(invoices).where(eq(invoices.orderId, order.id));
  if (invoice) {
    if (fee > 0) {
      await tx.delete(invoiceItems).where(eq(invoiceItems.invoiceId, invoice.id));
      await tx.insert(invoiceItems).values({ invoiceId: invoice.id, kind: 'CANCELLATION_FEE', label: 'Biaya pembatalan (' + reason.label + ')', amount: fee, sortOrder: 0 });
      await tx.update(invoices).set({ status: 'FINAL', totalAmount: fee, finalizedAt: now, updatedAt: now }).where(eq(invoices.id, invoice.id));
    } else await tx.update(invoices).set({ status: 'VOID', updatedAt: now }).where(eq(invoices.id, invoice.id));
  }
  await tx.update(orderAssignments).set({ status: 'ENDED', endedAt: now }).where(and(eq(orderAssignments.orderId, order.id), eq(orderAssignments.status, 'ACTIVE')));
  await tx.insert(orderEvents).values({ orderId: order.id, eventType: 'order.cancelled', fromStatus: order.status, toStatus: 'CANCELLED', actorType: by.type, actorId: by.actorId, source: by.type, occurredAt: now, metadata: { reason_code: reason.code, note: input.note ?? null, fee_amount: fee, ...(places !== null ? { place_count: places } : {}), ...(positionRegion ? { position_region: positionRegion, ...(input.position_lat !== undefined && input.position_lng !== undefined ? { position_lat: input.position_lat, position_lng: input.position_lng } : {}) } : {}) } });
  await writeAudit(tx, { correlationId: requestId, actorId: by.actorId, action: 'order.cancelled', entityType: 'order', entityId: order.id, before: { status: order.status }, after: { status: 'CANCELLED', reason_code: reason.code, cancellation_fee: fee, by: by.type } });
  await restoreRewardForOrder(tx, order.id, requestId, by.actorId);
  await closeDispatch(tx, order.id, now);
  if (by.type === 'DRIVER' && order.assignedDriverId) {
    const [recent] = await tx.select({ total: sql<number>`count(*)::int` }).from(orders).where(and(eq(orders.assignedDriverId, order.assignedDriverId), eq(orders.status, 'CANCELLED'), eq(orders.cancelledByType, 'DRIVER'), gte(orders.cancelledAt, new Date(now.getTime() - 7 * 86_400_000))));
    // Flagged at every 5th cancellation in 7 days, so a driver who keeps cancelling is noted again instead of once.
    if ((recent?.total ?? 0) >= REPEATED_CANCEL_THRESHOLD && (recent?.total ?? 0) % REPEATED_CANCEL_THRESHOLD === 0) await raiseFraudFlag(tx, { kind: 'REPEATED_CANCELLATIONS', requestId, actorId: by.actorId, entityType: 'driver', entityId: order.assignedDriverId, driverId: order.assignedDriverId, details: { cancelled_by_driver_7_days: recent!.total, last_order_id: order.id } });
  }
  if (places !== null) {
    // The ongkir is billed to the customer, the commission is taken from the driver now, and the trip counts toward reward/denda.
    await tx.update(payments).set({ amount: fee, ...(order.paymentMethod === 'CASH_COD' ? { status: 'VERIFIED' } : {}), updatedAt: now }).where(eq(payments.orderId, order.id));
    if (order.paymentMethod === 'CASH_COD') await tx.update(orders).set({ paymentStatus: 'VERIFIED' }).where(eq(orders.id, order.id));
    if (order.assignedDriverId && closedCommission! > 0) await postEntry(tx, { driverId: order.assignedDriverId, type: 'ORDER_COMMISSION', amount: -closedCommission!, businessDate: businessDate(now), orderId: order.id, description: 'Komisi order ' + order.orderCode + ' (batal, toko tutup)', createdBy: by.actorId, metadata: { commission_percent: Number(order.commissionPercent), role: 'MAIN', closed_shop_places: places } });
  }
  if (order.assignedDriverId) await syncDriverState(tx, order.assignedDriverId);
  if (order.boncenganDriverId) await syncDriverState(tx, order.boncenganDriverId);
  return updated!;
}

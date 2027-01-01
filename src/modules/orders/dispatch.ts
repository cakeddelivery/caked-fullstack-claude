// Dispatch (Cak Ed, 12 Nov 2026): an order that waits for a driver is offered to the STAY queue, one driver at a time.
// Off by default; with the switch off nothing here runs and orders wait for Ops Admin exactly as before.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Principal } from '../auth/service.js';
import { authorize } from '../rbac/policy.js';
import { and, asc, eq, gt, inArray, isNotNull, isNull, lte, notInArray, sql } from 'drizzle-orm';
import type { Database, Transaction } from '../../db/client.js';
import { appSettings, driverLocations, drivers, merchantBranches, orderOffers, orders, pushSubscriptions, serviceTypes, users } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import { AppError } from '../../shared/errors.js';
import { distanceMeters } from '../../shared/geo.js';
import { businessDate } from '../../shared/time.js';
import { assertGpsOn } from '../drivers/operations.js';
import { GACOR_BIG_FEE, GACOR_MIN_RATING } from '../drivers/gacor.js';
import { RATING_OFFICIAL_MIN } from '../ratings/quality.js';
import { OPERATIONAL_DRIVER_STATUSES } from '../drivers/status.js';
import { eligibleDrivers, REQUEST_OFFER_SECONDS } from './driver-request.js';
import { enqueueMessage } from '../notifications/outbox.js';
import { renderMessage } from '../notifications/templates.js';
import { businessName, driverBase, idr, queueAdminNotice } from '../notifications/triggers.js';
import { emit, keys } from '../realtime/hub.js';

type Store = Database | Transaction;
type OrderRow = typeof orders.$inferSelect;

export const DISPATCH_SETTINGS_KEY = 'order_dispatch';
export type DispatchSettings = { enabled: boolean; offer_seconds: number; max_drivers: number };
export const DEFAULT_DISPATCH_SETTINGS: DispatchSettings = { enabled: false, offer_seconds: 30, max_drivers: 3 };
/** Declining or ignoring this many offers in a row (same day) sends the driver to the end of the STAY queue. */
export const OFFER_MISS_LIMIT = 2;
/** A driver is reachable when push is active on a device, or the app reported a position this recently (it is open). */
export const REACHABLE_LOCATION_MS = 5 * 60_000;
/** A scheduled order is offered only this close to its jadwal jemput. */
export const SCHEDULED_DISPATCH_BEFORE_MS = 45 * 60_000;
/** The push travels through the outbox (polled every 5 seconds); the driver still gets the full offer time. */
const DELIVERY_GRACE_MS = 5_000;

export async function dispatchSettings(store: Store): Promise<DispatchSettings> {
  const [row] = await store.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, DISPATCH_SETTINGS_KEY));
  const value = (row?.value ?? {}) as Partial<DispatchSettings>;
  const whole = (input: unknown, min: number, max: number, fallback: number) => typeof input === 'number' && Number.isInteger(input) && input >= min && input <= max ? input : fallback;
  return { enabled: value.enabled === true, offer_seconds: whole(value.offer_seconds, 15, 120, DEFAULT_DISPATCH_SETTINGS.offer_seconds), max_drivers: whole(value.max_drivers, 1, 10, DEFAULT_DISPATCH_SETTINGS.max_drivers) };
}

const pickupOf = (order: OrderRow) => (order.pickupSnapshot ?? {}) as { address?: string; region_name?: string | null; outlet_name?: string; merchant_name?: string; merchant_branch_id?: string; purchase_amount?: number; notes?: string | null };
const destinationOf = (order: OrderRow) => (order.destinationSnapshot ?? {}) as { address?: string; region_name?: string | null; notes?: string | null; quantity?: number };

/** Called right after an order is created at WAITING_ADMIN. Does nothing when the switch is off. */
export async function startDispatch(tx: Transaction, order: OrderRow, now = new Date()): Promise<void> {
  // A driver the customer picked gets the offer first, whether or not automatic dispatch is on (Cak Ed, 13 Nov 2026).
  if (order.requestedDriverId && order.status === 'WAITING_ADMIN' && !order.assignedDriverId && await offerRequested(tx, order, now)) return;
  const settings = await dispatchSettings(tx);
  // Panel Order (Cak Ed, 30 Des 2026): an admin who explicitly chose "Lelang Gacor dulu" for this order starts the
  // auction even while the global switch is off; the choice is recorded on the order, so re-offers keep Gacor first.
  const auction = order.assignmentMode === 'AUCTION_GACOR';
  if ((!settings.enabled && !auction) || order.status !== 'WAITING_ADMIN' || order.assignedDriverId) return;
  if (order.scheduledPickupAt && order.scheduledPickupAt.getTime() - now.getTime() > SCHEDULED_DISPATCH_BEFORE_MS) {
    await tx.update(orders).set({ dispatchState: 'SCHEDULED' }).where(eq(orders.id, order.id));
    return;
  }
  await tx.update(orders).set({ dispatchState: 'SEARCHING', dispatchStartedAt: now }).where(eq(orders.id, order.id));
  await offerNext(tx, { ...order, dispatchState: 'SEARCHING' }, settings, now);
}

/** The driver the customer picked, even one still on the road. Returns false when that driver can no longer take it, and the usual dispatch takes over. */
async function offerRequested(tx: Transaction, order: OrderRow, now: Date): Promise<boolean> {
  const driver = (await eligibleDrivers(tx, order.areaId, order.commissionAmount)).find((row) => row.id === order.requestedDriverId);
  if (!driver || (order.requestedGender && driver.gender !== order.requestedGender)) return false;
  await tx.update(orders).set({ dispatchState: 'SEARCHING', dispatchStartedAt: now }).where(eq(orders.id, order.id));
  const expiresAt = new Date(now.getTime() + REQUEST_OFFER_SECONDS * 1000 + DELIVERY_GRACE_MS);
  const [offer] = await tx.insert(orderOffers).values({ orderId: order.id, driverId: driver.id, offeredAt: now, expiresAt, tier: 'REQUEST' }).returning({ id: orderOffers.id });
  await notifyOffer(tx, order, { id: driver.id, userId: driver.userId }, offer!.id, true);
  emit('orders', [keys.driver(driver.id), keys.order(order.id), keys.staff]);
  return true;
}

type Tier = 'GACOR' | 'STAY' | 'RATING';
/** Order of the rounds: Gacor drivers first, then the STAY queue, then (nobody waiting in the queue) drivers rated 4.5 or more. */
const TIERS: readonly Tier[] = ['GACOR', 'STAY', 'RATING'];
/** Service codes counted as light work for Gacor drivers (Owner, 13 Nov 2026: Ojek and Ed Send; Food has no queue data yet). */
const LIGHT_SERVICE_CODES = ['ED_BIKE', 'ED_SEND'];

/** An order goes to Gacor drivers first when its ongkir is above Rp50.000, or when it is light work (Ojek, Ed Send). */
async function gacorEligible(tx: Transaction, order: OrderRow): Promise<boolean> {
  if (order.deliveryFeeAmount > GACOR_BIG_FEE) return true;
  const [service] = await tx.select({ code: serviceTypes.code }).from(serviceTypes).where(eq(serviceTypes.id, order.serviceTypeId));
  return Boolean(service && LIGHT_SERVICE_CODES.includes(service.code));
}

async function pickCandidate(tx: Transaction, order: OrderRow, tier: Tier, tried: string[], now: Date): Promise<{ id: string; userId: string } | undefined> {
  const busy = tx.select({ id: orderOffers.driverId }).from(orderOffers).where(eq(orderOffers.status, 'PENDING'));
  const reachable = sql`(exists (select 1 from ${pushSubscriptions} where ${pushSubscriptions.ownerType} = 'USER' and ${pushSubscriptions.ownerId} = ${drivers.userId} and ${pushSubscriptions.revokedAt} is null)
    or exists (select 1 from ${driverLocations} where ${driverLocations.driverId} = ${drivers.id} and ${driverLocations.recordedAt} > ${new Date(now.getTime() - REACHABLE_LOCATION_MS).toISOString()}::timestamptz))`;
  // Rating round (Cak Ed, 16 Nov 2026): only drivers with at least 30 counted ratings (not "Baru") whose smoothed rating is 4,5 or more, and not a driver in Training; the best quality score first.
  const rated = sql`${drivers.status} = 'ACTIVE' and coalesce((${drivers.ratingSummary}->>'count')::int, 0) >= ${RATING_OFFICIAL_MIN} and coalesce((${drivers.ratingSummary}->>'average')::numeric, 0) >= ${GACOR_MIN_RATING}`;
  const tierFilter = tier === 'GACOR' ? isNotNull(drivers.gacorSince) : tier === 'STAY' ? eq(drivers.currentOperationalState, 'STAY') : rated;
  // Gacor: the ones with the fewest running orders first (they may be on the road already); rating round: a driver with exactly one order first, then the better rated.
  const order_by = tier === 'GACOR' ? [asc(drivers.currentActiveOrderCount), asc(drivers.staySince), asc(drivers.id)]
    : tier === 'STAY' ? [asc(drivers.staySince), asc(drivers.id)]
      : [sql`(${drivers.currentActiveOrderCount} = 1) desc`, sql`coalesce(${drivers.qualityScore}, 0) desc`, sql`coalesce((${drivers.ratingSummary}->>'average')::numeric, 0) desc`, asc(drivers.currentActiveOrderCount), asc(drivers.id)];
  const [next] = await tx.select({ id: drivers.id, userId: drivers.userId }).from(drivers).where(and(
    eq(drivers.areaId, order.areaId), order.requestedGender ? eq(drivers.gender, order.requestedGender) : undefined, eq(drivers.bidStatus, 'ON_BID'), isNull(drivers.gpsOffAt), eq(drivers.verificationStatus, 'VERIFIED'), isNull(drivers.deletedAt), tierFilter,
    inArray(drivers.status, [...OPERATIONAL_DRIVER_STATUSES]), sql`${drivers.balanceAmount} >= ${order.commissionAmount}`,
    tried.length ? notInArray(drivers.id, tried) : undefined, notInArray(drivers.id, busy), reachable,
  )).orderBy(...order_by).limit(1).for('update', { skipLocked: true });
  return next;
}

/** Offers the order to the next reachable driver: Gacor drivers first, then the STAY queue, then drivers rated 4.5 or more; hands it to Ops Admin when nobody is left. */
export async function offerNext(tx: Transaction, order: OrderRow, settings: DispatchSettings, now = new Date()): Promise<'OFFERED' | 'NEEDS_ADMIN'> {
  const tried = await tx.select({ driverId: orderOffers.driverId, tier: orderOffers.tier }).from(orderOffers).where(eq(orderOffers.orderId, order.id));
  const triedIds = tried.map((row) => row.driverId);
  const gacorOk = order.assignmentMode === 'AUCTION_GACOR' || await gacorEligible(tx, order);
  for (const tier of TIERS) {
    if (tier === 'GACOR' && !gacorOk) continue;
    if (tried.filter((row) => row.tier === tier).length >= settings.max_drivers) continue;
    const next = await pickCandidate(tx, order, tier, triedIds, now);
    if (!next) continue;
    const expiresAt = new Date(now.getTime() + settings.offer_seconds * 1000 + DELIVERY_GRACE_MS);
    const [offer] = await tx.insert(orderOffers).values({ orderId: order.id, driverId: next.id, offeredAt: now, expiresAt, tier }).returning({ id: orderOffers.id });
    await notifyOffer(tx, order, next, offer!.id);
    emit('orders', [keys.driver(next.id), keys.order(order.id), keys.staff]);
    return 'OFFERED';
  }
  await tx.update(orders).set({ dispatchState: 'NEEDS_ADMIN' }).where(eq(orders.id, order.id));
  const pickup = pickupOf(order);
  await queueAdminNotice(tx, { permission: 'orders.correct', template: 'ADMIN_ORDER_NEEDS_DRIVER', path: '/order/' + order.id, pushTitle: 'Order Belum Dapat Driver', pushBody: 'Order ' + order.orderCode + ' belum diambil driver. Mohon tugaskan.',
    values: { kode_order: order.orderCode, alamat: (pickup.address ?? '-').slice(0, 80), jumlah: String(tried.length) }, dedupeKey: 'dispatch-admin:' + order.id, entityType: 'order', entityId: order.id });
  emit('orders', [keys.staff, keys.order(order.id)]);
  return 'NEEDS_ADMIN';
}

async function notifyOffer(tx: Transaction, order: OrderRow, driver: { id: string; userId: string }, offerId: string, requested = false): Promise<void> {
  const [user] = await tx.select({ phone: users.whatsappNumber, name: users.displayName }).from(users).where(eq(users.id, driver.userId));
  if (!user) return;
  const link = driverBase() + '/#/penawaran';
  const [push] = await tx.select({ id: pushSubscriptions.id }).from(pushSubscriptions).where(and(eq(pushSubscriptions.ownerType, 'USER'), eq(pushSubscriptions.ownerId, driver.userId), isNull(pushSubscriptions.revokedAt))).limit(1);
  const base = { kind: 'DRIVER_ORDER_OFFER', entityType: 'order', entityId: order.id, dedupeKey: 'offer:' + offerId, ttlHours: 1 };
  const pickup = pickupOf(order);
  const line = (pickup.outlet_name ?? pickup.merchant_name ?? pickup.address ?? '-').slice(0, 60) + ' ke ' + (destinationOf(order).address ?? '-').slice(0, 60);
  if (push) {
    await enqueueMessage(tx, { ...base, channel: 'PUSH', recipient: 'user:' + driver.userId, body: JSON.stringify({ title: (requested ? 'Pelanggan Memilih Anda! Ongkir ' : 'Order Masuk! Ongkir ') + idr(order.deliveryFeeAmount), body: line + '. Ketuk untuk membuka penawaran.', url: link, tag: 'offer', urgent: true }) });
  } else {
    await enqueueMessage(tx, { ...base, channel: 'WHATSAPP', recipient: user.phone, body: await renderMessage(tx, 'DRIVER_ORDER_OFFER', { nama: user.name, kode_order: order.orderCode, rute: line, ongkir: idr(order.deliveryFeeAmount), link, usaha: await businessName(tx) }) });
  }
}

/** A decline or a timeout. The second one in a row on the same day moves the driver to the end of the STAY queue. */
async function recordMiss(tx: Transaction, driverId: string, now: Date): Promise<{ miss_count: number; moved_to_back: boolean }> {
  const [driver] = await tx.select().from(drivers).where(eq(drivers.id, driverId)).for('update');
  if (!driver) return { miss_count: 0, moved_to_back: false };
  // A Gacor driver may decline or ignore offers without any queue penalty (Owner, 13 Nov 2026).
  if (driver.gacorSince) return { miss_count: 0, moved_to_back: false };
  const today = businessDate(now);
  const count = (driver.offerMissDate === today ? driver.offerMissCount : 0) + 1;
  if (count < OFFER_MISS_LIMIT) {
    await tx.update(drivers).set({ offerMissCount: count, offerMissDate: today }).where(eq(drivers.id, driverId));
    return { miss_count: count, moved_to_back: false };
  }
  await tx.update(drivers).set({ offerMissCount: 0, offerMissDate: today, ...(driver.currentOperationalState === 'STAY' ? { staySince: now } : {}) }).where(eq(drivers.id, driverId));
  await writeAudit(tx, { correlationId: 'dispatch-' + driverId, actorId: null, action: 'driver.queue_moved_back', entityType: 'driver', entityId: driverId, after: { reason: 'offer_missed', limit: OFFER_MISS_LIMIT } });
  emit('queue', [keys.driver(driverId), keys.area(driver.areaId), keys.staff]);
  return { miss_count: count, moved_to_back: true };
}

/** Ends whatever offer is still open on the order (it was cancelled, or assigned another way). */
export async function closeDispatch(tx: Transaction, orderId: string, now = new Date()): Promise<void> {
  const open = await tx.update(orderOffers).set({ status: 'CANCELLED', respondedAt: now }).where(and(eq(orderOffers.orderId, orderId), eq(orderOffers.status, 'PENDING'))).returning({ driverId: orderOffers.driverId });
  await tx.update(orders).set({ dispatchState: null }).where(and(eq(orders.id, orderId), sql`${orders.dispatchState} is not null`));
  if (open.length) emit('orders', open.map((row) => keys.driver(row.driverId)));
}

/** True while a driver is still deciding; Ops Admin waits for the answer instead of assigning over it. */
export async function hasLiveOffer(tx: Store, orderId: string, now = new Date()): Promise<boolean> {
  const [row] = await tx.select({ id: orderOffers.id }).from(orderOffers).where(and(eq(orderOffers.orderId, orderId), eq(orderOffers.status, 'PENDING'), gt(orderOffers.expiresAt, now)));
  return Boolean(row);
}

export type AssignFromOffer = (tx: Transaction, order: OrderRow, driverId: string, actorUserId: string, requestId: string) => Promise<void>;

export function createDispatchService(db: Database, assign: AssignFromOffer) {
  /** The offer the signed-in driver has to answer now, with everything needed to decide. */
  async function currentOffer(userId: string, now = new Date()) {
    const [row] = await db.select({ offer: orderOffers, order: orders, driver: drivers, service: serviceTypes.name, serviceCode: serviceTypes.code })
      .from(orderOffers).innerJoin(drivers, eq(drivers.id, orderOffers.driverId)).innerJoin(orders, eq(orders.id, orderOffers.orderId)).innerJoin(serviceTypes, eq(serviceTypes.id, orders.serviceTypeId))
      .where(and(eq(drivers.userId, userId), eq(orderOffers.status, 'PENDING'), gt(orderOffers.expiresAt, now)));
    if (!row) return null;
    const { offer, order, driver } = row;
    const pickup = pickupOf(order);
    const destination = destinationOf(order);
    let distance: number | null = null;
    if (pickup.merchant_branch_id) {
      const [branch] = await db.select({ lat: merchantBranches.latitude, lng: merchantBranches.longitude }).from(merchantBranches).where(eq(merchantBranches.id, pickup.merchant_branch_id));
      const [place] = await db.select({ lat: driverLocations.latitude, lng: driverLocations.longitude }).from(driverLocations).where(eq(driverLocations.driverId, driver.id));
      if (branch?.lat && branch.lng && place) distance = distanceMeters({ lat: Number(place.lat), lng: Number(place.lng) }, { lat: Number(branch.lat), lng: Number(branch.lng) });
    }
    const today = businessDate(now);
    return {
      id: offer.id, tier: offer.tier, order_id: order.id, order_code: order.orderCode, service_name: row.service, service_code: row.serviceCode,
      outlet_name: pickup.outlet_name ?? pickup.merchant_name ?? null, pickup_address: pickup.address ?? null, pickup_region: pickup.region_name ?? null, pickup_notes: pickup.notes ?? null,
      destination_address: destination.address ?? null, destination_region: destination.region_name ?? null, destination_notes: destination.notes ?? null,
      delivery_fee: order.deliveryFeeAmount, commission_amount: order.commissionAmount, net_income: order.deliveryFeeAmount - order.commissionAmount,
      payment_method: order.paymentMethod, purchase_amount: order.subtotalAmount || pickup.purchase_amount || 0, total_amount: order.totalAmount,
      item_description: order.itemDescription, notes: order.notes, scheduled_pickup_at: order.scheduledPickupAt?.toISOString() ?? null, distance_to_pickup_m: distance,
      // The screen counts down to the promised time; the few seconds of delivery grace stay on the server side.
      expires_at: new Date(offer.expiresAt.getTime() - DELIVERY_GRACE_MS).toISOString(), seconds_left: Math.max(0, Math.round((offer.expiresAt.getTime() - DELIVERY_GRACE_MS - now.getTime()) / 1000)),
      miss_count: driver.offerMissDate === today ? driver.offerMissCount : 0, miss_limit: OFFER_MISS_LIMIT, requested_by_customer: offer.tier === 'REQUEST',
    };
  }

  async function respond(userId: string, offerId: string, action: 'ACCEPT' | 'DECLINE', requestId: string, now = new Date()) {
    return db.transaction(async (tx) => {
      const [offer] = await tx.select().from(orderOffers).where(eq(orderOffers.id, offerId)).for('update');
      const [driver] = offer ? await tx.select({ id: drivers.id, userId: drivers.userId, gpsOffAt: drivers.gpsOffAt }).from(drivers).where(eq(drivers.id, offer.driverId)) : [];
      if (!offer || !driver || driver.userId !== userId) throw new AppError(404, 'NOT_FOUND', 'Penawaran tidak ditemukan.');
      if (offer.status !== 'PENDING' || offer.expiresAt <= now) throw new AppError(422, 'OFFER_EXPIRED', 'Penawaran ini sudah berakhir.');
      const [order] = await tx.select().from(orders).where(eq(orders.id, offer.orderId)).for('update');
      if (!order || order.status !== 'WAITING_ADMIN' || order.assignedDriverId) throw new AppError(422, 'OFFER_EXPIRED', 'Order ini sudah tidak tersedia.');
      if (action === 'ACCEPT') {
        assertGpsOn(driver);
        await tx.update(orderOffers).set({ status: 'ACCEPTED', respondedAt: now }).where(eq(orderOffers.id, offer.id));
        await tx.update(orders).set({ dispatchState: null }).where(eq(orders.id, order.id));
        await tx.update(drivers).set({ offerMissCount: 0 }).where(eq(drivers.id, driver.id));
        await assign(tx, { ...order, dispatchState: null }, driver.id, userId, requestId);
        return { status: 'ACCEPTED' as const, order_id: order.id, miss_count: 0, moved_to_back: false };
      }
      await tx.update(orderOffers).set({ status: 'DECLINED', respondedAt: now }).where(eq(orderOffers.id, offer.id));
      // Turning down a driver-of-choice request carries no queue penalty, like a Gacor driver; it only moves the order on.
      const miss = offer.tier === 'REQUEST' ? { miss_count: 0, moved_to_back: false } : await recordMiss(tx, driver.id, now);
      const config = await dispatchSettings(tx);
      if (config.enabled || order.assignmentMode === 'AUCTION_GACOR') await offerNext(tx, order, config, now);
      else await tx.update(orders).set({ dispatchState: null }).where(eq(orders.id, order.id));
      return { status: 'DECLINED' as const, order_id: order.id, ...miss };
    });
  }

  /** Runs every few seconds: closes offers nobody answered and moves on; wakes scheduled orders; stops everything when the switch goes off. */
  async function tick(now = new Date()): Promise<{ expired: number; started: number }> {
    const settings = await dispatchSettings(db);
    let expired = 0;
    let started = 0;
    const due = await db.select({ id: orderOffers.id }).from(orderOffers).where(and(eq(orderOffers.status, 'PENDING'), lte(orderOffers.expiresAt, now)));
    for (const row of due) {
      await db.transaction(async (tx) => {
        const [offer] = await tx.select().from(orderOffers).where(and(eq(orderOffers.id, row.id), eq(orderOffers.status, 'PENDING'))).for('update', { skipLocked: true });
        if (!offer) return;
        await tx.update(orderOffers).set({ status: 'EXPIRED', respondedAt: now }).where(eq(orderOffers.id, offer.id));
        if (offer.tier !== 'REQUEST') await recordMiss(tx, offer.driverId, now);
        emit('orders', [keys.driver(offer.driverId)]);
        const [order] = await tx.select().from(orders).where(eq(orders.id, offer.orderId)).for('update');
        if (order && order.status === 'WAITING_ADMIN' && !order.assignedDriverId && order.dispatchState === 'SEARCHING') {
          if (settings.enabled || order.assignmentMode === 'AUCTION_GACOR') await offerNext(tx, order, settings, now);
          else await tx.update(orders).set({ dispatchState: null }).where(eq(orders.id, order.id));
        }
        expired += 1;
      });
    }
    // SEARCHING with no open offer happens after a restart between two offers; SCHEDULED wakes up close to its jadwal jemput.
    // With the global switch off only explicit Panel auctions keep moving.
    const waiting = await db.select({ id: orders.id }).from(orders).where(and(eq(orders.status, 'WAITING_ADMIN'), isNull(orders.assignedDriverId), isNull(orders.deletedAt),
      settings.enabled ? undefined : eq(orders.assignmentMode, 'AUCTION_GACOR'),
      sql`(${orders.dispatchState} = 'SEARCHING' and not exists (select 1 from ${orderOffers} where ${orderOffers.orderId} = ${orders.id} and ${orderOffers.status} = 'PENDING'))
        or (${orders.dispatchState} = 'SCHEDULED' and ${orders.scheduledPickupAt} <= ${new Date(now.getTime() + SCHEDULED_DISPATCH_BEFORE_MS).toISOString()}::timestamptz)`));
    for (const row of waiting) {
      await db.transaction(async (tx) => {
        const [order] = await tx.select().from(orders).where(eq(orders.id, row.id)).for('update', { skipLocked: true });
        if (!order || order.status !== 'WAITING_ADMIN' || order.assignedDriverId) return;
        if (order.dispatchState === 'SCHEDULED') await tx.update(orders).set({ dispatchState: 'SEARCHING', dispatchStartedAt: now }).where(eq(orders.id, order.id));
        else if (order.dispatchState !== 'SEARCHING' || await hasLiveOffer(tx, order.id, now)) return;
        await offerNext(tx, order, settings, now);
        started += 1;
      });
    }
    return { expired, started };
  }

  /** Orders the STAY queue did not take, each with the drivers Ops Admin can pick: the STAY queue first, otherwise drivers already on the road. */
  async function pendingForAdmin(now = new Date()) {
    const waiting = await db.select({ order: orders, service: serviceTypes.name }).from(orders).innerJoin(serviceTypes, eq(serviceTypes.id, orders.serviceTypeId))
      .where(and(eq(orders.status, 'WAITING_ADMIN'), isNull(orders.assignedDriverId), isNull(orders.deletedAt), eq(orders.dispatchState, 'NEEDS_ADMIN'))).orderBy(asc(orders.createdAt)).limit(20);
    if (!waiting.length) return { items: [] };
    const areaIds = [...new Set(waiting.map((row) => row.order.areaId))];
    const pool = await db.select({ id: drivers.id, code: drivers.driverCode, username: drivers.username, name: users.displayName, areaId: drivers.areaId, state: drivers.currentOperationalState, staySince: drivers.staySince, gacorSince: drivers.gacorSince, gpsOffAt: drivers.gpsOffAt, gender: drivers.gender,
      active: drivers.currentActiveOrderCount, balance: drivers.balanceAmount, lat: driverLocations.latitude, lng: driverLocations.longitude })
      .from(drivers).innerJoin(users, eq(users.id, drivers.userId)).leftJoin(driverLocations, eq(driverLocations.driverId, drivers.id))
      .where(and(inArray(drivers.areaId, areaIds), eq(drivers.bidStatus, 'ON_BID'), eq(drivers.verificationStatus, 'VERIFIED'), inArray(drivers.status, [...OPERATIONAL_DRIVER_STATUSES])));
    const busyIds = pool.filter((row) => row.state !== 'STAY').map((row) => row.id);
    const running = busyIds.length ? await db.select({ driverId: orders.assignedDriverId, pickup: orders.pickupSnapshot, destination: orders.destinationSnapshot }).from(orders)
      .where(and(inArray(orders.assignedDriverId, busyIds), notInArray(orders.status, ['COMPLETED', 'CANCELLED', 'FAILED', 'WAITING_ADMIN']), isNull(orders.deletedAt))) : [];
    const same = (a?: string | null, b?: string | null) => Boolean(a && b && a.trim().toLowerCase() === b.trim().toLowerCase());
    const items = [];
    for (const { order, service } of waiting) {
      const pickup = pickupOf(order);
      const destination = destinationOf(order);
      let branchPoint: { lat: number; lng: number } | null = null;
      if (pickup.merchant_branch_id) {
        const [branch] = await db.select({ lat: merchantBranches.latitude, lng: merchantBranches.longitude }).from(merchantBranches).where(eq(merchantBranches.id, pickup.merchant_branch_id));
        if (branch?.lat && branch.lng) branchPoint = { lat: Number(branch.lat), lng: Number(branch.lng) };
      }
      const inArea = pool.filter((row) => row.areaId === order.areaId && (!order.requestedGender || row.gender === order.requestedGender));
      const view = (row: typeof pool[number]) => ({ id: row.id, is_gacor: row.gacorSince !== null, gps_off: row.gpsOffAt !== null, driver_code: row.code, name: row.username ?? row.name, active_orders: row.active, enough_balance: row.balance >= order.commissionAmount,
        distance_m: branchPoint && row.lat && row.lng ? distanceMeters({ lat: Number(row.lat), lng: Number(row.lng) }, branchPoint) : null });
      const stay = inArea.filter((row) => row.state === 'STAY').sort((a, b) => (a.staySince?.getTime() ?? Infinity) - (b.staySince?.getTime() ?? Infinity) || a.code.localeCompare(b.code))
        .map((row, index) => ({ ...view(row), queue_position: index + 1, stay_minutes: row.staySince ? Math.max(0, Math.round((now.getTime() - row.staySince.getTime()) / 60_000)) : null }));
      const rank = { SAMA: 0, SEJALAN: 1, TERDEKAT: 2 } as const;
      // ON BID drivers who are on the road are always offered, also when the STAY queue has drivers (Cak Ed, 16 Nov 2026).
      const recommended = inArea.filter((row) => row.state !== 'STAY').map((row) => {
        const own = running.filter((item) => item.driverId === row.id).map((item) => ({ pickup: (item.pickup ?? {}) as { address?: string; region_name?: string | null }, destination: (item.destination ?? {}) as { address?: string; region_name?: string | null } }));
        const sameAddress = own.some((item) => same(item.destination.address, destination.address) || same(item.pickup.address, pickup.address) || same(item.destination.address, pickup.address));
        const sameRegion = own.some((item) => same(item.destination.region_name, destination.region_name) || same(item.destination.region_name, pickup.region_name) || same(item.pickup.region_name, pickup.region_name));
        const match: keyof typeof rank = sameAddress ? 'SAMA' : sameRegion ? 'SEJALAN' : 'TERDEKAT';
        return { ...view(row), match, match_label: match === 'SAMA' ? 'Alamat Sama' : match === 'SEJALAN' ? 'Sejalan' : 'Terdekat' };
      }).sort((a, b) => rank[a.match] - rank[b.match] || (a.distance_m ?? Infinity) - (b.distance_m ?? Infinity) || a.active_orders - b.active_orders).slice(0, 8);
      const offered = await db.select({ status: orderOffers.status }).from(orderOffers).where(eq(orderOffers.orderId, order.id));
      items.push({ order_id: order.id, order_code: order.orderCode, service_name: service, customer_name: order.customerNameSnapshot, outlet_name: pickup.outlet_name ?? pickup.merchant_name ?? null,
        pickup_address: pickup.address ?? null, pickup_region: pickup.region_name ?? null, destination_address: destination.address ?? null, destination_region: destination.region_name ?? null,
        delivery_fee: order.deliveryFeeAmount, total_amount: order.totalAmount, payment_method: order.paymentMethod, created_at: order.createdAt.toISOString(), requested_gender: order.requestedGender,
        offered_count: offered.length, declined_count: offered.filter((row) => row.status === 'DECLINED').length, ignored_count: offered.filter((row) => row.status === 'EXPIRED').length, stay, recommended });
    }
    return { items };
  }

  return { currentOffer, respond, tick, pendingForAdmin };

}

const settingsSchema = z.object({ enabled: z.boolean(), offer_seconds: z.number().int().min(15).max(120), max_drivers: z.number().int().min(1).max(10) }).strict();
const offerId = (params: unknown): string => z.object({ offer_id: z.string().uuid() }).parse(params).offer_id;

export function registerDispatchRoutes(app: FastifyInstance, db: Database, service: ReturnType<typeof createDispatchService>, authenticate: (request: FastifyRequest) => Promise<Principal>): void {
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  app.get('/api/v1/admin/settings/order-dispatch', async (request) => {
    const principal = await authenticate(request);
    await authorize(db, principal.userId, principal.sessionId, 'masterdata.manage');
    return envelope(request, { ...(await dispatchSettings(db)), miss_limit: OFFER_MISS_LIMIT });
  });
  app.put('/api/v1/admin/settings/order-dispatch', async (request) => {
    const principal = await authenticate(request);
    const actor = await authorize(db, principal.userId, principal.sessionId, 'masterdata.manage', true);
    const input = settingsSchema.parse(request.body);
    const before = await dispatchSettings(db);
    await db.transaction(async (tx) => {
      await tx.insert(appSettings).values({ key: DISPATCH_SETTINGS_KEY, value: input, updatedBy: actor.user.id }).onConflictDoUpdate({ target: appSettings.key, set: { value: input, updatedBy: actor.user.id, updatedAt: new Date() } });
      await writeAudit(tx, { actorId: actor.user.id, action: 'ORDER_DISPATCH_SETTINGS_UPDATED', entityType: 'app_setting', entityId: null, correlationId: request.id, before, after: input, metadata: { setting_key: DISPATCH_SETTINGS_KEY } });
    });
    return envelope(request, { ...input, miss_limit: OFFER_MISS_LIMIT });
  });
  // The panel only needs to show whether the global switch is on; changing it stays masterdata.manage above.
  app.get('/api/v1/admin/orders/dispatch-status', async (request) => {
    const principal = await authenticate(request);
    await authorize(db, principal.userId, principal.sessionId, 'orders.correct');
    const settings = await dispatchSettings(db);
    return envelope(request, { enabled: settings.enabled, offer_seconds: settings.offer_seconds });
  });
  app.get('/api/v1/admin/dispatch/pending', async (request) => {
    const principal = await authenticate(request);
    await authorize(db, principal.userId, principal.sessionId, 'orders.correct');
    return envelope(request, await service.pendingForAdmin());
  });
  app.get('/api/v1/driver/offers/current', async (request) => {
    const principal = await authenticate(request);
    const actor = await authorize(db, principal.userId, principal.sessionId, 'orders.read.own');
    return envelope(request, { offer: await service.currentOffer(actor.user.id) });
  });
  app.post('/api/v1/driver/offers/:offer_id/accept', async (request) => {
    const principal = await authenticate(request);
    const actor = await authorize(db, principal.userId, principal.sessionId, 'orders.read.own');
    return envelope(request, await service.respond(actor.user.id, offerId(request.params), 'ACCEPT', request.id));
  });
  app.post('/api/v1/driver/offers/:offer_id/decline', async (request) => {
    const principal = await authenticate(request);
    const actor = await authorize(db, principal.userId, principal.sessionId, 'orders.read.own');
    return envelope(request, await service.respond(actor.user.id, offerId(request.params), 'DECLINE', request.id));
  });
}

export type DispatchService = ReturnType<typeof createDispatchService>;

/** The worker only expires and re-offers; it never assigns, so it needs no order service. */
export function startDispatchWorker(db: Database, log: { error: (message: string) => void }): () => void {
  const service = createDispatchService(db, async () => { throw new Error('The dispatch worker never assigns.'); });
  let busy = false;
  const timer = setInterval(() => {
    if (busy) return;
    busy = true;
    service.tick().catch((error: unknown) => log.error('Dispatch tick failed: ' + (error instanceof Error ? error.message : 'unknown'))).finally(() => { busy = false; });
  }, 3_000);
  timer.unref();
  return () => clearInterval(timer);
}

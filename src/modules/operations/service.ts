import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, asc, desc, eq, gte, ilike, inArray, isNull, lt, notInArray, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Config } from '../../config/env.js';
import type { Database } from '../../db/client.js';
import { areas, driverDocuments, driverLocations, drivers, driverStatusEvents, geofenceConfigs, orders, outlets, products, users } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import { businessDate } from '../../shared/time.js';
import { emit, keys } from '../realtime/hub.js';
import type { Principal } from '../auth/service.js';
import { requireOwnDriver } from '../drivers/access.js';
import { MAX_ACCURACY_M, syncDriverState } from '../drivers/operations.js';
import { dayRange } from '../finance/daily-close.js';
import { minOnBidBalance } from '../finance/min-balance.js';
import { authorize } from '../rbac/policy.js';
import { OPERATIONAL_DRIVER_STATUSES } from '../drivers/status.js';

const TERMINAL = ['COMPLETED', 'CANCELLED', 'FAILED'] as const;
/** A position older than this is shown as "belum diperbarui": the phone lost signal, the app was closed, or the driver went out of range. */
export const STALE_AFTER_SECONDS = 180;
const MIN_REPORT_GAP_MS = 8_000;
/** Staff screens showing the map are told a position changed at most this often, however many drivers report (300 drivers would otherwise flood every admin). */
const LOCATION_SIGNAL_GAP_MS = 4_000;
let lastLocationSignal = 0;
/** Active orders with no progress for this long are surfaced to the operations admin. */
export const SLOW_ORDER_MINUTES = 30;
/**
 * How long an active order may stay in one step before the operations admin should look at it (first proposal, minutes). The
 * existing 30-minute "slow order" list keeps its single threshold; this table adds a tighter, per-step view next to it. A step over
 * its limit is a warning; over twice its limit is urgent.
 */
export const STAGE_SLA_MINUTES: Record<string, number> = {
  WAITING_ADMIN: 10, WAITING_DRIVER: 10, ACCEPTED: 10, ASSIGNED: 10, GOING_TO_PICKUP: 30, ARRIVED_PICKUP: 20, PICKED_UP: 15, GOING_TO_CUSTOMER: 45, ARRIVED_CUSTOMER: 15,
};
const SLA_REASON: Record<string, string> = {
  WAITING_ADMIN: 'Belum ada driver', WAITING_DRIVER: 'Belum ada driver', ACCEPTED: 'Belum mulai jalan', ASSIGNED: 'Driver belum mulai menuju pickup', GOING_TO_PICKUP: 'Lama menuju pickup',
  ARRIVED_PICKUP: 'Lama menunggu di pickup', PICKED_UP: 'Belum berangkat ke tujuan', GOING_TO_CUSTOMER: 'Lama menuju tujuan', ARRIVED_CUSTOMER: 'Lama di lokasi tujuan',
};

export const locationSchema = z.object({
  latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180), accuracy_m: z.number().min(0).max(100_000).optional(),
}).strict();
/** Why the app says the phone's position cannot be read; kept in the audit trail only. */
export const locationOffSchema = z.object({ reason: z.enum(['DENIED', 'OFF', 'INACCURATE', 'TIMEOUT', 'UNSUPPORTED']) }).strict();
const liveQuery = z.object({ area_id: z.string().uuid().optional(), q: z.string().trim().max(80).optional() }).strict();
const like = (value: string) => '%' + value.replace(/[%_\\]/g, '') + '%';
const minutesSince = (from: Date, now: Date) => Math.max(0, Math.floor((now.getTime() - from.getTime()) / 60_000));

export function createOperationsService(db: Database, config?: Pick<Config, 'map'>) {
  const read = (principal: Principal) => authorize(db, principal.userId, principal.sessionId, 'operations.read');

  return {
    /**
     * A driver's app reports its position while ON BID or on BREAK. Only the latest position is kept, and it is erased at OFF BID.
     * The server, not the phone, decides whether a report is accepted.
     */
    async reportLocation(principal: Principal, input: z.infer<typeof locationSchema>, requestId: string) {
      const { driver } = await requireOwnDriver(db, principal, 'drivers.location.report.own');
      if (driver.bidStatus === 'OFF_BID') {
        await db.delete(driverLocations).where(eq(driverLocations.driverId, driver.id));
        return { accepted: false as const, reason: 'OFF_BID' as const };
      }
      if (input.accuracy_m !== undefined && input.accuracy_m > MAX_ACCURACY_M) return { accepted: false as const, reason: 'LOW_ACCURACY' as const };
      const now = new Date();
      const [previous] = await db.select({ recordedAt: driverLocations.recordedAt }).from(driverLocations).where(eq(driverLocations.driverId, driver.id));
      // The report that switches a driver's GPS back on is never "too soon": new orders stay locked until it is accepted.
      if (!driver.gpsOffAt && previous && now.getTime() - previous.recordedAt.getTime() < MIN_REPORT_GAP_MS) return { accepted: false as const, reason: 'TOO_FREQUENT' as const };
      const values = { latitude: input.latitude.toFixed(6), longitude: input.longitude.toFixed(6), accuracyM: input.accuracy_m === undefined ? null : Math.round(input.accuracy_m), recordedAt: now };
      await db.transaction(async (tx) => {
        await tx.insert(driverLocations).values({ driverId: driver.id, ...values }).onConflictDoUpdate({ target: driverLocations.driverId, set: values });
        if (driver.gpsOffAt) {
          await tx.update(drivers).set({ gpsOffAt: null }).where(eq(drivers.id, driver.id));
          await writeAudit(tx, { correlationId: requestId, actorId: principal.userId, action: 'driver.gps_on', entityType: 'driver', entityId: driver.id, before: { gps_off_at: driver.gpsOffAt }, after: { gps_off_at: null } });
        }
        // Leaving or re-entering the area geofence flips an idle ON BID driver between ON PROGRESS and STAY (the queue).
        if (driver.bidStatus === 'ON_BID') await syncDriverState(tx, driver.id);
      });
      if (now.getTime() - lastLocationSignal >= LOCATION_SIGNAL_GAP_MS) { lastLocationSignal = now.getTime(); emit('location', [keys.staff]); }
      return { accepted: true as const, recorded_at: now };
    },

    /**
     * The driver's app found the phone's GPS off while ON BID (Cak Ed, 22 Des 2026). New orders stop reaching the driver until a position is accepted again;
     * the status, the queue place and the running orders stay as they are.
     */
    async reportGpsOff(principal: Principal, reason: string, requestId: string) {
      const { driver } = await requireOwnDriver(db, principal, 'drivers.location.report.own');
      if (driver.bidStatus === 'OFF_BID') return { gps_off: false as const, since: null };
      if (driver.gpsOffAt) return { gps_off: true as const, since: driver.gpsOffAt };
      const now = new Date();
      await db.transaction(async (tx) => {
        await tx.update(drivers).set({ gpsOffAt: now }).where(and(eq(drivers.id, driver.id), isNull(drivers.gpsOffAt)));
        await writeAudit(tx, { correlationId: requestId, actorId: principal.userId, action: 'driver.gps_off', entityType: 'driver', entityId: driver.id, before: { gps_off_at: null }, after: { gps_off_at: now, reason } });
      });
      emit('location', [keys.staff]);
      return { gps_off: true as const, since: now };
    },

    /** Live picture for the operations admin: who is ON, the STAY queue (first come, first served), who is on which step, who is on BREAK, and where they are. */
    async live(principal: Principal, query: z.infer<typeof liveQuery>) {
      await read(principal);
      const now = new Date();
      const areaList = await db.select({ id: areas.id, code: areas.code, name: areas.name }).from(areas).where(and(isNull(areas.deletedAt), eq(areas.status, 'ACTIVE'))).orderBy(asc(areas.name));
      const rows = await db.select({
        id: drivers.id, code: drivers.driverCode, name: users.displayName, username: drivers.username, whatsapp: users.whatsappNumber, areaId: drivers.areaId, areaName: areas.name, bid: drivers.bidStatus, state: drivers.currentOperationalState,
        balance: drivers.balanceAmount, staySince: drivers.staySince, gacorSince: drivers.gacorSince, gpsOffAt: drivers.gpsOffAt, lastOnlineAt: drivers.lastOnlineAt, latitude: driverLocations.latitude, longitude: driverLocations.longitude, accuracy: driverLocations.accuracyM, recordedAt: driverLocations.recordedAt,
      }).from(drivers).innerJoin(users, eq(users.id, drivers.userId)).innerJoin(areas, eq(areas.id, drivers.areaId)).leftJoin(driverLocations, eq(driverLocations.driverId, drivers.id))
        .where(and(isNull(drivers.deletedAt), inArray(drivers.status, [...OPERATIONAL_DRIVER_STATUSES]), eq(drivers.verificationStatus, 'VERIFIED'), inArray(drivers.bidStatus, ['ON_BID', 'BREAK']),
          query.area_id ? eq(drivers.areaId, query.area_id) : undefined, query.q ? or(ilike(users.displayName, like(query.q)), ilike(drivers.driverCode, like(query.q))) : undefined));

      const ids = rows.map((row) => row.id);
      const active = ids.length ? await db.select({ driverId: orders.assignedDriverId, code: orders.orderCode, id: orders.id, status: orders.status, customer: orders.customerNameSnapshot, pickup: orders.pickupSnapshot, destination: orders.destinationSnapshot, updatedAt: orders.updatedAt })
        .from(orders).where(and(inArray(orders.assignedDriverId, ids), notInArray(orders.status, [...TERMINAL]))).orderBy(desc(orders.updatedAt)) : [];
      const orderOf = new Map<string, (typeof active)[number]>();
      for (const item of active) if (item.driverId && !orderOf.has(item.driverId)) orderOf.set(item.driverId, item);
      // Every order a driver is working on (a driver may carry several), newest activity first: the map pin shows the count and its popup the list.
      const ordersOf = new Map<string, (typeof active)>();
      for (const item of active) if (item.driverId) ordersOf.set(item.driverId, [...(ordersOf.get(item.driverId) ?? []), item]);
      const breaks = ids.length ? await db.select({ driverId: driverStatusEvents.driverId, since: sql<Date>`max(${driverStatusEvents.occurredAt})` }).from(driverStatusEvents)
        .where(and(inArray(driverStatusEvents.driverId, ids), eq(driverStatusEvents.toState, 'BREAK'))).groupBy(driverStatusEvents.driverId) : [];
      const breakSince = new Map(breaks.map((row) => [row.driverId, new Date(row.since)]));
      // Selfie for each live driver's map pin (the same photo the Beranda and profile show).
      const selfies = ids.length ? await db.select({ driverId: driverDocuments.driverId, fileId: driverDocuments.fileAssetId }).from(driverDocuments)
        .where(and(inArray(driverDocuments.driverId, ids), eq(driverDocuments.docType, 'SELFIE'))) : [];
      const selfieOf = new Map(selfies.map((row) => [row.driverId, row.fileId]));

      // FIFO: the driver who has waited longest is first. Drivers without a timestamp (should not happen after the migration) go last, by code.
      const waiting = rows.filter((row) => row.state === 'STAY').sort((a, b) => (a.staySince?.getTime() ?? Infinity) - (b.staySince?.getTime() ?? Infinity) || a.code.localeCompare(b.code));
      // Each area has its own queue: a driver waiting in one area does not delay another.
      const seen = new Map<string, number>();
      const position = new Map(waiting.map((row) => { const next = (seen.get(row.areaId) ?? 0) + 1; seen.set(row.areaId, next); return [row.id, next]; }));
      // The Gacor drivers and the regular drivers each wait in their own queue (Cak Ed, 1 Dec 2026), matching the dispatch order: Gacor first, then STAY.
      const groupSeen = new Map<string, number>();
      const groupPosition = new Map(waiting.map((row) => { const key = row.areaId + (row.gacorSince ? ':G' : ':R'); const next = (groupSeen.get(key) ?? 0) + 1; groupSeen.set(key, next); return [row.id, next]; }));

      const minimum = await minOnBidBalance(db);
      const view = rows.map((row) => {
        const order = orderOf.get(row.id);
        const age = row.recordedAt ? Math.max(0, Math.round((now.getTime() - row.recordedAt.getTime()) / 1000)) : null;
        return {
          id: row.id, driver_code: row.code, full_name: row.name, username: row.username ?? null, whatsapp_number: row.whatsapp, area_id: row.areaId, area_name: row.areaName, avatar_file_id: selfieOf.get(row.id) ?? null,
          bid_status: row.bid, operational_state: row.state, queue_position: position.get(row.id) ?? null, gacor: row.gacorSince !== null, group_position: groupPosition.get(row.id) ?? null, low_balance: row.balance < minimum, gps_off_since: row.gpsOffAt, stay_since: row.state === 'STAY' ? row.staySince : null,
          stay_minutes: row.state === 'STAY' && row.staySince ? minutesSince(row.staySince, now) : null,
          break_since: row.bid === 'BREAK' ? breakSince.get(row.id) ?? null : null, break_minutes: row.bid === 'BREAK' && breakSince.get(row.id) ? minutesSince(breakSince.get(row.id)!, now) : null,
          orders: (ordersOf.get(row.id) ?? []).map((item) => ({
            id: item.id, order_code: item.code, status: item.status, customer_name: item.customer, minutes_in_status: minutesSince(item.updatedAt, now),
            pickup_address: (item.pickup as { address?: string } | null)?.address ?? null, destination_address: (item.destination as { address?: string } | null)?.address ?? null,
          })),
          order: order ? {
            order_code: order.code, status: order.status, customer_name: order.customer, updated_at: order.updatedAt, minutes_in_status: minutesSince(order.updatedAt, now),
            pickup_address: (order.pickup as { address?: string } | null)?.address ?? null, destination_address: (order.destination as { address?: string } | null)?.address ?? null,
          } : null,
          location: row.latitude === null || row.longitude === null || !row.recordedAt ? null : { latitude: Number(row.latitude), longitude: Number(row.longitude), accuracy_m: row.accuracy, recorded_at: row.recordedAt, age_seconds: age, stale: (age ?? 0) > STALE_AFTER_SECONDS },
        };
      }).sort((a, b) => (a.queue_position ?? 9999) - (b.queue_position ?? 9999) || a.driver_code.localeCompare(b.driver_code));

      const stages: Record<string, number> = {};
      for (const row of view) if (row.order) stages[row.order.status] = (stages[row.order.status] ?? 0) + 1;
      // One plot needs one centre: use it when a single area is in view, otherwise the client centres on the drivers themselves.
      const areaId = query.area_id ?? (areaList.length === 1 ? areaList[0]!.id : undefined);
      const [fence] = areaId ? await db.select().from(geofenceConfigs).where(and(eq(geofenceConfigs.areaId, areaId), eq(geofenceConfigs.status, 'ACTIVE'), isNull(geofenceConfigs.deletedAt))) : [];
      return {
        generated_at: now, refresh_seconds: 30, stale_after_seconds: STALE_AFTER_SECONDS, areas: areaList,
        map: config?.map ? { style_url: config.map.styleUrl, attribution: config.map.attribution } : null,
        center: fence ? { name: fence.name, latitude: Number(fence.latitude), longitude: Number(fence.longitude), radius_m: fence.radiusM } : null,
        counts: {
          on_bid: view.filter((row) => row.bid_status === 'ON_BID').length, stay: view.filter((row) => row.operational_state === 'STAY').length, on_progress: view.filter((row) => row.operational_state === 'ON_PROGRESS').length,
          on_break: view.filter((row) => row.bid_status === 'BREAK').length, with_location: view.filter((row) => row.location && !row.location.stale).length,
        },
        stages, drivers: view,
      };
    },

    /** Operations overview: order flow, driver load and merchants (outlets). Money and balances stay in Finance; only the number of blocked drivers is shown. */
    async dashboard(principal: Principal) {
      await read(principal);
      const now = new Date();
      const today = businessDate();
      const { start, end } = dayRange(today);
      const total = (rows: { total: number }[]) => rows[0]?.total ?? 0;

      const createdToday = await db.select({ status: orders.status, total: sql<number>`count(*)::int` }).from(orders).where(and(gte(orders.createdAt, start), lt(orders.createdAt, end))).groupBy(orders.status);
      const activeNow = await db.select({ status: orders.status, total: sql<number>`count(*)::int` }).from(orders).where(notInArray(orders.status, [...TERMINAL])).groupBy(orders.status);
      const completed = total(await db.select({ total: sql<number>`count(*)::int` }).from(orders).where(and(eq(orders.status, 'COMPLETED'), gte(orders.completedAt, start), lt(orders.completedAt, end))));
      const cancelled = total(await db.select({ total: sql<number>`count(*)::int` }).from(orders).where(and(eq(orders.status, 'CANCELLED'), gte(orders.cancelledAt, start), lt(orders.cancelledAt, end))));

      const slowSince = new Date(now.getTime() - SLOW_ORDER_MINUTES * 60_000);
      const slow = await db.select({ code: orders.orderCode, status: orders.status, customer: orders.customerNameSnapshot, driver: users.displayName, driverCode: drivers.driverCode, updatedAt: orders.updatedAt, pickup: orders.pickupSnapshot, destination: orders.destinationSnapshot })
        .from(orders).leftJoin(drivers, eq(drivers.id, orders.assignedDriverId)).leftJoin(users, eq(users.id, drivers.userId))
        .where(and(notInArray(orders.status, [...TERMINAL]), lt(orders.updatedAt, slowSince))).orderBy(asc(orders.updatedAt)).limit(10);

      const driverRows = await db.select({ bid: drivers.bidStatus, state: drivers.currentOperationalState, total: sql<number>`count(*)::int` }).from(drivers)
        .where(and(isNull(drivers.deletedAt), inArray(drivers.status, [...OPERATIONAL_DRIVER_STATUSES]), eq(drivers.verificationStatus, 'VERIFIED'))).groupBy(drivers.bidStatus, drivers.currentOperationalState);
      const sum = (test: (row: (typeof driverRows)[number]) => boolean) => driverRows.filter(test).reduce((acc, row) => acc + row.total, 0);
      const blocked = total(await db.select({ total: sql<number>`count(*)::int` }).from(drivers).where(and(isNull(drivers.deletedAt), inArray(drivers.status, [...OPERATIONAL_DRIVER_STATUSES]), eq(drivers.verificationStatus, 'VERIFIED'), sql`${drivers.balanceAmount} < ${await minOnBidBalance(db)}`)));

      const outletId = sql<string | null>`${orders.pickupSnapshot}->>'outlet_id'`;
      const outletName = sql<string | null>`${orders.pickupSnapshot}->>'outlet_name'`;
      const perOutlet = await db.select({ name: outletName, total: sql<number>`count(*)::int` }).from(orders).where(and(gte(orders.createdAt, start), lt(orders.createdAt, end), sql`${outletId} is not null`)).groupBy(outletId, outletName).orderBy(desc(sql`count(*)`)).limit(5);
      const withOutlet = total(await db.select({ total: sql<number>`count(*)::int` }).from(orders).where(and(gte(orders.createdAt, start), lt(orders.createdAt, end), sql`${outletId} is not null`)));
      const activeOutlets = total(await db.select({ total: sql<number>`count(*)::int` }).from(outlets).where(and(isNull(outlets.deletedAt), eq(outlets.status, 'ACTIVE'))));
      const activeProducts = total(await db.select({ total: sql<number>`count(*)::int` }).from(products).where(and(isNull(products.deletedAt), eq(products.status, 'ACTIVE'))));

      // ---- SLA per step: which active orders have sat in their step longer than that step should take, and how long each step took today.
      const slaRows = await db.select({
        id: orders.id, code: orders.orderCode, status: orders.status, customer: orders.customerNameSnapshot, driver: users.displayName, driverCode: drivers.driverCode, driverWhatsapp: users.whatsappNumber, updatedAt: orders.updatedAt, createdAt: orders.createdAt,
      }).from(orders).leftJoin(drivers, eq(drivers.id, orders.assignedDriverId)).leftJoin(users, eq(users.id, drivers.userId))
        .where(and(inArray(orders.status, Object.keys(STAGE_SLA_MINUTES)), isNull(orders.deletedAt)));
      const slaStages = Object.entries(STAGE_SLA_MINUTES).map(([status, threshold]) => {
        const inStage = slaRows.filter((row) => row.status === status);
        const late = inStage.filter((row) => minutesSince(row.updatedAt, now) >= threshold);
        return { status, threshold_minutes: threshold, active: inStage.length, late: late.length, urgent: late.filter((row) => minutesSince(row.updatedAt, now) >= threshold * 2).length, longest_minutes: inStage.length ? Math.max(...inStage.map((row) => minutesSince(row.updatedAt, now))) : 0 };
      });
      const slaBreaches = slaRows.map((row) => ({ row, minutes: minutesSince(row.updatedAt, now), threshold: STAGE_SLA_MINUTES[row.status]! })).filter((item) => item.minutes >= item.threshold)
        .sort((a, b) => b.minutes / b.threshold - a.minutes / a.threshold).slice(0, 20).map(({ row, minutes, threshold }) => ({
          order_id: row.id, order_code: row.code, status: row.status, reason: SLA_REASON[row.status] ?? 'Tanpa progres', customer_name: row.customer, driver_name: row.driver, driver_code: row.driverCode, driver_whatsapp: row.driverWhatsapp,
          minutes_in_status: minutes, threshold_minutes: threshold, severity: minutes >= threshold * 2 ? 'urgent' : 'warning', age_minutes: minutesSince(row.createdAt, now),
        }));
      // Time spent in each step today = the gap to the order's next step event (steps still open are not counted yet).
      const timingRows = (await db.execute(sql`
        with ev as (
          select to_status, occurred_at, lead(occurred_at) over (partition by order_id order by occurred_at) as next_at
          from order_events where event_type in ('order.created', 'order.assigned', 'order.progress') and to_status is not null and occurred_at >= ${start.toISOString()}::timestamptz and occurred_at < ${end.toISOString()}::timestamptz
        )
        select to_status as status, count(*)::int as samples, round(avg(extract(epoch from (next_at - occurred_at)) / 60)::numeric, 1)::float as average_minutes,
          round((percentile_cont(0.9) within group (order by extract(epoch from (next_at - occurred_at)) / 60))::numeric, 1)::float as p90_minutes
        from ev where next_at is not null and to_status not in ('COMPLETED', 'CANCELLED', 'FAILED') group by to_status`)) as unknown as { status: string; samples: number; average_minutes: number; p90_minutes: number }[];
      const timingByStatus = new Map(timingRows.map((row) => [row.status, row]));

      const byStatus = (rows: { status: string; total: number }[]) => Object.fromEntries(rows.map((row) => [row.status, row.total]));
      return {
        generated_at: now, business_date: today, slow_order_minutes: SLOW_ORDER_MINUTES,
        sla: {
          stages: slaStages.map((stage) => ({ ...stage, average_minutes_today: timingByStatus.get(stage.status)?.average_minutes ?? null, p90_minutes_today: timingByStatus.get(stage.status)?.p90_minutes ?? null, samples_today: timingByStatus.get(stage.status)?.samples ?? 0 })),
          breaches: slaBreaches, total_late: slaStages.reduce((sum, stage) => sum + stage.late, 0), total_urgent: slaStages.reduce((sum, stage) => sum + stage.urgent, 0),
        },
        orders: { created_today: createdToday.reduce((acc, row) => acc + row.total, 0), completed_today: completed, cancelled_today: cancelled, active_now: activeNow.reduce((acc, row) => acc + row.total, 0), active_by_status: byStatus(activeNow), created_by_status: byStatus(createdToday) },
        slow_orders: slow.map((row) => ({ order_code: row.code, status: row.status, customer_name: row.customer, driver_name: row.driver, driver_code: row.driverCode, minutes_in_status: minutesSince(row.updatedAt, now),
          pickup_address: (row.pickup as { address?: string } | null)?.address ?? null, destination_address: (row.destination as { address?: string } | null)?.address ?? null })),
        drivers: { total: sum(() => true), on_bid: sum((row) => row.bid === 'ON_BID'), stay: sum((row) => row.state === 'STAY'), on_progress: sum((row) => row.state === 'ON_PROGRESS'), on_break: sum((row) => row.bid === 'BREAK'), off_bid: sum((row) => row.bid === 'OFF_BID'), blocked_by_balance: blocked },
        merchants: { active_outlets: activeOutlets, active_products: activeProducts, orders_from_outlets_today: withOutlet, top_outlets_today: perOutlet.map((row) => ({ name: row.name, orders: row.total })) },
      };
    },
  };
}

type Authenticate = (request: FastifyRequest) => Promise<Principal>;

export function registerOperationRoutes(app: FastifyInstance, db: Database, authenticate: Authenticate, config?: Pick<Config, 'map'>) {
  const service = createOperationsService(db, config);
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  app.post('/api/v1/driver/location', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (request) => envelope(request, await service.reportLocation(await authenticate(request), locationSchema.parse(request.body), request.id)));
  app.post('/api/v1/driver/location/off', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (request) => envelope(request, await service.reportGpsOff(await authenticate(request), locationOffSchema.parse(request.body).reason, request.id)));
  app.get('/api/v1/admin/operations/live', async (request) => envelope(request, await service.live(await authenticate(request), liveQuery.parse(request.query))));
  app.get('/api/v1/admin/operations/dashboard', async (request) => envelope(request, await service.dashboard(await authenticate(request))));
  return service;
}

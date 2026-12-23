// Driver Gacor (Cak Ed, 13 Nov 2026): a badge for chosen drivers with good, steady performance. Admins pick them (Driver > Gacor),
// the system recommends regular drivers from last month's standings, and the dispatch offers Gacor drivers first (orders/dispatch.ts).
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, eq, gte, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Database } from '../../db/client.js';
import { drivers, orders, users } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import { AppError } from '../../shared/errors.js';
import type { Principal } from '../auth/service.js';
import { cancelledByDriver } from '../ratings/driver-orders.js';
import { authorize } from '../rbac/policy.js';
import { emit, keys } from '../realtime/hub.js';
import { OPERATIONAL_DRIVER_STATUSES } from './status.js';

/** Standings and performance look at this many days back. */
export const GACOR_WINDOW_DAYS = 30;
/** A regular driver is recommended when they are in the top N of last month's order count or ongkir turnover. */
export const GACOR_SUGGEST_TOP = 5;
/** An order with at least this much ongkir (more than Rp50.000) is offered to Gacor drivers first. */
export const GACOR_BIG_FEE = 50_000;
/** Drivers rated at least this much may be offered an order when nobody waits in the STAY queue. */
export const GACOR_MIN_RATING = 4.5;
/** An ignored recommendation is not suggested again for this many days. */
export const GACOR_DISMISS_DAYS = 30;
/** A Gacor driver who falls below these numbers shows as "Perlu Evaluasi" in the Performa tab; the admin decides whether to demote. */
export const GACOR_PERFORMANCE = { ratingMinCount: 3, minOrders: 20, maxCancelled: 2 } as const;

export type GacorFlag = { code: string; label: string };
type Stat = { completed: number; fee: number; cancelled: number; ratingCount: number; ratingAverage: number };

/** Pure verdict for the Performa tab, kept apart from the queries so the rules read in one place. */
export function assessGacor(stat: Stat): { verdict: 'BAIK' | 'EVALUASI'; flags: GacorFlag[] } {
  const flags: GacorFlag[] = [];
  if (stat.ratingCount >= GACOR_PERFORMANCE.ratingMinCount && stat.ratingAverage < GACOR_MIN_RATING) flags.push({ code: 'RATING_LOW', label: 'Rating rata-rata ' + stat.ratingAverage.toFixed(1).replace('.', ',') + ', di bawah ' + GACOR_MIN_RATING.toString().replace('.', ',') });
  if (stat.completed < GACOR_PERFORMANCE.minOrders) flags.push({ code: 'FEW_ORDERS', label: 'Hanya ' + stat.completed + ' order selesai, kurang dari ' + GACOR_PERFORMANCE.minOrders });
  if (stat.cancelled > GACOR_PERFORMANCE.maxCancelled) flags.push({ code: 'CANCELS', label: stat.cancelled + ' order dibatalkan driver' });
  return { verdict: flags.length ? 'EVALUASI' : 'BAIK', flags };
}

/** Completed orders, ongkir turnover, cancellations by the driver and ratings of the last window, per driver. */
export async function gacorStats(db: Database, now = new Date()): Promise<Map<string, Stat>> {
  const since = new Date(now.getTime() - GACOR_WINDOW_DAYS * 86_400_000);
  const done = await db.select({ driverId: orders.assignedDriverId, total: sql<number>`count(*)::int`, fee: sql<number>`coalesce(sum(${orders.deliveryFeeAmount}), 0)::int` }).from(orders)
    .where(and(eq(orders.status, 'COMPLETED'), gte(orders.completedAt, since), isNull(orders.deletedAt))).groupBy(orders.assignedDriverId);
  const cancelled = await db.select({ driverId: orders.assignedDriverId, total: sql<number>`count(*)::int` }).from(orders)
    .where(and(cancelledByDriver(), gte(orders.cancelledAt, since))).groupBy(orders.assignedDriverId);
  // Rating = the smoothed summary kept on the driver row (modules/ratings/quality.ts), so Gacor, dispatch and the marketplace judge by the same number.
  const rated = await db.select({ driverId: drivers.id, summary: drivers.ratingSummary }).from(drivers).where(and(isNull(drivers.deletedAt), isNotNull(drivers.ratingSummary)));
  const map = new Map<string, Stat>();
  const entry = (id: string): Stat => { const found = map.get(id); if (found) return found; const fresh = { completed: 0, fee: 0, cancelled: 0, ratingCount: 0, ratingAverage: 0 }; map.set(id, fresh); return fresh; };
  for (const row of done) if (row.driverId) { const stat = entry(row.driverId); stat.completed = row.total; stat.fee = row.fee; }
  for (const row of cancelled) if (row.driverId) entry(row.driverId).cancelled = row.total;
  for (const row of rated) { const summary = row.summary as { average: number; count: number }; if (!summary.count) continue; const stat = entry(row.driverId); stat.ratingCount = summary.count; stat.ratingAverage = Math.round(summary.average * 10) / 10; }
  return map;
}

export function createGacorService(db: Database) {
  const empty: Stat = { completed: 0, fee: 0, cancelled: 0, ratingCount: 0, ratingAverage: 0 };

  async function board(principal: Principal, now = new Date()) {
    await authorize(db, principal.userId, principal.sessionId, 'drivers.read.all');
    const people = await db.select({ id: drivers.id, code: drivers.driverCode, username: drivers.username, name: users.displayName, status: drivers.status, bid: drivers.bidStatus, gacorSince: drivers.gacorSince, dismissedAt: drivers.gacorDismissedAt })
      .from(drivers).innerJoin(users, eq(users.id, drivers.userId))
      .where(and(isNull(drivers.deletedAt), eq(drivers.verificationStatus, 'VERIFIED'), inArray(drivers.status, [...OPERATIONAL_DRIVER_STATUSES])));
    const stats = await gacorStats(db, now);
    const statOf = (id: string): Stat => stats.get(id) ?? empty;
    const view = (row: typeof people[number]) => ({ driver_id: row.id, driver_code: row.code, name: row.username ?? row.name, full_name: row.name, status: row.status, bid_status: row.bid, completed_30d: statOf(row.id).completed, fee_30d: statOf(row.id).fee, cancelled_30d: statOf(row.id).cancelled,
      rating_average: statOf(row.id).ratingCount ? statOf(row.id).ratingAverage : null, rating_count: statOf(row.id).ratingCount });

    const gacor = people.filter((row) => row.gacorSince !== null);
    const regular = people.filter((row) => row.gacorSince === null);
    const byOrders = [...regular].filter((row) => statOf(row.id).completed > 0).sort((a, b) => statOf(b.id).completed - statOf(a.id).completed || a.code.localeCompare(b.code)).slice(0, GACOR_SUGGEST_TOP);
    const byFee = [...regular].filter((row) => statOf(row.id).fee > 0).sort((a, b) => statOf(b.id).fee - statOf(a.id).fee || a.code.localeCompare(b.code)).slice(0, GACOR_SUGGEST_TOP);
    const dismissedFrom = now.getTime() - GACOR_DISMISS_DAYS * 86_400_000;
    const ids = [...new Set([...byOrders, ...byFee].map((row) => row.id))];
    const suggestions = ids.map((id) => regular.find((row) => row.id === id)!).filter((row) => !row.dismissedAt || row.dismissedAt.getTime() < dismissedFrom).map((row) => ({
      ...view(row), reasons: [
        ...(byOrders.some((item) => item.id === row.id) ? ['Peringkat ' + (byOrders.findIndex((item) => item.id === row.id) + 1) + ' jumlah order'] : []),
        ...(byFee.some((item) => item.id === row.id) ? ['Peringkat ' + (byFee.findIndex((item) => item.id === row.id) + 1) + ' omset ongkir'] : []),
      ],
    }));
    const performance = gacor.map((row) => ({ ...view(row), since: row.gacorSince, ...assessGacor(statOf(row.id)) })).sort((a, b) => (a.verdict === b.verdict ? b.completed_30d - a.completed_30d : a.verdict === 'EVALUASI' ? -1 : 1));
    const promotable = regular.filter((row) => !suggestions.some((item) => item.driver_id === row.id)).map((row) => view(row)).sort((a, b) => b.completed_30d - a.completed_30d || a.driver_code.localeCompare(b.driver_code));
    return {
      generated_at: now, window_days: GACOR_WINDOW_DAYS, suggest_top: GACOR_SUGGEST_TOP, big_fee: GACOR_BIG_FEE, min_rating: GACOR_MIN_RATING, thresholds: GACOR_PERFORMANCE,
      gacor: gacor.map((row) => ({ ...view(row), since: row.gacorSince })).sort((a, b) => a.driver_code.localeCompare(b.driver_code)),
      suggestions, performance, regular: [...suggestions.map((row) => ({ driver_id: row.driver_id, driver_code: row.driver_code, name: row.name, completed_30d: row.completed_30d })), ...promotable.map((row) => ({ driver_id: row.driver_id, driver_code: row.driver_code, name: row.name, completed_30d: row.completed_30d }))],
    };
  }

  async function setGacor(principal: Principal, driverId: string, on: boolean, requestId: string) {
    const actor = await authorize(db, principal.userId, principal.sessionId, 'drivers.manage');
    await db.transaction(async (tx) => {
      const [driver] = await tx.select({ id: drivers.id, gacorSince: drivers.gacorSince, status: drivers.status, verification: drivers.verificationStatus }).from(drivers).where(and(eq(drivers.id, driverId), isNull(drivers.deletedAt))).for('update');
      if (!driver) throw new AppError(404, 'NOT_FOUND', 'Driver tidak ditemukan.');
      if (on && driver.gacorSince) throw new AppError(409, 'ALREADY_GACOR', 'Driver ini sudah berstatus Gacor.');
      if (!on && !driver.gacorSince) throw new AppError(409, 'NOT_GACOR', 'Driver ini bukan driver Gacor.');
      if (on && (!(OPERATIONAL_DRIVER_STATUSES as readonly string[]).includes(driver.status) || driver.verification !== 'VERIFIED')) throw new AppError(422, 'DRIVER_NOT_ACTIVE', 'Hanya driver aktif dan terverifikasi yang bisa menjadi Gacor.');
      const now = new Date();
      await tx.update(drivers).set({ gacorSince: on ? now : null, ...(on ? { gacorDismissedAt: null } : {}), updatedAt: now }).where(eq(drivers.id, driverId));
      await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: on ? 'driver.gacor_added' : 'driver.gacor_removed', entityType: 'driver', entityId: driverId, before: { gacor: !on }, after: { gacor: on } });
    });
    emit('queue', [keys.driver(driverId), keys.staff]);
    return { driver_id: driverId, gacor: on };
  }

  async function dismiss(principal: Principal, driverId: string, requestId: string) {
    const actor = await authorize(db, principal.userId, principal.sessionId, 'drivers.manage');
    await db.transaction(async (tx) => {
      const [driver] = await tx.select({ id: drivers.id, gacorSince: drivers.gacorSince }).from(drivers).where(and(eq(drivers.id, driverId), isNull(drivers.deletedAt))).for('update');
      if (!driver) throw new AppError(404, 'NOT_FOUND', 'Driver tidak ditemukan.');
      if (driver.gacorSince) throw new AppError(409, 'ALREADY_GACOR', 'Driver ini sudah berstatus Gacor.');
      await tx.update(drivers).set({ gacorDismissedAt: new Date() }).where(eq(drivers.id, driverId));
      await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'driver.gacor_suggestion_dismissed', entityType: 'driver', entityId: driverId, before: null, after: { dismissed_days: GACOR_DISMISS_DAYS } });
    });
    return { driver_id: driverId, dismissed: true };
  }

  return { board, setGacor, dismiss };
}

export type GacorService = ReturnType<typeof createGacorService>;

export function registerGacorRoutes(app: FastifyInstance, db: Database, authenticate: (request: FastifyRequest) => Promise<Principal>): GacorService {
  const service = createGacorService(db);
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  const driverParam = (params: unknown): string => z.object({ driver_id: z.string().uuid() }).parse(params).driver_id;
  app.get('/api/v1/admin/gacor', async (request) => envelope(request, await service.board(await authenticate(request))));
  app.post('/api/v1/admin/gacor', async (request) => {
    const input = z.object({ driver_id: z.string().uuid() }).strict().parse(request.body);
    return envelope(request, await service.setGacor(await authenticate(request), input.driver_id, true, request.id));
  });
  app.delete('/api/v1/admin/gacor/:driver_id', async (request) => envelope(request, await service.setGacor(await authenticate(request), driverParam(request.params), false, request.id)));
  app.post('/api/v1/admin/gacor/:driver_id/dismiss', async (request) => envelope(request, await service.dismiss(await authenticate(request), driverParam(request.params), request.id)));
  return service;
}

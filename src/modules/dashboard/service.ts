import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, desc, eq, gte, inArray, isNotNull, isNull, lt, lte, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Database } from '../../db/client.js';
import { notificationOutbox, dailyCloseRuns, driverApplications, driverChangeRequests, driverDeposits, driverDocuments, driverRefundRequests, drivers, orders, serviceTypes, supportRequests, transferClaims, users } from '../../db/schema.js';
import { AppError } from '../../shared/errors.js';
import { businessDate } from '../../shared/time.js';
import type { Principal } from '../auth/service.js';
import { accessContext } from '../rbac/policy.js';
import { dayRange } from '../finance/daily-close.js';
import { mainOmsetSql } from '../finance/ledger.js';
import { minOnBidBalance } from '../finance/min-balance.js';
import { createFeedService } from './feed.js';
import { OPERATIONAL_DRIVER_STATUSES } from '../drivers/status.js';

const querySchema = z.object({ days: z.coerce.number().int().min(1).max(31).default(7) }).strict();

const count = async (query: PromiseLike<{ total: number }[]>): Promise<number> => (await query)[0]?.total ?? 0;

export function createDashboardService(db: Database) {
  return {
    async overview(principal: Principal, days: number) {
      if (!principal.userId) throw new AppError(403, 'FORBIDDEN', 'Akun dengan izin yang sesuai diperlukan.');
      const context = await accessContext(db, principal.userId, principal.sessionId);
      const has = (key: string) => context.permissionKeys.includes(key as never);
      if (!has('orders.read.all') && !has('settlements.read.all') && !has('drivers.read.all')) throw new AppError(403, 'FORBIDDEN', 'Permission yang sesuai diperlukan.');
      const canFinance = has('settlements.read.all');
      const today = businessDate();
      const { start, end } = dayRange(today);
      const since = dayRange(businessDate(new Date(start.getTime() - (days - 1) * 24 * 60 * 60 * 1000))).start;
      const result: Record<string, unknown> = { business_date: today, days };
      const queues: Record<string, number> = {};

      if (has('orders.read.all')) {
        const [created] = await db.select({ total: sql<number>`count(*)::int` }).from(orders).where(and(gte(orders.createdAt, start), lt(orders.createdAt, end)));
        const [done] = await db.select({ total: sql<number>`count(*)::int`, omset: sql<number>`coalesce(sum(${orders.deliveryFeeAmount} + ${orders.additionalChargeAmount}), 0)::int`, commission: sql<number>`coalesce(sum(${orders.commissionAmount}), 0)::int` })
          .from(orders).where(and(eq(orders.status, 'COMPLETED'), gte(orders.completedAt, start), lt(orders.completedAt, end)));
        const [cancelled] = await db.select({ total: sql<number>`count(*)::int` }).from(orders).where(and(eq(orders.status, 'CANCELLED'), gte(orders.cancelledAt, start), lt(orders.cancelledAt, end)));
        const active = await count(db.select({ total: sql<number>`count(*)::int` }).from(orders).where(sql`${orders.status} not in ('COMPLETED', 'CANCELLED', 'FAILED')`));
        const [waiting] = await db.select({ total: sql<number>`count(*)::int`, oldest: sql<Date | null>`min(${orders.createdAt})` }).from(orders).where(and(eq(orders.status, 'WAITING_ADMIN'), isNull(orders.deletedAt)));
        const oldestWaitingMinutes = waiting?.oldest ? Math.max(0, Math.floor((Date.now() - new Date(waiting.oldest).getTime()) / 60_000)) : null;
        result.services = await db.select({ code: serviceTypes.code, name: serviceTypes.name, total: sql<number>`count(*)::int` }).from(orders).innerJoin(serviceTypes, eq(serviceTypes.id, orders.serviceTypeId))
          .where(and(gte(orders.createdAt, start), lt(orders.createdAt, end))).groupBy(serviceTypes.code, serviceTypes.name, serviceTypes.sortOrder).orderBy(serviceTypes.sortOrder);
        result.today = { orders_created: created?.total ?? 0, completed: done?.total ?? 0, cancelled: cancelled?.total ?? 0, active, waiting_admin: waiting?.total ?? 0, oldest_waiting_minutes: oldestWaitingMinutes, omset: done?.omset ?? 0, ...(canFinance ? { commission: done?.commission ?? 0 } : {}) };

        const trend = await db.select({
          day: sql<string>`to_char((${orders.completedAt} at time zone 'Asia/Jakarta')::date, 'YYYY-MM-DD')`, completed: sql<number>`count(*)::int`,
          omset: sql<number>`coalesce(sum(${orders.deliveryFeeAmount} + ${orders.additionalChargeAmount}), 0)::int`,
        }).from(orders).where(and(eq(orders.status, 'COMPLETED'), gte(orders.completedAt, since), lt(orders.completedAt, end))).groupBy(sql`(${orders.completedAt} at time zone 'Asia/Jakarta')::date`).orderBy(sql`(${orders.completedAt} at time zone 'Asia/Jakarta')::date`);
        const byDay = new Map(trend.map((row) => [row.day, row]));
        const series = [];
        for (let offset = days - 1; offset >= 0; offset -= 1) {
          const key = businessDate(new Date(start.getTime() - offset * 24 * 60 * 60 * 1000 + 12 * 60 * 60 * 1000));
          series.push({ date: key, completed: byDay.get(key)?.completed ?? 0, omset: byDay.get(key)?.omset ?? 0 });
        }
        result.trend = series;

        // Jam sibuk hari ini (Owner, 11 Okt 2026): order masuk di-group per jam Asia/Jakarta supaya Admin tahu
        // jam mana yang perlu disiagakan lebih banyak driver. Dibatasi ke hari ini saja — lebih ringan dari
        // query trend 7 hari di atas, jadi tidak menambah beban berarti ke dashboard.
        const hourlyRows = await db.select({ hour: sql<number>`extract(hour from (${orders.createdAt} at time zone 'Asia/Jakarta'))::int`, total: sql<number>`count(*)::int` })
          .from(orders).where(and(gte(orders.createdAt, start), lt(orders.createdAt, end))).groupBy(sql`extract(hour from (${orders.createdAt} at time zone 'Asia/Jakarta'))`);
        const byHour = new Map(hourlyRows.map((row) => [row.hour, row.total]));
        result.hourly = Array.from({ length: 24 }, (_, hour) => ({ hour, total: byHour.get(hour) ?? 0 }));

        result.top_drivers = await db.select({ driver_id: drivers.id, driver_code: drivers.driverCode, full_name: users.displayName, completed: sql<number>`count(*)::int`, omset: sql<number>`coalesce(sum(${mainOmsetSql}), 0)::int` })
          .from(orders).innerJoin(drivers, eq(drivers.id, orders.assignedDriverId)).innerJoin(users, eq(users.id, drivers.userId))
          .where(and(eq(orders.status, 'COMPLETED'), gte(orders.completedAt, since), lt(orders.completedAt, end))).groupBy(drivers.id, drivers.driverCode, users.displayName).orderBy(desc(sql`count(*)`)).limit(5);
      }

      if (has('drivers.read.all')) {
        const rows = await db.select({ bid: drivers.bidStatus, state: drivers.currentOperationalState, total: sql<number>`count(*)::int` }).from(drivers).where(and(isNull(drivers.deletedAt), eq(drivers.verificationStatus, 'VERIFIED'), inArray(drivers.status, [...OPERATIONAL_DRIVER_STATUSES]))).groupBy(drivers.bidStatus, drivers.currentOperationalState);
        const sum = (predicate: (row: (typeof rows)[number]) => boolean) => rows.filter(predicate).reduce((total, row) => total + row.total, 0);
        result.drivers = { total: sum(() => true), on_bid: sum((row) => row.bid === 'ON_BID'), stay: sum((row) => row.state === 'STAY'), on_progress: sum((row) => row.state === 'ON_PROGRESS'), on_break: sum((row) => row.bid === 'BREAK'), off_bid: sum((row) => row.bid === 'OFF_BID') };

        // SIM/STNK sudah tersimpan per driver (driver_documents) tapi sebelumnya hanya terlihat satu per satu di
        // detail driver (Owner, 11 Okt 2026): dikumpulkan di sini supaya Admin bisa menghubungi driver sebelum
        // dokumennya expired, bukan sesudahnya. Satu baris per dokumen karena SIM dan STNK ditindaklanjuti terpisah.
        const cutoff = businessDate(new Date(Date.now() + 30 * 24 * 60 * 60 * 1000));
        const expiringDocs = await db.select({ driver_id: driverDocuments.driverId, doc_type: driverDocuments.docType, expires_on: driverDocuments.expiresOn, driver_code: drivers.driverCode, full_name: users.displayName })
          .from(driverDocuments).innerJoin(drivers, eq(drivers.id, driverDocuments.driverId)).innerJoin(users, eq(users.id, drivers.userId))
          .where(and(inArray(driverDocuments.docType, ['SIM', 'STNK']), isNotNull(driverDocuments.expiresOn), lte(driverDocuments.expiresOn, cutoff), isNull(drivers.deletedAt), eq(drivers.verificationStatus, 'VERIFIED'), inArray(drivers.status, [...OPERATIONAL_DRIVER_STATUSES])))
          .orderBy(driverDocuments.expiresOn);
        const documentsExpiring = expiringDocs.map((row) => ({ driver_id: row.driver_id, driver_code: row.driver_code, full_name: row.full_name, document: row.doc_type as 'SIM' | 'STNK', expires_on: row.expires_on!, expired: row.expires_on! < today }));
        result.documents_expiring = documentsExpiring;
        queues.documents_expiring = documentsExpiring.filter((item) => !item.expired).length;
        queues.documents_expired = documentsExpiring.filter((item) => item.expired).length;
      }

      if (has('drivers.applications.review')) queues.driver_applications = await count(db.select({ total: sql<number>`count(*)::int` }).from(driverApplications).where(inArray(driverApplications.status, ['PENDING', 'INTERVIEW'])));
      // Interviews planned for today (the Interview tab of the HRD bottom bar shows a red dot while this is above zero).
      if (has('drivers.applications.review')) queues.interviews_today = await count(db.select({ total: sql<number>`count(*)::int` }).from(driverApplications).where(and(eq(driverApplications.status, 'INTERVIEW'), gte(driverApplications.interviewAt, start), lt(driverApplications.interviewAt, end))));
      if (has('drivers.changes.review')) queues.driver_changes = await count(db.select({ total: sql<number>`count(*)::int` }).from(driverChangeRequests).where(eq(driverChangeRequests.status, 'PENDING')));
      if (canFinance) {
        queues.deposits = await count(db.select({ total: sql<number>`count(*)::int` }).from(driverDeposits).where(eq(driverDeposits.status, 'PENDING_REVIEW')));
        queues.claims = await count(db.select({ total: sql<number>`count(*)::int` }).from(transferClaims).where(eq(transferClaims.status, 'SUBMITTED')));
        queues.low_balances = await count(db.select({ total: sql<number>`count(*)::int` }).from(drivers).where(and(isNull(drivers.deletedAt), inArray(drivers.status, [...OPERATIONAL_DRIVER_STATUSES]), sql`${drivers.balanceAmount} < ${await minOnBidBalance(db)}`)));
        queues.refunds = await count(db.select({ total: sql<number>`count(*)::int` }).from(driverRefundRequests).where(eq(driverRefundRequests.status, 'SUBMITTED')));
        const [run] = await db.select().from(dailyCloseRuns).orderBy(desc(dailyCloseRuns.businessDate)).limit(1);
        result.last_close = run ? { business_date: run.businessDate, status: run.status, trigger: run.trigger, finished_at: run.finishedAt } : null;
      }
      if (has('orders.read.all')) queues.support_open = await count(db.select({ total: sql<number>`count(*)::int` }).from(supportRequests).where(and(isNull(supportRequests.deletedAt), sql`${supportRequests.status} <> 'RESOLVED'`)));
      if (has('notifications.manage')) queues.messages_failed = await count(db.select({ total: sql<number>`count(*)::int` }).from(notificationOutbox).where(and(eq(notificationOutbox.status, 'FAILED'), sql`${notificationOutbox.createdAt} > now() - interval '7 days'`)));
      result.queues = queues;
      return result;
    },
  };
}

type Authenticate = (request: FastifyRequest) => Promise<Principal>;

export function registerDashboardRoutes(app: FastifyInstance, db: Database, authenticate: Authenticate) {
  const service = createDashboardService(db);
  const feed = createFeedService(db);
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  app.get('/api/v1/admin/feed', async (request) => envelope(request, await feed.list(await authenticate(request))));
  app.post('/api/v1/admin/feed/seen', async (request) => {
    z.object({}).strict().parse(request.body ?? {});
    return envelope(request, await feed.markSeen(await authenticate(request)));
  });
  app.get('/api/v1/admin/search', async (request) => {
    const { q } = z.object({ q: z.string().trim().max(80) }).strict().parse(request.query);
    return envelope(request, await feed.search(await authenticate(request), q));
  });
  app.get('/api/v1/admin/dashboard', async (request) => {
    const query = querySchema.parse(request.query);
    return { data: await service.overview(await authenticate(request), query.days), meta: { request_id: request.id } };
  });
}

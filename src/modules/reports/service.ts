import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, eq, gte, isNull, lt, lte, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Database } from '../../db/client.js';
import { driverBalanceEntries, driverDeposits, drivers, orders, ratings, transferClaims, users } from '../../db/schema.js';
import { AppError } from '../../shared/errors.js';
import { businessDate } from '../../shared/time.js';
import type { Principal } from '../auth/service.js';
import { dayRange } from '../finance/daily-close.js';
import { accessContext } from '../rbac/policy.js';

const querySchema = z.object({ type: z.enum(['omset', 'setoran', 'topup-klaim', 'performa']), days: z.coerce.number().int().min(1).max(90).default(7) }).strict();

/** Same "how far back" window every report shares: [since, end) in Jakarta business days, `days` inclusive of today. */
function windowOf(days: number) {
  const today = businessDate();
  const end = dayRange(today).end;
  const sinceDate = businessDate(new Date(dayRange(today).start.getTime() - (days - 1) * 24 * 60 * 60 * 1000));
  const since = dayRange(sinceDate).start;
  return { today, sinceDate, since, end };
}

export function createReportService(db: Database) {
  async function requireAccess(principal: Principal) {
    if (!principal.userId) throw new AppError(403, 'FORBIDDEN', 'Akun dengan izin yang sesuai diperlukan.');
    const context = await accessContext(db, principal.userId, principal.sessionId);
    if (!context.permissionKeys.includes('settlements.read.all')) throw new AppError(403, 'FORBIDDEN', 'Permission yang sesuai diperlukan.');
  }

  return {
    async omset(principal: Principal, days: number) {
      await requireAccess(principal);
      const { since, end } = windowOf(days);
      const [total] = await db.select({
        completed: sql<number>`count(*)::int`, omset: sql<number>`coalesce(sum(${orders.deliveryFeeAmount} + ${orders.additionalChargeAmount}), 0)::int`, commission: sql<number>`coalesce(sum(${orders.commissionAmount}), 0)::int`, revenue: sql<number>`coalesce(sum(${orders.totalAmount}), 0)::int`,
      }).from(orders).where(and(eq(orders.status, 'COMPLETED'), gte(orders.completedAt, since), lt(orders.completedAt, end)));

      const byPayment = await db.select({ method: orders.paymentMethod, count: sql<number>`count(*)::int`, amount: sql<number>`coalesce(sum(${orders.totalAmount}), 0)::int` })
        .from(orders).where(and(eq(orders.status, 'COMPLETED'), gte(orders.completedAt, since), lt(orders.completedAt, end))).groupBy(orders.paymentMethod);

      const trendRows = await db.select({
        day: sql<string>`to_char((${orders.completedAt} at time zone 'Asia/Jakarta')::date, 'YYYY-MM-DD')`, completed: sql<number>`count(*)::int`, omset: sql<number>`coalesce(sum(${orders.deliveryFeeAmount} + ${orders.additionalChargeAmount}), 0)::int`,
      }).from(orders).where(and(eq(orders.status, 'COMPLETED'), gte(orders.completedAt, since), lt(orders.completedAt, end))).groupBy(sql`(${orders.completedAt} at time zone 'Asia/Jakarta')::date`).orderBy(sql`(${orders.completedAt} at time zone 'Asia/Jakarta')::date`);
      const byDay = new Map(trendRows.map((row) => [row.day, row]));
      const trend = [];
      for (let offset = days - 1; offset >= 0; offset -= 1) {
        const key = businessDate(new Date(end.getTime() - (offset + 1) * 24 * 60 * 60 * 1000 + 12 * 60 * 60 * 1000));
        trend.push({ date: key, completed: byDay.get(key)?.completed ?? 0, omset: byDay.get(key)?.omset ?? 0 });
      }

      return { days, total: total ?? { completed: 0, omset: 0, commission: 0, revenue: 0 }, by_payment: byPayment.map((row) => ({ method: row.method, count: row.count, amount: row.amount })), trend };
    },

    async setoran(principal: Principal, days: number) {
      await requireAccess(principal);
      const { sinceDate, today } = windowOf(days);
      const perDriver = await db.select({
        driver_id: driverBalanceEntries.driverId, entry_type: driverBalanceEntries.entryType, total: sql<number>`coalesce(sum(${driverBalanceEntries.amount}), 0)::int`,
      }).from(driverBalanceEntries).where(and(sql`${driverBalanceEntries.entryType} in ('DAILY_DUES','DAILY_PENALTY','DAILY_BPJSTK','DAILY_REWARD')`, gte(driverBalanceEntries.businessDate, sinceDate), lte(driverBalanceEntries.businessDate, today)))
        .groupBy(driverBalanceEntries.driverId, driverBalanceEntries.entryType);

      const driverIds = [...new Set(perDriver.map((row) => row.driver_id))];
      const names = driverIds.length
        ? await db.select({ id: drivers.id, driver_code: drivers.driverCode, full_name: users.displayName }).from(drivers).innerJoin(users, eq(users.id, drivers.userId)).where(sql`${drivers.id} in ${driverIds}`)
        : [];
      const nameOf = new Map(names.map((row) => [row.id, row]));
      const byDriver = new Map<string, { dues: number; penalty: number; bpjstk: number; reward: number }>();
      for (const row of perDriver) {
        const current = byDriver.get(row.driver_id) ?? { dues: 0, penalty: 0, bpjstk: 0, reward: 0 };
        if (row.entry_type === 'DAILY_DUES') current.dues += -row.total;
        else if (row.entry_type === 'DAILY_PENALTY') current.penalty += -row.total;
        else if (row.entry_type === 'DAILY_BPJSTK') current.bpjstk += -row.total;
        else if (row.entry_type === 'DAILY_REWARD') current.reward += row.total;
        byDriver.set(row.driver_id, current);
      }
      const driverRows = [...byDriver.entries()].map(([driverId, entry]) => ({
        driver_id: driverId, driver_code: nameOf.get(driverId)?.driver_code ?? '—', full_name: nameOf.get(driverId)?.full_name ?? '—',
        dues: entry.dues, penalty: entry.penalty, bpjstk: entry.bpjstk, reward: entry.reward, net: entry.reward - entry.dues - entry.penalty - entry.bpjstk,
      })).sort((a, b) => a.net - b.net);

      const negative = await db.select({ id: drivers.id, driver_code: drivers.driverCode, full_name: users.displayName, balance: drivers.balanceAmount })
        .from(drivers).innerJoin(users, eq(users.id, drivers.userId)).where(and(isNull(drivers.deletedAt), sql`${drivers.balanceAmount} < 0`)).orderBy(drivers.balanceAmount);

      return { days, drivers: driverRows, negative_balance_drivers: negative.map((row) => ({ driver_id: row.id, driver_code: row.driver_code, full_name: row.full_name, balance: row.balance })) };
    },

    async topupKlaim(principal: Principal, days: number) {
      await requireAccess(principal);
      const { since, end } = windowOf(days);
      const depositStatuses = ['PENDING_REVIEW', 'APPROVED', 'REJECTED'] as const;
      const depositRows = await db.select({ status: driverDeposits.status, count: sql<number>`count(*)::int`, amount: sql<number>`coalesce(sum(${driverDeposits.amount}), 0)::int` })
        .from(driverDeposits).where(and(gte(driverDeposits.submittedAt, since), lt(driverDeposits.submittedAt, end))).groupBy(driverDeposits.status);
      const deposits = Object.fromEntries(depositStatuses.map((status) => [status, depositRows.find((row) => row.status === status) ?? { count: 0, amount: 0 }]));

      const claimStatuses = ['SUBMITTED', 'PAID_OUT', 'REJECTED'] as const;
      const claimRows = await db.select({ status: transferClaims.status, count: sql<number>`count(*)::int`, amount: sql<number>`coalesce(sum(${transferClaims.totalAmount}), 0)::int` })
        .from(transferClaims).where(and(gte(transferClaims.submittedAt, since), lt(transferClaims.submittedAt, end))).groupBy(transferClaims.status);
      const claims = Object.fromEntries(claimStatuses.map((status) => [status, claimRows.find((row) => row.status === status) ?? { count: 0, amount: 0 }]));

      return { days, deposits, claims };
    },

    async performa(principal: Principal, days: number) {
      await requireAccess(principal);
      const { since, end } = windowOf(days);
      const stats = await db.select({
        driver_id: drivers.id, driver_code: drivers.driverCode, full_name: users.displayName,
        completed: sql<number>`count(${orders.id})::int`, omset: sql<number>`coalesce(sum(${orders.deliveryFeeAmount} + ${orders.additionalChargeAmount}), 0)::int`,
      }).from(drivers).innerJoin(users, eq(users.id, drivers.userId))
        .leftJoin(orders, and(eq(orders.assignedDriverId, drivers.id), eq(orders.status, 'COMPLETED'), gte(orders.completedAt, since), lt(orders.completedAt, end)))
        .where(isNull(drivers.deletedAt)).groupBy(drivers.id, drivers.driverCode, users.displayName);

      const ratingRows = await db.select({ driver_id: ratings.subjectId, average: sql<number>`coalesce(avg(${ratings.score}), 0)::float`, count: sql<number>`count(*)::int` })
        .from(ratings).where(and(eq(ratings.subjectType, 'DRIVER'), eq(ratings.visibility, 'VISIBLE'), gte(ratings.createdAt, since), lt(ratings.createdAt, end))).groupBy(ratings.subjectId);
      const ratingOf = new Map(ratingRows.map((row) => [row.driver_id, row]));

      return {
        days,
        drivers: stats.filter((row) => row.completed > 0).map((row) => ({
          driver_id: row.driver_id, driver_code: row.driver_code, full_name: row.full_name, completed: row.completed, omset: row.omset,
          rating_average: Math.round((ratingOf.get(row.driver_id)?.average ?? 0) * 10) / 10, rating_count: ratingOf.get(row.driver_id)?.count ?? 0,
        })).sort((a, b) => b.omset - a.omset),
      };
    },
  };
}

type Authenticate = (request: FastifyRequest) => Promise<Principal>;

export function registerReportRoutes(app: FastifyInstance, db: Database, authenticate: Authenticate) {
  const service = createReportService(db);
  app.get('/api/v1/admin/reports', async (request) => {
    const principal = await authenticate(request);
    const query = querySchema.parse(request.query);
    const data = query.type === 'omset' ? await service.omset(principal, query.days)
      : query.type === 'setoran' ? await service.setoran(principal, query.days)
      : query.type === 'topup-klaim' ? await service.topupKlaim(principal, query.days)
      : await service.performa(principal, query.days);
    return { data, meta: { request_id: request.id } };
  });
}

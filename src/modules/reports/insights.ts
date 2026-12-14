import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, desc, eq, gte, isNotNull, isNull, lt, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Database } from '../../db/client.js';
import { customers, drivers, orderPortalLinks, orders, ratings, rewardRedemptions, rewards, serviceTypes, supportRequests, users } from '../../db/schema.js';
import { businessDate } from '../../shared/time.js';
import type { Principal } from '../auth/service.js';
import { dayRange } from '../finance/daily-close.js';
import { mainOmsetSql, orderOmsetSql } from '../finance/ledger.js';
import { authorize } from '../rbac/policy.js';
import { loyaltyRule } from '../rewards/service.js';

/**
 * Two read-only Owner/Finance reports built from data that is already collected: how the free-shipping reward programme performs
 * (reward statistics) and a day-by-day / week-by-week business summary with a comparison to the period before. Money is the same
 * "omset" the dashboard shows (ongkir plus charges of completed orders); nothing here writes anything.
 */
const rewardQuery = z.object({ days: z.coerce.number().int().min(7).max(365).default(30) }).strict();
const summaryQuery = z.object({ period: z.enum(['harian', 'mingguan']).default('harian'), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).strict();

const DAY = 86_400_000;
const iso = (date: Date) => date.toISOString();
const percent = (part: number, whole: number): number | null => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : null);
const addDays = (date: string, days: number): string => businessDate(new Date(new Date(date + 'T12:00:00+07:00').getTime() + days * DAY));

export function createInsightReports(db: Database) {
  const finance = (principal: Principal) => authorize(db, principal.userId, principal.sessionId, 'settlements.read.all');

  /** Everything the summary shows for one stretch of time [start, end). */
  async function metrics(start: Date, end: Date) {
    const completedWhere = and(eq(orders.status, 'COMPLETED'), isNotNull(orders.completedAt), gte(orders.completedAt, start), lt(orders.completedAt, end));
    const [created] = await db.select({ total: sql<number>`count(*)::int` }).from(orders).where(and(gte(orders.createdAt, start), lt(orders.createdAt, end)));
    const [cancelled] = await db.select({ total: sql<number>`count(*)::int` }).from(orders).where(and(eq(orders.status, 'CANCELLED'), gte(orders.cancelledAt, start), lt(orders.cancelledAt, end)));
    const [done] = await db.select({
      total: sql<number>`count(*)::int`, omset: sql<number>`coalesce(sum(${orderOmsetSql}), 0)::float8`, commission: sql<number>`coalesce(sum(${orders.commissionAmount}), 0)::float8`,
      reward: sql<number>`coalesce(sum(${orders.rewardDiscountAmount}), 0)::float8`, drivers: sql<number>`count(distinct ${orders.assignedDriverId})::int`,
    }).from(orders).where(completedWhere);
    const [newCustomers] = await db.select({ total: sql<number>`count(*)::int` }).from(customers).where(and(gte(customers.createdAt, start), lt(customers.createdAt, end)));
    const [rating] = await db.select({ total: sql<number>`count(*)::int`, average: sql<number>`coalesce(avg(${ratings.score}), 0)::float` }).from(ratings)
      .where(and(eq(ratings.subjectType, 'DRIVER'), eq(ratings.visibility, 'VISIBLE'), gte(ratings.createdAt, start), lt(ratings.createdAt, end)));
    const [complaints] = await db.select({ total: sql<number>`count(*)::int` }).from(supportRequests).where(and(isNull(supportRequests.deletedAt), gte(supportRequests.createdAt, start), lt(supportRequests.createdAt, end)));
    const completed = done?.total ?? 0;
    const closed = completed + (cancelled?.total ?? 0);
    return {
      orders_created: created?.total ?? 0, completed, cancelled: cancelled?.total ?? 0, cancel_rate: percent(cancelled?.total ?? 0, closed), omset: done?.omset ?? 0, commission: done?.commission ?? 0,
      average_per_order: completed ? Math.round((done?.omset ?? 0) / completed) : 0, reward_discount: done?.reward ?? 0, active_drivers: done?.drivers ?? 0, new_customers: newCustomers?.total ?? 0,
      rating_average: rating?.total ? Math.round(rating.average * 10) / 10 : null, rating_count: rating?.total ?? 0, complaints: complaints?.total ?? 0,
    };
  }

  const delta = (current: number, previous: number) => ({ current, previous, change: current - previous, change_percent: previous > 0 ? Math.round(((current - previous) / previous) * 1000) / 10 : null });

  return {
    async summary(principal: Principal, query: z.infer<typeof summaryQuery>) {
      await finance(principal);
      const today = businessDate();
      const anchor = query.date && query.date <= today ? query.date : today;
      const weekly = query.period === 'mingguan';
      const length = weekly ? 7 : 1;
      // Both views end on the anchor day: "harian" is that day alone, "mingguan" is the 7 days up to and including it.
      const currentFrom = addDays(anchor, -(length - 1));
      const previousFrom = addDays(currentFrom, -length);
      const range = (from: string, days: number) => ({ start: dayRange(from).start, end: dayRange(addDays(from, days - 1)).end });
      const current = range(currentFrom, length);
      const fullPrevious = range(previousFrom, length);
      // Today is still running: compare it with the same elapsed time of the previous period, not with a whole finished day.
      const partial = anchor === today;
      const elapsed = Math.max(0, Date.now() - current.start.getTime());
      const previous = partial ? { start: fullPrevious.start, end: new Date(Math.min(fullPrevious.start.getTime() + elapsed, fullPrevious.end.getTime())) } : fullPrevious;
      const [now, before] = [await metrics(current.start, current.end), await metrics(previous.start, previous.end)];

      const services = await db.select({ name: serviceTypes.name, total: sql<number>`count(*)::int`, omset: sql<number>`coalesce(sum(${orderOmsetSql}), 0)::float8` })
        .from(orders).innerJoin(serviceTypes, eq(serviceTypes.id, orders.serviceTypeId)).where(and(eq(orders.status, 'COMPLETED'), gte(orders.completedAt, current.start), lt(orders.completedAt, current.end)))
        .groupBy(serviceTypes.name, serviceTypes.sortOrder).orderBy(serviceTypes.sortOrder);
      const topDrivers = await db.select({ code: drivers.driverCode, name: users.displayName, total: sql<number>`count(*)::int`, omset: sql<number>`coalesce(sum(${mainOmsetSql}), 0)::float8` })
        .from(orders).innerJoin(drivers, eq(drivers.id, orders.assignedDriverId)).innerJoin(users, eq(users.id, drivers.userId))
        .where(and(eq(orders.status, 'COMPLETED'), gte(orders.completedAt, current.start), lt(orders.completedAt, current.end))).groupBy(drivers.driverCode, users.displayName).orderBy(desc(sql`count(*)`), drivers.driverCode).limit(5);

      // The chart behind the comparison: seven days for the daily view, eight weeks for the weekly one.
      const points = weekly ? 8 : 7;
      const seriesRows = await db.select({
        day: sql<string>`to_char((${orders.completedAt} at time zone 'Asia/Jakarta')::date, 'YYYY-MM-DD')`, completed: sql<number>`count(*)::int`, omset: sql<number>`coalesce(sum(${orderOmsetSql}), 0)::float8`,
      }).from(orders).where(and(eq(orders.status, 'COMPLETED'), gte(orders.completedAt, dayRange(addDays(anchor, -(points * length - 1))).start), lt(orders.completedAt, current.end)))
        .groupBy(sql`(${orders.completedAt} at time zone 'Asia/Jakarta')::date`);
      const byDay = new Map(seriesRows.map((row) => [row.day, row]));
      const series = Array.from({ length: points }, (_, index) => {
        const from = addDays(anchor, -((points - index) * length - 1));
        const days = Array.from({ length }, (_, offset) => byDay.get(addDays(from, offset)));
        return { from, to: addDays(from, length - 1), completed: days.reduce((sum, row) => sum + (row?.completed ?? 0), 0), omset: days.reduce((sum, row) => sum + (row?.omset ?? 0), 0) };
      });

      return {
        period: query.period, anchor, partial, from: currentFrom, to: anchor, previous_from: previousFrom, previous_to: addDays(currentFrom, -1),
        comparison: {
          orders_created: delta(now.orders_created, before.orders_created), completed: delta(now.completed, before.completed), cancelled: delta(now.cancelled, before.cancelled), omset: delta(now.omset, before.omset),
          commission: delta(now.commission, before.commission), average_per_order: delta(now.average_per_order, before.average_per_order), active_drivers: delta(now.active_drivers, before.active_drivers),
          new_customers: delta(now.new_customers, before.new_customers), complaints: delta(now.complaints, before.complaints), reward_discount: delta(now.reward_discount, before.reward_discount),
        },
        cancel_rate: { current: now.cancel_rate, previous: before.cancel_rate }, rating: { current: now.rating_average, previous: before.rating_average, count: now.rating_count },
        services, top_drivers: topDrivers, series,
      };
    },

    /** How the free-shipping programme performs: how many reward-earning customers actually open the invoice, claim, and spend the reward. */
    async rewardStats(principal: Principal, query: z.infer<typeof rewardQuery>) {
      await finance(principal);
      const now = new Date();
      const since = new Date(now.getTime() - query.days * DAY);
      const rule = await loyaltyRule(db);

      const [invoices] = await db.select({
        total: sql<number>`count(*)::int`, viewed: sql<number>`count(${orderPortalLinks.firstViewedAt})::int`, visits: sql<number>`coalesce(sum(${orderPortalLinks.viewCount}), 0)::float8`,
      }).from(orderPortalLinks).innerJoin(orders, eq(orders.id, orderPortalLinks.orderId)).where(and(gte(orders.createdAt, since), isNull(orders.deletedAt)));
      const [earned] = await db.select({ total: sql<number>`count(*)::int`, amount: sql<number>`coalesce(sum(${rewards.amount}), 0)::float8`, converted: sql<number>`count(*) filter (where ${rewards.status} in ('CLAIMED', 'REDEEMED') or ${rewards.claimedAt} is not null)::int` })
        .from(rewards).where(gte(rewards.earnedAt, since));
      const [claimed] = await db.select({ total: sql<number>`count(*)::int`, amount: sql<number>`coalesce(sum(${rewards.amount}), 0)::float8`, hours: sql<number | null>`avg(extract(epoch from (${rewards.claimedAt} - ${rewards.earnedAt})) / 3600)::float` })
        .from(rewards).where(and(isNotNull(rewards.claimedAt), gte(rewards.claimedAt, since)));
      const [redeemed] = await db.select({ total: sql<number>`count(*)::int`, amount: sql<number>`coalesce(sum(${rewardRedemptions.discountAmount}), 0)::float8` }).from(rewardRedemptions).where(and(eq(rewardRedemptions.status, 'APPLIED'), gte(rewardRedemptions.createdAt, since)));
      const [expired] = await db.select({ total: sql<number>`count(*)::int`, amount: sql<number>`coalesce(sum(${rewards.amount}), 0)::float8` }).from(rewards).where(and(eq(rewards.status, 'EXPIRED'), isNotNull(rewards.expiresAt), gte(rewards.expiresAt, since)));
      const outstanding = await db.select({ status: rewards.status, total: sql<number>`count(*)::int`, amount: sql<number>`coalesce(sum(${rewards.amount}), 0)::float8` }).from(rewards)
        .where(and(sql`${rewards.status} in ('AVAILABLE', 'CLAIMED')`, sql`(${rewards.expiresAt} is null or ${rewards.expiresAt} > now())`)).groupBy(rewards.status);
      const open = (status: string) => outstanding.find((row) => row.status === status) ?? { total: 0, amount: 0 };

      let progress: { orders: number; customers: number }[] = [];
      if (rule) {
        const rows = (await db.execute(sql`
          select n::int as orders, count(*)::int as customers from (
            select o.customer_id, count(*) as n from orders o
            left join (select customer_id, max(earned_at) as last_earned from rewards group by customer_id) r on r.customer_id = o.customer_id
            where o.status = 'COMPLETED' and o.deleted_at is null and o.completed_at >= now() - (${rule.windowDays}::int * interval '1 day') and (r.last_earned is null or o.completed_at > r.last_earned)
            group by o.customer_id) per_customer
          where n < ${rule.minOrders}::int group by n order by n`)) as unknown as { orders: number; customers: number }[];
        progress = rows.map((row) => ({ orders: Number(row.orders), customers: Number(row.customers) }));
      }

      // Weekly funnel for the period: rewards earned vs claimed vs spent, oldest week first.
      const weeks = Math.min(13, Math.max(1, Math.ceil(query.days / 7)));
      const weekly = [];
      for (let index = weeks - 1; index >= 0; index -= 1) {
        const to = new Date(now.getTime() - index * 7 * DAY);
        const from = new Date(to.getTime() - 7 * DAY);
        const [e] = await db.select({ total: sql<number>`count(*)::int` }).from(rewards).where(and(gte(rewards.earnedAt, from), lt(rewards.earnedAt, to)));
        const [c] = await db.select({ total: sql<number>`count(*)::int` }).from(rewards).where(and(isNotNull(rewards.claimedAt), gte(rewards.claimedAt, from), lt(rewards.claimedAt, to)));
        const [r] = await db.select({ total: sql<number>`count(*)::int`, amount: sql<number>`coalesce(sum(${rewardRedemptions.discountAmount}), 0)::float8` }).from(rewardRedemptions).where(and(eq(rewardRedemptions.status, 'APPLIED'), gte(rewardRedemptions.createdAt, from), lt(rewardRedemptions.createdAt, to)));
        weekly.push({ from: businessDate(from), to: businessDate(new Date(to.getTime() - 1)), earned: e?.total ?? 0, claimed: c?.total ?? 0, redeemed: r?.total ?? 0, discount: r?.amount ?? 0 });
      }

      return {
        generated_at: iso(now), days: query.days,
        program: rule ? { name: rule.name, min_orders: rule.minOrders, window_days: rule.windowDays, reward_percent: Number(rule.rewardPercent), validity_days: rule.validityDays } : null,
        invoices: { sent: invoices?.total ?? 0, opened: invoices?.viewed ?? 0, open_rate: percent(invoices?.viewed ?? 0, invoices?.total ?? 0), visits: invoices?.visits ?? 0 },
        rewards: {
          earned: earned?.total ?? 0, earned_amount: earned?.amount ?? 0, claimed: claimed?.total ?? 0, claimed_amount: claimed?.amount ?? 0, redeemed: redeemed?.total ?? 0, redeemed_amount: redeemed?.amount ?? 0,
          expired: expired?.total ?? 0, expired_amount: expired?.amount ?? 0, claim_rate: percent(earned?.converted ?? 0, earned?.total ?? 0), average_hours_to_claim: claimed?.hours === null || claimed?.hours === undefined ? null : Math.round(claimed.hours * 10) / 10,
        },
        outstanding: { available: open('AVAILABLE'), claimed_waiting_order: open('CLAIMED') },
        progress, weekly,
      };
    },
  };
}

type Authenticate = (request: FastifyRequest) => Promise<Principal>;

export function registerInsightReportRoutes(app: FastifyInstance, db: Database, authenticate: Authenticate) {
  const service = createInsightReports(db);
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  app.get('/api/v1/admin/reports/ringkasan', async (request) => envelope(request, await service.summary(await authenticate(request), summaryQuery.parse(request.query))));
  app.get('/api/v1/admin/reports/reward-stats', async (request) => envelope(request, await service.rewardStats(await authenticate(request), rewardQuery.parse(request.query))));
  return service;
}

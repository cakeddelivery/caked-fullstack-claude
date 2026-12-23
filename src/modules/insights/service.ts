import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, desc, eq, gte, ilike, inArray, isNotNull, isNull, lt, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Database } from '../../db/client.js';
import { customers, driverAttendance, driverBalanceEntries, drivers, driverStatusEvents, orders, ratingConfigs, ratings, rewardRules, users } from '../../db/schema.js';
import { createCache } from '../../shared/cache.js';
import { writeAudit } from '../../shared/audit.js';
import { AppError } from '../../shared/errors.js';
import { countRows, decodeCursor, pageOf, pageQuery, pageOffset } from '../../shared/pagination.js';
import { phoneSearchDigits } from '../../shared/security.js';
import { businessDate } from '../../shared/time.js';
import type { Principal } from '../auth/service.js';
import { requireOwnDriver } from '../drivers/access.js';
import { authorize } from '../rbac/policy.js';
import { customerRewardSummaries } from '../rewards/service.js';
import { refreshDriverQuality, suspiciousRatings } from '../ratings/quality.js';

const like = (value: string) => '%' + value.replace(/[%_\\]/g, '') + '%';
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const round1 = (value: number) => Math.round(value * 10) / 10;
/** Completed orders a driver needs before a rating is shown (Owner, 6 Okt 2026). */
const RATING_MIN_ORDERS = 50;

/** Purple share of the check-in photo that counts as "wearing the jacket" (Owner decision, 28 Sep 2026; since 20 Okt 2026
 * the photo is a plain yes/no against this threshold, not a proportional score). */
export const DRESSCODE_FULL_PERCENT = 40;
/** The jacket score looks at the last 14 days of check-in photos and needs at least 7 measured days before it counts;
 * with fewer it stays neutral (Owner approved 20 Okt 2026). */
export const DRESSCODE_WINDOW_DAYS = 14;
export const DRESSCODE_MIN_DAYS = 7;

export const ratingConfigSchema = z.object({
  period_days: z.number().int().min(7).max(365), weight_customer: z.number().int().min(0).max(100), weight_performance: z.number().int().min(0).max(100), weight_professional: z.number().int().min(0).max(100),
  target_on_bid_days: z.number().int().min(1).max(366), target_orders: z.number().int().min(1).max(100_000), status: z.enum(['ACTIVE', 'INACTIVE']),
}).strict().refine((value) => value.weight_customer + value.weight_performance + value.weight_professional > 0, { message: 'Total bobot harus lebih dari 0.', path: ['weight_customer'] });
export const loyaltySchema = z.object({
  name: z.string().trim().min(3).max(80), min_orders: z.number().int().min(1).max(1000), window_days: z.number().int().min(1).max(730), reward_percent: z.number().min(0).max(100),
  round_to: z.number().int().min(1).max(100_000), validity_days: z.number().int().min(1).max(730).nullable(), status: z.enum(['ACTIVE', 'INACTIVE']),
}).strict();
const reviewsQuery = pageQuery.extend({ driver_id: z.string().uuid().optional() });
const driversQuery = pageQuery.extend({ q: z.string().trim().max(80).optional() });
const customersQuery = pageQuery.extend({
  q: z.string().trim().max(80).optional(),
  account: z.enum(['REGISTERED', 'GUEST']).optional(), orders: z.enum(['HAS', 'NONE']).optional(), reward: z.enum(['AVAILABLE', 'CLAIMED']).optional(), region: z.string().trim().max(120).optional(),
});

type Config = typeof ratingConfigs.$inferSelect;

// One row globally, read on every rating computation. Module-scope so every createInsightService(...)
// instantiation (the main app's, and the one bulk-import makes per request) shares one cache; invalidated by
// setConfig below and by the 'rating' bulk-import sheet, which writes through setConfig too.
const ratingConfigCache = createCache<Config>();
export function invalidateRatingConfigCache(): void { ratingConfigCache.clear(); }

export function createInsightService(db: Database) {
  async function config(): Promise<Config> {
    return ratingConfigCache.getOrLoad('singleton', db, async () => {
      const [existing] = await db.select().from(ratingConfigs).limit(1);
      if (existing) return existing;
      const [created] = await db.insert(ratingConfigs).values({}).returning();
      return created!;
    });
  }

  const configView = (row: Config) => ({
    period_days: row.periodDays, weight_customer: row.weightCustomer, weight_performance: row.weightPerformance, weight_professional: row.weightProfessional,
    target_on_bid_days: row.targetOnBidDays, target_orders: row.targetOrders, status: row.status,
  });

  type CompositeParts = {
    ratedTotal: number; ratedAverage: number; onBidDays: number; orderCount: number; cancelled: number;
    rewardDaysTotal: number; checkedIn: number; complete: number; measured: { date: string; percent: number }[]; lifetimeTotal: number;
  };

  /**
   * Pure scoring step shared by `composite` (one driver, e.g. the driver's own rating screen) and `compositeMany`
   * (a whole page of drivers at once, for the admin Laporan Performa list) — same business rules either way, just
   * fed from a single-driver query or a batched/grouped one (Owner audit 12 Okt 2026: the per-row version was
   * 7 queries x N drivers per page).
   */
  function scoreFromParts(parts: CompositeParts, cfg: Config) {
    const { ratedTotal, ratedAverage, onBidDays, orderCount, cancelled, rewardDaysTotal, checkedIn, complete, measured, lifetimeTotal } = parts;
    // Owner, 6 Okt 2026: a driver with fewer than 50 completed orders in all has no rating yet.
    const ratedEnough = lifetimeTotal >= RATING_MIN_ORDERS;
    // Owner decision, 29 Sep 2026: a driver with no history at all (no rating, no ON BID day, no completed or
    // cancelled order, no attendance) has not earned a score yet, so the UI shows "Belum ada rating" instead of a
    // number. Neutral midpoints below only apply once the driver has SOME data to average against.
    const hasHistory = ratedTotal > 0 || onBidDays > 0 || orderCount > 0 || cancelled > 0 || checkedIn > 0 || measured.length > 0;
    if (!hasHistory) {
      return {
        score: null, customer: null, performance: null, professional: null, period_days: cfg.periodDays,
        counts: { rating_count: 0, on_bid_days: 0, completed_orders: 0, reward_days: 0, driver_cancelled: 0, attendance_days: 0, attendance_complete_days: 0, dresscode_measured_days: 0, dresscode_jacket_days: 0 },
      };
    }

    const customer = ratedTotal > 0 ? ratedAverage : 3;
    const onBidScore = clamp(onBidDays / cfg.targetOnBidDays, 0, 1) * 5;
    const orderScore = clamp(orderCount / cfg.targetOrders, 0, 1) * 5;
    const rewardScore = onBidDays > 0 ? clamp(rewardDaysTotal / onBidDays, 0, 1) * 5 : 2.5;
    const performance = 0.4 * onBidScore + 0.35 * orderScore + 0.25 * rewardScore;
    const attendanceScore = checkedIn > 0 ? (complete / checkedIn) * 5 : 2.5;
    const completionScore = orderCount + cancelled > 0 ? (orderCount / (orderCount + cancelled)) * 5 : 2.5;
    // Dresscode (Owner decisions, 28 Sep and 20 Okt 2026): half of Profesionalitas, from how often the driver wore the
    // jacket. A day counts as "jacket" when the purple share of the check-in photo reaches DRESSCODE_FULL_PERCENT; the
    // score is the share of such days over the last DRESSCODE_WINDOW_DAYS, and stays neutral until DRESSCODE_MIN_DAYS
    // days have been measured.
    const windowStart = businessDate(new Date(Date.now() - DRESSCODE_WINDOW_DAYS * 24 * 60 * 60 * 1000));
    const recent = measured.filter((row) => row.date >= windowStart);
    const jacketDays = recent.filter((row) => row.percent >= DRESSCODE_FULL_PERCENT).length;
    const dresscodeScore = recent.length >= DRESSCODE_MIN_DAYS ? (jacketDays / recent.length) * 5 : 2.5;
    const professional = 0.5 * dresscodeScore + 0.25 * attendanceScore + 0.25 * completionScore;
    const weights = cfg.weightCustomer + cfg.weightPerformance + cfg.weightProfessional;
    const score = weights > 0 ? clamp((cfg.weightCustomer * customer + cfg.weightPerformance * performance + cfg.weightProfessional * professional) / weights, 0, 5) : 0;
    return {
      // Under 50 completed orders the score is withheld and the driver sees "Belum ada rating" (Owner, 6 Okt 2026).
      score: ratedEnough ? round1(score) : null, customer: round1(customer), performance: round1(performance), professional: round1(professional), period_days: cfg.periodDays,
      counts: { rating_count: ratedTotal, on_bid_days: onBidDays, completed_orders: orderCount, reward_days: rewardDaysTotal, driver_cancelled: cancelled, attendance_days: checkedIn, attendance_complete_days: complete, dresscode_measured_days: recent.length, dresscode_jacket_days: jacketDays },
    };
  }

  /**
   * Composite driver score (legacy "Rating 3 Poin") over the configured period:
   * customer rating, performance (ON BID days, completed orders, reward days) and professionalism
   * (attendance completeness and orders not cancelled by the driver). Neutral values apply when there is no data.
   */
  async function composite(driverId: string, cfg: Config) {
    const since = new Date(Date.now() - cfg.periodDays * 24 * 60 * 60 * 1000);
    const sinceDate = businessDate(since);
    const [rated] = await db.select({ total: sql<number>`count(*)::int`, average: sql<number>`coalesce(avg(${ratings.score}), 0)::float` }).from(ratings)
      .where(and(eq(ratings.subjectType, 'DRIVER'), eq(ratings.subjectId, driverId), eq(ratings.visibility, 'VISIBLE'), gte(ratings.createdAt, since)));
    const events = await db.select({ at: driverStatusEvents.occurredAt }).from(driverStatusEvents).where(and(eq(driverStatusEvents.driverId, driverId), eq(driverStatusEvents.toState, 'ON_BID'), gte(driverStatusEvents.occurredAt, since)));
    const onBidDays = new Set(events.map((row) => businessDate(row.at))).size;
    const [done] = await db.select({ total: sql<number>`count(*)::int` }).from(orders).where(and(eq(orders.assignedDriverId, driverId), eq(orders.status, 'COMPLETED'), gte(orders.completedAt, since)));
    const [driverCancelled] = await db.select({ total: sql<number>`count(*)::int` }).from(orders).where(and(eq(orders.assignedDriverId, driverId), eq(orders.status, 'CANCELLED'), eq(orders.cancelledByType, 'DRIVER'), gte(orders.cancelledAt, since)));
    const [rewardDays] = await db.select({ total: sql<number>`count(distinct ${driverBalanceEntries.businessDate})::int` }).from(driverBalanceEntries).where(and(eq(driverBalanceEntries.driverId, driverId), eq(driverBalanceEntries.entryType, 'DAILY_REWARD'), gte(driverBalanceEntries.businessDate, sinceDate)));
    const attendance = await db.select({ date: driverAttendance.businessDate, type: driverAttendance.attendanceType, purple: driverAttendance.dresscodePurplePercent }).from(driverAttendance).where(and(eq(driverAttendance.driverId, driverId), gte(driverAttendance.businessDate, sinceDate)));
    const byDay = new Map<string, Set<string>>();
    for (const row of attendance) byDay.set(row.date, (byDay.get(row.date) ?? new Set()).add(row.type));
    const checkedIn = [...byDay.values()].filter((types) => types.has('CHECK_IN')).length;
    const complete = [...byDay.values()].filter((types) => types.has('CHECK_IN') && types.has('CHECK_OUT')).length;
    const [lifetime] = await db.select({ total: sql<number>`count(*)::int` }).from(orders).where(and(eq(orders.assignedDriverId, driverId), eq(orders.status, 'COMPLETED')));
    const measured = attendance.filter((row) => row.type === 'CHECK_IN' && row.purple !== null).map((row) => ({ date: row.date, percent: row.purple! }));
    return scoreFromParts({
      ratedTotal: rated?.total ?? 0, ratedAverage: rated?.average ?? 0, onBidDays, orderCount: done?.total ?? 0, cancelled: driverCancelled?.total ?? 0,
      rewardDaysTotal: rewardDays?.total ?? 0, checkedIn, complete, measured, lifetimeTotal: lifetime?.total ?? 0,
    }, cfg);
  }

  /** Batched form of `composite` for a whole page of drivers — same 7 shapes of query, grouped by driver instead of repeated per driver. */
  async function compositeMany(driverIds: string[], cfg: Config): Promise<Map<string, ReturnType<typeof scoreFromParts>>> {
    const result = new Map<string, ReturnType<typeof scoreFromParts>>();
    if (driverIds.length === 0) return result;
    const since = new Date(Date.now() - cfg.periodDays * 24 * 60 * 60 * 1000);
    const sinceDate = businessDate(since);

    const ratedRows = await db.select({ driverId: ratings.subjectId, total: sql<number>`count(*)::int`, average: sql<number>`coalesce(avg(${ratings.score}), 0)::float` }).from(ratings)
      .where(and(eq(ratings.subjectType, 'DRIVER'), inArray(ratings.subjectId, driverIds), eq(ratings.visibility, 'VISIBLE'), gte(ratings.createdAt, since)))
      .groupBy(ratings.subjectId);
    const ratedByDriver = new Map(ratedRows.map((row) => [row.driverId, row]));

    const eventRows = await db.select({ driverId: driverStatusEvents.driverId, at: driverStatusEvents.occurredAt }).from(driverStatusEvents)
      .where(and(inArray(driverStatusEvents.driverId, driverIds), eq(driverStatusEvents.toState, 'ON_BID'), gte(driverStatusEvents.occurredAt, since)));
    const onBidDaysByDriver = new Map<string, Set<string>>();
    for (const row of eventRows) {
      const set = onBidDaysByDriver.get(row.driverId) ?? new Set<string>();
      set.add(businessDate(row.at));
      onBidDaysByDriver.set(row.driverId, set);
    }

    const doneRows = await db.select({ driverId: orders.assignedDriverId, total: sql<number>`count(*)::int` }).from(orders)
      .where(and(inArray(orders.assignedDriverId, driverIds), eq(orders.status, 'COMPLETED'), gte(orders.completedAt, since)))
      .groupBy(orders.assignedDriverId);
    const doneByDriver = new Map(doneRows.map((row) => [row.driverId as string, row.total]));

    const cancelledRows = await db.select({ driverId: orders.assignedDriverId, total: sql<number>`count(*)::int` }).from(orders)
      .where(and(inArray(orders.assignedDriverId, driverIds), eq(orders.status, 'CANCELLED'), eq(orders.cancelledByType, 'DRIVER'), gte(orders.cancelledAt, since)))
      .groupBy(orders.assignedDriverId);
    const cancelledByDriver = new Map(cancelledRows.map((row) => [row.driverId as string, row.total]));

    const rewardRows = await db.select({ driverId: driverBalanceEntries.driverId, total: sql<number>`count(distinct ${driverBalanceEntries.businessDate})::int` }).from(driverBalanceEntries)
      .where(and(inArray(driverBalanceEntries.driverId, driverIds), eq(driverBalanceEntries.entryType, 'DAILY_REWARD'), gte(driverBalanceEntries.businessDate, sinceDate)))
      .groupBy(driverBalanceEntries.driverId);
    const rewardDaysByDriver = new Map(rewardRows.map((row) => [row.driverId, row.total]));

    const attendanceRows = await db.select({ driverId: driverAttendance.driverId, date: driverAttendance.businessDate, type: driverAttendance.attendanceType, purple: driverAttendance.dresscodePurplePercent }).from(driverAttendance)
      .where(and(inArray(driverAttendance.driverId, driverIds), gte(driverAttendance.businessDate, sinceDate)));
    const attendanceByDriver = new Map<string, typeof attendanceRows>();
    for (const row of attendanceRows) {
      const list = attendanceByDriver.get(row.driverId);
      if (list) list.push(row); else attendanceByDriver.set(row.driverId, [row]);
    }

    const lifetimeRows = await db.select({ driverId: orders.assignedDriverId, total: sql<number>`count(*)::int` }).from(orders)
      .where(and(inArray(orders.assignedDriverId, driverIds), eq(orders.status, 'COMPLETED')))
      .groupBy(orders.assignedDriverId);
    const lifetimeByDriver = new Map(lifetimeRows.map((row) => [row.driverId as string, row.total]));

    for (const driverId of driverIds) {
      const rated = ratedByDriver.get(driverId);
      const attendance = attendanceByDriver.get(driverId) ?? [];
      const byDay = new Map<string, Set<string>>();
      for (const row of attendance) byDay.set(row.date, (byDay.get(row.date) ?? new Set()).add(row.type));
      const checkedIn = [...byDay.values()].filter((types) => types.has('CHECK_IN')).length;
      const complete = [...byDay.values()].filter((types) => types.has('CHECK_IN') && types.has('CHECK_OUT')).length;
      const measured = attendance.filter((row) => row.type === 'CHECK_IN' && row.purple !== null).map((row) => ({ date: row.date, percent: row.purple! }));
      result.set(driverId, scoreFromParts({
        ratedTotal: rated?.total ?? 0, ratedAverage: rated?.average ?? 0, onBidDays: onBidDaysByDriver.get(driverId)?.size ?? 0,
        orderCount: doneByDriver.get(driverId) ?? 0, cancelled: cancelledByDriver.get(driverId) ?? 0, rewardDaysTotal: rewardDaysByDriver.get(driverId) ?? 0,
        checkedIn, complete, measured, lifetimeTotal: lifetimeByDriver.get(driverId) ?? 0,
      }, cfg));
    }
    return result;
  }

  return {
    async getConfig(principal: Principal) {
      await authorize(db, principal.userId, principal.sessionId, 'masterdata.read');
      return configView(await config());
    },
    async setConfig(principal: Principal, input: z.infer<typeof ratingConfigSchema>, requestId: string) {
      const actor = await authorize(db, principal.userId, principal.sessionId, 'masterdata.manage', true);
      const current = await config();
      const [updated] = await db.update(ratingConfigs).set({
        periodDays: input.period_days, weightCustomer: input.weight_customer, weightPerformance: input.weight_performance, weightProfessional: input.weight_professional,
        targetOnBidDays: input.target_on_bid_days, targetOrders: input.target_orders, status: input.status, updatedAt: new Date(),
      }).where(eq(ratingConfigs.id, current.id)).returning();
      await writeAudit(db, { correlationId: requestId, actorId: actor.user.id, action: 'master.rating_config.updated', entityType: 'rating_config', entityId: current.id, before: configView(current), after: input });
      invalidateRatingConfigCache();
      return configView(updated!);
    },

    async ownRating(principal: Principal) {
      const { driver } = await requireOwnDriver(db, principal, 'drivers.profile.read.own');
      const cfg = await config();
      return { active: cfg.status === 'ACTIVE', ...(await composite(driver.id, cfg)) };
    },

    async driverScores(principal: Principal, query: { q?: string | undefined; limit: number; cursor?: string | undefined }) {
      await authorize(db, principal.userId, principal.sessionId, 'drivers.read.all');
      const cfg = await config();
      const cursor = decodeCursor(query.cursor);
      const rows = await db.select({ id: drivers.id, driver_code: drivers.driverCode, full_name: users.displayName, created_at: drivers.createdAt }).from(drivers).innerJoin(users, eq(users.id, drivers.userId))
        .where(and(isNull(drivers.deletedAt), eq(drivers.verificationStatus, 'VERIFIED'), query.q ? or(ilike(users.displayName, like(query.q)), ilike(drivers.driverCode, like(query.q))) : undefined,
          cursor ? or(lt(drivers.createdAt, new Date(cursor.t)), and(eq(drivers.createdAt, new Date(cursor.t)), lt(drivers.id, cursor.id))) : undefined))
        .orderBy(desc(drivers.createdAt), desc(drivers.id)).limit(query.limit + 1).offset(pageOffset(query));
      const pageRows = rows.slice(0, query.limit);
      const scoreByDriver = await compositeMany(pageRows.map((row) => row.id), cfg);
      const scored = pageRows.map((row) => ({ ...row, ...scoreByDriver.get(row.id)! }));
      const page = pageOf(rows, query.limit, (row) => ({ t: row.created_at.toISOString(), id: row.id }));
      return { data: scored, page: page.page, active: cfg.status === 'ACTIVE' };
    },

    async reviews(principal: Principal, query: { driver_id?: string | undefined; limit: number; cursor?: string | undefined }) {
      await authorize(db, principal.userId, principal.sessionId, 'drivers.read.all');
      const cursor = decodeCursor(query.cursor);
      const rows = await db.select({ id: ratings.id, score: ratings.score, review: ratings.review, visibility: ratings.visibility, reason_code: ratings.reasonCode, created_at: ratings.createdAt, edited_at: ratings.editedAt, previous_score: ratings.previousScore, previous_review: ratings.previousReview, order_code: orders.orderCode, customer_name: orders.customerNameSnapshot, driver_id: drivers.id, driver_code: drivers.driverCode, full_name: users.displayName })
        .from(ratings).innerJoin(orders, eq(orders.id, ratings.orderId)).innerJoin(drivers, eq(drivers.id, ratings.subjectId)).innerJoin(users, eq(users.id, drivers.userId))
        .where(and(eq(ratings.subjectType, 'DRIVER'), query.driver_id ? eq(ratings.subjectId, query.driver_id) : undefined,
          cursor ? or(lt(ratings.createdAt, new Date(cursor.t)), and(eq(ratings.createdAt, new Date(cursor.t)), lt(ratings.id, cursor.id))) : undefined))
        .orderBy(desc(ratings.createdAt), desc(ratings.id)).limit(query.limit + 1).offset(pageOffset(query));
      return pageOf(rows, query.limit, (row) => ({ t: row.created_at.toISOString(), id: row.id }));
    },

    /** Hide or show one customer rating (Cak Ed, 16 Nov 2026): the driver's rating and quality score are recomputed at once. */
    async setRatingVisibility(principal: Principal, ratingId: string, visible: boolean, requestId: string) {
      const actor = await authorize(db, principal.userId, principal.sessionId, 'drivers.manage');
      return db.transaction(async (tx) => {
        const [row] = await tx.select({ id: ratings.id, subjectId: ratings.subjectId, visibility: ratings.visibility }).from(ratings).where(and(eq(ratings.id, ratingId), eq(ratings.subjectType, 'DRIVER'))).for('update');
        if (!row) throw new AppError(404, 'NOT_FOUND', 'Penilaian tidak ditemukan.');
        const next = visible ? 'VISIBLE' : 'HIDDEN';
        if (row.visibility !== next) {
          await tx.update(ratings).set({ visibility: next }).where(eq(ratings.id, ratingId));
          await refreshDriverQuality(tx, [row.subjectId]);
          await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: visible ? 'rating.shown' : 'rating.hidden', entityType: 'rating', entityId: ratingId, before: { visibility: row.visibility }, after: { visibility: next } });
        }
        return { id: ratingId, visibility: next };
      });
    },

    async ratingFlags(principal: Principal) {
      await authorize(db, principal.userId, principal.sessionId, 'drivers.read.all');
      return suspiciousRatings(db);
    },

    // ---- Customers and loyalty program ------------------------------------------------------------
    async customers(principal: Principal, query: { q?: string | undefined; account?: 'REGISTERED' | 'GUEST' | undefined; orders?: 'HAS' | 'NONE' | undefined; reward?: 'AVAILABLE' | 'CLAIMED' | undefined; region?: string | undefined; limit: number; cursor?: string | undefined }) {
      await authorize(db, principal.userId, principal.sessionId, 'orders.read.all');
      const cursor = decodeCursor(query.cursor);
      const phoneNeedle = query.q ? phoneSearchDigits(query.q) : null;
      const filter = and(isNull(customers.deletedAt),
        query.account === 'REGISTERED' ? isNotNull(customers.userId) : query.account === 'GUEST' ? isNull(customers.userId) : undefined,
        query.orders === 'HAS' ? sql`exists (select 1 from orders o where o.customer_id = "customers"."id")` : query.orders === 'NONE' ? sql`not exists (select 1 from orders o where o.customer_id = "customers"."id")` : undefined,
        query.reward ? sql`exists (select 1 from rewards r where r.customer_id = "customers"."id" and r.status = ${query.reward} and (r.expires_at is null or r.expires_at > now()))` : undefined,
        query.region ? ilike(customers.regionName, like(query.region)) : undefined,
        query.q ? or(ilike(customers.name, like(query.q)), ilike(customers.whatsappNumber, like(query.q)), phoneNeedle ? ilike(customers.whatsappNumber, like(phoneNeedle)) : undefined) : undefined);
      const rows = await db.select({
        id: customers.id, name: customers.name, whatsapp_number: customers.whatsappNumber, created_at: customers.createdAt,
        address: customers.address, region_name: customers.regionName, has_account: sql<boolean>`${customers.userId} is not null`,
        completed_orders: sql<number>`(select count(*)::int from orders o where o.customer_id = "customers"."id" and o.status = 'COMPLETED')`,
        last_order_at: sql<Date | null>`(select max(o.created_at) from orders o where o.customer_id = "customers"."id")`,
      }).from(customers).where(and(filter,
        cursor ? or(lt(customers.createdAt, new Date(cursor.t)), and(eq(customers.createdAt, new Date(cursor.t)), lt(customers.id, cursor.id))) : undefined))
        .orderBy(desc(customers.createdAt), desc(customers.id)).limit(query.limit + 1).offset(pageOffset(query));
      const page = pageOf(rows, query.limit, (row) => ({ t: row.created_at.toISOString(), id: row.id }));
      const rewardByCustomer = await customerRewardSummaries(db, page.data.map((row) => row.id));
      const withRewards = page.data.map((row) => ({ ...row, reward: rewardByCustomer.get(row.id)! }));
      return { data: withRewards, page: { ...page.page, total: await countRows(db, customers, filter) } };
    },

    async getLoyalty(principal: Principal) {
      await authorize(db, principal.userId, principal.sessionId, 'masterdata.read');
      const [rule] = await db.select().from(rewardRules).where(eq(rewardRules.code, 'FREE_SHIPPING_LOYALTY'));
      if (!rule) return null;
      return { name: rule.name, min_orders: rule.minOrders, window_days: rule.windowDays, reward_percent: Number(rule.rewardPercent), round_to: rule.roundTo, validity_days: rule.validityDays, status: rule.status };
    },
    async setLoyalty(principal: Principal, input: z.infer<typeof loyaltySchema>, requestId: string) {
      const actor = await authorize(db, principal.userId, principal.sessionId, 'masterdata.manage', true);
      const [rule] = await db.select().from(rewardRules).where(eq(rewardRules.code, 'FREE_SHIPPING_LOYALTY'));
      if (!rule) throw new AppError(404, 'NOT_FOUND', 'Program loyalty belum tersedia.');
      const [updated] = await db.update(rewardRules).set({ name: input.name, minOrders: input.min_orders, windowDays: input.window_days, rewardPercent: String(input.reward_percent), roundTo: input.round_to, validityDays: input.validity_days, status: input.status, updatedAt: new Date() }).where(eq(rewardRules.id, rule.id)).returning();
      await writeAudit(db, { correlationId: requestId, actorId: actor.user.id, action: 'master.loyalty.updated', entityType: 'reward_rule', entityId: rule.id, before: { min_orders: rule.minOrders, window_days: rule.windowDays, reward_percent: Number(rule.rewardPercent), validity_days: rule.validityDays }, after: input });
      return { name: updated!.name, min_orders: updated!.minOrders, window_days: updated!.windowDays, reward_percent: Number(updated!.rewardPercent), round_to: updated!.roundTo, validity_days: updated!.validityDays, status: updated!.status };
    },
  };
}

type Authenticate = (request: FastifyRequest) => Promise<Principal>;

export function registerInsightRoutes(app: FastifyInstance, db: Database, authenticate: Authenticate) {
  const service = createInsightService(db);
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  const paged = (request: FastifyRequest, result: { data: unknown; page: unknown }) => ({ data: result.data, meta: { request_id: request.id, page: result.page } });

  app.get('/api/v1/driver/rating', async (request) => envelope(request, await service.ownRating(await authenticate(request))));
  app.get('/api/v1/admin/rating-config', async (request) => envelope(request, await service.getConfig(await authenticate(request))));
  app.put('/api/v1/admin/rating-config', async (request) => envelope(request, await service.setConfig(await authenticate(request), ratingConfigSchema.parse(request.body), request.id)));
  app.get('/api/v1/admin/ratings/drivers', async (request) => {
    const result = await service.driverScores(await authenticate(request), driversQuery.parse(request.query));
    return { data: result.data, meta: { request_id: request.id, page: result.page, rating_active: result.active } };
  });
  app.get('/api/v1/admin/ratings/reviews', async (request) => paged(request, await service.reviews(await authenticate(request), reviewsQuery.parse(request.query))));
  app.post('/api/v1/admin/ratings/:rating_id/visibility', async (request) => {
    const { rating_id } = z.object({ rating_id: z.string().uuid() }).parse(request.params);
    const body = z.object({ visible: z.boolean() }).strict().parse(request.body);
    return envelope(request, await service.setRatingVisibility(await authenticate(request), rating_id, body.visible, request.id));
  });
  app.get('/api/v1/admin/ratings/flags', async (request) => envelope(request, await service.ratingFlags(await authenticate(request))));
  app.get('/api/v1/admin/customers', async (request) => paged(request, await service.customers(await authenticate(request), customersQuery.parse(request.query))));
  app.get('/api/v1/admin/loyalty', async (request) => envelope(request, await service.getLoyalty(await authenticate(request))));
  app.put('/api/v1/admin/loyalty', async (request) => envelope(request, await service.setLoyalty(await authenticate(request), loyaltySchema.parse(request.body), request.id)));
}

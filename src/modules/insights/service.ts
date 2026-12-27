import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, desc, eq, ilike, isNotNull, isNull, lt, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Database } from '../../db/client.js';
import { customers, drivers, orders, ratingConfigs, ratings, rewardRules, users } from '../../db/schema.js';
import { createCache } from '../../shared/cache.js';
import { writeAudit } from '../../shared/audit.js';
import { AppError } from '../../shared/errors.js';
import { countRows, decodeCursor, pageOf, pageQuery, pageOffset } from '../../shared/pagination.js';
import { phoneSearchDigits } from '../../shared/security.js';
import type { Principal } from '../auth/service.js';
import { requireOwnDriver } from '../drivers/access.js';
import { authorize } from '../rbac/policy.js';
import { customerRewardSummaries } from '../rewards/service.js';
import { refreshDriverQuality, suspiciousRatings } from '../ratings/quality.js';
import { loadDriverScores } from './driver-scores.js';
import { PERFORMANCE_SHARES, PROFESSIONAL_SHARES } from './rating-score.js';

const like = (value: string) => '%' + value.replace(/[%_\\]/g, '') + '%';

export const ratingConfigSchema = z.object({
  period_days: z.number().int().min(7).max(365), weight_customer: z.number().int().min(0).max(100), weight_performance: z.number().int().min(0).max(100), weight_professional: z.number().int().min(0).max(100),
  target_on_bid_days: z.number().int().min(1).max(366), target_orders: z.number().int().min(1).max(100_000), status: z.enum(['ACTIVE', 'INACTIVE']),
}).strict();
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

  return {
    async getConfig(principal: Principal) {
      await authorize(db, principal.userId, principal.sessionId, 'settings.tariff.read');
      return { ...configView(await config()), shares: { performance: PERFORMANCE_SHARES, professional: PROFESSIONAL_SHARES } };
    },
    async setConfig(principal: Principal, input: z.infer<typeof ratingConfigSchema>, requestId: string) {
      const actor = await authorize(db, principal.userId, principal.sessionId, 'masterdata.manage', true);
      const total = input.weight_customer + input.weight_performance + input.weight_professional;
      if (total !== 100) throw new AppError(400, 'VALIDATION_ERROR', 'Total porsi harus 100%, sekarang ' + total + '%.', [{ field: 'weight_customer', code: 'custom' }]);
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
      return { active: cfg.status === 'ACTIVE', ...(await loadDriverScores(db, [driver.id], cfg)).get(driver.id)! };
    },

    async driverScores(principal: Principal, query: { q?: string | undefined; limit: number; cursor?: string | undefined }) {
      await authorize(db, principal.userId, principal.sessionId, 'drivers.read.all');
      const cfg = await config();
      const cursor = decodeCursor(query.cursor);
      // Skor Mutu (0-100) orders the driver list of customers and the rating round of dispatch; Admin sees it here, a driver does not.
      const rows = await db.select({ id: drivers.id, driver_code: drivers.driverCode, full_name: users.displayName, quality_score: sql<number | null>`${drivers.qualityScore}::float8`, created_at: drivers.createdAt }).from(drivers).innerJoin(users, eq(users.id, drivers.userId))
        .where(and(isNull(drivers.deletedAt), eq(drivers.verificationStatus, 'VERIFIED'), query.q ? or(ilike(users.displayName, like(query.q)), ilike(drivers.driverCode, like(query.q))) : undefined,
          cursor ? or(lt(drivers.createdAt, new Date(cursor.t)), and(eq(drivers.createdAt, new Date(cursor.t)), lt(drivers.id, cursor.id))) : undefined))
        .orderBy(desc(drivers.createdAt), desc(drivers.id)).limit(query.limit + 1).offset(pageOffset(query));
      const pageRows = rows.slice(0, query.limit);
      const scores = await loadDriverScores(db, pageRows.map((row) => row.id), cfg);
      const scored = pageRows.map((row) => ({ ...row, ...scores.get(row.id)! }));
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
      await authorize(db, principal.userId, principal.sessionId, 'settings.tariff.read');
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

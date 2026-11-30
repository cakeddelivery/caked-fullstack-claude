import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Database } from '../../db/client.js';
import { merchants, outlets } from '../../db/schema.js';
import { openNow } from '../../shared/hours.js';
import type { Principal } from '../auth/service.js';
import { authorize } from '../rbac/policy.js';
import { normalizeName } from './service.js';

/**
 * Menu Merchant (Owner, 21 Okt 2026): the outlets drivers collected, grouped by claim status, and the foundation for the day an outlet's
 * owner registers as a Merchant. An outlet is UNCLAIMED until a merchant application names it (CLAIM_PENDING) and an Admin approves
 * that application (CLAIMED). INACTIVE outlets are listed apart so they never look claimable.
 */
export const CLAIM_STATUSES = ['UNCLAIMED', 'CLAIM_PENDING', 'CLAIMED', 'INACTIVE'] as const;
export type ClaimStatus = (typeof CLAIM_STATUSES)[number];

const listQuery = z.object({ status: z.enum(CLAIM_STATUSES).optional(), q: z.string().trim().max(80).optional(), limit: z.coerce.number().int().min(1).max(200).default(100) }).strict();
const matchQuery = z.object({ name: z.string().trim().min(3).max(120), merchant_type: z.enum(['FOOD', 'SHOP']).optional() }).strict();

/** The claim status of an outlet, computed in SQL so the counts and the list always agree. */
const claimStatusSql = sql<ClaimStatus>`case
  when "outlets"."status" <> 'ACTIVE' then 'INACTIVE'
  when "outlets"."claimed_merchant_id" is not null then 'CLAIMED'
  when exists (select 1 from "merchant_applications" "ma" where "ma"."claim_outlet_id" = "outlets"."id" and "ma"."status" = 'PENDING') then 'CLAIM_PENDING'
  else 'UNCLAIMED' end`;

export function createMerchantOutletService(db: Database) {
  return {
    async list(principal: Principal, query: z.infer<typeof listQuery>) {
      await authorize(db, principal.userId, principal.sessionId, 'catalog.manage');
      const term = query.q ? '%' + query.q.replace(/[%_\\]/g, '') + '%' : null;
      const search = term ? sql`(${outlets.name} ilike ${term} or ${outlets.address} ilike ${term} or ${outlets.regionName} ilike ${term})` : undefined;
      const rows = await db.select({
        row: outlets, claim_status: claimStatusSql, merchant_name: merchants.name, merchant_id: merchants.id, merchant_slug: merchants.slug, merchant_type: merchants.merchantType,
        collector: sql<string | null>`(select "u"."display_name" from "outlet_submissions" "s" join "drivers" "d" on "d"."id" = "s"."driver_id" join "users" "u" on "u"."id" = "d"."user_id" where "s"."outlet_id" = "outlets"."id" limit 1)`,
      }).from(outlets).leftJoin(merchants, eq(merchants.id, outlets.claimedMerchantId))
        .where(and(isNull(outlets.deletedAt), search, query.status ? sql`${claimStatusSql} = ${query.status}` : undefined))
        .orderBy(asc(outlets.name)).limit(query.limit);
      const counted = await db.select({ status: claimStatusSql, total: sql<number>`count(*)::int` }).from(outlets).where(and(isNull(outlets.deletedAt), search)).groupBy(claimStatusSql);
      const counts: Record<ClaimStatus | 'ALL', number> = { ALL: 0, UNCLAIMED: 0, CLAIM_PENDING: 0, CLAIMED: 0, INACTIVE: 0 };
      for (const item of counted) { counts[item.status] = item.total; counts.ALL += item.total; }
      const now = new Date();
      return {
        counts,
        items: rows.map(({ row, claim_status, merchant_name, merchant_id, merchant_slug, merchant_type, collector }) => ({
          id: row.id, name: row.name, service_family: row.serviceFamily, address: row.address, region_name: row.regionName, latitude: row.latitude === null ? null : Number(row.latitude), longitude: row.longitude === null ? null : Number(row.longitude),
          maps_url: row.mapsUrl, whatsapp_number: row.whatsappNumber, owner_whatsapp: row.ownerWhatsapp, open_time: row.openTime, close_time: row.closeTime, open_now: openNow(row.openTime, row.closeTime, now),
          front_photo_file_id: row.frontPhotoAssetId, menu_photo_file_id: row.menuPhotoAssetId, status: row.status, claim_status, merchant_name, merchant_id, merchant_slug, merchant_type, collector_name: collector, created_at: row.createdAt,
        })),
      };
    },

    /** Public, name and place only: which unclaimed outlets look like the one a new merchant is registering, so they can confirm "ini outlet saya". */
    async matches(query: z.infer<typeof matchQuery>) {
      const name = normalizeName(query.name);
      const rows = await db.select({ id: outlets.id, name: outlets.name, address: outlets.address, region_name: outlets.regionName, service_family: outlets.serviceFamily, score: sql<number>`similarity(${outlets.nameNormalized}, ${name})` })
        .from(outlets)
        .where(and(isNull(outlets.deletedAt), eq(outlets.status, 'ACTIVE'), isNull(outlets.claimedMerchantId),
          query.merchant_type ? sql`(${outlets.serviceFamily} is null or ${outlets.serviceFamily} = ${query.merchant_type})` : undefined,
          sql`not exists (select 1 from "merchant_applications" "ma" where "ma"."claim_outlet_id" = "outlets"."id" and "ma"."status" = 'PENDING')`,
          sql`(similarity(${outlets.nameNormalized}, ${name}) >= 0.3 or ${outlets.nameNormalized} like ${'%' + name.replace(/[%_\\]/g, '') + '%'})`))
        .orderBy(sql`similarity(${outlets.nameNormalized}, ${name}) desc`).limit(5);
      return rows.map(({ score, ...rest }) => { void score; return rest; });
    },
  };
}

type Authenticate = (request: FastifyRequest) => Promise<Principal>;

export function registerMerchantOutletRoutes(app: FastifyInstance, db: Database, authenticate: Authenticate): void {
  const service = createMerchantOutletService(db);
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  app.get('/api/v1/admin/merchant-outlets', async (request) => envelope(request, await service.list(await authenticate(request), listQuery.parse(request.query))));
  app.get('/api/v1/public/outlet-matches', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (request) => envelope(request, await service.matches(matchQuery.parse(request.query))));
}

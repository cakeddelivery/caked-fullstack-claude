import { and, asc, desc, eq, exists, ilike, inArray, isNull, sql } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { merchantBranches, merchantBranchHours, merchantProductOptionChoices, merchantProductOptionGroups, merchantProducts, merchants } from '../../db/schema.js';
import { AppError } from '../../shared/errors.js';
import { isWithinHours, jakartaDayOfWeek } from '../../shared/time.js';
import { listRegionOptions } from '../pricing/regions.js';

type HoursOverride = { opensAt: string; closesAt: string };
/** Looks up today's per-day-of-week override for one or more branches (Owner decision, 27 Sep 2026); a branch with
 * no matching row keeps using its own single opensAt/closesAt, so existing branches need no backfill. */
async function todaysHoursOverrides(db: Database, branchIds: string[]): Promise<Map<string, HoursOverride>> {
  if (!branchIds.length) return new Map();
  const rows = await db.select({ branchId: merchantBranchHours.merchantBranchId, opensAt: merchantBranchHours.opensAt, closesAt: merchantBranchHours.closesAt })
    .from(merchantBranchHours).where(and(inArray(merchantBranchHours.merchantBranchId, branchIds), eq(merchantBranchHours.dayOfWeek, jakartaDayOfWeek())));
  return new Map(rows.map((row) => [row.branchId, { opensAt: row.opensAt, closesAt: row.closesAt }]));
}

const shapeMerchant = (row: typeof merchants.$inferSelect) => ({
  id: row.id, name: row.name, slug: row.slug, merchant_type: row.merchantType, area_id: row.areaId,
  rating_summary: (row.ratingSummary as { average: number; count: number } | null) ?? { average: 0, count: 0 },
});
const shapeBranch = (row: typeof merchantBranches.$inferSelect, override?: HoursOverride | undefined) => {
  const opensAt = override?.opensAt ?? row.opensAt;
  const closesAt = override?.closesAt ?? row.closesAt;
  return {
    id: row.id, name: row.name, address: row.address, latitude: row.latitude ? Number(row.latitude) : null, longitude: row.longitude ? Number(row.longitude) : null,
    opens_at: opensAt, closes_at: closesAt, is_open_now: isWithinHours(opensAt, closesAt),
  };
};
const shapeChoice = (row: typeof merchantProductOptionChoices.$inferSelect) => ({ id: row.id, name: row.name, price_delta: row.priceDelta });
const shapeGroup = (row: typeof merchantProductOptionGroups.$inferSelect, choices: (typeof merchantProductOptionChoices.$inferSelect)[]) => ({
  id: row.id, name: row.name, selection_type: row.selectionType, required: row.required, choices: choices.map(shapeChoice),
});
const shapeProduct = (row: typeof merchantProducts.$inferSelect, groups: ReturnType<typeof shapeGroup>[]) => ({ id: row.id, name: row.name, category: row.category, price: row.price, description: row.description, option_groups: groups });

/** A branch only appears once an Admin has assigned its ongkir region (merchant/service.ts adminSetBranchRegion) —
 * that assignment is also this codebase's only sign-off that the branch is real and ready to take orders. */
const branchReady = and(isNull(merchantBranches.deletedAt), eq(merchantBranches.operatingStatus, 'OPEN'), eq(merchants.status, 'ACTIVE'), isNull(merchants.deletedAt));

export function createMarketplaceService(db: Database) {
  return {
    async listMerchants(query: { merchant_type?: 'FOOD' | 'SHOP' | undefined; area_id?: string | undefined; q?: string | undefined; sort?: 'rating' | 'newest' | undefined; limit?: number | undefined }) {
      const term = query.q ? '%' + query.q.replace(/[%_\\]/g, '\\$&') + '%' : null;
      // Sorting and the cap happen in SQL, so the list is the right slice of ALL open merchants and not an arbitrary first hundred re-sorted afterwards.
      const ratingAverage = sql`coalesce((${merchants.ratingSummary}->>'average')::numeric, 0)`;
      const ratingCount = sql`coalesce((${merchants.ratingSummary}->>'count')::int, 0)`;
      const order = query.sort === 'rating' ? [desc(ratingAverage), desc(ratingCount), asc(merchants.name)] : query.sort === 'newest' ? [desc(merchants.createdAt), asc(merchants.name)] : [asc(merchants.name)];
      const openBranch = db.select({ one: sql`1` }).from(merchantBranches).where(and(eq(merchantBranches.merchantId, merchants.id), isNull(merchantBranches.deletedAt), eq(merchantBranches.operatingStatus, 'OPEN')));
      const rows = await db.select().from(merchants)
        .where(and(eq(merchants.status, 'ACTIVE'), isNull(merchants.deletedAt), exists(openBranch), query.merchant_type ? eq(merchants.merchantType, query.merchant_type) : undefined, query.area_id ? eq(merchants.areaId, query.area_id) : undefined, term ? ilike(merchants.name, term) : undefined))
        .orderBy(...order).limit(query.limit ?? 100);
      return rows.map(shapeMerchant);
    },

    async listBranches(merchantId: string) {
      const [merchant] = await db.select().from(merchants).where(and(eq(merchants.id, merchantId), eq(merchants.status, 'ACTIVE'), isNull(merchants.deletedAt)));
      if (!merchant) throw new AppError(404, 'NOT_FOUND', 'Merchant tidak ditemukan.');
      const rows = await db.select().from(merchantBranches).where(and(eq(merchantBranches.merchantId, merchantId), isNull(merchantBranches.deletedAt), eq(merchantBranches.operatingStatus, 'OPEN')))
        .orderBy(asc(merchantBranches.createdAt)).limit(100);
      const ready = rows.filter((row) => row.regionName);
      const overrides = await todaysHoursOverrides(db, ready.map((row) => row.id));
      return { merchant: shapeMerchant(merchant), branches: ready.map((row) => shapeBranch(row, overrides.get(row.id))) };
    },

    async listProducts(branchId: string) {
      const [row] = await db.select({ branch: merchantBranches, merchant: merchants }).from(merchantBranches).innerJoin(merchants, eq(merchants.id, merchantBranches.merchantId)).where(and(eq(merchantBranches.id, branchId), branchReady));
      if (!row) throw new AppError(404, 'NOT_FOUND', 'Cabang tidak ditemukan atau sedang tutup.');
      const products = await db.select().from(merchantProducts).where(and(eq(merchantProducts.merchantBranchId, branchId), eq(merchantProducts.status, 'ACTIVE'), isNull(merchantProducts.deletedAt))).orderBy(asc(merchantProducts.sortOrder), asc(merchantProducts.createdAt)).limit(500);
      const productIds = products.map((product) => product.id);
      const groups = productIds.length ? await db.select().from(merchantProductOptionGroups).where(and(inArray(merchantProductOptionGroups.merchantProductId, productIds), isNull(merchantProductOptionGroups.deletedAt))).orderBy(asc(merchantProductOptionGroups.sortOrder)) : [];
      const groupIds = groups.map((group) => group.id);
      const choices = groupIds.length ? await db.select().from(merchantProductOptionChoices).where(and(inArray(merchantProductOptionChoices.optionGroupId, groupIds), eq(merchantProductOptionChoices.status, 'ACTIVE'))).orderBy(asc(merchantProductOptionChoices.sortOrder)) : [];
      const overrides = await todaysHoursOverrides(db, [branchId]);
      return {
        merchant: shapeMerchant(row.merchant), branch: shapeBranch(row.branch, overrides.get(branchId)),
        products: products.map((product) => shapeProduct(product, groups.filter((group) => group.merchantProductId === product.id).map((group) => shapeGroup(group, choices.filter((choice) => choice.optionGroupId === group.id))))),
      };
    },

    /** The destination-region picker for checkout (marketplaceComputeQuote in orders/service.ts prices purely from
     * this region) — scoped to the branch's own area, same master data an Admin manages under Master Ongkir. */
    async listRegions(branchId: string, detailed = false) {
      const [row] = await db.select({ merchant: merchants }).from(merchantBranches).innerJoin(merchants, eq(merchants.id, merchantBranches.merchantId)).where(and(eq(merchantBranches.id, branchId), branchReady));
      if (!row) throw new AppError(404, 'NOT_FOUND', 'Cabang tidak ditemukan atau sedang tutup.');
      const options = await listRegionOptions(db, row.merchant.areaId);
      return detailed ? options : options.map((option) => option.name).sort((a, b) => a.localeCompare(b, 'id'));
    },
  };
}
export type MarketplaceService = ReturnType<typeof createMarketplaceService>;

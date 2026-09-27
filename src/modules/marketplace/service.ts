import { and, asc, eq, ilike, inArray, isNull } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { merchantBranches, merchantProductOptionChoices, merchantProductOptionGroups, merchantProducts, merchants, setupCharges } from '../../db/schema.js';
import { AppError } from '../../shared/errors.js';
import { isWithinHours } from '../../shared/time.js';

const shapeMerchant = (row: typeof merchants.$inferSelect) => ({ id: row.id, name: row.name, slug: row.slug, merchant_type: row.merchantType, area_id: row.areaId });
const shapeBranch = (row: typeof merchantBranches.$inferSelect) => ({
  id: row.id, name: row.name, address: row.address, latitude: row.latitude ? Number(row.latitude) : null, longitude: row.longitude ? Number(row.longitude) : null,
  opens_at: row.opensAt, closes_at: row.closesAt, is_open_now: isWithinHours(row.opensAt, row.closesAt),
});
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
    async listMerchants(query: { merchant_type?: 'FOOD' | 'SHOP' | undefined; area_id?: string | undefined; q?: string | undefined }) {
      const term = query.q ? '%' + query.q.replace(/[%_\\]/g, '\\$&') + '%' : null;
      const rows = await db.selectDistinctOn([merchants.id], { merchant: merchants }).from(merchants)
        .innerJoin(merchantBranches, eq(merchantBranches.merchantId, merchants.id))
        .where(and(branchReady, query.merchant_type ? eq(merchants.merchantType, query.merchant_type) : undefined, query.area_id ? eq(merchants.areaId, query.area_id) : undefined, term ? ilike(merchants.name, term) : undefined))
        .orderBy(merchants.id, asc(merchants.name)).limit(100);
      return rows.map((row) => shapeMerchant(row.merchant));
    },

    async listBranches(merchantId: string) {
      const [merchant] = await db.select().from(merchants).where(and(eq(merchants.id, merchantId), eq(merchants.status, 'ACTIVE'), isNull(merchants.deletedAt)));
      if (!merchant) throw new AppError(404, 'NOT_FOUND', 'Merchant tidak ditemukan.');
      const rows = await db.select().from(merchantBranches).where(and(eq(merchantBranches.merchantId, merchantId), isNull(merchantBranches.deletedAt), eq(merchantBranches.operatingStatus, 'OPEN')))
        .orderBy(asc(merchantBranches.createdAt)).limit(100);
      return { merchant: shapeMerchant(merchant), branches: rows.filter((row) => row.regionName).map(shapeBranch) };
    },

    async listProducts(branchId: string) {
      const [row] = await db.select({ branch: merchantBranches, merchant: merchants }).from(merchantBranches).innerJoin(merchants, eq(merchants.id, merchantBranches.merchantId)).where(and(eq(merchantBranches.id, branchId), branchReady));
      if (!row) throw new AppError(404, 'NOT_FOUND', 'Cabang tidak ditemukan atau sedang tutup.');
      const products = await db.select().from(merchantProducts).where(and(eq(merchantProducts.merchantBranchId, branchId), eq(merchantProducts.status, 'ACTIVE'), isNull(merchantProducts.deletedAt))).orderBy(asc(merchantProducts.sortOrder), asc(merchantProducts.createdAt)).limit(500);
      const productIds = products.map((product) => product.id);
      const groups = productIds.length ? await db.select().from(merchantProductOptionGroups).where(and(inArray(merchantProductOptionGroups.merchantProductId, productIds), isNull(merchantProductOptionGroups.deletedAt))).orderBy(asc(merchantProductOptionGroups.sortOrder)) : [];
      const groupIds = groups.map((group) => group.id);
      const choices = groupIds.length ? await db.select().from(merchantProductOptionChoices).where(and(inArray(merchantProductOptionChoices.optionGroupId, groupIds), eq(merchantProductOptionChoices.status, 'ACTIVE'))).orderBy(asc(merchantProductOptionChoices.sortOrder)) : [];
      return {
        merchant: shapeMerchant(row.merchant), branch: shapeBranch(row.branch),
        products: products.map((product) => shapeProduct(product, groups.filter((group) => group.merchantProductId === product.id).map((group) => shapeGroup(group, choices.filter((choice) => choice.optionGroupId === group.id))))),
      };
    },

    /** The destination-region picker for checkout (marketplaceComputeQuote in orders/service.ts prices purely from
     * this region) — scoped to the branch's own area, same master data an Admin manages under Master Ongkir. */
    async listRegions(branchId: string) {
      const [row] = await db.select({ merchant: merchants }).from(merchantBranches).innerJoin(merchants, eq(merchants.id, merchantBranches.merchantId)).where(and(eq(merchantBranches.id, branchId), branchReady));
      if (!row) throw new AppError(404, 'NOT_FOUND', 'Cabang tidak ditemukan atau sedang tutup.');
      const rows = await db.selectDistinct({ name: setupCharges.regionName }).from(setupCharges).where(and(eq(setupCharges.areaId, row.merchant.areaId), eq(setupCharges.status, 'ACTIVE'), isNull(setupCharges.deletedAt))).orderBy(asc(setupCharges.regionName));
      return rows.map((entry) => entry.name);
    },
  };
}
export type MarketplaceService = ReturnType<typeof createMarketplaceService>;

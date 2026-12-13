import { and, asc, desc, eq, exists, ilike, inArray, isNull, sql } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { merchantBranches, merchantBranchHours, merchantCategories, merchantProductOptionChoices, merchantProductOptionGroups, merchantProducts, merchants , merchantProductPhotos, merchantProductSkus, merchantProductVariantGroups, merchantProductVariantOptions } from '../../db/schema.js';
import { AppError } from '../../shared/errors.js';
import { isClosedDay, isWithinHours, jakartaDayOfWeek } from '../../shared/time.js';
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
  logo_url: row.logoAssetId ? '/api/v1/public/merchants/' + row.id + '/photos/logo' : null,
  cover_url: row.frontPhotoAssetId ? '/api/v1/public/merchants/' + row.id + '/photos/front' : null,
});
const shapeBranch = (row: typeof merchantBranches.$inferSelect, override?: HoursOverride | undefined) => {
  const opensAt = override?.opensAt ?? row.opensAt;
  const closesAt = override?.closesAt ?? row.closesAt;
  const closedToday = isClosedDay(row.closedDays);
  return {
    id: row.id, name: row.name, address: row.address, latitude: row.latitude ? Number(row.latitude) : null, longitude: row.longitude ? Number(row.longitude) : null,
    opens_at: opensAt, closes_at: closesAt, is_open_now: !closedToday && isWithinHours(opensAt, closesAt), closed_today: closedToday, closed_days: row.closedDays,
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

type MerchantRow = typeof merchants.$inferSelect;

/** What the Beranda/Food/Shop cards need on top of shapeMerchant (Cak Ed, 9 Des 2026): the first uploaded product photo (the card picture),
 * the category name (to pick a stock photo while there is none), and whether any open branch is inside its hours right now. Three batched
 * queries for the whole list, not one per merchant. */
async function decorateMerchants(db: Database, rows: MerchantRow[]) {
  if (!rows.length) return [];
  const ids = rows.map((row) => row.id);
  const branches = await db.select().from(merchantBranches).where(and(inArray(merchantBranches.merchantId, ids), isNull(merchantBranches.deletedAt), eq(merchantBranches.operatingStatus, 'OPEN')));
  const overrides = await todaysHoursOverrides(db, branches.map((branch) => branch.id));
  const photoRows = await db.select({ merchantId: merchantBranches.merchantId, productId: merchantProducts.id, photoId: merchantProductPhotos.id })
    .from(merchantProductPhotos).innerJoin(merchantProducts, eq(merchantProducts.id, merchantProductPhotos.merchantProductId)).innerJoin(merchantBranches, eq(merchantBranches.id, merchantProducts.merchantBranchId))
    .where(and(inArray(merchantBranches.merchantId, ids), eq(merchantProducts.status, 'ACTIVE'), isNull(merchantProducts.deletedAt)))
    .orderBy(asc(merchantProducts.sortOrder), asc(merchantProducts.createdAt), asc(merchantProductPhotos.sortOrder));
  const categoryIds = [...new Set(rows.map((row) => row.categoryId).filter((id): id is string => !!id))];
  const categories = categoryIds.length ? await db.select({ id: merchantCategories.id, name: merchantCategories.name }).from(merchantCategories).where(inArray(merchantCategories.id, categoryIds)) : [];
  const photoOf = new Map<string, string>();
  for (const row of photoRows) if (!photoOf.has(row.merchantId)) photoOf.set(row.merchantId, '/api/v1/public/merchant-products/' + row.productId + '/photos/' + row.photoId);
  return rows.map((row) => {
    const own = branches.filter((branch) => branch.merchantId === row.id).map((branch) => shapeBranch(branch, overrides.get(branch.id)));
    const opening = own.filter((branch) => !branch.is_open_now && !branch.closed_today && branch.opens_at).map((branch) => branch.opens_at!).sort()[0] ?? null;
    return { ...shapeMerchant(row), featured_photo_url: photoOf.get(row.id) ?? null, category_name: categories.find((category) => category.id === row.categoryId)?.name ?? null,
      is_open_now: own.some((branch) => branch.is_open_now), closed_today: own.length > 0 && own.every((branch) => branch.closed_today), opens_at: opening };
  });
}
/** Closed merchants go to the bottom of every list; the order of the rest is kept. */
const openFirst = <T extends { is_open_now: boolean }>(list: T[]): T[] => [...list.filter((item) => item.is_open_now), ...list.filter((item) => !item.is_open_now)];

export function createMarketplaceService(db: Database) {
  return {
    async listMerchants(query: { merchant_type?: 'FOOD' | 'SHOP' | undefined; area_id?: string | undefined; category_id?: string | undefined; q?: string | undefined; sort?: 'rating' | 'newest' | undefined; limit?: number | undefined }) {
      const term = query.q ? '%' + query.q.replace(/[%_\\]/g, '\\$&') + '%' : null;
      // Sorting and the cap happen in SQL, so the list is the right slice of ALL open merchants and not an arbitrary first hundred re-sorted afterwards.
      const ratingAverage = sql`coalesce((${merchants.ratingSummary}->>'average')::numeric, 0)`;
      const ratingCount = sql`coalesce((${merchants.ratingSummary}->>'count')::int, 0)`;
      const order = query.sort === 'rating' ? [desc(ratingAverage), desc(ratingCount), asc(merchants.name)] : query.sort === 'newest' ? [desc(merchants.createdAt), asc(merchants.name)] : [asc(merchants.name)];
      const openBranch = db.select({ one: sql`1` }).from(merchantBranches).where(and(eq(merchantBranches.merchantId, merchants.id), isNull(merchantBranches.deletedAt), eq(merchantBranches.operatingStatus, 'OPEN')));
      const rows = await db.select().from(merchants)
        .where(and(eq(merchants.status, 'ACTIVE'), isNull(merchants.deletedAt), exists(openBranch), query.merchant_type ? eq(merchants.merchantType, query.merchant_type) : undefined, query.area_id ? eq(merchants.areaId, query.area_id) : undefined, query.category_id ? eq(merchants.categoryId, query.category_id) : undefined, term ? ilike(merchants.name, term) : undefined))
        .orderBy(...order).limit(query.limit ?? 100);
      return openFirst(await decorateMerchants(db, rows));
    },

    /** Search (Beranda, 9 Des 2026): outlets/stores by name AND the products they sell, Food and Shop together. Only open-for-orders branches count, like the lists. */
    async search(term: string) {
      const merchantsFound = await this.listMerchants({ q: term, limit: 12 });
      const pattern = '%' + term.replace(/[%_\\]/g, '\\$&') + '%';
      const products = await db.select({ product: merchantProducts, merchant: merchants }).from(merchantProducts)
        .innerJoin(merchantBranches, eq(merchantBranches.id, merchantProducts.merchantBranchId)).innerJoin(merchants, eq(merchants.id, merchantBranches.merchantId))
        .where(and(ilike(merchantProducts.name, pattern), eq(merchantProducts.status, 'ACTIVE'), isNull(merchantProducts.deletedAt), branchReady)).orderBy(asc(merchantProducts.name)).limit(40);
      const decorated = await decorateMerchants(db, [...new Map(products.map((row) => [row.merchant.id, row.merchant])).values()]);
      const photos = products.length ? await db.select({ id: merchantProductPhotos.id, productId: merchantProductPhotos.merchantProductId }).from(merchantProductPhotos).where(inArray(merchantProductPhotos.merchantProductId, products.map((row) => row.product.id))).orderBy(asc(merchantProductPhotos.sortOrder)) : [];
      const hits = products.map((row) => {
        const photo = photos.find((item) => item.productId === row.product.id);
        return { id: row.product.id, name: row.product.name, price: row.product.price, photo_url: photo ? '/api/v1/public/merchant-products/' + row.product.id + '/photos/' + photo.id : null, merchant: decorated.find((item) => item.id === row.merchant.id)! };
      });
      return { merchants: merchantsFound, products: [...hits.filter((hit) => hit.merchant.is_open_now), ...hits.filter((hit) => !hit.merchant.is_open_now)].slice(0, 20) };
    },

    /** One store by its address name (the slug in a store QR code: /toko/<slug>). Only an active, undeleted merchant is shown. */
    async getMerchantBySlug(slug: string) {
      const [merchant] = await db.select().from(merchants).where(and(eq(merchants.slug, slug), eq(merchants.status, 'ACTIVE'), isNull(merchants.deletedAt)));
      if (!merchant) throw new AppError(404, 'NOT_FOUND', 'Toko tidak ditemukan.');
      return shapeMerchant(merchant);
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
      // Variations (Owner, 5 Okt 2026): each product's groups, options, and every combination with its price and status.
      const variantGroups = productIds.length ? await db.select().from(merchantProductVariantGroups).where(and(inArray(merchantProductVariantGroups.merchantProductId, productIds), isNull(merchantProductVariantGroups.deletedAt))).orderBy(asc(merchantProductVariantGroups.sortOrder)) : [];
      const variantOptions = variantGroups.length ? await db.select().from(merchantProductVariantOptions).where(inArray(merchantProductVariantOptions.groupId, variantGroups.map((group) => group.id))).orderBy(asc(merchantProductVariantOptions.sortOrder)) : [];
      const skus = productIds.length ? await db.select().from(merchantProductSkus).where(and(inArray(merchantProductSkus.merchantProductId, productIds), isNull(merchantProductSkus.deletedAt))).orderBy(asc(merchantProductSkus.comboKey)) : [];
      const photos = productIds.length ? await db.select({ id: merchantProductPhotos.id, productId: merchantProductPhotos.merchantProductId }).from(merchantProductPhotos).where(inArray(merchantProductPhotos.merchantProductId, productIds)).orderBy(asc(merchantProductPhotos.sortOrder)) : [];
      const overrides = await todaysHoursOverrides(db, [branchId]);
      return {
        merchant: shapeMerchant(row.merchant),
        branch: shapeBranch(row.branch, overrides.get(branchId)),
        products: products.map((product) => {
          const productGroups = variantGroups.filter((group) => group.merchantProductId === product.id);
          const productSkus = skus.filter((sku) => sku.merchantProductId === product.id);
          const productPhotos = photos.filter((photo) => photo.productId === product.id).map((photo) => '/api/v1/public/merchant-products/' + product.id + '/photos/' + photo.id);
          return {
            ...shapeProduct(product, groups.filter((group) => group.merchantProductId === product.id).map((group) => shapeGroup(group, choices.filter((choice) => choice.optionGroupId === group.id)))),
            photo_urls: productPhotos,
            variants: productSkus.length ? {
              groups: productGroups.map((group) => ({ name: group.name, options: variantOptions.filter((option) => option.groupId === group.id).map((option) => option.name) })),
              skus: productSkus.map((sku) => ({ key: sku.comboKey, label: sku.label, price: sku.price, status: sku.status })),
            } : null,
            // Cheapest combination that is still sold, so a card can say "Mulai dari" correctly.
            from_price: productSkus.length ? (productSkus.some((sku) => sku.status === 'ACTIVE') ? Math.min(...productSkus.filter((sku) => sku.status === 'ACTIVE').map((sku) => sku.price)) : null) : product.price,
          };
        }),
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

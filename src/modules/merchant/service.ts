import { and, asc, desc, eq, gte, inArray, isNull, lt, notInArray, or } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { merchantBranches, merchantPromos, merchantProductOptionChoices, merchantProductOptionGroups, merchantProducts, merchants, orderItems, orders } from '../../db/schema.js';
import { normalizeName } from '../catalog/service.js';
import { AppError } from '../../shared/errors.js';
import { writeAudit } from '../../shared/audit.js';
import { decodeCursor, pageOf } from '../../shared/pagination.js';
import { businessDate } from '../../shared/time.js';
import { dayRange } from '../finance/daily-close.js';
import type { Principal } from '../auth/service.js';
import { authorize } from '../rbac/policy.js';
import { TERMINAL } from '../orders/service.js';
import { requireOwnMerchant } from './access.js';

const PERMISSION = 'merchant.manage.own' as const;

function slugify(name: string): string {
  const base = name.trim().toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return base || 'merchant';
}

const shapeMerchant = (row: typeof merchants.$inferSelect) => ({
  id: row.id, name: row.name, slug: row.slug, merchant_type: row.merchantType, contact_reference: row.contactReference,
  status: row.status, verification_status: row.verificationStatus, area_id: row.areaId,
});
const shapeBranch = (row: typeof merchantBranches.$inferSelect) => ({
  id: row.id, name: row.name, address: row.address, latitude: row.latitude ? Number(row.latitude) : null, longitude: row.longitude ? Number(row.longitude) : null,
  operating_status: row.operatingStatus, verification_status: row.verificationStatus, region_name: row.regionName, tariff_type: row.tariffType,
  opens_at: row.opensAt, closes_at: row.closesAt,
});
const shapeOrderItem = (row: typeof orderItems.$inferSelect) => ({ name: row.nameSnapshot, quantity: row.quantity, unit_price: row.unitPrice, subtotal: row.subtotal });
const shapeMerchantOrder = (row: typeof orders.$inferSelect, items: (typeof orderItems.$inferSelect)[]) => ({
  id: row.id, order_code: row.orderCode, status: row.status, merchant_prep_status: row.merchantPrepStatus,
  customer_name: row.customerNameSnapshot, notes: row.notes, items: items.map(shapeOrderItem), created_at: row.createdAt,
});
const NEXT_PREP_STATUS: Record<string, string | undefined> = { NEW: 'PREPARING', PREPARING: 'READY' };
const shapeProduct = (row: typeof merchantProducts.$inferSelect) => ({
  id: row.id, branch_id: row.merchantBranchId, name: row.name, category: row.category, price: row.price, description: row.description, status: row.status, sort_order: row.sortOrder,
});
const shapePromo = (row: typeof merchantPromos.$inferSelect) => ({
  id: row.id, branch_id: row.merchantBranchId, name: row.name, discount_type: row.discountType, discount_percent: row.discountPercent, discount_amount: row.discountAmount,
  max_discount_amount: row.maxDiscountAmount, min_subtotal_amount: row.minSubtotalAmount, product_ids: row.productIds as string[] | null,
  starts_at: row.startsAt, ends_at: row.endsAt, status: row.status,
});
const shapeChoice = (row: typeof merchantProductOptionChoices.$inferSelect) => ({ id: row.id, name: row.name, price_delta: row.priceDelta, status: row.status, sort_order: row.sortOrder });
const shapeGroup = (row: typeof merchantProductOptionGroups.$inferSelect, choices: (typeof merchantProductOptionChoices.$inferSelect)[]) => ({
  id: row.id, product_id: row.merchantProductId, name: row.name, selection_type: row.selectionType, required: row.required, sort_order: row.sortOrder, choices: choices.map(shapeChoice),
});

export function createMerchantService(db: Database) {
  return {
    async createProfile(principal: Principal, input: { name: string; merchant_type: 'FOOD' | 'SHOP'; area_id: string; address: string; contact_reference?: string | undefined }, requestId: string) {
      const actor = await authorize(db, principal.userId, principal.sessionId, PERMISSION);
      const [existing] = await db.select({ id: merchants.id }).from(merchants).where(and(eq(merchants.ownerId, actor.user.id), isNull(merchants.deletedAt)));
      if (existing) throw new AppError(409, 'ALREADY_EXISTS', 'Akun ini sudah memiliki profil merchant.');
      return db.transaction(async (tx) => {
        const nameNormalized = normalizeName(input.name);
        let slug = slugify(input.name);
        for (let attempt = 0; attempt < 20; attempt += 1) {
          const candidate = attempt === 0 ? slug : slug + '-' + (attempt + 1);
          const [existing] = await tx.select({ id: merchants.id }).from(merchants).where(and(eq(merchants.slug, candidate), isNull(merchants.deletedAt)));
          if (!existing) { slug = candidate; break; }
        }
        const [row] = await tx.insert(merchants).values({
          ownerId: actor.user.id, name: input.name, nameNormalized, slug, merchantType: input.merchant_type,
          contactReference: input.contact_reference ?? null, areaId: input.area_id,
        }).returning();
        // Cabang itu opsional bagi Merchant (kebanyakan cuma punya satu lokasi) — dibuatkan satu cabang utama
        // otomatis di sini supaya pemilik bisa langsung isi produk tanpa harus mikirin konsep "cabang" dulu.
        // Menu Cabang tetap ada di backend untuk yang benar-benar punya lebih dari satu lokasi nanti.
        const [branch] = await tx.insert(merchantBranches).values({ merchantId: row!.id, name: input.name, address: input.address }).returning();
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'merchant.created', entityType: 'merchant', entityId: row!.id, after: { name: input.name, merchant_type: input.merchant_type } });
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'merchant.branch.created', entityType: 'merchant_branch', entityId: branch!.id, after: { name: input.name, address: input.address }, metadata: { auto_created: true } });
        return shapeMerchant(row!);
      });
    },

    async getProfile(principal: Principal) {
      const { merchant } = await requireOwnMerchant(db, principal, PERMISSION);
      return shapeMerchant(merchant);
    },

    async updateProfile(principal: Principal, input: { name?: string | undefined; contact_reference?: string | undefined; area_id?: string | undefined }, requestId: string) {
      const { actor, merchant } = await requireOwnMerchant(db, principal, PERMISSION);
      const before = shapeMerchant(merchant);
      const [updated] = await db.update(merchants).set({
        ...(input.name ? { name: input.name, nameNormalized: normalizeName(input.name) } : {}),
        ...(input.contact_reference !== undefined ? { contactReference: input.contact_reference } : {}),
        ...(input.area_id ? { areaId: input.area_id } : {}),
        updatedAt: new Date(),
      }).where(eq(merchants.id, merchant.id)).returning();
      await writeAudit(db, { correlationId: requestId, actorId: actor.user.id, action: 'merchant.updated', entityType: 'merchant', entityId: merchant.id, before, after: shapeMerchant(updated!) });
      return shapeMerchant(updated!);
    },

    async createBranch(principal: Principal, input: { name: string; address: string; latitude?: number | undefined; longitude?: number | undefined; opens_at?: string | undefined; closes_at?: string | undefined }, requestId: string) {
      const { actor, merchant } = await requireOwnMerchant(db, principal, PERMISSION);
      const [row] = await db.insert(merchantBranches).values({
        merchantId: merchant.id, name: input.name, address: input.address,
        ...(input.latitude !== undefined ? { latitude: String(input.latitude) } : {}), ...(input.longitude !== undefined ? { longitude: String(input.longitude) } : {}),
        ...(input.opens_at !== undefined ? { opensAt: input.opens_at } : {}), ...(input.closes_at !== undefined ? { closesAt: input.closes_at } : {}),
      }).returning();
      await writeAudit(db, { correlationId: requestId, actorId: actor.user.id, action: 'merchant.branch.created', entityType: 'merchant_branch', entityId: row!.id, after: { name: input.name } });
      return shapeBranch(row!);
    },

    async listBranches(principal: Principal) {
      const { merchant } = await requireOwnMerchant(db, principal, PERMISSION);
      const rows = await db.select().from(merchantBranches).where(and(eq(merchantBranches.merchantId, merchant.id), isNull(merchantBranches.deletedAt))).orderBy(asc(merchantBranches.createdAt)).limit(200);
      return rows.map(shapeBranch);
    },

    async updateBranch(principal: Principal, branchId: string, input: { name?: string | undefined; address?: string | undefined; latitude?: number | undefined; longitude?: number | undefined; operating_status?: 'OPEN' | 'CLOSED' | undefined; opens_at?: string | null | undefined; closes_at?: string | null | undefined }, requestId: string) {
      const { actor, merchant } = await requireOwnMerchant(db, principal, PERMISSION);
      const [branch] = await db.select().from(merchantBranches).where(and(eq(merchantBranches.id, branchId), eq(merchantBranches.merchantId, merchant.id), isNull(merchantBranches.deletedAt)));
      if (!branch) throw new AppError(404, 'NOT_FOUND', 'Cabang tidak ditemukan.');
      const before = shapeBranch(branch);
      const [updated] = await db.update(merchantBranches).set({
        ...(input.name ? { name: input.name } : {}), ...(input.address ? { address: input.address } : {}),
        ...(input.latitude !== undefined ? { latitude: String(input.latitude) } : {}), ...(input.longitude !== undefined ? { longitude: String(input.longitude) } : {}),
        ...(input.operating_status ? { operatingStatus: input.operating_status } : {}),
        ...(input.opens_at !== undefined ? { opensAt: input.opens_at } : {}), ...(input.closes_at !== undefined ? { closesAt: input.closes_at } : {}),
        updatedAt: new Date(),
      }).where(eq(merchantBranches.id, branchId)).returning();
      await writeAudit(db, { correlationId: requestId, actorId: actor.user.id, action: 'merchant.branch.updated', entityType: 'merchant_branch', entityId: branchId, before, after: shapeBranch(updated!) });
      return shapeBranch(updated!);
    },

    // ---- Orders (AC-MER-005): read-only fulfillment context + own prep status, nothing else ----------
    async listOrders(principal: Principal, query: { scope: 'active' | 'history'; limit: number; cursor?: string | undefined }) {
      const { merchant } = await requireOwnMerchant(db, principal, PERMISSION);
      const cursor = decodeCursor(query.cursor);
      const rows = await db.select({ order: orders }).from(orders).innerJoin(merchantBranches, eq(merchantBranches.id, orders.merchantBranchId))
        .where(and(eq(merchantBranches.merchantId, merchant.id), isNull(orders.deletedAt), query.scope === 'active' ? notInArray(orders.status, [...TERMINAL]) : inArray(orders.status, [...TERMINAL]),
          cursor ? or(lt(orders.createdAt, new Date(cursor.t)), and(eq(orders.createdAt, new Date(cursor.t)), lt(orders.id, cursor.id))) : undefined))
        .orderBy(desc(orders.createdAt), desc(orders.id)).limit(query.limit + 1);
      const orderIds = rows.map((row) => row.order.id);
      const items = orderIds.length ? await db.select().from(orderItems).where(inArray(orderItems.orderId, orderIds)) : [];
      return pageOf(rows.map((row) => shapeMerchantOrder(row.order, items.filter((item) => item.orderId === row.order.id))), query.limit, (row) => ({ t: row.created_at.toISOString(), id: row.id }));
    },

    async getOrder(principal: Principal, orderId: string) {
      const { merchant } = await requireOwnMerchant(db, principal, PERMISSION);
      const [row] = await db.select({ order: orders }).from(orders).innerJoin(merchantBranches, eq(merchantBranches.id, orders.merchantBranchId))
        .where(and(eq(orders.id, orderId), eq(merchantBranches.merchantId, merchant.id), isNull(orders.deletedAt)));
      if (!row) throw new AppError(404, 'NOT_FOUND', 'Order tidak ditemukan.');
      const items = await db.select().from(orderItems).where(eq(orderItems.orderId, orderId));
      return shapeMerchantOrder(row.order, items);
    },

    /** Forward-only, mirroring the Driver progress pattern — this never touches order.status, which stays entirely
     * Admin/Driver's own state machine. A Merchant can only ever move their own prep marker one step at a time. */
    async advancePrepStatus(principal: Principal, orderId: string, requestId: string) {
      const { actor, merchant } = await requireOwnMerchant(db, principal, PERMISSION);
      return db.transaction(async (tx) => {
        const [row] = await tx.select({ order: orders }).from(orders).innerJoin(merchantBranches, eq(merchantBranches.id, orders.merchantBranchId))
          .where(and(eq(orders.id, orderId), eq(merchantBranches.merchantId, merchant.id), isNull(orders.deletedAt))).for('update');
        if (!row) throw new AppError(404, 'NOT_FOUND', 'Order tidak ditemukan.');
        const current = row.order.merchantPrepStatus;
        const next = current ? NEXT_PREP_STATUS[current] : undefined;
        if (!next) throw new AppError(422, 'PREP_STATUS_INVALID', 'Status persiapan sudah di tahap akhir atau tidak berlaku untuk order ini.', { current_status: current });
        const [updated] = await tx.update(orders).set({ merchantPrepStatus: next, updatedAt: new Date() }).where(eq(orders.id, orderId)).returning();
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'merchant.order.prep_status_advanced', entityType: 'order', entityId: orderId, before: { merchant_prep_status: current }, after: { merchant_prep_status: next } });
        const items = await tx.select().from(orderItems).where(eq(orderItems.orderId, orderId));
        return shapeMerchantOrder(updated!, items);
      });
    },

    // ---- Admin: ongkir region assignment (Owner decision, 27 Sep 2026) --------------------------------
    // A Merchant never sets their own branch's ongkir region/tariff — only an Admin, from Master Ongkir,
    // exactly like outlets.regionName for the Driver self-input catalog. This unblocks Marketplace pricing.
    async adminListBranches(principal: Principal, query: { needs_region?: boolean | undefined }) {
      await authorize(db, principal.userId, principal.sessionId, 'catalog.manage');
      const rows = await db.select({ branch: merchantBranches, merchantName: merchants.name }).from(merchantBranches)
        .innerJoin(merchants, eq(merchants.id, merchantBranches.merchantId))
        .where(and(isNull(merchantBranches.deletedAt), query.needs_region ? isNull(merchantBranches.regionName) : undefined))
        .orderBy(asc(merchantBranches.createdAt)).limit(200);
      return rows.map((row) => ({ ...shapeBranch(row.branch), merchant_name: row.merchantName }));
    },

    async adminSetBranchRegion(principal: Principal, branchId: string, input: { region_name: string; tariff_type: 'LAMKOT' | 'NO_LAMKOT' }, requestId: string) {
      const actor = await authorize(db, principal.userId, principal.sessionId, 'catalog.manage');
      const [branch] = await db.select().from(merchantBranches).where(and(eq(merchantBranches.id, branchId), isNull(merchantBranches.deletedAt)));
      if (!branch) throw new AppError(404, 'NOT_FOUND', 'Cabang tidak ditemukan.');
      const before = shapeBranch(branch);
      const [updated] = await db.update(merchantBranches).set({ regionName: input.region_name, tariffType: input.tariff_type, updatedAt: new Date() }).where(eq(merchantBranches.id, branchId)).returning();
      await writeAudit(db, { correlationId: requestId, actorId: actor.user.id, action: 'merchant.branch.region_set', entityType: 'merchant_branch', entityId: branchId, before, after: shapeBranch(updated!) });
      return shapeBranch(updated!);
    },

    async createProduct(principal: Principal, input: { branch_id: string; name: string; price: number; category?: string | undefined; description?: string | undefined; sort_order?: number | undefined }, requestId: string) {
      const { actor, merchant } = await requireOwnMerchant(db, principal, PERMISSION);
      const [branch] = await db.select({ id: merchantBranches.id }).from(merchantBranches).where(and(eq(merchantBranches.id, input.branch_id), eq(merchantBranches.merchantId, merchant.id), isNull(merchantBranches.deletedAt)));
      if (!branch) throw new AppError(404, 'NOT_FOUND', 'Cabang tidak ditemukan.');
      const [row] = await db.insert(merchantProducts).values({
        merchantBranchId: branch.id, name: input.name, nameNormalized: normalizeName(input.name), category: input.category ?? null,
        price: input.price, description: input.description ?? null, sortOrder: input.sort_order ?? 0,
      }).returning();
      await writeAudit(db, { correlationId: requestId, actorId: actor.user.id, action: 'merchant.product.created', entityType: 'merchant_product', entityId: row!.id, after: { name: input.name, price: input.price } });
      return shapeProduct(row!);
    },

    async listProducts(principal: Principal, query: { branch_id?: string | undefined }) {
      const { merchant } = await requireOwnMerchant(db, principal, PERMISSION);
      const rows = await db.select({ product: merchantProducts }).from(merchantProducts)
        .innerJoin(merchantBranches, eq(merchantBranches.id, merchantProducts.merchantBranchId))
        .where(and(eq(merchantBranches.merchantId, merchant.id), isNull(merchantProducts.deletedAt), query.branch_id ? eq(merchantProducts.merchantBranchId, query.branch_id) : undefined))
        .orderBy(asc(merchantProducts.sortOrder), asc(merchantProducts.createdAt)).limit(500);
      return rows.map((row) => shapeProduct(row.product));
    },

    async updateProduct(principal: Principal, productId: string, input: { name?: string | undefined; price?: number | undefined; category?: string | undefined; description?: string | undefined; sort_order?: number | undefined; status?: 'ACTIVE' | 'INACTIVE' | undefined }, requestId: string) {
      const { actor, merchant } = await requireOwnMerchant(db, principal, PERMISSION);
      const [existing] = await db.select({ product: merchantProducts }).from(merchantProducts)
        .innerJoin(merchantBranches, eq(merchantBranches.id, merchantProducts.merchantBranchId))
        .where(and(eq(merchantProducts.id, productId), eq(merchantBranches.merchantId, merchant.id), isNull(merchantProducts.deletedAt)));
      if (!existing) throw new AppError(404, 'NOT_FOUND', 'Produk tidak ditemukan.');
      const before = shapeProduct(existing.product);
      const [updated] = await db.update(merchantProducts).set({
        ...(input.name ? { name: input.name, nameNormalized: normalizeName(input.name) } : {}),
        ...(input.price !== undefined ? { price: input.price } : {}), ...(input.category !== undefined ? { category: input.category } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}), ...(input.sort_order !== undefined ? { sortOrder: input.sort_order } : {}),
        ...(input.status ? { status: input.status } : {}),
        updatedAt: new Date(),
      }).where(eq(merchantProducts.id, productId)).returning();
      await writeAudit(db, { correlationId: requestId, actorId: actor.user.id, action: 'merchant.product.updated', entityType: 'merchant_product', entityId: productId, before, after: shapeProduct(updated!) });
      return shapeProduct(updated!);
    },

    // ---- Promo (AC-MER-006): automatic at checkout, no code, no Admin approval (Owner decision, 27 Sep 2026) ----
    async createPromo(principal: Principal, input: { branch_id: string; name: string; discount_type: 'PERCENT' | 'FIXED'; discount_percent?: number | undefined; discount_amount?: number | undefined; max_discount_amount?: number | undefined; min_subtotal_amount?: number | undefined; product_ids?: string[] | undefined; starts_at?: string | undefined; ends_at?: string | undefined }, requestId: string) {
      const { actor, merchant } = await requireOwnMerchant(db, principal, PERMISSION);
      const [branch] = await db.select({ id: merchantBranches.id }).from(merchantBranches).where(and(eq(merchantBranches.id, input.branch_id), eq(merchantBranches.merchantId, merchant.id), isNull(merchantBranches.deletedAt)));
      if (!branch) throw new AppError(404, 'NOT_FOUND', 'Cabang tidak ditemukan.');
      const [row] = await db.insert(merchantPromos).values({
        merchantBranchId: branch.id, name: input.name, discountType: input.discount_type,
        discountPercent: input.discount_type === 'PERCENT' ? input.discount_percent : null, discountAmount: input.discount_type === 'FIXED' ? input.discount_amount : null,
        maxDiscountAmount: input.max_discount_amount ?? null, minSubtotalAmount: input.min_subtotal_amount ?? 0, productIds: input.product_ids && input.product_ids.length ? input.product_ids : null,
        startsAt: input.starts_at ? new Date(input.starts_at) : null, endsAt: input.ends_at ? new Date(input.ends_at) : null,
      }).returning();
      await writeAudit(db, { correlationId: requestId, actorId: actor.user.id, action: 'merchant.promo.created', entityType: 'merchant_promo', entityId: row!.id, after: { name: input.name, discount_type: input.discount_type } });
      return shapePromo(row!);
    },

    async listPromos(principal: Principal, query: { branch_id?: string | undefined }) {
      const { merchant } = await requireOwnMerchant(db, principal, PERMISSION);
      const rows = await db.select({ promo: merchantPromos }).from(merchantPromos)
        .innerJoin(merchantBranches, eq(merchantBranches.id, merchantPromos.merchantBranchId))
        .where(and(eq(merchantBranches.merchantId, merchant.id), isNull(merchantPromos.deletedAt), query.branch_id ? eq(merchantPromos.merchantBranchId, query.branch_id) : undefined))
        .orderBy(desc(merchantPromos.createdAt)).limit(200);
      return rows.map((row) => shapePromo(row.promo));
    },

    async updatePromo(principal: Principal, promoId: string, input: { name?: string | undefined; discount_type?: 'PERCENT' | 'FIXED' | undefined; discount_percent?: number | undefined; discount_amount?: number | undefined; max_discount_amount?: number | null | undefined; min_subtotal_amount?: number | undefined; product_ids?: string[] | null | undefined; starts_at?: string | null | undefined; ends_at?: string | null | undefined; status?: 'ACTIVE' | 'INACTIVE' | undefined }, requestId: string) {
      const { actor, merchant } = await requireOwnMerchant(db, principal, PERMISSION);
      const [existing] = await db.select({ promo: merchantPromos }).from(merchantPromos)
        .innerJoin(merchantBranches, eq(merchantBranches.id, merchantPromos.merchantBranchId))
        .where(and(eq(merchantPromos.id, promoId), eq(merchantBranches.merchantId, merchant.id), isNull(merchantPromos.deletedAt)));
      if (!existing) throw new AppError(404, 'NOT_FOUND', 'Promo tidak ditemukan.');
      const before = shapePromo(existing.promo);
      const discountType = input.discount_type ?? existing.promo.discountType;
      const [updated] = await db.update(merchantPromos).set({
        ...(input.name ? { name: input.name } : {}), ...(input.discount_type ? { discountType: input.discount_type } : {}),
        ...(input.discount_percent !== undefined || input.discount_type ? { discountPercent: discountType === 'PERCENT' ? (input.discount_percent ?? existing.promo.discountPercent) : null } : {}),
        ...(input.discount_amount !== undefined || input.discount_type ? { discountAmount: discountType === 'FIXED' ? (input.discount_amount ?? existing.promo.discountAmount) : null } : {}),
        ...(input.max_discount_amount !== undefined ? { maxDiscountAmount: input.max_discount_amount } : {}),
        ...(input.min_subtotal_amount !== undefined ? { minSubtotalAmount: input.min_subtotal_amount } : {}),
        ...(input.product_ids !== undefined ? { productIds: input.product_ids && input.product_ids.length ? input.product_ids : null } : {}),
        ...(input.starts_at !== undefined ? { startsAt: input.starts_at ? new Date(input.starts_at) : null } : {}),
        ...(input.ends_at !== undefined ? { endsAt: input.ends_at ? new Date(input.ends_at) : null } : {}),
        ...(input.status ? { status: input.status } : {}),
        updatedAt: new Date(),
      }).where(eq(merchantPromos.id, promoId)).returning();
      await writeAudit(db, { correlationId: requestId, actorId: actor.user.id, action: 'merchant.promo.updated', entityType: 'merchant_promo', entityId: promoId, before, after: shapePromo(updated!) });
      return shapePromo(updated!);
    },

    // ---- Product options (AC-MER-002): size/topping/add-on groups, each choice adjusts price -----------
    async createOptionGroup(principal: Principal, input: { product_id: string; name: string; selection_type: 'SINGLE' | 'MULTIPLE'; required?: boolean | undefined; sort_order?: number | undefined; choices: { name: string; price_delta?: number | undefined }[] }, requestId: string) {
      const { actor, merchant } = await requireOwnMerchant(db, principal, PERMISSION);
      const [product] = await db.select({ id: merchantProducts.id }).from(merchantProducts).innerJoin(merchantBranches, eq(merchantBranches.id, merchantProducts.merchantBranchId))
        .where(and(eq(merchantProducts.id, input.product_id), eq(merchantBranches.merchantId, merchant.id), isNull(merchantProducts.deletedAt)));
      if (!product) throw new AppError(404, 'NOT_FOUND', 'Produk tidak ditemukan.');
      return db.transaction(async (tx) => {
        const [group] = await tx.insert(merchantProductOptionGroups).values({ merchantProductId: product.id, name: input.name, selectionType: input.selection_type, required: input.required ?? false, sortOrder: input.sort_order ?? 0 }).returning();
        const choiceRows = input.choices.length ? await tx.insert(merchantProductOptionChoices).values(input.choices.map((choice, index) => ({ optionGroupId: group!.id, name: choice.name, priceDelta: choice.price_delta ?? 0, sortOrder: index }))).returning() : [];
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'merchant.option_group.created', entityType: 'merchant_product_option_group', entityId: group!.id, after: { name: input.name, choices: choiceRows.length } });
        return shapeGroup(group!, choiceRows);
      });
    },

    async listOptionGroups(principal: Principal, query: { product_id: string }) {
      const { merchant } = await requireOwnMerchant(db, principal, PERMISSION);
      const [product] = await db.select({ id: merchantProducts.id }).from(merchantProducts).innerJoin(merchantBranches, eq(merchantBranches.id, merchantProducts.merchantBranchId))
        .where(and(eq(merchantProducts.id, query.product_id), eq(merchantBranches.merchantId, merchant.id), isNull(merchantProducts.deletedAt)));
      if (!product) throw new AppError(404, 'NOT_FOUND', 'Produk tidak ditemukan.');
      const groups = await db.select().from(merchantProductOptionGroups).where(and(eq(merchantProductOptionGroups.merchantProductId, product.id), isNull(merchantProductOptionGroups.deletedAt))).orderBy(asc(merchantProductOptionGroups.sortOrder));
      const groupIds = groups.map((group) => group.id);
      const choices = groupIds.length ? await db.select().from(merchantProductOptionChoices).where(inArray(merchantProductOptionChoices.optionGroupId, groupIds)).orderBy(asc(merchantProductOptionChoices.sortOrder)) : [];
      return groups.map((group) => shapeGroup(group, choices.filter((choice) => choice.optionGroupId === group.id)));
    },

    async updateOptionGroup(principal: Principal, groupId: string, input: { name?: string | undefined; required?: boolean | undefined; sort_order?: number | undefined }, requestId: string) {
      const { actor, merchant } = await requireOwnMerchant(db, principal, PERMISSION);
      const [existing] = await db.select({ group: merchantProductOptionGroups }).from(merchantProductOptionGroups)
        .innerJoin(merchantProducts, eq(merchantProducts.id, merchantProductOptionGroups.merchantProductId)).innerJoin(merchantBranches, eq(merchantBranches.id, merchantProducts.merchantBranchId))
        .where(and(eq(merchantProductOptionGroups.id, groupId), eq(merchantBranches.merchantId, merchant.id), isNull(merchantProductOptionGroups.deletedAt)));
      if (!existing) throw new AppError(404, 'NOT_FOUND', 'Grup pilihan tidak ditemukan.');
      const [updated] = await db.update(merchantProductOptionGroups).set({
        ...(input.name ? { name: input.name } : {}), ...(input.required !== undefined ? { required: input.required } : {}), ...(input.sort_order !== undefined ? { sortOrder: input.sort_order } : {}),
        updatedAt: new Date(),
      }).where(eq(merchantProductOptionGroups.id, groupId)).returning();
      const choices = await db.select().from(merchantProductOptionChoices).where(eq(merchantProductOptionChoices.optionGroupId, groupId)).orderBy(asc(merchantProductOptionChoices.sortOrder));
      await writeAudit(db, { correlationId: requestId, actorId: actor.user.id, action: 'merchant.option_group.updated', entityType: 'merchant_product_option_group', entityId: groupId, before: { name: existing.group.name }, after: { name: updated!.name } });
      return shapeGroup(updated!, choices);
    },

    async deleteOptionGroup(principal: Principal, groupId: string, requestId: string) {
      const { actor, merchant } = await requireOwnMerchant(db, principal, PERMISSION);
      const [existing] = await db.select({ group: merchantProductOptionGroups }).from(merchantProductOptionGroups)
        .innerJoin(merchantProducts, eq(merchantProducts.id, merchantProductOptionGroups.merchantProductId)).innerJoin(merchantBranches, eq(merchantBranches.id, merchantProducts.merchantBranchId))
        .where(and(eq(merchantProductOptionGroups.id, groupId), eq(merchantBranches.merchantId, merchant.id), isNull(merchantProductOptionGroups.deletedAt)));
      if (!existing) throw new AppError(404, 'NOT_FOUND', 'Grup pilihan tidak ditemukan.');
      await db.update(merchantProductOptionGroups).set({ deletedAt: new Date() }).where(eq(merchantProductOptionGroups.id, groupId));
      await writeAudit(db, { correlationId: requestId, actorId: actor.user.id, action: 'merchant.option_group.deleted', entityType: 'merchant_product_option_group', entityId: groupId, before: { name: existing.group.name } });
      return { id: groupId };
    },

    async createOptionChoice(principal: Principal, groupId: string, input: { name: string; price_delta?: number | undefined; sort_order?: number | undefined }, requestId: string) {
      const { actor, merchant } = await requireOwnMerchant(db, principal, PERMISSION);
      const [existing] = await db.select({ group: merchantProductOptionGroups }).from(merchantProductOptionGroups)
        .innerJoin(merchantProducts, eq(merchantProducts.id, merchantProductOptionGroups.merchantProductId)).innerJoin(merchantBranches, eq(merchantBranches.id, merchantProducts.merchantBranchId))
        .where(and(eq(merchantProductOptionGroups.id, groupId), eq(merchantBranches.merchantId, merchant.id), isNull(merchantProductOptionGroups.deletedAt)));
      if (!existing) throw new AppError(404, 'NOT_FOUND', 'Grup pilihan tidak ditemukan.');
      const [choice] = await db.insert(merchantProductOptionChoices).values({ optionGroupId: groupId, name: input.name, priceDelta: input.price_delta ?? 0, sortOrder: input.sort_order ?? 0 }).returning();
      await writeAudit(db, { correlationId: requestId, actorId: actor.user.id, action: 'merchant.option_choice.created', entityType: 'merchant_product_option_choice', entityId: choice!.id, after: { name: input.name } });
      return shapeChoice(choice!);
    },

    async updateOptionChoice(principal: Principal, choiceId: string, input: { name?: string | undefined; price_delta?: number | undefined; status?: 'ACTIVE' | 'INACTIVE' | undefined; sort_order?: number | undefined }, requestId: string) {
      const { actor, merchant } = await requireOwnMerchant(db, principal, PERMISSION);
      const [existing] = await db.select({ choice: merchantProductOptionChoices }).from(merchantProductOptionChoices)
        .innerJoin(merchantProductOptionGroups, eq(merchantProductOptionGroups.id, merchantProductOptionChoices.optionGroupId))
        .innerJoin(merchantProducts, eq(merchantProducts.id, merchantProductOptionGroups.merchantProductId)).innerJoin(merchantBranches, eq(merchantBranches.id, merchantProducts.merchantBranchId))
        .where(and(eq(merchantProductOptionChoices.id, choiceId), eq(merchantBranches.merchantId, merchant.id)));
      if (!existing) throw new AppError(404, 'NOT_FOUND', 'Pilihan tidak ditemukan.');
      const before = shapeChoice(existing.choice);
      const [updated] = await db.update(merchantProductOptionChoices).set({
        ...(input.name ? { name: input.name } : {}), ...(input.price_delta !== undefined ? { priceDelta: input.price_delta } : {}),
        ...(input.status ? { status: input.status } : {}), ...(input.sort_order !== undefined ? { sortOrder: input.sort_order } : {}),
        updatedAt: new Date(),
      }).where(eq(merchantProductOptionChoices.id, choiceId)).returning();
      await writeAudit(db, { correlationId: requestId, actorId: actor.user.id, action: 'merchant.option_choice.updated', entityType: 'merchant_product_option_choice', entityId: choiceId, before, after: shapeChoice(updated!) });
      return shapeChoice(updated!);
    },

    // ---- Finance summary (AC-MER-007): sales report only — no payout/settlement engine yet -----------
    // Gross sales counts product subtotal only (deliveryFeeAmount belongs to the Driver/ongkir side, never the
    // Merchant's own take), and only from COMPLETED orders — a cancelled order never sold anything.
    async getFinanceSummary(principal: Principal, query: { branch_id?: string | undefined; days: number }) {
      const { merchant } = await requireOwnMerchant(db, principal, PERMISSION);
      const since = dayRange(businessDate(new Date(Date.now() - (query.days - 1) * 24 * 60 * 60 * 1000))).start;
      const rows = await db.select({ order: orders }).from(orders).innerJoin(merchantBranches, eq(merchantBranches.id, orders.merchantBranchId))
        .where(and(eq(merchantBranches.merchantId, merchant.id), isNull(orders.deletedAt), eq(orders.status, 'COMPLETED'), gte(orders.createdAt, since), query.branch_id ? eq(orders.merchantBranchId, query.branch_id) : undefined));
      const grossSales = rows.reduce((sum, row) => sum + row.order.subtotalAmount, 0);
      const adminFeeTotal = rows.reduce((sum, row) => sum + (row.order.merchantFeeAmount ?? 0), 0);
      return { days: query.days, order_count: rows.length, gross_sales: grossSales, admin_fee_total: adminFeeTotal, net_amount: grossSales - adminFeeTotal };
    },
  };
}
export type MerchantService = ReturnType<typeof createMerchantService>;

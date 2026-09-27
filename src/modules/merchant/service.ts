import { and, asc, desc, eq, inArray, isNull, lt, notInArray, or } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { merchantBranches, merchantProducts, merchants, orderItems, orders } from '../../db/schema.js';
import { normalizeName } from '../catalog/service.js';
import { AppError } from '../../shared/errors.js';
import { writeAudit } from '../../shared/audit.js';
import { decodeCursor, pageOf } from '../../shared/pagination.js';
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
  };
}
export type MerchantService = ReturnType<typeof createMerchantService>;

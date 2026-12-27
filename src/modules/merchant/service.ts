import { and, asc, desc, eq, gt, gte, ilike, inArray, isNotNull, isNull, lt, ne, lte, notInArray, or, sql } from 'drizzle-orm';
import type { FileStorage } from '../../adapters/storage.js';
import type { Database, Transaction } from '../../db/client.js';
import { fileAssets, merchantProductPhotos, merchantBannerPlacements, merchantBannerSubmissions, merchantBranches, merchantBranchHours, merchantPromos, merchantProductOptionChoices, merchantProductOptionGroups, merchantProducts, merchants, merchantSettlements, orderItems, orders, otherIncomes, drivers, users } from '../../db/schema.js';
import { findActiveSaldoAccount, postAccountEntry } from '../finance/accounts.js';
import { normalizeName } from '../catalog/service.js';
import { AppError } from '../../shared/errors.js';
import { writeAudit } from '../../shared/audit.js';
import { decodeImageDataUrl } from '../../shared/images.js';
import { decodeCursor, pageOf, withStats, pageOffset } from '../../shared/pagination.js';
import { businessDate } from '../../shared/time.js';
import { dayRange } from '../finance/daily-close.js';
import type { Principal } from '../auth/service.js';
import { authorize } from '../rbac/policy.js';
import { cancelInTx, TERMINAL } from '../orders/service.js';
import { businessName, notify } from '../notifications/triggers.js';
import { emit, keys } from '../realtime/hub.js';
import { requireOwnMerchant } from './access.js';
import { insertMerchantProfile } from './profile.js';
import { orderFilterSql, type OrderFilter } from '../orders/list-filter.js';
import { orderProgressView } from '../orders/progress-view.js';
import { storePayable } from '../orders/store-payable.js';

const CATALOG_PERMISSION = 'catalog.manage' as const;

const PERMISSION = 'merchant.manage.own' as const;

const shapeMerchant = (row: typeof merchants.$inferSelect) => ({
  id: row.id, name: row.name, slug: row.slug, merchant_type: row.merchantType, contact_reference: row.contactReference,
  status: row.status, verification_status: row.verificationStatus, area_id: row.areaId,
  rating_summary: (row.ratingSummary as { average: number; count: number } | null) ?? { average: 0, count: 0 },
  balance_amount: row.balanceAmount,
  logo_url: row.logoAssetId ? '/api/v1/public/merchants/' + row.id + '/photos/logo' : null,
  cover_url: row.frontPhotoAssetId ? '/api/v1/public/merchants/' + row.id + '/photos/front' : null,
});
const shapeBranch = (row: typeof merchantBranches.$inferSelect) => ({
  id: row.id, name: row.name, address: row.address, latitude: row.latitude ? Number(row.latitude) : null, longitude: row.longitude ? Number(row.longitude) : null,
  operating_status: row.operatingStatus, verification_status: row.verificationStatus, region_name: row.regionName, tariff_type: row.tariffType,
  opens_at: row.opensAt, closes_at: row.closesAt, closed_days: row.closedDays,
});
const shapeOrderItem = (row: typeof orderItems.$inferSelect) => ({ name: row.nameSnapshot, product_name: row.productName ?? row.nameSnapshot, requests: row.requests ?? [], note: row.note, quantity: row.quantity, unit_price: row.unitPrice, subtotal: row.subtotal });
const shapeMerchantOrder = (row: typeof orders.$inferSelect, items: (typeof orderItems.$inferSelect)[]) => ({
  id: row.id, order_code: row.orderCode, status: row.status, merchant_prep_status: row.merchantPrepStatus,
  customer_name: row.customerNameSnapshot, notes: row.notes, items: items.map(shapeOrderItem), created_at: row.createdAt,
  product_subtotal: row.subtotalAmount, promo_discount: row.promoDiscountAmount, store_payable: storePayable(row),
});
const NEXT_PREP_STATUS: Record<string, string | undefined> = { NEW: 'PREPARING', PREPARING: 'READY' };
const shapeProduct = (row: typeof merchantProducts.$inferSelect) => ({
  id: row.id, branch_id: row.merchantBranchId, name: row.name, category: row.category, price: row.price, description: row.description, status: row.status, sort_order: row.sortOrder,
  length_cm: row.lengthCm, width_cm: row.widthCm, height_cm: row.heightCm, weight_gram: row.weightGram,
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
const shapePlacement = (row: typeof merchantBannerPlacements.$inferSelect) => ({
  id: row.id, name: row.name, description: row.description, price: row.price, duration_days: row.durationDays, status: row.status,
});
const shapeSubmission = (row: typeof merchantBannerSubmissions.$inferSelect, extra: { placement_name?: string; merchant_name?: string } = {}) => ({
  id: row.id, merchant_id: row.merchantId, placement_id: row.placementId, ...extra,
  price_amount: row.priceAmount, duration_days: row.durationDays, status: row.status, rejection_reason: row.rejectionReason,
  starts_at: row.startsAt, ends_at: row.endsAt, banner_image_id: row.bannerImageAssetId, payment_proof_id: row.paymentProofAssetId, created_at: row.createdAt,
});

export function createMerchantService(db: Database, storage: FileStorage) {
  // Split in two (perf audit, 13 Okt 2026): the R2 upload must run BEFORE the transaction opens, never inside it.
  async function uploadBannerImage(image: string, label: string, folder: 'banners' | 'merchants') {
    const decoded = decodeImageDataUrl(image, label);
    const stored = await storage.put(decoded.bytes, decoded.extension, folder);
    return { objectKey: stored.objectKey, mimeType: decoded.mimeType, sizeBytes: stored.sizeBytes, checksum: stored.checksum };
  }
  async function insertBannerImage(store: Database | Transaction, uploaded: Awaited<ReturnType<typeof uploadBannerImage>>, ownerType: string, ownerId: string | null, uploadedBy: string, visibility: 'PUBLIC' | 'PRIVATE'): Promise<string> {
    const [asset] = await store.insert(fileAssets).values({ ...uploaded, ownerType, ownerId, uploadedBy, visibility }).returning({ id: fileAssets.id });
    return asset!.id;
  }

  // Same store-then-insert pipeline as insertBannerImage/insertPublicPhoto: a Merchant's logo/front photo is
  // always PUBLIC so the Marketplace can render it without a session (see public photo endpoint in applications.ts).
  async function insertMerchantPhoto(store: Database | Transaction, uploaded: Awaited<ReturnType<typeof uploadBannerImage>>, merchantId: string, uploadedBy: string): Promise<string> {
    const [asset] = await store.insert(fileAssets).values({ ...uploaded, ownerType: 'MERCHANT', ownerId: merchantId, uploadedBy, visibility: 'PUBLIC' }).returning({ id: fileAssets.id });
    return asset!.id;
  }
  /** One branch sells each product name once; the Merchant gets a sentence instead of the database's refusal. */
  async function requireFreeProductName(branchId: string, name: string, exceptId?: string): Promise<void> {
    const [taken] = await db.select({ id: merchantProducts.id }).from(merchantProducts)
      .where(and(eq(merchantProducts.merchantBranchId, branchId), eq(merchantProducts.nameNormalized, normalizeName(name)), isNull(merchantProducts.deletedAt), exceptId ? ne(merchantProducts.id, exceptId) : undefined));
    if (taken) throw new AppError(409, 'PRODUCT_NAME_TAKEN', 'Produk dengan nama ini sudah ada di cabang ini.');
  }

  return {
    async createProfile(principal: Principal, input: { name: string; merchant_type: 'FOOD' | 'SHOP'; area_id: string; address: string; contact_reference?: string | undefined }, requestId: string) {
      const actor = await authorize(db, principal.userId, principal.sessionId, PERMISSION);
      const [existing] = await db.select({ id: merchants.id }).from(merchants).where(and(eq(merchants.ownerId, actor.user.id), isNull(merchants.deletedAt)));
      if (existing) throw new AppError(409, 'ALREADY_EXISTS', 'Akun ini sudah memiliki profil merchant.');
      return db.transaction(async (tx) => {
        const row = await insertMerchantProfile(tx, { ownerId: actor.user.id, actorId: actor.user.id, input, requestId });
        return shapeMerchant(row);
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

    async setPhotos(principal: Principal, input: { logo?: string | undefined; front_photo?: string | undefined }, requestId: string) {
      const { actor, merchant } = await requireOwnMerchant(db, principal, PERMISSION);
      const before = shapeMerchant(merchant);
      const [uploadedLogo, uploadedFront] = await Promise.all([
        input.logo !== undefined ? uploadBannerImage(input.logo, 'logo', 'merchants') : Promise.resolve(null),
        input.front_photo !== undefined ? uploadBannerImage(input.front_photo, 'front_photo', 'merchants') : Promise.resolve(null),
      ]);
      return db.transaction(async (tx) => {
        const set: { logoAssetId?: string | null; frontPhotoAssetId?: string | null } = {};
        if (uploadedLogo) {
          const assetId = await insertMerchantPhoto(tx, uploadedLogo, merchant.id, actor.user.id);
          set.logoAssetId = assetId;
          if (merchant.logoAssetId) await tx.update(fileAssets).set({ deletedAt: new Date() }).where(eq(fileAssets.id, merchant.logoAssetId));
        }
        if (uploadedFront) {
          const assetId = await insertMerchantPhoto(tx, uploadedFront, merchant.id, actor.user.id);
          set.frontPhotoAssetId = assetId;
          if (merchant.frontPhotoAssetId) await tx.update(fileAssets).set({ deletedAt: new Date() }).where(eq(fileAssets.id, merchant.frontPhotoAssetId));
        }
        const [updated] = await tx.update(merchants).set({ ...set, updatedAt: new Date() }).where(eq(merchants.id, merchant.id)).returning();
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'merchant.photos_updated', entityType: 'merchant', entityId: merchant.id, before, after: shapeMerchant(updated!) });
        return shapeMerchant(updated!);
      });
    },

    async createBranch(principal: Principal, input: { name: string; address: string; latitude?: number | undefined; longitude?: number | undefined; opens_at?: string | undefined; closes_at?: string | undefined; closed_days?: number[] | undefined }, requestId: string) {
      const { actor, merchant } = await requireOwnMerchant(db, principal, PERMISSION);
      const [row] = await db.insert(merchantBranches).values({
        merchantId: merchant.id, name: input.name, address: input.address,
        ...(input.latitude !== undefined ? { latitude: String(input.latitude) } : {}), ...(input.longitude !== undefined ? { longitude: String(input.longitude) } : {}),
        ...(input.opens_at !== undefined ? { opensAt: input.opens_at } : {}), ...(input.closes_at !== undefined ? { closesAt: input.closes_at } : {}),
        ...(input.closed_days !== undefined ? { closedDays: input.closed_days } : {}),
      }).returning();
      await writeAudit(db, { correlationId: requestId, actorId: actor.user.id, action: 'merchant.branch.created', entityType: 'merchant_branch', entityId: row!.id, after: { name: input.name } });
      return shapeBranch(row!);
    },

    async listBranches(principal: Principal) {
      const { merchant } = await requireOwnMerchant(db, principal, PERMISSION);
      const rows = await db.select().from(merchantBranches).where(and(eq(merchantBranches.merchantId, merchant.id), isNull(merchantBranches.deletedAt))).orderBy(asc(merchantBranches.createdAt)).limit(200);
      return rows.map(shapeBranch);
    },

    async updateBranch(principal: Principal, branchId: string, input: { name?: string | undefined; address?: string | undefined; latitude?: number | undefined; longitude?: number | undefined; operating_status?: 'OPEN' | 'CLOSED' | undefined; opens_at?: string | null | undefined; closes_at?: string | null | undefined; closed_days?: number[] | undefined }, requestId: string) {
      const { actor, merchant } = await requireOwnMerchant(db, principal, PERMISSION);
      const [branch] = await db.select().from(merchantBranches).where(and(eq(merchantBranches.id, branchId), eq(merchantBranches.merchantId, merchant.id), isNull(merchantBranches.deletedAt)));
      if (!branch) throw new AppError(404, 'NOT_FOUND', 'Cabang tidak ditemukan.');
      const before = shapeBranch(branch);
      const [updated] = await db.update(merchantBranches).set({
        ...(input.name ? { name: input.name } : {}), ...(input.address ? { address: input.address } : {}),
        ...(input.latitude !== undefined ? { latitude: String(input.latitude) } : {}), ...(input.longitude !== undefined ? { longitude: String(input.longitude) } : {}),
        ...(input.operating_status ? { operatingStatus: input.operating_status } : {}),
        ...(input.opens_at !== undefined ? { opensAt: input.opens_at } : {}), ...(input.closes_at !== undefined ? { closesAt: input.closes_at } : {}),
        ...(input.closed_days !== undefined ? { closedDays: input.closed_days } : {}),
        updatedAt: new Date(),
      }).where(eq(merchantBranches.id, branchId)).returning();
      await writeAudit(db, { correlationId: requestId, actorId: actor.user.id, action: 'merchant.branch.updated', entityType: 'merchant_branch', entityId: branchId, before, after: shapeBranch(updated!) });
      return shapeBranch(updated!);
    },

    // ---- Per-day-of-week hours (Owner decision, 27 Sep 2026): opt-in override of the branch's single daily
    // schedule above — a branch with no rows here just keeps using opensAt/closesAt as before. ------------------
    async listBranchHours(principal: Principal, branchId: string) {
      const { merchant } = await requireOwnMerchant(db, principal, PERMISSION);
      const [branch] = await db.select({ id: merchantBranches.id }).from(merchantBranches).where(and(eq(merchantBranches.id, branchId), eq(merchantBranches.merchantId, merchant.id), isNull(merchantBranches.deletedAt)));
      if (!branch) throw new AppError(404, 'NOT_FOUND', 'Cabang tidak ditemukan.');
      const rows = await db.select().from(merchantBranchHours).where(eq(merchantBranchHours.merchantBranchId, branchId)).orderBy(asc(merchantBranchHours.dayOfWeek));
      return rows.map((row) => ({ day_of_week: row.dayOfWeek, opens_at: row.opensAt, closes_at: row.closesAt }));
    },

    /** Replaces the whole week at once (simpler than per-day CRUD for a 7-toggle form) — an empty list clears the
     * override entirely, reverting the branch back to its single daily opensAt/closesAt. */
    async setBranchHours(principal: Principal, branchId: string, input: { hours: { day_of_week: number; opens_at: string; closes_at: string }[] }, requestId: string) {
      const { actor, merchant } = await requireOwnMerchant(db, principal, PERMISSION);
      const [branch] = await db.select({ id: merchantBranches.id }).from(merchantBranches).where(and(eq(merchantBranches.id, branchId), eq(merchantBranches.merchantId, merchant.id), isNull(merchantBranches.deletedAt)));
      if (!branch) throw new AppError(404, 'NOT_FOUND', 'Cabang tidak ditemukan.');
      return db.transaction(async (tx) => {
        await tx.delete(merchantBranchHours).where(eq(merchantBranchHours.merchantBranchId, branchId));
        if (input.hours.length) await tx.insert(merchantBranchHours).values(input.hours.map((h) => ({ merchantBranchId: branchId, dayOfWeek: h.day_of_week, opensAt: h.opens_at, closesAt: h.closes_at })));
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'merchant.branch.hours_set', entityType: 'merchant_branch', entityId: branchId, after: { days: input.hours.length } });
        const rows = await tx.select().from(merchantBranchHours).where(eq(merchantBranchHours.merchantBranchId, branchId)).orderBy(asc(merchantBranchHours.dayOfWeek));
        return rows.map((row) => ({ day_of_week: row.dayOfWeek, opens_at: row.opensAt, closes_at: row.closesAt }));
      });
    },

    // ---- Orders (AC-MER-005): read-only fulfillment context + own prep status, nothing else ----------
    async listOrders(principal: Principal, query: { scope: 'active' | 'history'; limit: number; cursor?: string | undefined; page?: number | undefined } & OrderFilter) {
      const { merchant } = await requireOwnMerchant(db, principal, PERMISSION);
      const cursor = decodeCursor(query.cursor);
      const rows = await db.select({ order: orders }).from(orders).innerJoin(merchantBranches, eq(merchantBranches.id, orders.merchantBranchId))
        .where(and(eq(merchantBranches.merchantId, merchant.id), isNull(orders.deletedAt), isNotNull(orders.assignedDriverId), orderFilterSql(query), query.scope === 'active' ? notInArray(orders.status, [...TERMINAL]) : inArray(orders.status, [...TERMINAL]),
          cursor ? or(lt(orders.createdAt, new Date(cursor.t)), and(eq(orders.createdAt, new Date(cursor.t)), lt(orders.id, cursor.id))) : undefined))
        .orderBy(desc(orders.createdAt), desc(orders.id)).limit(query.limit + 1).offset(pageOffset(query));
      const orderIds = rows.map((row) => row.order.id);
      const items = orderIds.length ? await db.select().from(orderItems).where(inArray(orderItems.orderId, orderIds)) : [];
      // An order only appears for the Merchant once a driver has it (Cak Ed, 16 Nov 2026).
      const mine = and(eq(merchantBranches.merchantId, merchant.id), isNull(orders.deletedAt), isNotNull(orders.assignedDriverId), orderFilterSql(query));
      const countOf = async (done: boolean) => (await db.select({ total: sql<number>`count(*)::int` }).from(orders).innerJoin(merchantBranches, eq(merchantBranches.id, orders.merchantBranchId)).where(and(mine, done ? inArray(orders.status, [...TERMINAL]) : notInArray(orders.status, [...TERMINAL]))))[0]?.total ?? 0;
      return withStats(pageOf(rows.map((row) => shapeMerchantOrder(row.order, items.filter((item) => item.orderId === row.order.id))), query.limit, (row) => ({ t: row.created_at.toISOString(), id: row.id })), { counts: { active: await countOf(false), history: await countOf(true) } });
    },

    async getOrder(principal: Principal, orderId: string) {
      const { merchant } = await requireOwnMerchant(db, principal, PERMISSION);
      const [row] = await db.select({ order: orders }).from(orders).innerJoin(merchantBranches, eq(merchantBranches.id, orders.merchantBranchId))
        .where(and(eq(orders.id, orderId), eq(merchantBranches.merchantId, merchant.id), isNull(orders.deletedAt), isNotNull(orders.assignedDriverId)));
      if (!row) throw new AppError(404, 'NOT_FOUND', 'Order tidak ditemukan.');
      const items = await db.select().from(orderItems).where(eq(orderItems.orderId, orderId));
      return { ...shapeMerchantOrder(row.order, items), progress: await orderProgressView(db, row.order, { ownPlaceOnly: true }) };
    },

    /** Forward-only, mirroring the Driver progress pattern — this never touches order.status, which stays entirely
     * Admin/Driver's own state machine. A Merchant can only ever move their own prep marker one step at a time. */
    async advancePrepStatus(principal: Principal, orderId: string, requestId: string) {
      const { actor, merchant } = await requireOwnMerchant(db, principal, PERMISSION);
      return db.transaction(async (tx) => {
        const [row] = await tx.select({ order: orders }).from(orders).innerJoin(merchantBranches, eq(merchantBranches.id, orders.merchantBranchId))
          .where(and(eq(orders.id, orderId), eq(merchantBranches.merchantId, merchant.id), isNull(orders.deletedAt), isNotNull(orders.assignedDriverId))).for('update');
        if (!row) throw new AppError(404, 'NOT_FOUND', 'Order tidak ditemukan.');
        const current = row.order.merchantPrepStatus;
        const next = current ? NEXT_PREP_STATUS[current] : undefined;
        if (!next) throw new AppError(422, 'PREP_STATUS_INVALID', 'Status persiapan sudah di tahap akhir atau tidak berlaku untuk order ini.', { current_status: current });
        const [updated] = await tx.update(orders).set({ merchantPrepStatus: next, updatedAt: new Date() }).where(eq(orders.id, orderId)).returning();
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'merchant.order.prep_status_advanced', entityType: 'order', entityId: orderId, before: { merchant_prep_status: current }, after: { merchant_prep_status: next } });
        // The Merchant marked the order ready for pickup: the driver holding it is told at once, with a sound and a push (Cak Ed, 16 Nov 2026).
        if (next === 'READY' && updated!.assignedDriverId) {
          const [target] = await tx.select({ id: users.id, phone: users.whatsappNumber }).from(drivers).innerJoin(users, eq(users.id, drivers.userId)).where(eq(drivers.id, updated!.assignedDriverId));
          const outlet = ((updated!.pickupSnapshot ?? {}) as { outlet_name?: string | null }).outlet_name ?? merchant.name;
          if (target) await notify(tx, { type: 'USER', id: target.id, phone: target.phone }, {
            kind: 'MERCHANT_READY', dedupeKey: 'merchant-ready:' + orderId, whatsappBody: 'Pesanan ' + updated!.orderCode + ' di ' + outlet + ' sudah siap diambil. Buka aplikasi ' + await businessName(tx) + ' untuk melanjutkan.',
            pushTitle: 'Pesanan Siap Diambil', pushBody: outlet + ' menandai pesanan ' + updated!.orderCode + ' siap diambil.', pushUrl: '/#/order/' + orderId, pushTag: 'merchant-ready:' + orderId, entityType: 'order', entityId: orderId, ttlHours: 6,
          });
          emit('cue_merchant_ready', [keys.driver(updated!.assignedDriverId)], { text: 'Pesanan ' + outlet + ' sudah siap diambil' });
          emit('orders', [keys.order(orderId), keys.driver(updated!.assignedDriverId)]);
        }
        const items = await tx.select().from(orderItems).where(eq(orderItems.orderId, orderId));
        return shapeMerchantOrder(updated!, items);
      });
    },

    /** Owner decision, 27 Sep 2026: a Merchant rejecting an incoming order cancels it outright (never sent back to
     * Admin for reassignment) — no fee, since it is never the Customer's or Driver's fault. Reuses the exact same
     * cancellation mechanics as Driver/Admin cancellation (cancelInTx), just with a Merchant-only reason code. */
    async rejectOrder(principal: Principal, orderId: string, input: { reason: string }, requestId: string) {
      const { actor, merchant } = await requireOwnMerchant(db, principal, PERMISSION);
      return db.transaction(async (tx) => {
        const [row] = await tx.select({ order: orders }).from(orders).innerJoin(merchantBranches, eq(merchantBranches.id, orders.merchantBranchId))
          .where(and(eq(orders.id, orderId), eq(merchantBranches.merchantId, merchant.id), isNull(orders.deletedAt))).for('update');
        if (!row) throw new AppError(404, 'NOT_FOUND', 'Order tidak ditemukan.');
        const updated = await cancelInTx(tx, row.order, { reason_code: 'MERCHANT_REJECTED', note: input.reason }, { type: 'MERCHANT', actorId: actor.user.id }, requestId);
        const items = await tx.select().from(orderItems).where(eq(orderItems.orderId, orderId));
        return shapeMerchantOrder(updated, items);
      });
    },

    // ---- Admin: ongkir region assignment (Owner decision, 27 Sep 2026) --------------------------------
    // A Merchant never sets their own branch's ongkir region/tariff — only an Admin, from Master Ongkir,
    // exactly like outlets.regionName for the Driver self-input catalog. This unblocks Marketplace pricing.
    async adminListBranches(principal: Principal, query: { needs_region?: boolean | undefined; q?: string | undefined; limit: number; cursor?: string | undefined }) {
      await authorize(db, principal.userId, principal.sessionId, 'catalog.manage');
      const cursor = decodeCursor(query.cursor);
      const term = query.q ? '%' + query.q.replace(/[%_\\]/g, '\\$&') + '%' : null;
      // The cursor carries milliseconds while the column holds microseconds, so both sides are compared at millisecond precision.
      const createdMs = sql`date_trunc('milliseconds', ${merchantBranches.createdAt})`;
      // Oldest first, so the queue of branches still waiting for a region works front to back; the keyset cursor pages through all of them.
      const rows = await db.select({ branch: merchantBranches, merchantName: merchants.name }).from(merchantBranches)
        .innerJoin(merchants, eq(merchants.id, merchantBranches.merchantId))
        .where(and(isNull(merchantBranches.deletedAt), query.needs_region ? isNull(merchantBranches.regionName) : undefined,
          term ? or(ilike(merchantBranches.name, term), ilike(merchants.name, term), ilike(merchantBranches.address, term)) : undefined,
          cursor ? or(sql`${createdMs} > ${cursor.t}::timestamptz`, and(sql`${createdMs} = ${cursor.t}::timestamptz`, gt(merchantBranches.id, cursor.id))) : undefined))
        .orderBy(createdMs, asc(merchantBranches.id)).limit(query.limit + 1).offset(pageOffset(query));
      const page = pageOf(rows, query.limit, (row) => ({ t: row.branch.createdAt.toISOString(), id: row.branch.id }));
      const scope = and(isNull(merchantBranches.deletedAt), term ? or(ilike(merchantBranches.name, term), ilike(merchants.name, term), ilike(merchantBranches.address, term)) : undefined);
      const [needs] = await db.select({ total: sql<number>`count(*)::int` }).from(merchantBranches).innerJoin(merchants, eq(merchants.id, merchantBranches.merchantId)).where(and(scope, isNull(merchantBranches.regionName)));
      const [all] = await db.select({ total: sql<number>`count(*)::int` }).from(merchantBranches).innerJoin(merchants, eq(merchants.id, merchantBranches.merchantId)).where(scope);
      return { data: page.data.map((row) => ({ ...shapeBranch(row.branch), merchant_name: row.merchantName })), page: { ...page.page, counts: { needs_region: needs?.total ?? 0, all: all?.total ?? 0 } } };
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

    async createProduct(principal: Principal, input: { branch_id: string; name: string; price: number; category?: string | undefined; description?: string | undefined; sort_order?: number | undefined; length_cm?: number | null | undefined; width_cm?: number | null | undefined; height_cm?: number | null | undefined; weight_gram?: number | null | undefined }, requestId: string) {
      const { actor, merchant } = await requireOwnMerchant(db, principal, PERMISSION);
      const [branch] = await db.select({ id: merchantBranches.id }).from(merchantBranches).where(and(eq(merchantBranches.id, input.branch_id), eq(merchantBranches.merchantId, merchant.id), isNull(merchantBranches.deletedAt)));
      if (!branch) throw new AppError(404, 'NOT_FOUND', 'Cabang tidak ditemukan.');
      await requireFreeProductName(branch.id, input.name);
      const [row] = await db.insert(merchantProducts).values({
        merchantBranchId: branch.id, name: input.name, nameNormalized: normalizeName(input.name), category: input.category ?? null,
        price: input.price, description: input.description ?? null, sortOrder: input.sort_order ?? 0,
        ...(merchant.merchantType === 'SHOP' ? { lengthCm: input.length_cm ?? null, widthCm: input.width_cm ?? null, heightCm: input.height_cm ?? null, weightGram: input.weight_gram ?? null } : {}),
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
      // The first photo (by order) is the thumbnail on the product list (Owner, 6 Okt 2026).
      const ids = rows.map((row) => row.product.id);
      const photos = ids.length ? await db.select({ id: merchantProductPhotos.id, productId: merchantProductPhotos.merchantProductId }).from(merchantProductPhotos).where(inArray(merchantProductPhotos.merchantProductId, ids)).orderBy(asc(merchantProductPhotos.sortOrder)) : [];
      const firstPhoto = new Map<string, string>();
      for (const photo of photos) if (!firstPhoto.has(photo.productId)) firstPhoto.set(photo.productId, photo.id);
      return rows.map((row) => ({ ...shapeProduct(row.product), first_photo_id: firstPhoto.get(row.product.id) ?? null }));
    },

    async updateProduct(principal: Principal, productId: string, input: { name?: string | undefined; price?: number | undefined; category?: string | undefined; description?: string | undefined; sort_order?: number | undefined; status?: 'ACTIVE' | 'INACTIVE' | undefined; length_cm?: number | null | undefined; width_cm?: number | null | undefined; height_cm?: number | null | undefined; weight_gram?: number | null | undefined }, requestId: string) {
      const { actor, merchant } = await requireOwnMerchant(db, principal, PERMISSION);
      const [existing] = await db.select({ product: merchantProducts }).from(merchantProducts)
        .innerJoin(merchantBranches, eq(merchantBranches.id, merchantProducts.merchantBranchId))
        .where(and(eq(merchantProducts.id, productId), eq(merchantBranches.merchantId, merchant.id), isNull(merchantProducts.deletedAt)));
      if (!existing) throw new AppError(404, 'NOT_FOUND', 'Produk tidak ditemukan.');
      if (input.name) await requireFreeProductName(existing.product.merchantBranchId, input.name, productId);
      const before = shapeProduct(existing.product);
      const [updated] = await db.update(merchantProducts).set({
        ...(input.name ? { name: input.name, nameNormalized: normalizeName(input.name) } : {}),
        ...(input.price !== undefined ? { price: input.price } : {}), ...(input.category !== undefined ? { category: input.category } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}), ...(input.sort_order !== undefined ? { sortOrder: input.sort_order } : {}),
        ...(input.status ? { status: input.status } : {}),
        ...(merchant.merchantType === 'SHOP' ? {
          ...(input.length_cm !== undefined ? { lengthCm: input.length_cm } : {}), ...(input.width_cm !== undefined ? { widthCm: input.width_cm } : {}),
          ...(input.height_cm !== undefined ? { heightCm: input.height_cm } : {}), ...(input.weight_gram !== undefined ? { weightGram: input.weight_gram } : {}),
        } : {}),
        updatedAt: new Date(),
      }).where(eq(merchantProducts.id, productId)).returning();
      await writeAudit(db, { correlationId: requestId, actorId: actor.user.id, action: 'merchant.product.updated', entityType: 'merchant_product', entityId: productId, before, after: shapeProduct(updated!) });
      return shapeProduct(updated!);
    },

    // ---- Promo (AC-MER-006): automatic at checkout, no code, no Admin approval (Owner decision, 27 Sep 2026) ----
    async createPromo(principal: Principal, input: { branch_id: string; name: string; discount_type: 'PERCENT' | 'FIXED' | 'FREE_ONGKIR'; discount_percent?: number | undefined; discount_amount?: number | undefined; max_discount_amount?: number | null | undefined; min_subtotal_amount?: number | undefined; product_ids?: string[] | null | undefined; starts_at?: string | null | undefined; ends_at?: string | null | undefined }, requestId: string) {
      const { actor, merchant } = await requireOwnMerchant(db, principal, PERMISSION);
      const [branch] = await db.select({ id: merchantBranches.id }).from(merchantBranches).where(and(eq(merchantBranches.id, input.branch_id), eq(merchantBranches.merchantId, merchant.id), isNull(merchantBranches.deletedAt)));
      if (!branch) throw new AppError(404, 'NOT_FOUND', 'Cabang tidak ditemukan.');
      const [row] = await db.insert(merchantPromos).values({
        merchantBranchId: branch.id, name: input.name, discountType: input.discount_type,
        discountPercent: input.discount_type === 'PERCENT' ? input.discount_percent : null, discountAmount: input.discount_type !== 'PERCENT' ? input.discount_amount : null,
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

    async updatePromo(principal: Principal, promoId: string, input: { name?: string | undefined; discount_type?: 'PERCENT' | 'FIXED' | 'FREE_ONGKIR' | undefined; discount_percent?: number | undefined; discount_amount?: number | undefined; max_discount_amount?: number | null | undefined; min_subtotal_amount?: number | undefined; product_ids?: string[] | null | undefined; starts_at?: string | null | undefined; ends_at?: string | null | undefined; status?: 'ACTIVE' | 'INACTIVE' | undefined }, requestId: string) {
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
        ...(input.discount_amount !== undefined || input.discount_type ? { discountAmount: discountType !== 'PERCENT' ? (input.discount_amount ?? existing.promo.discountAmount) : null } : {}),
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
    // Gross sales counts what the driver paid the store: product subtotal minus the store's own promo (deliveryFeeAmount
    // belongs to the Driver/ongkir side, never the Merchant's own take), and only from COMPLETED orders — a cancelled order never sold anything.
    async getFinanceSummary(principal: Principal, query: { branch_id?: string | undefined; days: number }) {
      const { merchant } = await requireOwnMerchant(db, principal, PERMISSION);
      const since = dayRange(businessDate(new Date(Date.now() - (query.days - 1) * 24 * 60 * 60 * 1000))).start;
      const rows = await db.select({ order: orders }).from(orders).innerJoin(merchantBranches, eq(merchantBranches.id, orders.merchantBranchId))
        .where(and(eq(merchantBranches.merchantId, merchant.id), isNull(orders.deletedAt), eq(orders.status, 'COMPLETED'), gte(orders.createdAt, since), query.branch_id ? eq(orders.merchantBranchId, query.branch_id) : undefined));
      const grossSales = rows.reduce((sum, row) => sum + (storePayable(row.order) ?? 0), 0);
      const adminFeeTotal = rows.reduce((sum, row) => sum + (row.order.merchantFeeAmount ?? 0), 0);
      return { days: query.days, order_count: rows.length, gross_sales: grossSales, admin_fee_total: adminFeeTotal, net_amount: grossSales - adminFeeTotal };
    },

    /** Weekly settlement history + running balance (Owner decision, 27 Sep 2026) — the AUTO rows are the actual
     * weekly bill; MANUAL_ADJUSTMENT rows are Admin Keuangan corrections/payouts, both on the same timeline. */
    async getSettlements(principal: Principal, query: { limit: number; cursor?: string | undefined }) {
      const { merchant } = await requireOwnMerchant(db, principal, PERMISSION);
      const cursor = decodeCursor(query.cursor);
      const rows = await db.select().from(merchantSettlements)
        .where(and(eq(merchantSettlements.merchantId, merchant.id), cursor ? or(lt(merchantSettlements.createdAt, new Date(cursor.t)), and(eq(merchantSettlements.createdAt, new Date(cursor.t)), lt(merchantSettlements.id, cursor.id))) : undefined))
        .orderBy(desc(merchantSettlements.createdAt), desc(merchantSettlements.id)).limit(query.limit + 1).offset(pageOffset(query));
      const page = pageOf(rows.map((row) => ({
        id: row.id, kind: row.kind, period_start: row.periodStart, period_end: row.periodEnd, order_count: row.orderCount,
        gross_sales: row.grossSales, admin_fee_total: row.adminFeeTotal, net_amount: row.netAmount, note: row.note, created_at: row.createdAt,
      })), query.limit, (row) => ({ t: row.created_at.toISOString(), id: row.id }));
      return { balance_amount: merchant.balanceAmount, entries: page.data, page: page.page };
    },

    // ---- Marketplace banner ads (Owner decision, 27 Sep 2026) --------------------------------------------
    // Placement catalog: part of Pengaturan > Tampilan Dan Sistem, so Owner only (Cak Ed, 27 Des 2026; until then Admin
    // Operasional managed it too). Reviewing the submissions stays with catalog.manage.
    async createBannerPlacement(principal: Principal, input: { name: string; description?: string | undefined; price: number; duration_days: number }, requestId: string) {
      const actor = await authorize(db, principal.userId, principal.sessionId, 'masterdata.manage');
      const [row] = await db.insert(merchantBannerPlacements).values({ name: input.name, description: input.description ?? null, price: input.price, durationDays: input.duration_days, createdBy: actor.user.id }).returning();
      await writeAudit(db, { correlationId: requestId, actorId: actor.user.id, action: 'marketplace.banner_placement.created', entityType: 'merchant_banner_placement', entityId: row!.id, after: { name: input.name, price: input.price, duration_days: input.duration_days } });
      return shapePlacement(row!);
    },

    async listBannerPlacements(principal: Principal) {
      await authorize(db, principal.userId, principal.sessionId, 'masterdata.manage');
      const rows = await db.select().from(merchantBannerPlacements).where(isNull(merchantBannerPlacements.deletedAt)).orderBy(asc(merchantBannerPlacements.createdAt)).limit(200);
      return rows.map(shapePlacement);
    },

    async updateBannerPlacement(principal: Principal, placementId: string, input: { name?: string | undefined; description?: string | null | undefined; price?: number | undefined; duration_days?: number | undefined; status?: 'ACTIVE' | 'INACTIVE' | undefined }, requestId: string) {
      const actor = await authorize(db, principal.userId, principal.sessionId, 'masterdata.manage');
      const [existing] = await db.select().from(merchantBannerPlacements).where(and(eq(merchantBannerPlacements.id, placementId), isNull(merchantBannerPlacements.deletedAt)));
      if (!existing) throw new AppError(404, 'NOT_FOUND', 'Opsi penempatan tidak ditemukan.');
      const before = shapePlacement(existing);
      const [updated] = await db.update(merchantBannerPlacements).set({
        ...(input.name ? { name: input.name } : {}), ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.price !== undefined ? { price: input.price } : {}), ...(input.duration_days !== undefined ? { durationDays: input.duration_days } : {}),
        ...(input.status ? { status: input.status } : {}), updatedAt: new Date(),
      }).where(eq(merchantBannerPlacements.id, placementId)).returning();
      await writeAudit(db, { correlationId: requestId, actorId: actor.user.id, action: 'marketplace.banner_placement.updated', entityType: 'merchant_banner_placement', entityId: placementId, before, after: shapePlacement(updated!) });
      return shapePlacement(updated!);
    },

    // ---- Merchant side: pick a placement, upload artwork + transfer proof, then confirm via wa.me (client-side) ----
    async listActiveBannerPlacements(principal: Principal) {
      await requireOwnMerchant(db, principal, PERMISSION);
      const rows = await db.select().from(merchantBannerPlacements).where(eq(merchantBannerPlacements.status, 'ACTIVE')).orderBy(asc(merchantBannerPlacements.price));
      return rows.map(shapePlacement);
    },

    async createBannerSubmission(principal: Principal, input: { placement_id: string; banner_image: string; payment_proof: string }, requestId: string) {
      const { actor, merchant } = await requireOwnMerchant(db, principal, PERMISSION);
      const [placement] = await db.select().from(merchantBannerPlacements).where(and(eq(merchantBannerPlacements.id, input.placement_id), eq(merchantBannerPlacements.status, 'ACTIVE')));
      if (!placement) throw new AppError(404, 'NOT_FOUND', 'Opsi penempatan tidak ditemukan atau sudah tidak aktif.');
      const [uploadedBanner, uploadedProof] = await Promise.all([uploadBannerImage(input.banner_image, 'banner_image', 'banners'), uploadBannerImage(input.payment_proof, 'payment_proof', 'banners')]);
      return db.transaction(async (tx) => {
        const bannerImageId = await insertBannerImage(tx, uploadedBanner, 'MERCHANT_BANNER', merchant.id, actor.user.id, 'PUBLIC');
        const proofId = await insertBannerImage(tx, uploadedProof, 'MERCHANT_BANNER_PROOF', merchant.id, actor.user.id, 'PRIVATE');
        const [row] = await tx.insert(merchantBannerSubmissions).values({
          merchantId: merchant.id, placementId: placement.id, bannerImageAssetId: bannerImageId, paymentProofAssetId: proofId,
          priceAmount: placement.price, durationDays: placement.durationDays,
        }).returning();
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'marketplace.banner_submission.created', entityType: 'merchant_banner_submission', entityId: row!.id, after: { placement_id: placement.id, price_amount: placement.price } });
        return shapeSubmission(row!, { placement_name: placement.name });
      });
    },

    async listOwnBannerSubmissions(principal: Principal) {
      const { merchant } = await requireOwnMerchant(db, principal, PERMISSION);
      const rows = await db.select({ submission: merchantBannerSubmissions, placementName: merchantBannerPlacements.name }).from(merchantBannerSubmissions)
        .innerJoin(merchantBannerPlacements, eq(merchantBannerPlacements.id, merchantBannerSubmissions.placementId))
        .where(and(eq(merchantBannerSubmissions.merchantId, merchant.id), isNull(merchantBannerSubmissions.deletedAt))).orderBy(desc(merchantBannerSubmissions.createdAt)).limit(100);
      return rows.map((row) => shapeSubmission(row.submission, { placement_name: row.placementName }));
    },

    /** Only a REJECTED submission's own proof can be replaced — the Merchant does not re-pick a placement or price. */
    async resubmitBannerProof(principal: Principal, submissionId: string, input: { payment_proof: string }, requestId: string) {
      const { actor, merchant } = await requireOwnMerchant(db, principal, PERMISSION);
      const [existing] = await db.select().from(merchantBannerSubmissions).where(and(eq(merchantBannerSubmissions.id, submissionId), eq(merchantBannerSubmissions.merchantId, merchant.id), isNull(merchantBannerSubmissions.deletedAt)));
      if (!existing) throw new AppError(404, 'NOT_FOUND', 'Pengajuan banner tidak ditemukan.');
      if (existing.status !== 'REJECTED') throw new AppError(422, 'SUBMISSION_INVALID_STATE', 'Hanya pengajuan yang ditolak yang bisa diunggah ulang.', { current_status: existing.status });
      const uploadedProof = await uploadBannerImage(input.payment_proof, 'payment_proof', 'banners');
      return db.transaction(async (tx) => {
        const proofId = await insertBannerImage(tx, uploadedProof, 'MERCHANT_BANNER_PROOF', merchant.id, actor.user.id, 'PRIVATE');
        const [updated] = await tx.update(merchantBannerSubmissions).set({ paymentProofAssetId: proofId, status: 'SUBMITTED', rejectionReason: null, reviewedBy: null, reviewedAt: null, updatedAt: new Date() }).where(eq(merchantBannerSubmissions.id, submissionId)).returning();
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'marketplace.banner_submission.proof_resubmitted', entityType: 'merchant_banner_submission', entityId: submissionId, before: { status: existing.status }, after: { status: 'SUBMITTED' } });
        return shapeSubmission(updated!);
      });
    },

    // ---- Admin review queue -------------------------------------------------------------------------------
    async listBannerSubmissions(principal: Principal, query: { status?: 'SUBMITTED' | 'APPROVED' | 'REJECTED' | undefined }) {
      await authorize(db, principal.userId, principal.sessionId, CATALOG_PERMISSION);
      const rows = await db.select({ submission: merchantBannerSubmissions, placementName: merchantBannerPlacements.name, merchantName: merchants.name }).from(merchantBannerSubmissions)
        .innerJoin(merchantBannerPlacements, eq(merchantBannerPlacements.id, merchantBannerSubmissions.placementId)).innerJoin(merchants, eq(merchants.id, merchantBannerSubmissions.merchantId))
        .where(and(isNull(merchantBannerSubmissions.deletedAt), query.status ? eq(merchantBannerSubmissions.status, query.status) : undefined))
        .orderBy(desc(merchantBannerSubmissions.createdAt)).limit(200);
      return rows.map((row) => shapeSubmission(row.submission, { placement_name: row.placementName, merchant_name: row.merchantName }));
    },

    async approveBannerSubmission(principal: Principal, submissionId: string, requestId: string) {
      const actor = await authorize(db, principal.userId, principal.sessionId, CATALOG_PERMISSION);
      return db.transaction(async (tx) => {
        const [existing] = await tx.select().from(merchantBannerSubmissions).where(and(eq(merchantBannerSubmissions.id, submissionId), isNull(merchantBannerSubmissions.deletedAt))).for('update');
        if (!existing) throw new AppError(404, 'NOT_FOUND', 'Pengajuan banner tidak ditemukan.');
        if (existing.status !== 'SUBMITTED') throw new AppError(422, 'SUBMISSION_INVALID_STATE', 'Hanya pengajuan menunggu verifikasi yang bisa disetujui.', { current_status: existing.status });
        const startsAt = new Date();
        const endsAt = new Date(startsAt.getTime() + existing.durationDays * 24 * 60 * 60 * 1000);
        const [updated] = await tx.update(merchantBannerSubmissions).set({ status: 'APPROVED', reviewedBy: actor.user.id, reviewedAt: new Date(), startsAt, endsAt, updatedAt: new Date() }).where(eq(merchantBannerSubmissions.id, submissionId)).returning();
        // A verified banner payment is company income and cash in (audit B4, Owner 12 Nov 2026): book it once, on approval.
        if (existing.priceAmount > 0) {
          const [placement] = await tx.select({ name: merchantBannerPlacements.name }).from(merchantBannerPlacements).where(eq(merchantBannerPlacements.id, existing.placementId));
          const [merchant] = await tx.select({ name: merchants.name }).from(merchants).where(eq(merchants.id, existing.merchantId));
          const today = businessDate();
          const [income] = await tx.insert(otherIncomes).values({ kind: 'IKLAN_BANNER', amount: existing.priceAmount, incomeDate: today, description: 'Iklan banner ' + (merchant?.name ?? 'Merchant') + ' (' + (placement?.name ?? 'banner') + ', ' + existing.durationDays + ' hari)', bannerSubmissionId: existing.id, createdBy: actor.user.id })
            .onConflictDoNothing({ target: otherIncomes.bannerSubmissionId }).returning();
          const account = income ? await findActiveSaldoAccount(tx) : undefined;
          if (income && account) await postAccountEntry(tx, { accountId: account.id, direction: 'IN', amount: income.amount, source: 'OTHER_INCOME', referenceId: income.id, businessDate: today, description: 'IKLAN_BANNER' });
        }
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'marketplace.banner_submission.approved', entityType: 'merchant_banner_submission', entityId: submissionId, before: { status: existing.status }, after: { status: 'APPROVED', starts_at: startsAt, ends_at: endsAt } });
        return shapeSubmission(updated!);
      });
    },

    async rejectBannerSubmission(principal: Principal, submissionId: string, input: { reason: string }, requestId: string) {
      const actor = await authorize(db, principal.userId, principal.sessionId, CATALOG_PERMISSION);
      return db.transaction(async (tx) => {
        const [existing] = await tx.select().from(merchantBannerSubmissions).where(and(eq(merchantBannerSubmissions.id, submissionId), isNull(merchantBannerSubmissions.deletedAt))).for('update');
        if (!existing) throw new AppError(404, 'NOT_FOUND', 'Pengajuan banner tidak ditemukan.');
        if (existing.status !== 'SUBMITTED') throw new AppError(422, 'SUBMISSION_INVALID_STATE', 'Hanya pengajuan menunggu verifikasi yang bisa ditolak.', { current_status: existing.status });
        const [updated] = await tx.update(merchantBannerSubmissions).set({ status: 'REJECTED', rejectionReason: input.reason, reviewedBy: actor.user.id, reviewedAt: new Date(), updatedAt: new Date() }).where(eq(merchantBannerSubmissions.id, submissionId)).returning();
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'marketplace.banner_submission.rejected', entityType: 'merchant_banner_submission', entityId: submissionId, before: { status: existing.status }, after: { status: 'REJECTED', reason: input.reason } });
        return shapeSubmission(updated!);
      });
    },

    // ---- Public: currently displayable banners on the Marketplace home, no auth ------------------------------
    /** Newest approved banners first: a banner Admin just approved must be visible right away, not queue behind older ones once more than 20 are live. */
    async listPublicBanners() {
      const now = new Date();
      const rows = await db.select({ submission: merchantBannerSubmissions, merchant: merchants }).from(merchantBannerSubmissions)
        .innerJoin(merchants, eq(merchants.id, merchantBannerSubmissions.merchantId))
        .where(and(eq(merchantBannerSubmissions.status, 'APPROVED'), lte(merchantBannerSubmissions.startsAt, now), gt(merchantBannerSubmissions.endsAt, now)))
        .orderBy(desc(merchantBannerSubmissions.startsAt)).limit(20);
      return rows.map((row) => ({
        id: row.submission.id, image_url: '/api/v1/public/marketplace/banners/' + row.submission.id + '/image',
        merchant: { id: row.merchant.id, name: row.merchant.name, slug: row.merchant.slug, merchant_type: row.merchant.merchantType, area_id: row.merchant.areaId },
      }));
    },

    async publicBannerImage(submissionId: string) {
      const now = new Date();
      const [row] = await db.select({ assetId: merchantBannerSubmissions.bannerImageAssetId }).from(merchantBannerSubmissions)
        .where(and(eq(merchantBannerSubmissions.id, submissionId), eq(merchantBannerSubmissions.status, 'APPROVED'), lte(merchantBannerSubmissions.startsAt, now), gt(merchantBannerSubmissions.endsAt, now)));
      if (!row) throw new AppError(404, 'NOT_FOUND', 'Banner tidak ditemukan.');
      const [asset] = await db.select().from(fileAssets).where(eq(fileAssets.id, row.assetId));
      if (!asset) throw new AppError(404, 'NOT_FOUND', 'Banner tidak ditemukan.');
      return { bytes: await storage.read(asset.objectKey), mimeType: asset.mimeType };
    },
  };
}
export type MerchantService = ReturnType<typeof createMerchantService>;

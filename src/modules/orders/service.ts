import { loadProgressGaps, loadSameSpotRadius, SAME_SPOT_DEFAULT_METERS } from '../settings/progress-gaps.js';
import { emit, keys } from '../realtime/hub.js';
import { PROGRESS_PHRASES } from '../../shared/sound-catalog.js';
import { listRegionOptions } from '../pricing/regions.js';
import { createCache } from '../../shared/cache.js';
import { regionKey } from '../master/region.js';
import { locate } from '../regionmap/service.js';
import { learnOutletPosition } from '../catalog/outlet-tidy.js';
import { afterAnswer, arrivedAtPlace, checkRegion, regionCheckExempt, regionFlags, regionPlaceFor, regionPlacesView, settledHere, storedCheck, withCurrentChecks, withPlaceChanged, withRegionCheck, type RegionCheck, type RegionPlace } from './region-check.js';
import { distanceText, REGION_PIN_MAX_M, type RegionNotMoved, type RegionRepriced } from '../../shared/region-check.js';
import { randomBytes, randomUUID } from 'node:crypto';
import { and, asc, desc, eq, gte, ilike, inArray, isNotNull, isNull, lt, ne, notInArray, or, sql } from 'drizzle-orm';
import type { RainPhotoAssessor } from '../../adapters/rain-photo-assessor.js';
import type { NotaReader } from '../../adapters/nota-reader.js';
import { NOTA_UNREAD, type NotaResult } from '../../shared/nota-total.js';
import { WHOLE_ORDER_PURCHASE } from '../../shared/purchase-rows.js';
import type { FileStorage } from '../../adapters/storage.js';
import type { Config } from '../../config/env.js';
import type { Database, Transaction } from '../../db/client.js';
import { areas, cancelReasons, customers, driverBalanceEntries, driverLocations, driverProgressSnapshots, drivers, fileAssets, invoiceItems, invoices, merchantBranches, merchantBranchHours, merchantPromos, merchantProductOptionChoices, merchantProductOptionGroups, merchantProductSkus, merchantProducts, merchants, operatingHours, orderAssignments, orderEvents, orderItemChecks, orderMessages, orderPortalLinks, orders, payments, roles, serviceTypes, orderItems, outlets, products, ratings, regionBoundaries, geofenceConfigs, serviceUnits, staffAttendance, staffDutySessions, userRoles, users, rewardRedemptions, additionalCharges, companyAccounts } from '../../db/schema.js';
import { CASH_SERVICE_CODE, cashSummary, cashAccountText, isOnePlaceService, type CashDetail, type CashHandler } from '../../shared/cash-service.js';
import type { CashRequest } from './contracts.js';
import { writeAudit } from '../../shared/audit.js';
import { AppError } from '../../shared/errors.js';
import { decodeImageDataUrl } from '../../shared/images.js';
import { countByColumn, decodeCursor, pageOf, withStats, pageOffset } from '../../shared/pagination.js';
import { hashToken, normalizeWhatsapp, openValue, phoneSearchDigits, sealValue } from '../../shared/security.js';
import { businessDate, isClosedDay, isWithinHours, jakartaDayOfWeek } from '../../shared/time.js';
import type { Principal } from '../auth/service.js';
import type { RainSatellite } from '../weather/rain-satellite.js';
import { requireOwnDriver } from '../drivers/access.js';
import { assertGpsOn, syncDriverState } from '../drivers/operations.js';
import { accessContext, authorize } from '../rbac/policy.js';
import type { PermissionKey } from '../rbac/registry.js';
import { loadPricingContext, loadServiceTiers } from '../pricing/context.js';
import { serviceWindow } from '../pricing/window.js';
import { routeFareBasis, tripRouteLine, type RouteBasis } from '../pricing/route-quote.js';
import { loadRouteFareConfig } from '../pricing/route-fare.js';
import { loadActiveMerchantFee } from '../master/service.js';
import { boncenganSplit, commissionShares, postEntry, postOrderSettlement, promoShares, companyFeeOf } from '../finance/ledger.js';
import { pushOrderProgress } from '../notifications/customer-push.js';
import { businessName, notify, PORTAL_TOKEN_PURPOSE, queueAdminNotice, queueDriverAssigned, queueOutletPriceRise, queueOutletSecondChange } from '../notifications/triggers.js';
import { renderMessage } from '../notifications/templates.js';
import { distanceMeters } from '../../shared/geo.js';
import { isSelfOrder } from '../rewards/service.js';
import { flagReusedPhoto, raiseFraudFlag, FAR_FROM_CUSTOMER_METERS, REPEATED_PAIR_THRESHOLD } from '../fraud/service.js';
import { evaluateAfterCompletion, expireDue, pickClaimedReward, redeemReward } from '../rewards/service.js';
import { combineGoodsSizes, computeItemSize, loadItemSizeTiers, type ItemSizeResult } from '../pricing/item-size.js';
import { computeQuote, extraPlaceAmount, outletChangeCharge, OUTLET_CHANGE_FEE, OUTLET_CHANGE_FREE, rateInfo, type PricingRules, type QuoteInput, type QuotePart, type Rate, type RouteType } from '../pricing/quote.js';
import { createOrderRain, latestRainIdentified, rainChanges, rainText, type RainPhone, type RainProof } from './rain.js';
import { placesPricing } from './places-pricing.js';
import { autoRoute, regionPoint } from './auto-route.js';
import { applyAmounts, noLamkotStops, normalizePlan, priceRoutePlan, stopKeys, type PlanDestination, type PlanPickup, type RoutePlan, type RoutePlanView } from './route-plan.js';
import { storePayable } from './store-payable.js';
import { OUTLET_CHANGE_REASONS, type OutletSetInput, type PlaceChangeInput, type RoutePlanInput } from './contracts.js';
import { orderFilterSql, regionFilterSql, type OrderFilter, type RegionFilter } from './list-filter.js';
import type { AdminOrderRequest, AdminQuoteRequest, AdminRainLookupRequest, ShippingCheckRequest, MarketplaceCartOrderRequest, MarketplaceCartQuoteRequest, MarketplaceDriversRequest, MarketplaceOrderRequest, MarketplaceQuoteRequest, OrderRequest, QuoteRequest, ServiceOrderRequest, ServiceQuoteRequest } from './contracts.js';
import type { DeliveryFeePayer } from './parties.js';
import { resolveDriverOrderParties } from './parties.js';
import { isOperationalDriver } from '../drivers/status.js';

type Store = Database | Transaction;
const PORTAL_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export * from './pickup-progress.js';
export * from './cancel.js';
import { TERMINAL, OUTLET_PENDING_ADDRESS, OUTLET_PRICE_LIMIT, OUTLET_SET_RADIUS_METERS, outletPending, outletAwaitingApproval, pickupNames, pickupLabels, pressTime, waitingSegments, pickupStops, pickedStops, nextProgressFor, chargesOpen, placeServiceAllowed, type PickupSnapshot, type PickupPlace, type PickupDetails } from './pickup-progress.js';
import { cancelInTx, closedShopFee } from './cancel.js';
import { cancelPreview, cancelStage, isNoLamkotOrder, positionRegions } from './cancel-billing.js';
import { closeDispatch, hasLiveOffer, startDispatch } from './dispatch.js';
import { eligibleDrivers, genderLabel, listRequestableDrivers, type GenderCode } from './driver-request.js';

/** Keeps the Validasi Region result of one place on the order, read fresh so a step that also rewrote the snapshot is not undone. */
async function keepRegionCheck(store: Store, orderId: string, check: RegionCheck, known: RegionCheck | null): Promise<void> {
  const [row] = await store.select({ status: orders.status, pickupSnapshot: orders.pickupSnapshot, destinationSnapshot: orders.destinationSnapshot, pricingSnapshot: orders.pricingSnapshot }).from(orders).where(eq(orders.id, orderId));
  if (row) await store.update(orders).set({ destinationSnapshot: withRegionCheck(row, check, known) }).where(eq(orders.id, orderId));
}
/** Validasi Region without a position from the phone: a location ping this fresh and this accurate may stand in, but only to confirm the region. */
const REGION_PING_MAX_AGE_MS = 60_000;
const REGION_PING_MAX_ACCURACY_M = 100;
type RegionInput = { latitude?: number | undefined; longitude?: number | undefined; accuracy_m?: number | undefined; queued?: boolean | undefined; region_choice?: string | undefined; region_point?: { latitude: number; longitude: number } | undefined };

const toQuoteInput = (input: Omit<QuoteRequest, 'places' | 'extra_destinations' | 'destination_quantity'>, originRegion?: string | undefined): QuoteInput => ({
  tariff_type: input.tariff_type, route: input.route, destination_region: input.destination_region, origin_region: originRegion ?? input.origin_region,
  destination_tariff_type: input.destination_tariff_type, origin_tariff_type: input.origin_tariff_type, order_count: input.order_count, item_count: input.item_count, extra_stops: input.extra_stops,
  // Night and out-of-hours are set by the server clock (serviceWindow), not by the client, so they are not copied here.
  // Waiting time is measured from Tiba di Pickup to Pesanan Diambil (settleWaiting), never typed in at order time.
  waiting_minutes: 0, night: false, rain: input.rain, out_of_operation: false, round_trip: input.round_trip, parking_amount: input.parking_amount,
});

/** A Tambah Tempat place with its charge switched off must be within this distance of the previous place (Cak Ed, 22 Nov 2026). */
const PLACE_FREE_RADIUS_METERS = 25;

export type OrderService = ReturnType<typeof createOrderService>;

/** Completion signals: the driver ordering for their own number, and a completion far from where the customer shared their position. Recorded, never blocked. */
/** Steps that may share one spot (Cak Ed, 23 Nov 2026). */
const SAME_SPOT_OK = new Set(['ARRIVED_PICKUP', 'PICKED_UP', 'GOING_TO_CUSTOMER']);
const PROGRESS_LABELS: Record<string, string> = { GOING_TO_PICKUP: 'Menuju Pickup', ARRIVED_PICKUP: 'Tiba Di Pickup', PICKED_UP: 'Pesanan Diambil', GOING_TO_CUSTOMER: 'Menuju Tujuan', ARRIVED_CUSTOMER: 'Tiba Di Tujuan', COMPLETED: 'Selesai' };
/** Two neighbouring progress presses at one spot are only fine inside the allowed group; Selesai right after Tiba Di Tujuan is the normal doorstep. */
export function sameSpotAnomaly(previous: string, current: string, meters: number, radius = SAME_SPOT_DEFAULT_METERS): boolean {
  if (meters > radius) return false;
  if (SAME_SPOT_OK.has(previous) && SAME_SPOT_OK.has(current)) return false;
  if (previous === 'ARRIVED_CUSTOMER' && current === 'COMPLETED') return false;
  return true;
}

async function flagCompletion(tx: Transaction, order: typeof orders.$inferSelect, driverId: string, actorId: string, input: { latitude?: number | undefined; longitude?: number | undefined; accuracy_m?: number | undefined }, requestId: string): Promise<void> {
  if (await isSelfOrder(tx, order.id)) await raiseFraudFlag(tx, { kind: 'SELF_ORDER', requestId, actorId, entityType: 'order', entityId: order.id, driverId, details: { order_code: order.orderCode } });
  // Poin 23 (Cak Ed, 16 Nov 2026): no hard limit, only a "Dicurigai" marker when the same customer keeps landing on the same driver. Recorded once per further order, payout never blocked.
  if (order.customerWhatsappSnapshot) {
    const since = new Date(Date.now() - 30 * 86_400_000);
    const [pair] = await tx.select({ total: sql<number>`count(*)::int` }).from(orders).where(and(eq(orders.assignedDriverId, driverId), eq(orders.customerWhatsappSnapshot, order.customerWhatsappSnapshot), eq(orders.status, 'COMPLETED'), gte(orders.completedAt, since)));
    if ((pair?.total ?? 0) >= REPEATED_PAIR_THRESHOLD) await raiseFraudFlag(tx, { kind: 'REPEATED_PAIR', requestId, actorId, entityType: 'order', entityId: order.id, driverId, details: { order_code: order.orderCode, orders_with_same_customer_30_days: pair!.total } });
  }
  if (input.accuracy_m !== undefined && input.accuracy_m === 0) await raiseFraudFlag(tx, { kind: 'GPS_ACCURACY_ZERO', requestId, actorId, entityType: 'order', entityId: order.id, driverId, details: { context: 'order-completed', accuracy_m: 0 } });
  if (input.latitude !== undefined && input.longitude !== undefined && order.customerSharedLat !== null && order.customerSharedLng !== null) {
    const distance = distanceMeters({ lat: input.latitude, lng: input.longitude }, { lat: Number(order.customerSharedLat), lng: Number(order.customerSharedLng) });
    if (distance > FAR_FROM_CUSTOMER_METERS) await raiseFraudFlag(tx, { kind: 'COMPLETED_FAR_FROM_CUSTOMER', requestId, actorId, entityType: 'order', entityId: order.id, driverId, details: { order_code: order.orderCode, distance_m: distance, accuracy_m: input.accuracy_m ?? null } });
  }
}


/** Boncengan (Owner, 21 Okt 2026): ongkir is 2,5x the regular ongkir and is split 60% main driver, 40% second driver. */
export const BONCENGAN_MULTIPLIER = 2.5;
export const BONCENGAN_MAIN_PERCENT = 60;

export function createOrderService(db: Database, storage: FileStorage, config: Config, sources: { rainSatellite: RainSatellite; rainPhotoAssessor: RainPhotoAssessor; notaReader?: NotaReader | null }) {
  const rain = createOrderRain(db, sources.rainSatellite, sources.rainPhotoAssessor);
  const requestableDriversCache = createCache<Awaited<ReturnType<typeof listRequestableDrivers>>>(config.nodeEnv === 'test' ? 1 : 20_000);
  /** Customer invoices always live on the customer host (app.), whichever portal the creator is signed in on — a link
   * built from window.location.origin came out as driver.caked.id/portal/… (Owner, 20 Okt 2026). */
  const portalLink = (token: string): string => config.allowedOrigin.replace(/\/+$/, '') + '/portal/' + token;
  /** The text behind the "Kirim via WhatsApp" button, from the Owner-editable INVOICE_SHARE template. */
  const portalMessage = async (store: Database | Transaction, order: { customerNameSnapshot: string; orderCode: string }, token: string): Promise<string> =>
    renderMessage(store, 'INVOICE_SHARE', { nama: order.customerNameSnapshot, kode_order: order.orderCode, link: portalLink(token), usaha: await businessName(store) });
  const money = (value: number) => value;

  /** Sequential per business day (CED-YYMMDD-0001). The advisory lock stops two orders taking one number. */
  async function nextCode(tx: Transaction, prefix: 'CED' | 'INV'): Promise<string> {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'code:' + prefix}))`);
    const stamp = businessDate().replaceAll('-', '').slice(2);
    const pattern = prefix + '-' + stamp + '-%';
    const [row] = prefix === 'CED'
      ? await tx.select({ total: sql<number>`count(*)::int` }).from(orders).where(sql`${orders.orderCode} like ${pattern}`)
      : await tx.select({ total: sql<number>`count(*)::int` }).from(invoices).where(sql`${invoices.invoiceNumber} like ${pattern}`);
    return prefix + '-' + stamp + '-' + String((row?.total ?? 0) + 1).padStart(4, '0');
  }

  async function issuePortalLink(tx: Transaction, orderId: string): Promise<{ token: string; expiresAt: Date }> {
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + PORTAL_TTL_MS);
    const tokenHash = hashToken(token, config.tokenSecret);
    const tokenSealed = sealValue(token, config.tokenSecret, PORTAL_TOKEN_PURPOSE);
    await tx.insert(orderPortalLinks).values({ orderId, tokenHash, tokenSealed, expiresAt }).onConflictDoUpdate({ target: orderPortalLinks.orderId, set: { tokenHash, tokenSealed, expiresAt, revokedAt: null, createdAt: new Date() } });
    return { token, expiresAt };
  }

  // Split in two (perf audit, 13 Okt 2026): the R2 PUT inside storage.put() is a network call that used to run
  // while every one of this function's 8 callers held a DB transaction open around it — a Postgres transaction
  // normally holds its pool connection for single-digit milliseconds, an R2 PUT is tens to thousands of ms, worse
  // on any R2 hiccup. uploadOrderImage() does the decode + upload and must be called BEFORE opening the
  // transaction; insertOrderImage() only records the file_assets row and runs inside it once the order id (which
  // for an order-creation flow doesn't exist until mid-transaction) is known.
  async function uploadOrderImage(image: string, label: string) {
    const decoded = decodeImageDataUrl(image, label);
    const stored = await storage.put(decoded.bytes, decoded.extension, 'orders');
    return { objectKey: stored.objectKey, mimeType: decoded.mimeType, sizeBytes: stored.sizeBytes, checksum: stored.checksum };
  }
  async function insertOrderImage(tx: Transaction, uploaded: Awaited<ReturnType<typeof uploadOrderImage>>, orderId: string, uploadedBy: string | null, requestId?: string): Promise<string> {
    const [asset] = await tx.insert(fileAssets).values({ ...uploaded, ownerType: 'ORDER', ownerId: orderId, uploadedBy }).returning({ id: fileAssets.id });
    // The same picture already used on another order is a classic fake proof; recorded in Log Audit, never blocked.
    if (requestId) await flagReusedPhoto(tx, { checksum: uploaded.checksum, ownerTypes: ['ORDER'], exceptOwnerId: orderId, requestId, actorId: uploadedBy, entityType: 'order', entityId: orderId, driverId: null, context: 'order-photo' });
    return asset!.id;
  }

  /** Catalogue items are always priced from the server-side product row, never from the client. */
  async function priceItems(store: Store, items: { product_id: string; quantity: number }[]) {
    if (!items.length) return [] as { kind: 'PRODUCT'; code: string; label: string; amount: number; product: typeof products.$inferSelect; quantity: number }[];
    const rows = await store.select().from(products).where(and(inArray(products.id, items.map((item) => item.product_id)), eq(products.status, 'ACTIVE'), isNull(products.deletedAt)));
    const missing = items.filter((item) => !rows.some((row) => row.id === item.product_id));
    if (missing.length) throw new AppError(422, 'PRODUCT_NOT_FOUND', 'Sebagian produk tidak tersedia atau sudah nonaktif.', { product_ids: missing.map((item) => item.product_id) });
    return items.map((item) => {
      const product = rows.find((row) => row.id === item.product_id)!;
      return { kind: 'PRODUCT' as const, code: 'PRODUCT', label: product.name + ' × ' + item.quantity, amount: product.price * item.quantity, product, quantity: item.quantity };
    });
  }

  /** Marketplace items are always priced from the merchant's own product row, never from the client. Unlike the
   * driver catalog, every item must also belong to the one branch being ordered from — no mixing branches.
   * Chosen option choices (size, topping, add-on — AC-MER-002) adjust the unit price server-side; a required
   * SINGLE group with no matching choice, or more than one choice picked from a SINGLE group, is rejected. */
  async function priceMerchantItems(store: Store, branchId: string, items: { product_id: string; quantity: number; option_choice_ids?: string[] | undefined; sku_key?: string | undefined; note?: string | undefined }[]) {
    const rows = await store.select().from(merchantProducts).where(and(inArray(merchantProducts.id, items.map((item) => item.product_id)), eq(merchantProducts.merchantBranchId, branchId), eq(merchantProducts.status, 'ACTIVE'), isNull(merchantProducts.deletedAt)));
    const missing = items.filter((item) => !rows.some((row) => row.id === item.product_id));
    if (missing.length) throw new AppError(422, 'PRODUCT_NOT_FOUND', 'Sebagian produk tidak tersedia atau sudah nonaktif.', { product_ids: missing.map((item) => item.product_id) });

    const productIds = rows.map((row) => row.id);
    const groups = productIds.length ? await store.select().from(merchantProductOptionGroups).where(and(inArray(merchantProductOptionGroups.merchantProductId, productIds), isNull(merchantProductOptionGroups.deletedAt))) : [];
    const groupIds = groups.map((group) => group.id);
    const choices = groupIds.length ? await store.select().from(merchantProductOptionChoices).where(and(inArray(merchantProductOptionChoices.optionGroupId, groupIds), eq(merchantProductOptionChoices.status, 'ACTIVE'))) : [];

    // Variants (Owner, 5 Okt 2026): a product with variants is sold per combination; only an ACTIVE combination can be ordered.
    const skus = productIds.length ? await store.select().from(merchantProductSkus).where(and(inArray(merchantProductSkus.merchantProductId, productIds), isNull(merchantProductSkus.deletedAt))) : [];
    return items.map((item) => {
      const product = rows.find((row) => row.id === item.product_id)!;
      const productSkus = skus.filter((sku) => sku.merchantProductId === product.id);
      const sku = productSkus.length ? productSkus.find((row) => row.comboKey === item.sku_key) : undefined;
      if (productSkus.length && (!sku || sku.status !== 'ACTIVE')) throw new AppError(422, 'SKU_UNAVAILABLE', 'Pilihan "' + product.name + '" ini tidak tersedia. Pilih kombinasi lain.', { product_id: product.id });
      if (!productSkus.length && item.sku_key) throw new AppError(422, 'SKU_INVALID', 'Produk ini tidak memiliki variasi.', { product_id: product.id });
      const productGroups = groups.filter((group) => group.merchantProductId === product.id);
      const chosenIds = new Set(item.option_choice_ids ?? []);
      const chosenChoices = choices.filter((choice) => chosenIds.has(choice.id) && productGroups.some((group) => group.id === choice.optionGroupId));
      if (chosenChoices.length !== chosenIds.size) throw new AppError(422, 'OPTION_NOT_FOUND', 'Sebagian pilihan produk tidak tersedia atau sudah nonaktif.', { product_id: product.id });
      for (const group of productGroups) {
        const picked = chosenChoices.filter((choice) => choice.optionGroupId === group.id);
        if (group.selectionType === 'SINGLE' && picked.length > 1) throw new AppError(422, 'OPTION_INVALID', 'Hanya boleh memilih satu pilihan dari "' + group.name + '".', { group_id: group.id });
        if (group.required && picked.length === 0) throw new AppError(422, 'OPTION_REQUIRED', 'Pilihan "' + group.name + '" wajib diisi.', { group_id: group.id });
      }
      const optionsTotal = chosenChoices.reduce((sum, choice) => sum + choice.priceDelta, 0);
      const unitPrice = (sku ? sku.price : product.price) + optionsTotal;
      const label = product.name + (sku ? ' [' + sku.label + ']' : '') + (chosenChoices.length ? ' (' + chosenChoices.map((choice) => choice.name).join(', ') + ')' : '') + (item.note ? ' - Catatan: ' + item.note : '') + ' × ' + item.quantity;
      const requests = [...(sku ? [sku.label] : []), ...chosenChoices.map((choice) => choice.name)];
      return { kind: 'PRODUCT' as const, code: 'PRODUCT', label, amount: unitPrice * item.quantity, product, quantity: item.quantity, unitPrice, requests, note: item.note ?? null };
    });
  }

  /** Automatic promo, never a code the Customer types in (Owner decision, 27 Sep 2026). When several active promos
   * qualify, the one giving the biggest discount wins — no priority field to configure, kept deliberately simple.
   * A promo scoped to specific products only discounts the subtotal of the matching lines, never the whole cart. */
  async function findBestPromo(store: Store, branchId: string, productLines: { product: { id: string }; amount: number }[], deliveryFee: number) {
    const now = new Date();
    const candidates = await store.select().from(merchantPromos).where(and(eq(merchantPromos.merchantBranchId, branchId), eq(merchantPromos.status, 'ACTIVE'), isNull(merchantPromos.deletedAt)));
    let best: { promo: typeof merchantPromos.$inferSelect; discount: number } | null = null;
    for (const promo of candidates) {
      if (promo.startsAt && promo.startsAt > now) continue;
      if (promo.endsAt && promo.endsAt < now) continue;
      const productIds = promo.productIds as string[] | null;
      const qualifyingLines = productIds && productIds.length ? productLines.filter((line) => productIds.includes(line.product.id)) : productLines;
      const qualifyingSubtotal = qualifyingLines.reduce((sum, line) => sum + line.amount, 0);
      if (qualifyingSubtotal <= 0 || qualifyingSubtotal < promo.minSubtotalAmount) continue;
      // FREE_ONGKIR (Owner decision, 27 Sep 2026) waives the delivery fee, never the product subtotal — capped at
      // whatever the delivery fee actually is, so a Rp20.000 free-ongkir promo never discounts more than that. The Merchant pays it by
      // receiving that much less from the driver (Cak Ed, 22 Des 2026), so it cannot be more than what they sold either.
      const discount = promo.discountType === 'PERCENT'
        ? Math.min(promo.maxDiscountAmount ?? Infinity, Math.round(qualifyingSubtotal * (promo.discountPercent! / 100)))
        : promo.discountType === 'FREE_ONGKIR' ? Math.min(promo.discountAmount!, deliveryFee, qualifyingSubtotal)
        : Math.min(promo.discountAmount!, qualifyingSubtotal);
      if (discount > 0 && (!best || discount > best.discount)) best = { promo, discount };
    }
    return best;
  }

  /** Today's per-day-of-week override (Owner decision, 27 Sep 2026), falling back to the branch's own single daily
   * opensAt/closesAt when no row exists for today — existing branches keep working with zero migration needed. */
  async function effectiveHours(store: Store, branch: { id: string; opensAt: string | null; closesAt: string | null }): Promise<[string | null, string | null]> {
    const [override] = await store.select({ opensAt: merchantBranchHours.opensAt, closesAt: merchantBranchHours.closesAt }).from(merchantBranchHours)
      .where(and(eq(merchantBranchHours.merchantBranchId, branch.id), eq(merchantBranchHours.dayOfWeek, jakartaDayOfWeek())));
    return override ? [override.opensAt, override.closesAt] : [branch.opensAt, branch.closesAt];
  }

  /** A branch only becomes orderable once an Admin has assigned its ongkir region (§8.1 access control note in
   * merchant/service.ts) — that assignment doubles as the Admin's sign-off that the branch is real and live. */
  async function loadMarketplaceBranch(store: Store, branchId: string) {
    const [row] = await store.select({ branch: merchantBranches, merchant: merchants }).from(merchantBranches).innerJoin(merchants, eq(merchants.id, merchantBranches.merchantId))
      .where(and(eq(merchantBranches.id, branchId), isNull(merchantBranches.deletedAt), eq(merchantBranches.operatingStatus, 'OPEN'), eq(merchants.status, 'ACTIVE'), isNull(merchants.deletedAt)));
    if (!row) throw new AppError(404, 'NOT_FOUND', 'Cabang Merchant tidak ditemukan atau sedang tutup.');
    if (!row.branch.regionName || !row.branch.tariffType) throw new AppError(422, 'BRANCH_NOT_READY', 'Cabang ini belum diverifikasi Admin untuk menerima order Marketplace.');
    return row;
  }

  /** What the customer asked for at checkout: a specific ON BID driver and/or a gender. Checked again here because the list they saw may be minutes old. */
  async function resolveDriverRequest(store: Store, areaId: string, commissionAmount: number, driverId: string | undefined, gender: GenderCode | undefined, customerWhatsapp?: string): Promise<{ driverId: string | null; gender: GenderCode | null }> {
    if (!driverId && !gender) return { driverId: null, gender: null };
    const available = await eligibleDrivers(store, areaId, commissionAmount);
    if (driverId) {
      const driver = available.find((row) => row.id === driverId);
      if (!driver) throw new AppError(422, 'REQUESTED_DRIVER_UNAVAILABLE', 'Driver yang Anda pilih sedang tidak tersedia. Silakan pilih driver lain.');
      // Poin 23: a driver cannot be picked by their own WhatsApp number (the order would count for their own reward).
      if (customerWhatsapp) {
        const [own] = await store.select({ phone: users.whatsappNumber }).from(drivers).innerJoin(users, eq(users.id, drivers.userId)).where(eq(drivers.id, driverId));
        if (own?.phone === customerWhatsapp) throw new AppError(422, 'REQUESTED_DRIVER_UNAVAILABLE', 'Driver yang Anda pilih sedang tidak tersedia. Silakan pilih driver lain.');
      }
      if (gender && driver.gender !== gender) throw new AppError(422, 'REQUESTED_DRIVER_GENDER', 'Driver yang Anda pilih bukan driver ' + genderLabel(gender) + '.');
    } else if (gender && !available.some((row) => row.gender === gender)) {
      throw new AppError(422, 'NO_DRIVER_FOR_GENDER', 'Belum ada driver ' + genderLabel(gender) + ' yang ON BID. Pilih gender lain atau biarkan sistem yang memilihkan.');
    }
    return { driverId: driverId ?? null, gender: gender ?? null };
  }

  const marketplaceServiceCode = (merchantType: string): 'ED_FOOD' | 'ED_SHOP' => (merchantType === 'FOOD' ? 'ED_FOOD' : 'ED_SHOP');
  const rewardLine = (amount: number) => ({ kind: 'DISCOUNT' as const, code: 'REWARD', label: REWARD_LINE, amount });
  const promoLineLabel = (promo: typeof merchantPromos.$inferSelect): string => (promo.discountType === 'FREE_ONGKIR' ? 'Gratis ongkir: ' + promo.name : 'Diskon ' + promo.name);

  /** Ongkir Marketplace: the destination is the customer's region; the origin is the outlet's own region (Cak Ed, 1 Des 2026). A LAMKOT
   * outlet and a LAMKOT destination price as the destination's LAMKOT rate (Owner, 27 Sep 2026); an outlet or a destination in a NO LAMKOT
   * region follows the NO LAMKOT rule that applies to Driver orders (computeQuote: the NO LAMKOT side is the basis, two NO LAMKOT sides add
   * up as Beda arah). The customer cannot judge a Rute, so Beda arah is the fixed Rute here.
   */
  async function marketplaceComputeQuote(store: Store, merchantAreaId: string, merchantType: string, destinationRegion: string, origin?: { region: string; tariff_type: 'LAMKOT' | 'NO_LAMKOT' }, route: RouteType = 'BEDA_ARAH') {
    const context = await loadPricingContext(store, merchantAreaId, marketplaceServiceCode(merchantType));
    // The outlet's own flag decides when its region has a rate of that type; if only the other type is in the master, that one is used instead of silently pricing from the destination.
    const originInfo = origin ? rateInfo(context.rates, origin.region, origin.tariff_type) : null;
    const originHint = originInfo ? (originInfo.selected ? origin!.tariff_type : undefined) : undefined;
    const quote = computeQuote({ tariff_type: 'LAMKOT', route, destination_region: destinationRegion, ...(origin ? { origin_region: origin.region, ...(originHint ? { origin_tariff_type: originHint } : {}) } : {}), order_count: 0, extra_stops: 0, waiting_minutes: 0, rain: false, round_trip: false, ...serviceWindow(context.hours, new Date()) }, context.rates, context.rules);
    return quote;
  }
  const branchOrigin = (branch: { regionName: string | null; tariffType: string | null }) => (branch.regionName && (branch.tariffType === 'LAMKOT' || branch.tariffType === 'NO_LAMKOT') ? { region: branch.regionName, tariff_type: branch.tariffType as 'LAMKOT' | 'NO_LAMKOT' } : undefined);

  /**
   * The Rute the system decides for a cart of several stores (autoRoute): positions are the branch's own coordinates, or a point inside its region's map
   * shape; the titik nol is the area's geofence centre. A place without a position gets Beda arah, as does everything when the area has no titik nol.
   */
  async function cartRouting(store: Store, areaId: string, loaded: { branch: { latitude: string | null; longitude: string | null; regionName: string | null } }[], destinationRegion: string, rates: readonly Rate[]) {
    const [fence] = await store.select({ lat: geofenceConfigs.latitude, lng: geofenceConfigs.longitude }).from(geofenceConfigs).where(and(eq(geofenceConfigs.areaId, areaId), eq(geofenceConfigs.status, 'ACTIVE'), isNull(geofenceConfigs.deletedAt)));
    const origin: [number, number] | null = fence ? [Number(fence.lng), Number(fence.lat)] : null;
    const regions = [...loaded.map((entry) => entry.branch.regionName), destinationRegion].filter((name): name is string => Boolean(name));
    const shapes = regions.length ? await store.select({ key: regionBoundaries.regionKey, geometry: regionBoundaries.geometry }).from(regionBoundaries).where(and(eq(regionBoundaries.areaId, areaId), inArray(regionBoundaries.regionKey, regions.map(regionKey)), ne(regionBoundaries.status, 'REJECTED'), isNull(regionBoundaries.deletedAt))) : [];
    const shapeOf = (region: string | null): [number, number] | null => { const found = region ? shapes.find((row) => row.key === regionKey(region)) : undefined; return found ? regionPoint(found.geometry) : null; };
    const points: Record<string, [number, number] | null> = { P0: null, D0: shapeOf(destinationRegion) };
    const names: Record<string, string | null> = { P0: loaded[0]!.branch.regionName, D0: destinationRegion };
    loaded.forEach((entry, index) => {
      const key = index === 0 ? 'P0' : 'X' + index;
      names[key] = entry.branch.regionName;
      points[key] = entry.branch.latitude && entry.branch.longitude ? [Number(entry.branch.longitude), Number(entry.branch.latitude)] : shapeOf(entry.branch.regionName);
    });
    const order = ['P0', ...loaded.slice(1).map((_entry, index) => 'X' + (index + 1)), 'D0'];
    const isNoLamkot = (key: string): boolean => { const name = names[key]; if (!name) return false; try { return rateInfo(rates, name, undefined).isNoLamkot; } catch { return false; } };
    const tariffOf = (key: string): number => { try { return rateInfo(rates, names[key]!, undefined).noLamkot?.amount ?? 0; } catch { return 0; } };
    // Order LAMKOT dengan tempat NO LAMKOT: the highest NO LAMKOT place is the ongkir utama, the others are measured against it.
    const mixed = !isNoLamkot('P0') && order.slice(1).some((key) => key !== 'D0' && isNoLamkot(key));
    const baseKey = mixed ? order.slice(1).filter(isNoLamkot).sort((left, right) => tariffOf(right) - tariffOf(left))[0] ?? null : null;
    const routeAt = (key: string): RouteType => {
      const index = order.indexOf(key);
      const against = baseKey && key !== baseKey ? baseKey : [...order.slice(0, index)].reverse().find(isNoLamkot);
      return against ? autoRoute(origin, points[against] ?? null, points[key] ?? null) : 'BEDA_ARAH';
    };
    // The route of the main order: the first store against the destination when both are NO LAMKOT.
    const mainRoute = (baseRegion: string | null): RouteType => (baseRegion || !isNoLamkot('P0') || !isNoLamkot('D0') ? 'BEDA_ARAH' : autoRoute(origin, points['P0'] ?? null, points['D0'] ?? null));
    return { routeAt, mainRoute };
  }

  /**
   * Keranjang multi toko (Cak Ed, 7 Des 2026). The first store is the titik nol and carries the ongkir utama; every other store is a Tambah Tempat priced
   * by the rule of Driver orders (placesPricing: LAMKOT place = the master amount, NO LAMKOT places by Rute, the highest NO LAMKOT place the ongkir utama).
   * The customer cannot judge a Rute, so Beda arah is the fixed Rute here, as on the single-store quote. Each store gets its own order (merchant prep,
   * promo, settlement and rating stay per store); the ongkir is divided so the orders add up to what one Driver order with these places would cost.
   */
  async function priceCart(store: Store, stores: { merchant_branch_id: string; items: Parameters<typeof priceMerchantItems>[2] }[], destinationRegion: string) {
    const loaded: { branch: Awaited<ReturnType<typeof loadMarketplaceBranch>>['branch']; merchant: Awaited<ReturnType<typeof loadMarketplaceBranch>>['merchant']; productLines: Awaited<ReturnType<typeof priceMerchantItems>>; productSubtotal: number }[] = [];
    for (const entry of stores) {
      const { branch, merchant } = await loadMarketplaceBranch(store, entry.merchant_branch_id);
      const productLines = await priceMerchantItems(store, branch.id, entry.items);
      loaded.push({ branch, merchant, productLines, productSubtotal: productLines.reduce((sum, line) => sum + line.amount, 0) });
    }
    const first = loaded[0]!;
    if (loaded.some((entry) => entry.merchant.areaId !== first.merchant.areaId)) throw new AppError(422, 'CART_AREA_MISMATCH', 'Toko di keranjang harus berada di area layanan yang sama.');
    const context = await loadPricingContext(store, first.merchant.areaId, marketplaceServiceCode(first.merchant.merchantType));
    const placesOn = Boolean(context.rules.charges.EXTRA_STOP?.active);
    // Rute (Cak Ed, 7 Des 2026): decided by the system like on Driver orders, from the titik nol of the area and the places' positions (autoRoute).
    const routing = loaded.length > 1 ? await cartRouting(store, first.merchant.areaId, loaded, destinationRegion, context.rates) : null;
    const places = loaded.length > 1
      ? await placesPricing(store, { service_code: context.rules.service.code, tariff_type: 'LAMKOT', route: 'BEDA_ARAH', routeAt: routing!.routeAt, order_count: 0, stops: [{ region: first.branch.regionName, extra: false }, ...loaded.slice(1).map((entry) => ({ region: entry.branch.regionName, extra: true })), { region: destinationRegion, extra: false }], quantities: [], rates: context.rates, rules: context.rules })
      : null;
    const mainQuote = await marketplaceComputeQuote(store, first.merchant.areaId, first.merchant.merchantType, places?.base_region ?? destinationRegion, branchOrigin(first.branch), routing ? routing.mainRoute(places?.base_region ?? null) : 'BEDA_ARAH');
    const destinationPlace = placesOn ? places?.main_stop_amount ?? 0 : 0;
    const entries = [];
    for (const [index, entry] of loaded.entries()) {
      let part: { deliveryFee: number; additionalCharge: number; lines: { kind: 'DELIVERY_FEE' | 'ADDITIONAL_CHARGE'; code: string; label: string; amount: number }[]; commissionPercent: number; commissionAmount: number; snapshot: Record<string, unknown> };
      if (index === 0) {
        const additionalCharge = mainQuote.additionalCharge + destinationPlace;
        part = {
          deliveryFee: mainQuote.deliveryFee, additionalCharge,
          lines: [...mainQuote.lines, ...(destinationPlace > 0 ? [{ kind: 'ADDITIONAL_CHARGE' as const, code: 'EXTRA_STOP', label: 'Tambah tempat · Tujuan', amount: destinationPlace }] : [])],
          commissionPercent: mainQuote.commissionPercent,
          commissionAmount: destinationPlace > 0 ? Math.round((mainQuote.deliveryFee + additionalCharge - mainQuote.parkingAmount) * (mainQuote.commissionPercent / 100)) : mainQuote.commissionAmount,
          snapshot: mainQuote.snapshot,
        };
      } else {
        const amount = placesOn ? places?.stop_amounts[index - 1] ?? 0 : 0;
        const own = marketplaceServiceCode(entry.merchant.merchantType) === marketplaceServiceCode(first.merchant.merchantType) ? context : await loadPricingContext(store, entry.merchant.areaId, marketplaceServiceCode(entry.merchant.merchantType));
        part = {
          deliveryFee: amount, additionalCharge: 0,
          lines: [{ kind: 'DELIVERY_FEE', code: 'EXTRA_PLACE', label: 'Tambah tempat · ' + entry.merchant.name, amount }],
          commissionPercent: own.rules.commission.percent, commissionAmount: Math.round(amount * (own.rules.commission.percent / 100)),
          snapshot: { service: { id: own.rules.service.id, code: own.rules.service.code }, extra_place: { region: entry.branch.regionName, amount } },
        };
      }
      const best = await findBestPromo(store, entry.branch.id, entry.productLines, part.deliveryFee);
      entries.push({ ...entry, ...part, best, promoDiscount: best?.discount ?? 0 });
    }
    return { entries, mainQuote };
  }

  /** Ed Bike/Send/Car have no Merchant to carry an area, so the order takes the operating area itself — currently the
   * single active area (first by code). If a second active area is ever added, the request will need an explicit
   * area_id and this resolver must be replaced. */
  async function loadServiceArea(store: Store) {
    const [area] = await store.select({ id: areas.id }).from(areas).where(and(eq(areas.status, 'ACTIVE'), isNull(areas.deletedAt))).orderBy(areas.code).limit(1);
    if (!area) throw new AppError(422, 'AREA_NOT_READY', 'Belum ada area layanan yang aktif.');
    return area;
  }

  /** Same destination-only pricing as marketplaceComputeQuote — a Customer-facing service order has no driver yet to
   * judge SEARAH/SEJALAN/BEDA_ARAH, so the fare comes from the destination region's LAMKOT rate alone. */
  /** Ed-Random (Cak Ed, 9 Des 2026): the request starts every word with a capital, and a word on the banned list (Master Data) is refused. */
  const titleWords = (text: string): string => text.trim().replace(/\s+/g, ' ').replace(/(^|[\s(\-/])(\p{L})/gu, (_all, lead: string, letter: string) => lead + letter.toLocaleUpperCase('id-ID'));
  async function randomRequest(store: Store, text: string): Promise<string> {
    const words = await store.select({ name: serviceUnits.name }).from(serviceUnits).where(and(eq(serviceUnits.serviceFamily, 'RANDOM_LARANG'), eq(serviceUnits.status, 'ACTIVE'), isNull(serviceUnits.deletedAt)));
    const lowered = ' ' + text.toLocaleLowerCase('id-ID').replace(/[^\p{L}\p{N}]+/gu, ' ') + ' ';
    const hit = words.find((row) => lowered.includes(' ' + row.name.toLocaleLowerCase('id-ID').replace(/[^\p{L}\p{N}]+/gu, ' ').trim() + ' '));
    if (hit) throw new AppError(422, 'RANDOM_BANNED_WORD', 'Permintaan mengandung kata yang dilarang: ' + hit.name + '. Ubah permintaan Anda.', { field: 'item_description', word: hit.name });
    return titleWords(text);
  }

  /**
   * Tarik/Setor Tunai: what is kept on the order. A rekening TF Cak Ed is read from the server, never taken from the client. The money reaches the
   * driver in hand except on a Tarik paid into a Cak Ed account, which is a transfer order the driver claims back (Klaim TF, Nominal included).
   */
  async function resolveCash(store: Store, input: CashRequest): Promise<{ detail: CashDetail; method: 'CASH_COD' | 'BANK_TRANSFER' }> {
    if (input.kind === 'SETOR') return { detail: { kind: 'SETOR', amount: input.amount, bank_name: input.bank_name, account_number: input.account_number, account_holder: input.account_holder }, method: 'CASH_COD' };
    if (input.pay_to === 'DRIVER') return { detail: { kind: 'TARIK', amount: input.amount, channel: 'DRIVER' }, method: 'CASH_COD' };
    const account = (await cashAccounts(store)).find((row) => row.id === input.pay_to);
    if (!account) throw new AppError(422, 'ACCOUNT_INVALID', 'Rekening tujuan transfer tidak tersedia. Pilih rekening lain.', { field: 'cash.pay_to' });
    return { detail: { kind: 'TARIK', amount: input.amount, channel: 'COMPANY', account_id: account.id, bank_name: account.bank_name, account_number: account.account_number, account_holder: account.account_holder }, method: 'BANK_TRANSFER' };
  }

  async function noticeCashTransfer(tx: Transaction, order: typeof orders.$inferSelect, driverName: string, note: string): Promise<void> {
    await queueAdminNotice(tx, {
      permission: 'settlements.verify', template: 'ADMIN_CASH_TRANSFER', pushTitle: 'Tarik/Setor: Perlu Transfer', pushBody: 'Order ' + order.orderCode + ' menunggu transfer dari rekening Cak Ed.',
      path: '/order?q=' + encodeURIComponent(order.orderCode), dedupeKey: 'cash-transfer:' + order.id, entityType: 'order', entityId: order.id,
      values: { nama: driverName, kode_order: order.orderCode, keterangan: note },
    });
  }

  /** The rekening TF Cak Ed a customer may transfer to: active pass-through accounts that have a number. */
  async function cashAccounts(store: Store) {
    const rows = await store.select({ id: companyAccounts.id, bank_name: companyAccounts.bankName, account_number: companyAccounts.accountNumber, account_holder: companyAccounts.accountHolder, name: companyAccounts.name })
      .from(companyAccounts).where(and(eq(companyAccounts.type, 'PASS_THROUGH'), eq(companyAccounts.status, 'ACTIVE'), isNull(companyAccounts.deletedAt))).orderBy(companyAccounts.name);
    return rows.filter((row) => row.account_number).map(({ name, ...row }) => ({ ...row, bank_name: row.bank_name ?? name }));
  }

  async function serviceComputeQuote(store: Store, areaId: string, serviceCode: string, destinationRegion: string, rain = false, route: RouteBasis | null = null) {
    const context = await loadPricingContext(store, areaId, serviceCode);
    return computeQuote({ tariff_type: 'LAMKOT', route: 'BEDA_ARAH', destination_region: destinationRegion, order_count: 0, extra_stops: 0, waiting_minutes: 0, rain, round_trip: false, ...(route ? { route_base: route.base, route_info: route.info } : {}), ...serviceWindow(context.hours, new Date()) }, context.rates, context.rules);
  }

  /** Order with added places: the route plan prices it at once (a NO LAMKOT place becomes the ongkir utama) and the invoice is rewritten. */
  async function applyPlannedPlaces(tx: Transaction, order: typeof orders.$inferSelect, invoiceId: string, requestId: string, actorId: string) {
    const planned = await routePlanOf(tx, order);
    if (!planned.view.base_region) return { order, lines: null };
    const priced = applyAmounts(planned.pickup, planned.destination, planned.plan, planned.view.amounts, planned.view.base_region);
    await tx.update(orders).set({ pickupSnapshot: priced.pickup, destinationSnapshot: priced.destination }).where(eq(orders.id, order.id));
    const [fresh] = await tx.select().from(orders).where(eq(orders.id, order.id));
    await settleOrderCharges(tx, fresh!, requestId, new Date(), { actorId, keep_window: true }, null);
    const [repriced] = await tx.select().from(orders).where(eq(orders.id, order.id));
    const lines = (await tx.select().from(invoiceItems).where(eq(invoiceItems.invoiceId, invoiceId)).orderBy(asc(invoiceItems.sortOrder))).map((row) => ({ kind: row.kind, code: row.kind, label: row.label, amount: row.amount }));
    return { order: repriced ?? order, lines };
  }

  /** Order Manual dengan banyak tempat (Cak Ed, 1 Jan 2027): mesin yang sama dengan Order Baru driver, dengan tarif LAMKOT Beda Arah seperti order admin lainnya. */
  async function adminPlacesQuote(store: Store, areaId: string, serviceCode: string, pickupRegion: string | undefined, extras: readonly { region_name?: string | undefined }[], destinationRegion: string, rain: boolean) {
    if (!extras.length) return { ...await serviceComputeQuote(store, areaId, serviceCode, destinationRegion, rain), stopAmounts: [] as number[] };
    const context = await loadPricingContext(store, areaId, serviceCode, 'Pcs');
    const route = await placesPricing(store, {
      service_code: serviceCode, tariff_type: 'LAMKOT', route: 'BEDA_ARAH', order_unit: 'Pcs', order_count: 0, item_count: 0, rates: context.rates, rules: context.rules,
      stops: [{ region: pickupRegion, extra: false }, ...extras.map((place) => ({ region: place.region_name, extra: true })), { region: destinationRegion, extra: false }], quantities: [],
    });
    const quote = computeQuote({ tariff_type: 'LAMKOT', route: 'BEDA_ARAH', destination_region: destinationRegion, ...(pickupRegion ? { origin_region: pickupRegion } : {}), order_count: route.order_count, extra_stops: extras.length + (route.main_stop_amount !== undefined ? 1 : 0), extra_stop_amount: route.extra_stop_amount, ...(route.base_region ? { base_region: route.base_region } : {}), ...(route.parts ? { parts: route.parts } : {}), waiting_minutes: 0, rain, round_trip: false, ...serviceWindow(context.hours, new Date()) }, context.rates, route.partTiers ? { ...context.rules, partTiers: route.partTiers } : context.rules);
    return { ...quote, stopAmounts: route.stop_amounts };
  }

  /** The road-route fare of a marketplace service order, or null (no points, flat LAMKOT trip, no titik nol, OSRM down) so the region tariff applies. Runs before any transaction: it waits on the network. */
  async function serviceRouteBasis(areaId: string, serviceCode: string, pickup: { region_name?: string | undefined; latitude?: number | undefined; longitude?: number | undefined }, destination: { region_name?: string | undefined; latitude?: number | undefined; longitude?: number | undefined }): Promise<RouteBasis | null> {
    if (pickup.latitude === undefined || pickup.longitude === undefined || destination.latitude === undefined || destination.longitude === undefined) return null;
    // Marketplace ongkir stays on the region tariff until Cak Ed switches the road route on (Pengaturan Tarif Rute, 14 Des 2026).
    if (!(await loadRouteFareConfig(db)).marketplace_route) return null;
    const context = await loadPricingContext(db, areaId, serviceCode);
    return routeFareBasis(db, areaId, serviceCode, context.rates, { pickup: { latitude: pickup.latitude, longitude: pickup.longitude, region_name: pickup.region_name }, destination: { latitude: destination.latitude, longitude: destination.longitude, region_name: destination.region_name } });
  }

  /** Ed Send "Validasi Barang": the server recomputes the size/weight charge, the client never supplies an amount. */
  async function itemSizeFor(store: Store, serviceCode: string, check: { length_cm: number; width_cm: number; height_cm: number; weight_kg: number } | undefined): Promise<ItemSizeResult | null> {
    if (!check) return null;
    if (serviceCode !== 'ED_SEND') throw new AppError(422, 'ITEM_CHECK_NOT_ALLOWED', 'Validasi barang hanya untuk layanan Ed Send.');
    return computeItemSize(await loadItemSizeTiers(store), check);
  }
  type SizeInput = Pick<QuoteInput, 'item_size_charge' | 'item_size_label' | 'item_size_parts'>;
  const sizeCharged = (size: ItemSizeResult | null): size is ItemSizeResult => Boolean(size && (size.charge > 0 || size.ratio_percent > 0));
  const sizeCharge = (size: ItemSizeResult | null): SizeInput => (sizeCharged(size)
    ? { item_size_charge: size.charge, item_size_parts: [{ amount: size.charge, ratio_percent: size.ratio_percent }], item_size_label: 'Charge ukuran/berat barang (' + (size.basis === 'SIDE' ? 'sisi terpanjang ' + size.longest_side_cm + ' cm' : size.basis === 'DIMENSION' ? 'volumetrik ' + size.volumetric_kg + ' kg' : 'berat aktual') + ')' }
    : {});

  /** Ed Send with several recipients: every recipient's Validasi Barang is charged, so the order carries the sum (Owner, 22 Okt 2026). */
  const sizesCharge = (sizes: readonly (ItemSizeResult | null)[]): SizeInput => {
    const charged = sizes.filter(sizeCharged);
    if (charged.length <= 1) return sizeCharge(charged[0] ?? null);
    return { item_size_charge: charged.reduce((sum, size) => sum + size.charge, 0), item_size_parts: charged.map((size) => ({ amount: size.charge, ratio_percent: size.ratio_percent })), item_size_label: 'Charge ukuran/berat barang (' + charged.length + ' barang)' };
  };

  /** What the driver changes when the order reaches pickup (Owner, 5 Okt 2026). Everything is optional. */
  type PickupChange = {
    actorId: string; order_count?: number | undefined; item_count?: number | undefined; extra_stops?: number | undefined; rain?: boolean | undefined; round_trip?: boolean | undefined; parking_amount?: number | undefined;
    item_check?: { photo: string; size_class: string; length_cm: number; width_cm: number; height_cm: number; weight_kg: number } | undefined;
    purchases?: { name: string; amount: number; quantity?: number | undefined; service_code?: 'ED_FOOD' | 'ED_SHOP' | 'ED_SEND' | undefined; unit?: string | undefined; place_index?: number | undefined }[] | undefined;
    parking_by_place?: number[] | undefined;
    /** Boncengan: the ongkir multiplier to price with; null removes it. */
    ongkir_multiplier?: number | null | undefined;
    order_unit?: string | undefined;
    goods?: { count: number; unit: string } | undefined;
    purchases_replace?: boolean | undefined;
    /** A later correction (Rute changed by Ops Admin) keeps the night and out-of-hours flags the order was priced with. */
    keep_window?: boolean | undefined;
    /** Ed-Random: the order is being finished, so the duration charge is settled. */
    finishing?: boolean | undefined;
  };
  /** Statuses in which the driver may still change the pickup charges: after Pesanan Diambil, before Completed. */

  const REWARD_LINE = 'Diskon gratis ongkir';
  /** The merchant promo as the invoice names it, so a re-priced order keeps its name; a free-ongkir promo may only cut the ongkir. */
  async function promoLineOf(store: Store, invoiceId: string): Promise<{ label: string; ongkirOnly: boolean }> {
    const [line] = await store.select({ label: invoiceItems.label }).from(invoiceItems).where(and(eq(invoiceItems.invoiceId, invoiceId), eq(invoiceItems.kind, 'DISCOUNT'), ne(invoiceItems.label, REWARD_LINE))).limit(1);
    return { label: line?.label ?? 'Promo', ongkirOnly: Boolean(line?.label.startsWith('Gratis ongkir: ')) };
  }
  /**
   * What the discounts granted at checkout may still cut when the ongkir changes on the road (audit 22 Des 2026). The reward never goes beyond ongkir
   * plus charges (without parkir) and the promo never beyond the shopping, as at checkout; before this a voucher order could not move to a cheaper region.
   * The granted amounts are kept in the pricing snapshot, so a later change back to a dearer region gives the customer their full discount again.
   */
  function discountsWithin(order: typeof orders.$inferSelect, now: { deliveryFee: number; additionalCharge: number; parking: number; products: number; promoOngkirOnly: boolean }) {
    const stored = order.pricingSnapshot as { promo_granted?: number; reward_granted?: number } | null;
    const promoGranted = Math.max(stored?.promo_granted ?? 0, order.promoDiscountAmount);
    const rewardGranted = Math.max(stored?.reward_granted ?? 0, order.rewardDiscountAmount);
    const promo = Math.min(promoGranted, now.products, now.promoOngkirOnly ? now.deliveryFee : Infinity);
    const reward = Math.min(rewardGranted, Math.max(0, now.deliveryFee + now.additionalCharge - now.parking - promo));
    return { promo, reward, granted: { ...(promoGranted > 0 ? { promo_granted: promoGranted } : {}), ...(rewardGranted > 0 ? { reward_granted: rewardGranted } : {}) } };
  }

  /** The reward report counts what a reward really cut, so the redemption follows the order. */
  async function keepRedemption(tx: Transaction, orderId: string, discount: number): Promise<void> {
    if (discount > 0) await tx.update(rewardRedemptions).set({ discountAmount: discount }).where(and(eq(rewardRedemptions.orderId, orderId), eq(rewardRedemptions.status, 'APPLIED')));
  }

  /** Re-prices an order from its stored inputs plus what changed. Waiting is measured from Tiba di Pickup to Pesanan
   * Diambil; night and out-of-hours come from the clock; the draft invoice lines are rebuilt so the bill, the payment
   * amount, and the commission always agree. The reward discount already granted is kept as it was. */
  async function settleOrderCharges(tx: Transaction, order: typeof orders.$inferSelect, requestId: string, now: Date, change: PickupChange, uploadedItemCheck: Awaited<ReturnType<typeof uploadOrderImage>> | null): Promise<void> {
    const [invoice] = await tx.select().from(invoices).where(eq(invoices.orderId, order.id));
    if (!invoice) return;
    // Read the pickup snapshot fresh: the progress step may have just counted this outlet as picked up.
    const [fresh] = await tx.select({ pickupSnapshot: orders.pickupSnapshot }).from(orders).where(eq(orders.id, order.id));
    let pickup = (fresh?.pickupSnapshot ?? order.pickupSnapshot) as PickupSnapshot;
    if (change.parking_by_place) {
      // Parkir per outlet: the first value is the order's own pickup, the rest follow the extra places in order.
      const values = change.parking_by_place;
      const additionalNext = (pickup?.additional ?? []).map((place, index) => ({ ...place, parking_amount: values[index + 1] ?? 0 }));
      pickup = { ...pickup, parking_amount: values[0] ?? 0, additional: additionalNext };
      await tx.update(orders).set({ pickupSnapshot: pickup, updatedAt: now }).where(eq(orders.id, order.id));
    }
    // Ed Shop Rincian Order: recorded on the order, not priced.
    if (change.goods) {
      pickup = { ...pickup, goods: change.goods };
      await tx.update(orders).set({ pickupSnapshot: pickup, updatedAt: now }).where(eq(orders.id, order.id));
    }
    // The jumlah pesanan the driver confirms at an outlet replaces what was typed when the order was made, so the next popup and the total stay in step (Owner, 1 Nov 2026).
    if (change.purchases?.some((row) => row.place_index !== undefined)) {
      const additional = [...(pickup?.additional ?? [])];
      let mainQuantity = pickup?.quantity;
      for (const row of change.purchases) {
        if (row.place_index === undefined) continue;
        if (row.place_index === 0) mainQuantity = row.quantity ?? 1;
        else if (additional[row.place_index - 1]) additional[row.place_index - 1] = { ...additional[row.place_index - 1]!, quantity: row.quantity ?? 1 };
      }
      pickup = { ...pickup, ...(mainQuantity !== undefined ? { quantity: mainQuantity } : {}), ...(additional.length ? { additional } : {}) };
      await tx.update(orders).set({ pickupSnapshot: pickup, updatedAt: now }).where(eq(orders.id, order.id));
    }
    const snapshot = order.pricingSnapshot as { inputs?: Partial<QuoteInput>; service?: { code?: string } } | null;
    const base: Partial<QuoteInput> = snapshot?.inputs ?? {};
    const serviceCode = snapshot?.service?.code ?? 'ED_SEND';
    // The order's own area: the driver's area for driver orders, the merchant's area for Marketplace, the service area for Customer orders.
    // Satuan: the one sent with this change, else the one the order already has (Owner, 6 Okt 2026).
    // Ed Shop has two charges (Cak Ed, 29 Nov 2026): charge item from Jumlah Item, charge jumlah order from Rincian Order (Jumlah Barang and its satuan).
    const goods = serviceCode === 'ED_SHOP' ? pickup?.goods : undefined;
    const unitNow = goods?.unit ?? change.order_unit ?? (snapshot as { order_unit?: string } | null)?.order_unit ?? null;
    const context = await loadPricingContext(tx, order.areaId, serviceCode, unitNow);

    // Only the step itself: a region, Rute or charge hujan changed while waiting also carries the status of that moment, and would start the waiting time over.
    const presses = await tx.select({ step: orderEvents.toStatus, at: orderEvents.occurredAt, metadata: orderEvents.metadata }).from(orderEvents).where(and(eq(orderEvents.orderId, order.id), eq(orderEvents.eventType, 'order.progress'))).orderBy(asc(orderEvents.occurredAt));
    const picked = presses.filter((press) => press.step === 'PICKED_UP').at(-1);
    // A completed order keeps the waiting it was billed with: a later correction by Admin never changes it (Cak Ed, 28 Des 2026).
    const billed = order.status === 'COMPLETED';
    // Ed-Random measures the length of the work (Mulai Mengerjakan to Selesai), counted only when the order is finished (Cak Ed, 9 Des 2026).
    // Every other service waits at each outlet separately, each with its own free minutes.
    const segments = billed ? base.waiting_segments : serviceCode === 'ED_RANDOM' ? undefined : waitingSegments(presses, now);
    const waitingMinutes = billed ? (base.waiting_minutes ?? 0)
      : segments ? segments.reduce((sum, value) => sum + value, 0)
        : change.finishing && picked ? Math.max(0, Math.floor((now.getTime() - pressTime(picked)) / 60_000)) : 0;

    // A new Validasi Barang replaces the old one; without it the stored size charge stands.
    let sizeInput: SizeInput = { item_size_charge: base.item_size_charge, item_size_label: base.item_size_label, item_size_parts: base.item_size_parts };
    if (change.item_check && serviceCode !== 'ED_SEND') {
      // Ed Food and Ed Shop (Cak Ed, 23 Nov 2026): Validasi Barang is optional and only recorded, never charged.
      if (serviceCode !== 'ED_FOOD' && serviceCode !== 'ED_SHOP') throw new AppError(422, 'ITEM_CHECK_NOT_ALLOWED', 'Validasi barang hanya untuk layanan Ed Send, Ed Food, dan Ed Shop.');
      const size = computeItemSize(await loadItemSizeTiers(tx), change.item_check);
      const photoAssetId = await insertOrderImage(tx, uploadedItemCheck!, order.id, change.actorId);
      await tx.delete(orderItemChecks).where(and(eq(orderItemChecks.orderId, order.id), eq(orderItemChecks.recipientIndex, 0)));
      await tx.insert(orderItemChecks).values({ orderId: order.id, recipientIndex: 0, photoAssetId, sizeClass: change.item_check.size_class, lengthCm: String(change.item_check.length_cm), widthCm: String(change.item_check.width_cm), heightCm: String(change.item_check.height_cm), weightKg: String(change.item_check.weight_kg), volumetricKg: String(size.volumetric_kg), dimensionCharge: 0, weightCharge: 0, chargeAmount: 0 });
    } else if (change.item_check) {
      const size = await itemSizeFor(tx, serviceCode, change.item_check);
      if (!size) throw new AppError(422, 'ITEM_CHECK_NOT_ALLOWED', 'Validasi barang hanya untuk layanan Ed Send.');
      sizeInput = sizeCharge(size);
      const photoAssetId = await insertOrderImage(tx, uploadedItemCheck!, order.id, change.actorId);
      // A new Validasi Barang at pickup replaces the first recipient's; the other recipients keep theirs and their charge.
      await tx.delete(orderItemChecks).where(and(eq(orderItemChecks.orderId, order.id), eq(orderItemChecks.recipientIndex, 0)));
      await tx.insert(orderItemChecks).values({ orderId: order.id, recipientIndex: 0, photoAssetId, sizeClass: change.item_check.size_class, lengthCm: String(change.item_check.length_cm), widthCm: String(change.item_check.width_cm), heightCm: String(change.item_check.height_cm), weightKg: String(change.item_check.weight_kg), volumetricKg: String(size.volumetric_kg), dimensionCharge: size.dimension_charge, weightCharge: size.weight_charge, chargeAmount: size.charge, ratioPercent: String(size.ratio_percent) });
      const stored = await tx.select({ charge: orderItemChecks.chargeAmount, ratio: orderItemChecks.ratioPercent }).from(orderItemChecks).where(eq(orderItemChecks.orderId, order.id));
      if (stored.length > 1) sizeInput = { item_size_charge: stored.reduce((sum, row) => sum + row.charge, 0), item_size_parts: stored.map((row) => ({ amount: row.charge, ratio_percent: Number(row.ratio) })), item_size_label: 'Charge ukuran/berat barang (' + stored.length + ' barang)' };
    }

    // Purchases per outlet: a pickup submission replaces them; otherwise the stored rows stand.
    if (change.purchases) {
      // Only the places submitted are replaced; the other outlets keep their purchase (Owner, 6 Okt 2026).
      // Editing the purchases (Ubah pembelian) sends every outlet and replaces them all.
      // The purchase typed when the order was made is named after the outlet only; the pickup popup names it "Toko 1 — outlet". Submitting a place
      // replaces both, otherwise the amount counts twice in Total pembelian (Owner, 1 Nov 2026).
      const placeNames = [pickup?.outlet_name ?? pickup?.address, ...(pickup?.additional ?? []).map((place) => place.outlet_name ?? place.address)];
      const submitted = [...change.purchases.map((row) => row.name), ...change.purchases.flatMap((row) => (row.place_index !== undefined && placeNames[row.place_index] ? [placeNames[row.place_index]!] : [])),
        // Order Manual writes one row for the whole purchase; it belongs to the first place and would count twice next to it.
        ...(change.purchases.some((row) => row.place_index === 0) ? [WHOLE_ORDER_PURCHASE] : [])];
      if (change.purchases_replace || !submitted.length) await tx.delete(orderItems).where(and(eq(orderItems.orderId, order.id), eq(orderItems.productType, 'PURCHASE')));
      else await tx.delete(orderItems).where(and(eq(orderItems.orderId, order.id), eq(orderItems.productType, 'PURCHASE'), inArray(orderItems.nameSnapshot, submitted)));
      if (change.purchases.length) await tx.insert(orderItems).values(change.purchases.map((row) => ({ orderId: order.id, productId: null, nameSnapshot: row.name, productType: 'PURCHASE', quantity: row.quantity ?? 1, unit: row.unit ?? null, serviceCode: row.service_code ?? null, unitPrice: Math.round(row.amount / (row.quantity ?? 1)), subtotal: row.amount })));
    }
    const itemRows = await tx.select().from(orderItems).where(eq(orderItems.orderId, order.id));
    const purchaseRows = itemRows.filter((row) => row.productType === 'PURCHASE');
    const catalogRows = itemRows.filter((row) => row.productType !== 'PURCHASE');

    // Extra places are priced from the stored list (each with its own tariff, Owner 6 Okt 2026); the parking and flags the driver
    // set earlier stay unless this change sends new ones, so a later step never resets them to zero.
    const storedStops = pickup?.additional;
    const fixedStop = context.rules.charges.EXTRA_STOP?.fixedAmount ?? 0;
    // Ed Send recipients after the first are extra places too (Owner, 22 Okt 2026).
    const mainDestination = order.destinationSnapshot as { additional?: { stop_amount?: number }[]; base_region?: string; stop_amount?: number } | null;
    const extraDestinations = mainDestination?.additional ?? [];
    // Order LAMKOT dengan tempat NO LAMKOT (Cak Ed, 22 Nov 2026): the main destination is a charged place when another place is the ongkir utama.
    const baseRegion = mainDestination?.base_region || undefined;
    const mainAsPlace = typeof mainDestination?.stop_amount === 'number' ? [{ stop_amount: mainDestination.stop_amount }] : [];
    const extraCount = (Array.isArray(storedStops) ? storedStops.length : (change.extra_stops ?? base.extra_stops ?? 0)) + extraDestinations.length + mainAsPlace.length;
    const extraAmount = Array.isArray(storedStops) || extraDestinations.length || mainAsPlace.length
      ? [...(storedStops ?? []), ...extraDestinations, ...mainAsPlace].reduce((sum, stop) => sum + (stop.stop_amount ?? fixedStop), 0)
      : undefined;
    // Parkir: once any outlet has its own amount, the order's parking is the sum over all outlets; before that, the single value stands.
    const placeParking = pickup ? [pickup.parking_amount, ...(pickup.additional ?? []).map((place) => place.parking_amount)] : [];
    const parkingTotal = placeParking.some((value) => value !== undefined) ? placeParking.reduce<number>((sum, value) => sum + (value ?? 0), 0) : (change.parking_amount ?? base.parking_amount ?? 0);
    // Jumlah order is the total over every place (Owner, 22 Okt 2026): each place's quantity is kept on the order, so a place whose purchase
    // is not entered yet still counts, and the outlet being picked up now never replaces the total (Owner, 1 Nov 2026). Older orders without
    // stored quantities fall back to the purchases of this submission.
    const placeQuantities = [pickup?.quantity ?? 0, ...(pickup?.additional ?? []).map((place) => place.quantity ?? 0)];
    const quantitiesKnown = serviceCode !== 'ED_SEND' && placeQuantities.some((value) => value > 0);
    const purchaseQty = quantitiesKnown ? placeQuantities.reduce((sum, value) => sum + value, 0) : change.purchases ? change.purchases.reduce((sum, row) => sum + (row.quantity ?? 1), 0) : undefined;
    // Mixed services (Owner, 21 Okt 2026): when the places of the order are not all the same service, each service is priced on its own
    // quantity, satuan and tiers, and the charges are summed. The ongkir stays one, from the order's own service.
    const placeServices = [pickup?.service_code ?? serviceCode, ...(pickup?.additional ?? []).map((place) => place.service_code ?? serviceCode)];
    const mixedCodes = [...new Set([...placeServices, ...purchaseRows.map((row) => row.serviceCode ?? serviceCode)])];
    let parts: QuotePart[] | undefined;
    let partTiers: PricingRules['partTiers'];
    if (mixedCodes.length > 1) {
      const loaded = await loadServiceTiers(tx, mixedCodes);
      partTiers = loaded.tiers;
      parts = mixedCodes.map((code) => {
        const rows = purchaseRows.filter((row) => (row.serviceCode ?? serviceCode) === code);
        const storedQuantity = placeServices.reduce((sum, placeCode, index) => sum + (placeCode === code ? (placeQuantities[index] ?? 0) : 0), 0);
        // A Send place inside a Food or Shop order takes its jumlah barang and satuan from the pickup form (Cak Ed, 7 Des 2026).
        if (quantitiesKnown && code === 'ED_SEND') return { service_code: code, service_name: loaded.names[code] ?? code, order_count: change.order_count ?? base.order_count ?? storedQuantity, order_unit: unitNow ?? base.order_unit ?? null, item_count: 0 };
        if (quantitiesKnown) return { service_code: code, service_name: loaded.names[code] ?? code, order_count: code === 'ED_SHOP' && goods ? goods.count : storedQuantity, order_unit: (code === 'ED_SHOP' && goods ? goods.unit : rows[0]?.unit) ?? unitNow ?? base.order_unit ?? null, item_count: code === 'ED_SHOP' ? (change.item_count ?? base.item_count ?? 0) : 0 };
        // Ed Send has no purchase rows: its quantity is the order's own jumlah barang and satuan (total dus over all points).
        if (code === 'ED_SEND') return { service_code: code, service_name: loaded.names[code] ?? code, order_count: change.order_count ?? base.order_count ?? 0, order_unit: unitNow ?? base.order_unit ?? null, item_count: 0 };
        return { service_code: code, service_name: loaded.names[code] ?? code, order_count: code === 'ED_SHOP' && goods ? goods.count : rows.reduce((sum, row) => sum + row.quantity, 0), order_unit: (code === 'ED_SHOP' && goods ? goods.unit : rows[0]?.unit) ?? unitNow ?? base.order_unit ?? null, item_count: code === 'ED_SHOP' ? (change.item_count ?? base.item_count ?? 0) : 0 };
      });
    }
    const quoteInput: QuoteInput = {
      ...(base as QuoteInput),
      company_admin_fee: (order.cashDetail as CashDetail | null)?.handler === 'ADMIN',
      order_count: goods ? goods.count : change.order_count ?? (serviceCode === 'ED_SEND' ? undefined : purchaseQty) ?? base.order_count ?? 0,
      item_count: change.item_count ?? base.item_count ?? 0,
      parts,
      ongkir_multiplier: change.ongkir_multiplier === undefined ? base.ongkir_multiplier : (change.ongkir_multiplier ?? undefined),
      order_unit: unitNow ?? base.order_unit,
      base_region: baseRegion,
      extra_stops: extraCount,
      extra_stop_amount: extraAmount,
      rain: change.rain ?? base.rain ?? false,
      round_trip: change.round_trip ?? base.round_trip ?? false,
      parking_amount: parkingTotal,
      waiting_minutes: waitingMinutes,
      waiting_segments: segments,
      ...(change.keep_window ? { night: base.night ?? false, out_of_operation: base.out_of_operation ?? false } : serviceWindow(context.hours, now)),
      ...sizeInput,
    };
    const quote = computeQuote(quoteInput, context.rates, partTiers ? { ...context.rules, partTiers } : context.rules);
    const productTotal = purchaseRows.reduce((sum, row) => sum + row.subtotal, 0) + catalogRows.reduce((sum, row) => sum + row.subtotal, 0);
    // The merchant promo and the reward granted at checkout stay on the order, but never above what they may cut now that the ongkir changed.
    const promoLine = await promoLineOf(tx, invoice.id);
    const discounts = discountsWithin(order, { deliveryFee: quote.deliveryFee, additionalCharge: quote.additionalCharge, parking: parkingTotal, products: productTotal, promoOngkirOnly: promoLine.ongkirOnly });
    const total = quote.deliveryFee + quote.additionalCharge + productTotal - discounts.promo - discounts.reward;

    const lines: { kind: 'DELIVERY_FEE' | 'ADDITIONAL_CHARGE' | 'PRODUCT' | 'DISCOUNT'; label: string; amount: number }[] = [
      ...quote.lines.map((line) => ({ kind: line.kind, label: line.label, amount: line.amount })),
      ...catalogRows.map((row) => ({ kind: 'PRODUCT' as const, label: row.nameSnapshot, amount: row.subtotal })),
      // A purchase without an amount (Cak Ed, 29 Des 2026) keeps its jumlah on the order but is no line on the bill.
      ...purchaseRows.filter((row) => row.subtotal > 0).map((row) => ({ kind: 'PRODUCT' as const, label: (row.serviceCode === 'ED_SEND' ? 'Pembayaran Ke Pengirim: ' : 'Pembelian: ') + row.nameSnapshot, amount: row.subtotal })),
      ...(discounts.promo > 0 ? [{ kind: 'DISCOUNT' as const, label: promoLine.label, amount: discounts.promo }] : []),
      ...(discounts.reward > 0 ? [{ kind: 'DISCOUNT' as const, label: REWARD_LINE, amount: discounts.reward }] : []),
    ];
    await tx.delete(invoiceItems).where(eq(invoiceItems.invoiceId, invoice.id));
    if (lines.length) await tx.insert(invoiceItems).values(lines.map((line, index) => ({ invoiceId: invoice.id, kind: line.kind, label: line.label, amount: line.amount, sortOrder: index })));
    await tx.update(invoices).set({ totalAmount: total, updatedAt: now }).where(eq(invoices.id, invoice.id));
    await tx.update(orders).set({ deliveryFeeAmount: quote.deliveryFee, additionalChargeAmount: quote.additionalCharge, subtotalAmount: productTotal, promoDiscountAmount: discounts.promo, rewardDiscountAmount: discounts.reward, totalAmount: total, commissionPercent: String(quote.commissionPercent), commissionAmount: quote.commissionAmount, pricingSnapshot: { ...quote.snapshot, order_unit: unitNow, ...discounts.granted }, updatedAt: now }).where(eq(orders.id, order.id));
    if (discounts.reward !== order.rewardDiscountAmount) await keepRedemption(tx, order.id, discounts.reward);
    await tx.update(payments).set({ amount: total, updatedAt: now }).where(and(eq(payments.orderId, order.id), sql`${payments.status} <> 'VERIFIED'`));
    await writeAudit(tx, { correlationId: requestId, actorId: change.actorId, action: 'order.charges_settled', entityType: 'order', entityId: order.id, before: { total_amount: order.totalAmount }, after: { total_amount: total, waiting_minutes: waitingMinutes, parking_amount: change.parking_amount ?? 0 } });
  }

  /** The Rute & Ongkir Tempat of an order as it stands: the saved plan (or the default order) priced from the master data of now. */
  async function routePlanOf(store: Store, order: typeof orders.$inferSelect, override?: { plan?: RoutePlan | undefined; regions?: Record<string, string> | undefined; route?: 'SEARAH' | 'SEJALAN' | 'BEDA_ARAH' | undefined; charges?: Record<string, boolean> | undefined }) {
    const snapshot = order.pricingSnapshot as { inputs?: Partial<QuoteInput>; service?: { code?: string } } | null;
    const serviceCode = snapshot?.service?.code ?? 'ED_SEND';
    let pickup = { ...(order.pickupSnapshot as PlanPickup) };
    let destination = { ...(order.destinationSnapshot as PlanDestination) };
    // A region picked in the section replaces the place's own; the main pickup and destination also move the ongkir inputs.
    for (const [key, region] of Object.entries(override?.regions ?? {})) {
      const index = Number(key.slice(1));
      if (key[0] === 'P') {
        if (index === 0) pickup = { ...pickup, region_name: region };
        else if (pickup.additional?.[index - 1]) pickup = { ...pickup, additional: pickup.additional.map((place, at) => (at === index - 1 ? { ...place, region_name: region } : place)) };
      } else if (index === 0) destination = { ...destination, region_name: region };
      else if (destination.additional?.[index - 1]) destination = { ...destination, additional: destination.additional.map((place, at) => (at === index - 1 ? { ...place, region_name: region } : place)) };
    }
    // Charge Tempat switched by Ops Admin/HRD (Cak Ed, 22 Nov 2026): off = within 25 m (over_25m false), on = priced as usual.
    const charged = <T extends { over_25m?: boolean | undefined }>(place: T, on: boolean): T => { const rest = { ...place }; delete rest.over_25m; return (on ? rest : { ...rest, over_25m: false }) as T; };
    for (const [key, on] of Object.entries(override?.charges ?? {})) {
      const index = Number(key.slice(1));
      if (index === 0) continue;
      if (key[0] === 'P' && pickup.additional?.[index - 1]) pickup = { ...pickup, additional: pickup.additional.map((place, at) => (at === index - 1 ? charged(place, on) : place)) };
      if (key[0] === 'D' && destination.additional?.[index - 1]) destination = { ...destination, additional: destination.additional.map((place, at) => (at === index - 1 ? charged(place, on) : place)) };
    }
    const keys = stopKeys(pickup, destination);
    const plan = normalizePlan(override?.plan ?? pickup.route_plan, keys);
    const context = await loadPricingContext(store, order.areaId, serviceCode);
    const view = priceRoutePlan({ pickup, destination, plan, orderTariff: snapshot?.inputs?.tariff_type ?? 'LAMKOT', orderRoute: override?.route ?? snapshot?.inputs?.route ?? 'BEDA_ARAH', rates: context.rates, rules: context.rules });
    return { pickup, destination, plan, view, serviceCode };
  }

  /** Ops Admin checks every order whose route has two or more NO LAMKOT regions (Owner, 2 Nov 2026). */
  async function queueRouteCheck(tx: Transaction, order: typeof orders.$inferSelect, view: Pick<RoutePlanView, 'stops'>, driverName: string, dedupeKey: string): Promise<void> {
    const count = noLamkotStops(view);
    if (count < 2) return;
    await queueAdminNotice(tx, {
      permission: 'orders.correct', template: 'ADMIN_ROUTE_CHECK', pushTitle: 'Cek Rute Order', pushBody: 'Order ' + order.orderCode + ' punya ' + count + ' region NO LAMKOT.',
      path: '/order?q=' + encodeURIComponent(order.orderCode), dedupeKey, entityType: 'order', entityId: order.id,
      values: { nama: driverName, kode_order: order.orderCode, jumlah: String(count) },
    });
  }

  /** The newest manual rain request of an order and whether an admin has answered it yet. */
  async function latestRainRequest(store: Store, orderId: string): Promise<{ status: 'PENDING' | 'REVIEWED'; assetId: string | null; at: Date } | null> {
    const [asked] = await store.select({ at: orderEvents.occurredAt, metadata: orderEvents.metadata }).from(orderEvents).where(and(eq(orderEvents.orderId, orderId), eq(orderEvents.eventType, 'order.rain_requested'))).orderBy(desc(orderEvents.occurredAt)).limit(1);
    if (!asked) return null;
    const [answered] = await store.select({ id: orderEvents.id }).from(orderEvents).where(and(eq(orderEvents.orderId, orderId), eq(orderEvents.eventType, 'order.rain_reviewed'), gte(orderEvents.occurredAt, asked.at))).limit(1);
    return { status: answered ? 'REVIEWED' : 'PENDING', assetId: (asked.metadata as { asset_id?: string } | null)?.asset_id ?? null, at: asked.at };
  }

  /** Completed orders may be corrected for 7 days only; the company does not carry the difference (Cak Ed, 16 Nov 2026, poin 9). */
  const CORRECTION_WINDOW_DAYS = 7;
  function assertCorrectionWindow(order: typeof orders.$inferSelect, now: Date): void {
    if (order.status !== 'COMPLETED') return;
    const done = new Date(order.completedAt ?? order.updatedAt).getTime();
    if (now.getTime() - done > CORRECTION_WINDOW_DAYS * 86_400_000) throw new AppError(422, 'CORRECTION_WINDOW_CLOSED', 'Order selesai hanya dapat dikoreksi sampai ' + CORRECTION_WINDOW_DAYS + ' hari setelah selesai.');
  }

  /**
   * A completed order already settled its commission and its ongkir discount: what changed is debited or credited on each driver's saldo.
   * Returns the commission difference. An order finished before the discount was given back (22 Des 2026) has nothing to correct there.
   */
  async function postSettlementDifference(tx: Transaction, before: typeof orders.$inferSelect, after: typeof orders.$inferSelect, by: { userId: string }, now: Date, reason: string, label: string): Promise<number> {
    const post = async (kind: 'commission' | 'promo', sign: 1 | -1, title: string, old: ReturnType<typeof commissionShares>, next: ReturnType<typeof commissionShares>) => {
      let moved = 0;
      const paid = new Map(old.map((share) => [share.driverId, share.amount]));
      for (const share of next) {
        const previous = paid.get(share.driverId) ?? 0;
        if (share.amount === previous) continue;
        moved += share.amount - previous;
        await postEntry(tx, { driverId: share.driverId, type: 'ADJUSTMENT', amount: sign * (share.amount - previous), businessDate: businessDate(now), orderId: before.id, description: title + ' order ' + before.orderCode + ' (' + label + ')', createdBy: by.userId, metadata: { reason, [kind + '_before']: previous, [kind + '_after']: share.amount } });
      }
      return moved;
    };
    const [reimbursed] = before.rewardDiscountAmount > 0 ? await tx.select({ id: driverBalanceEntries.id }).from(driverBalanceEntries).where(and(eq(driverBalanceEntries.orderId, before.id), eq(driverBalanceEntries.entryType, 'PROMO_REIMBURSEMENT'))).limit(1) : [true];
    if (reimbursed) await post('promo', 1, 'Koreksi ganti potongan ongkir', promoShares(before), promoShares(after));
    return post('commission', -1, 'Koreksi komisi', commissionShares(before), commissionShares(after));
  }

  /**
   * Validasi Region, driver memilih region posisi (Cak Ed, 30 Nov 2026): the place being reached takes the chosen region and the order is priced
   * again through the Rute plan, like Ganti Alamat without a new address. Ed-Random is one place kept on both sides, so both move. A region without a
   * tariff, or a destination shared by several recipients, cannot be moved: the choice is then only recorded.
   */
  async function moveToChosenRegion(tx: Transaction, order: typeof orders.$inferSelect, place: RegionPlace, choice: string, by: { userId: string; type: 'DRIVER' | 'ADMIN' }, requestId: string): Promise<{ moved: RegionRepriced; total_after: number } | { not_moved: RegionNotMoved }> {
    type Place = { region_name?: string | null; additional?: Place[]; route_plan?: RoutePlan; history?: unknown[] } & Record<string, unknown>;
    const pickup = { ...(order.pickupSnapshot as Place) };
    const destination = { ...(order.destinationSnapshot as Place) };
    if (place.target === 'TUJUAN' && destination.additional?.length) return { not_moved: 'BANYAK_PENERIMA' };
    // The map and the Master Ongkir may spell a region differently; the order carries the spelling of the tariff.
    const region = (await routePlanOf(tx, order)).view.region_options.find((option) => regionKey(option.name) === regionKey(choice))?.name;
    if (!region) return { not_moved: 'BELUM_ADA_TARIF' };
    const now = new Date();
    const moved = (item: Place): Place => ({ ...item, region_name: region, history: [...(item.history ?? []), { region_name: item.region_name ?? null, reason: 'REGION_DIPILIH_DRIVER', at: now.toISOString(), by: by.type }] });
    const both = isOnePlaceService((order.pricingSnapshot as { service?: { code?: string } } | null)?.service?.code);
    const at = place.place_index;
    if (place.target === 'TUJUAN' || both) Object.assign(destination, moved(destination));
    if (place.target === 'ASAL' && at === 0) Object.assign(pickup, moved(pickup));
    else if (place.target === 'ASAL') pickup.additional = pickup.additional!.map((item, index) => (index === at - 1 ? moved(item) : item));
    const plan = normalizePlan(pickup.route_plan, stopKeys(pickup as PlanPickup, destination as PlanDestination));
    const changed = { ...order, pickupSnapshot: { ...pickup, route_plan: plan }, destinationSnapshot: destination };
    const input = { order: plan.order, links: plan.links, regions: { ...(place.target === 'ASAL' ? { ['P' + at]: region } : {}), ...(place.target === 'TUJUAN' || both ? { D0: region } : {}) } };
    // Another place of the order may have lost its tariff: the ongkir can then not be priced again, and the choice is only recorded.
    try { await saveRoutePlan(tx, changed, { ...input, dry_run: true }, by, requestId, now); }
    catch (error) { if (error instanceof AppError && error.code === 'REGION_NOT_PRICED') return { not_moved: 'BELUM_ADA_TARIF' }; throw error; }
    await tx.update(orders).set({ pickupSnapshot: changed.pickupSnapshot, destinationSnapshot: destination, updatedAt: now }).where(eq(orders.id, order.id));
    await saveRoutePlan(tx, changed, input, by, requestId, now);
    const [after] = await tx.select({ total: orders.totalAmount, fee: orders.deliveryFeeAmount }).from(orders).where(eq(orders.id, order.id));
    return { moved: { from: place.regions[0] ?? null, to: region, delivery_fee_before: order.deliveryFeeAmount, delivery_fee_after: after?.fee ?? order.deliveryFeeAmount }, total_after: after?.total ?? order.totalAmount };
  }

  /** The region the driver answered with: the order's own, one the position reads as, or the one at their pin (Pilih Di Peta). */
  async function answeredRegion(tx: Transaction, place: RegionPlace, check: RegionCheck, input: RegionInput): Promise<{ region: string; point?: { latitude: number; longitude: number } } | null> {
    if (!input.region_choice) return null;
    const pick = (list: readonly string[]) => list.find((name) => regionKey(name) === regionKey(input.region_choice!));
    const read = pick([...place.regions, ...check.found]);
    if (read) return { region: read };
    const pin = input.region_point;
    if (!pin || distanceMeters({ lat: pin.latitude, lng: pin.longitude }, { lat: check.latitude!, lng: check.longitude! }) > REGION_PIN_MAX_M) return null;
    const atPin = pick((await locate(tx, pin.latitude, pin.longitude)).regions.map((item) => item.region_name));
    return atPin ? { region: atPin, point: pin } : null;
  }

  /**
   * Validasi Region of one place, the same for a progress step and for the button (audit 22 Des 2026). A position in another region is a question to
   * the driver, never a block (Cak Ed, 30 Nov 2026): their answer replaces the region of the order or confirms it, and is kept in the history either way.
   * `ask`: the answer is still missing. `known` is the check the place had before.
   */
  async function validateRegion(tx: Transaction, order: typeof orders.$inferSelect, place: RegionPlace, input: RegionInput, step: string | null, driver: { id: string; userId: string }, requestId: string): Promise<{ check: RegionCheck; known: RegionCheck | null; ask: boolean }> {
    const known = storedCheck(order, place);
    const via = step === null ? 'TOMBOL' as const : 'PROGRESS' as const;
    const point = input.latitude !== undefined && input.longitude !== undefined ? { latitude: input.latitude, longitude: input.longitude, accuracy_m: input.accuracy_m } : null;
    let check = await checkRegion(tx, place, point, via, step);
    if (!point && !input.queued) {
      const [ping] = await tx.select({ lat: driverLocations.latitude, lng: driverLocations.longitude, accuracy: driverLocations.accuracyM, at: driverLocations.recordedAt }).from(driverLocations).where(eq(driverLocations.driverId, driver.id));
      if (ping && Date.now() - new Date(ping.at).getTime() <= REGION_PING_MAX_AGE_MS && ping.accuracy !== null && ping.accuracy <= REGION_PING_MAX_ACCURACY_M) {
        const seen = await checkRegion(tx, place, { latitude: Number(ping.lat), longitude: Number(ping.lng), accuracy_m: ping.accuracy, source: 'LAST_PING' }, via, step);
        if (seen.result === 'SESUAI') check = seen;
      }
    }
    if (step === null && !arrivedAtPlace(order)) check.early = true;
    if (check.result !== 'BERBEDA') return { check, known, ask: false };
    const answer = await answeredRegion(tx, place, check, input);
    if (!answer) return { check, known, ask: step === null || (!input.queued && !settledHere(known, point)) };
    check.chosen = answer.region;
    if (answer.point) check.chosen_point = answer.point;
    const kept = place.regions.some((name) => regionKey(name) === regionKey(answer.region));
    const move = kept ? null : await moveToChosenRegion(tx, order, place, answer.region, { userId: driver.userId, type: 'DRIVER' }, requestId);
    const moved = move && 'moved' in move ? move : null;
    if (moved) { check.repriced = moved.moved; check.chosen = moved.moved.to; }
    if (move && 'not_moved' in move) check.not_moved = move.not_moved;
    const details = { from: place.regions[0] ?? null, to: check.chosen, found: check.found, distance_m: check.distance_m ?? null };
    await tx.insert(orderEvents).values({ orderId: order.id, eventType: 'order.region_chosen', fromStatus: order.status, toStatus: order.status, actorType: 'DRIVER', actorId: driver.userId, source: 'DRIVER', occurredAt: new Date(),
      metadata: { target: place.target, place_index: place.place_index, ...details, ...(kept ? { kept: true } : {}), ...(check.not_moved ? { not_moved: check.not_moved } : {}),
        ...(moved ? { delivery_fee_before: moved.moved.delivery_fee_before, delivery_fee_after: moved.moved.delivery_fee_after, total_before: order.totalAmount, total_after: moved.total_after } : {}) } });
    // N19 (audit 28 Nov): a region the driver replaces prices the order again, so it is marked "Perlu Dicek" like Ganti Alamat.
    if (moved) await raiseFraudFlag(tx, { kind: 'PICKUP_REGION_CHANGED', requestId, actorId: driver.userId, entityType: 'order', entityId: order.id, driverId: driver.id, details: { order_code: order.orderCode, via: 'VALIDASI_REGION', target: place.target === 'ASAL' ? 'PICKUP' : 'DESTINATION', place_index: place.place_index, before: details.from, after: details.to, distance_m: details.distance_m, total_before: order.totalAmount, total_after: moved.total_after } });
    return { check, known, ask: false };
  }

  /**
   * Saves the order of the places, their regions and the Rute of each NO LAMKOT link, then re-prices the order. The driver may do it
   * until the order ends; Ops Admin also after it is completed, when the commission difference is settled on the driver's saldo.
   */
  async function saveRoutePlan(tx: Transaction, order: typeof orders.$inferSelect, input: RoutePlanInput, by: { userId: string; type: 'DRIVER' | 'ADMIN' }, requestId: string, now: Date) {
    if (by.type === 'ADMIN') assertCorrectionWindow(order, now);
    const keys = stopKeys(order.pickupSnapshot as PlanPickup, order.destinationSnapshot as PlanDestination);
    if (input.order.length !== keys.length || input.order[0] !== 'P0' || new Set(input.order).size !== keys.length || input.order.some((key) => !keys.includes(key))) {
      throw new AppError(422, 'VALIDATION_ERROR', 'Urutan tempat tidak sesuai dengan tempat di order. Muat ulang halaman lalu coba lagi.');
    }
    const regions = Object.fromEntries(Object.entries(input.regions ?? {}).filter(([key]) => keys.includes(key)));
    const charges = Object.fromEntries(Object.entries(input.charges ?? {}).filter(([key]) => keys.includes(key) && key !== 'P0' && key !== 'D0'));
    if (by.type === 'DRIVER' && Object.keys(charges).length) throw new AppError(403, 'FORBIDDEN', 'Charge Tempat yang sudah tersimpan hanya dapat diubah Admin OPS atau HRD.');
    const before = await routePlanOf(tx, order);
    const toMainRoute = input.links ? Object.entries(input.links).find(([key]) => key.endsWith('>D0'))?.[1] : undefined;
    const next = await routePlanOf(tx, order, { plan: { order: input.order, links: input.links ?? {} }, regions, route: toMainRoute, charges });
    for (const stop of next.view.stops) {
      if (stop.region_name && !next.view.region_options.some((option) => option.name === stop.region_name)) throw new AppError(422, 'REGION_NOT_PRICED', 'Region ' + stop.region_name + ' tidak ada di Master Ongkir.', { region: stop.region_name });
    }
    if (input.dry_run) return { view: next.view, saved: false };
    const { pickup, destination: priced } = applyAmounts(next.pickup, next.destination, next.plan, next.view.amounts, next.view.base_region);
    // A Validasi Region result holds for the region it was measured against: after a change it is read against the new one, or dropped.
    const destination = withCurrentChecks({ ...order, pickupSnapshot: pickup, destinationSnapshot: priced });
    const snapshot = order.pricingSnapshot as { inputs?: Partial<QuoteInput> } & Record<string, unknown>;
    const inputs = { ...(snapshot.inputs ?? {}), ...(toMainRoute ? { route: toMainRoute } : {}), ...(regions['P0'] ? { origin_region: regions['P0'] } : {}), ...(regions['D0'] ? { destination_region: regions['D0'] } : {}) };
    const pricingSnapshot = { ...snapshot, inputs };
    await tx.update(orders).set({ pickupSnapshot: pickup, destinationSnapshot: destination, pricingSnapshot, updatedAt: now }).where(eq(orders.id, order.id));
    const completed = order.status === 'COMPLETED';
    await settleOrderCharges(tx, { ...order, pickupSnapshot: pickup, destinationSnapshot: destination, pricingSnapshot }, requestId, now, { actorId: by.userId, keep_window: by.type === 'ADMIN' || completed }, null);
    const [after] = await tx.select().from(orders).where(eq(orders.id, order.id));
    // A completed order was already settled: the difference is debited or credited on each driver's saldo.
    if (completed && after) await postSettlementDifference(tx, order, after, { userId: by.userId }, now, 'ROUTE_PLAN', 'rute diubah admin');
    await tx.insert(orderEvents).values({ orderId: order.id, eventType: 'order.route_plan', fromStatus: order.status, toStatus: order.status, actorType: by.type, actorId: by.userId, source: by.type, occurredAt: now, metadata: { order: next.plan.order, links: next.view.links.map((link) => link.from + '>' + link.to + ':' + link.route), regions, ...(Object.keys(charges).length ? { charges } : {}), total_before: before.view.total, total_after: next.view.total } });
    await writeAudit(tx, { correlationId: requestId, actorId: by.userId, action: 'order.route_plan_saved', entityType: 'order', entityId: order.id, before: { plan: before.plan, total: before.view.total, total_amount: order.totalAmount }, after: { plan: next.plan, total: next.view.total, total_amount: after?.totalAmount ?? null } });
    return { view: next.view, saved: true };
  }

  /** Ganti Outlet input, or Tetapkan Outlet (Outlet Menyusul) which only the server builds. */
  type PlaceChangeCall = Omit<PlaceChangeInput, 'reason'> & { reason: PlaceChangeInput['reason'] | 'OUTLET_DITETAPKAN' };
  /** The outlet a driver sets on an Outlet Menyusul order, read from the master by setOutlet. */
  type OutletSetting = { outlet_id: string; outlet_name: string; address: string; region_name: string; latitude: number | null; longitude: number | null };

  /** Reason labels of Ganti Outlet / Ganti Alamat, as the order history shows them. */
  const PLACE_CHANGE_LABEL: Record<PlaceChangeCall['reason'], string> = {
    OUTLET_DITETAPKAN: 'Outlet Ditetapkan', TUTUP: 'Outlet Tutup', MENU_HABIS: 'Menu Habis', TIDAK_DITEMUKAN: 'Outlet Tidak Ditemukan',
    PINDAH_PELANGGAN: 'Pelanggan Minta Pindah', ALAMAT_TIDAK_DITEMUKAN: 'Alamat Tidak Ditemukan', TIDAK_ADA_ORANG: 'Tidak Ada Orang',
  };

  /**
   * Ganti Outlet / Ganti Alamat (Cak Ed, 22 Nov 2026, poin 10). The place takes the new outlet or address, the old one is kept on the place
   * as history, and the ongkir is priced again from the new region through the Rute plan, so a closed outlet no longer weighs on the final
   * ongkir. An added place may also be removed. The driver may do this before the place is picked up; after the order is completed only
   * Ops Admin and HRD (orders.correct) may, within the correction window.
   */
  async function changePlace(tx: Transaction, order: typeof orders.$inferSelect, rawInput: PlaceChangeCall, uploaded: Awaited<ReturnType<typeof uploadOrderImage>> | null, by: { userId: string; type: 'DRIVER' | 'ADMIN' }, requestId: string, now: Date, setting?: OutletSetting) {
    if (order.status === 'CANCELLED' || order.status === 'FAILED') throw new AppError(422, 'ORDER_INVALID_STATE', 'Order yang dibatalkan tidak dapat diubah tempatnya.', { current_status: order.status });
    // Cak Ed, 1 Des 2026: the new outlet is taken from the master when the driver picked one; its name, address and region then come from there. Without one it is a new outlet.
    let input = rawInput;
    let masterId: string | null = null;
    if (rawInput.outlet_id) {
      const [known] = await tx.select().from(outlets).where(and(eq(outlets.id, rawInput.outlet_id), eq(outlets.areaId, order.areaId), eq(outlets.status, 'ACTIVE'), isNull(outlets.deletedAt)));
      if (!known) throw new AppError(422, 'OUTLET_NOT_FOUND', 'Outlet tidak ditemukan atau sudah nonaktif.', [{ field: 'outlet_id', code: 'invalid_enum_value' }]);
      masterId = known.id;
      input = { ...rawInput, outlet_name: known.name, address: known.address === '-' ? (rawInput.address ?? known.address) : known.address, ...(known.regionName ?? rawInput.region_name ? { region_name: (known.regionName ?? rawInput.region_name)! } : {}) };
    }
    if (by.type === 'DRIVER' && (TERMINAL as readonly string[]).includes(order.status)) throw new AppError(422, 'ORDER_INVALID_STATE', 'Order sudah selesai. Perubahan outlet atau alamat hanya oleh Admin OPS atau HRD.', { current_status: order.status });
    const serviceCode = (order.pricingSnapshot as { service?: { code?: string } } | null)?.service?.code ?? 'ED_SEND';
    type Place = { outlet_id?: string | null; outlet_name?: string | null; address?: string | null; region_name?: string | null; service_code?: string | null; outlet_pending?: boolean; history?: unknown[] } & Record<string, unknown>;
    const pickup = { ...(order.pickupSnapshot as Place & { additional?: Place[]; picked_stops?: number; route_plan?: RoutePlan }) };
    const destination = { ...(order.destinationSnapshot as Place & { additional?: Place[] }) };
    const holder = input.target === 'PICKUP' ? pickup : destination;
    const place: Place | undefined = input.place_index === 0 ? holder : holder.additional?.[input.place_index - 1];
    if (!place) throw new AppError(422, 'PLACE_NOT_FOUND', 'Tempat tidak ditemukan. Muat ulang halaman lalu coba lagi.');
    if (by.type === 'DRIVER' && input.target === 'PICKUP' && input.place_index < (pickup.picked_stops ?? (['PICKED_UP', 'GOING_TO_CUSTOMER', 'ARRIVED_CUSTOMER'].includes(order.status) ? pickupStops(pickup as PickupSnapshot) : 0))) {
      throw new AppError(422, 'PLACE_ALREADY_PICKED', 'Pesanan di tempat ini sudah diambil, jadi tempat tidak bisa diganti.');
    }
    const outletPlace = input.target === 'PICKUP' && ['ED_FOOD', 'ED_SHOP'].includes(place.service_code ?? serviceCode);
    const isSetting = input.reason === 'OUTLET_DITETAPKAN';
    if (isSetting) {
      if (!setting || !outletPlace || input.place_index !== 0 || !place.outlet_pending) throw new AppError(422, 'OUTLET_NOT_PENDING', 'Order ini tidak sedang menunggu outlet.');
    } else if (by.type === 'DRIVER' && place.outlet_pending) throw new AppError(422, 'OUTLET_PENDING', 'Outlet belum ditetapkan. Pakai Tetapkan Outlet.');
    else if (outletPlace !== (OUTLET_CHANGE_REASONS as readonly string[]).includes(input.reason as PlaceChangeInput['reason'])) throw new AppError(422, 'VALIDATION_ERROR', outletPlace ? 'Pilih alasan outlet: Tutup, Menu Habis, atau Tidak Ditemukan.' : 'Pilih alasan alamat: Pelanggan Minta Pindah, Alamat Tidak Ditemukan, atau Tidak Ada Orang.');
    const before = { outlet_name: place.outlet_name ?? null, address: place.address ?? null, region_name: place.region_name ?? null };
    const evidence = uploaded ? await insertOrderImage(tx, uploaded, order.id, by.userId, requestId) : null;
    const record = { ...before, reason: input.reason, asset_id: evidence, at: now.toISOString(), by: by.type };
    const letter = input.target === 'PICKUP' ? 'P' : 'D';
    let plan = normalizePlan(pickup.route_plan, stopKeys(pickup as PlanPickup, destination as PlanDestination));
    const regions: Record<string, string> = {};
    if (input.remove) {
      holder.additional = (holder.additional ?? []).filter((_place, at) => at !== input.place_index - 1);
      // The stop keys after the removed place move down by one, so the saved visiting order and Rute keep pointing at the same places.
      const shift = (key: string): string | null => {
        if (key[0] !== letter) return key;
        const index = Number(key.slice(1));
        if (index === input.place_index) return null;
        return index > input.place_index ? letter + (index - 1) : key;
      };
      const links: Record<string, 'SEARAH' | 'SEJALAN' | 'BEDA_ARAH'> = {};
      for (const [link, route] of Object.entries(plan.links)) {
        const [from, to] = link.split('>').map(shift);
        if (from && to) links[from + '>' + to] = route;
      }
      plan = { order: plan.order.map(shift).filter((key): key is string => key !== null), links };
      holder.removed_places = [...((holder.removed_places as unknown[] | undefined) ?? []), record];
    } else {
      const next: Place = isSetting && setting
        ? { ...place, outlet_id: setting.outlet_id, outlet_name: setting.outlet_name, address: setting.address, region_name: setting.region_name, latitude: setting.latitude, longitude: setting.longitude, outlet_set_at: now.toISOString(), history: [...(place.history ?? []), record] }
        : { ...place, outlet_id: masterId, ...(input.outlet_name !== undefined || outletPlace ? { outlet_name: input.outlet_name ?? null } : {}), address: input.address!, ...(input.region_name ? { region_name: input.region_name } : {}), history: [...(place.history ?? []), record] };
      delete next.outlet_pending;
      if (input.place_index === 0) { Object.assign(holder, next); delete (holder as Place).outlet_pending; }
      else holder.additional = holder.additional!.map((item, at) => (at === input.place_index - 1 ? next : item));
      if (isSetting && setting) regions[letter + input.place_index] = setting.region_name;
      else if (input.region_name) regions[letter + input.place_index] = input.region_name;
    }
    // The purchase entered for the old outlet goes with it; the new outlet's purchase is entered at Pesanan Diambil.
    if (input.target === 'PICKUP' && before.outlet_name) {
      const names = [before.outlet_name, before.address].filter((name): name is string => Boolean(name));
      const rows = await tx.select({ id: orderItems.id, name: orderItems.nameSnapshot }).from(orderItems).where(and(eq(orderItems.orderId, order.id), eq(orderItems.productType, 'PURCHASE')));
      const gone = rows.filter((row) => names.some((name) => row.name === name || row.name.endsWith(' — ' + name))).map((row) => row.id);
      if (gone.length) await tx.delete(orderItems).where(inArray(orderItems.id, gone));
    }
    // Ganti Outlet: the first two changes on an order are free, every later one is billed per place (Cak Ed, 1 Des 2026).
    const outletChanged = !isSetting && !input.remove && outletPlace;
    const priorChanges = ((order.pricingSnapshot as { inputs?: { outlet_change_count?: number } } | null)?.inputs?.outlet_change_count) ?? 0;
    const changeCount = outletChanged ? priorChanges + 1 : priorChanges;
    const pricingBefore = (order.pricingSnapshot ?? {}) as { inputs?: Record<string, unknown> } & Record<string, unknown>;
    // Validasi Region starts over at the new place. All recipients count as one place, and so do both sides of Ed-Random.
    const atPickup = input.target === 'PICKUP';
    const checked = withPlaceChanged(destination, atPickup || isOnePlaceService(serviceCode) ? 'ASAL' : 'TUJUAN', atPickup ? input.place_index : 0, atPickup && Boolean(input.remove));
    const changed = { ...order, pickupSnapshot: { ...pickup, route_plan: plan }, destinationSnapshot: checked, ...(outletChanged ? { pricingSnapshot: { ...pricingBefore, inputs: { ...(pricingBefore.inputs ?? {}), outlet_change_count: changeCount } } } : {}) };
    await tx.update(orders).set({ pickupSnapshot: changed.pickupSnapshot, destinationSnapshot: checked, updatedAt: now }).where(eq(orders.id, order.id));
    const priced = await saveRoutePlan(tx, changed, { order: plan.order, links: plan.links, ...(Object.keys(regions).length ? { regions } : {}) }, by, requestId, now);
    const [after] = await tx.select().from(orders).where(eq(orders.id, order.id));
    const eventType = input.remove ? 'order.place_removed' : 'order.place_changed';
    const shown = isSetting && setting ? { outlet_name: setting.outlet_name, address: setting.address, region_name: setting.region_name } : { outlet_name: input.outlet_name ?? null, address: input.address ?? null, region_name: input.region_name ?? before.region_name };
    // Outlet Menyusul: an ongkir that rises above the limit waits for Admin OPS before the driver may go on; a rise tells the customer on WhatsApp.
    let outletDelta: number | null = null;
    if (isSetting && setting) {
      outletDelta = (after?.deliveryFeeAmount ?? order.deliveryFeeAmount) - order.deliveryFeeAmount;
      const waits = outletDelta > OUTLET_PRICE_LIMIT;
      const [fresh] = await tx.select({ pickupSnapshot: orders.pickupSnapshot }).from(orders).where(eq(orders.id, order.id));
      await tx.update(orders).set({ pickupSnapshot: { ...(fresh?.pickupSnapshot as Record<string, unknown>), outlet_approval: { status: waits ? 'PENDING' : 'APPROVED', delta: outletDelta, at: now.toISOString() } } }).where(eq(orders.id, order.id));
      if (waits) {
        await queueAdminNotice(tx, {
          permission: 'orders.correct', template: 'ADMIN_OUTLET_APPROVAL', pushTitle: 'Outlet Menunggu Persetujuan', pushBody: 'Order ' + order.orderCode + ': ongkir naik ' + outletDelta + ' setelah outlet ditetapkan.',
          path: '/order?q=' + encodeURIComponent(order.orderCode), dedupeKey: 'outlet-approval:' + order.id + ':' + now.getTime(), entityType: 'order', entityId: order.id,
          values: { kode_order: order.orderCode, outlet: setting.outlet_name, region: setting.region_name, selisih: 'Rp' + outletDelta.toLocaleString('id-ID') },
        });
      }
      if (outletDelta > 0) await queueOutletPriceRise(tx, { tokenSecret: config.tokenSecret, baseUrl: config.allowedOrigin }, { id: order.id, orderCode: order.orderCode, customerName: order.customerNameSnapshot, customerWhatsapp: order.customerWhatsappSnapshot }, { outlet: setting.outlet_name, from: order.deliveryFeeAmount, to: after?.deliveryFeeAmount ?? order.deliveryFeeAmount, waiting: waits });
    }
    // N19 (audit 28 Nov): a driver's own region choice re-prices the order, so a changed region is marked "Perlu Dicek" with the price difference.
    if (by.type === 'DRIVER' && !isSetting && !input.remove && input.region_name && input.region_name !== before.region_name) await raiseFraudFlag(tx, { kind: 'PICKUP_REGION_CHANGED', requestId, actorId: by.userId, entityType: 'order', entityId: order.id, driverId: order.assignedDriverId, details: { order_code: order.orderCode, target: input.target, place_index: input.place_index, before: before.region_name, after: input.region_name, total_before: order.totalAmount, total_after: after?.totalAmount ?? null } });
    await tx.insert(orderEvents).values({ orderId: order.id, eventType, fromStatus: order.status, toStatus: order.status, actorType: by.type, actorId: by.userId, source: by.type, occurredAt: now, metadata: { note: (input.remove ? 'Hapus Tempat' : isSetting ? 'Tetapkan Outlet' : 'Ganti Tempat') + ' (' + PLACE_CHANGE_LABEL[input.reason] + '): ' + (before.outlet_name ?? before.address ?? '-') + (input.remove ? '' : ' → ' + (shown.outlet_name ?? shown.address ?? '-')), target: input.target, place_index: input.place_index, reason: input.reason, reason_label: PLACE_CHANGE_LABEL[input.reason], asset_id: evidence, before, after: input.remove ? null : shown, total_before: order.totalAmount, total_after: after?.totalAmount ?? null, ...(outletDelta !== null ? { outlet_set: true, delivery_fee_delta: outletDelta, outlet_id: setting?.outlet_id ?? null } : {}) } });
    // Right after the second change the customer is told what a third change and a cancellation cost, so they can choose to go on or cancel.
    if (outletChanged && changeCount === OUTLET_CHANGE_FREE && by.type === 'DRIVER') {
      await queueOutletSecondChange(tx, { tokenSecret: config.tokenSecret, baseUrl: config.allowedOrigin }, { id: order.id, orderCode: order.orderCode, customerName: order.customerNameSnapshot, customerWhatsapp: order.customerWhatsappSnapshot }, { outlet: shown.outlet_name ?? 'outlet baru', changeFee: OUTLET_CHANGE_FEE, cancelFee: closedShopFee(2) });
    }
    await writeAudit(tx, { correlationId: requestId, actorId: by.userId, action: eventType, entityType: 'order', entityId: order.id, before: { ...before, total_amount: order.totalAmount }, after: { reason: input.reason, remove: Boolean(input.remove), outlet_name: shown.outlet_name, address: shown.address, region_name: input.region_name ?? (isSetting ? shown.region_name : null), total_amount: after?.totalAmount ?? null } });
    return { order_id: order.id, total_amount: after?.totalAmount ?? order.totalAmount, delivery_fee: after?.deliveryFeeAmount ?? order.deliveryFeeAmount, route: priced.view };
  }

  const CORRECTION_FEE_FREE_AMOUNT = 10_000;
  const CORRECTION_FEE_FREE_PERCENT = 20;
  type CompletedCorrectionInput = { delivery_fee?: number | undefined; rain?: boolean | undefined; round_trip?: boolean | undefined; parking_amount?: number | undefined; reason: string };

  async function applyCompletedCorrection(tx: Transaction, actorUserId: string, order: typeof orders.$inferSelect, input: CompletedCorrectionInput, requestId: string, now: Date) {
        const actor = { user: { id: actorUserId } };
        const pickup = order.pickupSnapshot as { parking_amount?: number; additional?: { parking_amount?: number }[] };
        // Parkir is entered as the order's total; the first place takes what the other places do not.
        const others = (pickup.additional ?? []).reduce((sum, place) => sum + (place.parking_amount ?? 0), 0);
        const parkingByPlace = input.parking_amount === undefined ? undefined : [Math.max(0, input.parking_amount - others), ...(pickup.additional ?? []).map((place) => place.parking_amount ?? 0)];
        await settleOrderCharges(tx, order, requestId, now, { actorId: actor.user.id, keep_window: true, rain: input.rain, round_trip: input.round_trip, parking_by_place: parkingByPlace }, null);
        let [after] = await tx.select().from(orders).where(eq(orders.id, order.id));
        if (input.delivery_fee !== undefined && after) {
          const parking = (after.pricingSnapshot as { inputs?: { parking_amount?: number } } | null)?.inputs?.parking_amount ?? 0;
          const [invoice] = await tx.select().from(invoices).where(eq(invoices.orderId, order.id));
          const promoLine = invoice ? await promoLineOf(tx, invoice.id) : { label: 'Promo', ongkirOnly: false };
          const discounts = discountsWithin(after, { deliveryFee: input.delivery_fee, additionalCharge: after.additionalChargeAmount, parking, products: after.subtotalAmount, promoOngkirOnly: promoLine.ongkirOnly });
          const total = input.delivery_fee + after.additionalChargeAmount + after.subtotalAmount - discounts.promo - discounts.reward;
          const commission = Math.round((input.delivery_fee + after.additionalChargeAmount - parking - companyFeeOf(after)) * Number(after.commissionPercent) / 100);
          if (total < 0) throw new AppError(422, 'VALIDATION_ERROR', 'Total order tidak boleh negatif.', [{ field: 'delivery_fee', code: 'too_small' }]);
          [after] = await tx.update(orders).set({ deliveryFeeAmount: input.delivery_fee, promoDiscountAmount: discounts.promo, rewardDiscountAmount: discounts.reward, totalAmount: total, commissionAmount: commission, updatedAt: now }).where(eq(orders.id, order.id)).returning();
          await keepRedemption(tx, order.id, discounts.reward);
          if (invoice) {
            await tx.update(invoiceItems).set({ amount: input.delivery_fee }).where(and(eq(invoiceItems.invoiceId, invoice.id), eq(invoiceItems.kind, 'DELIVERY_FEE')));
            await tx.update(invoiceItems).set({ amount: discounts.promo }).where(and(eq(invoiceItems.invoiceId, invoice.id), eq(invoiceItems.kind, 'DISCOUNT'), eq(invoiceItems.label, promoLine.label)));
            await tx.update(invoiceItems).set({ amount: discounts.reward }).where(and(eq(invoiceItems.invoiceId, invoice.id), eq(invoiceItems.kind, 'DISCOUNT'), eq(invoiceItems.label, REWARD_LINE)));
            await tx.update(invoices).set({ totalAmount: total, updatedAt: now }).where(eq(invoices.id, invoice.id));
          }
          await tx.update(payments).set({ amount: total, updatedAt: now }).where(and(eq(payments.orderId, order.id), sql`${payments.status} <> 'VERIFIED'`));
        }
        if (!after) throw new AppError(404, 'NOT_FOUND', 'Order tidak ditemukan.');
        const commissionDifference = await postSettlementDifference(tx, order, after, { userId: actor.user.id }, now, 'COMPLETED_CORRECTION', 'koreksi order selesai');
        const totalDifference = after.totalAmount - order.totalAmount;
        const figures = (row: typeof order) => ({ delivery_fee: row.deliveryFeeAmount, additional_charge: row.additionalChargeAmount, total_amount: row.totalAmount, commission_amount: row.commissionAmount });
        await tx.insert(orderEvents).values({ orderId: order.id, eventType: 'order.corrected_completed', fromStatus: order.status, toStatus: order.status, actorType: 'ADMIN', actorId: actor.user.id, source: 'ADMIN', occurredAt: now, metadata: { reason: input.reason, before: figures(order), after: figures(after), total_difference: totalDifference, commission_difference: commissionDifference } });
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'order.corrected_completed', entityType: 'order', entityId: order.id, before: figures(order), after: { ...figures(after), reason: input.reason } });
        if (order.assignedDriverId && totalDifference !== 0) {
          const [target] = await tx.select({ id: users.id, phone: users.whatsappNumber }).from(drivers).innerJoin(users, eq(users.id, drivers.userId)).where(eq(drivers.id, order.assignedDriverId));
          if (target) await notify(tx, { type: 'USER', id: target.id, phone: target.phone }, {
            kind: 'ORDER_CORRECTED', dedupeKey: 'order-corrected:' + order.id + ':' + now.getTime(), whatsappBody: 'Order ' + order.orderCode + ' dikoreksi admin. Total pelanggan berubah dari Rp' + order.totalAmount.toLocaleString('id-ID') + ' menjadi Rp' + after.totalAmount.toLocaleString('id-ID') + '. Selisihnya diselesaikan langsung dengan pelanggan. Buka aplikasi ' + await businessName(tx) + ' untuk konfirmasi.',
            pushTitle: 'Order Dikoreksi Admin', pushBody: 'Order ' + order.orderCode + ' dikoreksi. Konfirmasi selisih dengan pelanggan di aplikasi.', pushUrl: '/#/order/' + order.id, pushTag: 'order-corrected:' + order.id, entityType: 'order', entityId: order.id, ttlHours: 72,
          });
        }
        emit('orders', [keys.order(order.id), keys.driver(order.assignedDriverId ?? ''), keys.staff]);
        return summary(after, null);
  }

  const ownOrder = async (store: Store, orderId: string, driverId: string, lock = false) => {
    const query = store.select().from(orders).where(and(eq(orders.id, orderId), eq(orders.assignedDriverId, driverId), isNull(orders.deletedAt)));
    const [row] = await (lock ? query.for('update') : query);
    if (!row) throw new AppError(404, 'NOT_FOUND', 'Order tidak ditemukan dalam penugasan Anda.');
    return row;
  };

  /** Simpler than requireOwnDriver: a customer session already carries customerId directly from the token, no join needed — ownership never comes from the request either way. */
  async function requireOwnCustomer(principal: Principal, permission: PermissionKey) {
    const actor = await authorize(db, principal.userId, principal.sessionId, permission);
    if (!principal.customerId) throw new AppError(403, 'FORBIDDEN', 'Akun ini bukan pelanggan.');
    return { actor, customerId: principal.customerId };
  }

  /** Marketplace checkout must work for a Guest session too (AGENTS.md §5.2), and a Guest customer has no `users`
   * row or role grant at all — authorize()/requireOwnCustomer would 403 them outright. Any customer session, guest
   * or verified, may act on its own customerId here; no RBAC permission gate applies to placing one's own order. */
  function requireCustomerIdentity(principal: Principal): string {
    if (!principal.customerId) throw new AppError(403, 'FORBIDDEN', 'Sesi pelanggan diperlukan untuk checkout.');
    return principal.customerId;
  }

  /** Gives a waiting order to a driver: by Ops Admin (Tugaskan Driver) or by the driver accepting a dispatch offer. */
  async function assignInTx(tx: Transaction, order: typeof orders.$inferSelect, driverId: string, by: { type: 'ADMIN' | 'DRIVER'; userId: string }, requestId: string) {
    const [driver] = await tx.select().from(drivers).where(eq(drivers.id, driverId)).for('update');
    if (!driver || !isOperationalDriver(driver.status) || driver.verificationStatus !== 'VERIFIED') throw new AppError(422, 'DRIVER_NOT_ACTIVE', 'Driver harus aktif dan terverifikasi untuk ditugaskan.');
    if (driver.bidStatus !== 'ON_BID') throw new AppError(422, 'DRIVER_NOT_ON_BID', 'Driver harus berstatus ON BID untuk ditugaskan order.', { bid_status: driver.bidStatus });
    if (driver.balanceAmount < order.commissionAmount) throw new AppError(422, 'INSUFFICIENT_BALANCE', 'Saldo driver tidak cukup untuk setoran order ini.', { balance: driver.balanceAmount, required: order.commissionAmount });
    const now = new Date();
    const [updated] = await tx.update(orders).set({ assignedDriverId: driver.id, status: 'ASSIGNED', stateVersion: order.stateVersion + 1, updatedAt: now }).where(eq(orders.id, order.id)).returning();
    emit('orders', [keys.driver(driver.id), keys.order(order.id), keys.staff]);
    await tx.insert(orderAssignments).values({ orderId: order.id, driverId: driver.id, mode: by.type === 'ADMIN' ? 'DIRECT_ASSIGN' : 'OFFER_ACCEPTED' });
    await tx.insert(orderEvents).values({ orderId: order.id, eventType: 'order.assigned', fromStatus: 'WAITING_ADMIN', toStatus: 'ASSIGNED', actorType: by.type, actorId: by.userId, source: by.type, occurredAt: now, metadata: { driver_id: driver.id, ...(by.type === 'DRIVER' ? { via: 'dispatch_offer' } : {}) } });
    await writeAudit(tx, { correlationId: requestId, actorId: by.userId, action: 'order.driver_assigned', entityType: 'order', entityId: order.id, before: { assigned_driver_id: null, status: 'WAITING_ADMIN' }, after: { assigned_driver_id: driver.id, status: 'ASSIGNED', ...(by.type === 'DRIVER' ? { via: 'dispatch_offer' } : {}) } });
    await syncDriverState(tx, driver.id);
    const [existingLink] = await tx.select({ id: orderPortalLinks.id }).from(orderPortalLinks).where(eq(orderPortalLinks.orderId, order.id));
    if (!existingLink) await issuePortalLink(tx, order.id);
    await queueDriverAssigned(tx, { tokenSecret: config.tokenSecret, baseUrl: config.allowedOrigin }, { id: order.id, orderCode: order.orderCode, customerName: order.customerNameSnapshot, customerWhatsapp: order.customerWhatsappSnapshot, driverId: driver.id });
    return updated!;
  }

  /** Keranjang multi toko: the driver of the main order takes every other order of the same checkout with it (one driver, several stores). */
  async function assignWithGroup(tx: Transaction, order: typeof orders.$inferSelect, driverId: string, by: { type: 'ADMIN' | 'DRIVER'; userId: string }, requestId: string) {
    const assigned = await assignInTx(tx, order, driverId, by, requestId);
    if (order.checkoutGroupId) {
      const siblings = await tx.select().from(orders).where(and(eq(orders.checkoutGroupId, order.checkoutGroupId), ne(orders.id, order.id), eq(orders.status, 'WAITING_ADMIN'), isNull(orders.assignedDriverId), isNull(orders.deletedAt))).for('update');
      for (const sibling of siblings) await assignInTx(tx, sibling, driverId, by, requestId);
    }
    return assigned;
  }

  type RainPhoto = { uploaded: Awaited<ReturnType<typeof uploadOrderImage>>; photo: string; proof: RainProof };
  /** A driver's rain photo, stored and with its proof (time, place, satellite, AI). Called before the transaction: it waits on the network. */
  async function takeRainPhoto(orderId: string, driverId: string, details: PickupDetails | undefined): Promise<RainPhoto | null> {
    if (!details?.rain_photo) return null;
    const uploaded = await uploadOrderImage(details.rain_photo, 'rain_photo');
    return { uploaded, photo: details.rain_photo, proof: await rain.proof(orderId, driverId, details.rain_photo_info, uploaded.checksum) };
  }

  /**
   * Charge hujan changed by the driver (Cak Ed, 22 and 23 Nov 2026): switching it on OR off needs a live camera photo, kept on the order with the
   * event `order.rain_manual` and its proof. Each such change counts as an anomalous order, so HRD, Ops Admin and Owner get a WhatsApp to check it.
   * Returns the photo's file id, or null when nothing changed.
   */
  async function recordManualRain(tx: Transaction, order: typeof orders.$inferSelect, details: PickupDetails, taken: RainPhoto | null, driver: { id: string; username: string | null; driverCode: string }, actorId: string, requestId: string, now: Date): Promise<string | null> {
    if (details.rain === undefined) return null;
    const current = Boolean(((order.pricingSnapshot as { inputs?: { rain?: boolean } } | null)?.inputs)?.rain);
    if (details.rain === current) return null;
    if (!taken) throw new AppError(422, 'RAIN_PHOTO_REQUIRED', 'Ambil foto kondisi cuaca dari kamera untuk mengubah charge hujan.');
    const assetId = await insertOrderImage(tx, taken.uploaded, order.id, actorId, requestId);
    await tx.insert(orderEvents).values({ orderId: order.id, eventType: 'order.rain_manual', fromStatus: order.status, toStatus: order.status, actorType: 'DRIVER', actorId, source: 'DRIVER', occurredAt: now, metadata: { asset_id: assetId, rain: details.rain, ...taken.proof } });
    await queueAdminNotice(tx, {
      permission: 'orders.correct', template: 'ADMIN_RAIN_ANOMALY', pushTitle: 'Order Anomali: Charge Hujan', pushBody: 'Order ' + order.orderCode + ' charge hujan diubah driver.',
      path: '/order?q=' + encodeURIComponent(order.orderCode), dedupeKey: 'rain-anomaly:' + order.id + ':' + now.getTime(), entityType: 'order', entityId: order.id,
      values: { nama: driver.username ?? driver.driverCode, kode_order: order.orderCode, arah: details.rain ? 'menyalakan' : 'mematikan', identifikasi: rainText(taken.proof.weather, taken.proof.photo_check) },
    });
    return assetId;
  }
  /** After the commit: a photo the AI has not looked at yet is looked at now, without a waiting driver. */
  const checkRainPhoto = (order: { id: string; status: string }, assetId: string | null, taken: RainPhoto | null): void => {
    if (assetId && taken && !taken.proof.photo_check) void rain.checkSaved(order.id, order.status, assetId, taken.photo, taken.uploaded.checksum);
  };
  const phoneOf = (input: { latitude?: number | undefined; longitude?: number | undefined }): RainPhone | null => (input.latitude !== undefined && input.longitude !== undefined ? { latitude: input.latitude, longitude: input.longitude } : null);

  /** Seconds the driver still has to wait before the next progress step of this order (0 = may go on). */
  async function progressWaitSeconds(store: Store, order: typeof orders.$inferSelect, step: string | undefined): Promise<number> {
    // Cak Ed, 22 Nov 2026: the Owner sets the wait per step (Master Data > Jeda Progress Driver); the server default fills the rest.
    // PROGRESS_GAP_SECONDS=0 switches the whole rule off on that server (tests and local runs), whatever is stored.
    if ((config.progressGapSeconds ?? 0) <= 0) return 0;
    // Per service since 23 Nov 2026 (Cak Ed): Food, Send, Shop, Bike, Car each have their own waits.
    const serviceCode = (order.pricingSnapshot as { service?: { code?: string } } | null)?.service?.code ?? null;
    const gaps = await loadProgressGaps(store, config.progressGapSeconds ?? 0, serviceCode);
    const gap = step && step in gaps ? gaps[step as keyof typeof gaps] : 0;
    if (gap <= 0) return 0;
    const [last] = await store.select({ at: orderEvents.occurredAt }).from(orderEvents).where(and(eq(orderEvents.orderId, order.id), eq(orderEvents.eventType, 'order.progress'))).orderBy(desc(orderEvents.occurredAt)).limit(1);
    if (!last) return 0;
    return Math.max(0, Math.ceil(gap - (Date.now() - new Date(last.at).getTime()) / 1000));
  }

  /** The second driver of a Boncengan order rides along, they do not contact anyone: every phone number (customer, sender, recipients) is blanked. */
  const withoutPhones = <T,>(value: T): T => {
    if (value instanceof Date || value === null || typeof value !== 'object') return value;
    if (Array.isArray(value)) return value.map((item) => withoutPhones(item)) as T;
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, key.endsWith('whatsapp') && typeof item === 'string' ? '' : withoutPhones(item)])) as T;
  };

  /** The Validasi Region results hold the driver's position: they are sent as `region_checks` of the order detail to the driver and staff, never with the destination itself. */
  const withoutRegionChecks = (destination: unknown): Record<string, unknown> => { const { region_checks: checks, ...rest } = (destination ?? {}) as Record<string, unknown>; void checks; return rest; };

  /**
   * Panel Order (Cak Ed, 30 Des 2026): who converted the chat is recorded behind the screen from Admin OPS
   * attendance, never typed and never shown in the panel. The shared HP Cak Ed duty session wins (it names the
   * officer by PIN), then the signed-in admin's own check-in, then the only OPS admin checked in. With several
   * checked in and no duty session the order records nobody rather than guessing — the audit log carries the count.
   */
  async function dutyAdmin(tx: Transaction, actorId: string) {
    const today = businessDate();
    const rows = await tx.select({ userId: users.id, name: users.displayName, attendanceId: staffAttendance.id, checkedInAt: staffAttendance.occurredAt })
      .from(staffAttendance).innerJoin(users, eq(users.id, staffAttendance.userId))
      .innerJoin(userRoles, eq(userRoles.userId, users.id)).innerJoin(roles, eq(roles.id, userRoles.roleId))
      .where(and(eq(staffAttendance.businessDate, today), eq(staffAttendance.attendanceType, 'CHECK_IN'), eq(roles.code, 'OPS_ADMIN'),
        eq(userRoles.status, 'ACTIVE'), isNull(userRoles.revokedAt), isNull(userRoles.deletedAt), eq(users.status, 'ACTIVE'), isNull(users.deletedAt),
        sql`not exists (select 1 from staff_attendance o where o.user_id = ${users.id} and o.business_date = ${today} and o.attendance_type = 'CHECK_OUT')`,
        sql`not exists (select 1 from staff_shift_reports r where r.user_id = ${users.id} and r.business_date = ${today})`))
      .orderBy(asc(staffAttendance.occurredAt));
    const onDuty = [...new Map(rows.map((row) => [row.userId, row])).values()];
    const [duty] = await tx.select({ staffUserId: staffDutySessions.staffUserId }).from(staffDutySessions)
      .where(and(eq(staffDutySessions.businessDate, today), isNull(staffDutySessions.endedAt))).orderBy(desc(staffDutySessions.startedAt)).limit(1);
    const picked = onDuty.find((row) => row.userId === duty?.staffUserId) ?? onDuty.find((row) => row.userId === actorId) ?? (onDuty.length === 1 ? onDuty[0] : undefined);
    return picked
      ? { adminId: picked.userId, name: picked.name, attendanceId: picked.attendanceId, checkedInAt: picked.checkedInAt, via: duty?.staffUserId === picked.userId ? 'HP_CAK_ED' : picked.userId === actorId ? 'ABSEN_SENDIRI' : 'SATU_SATUNYA_ABSEN', onDutyCount: onDuty.length }
      : { adminId: null, name: null, attendanceId: null, checkedInAt: null, via: onDuty.length ? 'BANYAK_ABSEN_TANPA_PETUGAS' : 'BELUM_ABSEN', onDutyCount: onDuty.length };
  }

  const summary = (row: typeof orders.$inferSelect, invoice?: { number: string; status: string } | null) => ({
    id: row.id, order_code: row.orderCode, status: row.status, state_version: row.stateVersion, next_progress: nextProgressFor(row) ?? null,
    customer_name: row.customerNameSnapshot, customer_whatsapp: row.customerWhatsappSnapshot,
    pickup: row.pickupSnapshot, destination: withoutRegionChecks(row.destinationSnapshot), item_description: row.itemDescription, notes: row.notes, cash: (row.cashDetail ?? null) as CashDetail | null,
    payment_method: row.paymentMethod, payment_status: row.paymentStatus,
    delivery_fee: money(row.deliveryFeeAmount), additional_charge: row.additionalChargeAmount, promo_discount: row.promoDiscountAmount, reward_discount: row.rewardDiscountAmount, product_subtotal: row.subtotalAmount, total_amount: row.totalAmount, store_payable: storePayable(row),
    commission_percent: Number(row.commissionPercent), commission_amount: row.commissionAmount,
    requested: row.requestedDriverId || row.requestedGender ? { driver_id: row.requestedDriverId, gender: row.requestedGender } : null,
    boncengan: row.boncenganDriverId ? { driver_id: row.boncenganDriverId, main_percent: row.boncenganMainPercent } : null,
    scheduled_pickup_at: row.scheduledPickupAt, assignment_mode: row.assignmentMode, dispatch_state: row.dispatchState, cancellation_reason: row.cancellationReasonCode, cancellation_fee: row.cancellationFeeAmount,
    invoice: invoice ?? null, created_at: row.createdAt, completed_at: row.completedAt, auto_completed: row.autoCompletedAt !== null, cancelled_at: row.cancelledAt,
  });

  return {
    // ---- Form data and quote ---------------------------------------------------------------------
    async formData(principal: Principal) {
      const { driver } = await requireOwnDriver(db, principal, 'orders.create.own');
      const [services, units, regions, reasons, [hours], rawTiers] = await Promise.all([
        db.select({ code: serviceTypes.code, name: serviceTypes.name, service_family: serviceTypes.serviceFamily }).from(serviceTypes).where(and(eq(serviceTypes.status, 'ACTIVE'), isNull(serviceTypes.deletedAt))).orderBy(serviceTypes.sortOrder),
        db.select({ service_family: serviceUnits.serviceFamily, name: serviceUnits.name }).from(serviceUnits).where(and(eq(serviceUnits.status, 'ACTIVE'), isNull(serviceUnits.deletedAt))).orderBy(serviceUnits.serviceFamily, serviceUnits.sortOrder, serviceUnits.name),
        listRegionOptions(db, driver.areaId),
        db.select({ code: cancelReasons.code, label: cancelReasons.label, fee_percent: cancelReasons.feePercent }).from(cancelReasons).where(eq(cancelReasons.status, 'ACTIVE')).orderBy(cancelReasons.sortOrder),
        db.select().from(operatingHours).where(eq(operatingHours.areaId, driver.areaId)),
        loadItemSizeTiers(db),
      ]);
      const context = await loadPricingContext(db, driver.areaId, services[0]?.code ?? 'ED_SEND');
      const sizeTiers = rawTiers.map((tier) => ({ kind: tier.kind, min_value: tier.minValue, max_value: tier.maxValue, amount: tier.amount, ratio_percent: tier.ratioPercent ?? 0 }));
      return {
        item_size_tiers: sizeTiers,
        // Tarik/Setor Tunai is ordered by the customer or Admin, not typed in by a driver.
        services: services.filter((service) => service.code !== CASH_SERVICE_CODE), regions, cancel_reasons: reasons, payment_methods: ['CASH_COD', 'BANK_TRANSFER'], units,
        night_window: hours ? { starts_at: hours.nightStartsAt, ends_at: hours.nightEndsAt } : null,
        charges: Object.values(context.rules.charges).filter((rule) => rule?.active).map((rule) => ({ code: rule!.code, name: rule!.name })),
        can_create: driver.bidStatus === 'ON_BID',
      };
    },

    async regionOptions(principal: Principal) {
      const { driver } = await requireOwnDriver(db, principal, 'orders.create.own');
      return listRegionOptions(db, driver.areaId);
    },
    /** Master-data autofill for the order form: a customer's own name plus their most recently used address/region, keyed by WhatsApp number. */
    async lookupCustomer(principal: Principal, whatsapp: string) {
      await requireOwnDriver(db, principal, 'orders.create.own');
      const normalized = normalizeWhatsapp(whatsapp);
      if (!/^\+[1-9]\d{7,14}$/.test(normalized)) return { known: false as const, name: null, address: null, region_name: null };
      const [customer] = await db.select({ id: customers.id, name: customers.name }).from(customers).where(and(eq(customers.whatsappNumber, normalized), isNull(customers.deletedAt)));
      if (!customer) return { known: false as const, name: null, address: null, region_name: null };
      const [lastOrder] = await db.select({ destination: orders.destinationSnapshot }).from(orders).where(eq(orders.customerId, customer.id)).orderBy(desc(orders.createdAt)).limit(1);
      const destination = (lastOrder?.destination ?? null) as { address?: string; region_name?: string } | null;
      return { known: true as const, name: customer.name, address: destination?.address ?? null, region_name: destination?.region_name ?? null };
    },

    /** Type-ahead for the order form: from 4 digits, customers whose WhatsApp number contains them, with the name and
     * their most recent destination so picking one fills the whole customer section. */
    async searchCustomers(principal: Principal, query: string) {
      await requireOwnDriver(db, principal, 'orders.create.own');
      const needle = phoneSearchDigits(query, 4);
      if (!needle) return [];
      const rows = await db.select({ id: customers.id, name: customers.name, whatsapp: customers.whatsappNumber }).from(customers)
        .where(and(isNull(customers.deletedAt), sql`${customers.whatsappNumber} like ${'%' + needle + '%'}`))
        // Numbers that start with what was typed come first, then the most recently created customers, so a short digit fragment still surfaces the likely match.
        .orderBy(sql`(${customers.whatsappNumber} like ${'+' + needle + '%'}) desc`, desc(customers.createdAt)).limit(5);
      // Batched instead of one "last order" query per matched customer — up to 5 extra round trips per keystroke
      // of this type-ahead (perf audit, 13 Okt 2026). DISTINCT ON picks exactly one (the most recent) order per
      // customer in a single query, same intent as the per-row loop but without the N+1.
      const ids = rows.map((row) => row.id);
      const lastOrders = ids.length
        ? await db.selectDistinctOn([orders.customerId], { customerId: orders.customerId, destination: orders.destinationSnapshot }).from(orders).where(inArray(orders.customerId, ids)).orderBy(orders.customerId, desc(orders.createdAt))
        : [];
      const byCustomer = new Map(lastOrders.map((row) => [row.customerId, row.destination as { address?: string; region_name?: string } | null]));
      return rows.map((row) => {
        const destination = byCustomer.get(row.id) ?? null;
        return { name: row.name, whatsapp: row.whatsapp, address: destination?.address ?? null, region_name: destination?.region_name ?? null };
      });
    },

    async quote(principal: Principal, input: QuoteRequest) {
      const { driver } = await requireOwnDriver(db, principal, 'orders.create.own');
      const context = await loadPricingContext(db, driver.areaId, input.service_code, input.order_unit);
      const sizes = await Promise.all([input.item_check, ...input.extra_destinations.map((place) => place.item_check)].map((check) => itemSizeFor(db, input.service_code, check)));
      const size = sizes[0] ?? null;
      // Several places: jumlah order is the total of all places, mixed services are priced per service, each extra place by its regions.
      const route = input.places.length || input.extra_destinations.length
        ? await placesPricing(db, {
          service_code: input.service_code, tariff_type: input.tariff_type, route: input.route, order_unit: input.order_unit, order_count: input.order_count, item_count: input.item_count, rates: context.rates, rules: context.rules,
          stops: [
            ...(input.places.length ? input.places.map((place, index) => ({ region: place.region_name ?? (index === 0 ? input.origin_region : undefined), extra: index > 0 })) : [{ region: input.origin_region, extra: false }]),
            { region: input.destination_region, extra: false },
            ...input.extra_destinations.map((place) => ({ region: place.region_name, extra: true })),
          ],
          quantities: [...input.places.map((place) => ({ service_code: place.service_code, quantity: place.quantity })), { quantity: input.destination_quantity }, ...input.extra_destinations.map((place) => ({ quantity: place.quantity }))],
        })
        : null;
      const quote = computeQuote({
        ...toQuoteInput(input), ...(route ? { order_count: route.order_count, extra_stops: route.extra_stops, extra_stop_amount: route.extra_stop_amount, base_region: route.base_region ?? undefined, ...(route.parts ? { parts: route.parts } : {}) } : {}),
        ...sizesCharge(sizes), ...serviceWindow(context.hours, new Date()),
      }, context.rates, route?.partTiers ? { ...context.rules, partTiers: route.partTiers } : context.rules);
      const billable = quote.deliveryFee + quote.additionalCharge;
      // Parking is billed but never reduces by the reward, so the reward base leaves it out.
      const rewardBase = billable - quote.parkingAmount;
      let discount = 0;
      if (input.customer_whatsapp) {
        const [customer] = await db.select({ id: customers.id }).from(customers).where(and(eq(customers.whatsappNumber, input.customer_whatsapp), isNull(customers.deletedAt)));
        if (customer) discount = (await pickClaimedReward(db, customer.id, rewardBase, false, input.service_code))?.discount ?? 0;
      }
      const productLines = await priceItems(db, input.items);
      const purchase = input.purchase_amount ?? 0;
      const productTotal = productLines.reduce((sum, line) => sum + line.amount, 0) + purchase;
      const lines = [...quote.lines, ...productLines, ...(purchase > 0 ? [{ kind: 'PRODUCT', code: 'PURCHASE', label: 'Total pembelian', amount: purchase }] : []), ...(discount > 0 ? [rewardLine(discount)] : [])];
      return { delivery_fee: quote.deliveryFee, additional_charge: quote.additionalCharge, product_subtotal: productTotal, reward_discount: discount, total_amount: billable + productTotal - discount, lines, commission_percent: quote.commissionPercent, commission_amount: quote.commissionAmount, item_size: size };
    },

    // ---- Creation -----------------------------------------------------------------------------------
    async create(principal: Principal, input: OrderRequest, requestId: string) {
      const { actor, driver: preflight } = await requireOwnDriver(db, principal, 'orders.create.own');
      const uploadedProof = input.payment_proof ? await uploadOrderImage(input.payment_proof, 'payment_proof') : null;
      // Recipient 0 is the order's own Validasi Barang; Ed Send recipients after it each bring their own.
      const itemChecks = [input.item_check, ...input.extra_destinations.map((place) => place.item_check)];
      const uploadedItemChecks = await Promise.all(itemChecks.map((check) => (check ? uploadOrderImage(check.photo, 'item_check') : null)));
      const created = await db.transaction(async (tx) => {
        const [driver] = await tx.select().from(drivers).where(eq(drivers.id, preflight.id)).for('update');
        if (!driver || !isOperationalDriver(driver.status) || driver.verificationStatus !== 'VERIFIED') throw new AppError(403, 'DRIVER_NOT_ACTIVE', 'Order hanya dapat dibuat oleh driver yang aktif dan terverifikasi.');
        if (driver.bidStatus !== 'ON_BID') throw new AppError(422, 'DRIVER_NOT_ON_BID', 'Aktifkan status ON BID sebelum menambah order.', { bid_status: driver.bidStatus });
        assertGpsOn(driver);
        const { customer: selectedCustomer, snapshot: partiesSnapshot } = resolveDriverOrderParties({ service_code: input.service_code, ...input.parties });

        let outlet: typeof outlets.$inferSelect | undefined;
        if (input.pickup.outlet_id) {
          [outlet] = await tx.select().from(outlets).where(and(eq(outlets.id, input.pickup.outlet_id), eq(outlets.areaId, driver.areaId), eq(outlets.status, 'ACTIVE'), isNull(outlets.deletedAt)));
          if (!outlet) throw new AppError(422, 'OUTLET_NOT_FOUND', 'Outlet tidak ditemukan atau sudah nonaktif.', [{ field: 'pickup.outlet_id', code: 'invalid_enum_value' }]);
          // An outlet not classified yet takes the service of the first order that uses it (Cak Ed, 7 Des 2026); Admin can correct it in Daftar Outlet.
          const learned = input.service_code === 'ED_FOOD' ? 'FOOD' : input.service_code === 'ED_SHOP' ? 'SHOP' : null;
          if (learned && !outlet.serviceFamily) await tx.update(outlets).set({ serviceFamily: learned, updatedAt: new Date() }).where(eq(outlets.id, outlet.id));
        }
        const pickupAddress = input.pickup.outlet_pending ? OUTLET_PENDING_ADDRESS : input.pickup.address ?? outlet?.address ?? '';
        const pickupRegion = input.pickup.region_name ?? outlet?.regionName ?? undefined;
        if (input.tariff_type === 'NO_LAMKOT' && !pickupRegion) throw new AppError(400, 'VALIDATION_ERROR', 'Region asal wajib untuk tarif NO LAMKOT.', [{ field: 'pickup.region_name', code: 'too_small' }]);
        const productLines = await priceItems(tx, input.items);
        // Each extra place on the route is one EXTRA_STOP charge (Rp4.000 by default); the legacy manual counter only
        // applies to a client that still sends no extra_pickups (e.g. an order queued offline before this change).
        const extraStops = input.extra_pickups.length > 0 ? input.extra_pickups.length : input.extra_stops;
        const extraOutletIds = input.extra_pickups.map((stop) => stop.outlet_id).filter((value): value is string => Boolean(value));
        if (extraOutletIds.length) {
          const found = await tx.select({ id: outlets.id }).from(outlets).where(and(inArray(outlets.id, extraOutletIds), eq(outlets.areaId, driver.areaId), eq(outlets.status, 'ACTIVE'), isNull(outlets.deletedAt)));
          if (found.length !== new Set(extraOutletIds).size) throw new AppError(422, 'OUTLET_NOT_FOUND', 'Sebagian outlet tidak ditemukan atau sudah nonaktif.', [{ field: 'extra_pickups', code: 'invalid_enum_value' }]);
        }
        // A place can be a different service than the order's own only for Food and Shop (Owner, 21 Okt 2026); the ongkir stays one.
        if (![input.pickup.service_code, ...input.extra_pickups.map((stop) => stop.service_code)].every((code) => placeServiceAllowed(input.service_code, code))) throw new AppError(422, 'VALIDATION_ERROR', 'Layanan berbeda per tempat hanya untuk Ed Food, Ed Shop, dan Ed Send.', [{ field: 'extra_pickups', code: 'invalid_enum_value' }]);
        const purchases = [
          { name: input.pickup.outlet_name ?? outlet?.name ?? pickupAddress, amount: input.pickup.purchase_amount ?? 0, service_code: input.pickup.service_code ?? null, quantity: input.pickup.quantity || 1 },
          ...input.extra_pickups.map((stop) => ({ name: stop.outlet_name ?? stop.address, amount: stop.purchase_amount ?? 0, service_code: stop.service_code ?? null, quantity: stop.quantity || 1 })),
        ].filter((row) => row.amount > 0);
        const purchaseSubtotal = purchases.reduce((sum, row) => sum + row.amount, 0);
        const productSubtotal = productLines.reduce((sum, line) => sum + line.amount, 0) + purchaseSubtotal;
        const sizes = await Promise.all(itemChecks.map((check) => itemSizeFor(tx, input.service_code, check)));
        const size = sizes[0] ?? null;
        const context = await loadPricingContext(tx, driver.areaId, input.service_code, input.order_unit);
        // Several places: jumlah order is the total of all places, mixed services are priced per service, each extra place by its regions (Owner, 22 Okt 2026).
        const route = await placesPricing(tx, {
          service_code: input.service_code, tariff_type: input.tariff_type, route: input.route, order_unit: input.order_unit, order_count: input.order_count, item_count: input.item_count, rates: context.rates, rules: context.rules,
          stops: [{ region: pickupRegion, extra: false }, ...input.extra_pickups.map((stop) => ({ region: stop.region_name, extra: true })), { region: input.destination.region_name, extra: false }, ...input.extra_destinations.map((place) => ({ region: place.region_name, extra: true }))],
          quantities: [{ service_code: input.pickup.service_code, quantity: input.pickup.quantity }, ...input.extra_pickups.map((stop) => ({ service_code: stop.service_code, quantity: stop.quantity })), { quantity: input.destination.quantity }, ...input.extra_destinations.map((place) => ({ quantity: place.quantity }))],
        });
        const totalExtraStops = extraStops + input.extra_destinations.length + (route.main_stop_amount !== undefined ? 1 : 0);
        const pickupStopAmounts = route.stop_amounts.slice(0, input.extra_pickups.length);
        const destinationStopAmounts = route.stop_amounts.slice(input.extra_pickups.length);
        const quote = computeQuote({
          // Charge hujan is switched on in the order detail, with the satellite reading or a photo; the form cannot skip that.
          ...toQuoteInput({ ...input, rain: false, order_count: route.order_count, extra_stops: totalExtraStops, destination_region: input.destination.region_name }, pickupRegion),
          ...(input.extra_pickups.length > 0 || input.extra_destinations.length > 0 ? { extra_stop_amount: route.extra_stop_amount, base_region: route.base_region ?? undefined } : {}), ...(route.parts ? { parts: route.parts } : {}),
          ...sizesCharge(sizes), ...serviceWindow(context.hours, new Date()),
        }, context.rates, route.partTiers ? { ...context.rules, partTiers: route.partTiers } : context.rules);
        // Prepaid saldo: the order's commission must be covered before it exists, so completing it can never push the driver below zero.
        if (driver.balanceAmount < quote.commissionAmount) throw new AppError(422, 'INSUFFICIENT_BALANCE', 'Saldo tidak cukup untuk setoran order ini. Top-up saldo terlebih dahulu.', { balance: driver.balanceAmount, required: quote.commissionAmount });
        let [customer] = await tx.select().from(customers).where(and(eq(customers.whatsappNumber, selectedCustomer.whatsapp), isNull(customers.deletedAt)));
        if (!customer) {
          [customer] = await tx.insert(customers).values({ whatsappNumber: selectedCustomer.whatsapp, name: selectedCustomer.name }).returning();
          await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'customer.created', entityType: 'customer', entityId: customer!.id, after: { source: 'DRIVER_SELF_INPUT' } });
        } else if (customer.name !== selectedCustomer.name) {
          // The name typed on the latest order becomes the master name for the next order (Owner, 6 Okt 2026).
          const before = { name: customer.name };
          [customer] = await tx.update(customers).set({ name: selectedCustomer.name }).where(eq(customers.id, customer.id)).returning();
          await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'customer.updated', entityType: 'customer', entityId: customer!.id, before, after: { name: selectedCustomer.name, source: 'DRIVER_SELF_INPUT' } });
        }

        // A claimed free-shipping reward is spent by the customer's next order, never beyond ongkir plus charges.
        await expireDue(tx, customer!.id);
        const applied = await pickClaimedReward(tx, customer!.id, quote.deliveryFee + quote.additionalCharge - quote.parkingAmount, true, input.service_code);
        const rewardDiscount = applied?.discount ?? 0;
        const totalAmount = quote.deliveryFee + quote.additionalCharge + productSubtotal - rewardDiscount;

        const orderCode = await nextCode(tx, 'CED');
        const [service] = await tx.select({ id: serviceTypes.id }).from(serviceTypes).where(eq(serviceTypes.code, input.service_code));
        const [order] = await tx.insert(orders).values({
          orderCode, serviceTypeId: service!.id, customerId: customer!.id, areaId: driver.areaId, source: 'DRIVER_SELF_INPUT', status: 'ASSIGNED', paymentMethod: input.payment_method, paymentStatus: input.payment_method === 'BANK_TRANSFER' ? 'SUBMITTED' : 'PENDING',
          assignedDriverId: driver.id, customerNameSnapshot: selectedCustomer.name, customerWhatsappSnapshot: selectedCustomer.whatsapp, partiesSnapshot,
          pickupSnapshot: { ...(input.pickup.service_code ? { service_code: input.pickup.service_code } : {}), address: pickupAddress, region_name: pickupRegion ?? null, ...(input.pickup.outlet_pending ? { outlet_pending: true, search_region: pickupRegion ?? null } : {}), notes: input.pickup.notes ?? null, ...(input.pickup.outlet_name || outlet ? { outlet_name: input.pickup.outlet_name ?? outlet?.name } : {}), ...(input.pickup.purchase_amount ? { purchase_amount: input.pickup.purchase_amount } : {}), ...(input.pickup.quantity ? { quantity: input.pickup.quantity } : {}),
            ...(input.extra_pickups.length ? { additional: input.extra_pickups.map((stop, index) => ({ service_code: stop.service_code ?? null, outlet_id: stop.outlet_id ?? null, outlet_name: stop.outlet_name ?? null, address: stop.address, region_name: stop.region_name ?? null, purchase_amount: stop.purchase_amount ?? 0, quantity: stop.quantity ?? 0, stop_amount: pickupStopAmounts[index] ?? 0 })) } : {}), ...(outlet ? { outlet_id: outlet.id, outlet_name: outlet.name, latitude: outlet.latitude === null ? null : Number(outlet.latitude), longitude: outlet.longitude === null ? null : Number(outlet.longitude) } : {}) },
          destinationSnapshot: { address: input.destination.address, region_name: input.destination.region_name, notes: input.destination.notes ?? null, ...(input.destination.quantity ? { quantity: input.destination.quantity } : {}),
            ...(input.extra_destinations.length ? { additional: input.extra_destinations.map((place, index) => ({ address: place.address, region_name: place.region_name, recipient_name: place.recipient_name ?? null, recipient_whatsapp: place.recipient_whatsapp ?? null, quantity: place.quantity ?? 0, stop_amount: destinationStopAmounts[index] ?? 0 })) } : {}) },
          itemDescription: input.item_description ?? ((input.service_code === 'ED_BIKE' || input.service_code === 'ED_CAR') && input.order_count ? input.order_count + ' penumpang' : null), notes: input.notes ?? null, deliveryFeeAmount: quote.deliveryFee, additionalChargeAmount: quote.additionalCharge, subtotalAmount: productSubtotal, rewardDiscountAmount: rewardDiscount, totalAmount,
          commissionPercent: String(quote.commissionPercent), commissionAmount: quote.commissionAmount,
          pricingSnapshot: { ...quote.snapshot, order_unit: input.order_unit, extra_places: totalExtraStops, ...(size ? { item_size: size } : {}) },
        }).returning();

        const proof = uploadedProof ? await insertOrderImage(tx, uploadedProof, order!.id, actor.user.id, requestId) : null;
        await tx.insert(payments).values({ orderId: order!.id, method: input.payment_method, status: input.payment_method === 'BANK_TRANSFER' ? 'SUBMITTED' : 'PENDING', amount: totalAmount, proofAssetId: proof, claimStatus: input.payment_method === 'BANK_TRANSFER' ? 'NOT_CLAIMED' : 'NOT_APPLICABLE' });
        // Two or more NO LAMKOT regions on the route: Ops Admin checks the driver's Rute (Owner, 2 Nov 2026).
        if ((input.extra_pickups.length || input.extra_destinations.length)) await queueRouteCheck(tx, order!, (await routePlanOf(tx, order!)).view, actor.user.displayName, 'route-check:' + order!.id);

        const invoiceNumber = await nextCode(tx, 'INV');
        const [invoice] = await tx.insert(invoices).values({ orderId: order!.id, invoiceNumber, totalAmount }).returning();
        if (productLines.length) await tx.insert(orderItems).values(productLines.map((line) => ({ orderId: order!.id, productId: line.product.id, nameSnapshot: line.product.name, productType: line.product.productType, quantity: line.quantity, unitPrice: line.product.price, subtotal: line.amount })));
        if (purchases.length) await tx.insert(orderItems).values(purchases.map((row) => ({ orderId: order!.id, productId: null, nameSnapshot: row.name, productType: 'PURCHASE', quantity: row.quantity, serviceCode: row.service_code, unitPrice: Math.round(row.amount / row.quantity), subtotal: row.amount })));
        for (const [recipientIndex, check] of itemChecks.entries()) {
          const checkSize = sizes[recipientIndex];
          if (!check || !checkSize) continue;
          const photoAssetId = await insertOrderImage(tx, uploadedItemChecks[recipientIndex]!, order!.id, actor.user.id);
          await tx.insert(orderItemChecks).values({ orderId: order!.id, recipientIndex, photoAssetId, sizeClass: check.size_class, lengthCm: String(check.length_cm), widthCm: String(check.width_cm), heightCm: String(check.height_cm), weightKg: String(check.weight_kg), volumetricKg: String(checkSize.volumetric_kg), dimensionCharge: checkSize.dimension_charge, weightCharge: checkSize.weight_charge, chargeAmount: checkSize.charge, ratioPercent: String(checkSize.ratio_percent) });
        }
        const invoiceLines = [...quote.lines, ...productLines.map(({ kind, code, label, amount }) => ({ kind, code, label, amount })), ...purchases.map((row) => ({ kind: 'PRODUCT' as const, code: 'PURCHASE', label: 'Pembelian: ' + row.name, amount: row.amount })), ...(rewardDiscount > 0 ? [rewardLine(rewardDiscount)] : [])];
        await tx.insert(invoiceItems).values(invoiceLines.map((line, index) => ({ invoiceId: invoice!.id, kind: line.kind, label: line.label, amount: line.amount, sortOrder: index })));
        if (applied && rewardDiscount > 0) await redeemReward(tx, applied.reward, customer!.id, order!.id, rewardDiscount, requestId, actor.user.id);
        // Order campuran (Cak Ed, 22 Nov 2026): a LAMKOT order with an added NO LAMKOT place is priced by the route plan at once, so the
        // NO LAMKOT region is the ongkir utama and the LAMKOT destination a Rp4.000 place from the start.
        const { order: createdOrder, lines: repricedLines } = input.extra_pickups.length || input.extra_destinations.length
          ? await applyPlannedPlaces(tx, order!, invoice!.id, requestId, actor.user.id) : { order: order!, lines: null };
        const createdLines: { kind: string; code: string; label: string; amount: number }[] = repricedLines ?? invoiceLines;

        await tx.insert(orderAssignments).values({ orderId: order!.id, driverId: driver.id, mode: 'SELF_INPUT' });
        await tx.insert(orderEvents).values({ orderId: order!.id, eventType: 'order.created', fromStatus: null, toStatus: 'ASSIGNED', actorType: 'DRIVER', actorId: actor.user.id, source: 'DRIVER_SELF_INPUT', metadata: { order_code: orderCode } });
        const link = await issuePortalLink(tx, order!.id);
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'order.created', entityType: 'order', entityId: order!.id, after: { order_code: orderCode, status: 'ASSIGNED', total_amount: totalAmount, delivery_fee: quote.deliveryFee } });
        await syncDriverState(tx, driver.id);
        await queueDriverAssigned(tx, { tokenSecret: config.tokenSecret, baseUrl: config.allowedOrigin }, { id: order!.id, orderCode, customerName: order!.customerNameSnapshot, customerWhatsapp: order!.customerWhatsappSnapshot, driverId: driver.id });
        return { ...summary(createdOrder, { number: invoiceNumber, status: 'DRAFT' }), lines: createdLines, portal_url: '/portal/' + link.token, portal_link: portalLink(link.token), portal_message: await portalMessage(tx, order!, link.token), portal_expires_at: link.expiresAt };
      });
      void rain.identify(created.id, preflight.id, 'CREATED');
      return created;
    },

    // ---- Marketplace (Customer checkout) -------------------------------------------------------------
    /** Public, like Marketplace discovery: a price preview needs no identity (it never touches customerId), so a
     * first-time Guest can see the ongkir estimate before ever creating a session — only createMarketplaceOrder does. */
    async marketplaceQuote(input: MarketplaceQuoteRequest) {
      const { branch, merchant } = await loadMarketplaceBranch(db, input.merchant_branch_id);
      const productLines = await priceMerchantItems(db, branch.id, input.items);
      const productSubtotal = productLines.reduce((sum, line) => sum + line.amount, 0);
      const quote = await marketplaceComputeQuote(db, merchant.areaId, merchant.merchantType, input.destination_region, branchOrigin(branch));
      const best = await findBestPromo(db, branch.id, productLines, quote.deliveryFee);
      const promoDiscount = best?.discount ?? 0;
      const lines = [...quote.lines, ...productLines, ...(promoDiscount > 0 ? [{ kind: 'DISCOUNT' as const, code: 'PROMO', label: promoLineLabel(best!.promo), amount: promoDiscount }] : [])];
      return { delivery_fee: quote.deliveryFee, additional_charge: quote.additionalCharge, product_subtotal: productSubtotal, promo_discount: promoDiscount, promo_name: best?.promo.name ?? null, total_amount: quote.deliveryFee + quote.additionalCharge + productSubtotal - promoDiscount, lines,
        // The regions the ongkir was priced from, so the customer and Admin can see that the outlet's region is the origin.
        basis: { origin: (quote.snapshot.rates as { origin?: { region: string; tariff_type: string } | null }).origin ?? null, destination: (quote.snapshot.rates as { destination?: { region: string; tariff_type: string } | null }).destination ?? null } };
    },

    /** Drivers ON BID the customer can pick for this order, free ones first; a driver still on the road comes with the minutes to wait. Public like the quote: it needs no identity and shows only nicknames. */
    async marketplaceDrivers(input: MarketplaceDriversRequest) {
      let areaId: string;
      let commissionAmount: number;
      if (input.merchant_branch_id) {
        const { branch, merchant } = await loadMarketplaceBranch(db, input.merchant_branch_id);
        areaId = merchant.areaId;
        commissionAmount = (await marketplaceComputeQuote(db, areaId, merchant.merchantType, input.destination_region, branchOrigin(branch))).commissionAmount;
      } else {
        areaId = (await loadServiceArea(db)).id;
        commissionAmount = (await serviceComputeQuote(db, areaId, input.service_code!, input.destination_region)).commissionAmount;
      }
      // The list is public and each build reads 60 days of orders, so one build per area, region and gender is shared for 20 seconds (audit 15 Nov, S6).
      const key = [areaId, commissionAmount, regionKey(input.destination_region), input.gender ?? ''].join('|');
      return requestableDriversCache.getOrLoad(key, db, () => listRequestableDrivers(db, { areaId, commissionAmount, gender: input.gender }));
    },

    /** Price preview of a cart with one or more stores (Cak Ed, 7 Des 2026). Public like the single-store quote. The answer shows each place's charge by name only. */
    async marketplaceCartQuote(input: MarketplaceCartQuoteRequest) {
      const { entries, mainQuote } = await priceCart(db, input.stores, input.destination_region);
      const stores = entries.map((entry) => ({
        merchant_branch_id: entry.branch.id, merchant_name: entry.merchant.name, branch_name: entry.branch.name, region: entry.branch.regionName,
        product_subtotal: entry.productSubtotal, delivery_fee: entry.deliveryFee, additional_charge: entry.additionalCharge, promo_discount: entry.promoDiscount, promo_name: entry.best?.promo.name ?? null,
        total_amount: entry.deliveryFee + entry.additionalCharge + entry.productSubtotal - entry.promoDiscount,
        ongkir: entry.lines.map((line) => ({ label: line.label, amount: line.amount })),
      }));
      const sum = (pick: (row: (typeof stores)[number]) => number) => stores.reduce((total, row) => total + pick(row), 0);
      return {
        stores, places: stores.length,
        delivery_fee: sum((row) => row.delivery_fee), additional_charge: sum((row) => row.additional_charge), product_subtotal: sum((row) => row.product_subtotal), promo_discount: sum((row) => row.promo_discount),
        total_amount: sum((row) => row.total_amount),
        ongkir: stores.flatMap((row) => row.ongkir),
        // The regions the first store's ongkir was priced from, so the customer sees that the outlet's region is the origin.
        basis: { origin: (mainQuote.snapshot.rates as { origin?: { region: string; tariff_type: string } | null }).origin ?? null, destination: (mainQuote.snapshot.rates as { destination?: { region: string; tariff_type: string } | null }).destination ?? null },
      };
    },

    /** Checkout of a multi-store cart: one order per store in one transaction. Order 0 is the main order and the only one offered to drivers; its driver takes the others too (assignWithGroup). */
    async createMarketplaceCartOrder(principal: Principal, input: MarketplaceCartOrderRequest, requestId: string) {
      const customerId = requireCustomerIdentity(principal);
      const uploadedProof = input.payment_proof ? await uploadOrderImage(input.payment_proof, 'payment_proof') : null;
      return db.transaction(async (tx) => {
        const { entries } = await priceCart(tx, input.stores, input.destination.region_name);
        for (const entry of entries) {
          if (isClosedDay(entry.branch.closedDays)) throw new AppError(422, 'BRANCH_CLOSED', entry.merchant.name + ' libur hari ini.', { merchant_branch_id: entry.branch.id, closed_today: true });
          const [opensAt, closesAt] = await effectiveHours(tx, entry.branch);
          if (!isWithinHours(opensAt, closesAt)) throw new AppError(422, 'BRANCH_CLOSED', entry.merchant.name + ' sedang di luar jam operasional.', { opens_at: opensAt, closes_at: closesAt, merchant_branch_id: entry.branch.id });
        }
        const [customer] = await tx.select().from(customers).where(and(eq(customers.id, customerId), isNull(customers.deletedAt)));
        if (!customer) throw new AppError(404, 'NOT_FOUND', 'Data pelanggan tidak ditemukan.');
        const main = entries[0]!;
        const requested = await resolveDriverRequest(tx, main.merchant.areaId, main.commissionAmount, input.requested_driver_id, input.requested_gender, customer.whatsappNumber);
        // The free-shipping reward is spent once, on the main order, never beyond what its ongkir the Merchant promo has not covered.
        await expireDue(tx, customer.id);
        const rewardCap = Math.max(0, main.deliveryFee + main.additionalCharge - main.promoDiscount);
        const appliedReward = rewardCap > 0 ? await pickClaimedReward(tx, customer.id, rewardCap, true, marketplaceServiceCode(main.merchant.merchantType)) : null;
        const merchantFeeAmount = await loadActiveMerchantFee(tx);
        const groupId = entries.length > 1 ? randomUUID() : null;
        const created: ({ id: string; order_code: string; total_amount: number; delivery_fee: number; promo_discount: number; merchant_name: string; portal_url: string } & Record<string, unknown>)[] = [];
        let proof: string | null = null;
        for (const [index, entry] of entries.entries()) {
          const rewardDiscount = index === 0 ? appliedReward?.discount ?? 0 : 0;
          const totalAmount = entry.deliveryFee + entry.additionalCharge + entry.productSubtotal - entry.promoDiscount - rewardDiscount;
          const orderCode = await nextCode(tx, 'CED');
          const [service] = await tx.select({ id: serviceTypes.id }).from(serviceTypes).where(eq(serviceTypes.code, marketplaceServiceCode(entry.merchant.merchantType)));
          const [order] = await tx.insert(orders).values({
            orderCode, serviceTypeId: service!.id, customerId, areaId: entry.merchant.areaId, source: 'CUSTOMER_PORTAL', status: 'WAITING_ADMIN', paymentMethod: input.payment_method, paymentStatus: input.payment_method === 'BANK_TRANSFER' ? 'SUBMITTED' : 'PENDING',
            merchantBranchId: entry.branch.id, merchantPrepStatus: 'NEW', merchantFeeAmount, requestedDriverId: index === 0 ? requested.driverId : null, requestedGender: index === 0 ? requested.gender : null,
            checkoutGroupId: groupId, checkoutSeq: groupId ? index : null,
            customerNameSnapshot: customer.name, customerWhatsappSnapshot: customer.whatsappNumber,
            pickupSnapshot: { address: entry.branch.address, region_name: entry.branch.regionName, merchant_branch_id: entry.branch.id, merchant_name: entry.merchant.name,
              ...(entry.merchant.merchantType === 'SHOP' && entry.productLines.some((line) => line.product.lengthCm || line.product.weightGram) ? (() => { const goods = entry.productLines.map((line) => ({ name: line.product.name, quantity: line.quantity, length_cm: line.product.lengthCm, width_cm: line.product.widthCm, height_cm: line.product.heightCm, weight_gram: line.product.weightGram })); return { goods_size: goods, goods_total: combineGoodsSizes(goods) }; })() : {}) },
            destinationSnapshot: { address: input.destination.address, region_name: input.destination.region_name, notes: input.destination.notes ?? null },
            notes: input.notes ?? null, deliveryFeeAmount: entry.deliveryFee, additionalChargeAmount: entry.additionalCharge, subtotalAmount: entry.productSubtotal, promoDiscountAmount: entry.promoDiscount, rewardDiscountAmount: rewardDiscount, totalAmount,
            commissionPercent: String(entry.commissionPercent), commissionAmount: entry.commissionAmount,
            pricingSnapshot: { ...entry.snapshot, promo: entry.best ? { id: entry.best.promo.id, name: entry.best.promo.name, discount: entry.promoDiscount } : null, ...(groupId ? { cart: { group_id: groupId, seq: index, stores: entries.length } } : {}) },
          }).returning();
          // One transfer proof covers the whole cart: it is stored once, on the main order, and every order's payment points to it.
          if (uploadedProof && !proof) proof = await insertOrderImage(tx, uploadedProof, order!.id, principal.userId, requestId);
          await tx.insert(payments).values({ orderId: order!.id, method: input.payment_method, status: input.payment_method === 'BANK_TRANSFER' ? 'SUBMITTED' : 'PENDING', amount: totalAmount, proofAssetId: proof, claimStatus: input.payment_method === 'BANK_TRANSFER' ? 'NOT_CLAIMED' : 'NOT_APPLICABLE' });
          const invoiceNumber = await nextCode(tx, 'INV');
          const [invoice] = await tx.insert(invoices).values({ orderId: order!.id, invoiceNumber, totalAmount }).returning();
          await tx.insert(orderItems).values(entry.productLines.map((line) => ({ orderId: order!.id, productId: null, nameSnapshot: line.label.replace(/ × \d+$/, ''), productName: line.product.name, requests: line.requests, note: line.note, productType: 'MERCHANT_PRODUCT', quantity: line.quantity, unitPrice: line.unitPrice, subtotal: line.amount })));
          const invoiceLines = [...entry.lines, ...entry.productLines.map(({ kind, code, label, amount }) => ({ kind, code, label, amount })), ...(entry.promoDiscount > 0 ? [{ kind: 'DISCOUNT' as const, code: 'PROMO', label: promoLineLabel(entry.best!.promo), amount: entry.promoDiscount }] : []), ...(rewardDiscount > 0 ? [rewardLine(rewardDiscount)] : [])];
          await tx.insert(invoiceItems).values(invoiceLines.map((line, lineIndex) => ({ invoiceId: invoice!.id, kind: line.kind, label: line.label, amount: line.amount, sortOrder: lineIndex })));
          if (index === 0 && appliedReward && rewardDiscount > 0) await redeemReward(tx, appliedReward.reward, customer.id, order!.id, rewardDiscount, requestId, null);
          await tx.insert(orderEvents).values({ orderId: order!.id, eventType: 'order.created', fromStatus: null, toStatus: 'WAITING_ADMIN', actorType: 'CUSTOMER', actorId: null, source: 'CUSTOMER_PORTAL', metadata: { order_code: orderCode, merchant_branch_id: entry.branch.id, ...(groupId ? { checkout_group_id: groupId, checkout_seq: index } : {}) } });
          const link = await issuePortalLink(tx, order!.id);
          // Only the main order is offered; its driver takes the others with it.
          let requestOffer: 'SENT' | 'FALLBACK' | null = null;
          if (index === 0) {
            await startDispatch(tx, order!);
            requestOffer = requested.driverId ? (await hasLiveOffer(tx, order!.id) ? 'SENT' : 'FALLBACK') : null;
          }
          await writeAudit(tx, { correlationId: requestId, actorId: null, action: 'order.created', entityType: 'order', entityId: order!.id, after: { order_code: orderCode, status: 'WAITING_ADMIN', total_amount: totalAmount, source: 'CUSTOMER_PORTAL', ...(groupId ? { checkout_group_id: groupId, checkout_seq: index } : {}), ...(index === 0 && (requested.driverId || requested.gender) ? { requested_driver_id: requested.driverId, requested_gender: requested.gender, request_offer: requestOffer } : {}) } });
          created.push({ ...summary(order!, { number: invoiceNumber, status: 'DRAFT' }), lines: invoiceLines, portal_url: '/portal/' + link.token, portal_link: portalLink(link.token), portal_expires_at: link.expiresAt, request_offer: requestOffer, merchant_name: entry.merchant.name });
        }
        const sumOf = (pick: (row: (typeof created)[number]) => number): number => created.reduce((total, row) => total + pick(row), 0);
        return { ...created[0]!, group: { total_amount: sumOf((row) => row.total_amount), delivery_fee: sumOf((row) => row.delivery_fee), promo_discount: sumOf((row) => row.promo_discount) }, orders: created.map((row) => ({ id: row.id, order_code: row.order_code, merchant_name: row.merchant_name, total_amount: row.total_amount, portal_url: row.portal_url })) };
      });
    },

    /** Customer portal orders start at WAITING_ADMIN (AGENTS.md §5.2) — no driver yet; an Admin assigns one
     * manually afterwards (see adminAssignDriver). Works for a Guest session exactly like a verified one. */
    async createMarketplaceOrder(principal: Principal, input: MarketplaceOrderRequest, requestId: string) {
      const customerId = requireCustomerIdentity(principal);
      const uploadedProof = input.payment_proof ? await uploadOrderImage(input.payment_proof, 'payment_proof') : null;
      return db.transaction(async (tx) => {
        const { branch, merchant } = await loadMarketplaceBranch(tx, input.merchant_branch_id);
        // The manual OPEN/CLOSED toggle (checked inside loadMarketplaceBranch) is for holidays/unplanned closures;
        // a scheduled window is independent of it and only blocks the final commit, never browsing or the quote.
        if (isClosedDay(branch.closedDays)) throw new AppError(422, 'BRANCH_CLOSED', 'Cabang ini libur hari ini.', { closed_today: true });
        const [opensAt, closesAt] = await effectiveHours(tx, branch);
        if (!isWithinHours(opensAt, closesAt)) throw new AppError(422, 'BRANCH_CLOSED', 'Cabang ini sedang di luar jam operasional.', { opens_at: opensAt, closes_at: closesAt });
        const productLines = await priceMerchantItems(tx, branch.id, input.items);
        const productSubtotal = productLines.reduce((sum, line) => sum + line.amount, 0);
        const quote = await marketplaceComputeQuote(tx, merchant.areaId, merchant.merchantType, input.destination.region_name, branchOrigin(branch));
        const best = await findBestPromo(tx, branch.id, productLines, quote.deliveryFee);
        const promoDiscount = best?.discount ?? 0;
        const [customer] = await tx.select().from(customers).where(and(eq(customers.id, customerId), isNull(customers.deletedAt)));
        if (!customer) throw new AppError(404, 'NOT_FOUND', 'Data pelanggan tidak ditemukan.');
        const requested = await resolveDriverRequest(tx, merchant.areaId, quote.commissionAmount, input.requested_driver_id, input.requested_gender, customer.whatsappNumber);
        // Owner decision, 4 Okt 2026: the "10 orders in 90 days" free-shipping reward now also applies to Marketplace
        // checkout (previously Driver self-input only). Capped by whatever ongkir the Merchant promo hasn't already
        // covered, so the two discounts can never together exceed the actual ongkir amount.
        await expireDue(tx, customer.id);
        const rewardCap = Math.max(0, quote.deliveryFee + quote.additionalCharge - promoDiscount);
        const appliedReward = rewardCap > 0 ? await pickClaimedReward(tx, customer.id, rewardCap, true, marketplaceServiceCode(merchant.merchantType)) : null;
        const rewardDiscount = appliedReward?.discount ?? 0;
        const totalAmount = quote.deliveryFee + quote.additionalCharge + productSubtotal - promoDiscount - rewardDiscount;
        // Snapshotted now so a later rate change never rewrites what this order already recorded (same reasoning as
        // commissionPercent above) — deducted from the Merchant's own take, never added to totalAmount below.
        const merchantFeeAmount = await loadActiveMerchantFee(tx);

        const orderCode = await nextCode(tx, 'CED');
        const [service] = await tx.select({ id: serviceTypes.id }).from(serviceTypes).where(eq(serviceTypes.code, marketplaceServiceCode(merchant.merchantType)));
        const [order] = await tx.insert(orders).values({
          orderCode, serviceTypeId: service!.id, customerId, areaId: merchant.areaId, source: 'CUSTOMER_PORTAL', status: 'WAITING_ADMIN', paymentMethod: input.payment_method, paymentStatus: input.payment_method === 'BANK_TRANSFER' ? 'SUBMITTED' : 'PENDING',
          merchantBranchId: branch.id, merchantPrepStatus: 'NEW', merchantFeeAmount, requestedDriverId: requested.driverId, requestedGender: requested.gender,
          customerNameSnapshot: customer.name, customerWhatsappSnapshot: customer.whatsappNumber,
          pickupSnapshot: { address: branch.address, region_name: branch.regionName, merchant_branch_id: branch.id, merchant_name: merchant.name,
            // Ukuran dan berat dari Merchant (Shop): Driver tinggal ambil dan antar, tanpa Validasi Barang (Cak Ed, 1 Des 2026).
            ...(merchant.merchantType === 'SHOP' && productLines.some((line) => line.product.lengthCm || line.product.weightGram) ? (() => { const goods = productLines.map((line) => ({ name: line.product.name, quantity: line.quantity, length_cm: line.product.lengthCm, width_cm: line.product.widthCm, height_cm: line.product.heightCm, weight_gram: line.product.weightGram })); return { goods_size: goods, goods_total: combineGoodsSizes(goods) }; })() : {}) },
          destinationSnapshot: { address: input.destination.address, region_name: input.destination.region_name, notes: input.destination.notes ?? null },
          notes: input.notes ?? null, deliveryFeeAmount: quote.deliveryFee, additionalChargeAmount: quote.additionalCharge, subtotalAmount: productSubtotal, promoDiscountAmount: promoDiscount, rewardDiscountAmount: rewardDiscount, totalAmount,
          commissionPercent: String(quote.commissionPercent), commissionAmount: quote.commissionAmount,
          pricingSnapshot: { ...quote.snapshot, promo: best ? { id: best.promo.id, name: best.promo.name, discount: promoDiscount } : null },
        }).returning();

        // A Guest checkout session has no userId (only customerId) — uploadedBy is nullable on file_assets for
        // exactly this case, same as the anonymous audit actor below.
        const proof = uploadedProof ? await insertOrderImage(tx, uploadedProof, order!.id, principal.userId, requestId) : null;
        await tx.insert(payments).values({ orderId: order!.id, method: input.payment_method, status: input.payment_method === 'BANK_TRANSFER' ? 'SUBMITTED' : 'PENDING', amount: totalAmount, proofAssetId: proof, claimStatus: input.payment_method === 'BANK_TRANSFER' ? 'NOT_CLAIMED' : 'NOT_APPLICABLE' });
        const invoiceNumber = await nextCode(tx, 'INV');
        const [invoice] = await tx.insert(invoices).values({ orderId: order!.id, invoiceNumber, totalAmount }).returning();
        await tx.insert(orderItems).values(productLines.map((line) => ({ orderId: order!.id, productId: null, nameSnapshot: line.label.replace(/ × \d+$/, ''), productName: line.product.name, requests: line.requests, note: line.note, productType: 'MERCHANT_PRODUCT', quantity: line.quantity, unitPrice: line.unitPrice, subtotal: line.amount })));
        const invoiceLines = [...quote.lines, ...productLines.map(({ kind, code, label, amount }) => ({ kind, code, label, amount })), ...(promoDiscount > 0 ? [{ kind: 'DISCOUNT' as const, code: 'PROMO', label: promoLineLabel(best!.promo), amount: promoDiscount }] : []), ...(rewardDiscount > 0 ? [rewardLine(rewardDiscount)] : [])];
        await tx.insert(invoiceItems).values(invoiceLines.map((line, index) => ({ invoiceId: invoice!.id, kind: line.kind, label: line.label, amount: line.amount, sortOrder: index })));
        if (appliedReward && rewardDiscount > 0) await redeemReward(tx, appliedReward.reward, customer.id, order!.id, rewardDiscount, requestId, null);

        await tx.insert(orderEvents).values({ orderId: order!.id, eventType: 'order.created', fromStatus: null, toStatus: 'WAITING_ADMIN', actorType: 'CUSTOMER', actorId: null, source: 'CUSTOMER_PORTAL', metadata: { order_code: orderCode, merchant_branch_id: branch.id } });
        const link = await issuePortalLink(tx, order!.id);
        await startDispatch(tx, order!);
        // SENT: the chosen driver already has the offer. FALLBACK: that driver could no longer take it, so the order goes the usual way.
        const requestOffer = requested.driverId ? (await hasLiveOffer(tx, order!.id) ? 'SENT' as const : 'FALLBACK' as const) : null;
        await writeAudit(tx, { correlationId: requestId, actorId: null, action: 'order.created', entityType: 'order', entityId: order!.id, after: { order_code: orderCode, status: 'WAITING_ADMIN', total_amount: totalAmount, source: 'CUSTOMER_PORTAL', ...(requested.driverId || requested.gender ? { requested_driver_id: requested.driverId, requested_gender: requested.gender, request_offer: requestOffer } : {}) } });
        return { ...summary(order!, { number: invoiceNumber, status: 'DRAFT' }), lines: invoiceLines, portal_url: '/portal/' + link.token, portal_link: portalLink(link.token), portal_expires_at: link.expiresAt, request_offer: requestOffer };
      });
    },

    // ---- Customer service orders (Ed Bike / Ed Send / Ed Car) ----------------------------------------
    async serviceRegions(detailed = false) {
      const area = await loadServiceArea(db);
      const options = await listRegionOptions(db, area.id);
      return detailed ? options : options.map((option) => option.name).sort((a, b) => a.localeCompare(b, 'id'));
    },

    /** Satuan list of the Master Data for the customer's "Outlet favorit belum ada" form (Shop: dropdown, default Pcs). Porsi first for Food. */
    async orderUnits(serviceCode: 'ED_FOOD' | 'ED_SHOP') {
      const family = serviceCode === 'ED_FOOD' ? 'FOOD' : 'SHOP';
      const rows = await db.select({ name: serviceUnits.name }).from(serviceUnits).where(and(eq(serviceUnits.status, 'ACTIVE'), isNull(serviceUnits.deletedAt), eq(serviceUnits.serviceFamily, family))).orderBy(serviceUnits.sortOrder, serviceUnits.name);
      const names = rows.map((row) => row.name);
      const first = serviceCode === 'ED_FOOD' ? 'Porsi' : 'Pcs';
      return [first, ...names.filter((name) => name !== first)];
    },

    /** The Tarik/Setor Tunai form: the flat Biaya Admin and the rekening TF Cak Ed to choose from. */
    async cashOptions() {
      const [rule] = await db.select({ amount: additionalCharges.fixedAmount, status: additionalCharges.status }).from(additionalCharges).where(eq(additionalCharges.code, 'CASH_ADMIN'));
      return { admin_fee: rule?.status === 'ACTIVE' ? rule.amount ?? 0 : 0, accounts: await cashAccounts(db) };
    },

    /** The suggestions of the Ed-Random form (Master Data > Saran Bantuan). */
    async randomOptions() {
      const rows = await db.select({ name: serviceUnits.name }).from(serviceUnits).where(and(eq(serviceUnits.serviceFamily, 'RANDOM_SARAN'), eq(serviceUnits.status, 'ACTIVE'), isNull(serviceUnits.deletedAt))).orderBy(asc(serviceUnits.sortOrder), asc(serviceUnits.name));
      return { suggestions: rows.map((row) => row.name) };
    },

    async serviceQuote(input: ServiceQuoteRequest) {
      const area = await loadServiceArea(db);
      // Ed-Random is priced from the region of the place only (Cak Ed, 9 Des 2026), never from a road route.
      const route = isOnePlaceService(input.service_code) ? null : await serviceRouteBasis(area.id, input.service_code, { region_name: input.pickup_region_name, ...input.pickup_point }, { region_name: input.destination_region, ...input.destination_point });
      const quote = await serviceComputeQuote(db, area.id, input.service_code, input.destination_region, false, route);
      // The road line pickup -> destination for the customer's map, whatever the fare basis (Cak Ed, 14 Des 2026).
      const line = !isOnePlaceService(input.service_code) && input.pickup_point && input.destination_point ? await tripRouteLine(db, input.service_code, input.pickup_point, input.destination_point) : null;
      return { delivery_fee: quote.deliveryFee, additional_charge: quote.additionalCharge, total_amount: quote.deliveryFee + quote.additionalCharge, lines: quote.lines, basis: route ? 'ROUTE' : 'REGION', ...(route ? { distance_km: route.info.distance_km } : {}), ...(line ? { route_line: line } : {}) };
    },

    /** Customer portal orders start at WAITING_ADMIN (AGENTS.md §5.2). Ed Car's scheduled_pickup_at is informational
     * only (Owner decision, 28 Sep 2026) — no new status; Admin decides when to assign the driver. */
    async createServiceOrder(principal: Principal, input: ServiceOrderRequest, requestId: string) {
      const customerId = requireCustomerIdentity(principal);
      const uploadedProof = input.payment_proof ? await uploadOrderImage(input.payment_proof, 'payment_proof') : null;
      const routeArea = await loadServiceArea(db);
      const route = isOnePlaceService(input.service_code) ? null : await serviceRouteBasis(routeArea.id, input.service_code, input.pickup, input.destination);
      return db.transaction(async (tx) => {
        const area = await loadServiceArea(tx);
        const quote = await serviceComputeQuote(tx, area.id, input.service_code, input.destination.region_name, false, route);
        const [customer] = await tx.select().from(customers).where(and(eq(customers.id, customerId), isNull(customers.deletedAt)));
        if (!customer) throw new AppError(404, 'NOT_FOUND', 'Data pelanggan tidak ditemukan.');
        const requested = await resolveDriverRequest(tx, area.id, quote.commissionAmount, input.requested_driver_id, undefined, customer.whatsappNumber);
        // Owner decision, 4 Okt 2026: the "10 orders in 90 days" free-shipping reward now also applies to Marketplace
        // checkout (previously Driver self-input only) — Ed Bike/Send/Car included, since they are CUSTOMER_PORTAL orders too.
        await expireDue(tx, customer.id);
        const appliedReward = await pickClaimedReward(tx, customer.id, quote.deliveryFee + quote.additionalCharge, true, input.service_code);
        const rewardDiscount = appliedReward?.discount ?? 0;
        const totalAmount = quote.deliveryFee + quote.additionalCharge - rewardDiscount;
        // The customer's own order only transfers to a rekening TF Cak Ed (Cak Ed, 27 Des 2026); a Driver's account is for Order Manual.
        if (input.cash?.kind === 'TARIK' && input.cash.pay_to === 'DRIVER') throw new AppError(422, 'ACCOUNT_INVALID', 'Pilih Rekening TF Cak Ed.', { field: 'cash.pay_to' });
        const cash = input.cash ? await resolveCash(tx, input.cash) : null;
        const method = cash?.method ?? input.payment_method;
        const [service] = await tx.select({ id: serviceTypes.id }).from(serviceTypes).where(eq(serviceTypes.code, input.service_code));
        const recipientNote = input.recipient ? 'Penerima: ' + input.recipient.name + ' (' + input.recipient.whatsapp + ')' : null;
        const orderNotes = [recipientNote, input.notes].filter(Boolean).join(' — ') || null;
        // Outlet favorit belum ada (Cak Ed, 13 Des 2026): one line per order item, "Nama — 2 Porsi", shown in full to the driver as the Barang.
        const marketplaceFood = input.service_code === 'ED_FOOD' || input.service_code === 'ED_SHOP';
        const itemDescription = marketplaceFood ? (input.items ?? []).map((line) => line.name + ' — ' + line.quantity + ' ' + (line.unit ?? (input.service_code === 'ED_FOOD' ? 'Porsi' : 'Pcs'))).join('\n')
          : input.service_code === 'ED_SEND' ? input.item_description! : input.service_code === 'ED_RANDOM' ? await randomRequest(tx, input.item_description!) : input.service_code === 'ED_CAR' ? input.passenger_count + ' penumpang' : cash ? cashSummary(cash.detail) : null;
        const [knownOutlet] = marketplaceFood && input.outlet?.id ? await tx.select().from(outlets).where(and(eq(outlets.id, input.outlet.id), eq(outlets.status, 'ACTIVE'), isNull(outlets.deletedAt))) : [];
        const pickupAddress = input.pickup.address ?? knownOutlet?.address ?? ('Titik peta (' + input.pickup.latitude + ', ' + input.pickup.longitude + ')');
        const pickupRegion = input.pickup.region_name ?? knownOutlet?.regionName ?? null;

        const orderCode = await nextCode(tx, 'CED');
        const [order] = await tx.insert(orders).values({
          orderCode, serviceTypeId: service!.id, customerId, areaId: area.id, source: 'CUSTOMER_PORTAL', status: 'WAITING_ADMIN', paymentMethod: method, paymentStatus: method === 'BANK_TRANSFER' && uploadedProof ? 'SUBMITTED' : 'PENDING',
          requestedDriverId: requested.driverId,
          customerNameSnapshot: customer.name, customerWhatsappSnapshot: customer.whatsappNumber,
          pickupSnapshot: { ...(marketplaceFood && input.outlet ? { outlet_name: knownOutlet?.name ?? input.outlet.name, ...(knownOutlet ? { outlet_id: knownOutlet.id } : {}) } : {}), address: pickupAddress, region_name: pickupRegion, notes: input.pickup.notes ?? null, ...(input.pickup.latitude !== undefined && input.pickup.longitude !== undefined ? { latitude: input.pickup.latitude, longitude: input.pickup.longitude } : {}) },
          destinationSnapshot: { address: input.destination.address, region_name: input.destination.region_name, notes: input.destination.notes ?? null, ...(input.destination.latitude !== undefined && input.destination.longitude !== undefined ? { latitude: input.destination.latitude, longitude: input.destination.longitude } : {}), ...(input.recipient ? { recipient_name: input.recipient.name, recipient_whatsapp: input.recipient.whatsapp } : {}), ...(input.passenger_count ? { passenger_count: input.passenger_count } : {}) },
          itemDescription, notes: orderNotes, scheduledPickupAt: input.scheduled_pickup_at ? new Date(input.scheduled_pickup_at) : null,
          deliveryFeeAmount: quote.deliveryFee, additionalChargeAmount: quote.additionalCharge, subtotalAmount: 0, rewardDiscountAmount: rewardDiscount, totalAmount,
          commissionPercent: String(quote.commissionPercent), commissionAmount: quote.commissionAmount,
          pricingSnapshot: quote.snapshot, cashDetail: cash?.detail ?? null,
        }).returning();

        const proof = uploadedProof ? await insertOrderImage(tx, uploadedProof, order!.id, principal.userId, requestId) : null;
        await tx.insert(payments).values({ orderId: order!.id, method, status: method === 'BANK_TRANSFER' && proof ? 'SUBMITTED' : 'PENDING', amount: totalAmount, proofAssetId: proof, claimStatus: method === 'BANK_TRANSFER' ? 'NOT_CLAIMED' : 'NOT_APPLICABLE' });
        // Tarik Tunai: the customer's transfer proof also stays with the cash data, whichever account received it.
        if (cash) await tx.update(orders).set({ cashDetail: cash.detail.kind === 'TARIK' ? { ...cash.detail, proof_file_id: proof } : cash.detail }).where(eq(orders.id, order!.id));
        const invoiceNumber = await nextCode(tx, 'INV');
        const [invoice] = await tx.insert(invoices).values({ orderId: order!.id, invoiceNumber, totalAmount }).returning();
        const invoiceLines = [...quote.lines, ...(rewardDiscount > 0 ? [rewardLine(rewardDiscount)] : [])];
        await tx.insert(invoiceItems).values(invoiceLines.map((line, index) => ({ invoiceId: invoice!.id, kind: line.kind, label: line.label, amount: line.amount, sortOrder: index })));
        if (appliedReward && rewardDiscount > 0) await redeemReward(tx, appliedReward.reward, customer.id, order!.id, rewardDiscount, requestId, null);

        await tx.insert(orderEvents).values({ orderId: order!.id, eventType: 'order.created', fromStatus: null, toStatus: 'WAITING_ADMIN', actorType: 'CUSTOMER', actorId: null, source: 'CUSTOMER_PORTAL', metadata: { order_code: orderCode, service_code: input.service_code } });
        const link = await issuePortalLink(tx, order!.id);
        await startDispatch(tx, order!);
        const requestOffer = requested.driverId ? (await hasLiveOffer(tx, order!.id) ? 'SENT' as const : 'FALLBACK' as const) : null;
        await writeAudit(tx, { correlationId: requestId, actorId: null, action: 'order.created', entityType: 'order', entityId: order!.id, after: { order_code: orderCode, status: 'WAITING_ADMIN', total_amount: totalAmount, source: 'CUSTOMER_PORTAL', service_code: input.service_code, ...(requested.driverId ? { requested_driver_id: requested.driverId, request_offer: requestOffer } : {}) } });
        return { ...summary(order!, { number: invoiceNumber, status: 'DRAFT' }), lines: invoiceLines, portal_url: '/portal/' + link.token, portal_link: portalLink(link.token), portal_expires_at: link.expiresAt, request_offer: requestOffer };
      });
    },

    // ---- Admin manual order ("Order manual") ------------------------------------------------------------
    /** Cek Ongkir: the same engine as a driver quote, read-only, with the area's operating hours applied by the clock. */
    async shippingCheck(principal: Principal, input: ShippingCheckRequest) {
      await authorize(db, principal.userId, principal.sessionId, 'orders.read.all');
      const area = await loadServiceArea(db);
      const context = await loadPricingContext(db, area.id, input.service_code, input.order_unit);
      const size = await itemSizeFor(db, input.service_code, input.item_check);
      const window = serviceWindow(context.hours, new Date());
      const quote = computeQuote({
        tariff_type: input.tariff_type, route: input.route, destination_region: input.destination_region, origin_region: input.origin_region,
        order_count: input.order_count, item_count: input.item_count, order_unit: input.order_unit, extra_stops: input.extra_stops, extra_stop_amount: input.extra_stop_amount, ...(input.base_region ? { base_region: input.base_region } : {}), waiting_minutes: 0, rain: input.rain, round_trip: input.round_trip, parking_amount: 0, ...window, ...sizeCharge(size),
      }, context.rates, context.rules);
      return {
        delivery_fee: quote.deliveryFee, additional_charge: quote.additionalCharge, total_amount: quote.deliveryFee + quote.additionalCharge,
        lines: quote.lines, window, item_size: size ? { size_class_hint: size.basis, charge: size.charge, volumetric_kg: size.volumetric_kg } : null,
      };
    },

    /** Weather check for Cek Ongkir and Order Manual: a recommendation the admin can overrule. */
    async adminRainLookup(principal: Principal, input: AdminRainLookupRequest) {
      await authorize(db, principal.userId, principal.sessionId, 'orders.read.all');
      return rain.lookup(input);
    },

    async adminQuote(principal: Principal, input: AdminQuoteRequest) {
      await authorize(db, principal.userId, principal.sessionId, 'orders.correct');
      const area = await loadServiceArea(db);
      const quote = await adminPlacesQuote(db, area.id, input.service_code, input.pickup_region, input.extra_pickups ?? [], input.destination_region, input.rain ?? false);
      const purchase = input.purchase_amount ?? 0;
      const billable = quote.deliveryFee + quote.additionalCharge;
      const [customer] = input.customer_whatsapp ? await db.select({ id: customers.id }).from(customers).where(and(eq(customers.whatsappNumber, input.customer_whatsapp), isNull(customers.deletedAt))) : [];
      const discount = customer ? (await pickClaimedReward(db, customer.id, billable, false, input.service_code))?.discount ?? 0 : 0;
      return { delivery_fee: quote.deliveryFee, additional_charge: quote.additionalCharge, product_subtotal: purchase, reward_discount: discount, total_amount: billable + purchase - discount, lines: [...quote.lines, ...(discount > 0 ? [rewardLine(discount)] : [])] };
    },

    /** Same shape as a Customer-portal order: destination-region fare, WAITING_ADMIN, no driver yet. The admin who typed
     * it is the audited actor; the reply carries the invoice link so it can be sent to the customer right away. */
    async createAdminOrder(principal: Principal, input: AdminOrderRequest, requestId: string) {
      const uploadedProof = input.payment_proof ? await uploadOrderImage(input.payment_proof, 'payment_proof') : null;
      const point = await destinationPoint(db, input.destination);
      // Charge hujan (Cak Ed, 29 Nov 2026): the server reads the weather itself; switching the charge on against the reading needs a reason.
      let weather: Awaited<ReturnType<typeof rain.lookup>> | null = null;
      if (input.rain) {
        await authorize(db, principal.userId, principal.sessionId, 'orders.correct');
        weather = await rain.lookup({ pickup_region: input.pickup.region_name, destination_region: input.destination.region_name, ...(input.destination.latitude !== undefined && input.destination.longitude !== undefined ? { latitude: input.destination.latitude, longitude: input.destination.longitude } : {}) });
        if (!weather.raining && !input.rain_reason) throw new AppError(422, 'RAIN_REASON_REQUIRED', (weather.available ? 'Satelit tidak mencatat hujan di lokasi order' : 'Data hujan satelit tidak tersedia') + '. Isi alasan untuk menyalakan charge hujan.', { available: weather.available });
      }
      return db.transaction(async (tx) => {
        const actor = await authorize(tx, principal.userId, principal.sessionId, 'orders.correct');
        const area = await loadServiceArea(tx);
        const extraPickups = input.extra_pickups ?? [];
        const quote = await adminPlacesQuote(tx, area.id, input.service_code, input.pickup.region_name, extraPickups, input.destination.region_name, Boolean(input.rain));
        const purchase = input.purchase_amount ?? 0;

        let [customer] = await tx.select().from(customers).where(and(eq(customers.whatsappNumber, input.customer_whatsapp), isNull(customers.deletedAt)));
        if (!customer) {
          [customer] = await tx.insert(customers).values({ whatsappNumber: input.customer_whatsapp, name: input.customer_name }).returning();
          await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'customer.created', entityType: 'customer', entityId: customer!.id, after: { source: 'ADMIN_INPUT' } });
        } else if (customer.name !== input.customer_name) {
          // The name typed on the latest order becomes the master name for the next order (Owner, 6 Okt 2026).
          const before = { name: customer.name };
          [customer] = await tx.update(customers).set({ name: input.customer_name }).where(eq(customers.id, customer.id)).returning();
          await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'customer.updated', entityType: 'customer', entityId: customer!.id, before, after: { name: input.customer_name, source: 'ADMIN_INPUT' } });
        }
        // The voucher or Gratis Ongkir a customer saved is spent here too, as on their own checkout (Cak Ed, 22 Des 2026).
        await expireDue(tx, customer!.id);
        const appliedReward = await pickClaimedReward(tx, customer!.id, quote.deliveryFee + quote.additionalCharge, true, input.service_code);
        const rewardDiscount = appliedReward?.discount ?? 0;
        const totalAmount = quote.deliveryFee + quote.additionalCharge + purchase - rewardDiscount;
        const cash = input.cash ? await resolveCash(tx, input.cash) : null;
        const method = cash?.method ?? input.payment_method;
        const [service] = await tx.select({ id: serviceTypes.id }).from(serviceTypes).where(eq(serviceTypes.code, input.service_code));
        const recipientNote = input.recipient ? 'Penerima: ' + input.recipient.name + ' (' + input.recipient.whatsapp + ')' : null;
        const orderNotes = [recipientNote, input.notes].filter(Boolean).join(' — ') || null;
        const itemDescription = input.service_code === 'ED_SEND' ? input.item_description! : input.service_code === 'ED_RANDOM' ? await randomRequest(tx, input.item_description!) : input.passenger_count ? input.passenger_count + ' penumpang' : cash ? cashSummary(cash.detail) : input.item_description ?? null;

        const duty = await dutyAdmin(tx, actor.user.id);
        const orderCode = await nextCode(tx, 'CED');
        const [order] = await tx.insert(orders).values({
          orderCode, serviceTypeId: service!.id, customerId: customer!.id, areaId: area.id, source: 'ADMIN_INPUT', status: 'WAITING_ADMIN', paymentMethod: method, paymentStatus: method === 'BANK_TRANSFER' && input.payment_proof ? 'SUBMITTED' : 'PENDING',
          assignmentMode: input.assignment_mode ?? (input.driver_id ? 'MANUAL' : null), convertedByAdminId: duty.adminId, dutyAttendanceId: duty.attendanceId,
          customerNameSnapshot: input.customer_name, customerWhatsappSnapshot: input.customer_whatsapp,
          pickupSnapshot: { address: input.pickup.address, region_name: input.pickup.region_name ?? null, notes: input.pickup.notes ?? null,
            ...(extraPickups.length ? { additional: extraPickups.map((stop, index) => ({ service_code: null, outlet_id: null, outlet_name: stop.outlet_name ?? null, address: stop.address, region_name: stop.region_name ?? null, purchase_amount: 0, quantity: 0, stop_amount: quote.stopAmounts[index] ?? 0 })) } : {}) },
          destinationSnapshot: { address: input.destination.address, region_name: input.destination.region_name, notes: input.destination.notes ?? null, ...point, ...(input.recipient ? { recipient_name: input.recipient.name, recipient_whatsapp: input.recipient.whatsapp } : {}), ...(input.passenger_count ? { passenger_count: input.passenger_count } : {}) },
          itemDescription, notes: orderNotes, scheduledPickupAt: input.scheduled_pickup_at ? new Date(input.scheduled_pickup_at) : null,
          deliveryFeeAmount: quote.deliveryFee, additionalChargeAmount: quote.additionalCharge, subtotalAmount: purchase, rewardDiscountAmount: rewardDiscount, totalAmount,
          commissionPercent: String(quote.commissionPercent), commissionAmount: quote.commissionAmount, pricingSnapshot: extraPickups.length ? { ...quote.snapshot, order_unit: 'Pcs', extra_places: extraPickups.length } : quote.snapshot, cashDetail: cash?.detail ?? null,
        }).returning();

        const proof = uploadedProof ? await insertOrderImage(tx, uploadedProof, order!.id, actor.user.id, requestId) : null;
        await tx.insert(payments).values({ orderId: order!.id, method, status: proof ? 'SUBMITTED' : 'PENDING', amount: totalAmount, proofAssetId: proof, claimStatus: method === 'BANK_TRANSFER' ? 'NOT_CLAIMED' : 'NOT_APPLICABLE' });
        if (cash?.detail.kind === 'TARIK' && proof) await tx.update(orders).set({ cashDetail: { ...cash.detail, proof_file_id: proof } }).where(eq(orders.id, order!.id));
        const invoiceNumber = await nextCode(tx, 'INV');
        const [invoice] = await tx.insert(invoices).values({ orderId: order!.id, invoiceNumber, totalAmount }).returning();
        const invoiceLines = [...quote.lines, ...(purchase > 0 ? [{ kind: 'PRODUCT' as const, code: 'PURCHASE', label: 'Total pembelian', amount: purchase }] : []), ...(rewardDiscount > 0 ? [rewardLine(rewardDiscount)] : [])];
        await tx.insert(invoiceItems).values(invoiceLines.map((line, index) => ({ invoiceId: invoice!.id, kind: line.kind, label: line.label, amount: line.amount, sortOrder: index })));
        if (appliedReward && rewardDiscount > 0) await redeemReward(tx, appliedReward.reward, customer!.id, order!.id, rewardDiscount, requestId, actor.user.id);
        if (purchase > 0) await tx.insert(orderItems).values({ orderId: order!.id, productId: null, nameSnapshot: WHOLE_ORDER_PURCHASE, productType: 'PURCHASE', quantity: 1, unitPrice: purchase, subtotal: purchase });

        // Harga akhir tiap tempat mengikuti rencana rute, sama seperti Order Baru driver.
        let created = order!; let createdLines: { kind: string; code: string; label: string; amount: number }[] = invoiceLines;
        if (extraPickups.length) {
          await queueRouteCheck(tx, order!, (await routePlanOf(tx, order!)).view, actor.user.displayName, 'route-check:' + order!.id);
          const planned = await applyPlannedPlaces(tx, order!, invoice!.id, requestId, actor.user.id);
          created = planned.order; createdLines = planned.lines ?? invoiceLines;
        }

        await tx.insert(orderEvents).values({ orderId: order!.id, eventType: 'order.created', fromStatus: null, toStatus: 'WAITING_ADMIN', actorType: 'ADMIN', actorId: actor.user.id, source: 'ADMIN', metadata: { order_code: orderCode, service_code: input.service_code, entry_source: input.entry_source ?? 'WEB', assignment_mode: input.assignment_mode ?? (input.driver_id ? 'MANUAL' : null), converted_by_admin_id: duty.adminId, converted_by_name: duty.name, duty_attendance_id: duty.attendanceId, duty_via: duty.via } });
        if (input.rain) await tx.insert(orderEvents).values({ orderId: order!.id, eventType: 'order.rain_admin', fromStatus: 'WAITING_ADMIN', toStatus: 'WAITING_ADMIN', actorType: 'ADMIN', actorId: actor.user.id, source: 'ADMIN', occurredAt: new Date(), metadata: { rain: true, reason: input.rain_reason ?? null, weather } });
        const link = await issuePortalLink(tx, order!.id);
        // A driver chosen in the form is assigned in the same step (same checks as Tugaskan Driver); otherwise the order waits or is offered by dispatch.
        let placed = created;
        if (input.driver_id) placed = await assignInTx(tx, created, input.driver_id, { type: 'ADMIN', userId: actor.user.id }, requestId);
        else await startDispatch(tx, created);
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'order.created', entityType: 'order', entityId: order!.id, after: { order_code: orderCode, status: 'WAITING_ADMIN', total_amount: created.totalAmount, source: 'ADMIN_INPUT', service_code: input.service_code, rain: Boolean(input.rain), entry_source: input.entry_source ?? 'WEB', assignment_mode: input.assignment_mode ?? (input.driver_id ? 'MANUAL' : null), converted_by_admin_id: duty.adminId, converted_by_name: duty.name, duty_attendance_id: duty.attendanceId, duty_via: duty.via, ops_on_duty: duty.onDutyCount, ...(input.driver_id ? { driver_id: input.driver_id } : {}) } });
        return { ...summary(placed, { number: invoiceNumber, status: 'DRAFT' }), lines: createdLines, portal_url: '/portal/' + link.token, portal_link: portalLink(link.token), portal_message: await portalMessage(tx, placed, link.token), portal_expires_at: link.expiresAt };
      });
    },

    // ---- Driver reads -------------------------------------------------------------------------------
    async list(principal: Principal, query: { scope: 'active' | 'history'; limit: number; cursor?: string | undefined; page?: number | undefined } & OrderFilter) {
      const { driver } = await requireOwnDriver(db, principal, 'orders.read.own');
      const cursor = decodeCursor(query.cursor);
      const rows = await db.select({ order: orders, invoiceNumber: invoices.invoiceNumber, invoiceStatus: invoices.status, serviceCode: serviceTypes.code, serviceName: serviceTypes.name }).from(orders).leftJoin(invoices, eq(invoices.orderId, orders.id)).leftJoin(serviceTypes, eq(serviceTypes.id, orders.serviceTypeId))
        .where(and(or(eq(orders.assignedDriverId, driver.id), eq(orders.boncenganDriverId, driver.id)), isNull(orders.deletedAt), orderFilterSql(query), query.scope === 'active' ? notInArray(orders.status, [...TERMINAL]) : inArray(orders.status, [...TERMINAL]),
          cursor ? or(lt(orders.createdAt, new Date(cursor.t)), and(eq(orders.createdAt, new Date(cursor.t)), lt(orders.id, cursor.id))) : undefined))
        .orderBy(desc(orders.createdAt), desc(orders.id)).limit(query.limit + 1).offset(pageOffset(query));
      const mine = and(or(eq(orders.assignedDriverId, driver.id), eq(orders.boncenganDriverId, driver.id)), isNull(orders.deletedAt), orderFilterSql(query));
      const [open] = await db.select({ total: sql<number>`count(*)::int` }).from(orders).where(and(mine, notInArray(orders.status, [...TERMINAL])));
      const [closed] = await db.select({ total: sql<number>`count(*)::int` }).from(orders).where(and(mine, inArray(orders.status, [...TERMINAL])));
      return withStats(pageOf(rows.map((row) => ({ ...(row.order.boncenganDriverId === driver.id ? withoutPhones : <T,>(value: T) => value)(summary(row.order, row.invoiceNumber ? { number: row.invoiceNumber, status: row.invoiceStatus! } : null)), my_role: row.order.boncenganDriverId === driver.id ? 'BONCENGAN' as const : 'MAIN' as const, service_code: row.serviceCode, service_name: row.serviceName })), query.limit, (row) => ({ t: new Date(row.created_at).toISOString(), id: row.id })), { counts: { active: open?.total ?? 0, history: closed?.total ?? 0 } });
    },

    async detail(principal: Principal, orderId: string) {
      const { actor, driver } = await requireOwnDriver(db, principal, 'orders.read.own');
      // The second driver of a Boncengan order may look at it, read-only (Owner, 21 Okt 2026).
      const [row] = await db.select().from(orders).where(and(eq(orders.id, orderId), or(eq(orders.assignedDriverId, driver.id), eq(orders.boncenganDriverId, driver.id)), isNull(orders.deletedAt)));
      if (!row) throw new AppError(404, 'NOT_FOUND', 'Order tidak ditemukan dalam penugasan Anda.');
      const order = row;
      const isPartner = order.boncenganDriverId === driver.id;
      const [unread] = await db.select({ total: sql<number>`count(*)::int` }).from(orderMessages).where(and(eq(orderMessages.orderId, order.id), eq(orderMessages.channel, 'CUSTOMER'), eq(orderMessages.senderType, 'CUSTOMER'), isNull(orderMessages.readAt)));
      const [unreadMerchant] = order.merchantBranchId ? await db.select({ total: sql<number>`count(*)::int` }).from(orderMessages).where(and(eq(orderMessages.orderId, order.id), eq(orderMessages.channel, 'MERCHANT'), eq(orderMessages.senderType, 'MERCHANT'), isNull(orderMessages.readAt))) : [];
      const otherDriverId = isPartner ? order.assignedDriverId : order.boncenganDriverId;
      const [partner] = otherDriverId ? await db.select({ name: users.displayName, code: drivers.driverCode }).from(drivers).innerJoin(users, eq(users.id, drivers.userId)).where(eq(drivers.id, otherDriverId)) : [];
      const base = { ...(await orderDetail(db, order, true)), boncengan_driver: partner ? { name: partner.name, code: partner.code } : null, parties: order.partiesSnapshot ?? null, delivery_fee_payer: order.partiesSnapshot?.delivery_fee_payer ?? null, unread_messages: unread?.total ?? 0, has_merchant: Boolean(order.merchantBranchId), unread_merchant_messages: unreadMerchant?.total ?? 0, my_role: isPartner ? 'BONCENGAN' as const : 'MAIN' as const, region_check_exempt: regionCheckExempt(actor.roleCodes, driver) };
      // What each driver gets of a Boncengan order (Owner, 1 Nov 2026): ongkir plus charges split main/boncengan, then each pays the commission of their own share.
      const split = order.boncenganDriverId ? boncenganSplit(order) : null;
      // The customer's rating of this order, shown to the driver without the customer's name (Cak Ed, 16 Nov 2026).
      const [rated] = isPartner ? [] : await db.select({ score: ratings.score, review: ratings.review }).from(ratings).where(and(eq(ratings.orderId, order.id), eq(ratings.subjectType, 'DRIVER'), eq(ratings.raterType, 'CUSTOMER'), eq(ratings.visibility, 'VISIBLE')));
      const [cancelAsked] = await db.select({ at: orderEvents.occurredAt }).from(orderEvents).where(and(eq(orderEvents.orderId, order.id), eq(orderEvents.eventType, 'order.cancel_requested'))).orderBy(desc(orderEvents.occurredAt)).limit(1);
      const [corrected] = await db.select({ at: orderEvents.occurredAt, metadata: orderEvents.metadata }).from(orderEvents).where(and(eq(orderEvents.orderId, order.id), eq(orderEvents.eventType, 'order.corrected_completed'))).orderBy(desc(orderEvents.occurredAt)).limit(1);
      const [confirmedAt] = corrected ? await db.select({ at: orderEvents.occurredAt }).from(orderEvents).where(and(eq(orderEvents.orderId, order.id), eq(orderEvents.eventType, 'order.correction_confirmed'), gte(orderEvents.occurredAt, corrected.at))).limit(1) : [];
      const correction = corrected ? { at: corrected.at, ...(corrected.metadata as Record<string, unknown>), confirmed_at: confirmedAt?.at ?? null } : null;
      const outletChanges = ((order.pricingSnapshot as { inputs?: { outlet_change_count?: number } } | null)?.inputs?.outlet_change_count) ?? 0;
      const cancelInfo = { outlet_changes: outletChanges, outlet_change_free: OUTLET_CHANGE_FREE, outlet_change_fee: OUTLET_CHANGE_FEE, outlet_change_charge: outletChangeCharge(outletChanges), cancel_fee_two_places: closedShopFee(2), cancel_requested_at: cancelAsked?.at ?? null, cancel_stage: cancelStage(order.status), cancel_no_lamkot: isNoLamkotOrder(order), cancel_regions: await positionRegions(db, order) };
      const progressWait = isPartner || (TERMINAL as readonly string[]).includes(order.status) ? 0 : await progressWaitSeconds(db, order, nextProgressFor(order));
      const withSplit = { ...base, ...cancelInfo, progress_wait_seconds: progressWait, correction, boncengan_split: split, customer_rating: rated ? { score: rated.score, review: rated.review } : null };
      if (!isPartner) return withSplit;
      // The partner sees their own share only: no customer phone number, no chat, no actions.
      const myCommission = commissionShares(order).find((item) => item.driverId === driver.id)?.amount ?? 0;
      return { ...withoutPhones(withSplit), unread_messages: 0, has_merchant: false, unread_merchant_messages: 0, commission_amount: myCommission, partner_share: { percent: 100 - (order.boncenganMainPercent ?? 60), delivery_fee: split!.partner.gross, commission_amount: myCommission } };
    },

    async rotatePortalLink(principal: Principal, orderId: string, requestId: string) {
      const { actor, driver } = await requireOwnDriver(db, principal, 'orders.read.own');
      return db.transaction(async (tx) => {
        const order = await ownOrder(tx, orderId, driver.id, true);
        const link = await issuePortalLink(tx, order.id);
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'order.portal_link_rotated', entityType: 'order', entityId: order.id });
        return { portal_url: '/portal/' + link.token, portal_link: portalLink(link.token), portal_message: await portalMessage(tx, order, link.token), portal_expires_at: link.expiresAt };
      });
    },

    // ---- Customer self-service (Riwayat Order) ---------------------------------------------------
    async myOrders(principal: Principal, query: { scope: 'active' | 'history'; limit: number; cursor?: string | undefined }) {
      const { customerId } = await requireOwnCustomer(principal, 'orders.read.own');
      const cursor = decodeCursor(query.cursor);
      const rows = await db.select({ order: orders, invoiceNumber: invoices.invoiceNumber, invoiceStatus: invoices.status, serviceCode: serviceTypes.code, serviceName: serviceTypes.name }).from(orders).leftJoin(invoices, eq(invoices.orderId, orders.id)).leftJoin(serviceTypes, eq(serviceTypes.id, orders.serviceTypeId))
        .where(and(eq(orders.customerId, customerId), isNull(orders.deletedAt), query.scope === 'active' ? notInArray(orders.status, [...TERMINAL]) : inArray(orders.status, [...TERMINAL]),
          cursor ? or(lt(orders.createdAt, new Date(cursor.t)), and(eq(orders.createdAt, new Date(cursor.t)), lt(orders.id, cursor.id))) : undefined))
        .orderBy(desc(orders.createdAt), desc(orders.id)).limit(query.limit + 1).offset(pageOffset(query));
      return pageOf(rows.map((row) => ({ ...adminShape(summary(row.order, row.invoiceNumber ? { number: row.invoiceNumber, status: row.invoiceStatus! } : null), false), service_code: row.serviceCode, service_name: row.serviceName })), query.limit, (row) => ({ t: new Date(row.created_at).toISOString(), id: row.id }));
    },

    async myOrderPortalLink(principal: Principal, orderId: string, requestId: string) {
      const { actor, customerId } = await requireOwnCustomer(principal, 'orders.read.own');
      return db.transaction(async (tx) => {
        const [order] = await tx.select().from(orders).where(and(eq(orders.id, orderId), eq(orders.customerId, customerId), isNull(orders.deletedAt)));
        if (!order) throw new AppError(404, 'NOT_FOUND', 'Order tidak ditemukan.');
        // Opening an order from Pesanan Saya keeps the link the customer already has (a link sent by WhatsApp must not die); a new one is issued only when none is usable (Cak Ed, 16 Nov 2026).
        const [existing] = await tx.select().from(orderPortalLinks).where(eq(orderPortalLinks.orderId, order.id));
        const reusable = existing && !existing.revokedAt && existing.expiresAt.getTime() > Date.now() + 60_000 && existing.tokenSealed ? openValue(existing.tokenSealed, config.tokenSecret, PORTAL_TOKEN_PURPOSE) : null;
        if (reusable) return { portal_url: '/portal/' + reusable, portal_link: portalLink(reusable), portal_expires_at: existing!.expiresAt };
        const link = await issuePortalLink(tx, order.id);
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'order.portal_link_rotated', entityType: 'order', entityId: order.id });
        return { portal_url: '/portal/' + link.token, portal_link: portalLink(link.token), portal_expires_at: link.expiresAt };
      });
    },

    /** Reasons a Customer may give when cancelling their own order, with the fee percent so the checkout UI can
     * show the AGENTS.md §5.5 warning before the Customer confirms. No RBAC permission here (matches
     * requireCustomerIdentity below) — a Guest session must see this list too, same as checkout itself. */
    async myCancelReasons(principal: Principal) {
      requireCustomerIdentity(principal);
      const rows = await db.select({ code: cancelReasons.code, label: cancelReasons.label, fee_percent: cancelReasons.feePercent, allowed: cancelReasons.allowedActors }).from(cancelReasons).where(eq(cancelReasons.status, 'ACTIVE')).orderBy(cancelReasons.sortOrder);
      return rows.filter((row) => row.allowed.split(',').includes('CUSTOMER')).map(({ allowed, ...rest }) => { void allowed; return rest; });
    },

    /** Customer cancelling their own order (AGENTS.md §5.5) — Guest or verified, same as checkout itself
     * (requireCustomerIdentity, not requireOwnCustomer: a Guest session has no users row for RBAC to check).
     * Reasons/fee are the same shared cancelInTx used by Driver and Admin cancellation. */
    /** What the customer is told before confirming a cancellation: free, a fee, or a fee that waits for the driver (poin 19). */
    async myCancelPreview(principal: Principal, orderId: string) {
      const customerId = requireCustomerIdentity(principal);
      const [order] = await db.select().from(orders).where(and(eq(orders.id, orderId), eq(orders.customerId, customerId), isNull(orders.deletedAt)));
      if (!order) throw new AppError(404, 'NOT_FOUND', 'Order tidak ditemukan.');
      const [request] = await db.select({ at: orderEvents.occurredAt }).from(orderEvents).where(and(eq(orderEvents.orderId, order.id), eq(orderEvents.eventType, 'order.cancel_requested'))).orderBy(desc(orderEvents.occurredAt)).limit(1);
      return { ...(await cancelPreview(db, order)), requested_at: request?.at ?? null };
    },

    async myCancel(principal: Principal, orderId: string, input: { reason_code: string; note?: string | undefined; accept_fee?: boolean | undefined }, requestId: string) {
      const customerId = requireCustomerIdentity(principal);
      return db.transaction(async (tx) => {
        const [order] = await tx.select().from(orders).where(and(eq(orders.id, orderId), eq(orders.customerId, customerId), isNull(orders.deletedAt))).for('update');
        if (!order) throw new AppError(404, 'NOT_FOUND', 'Order tidak ditemukan.');
        const preview = await cancelPreview(tx, order);
        const { accept_fee: accepted, ...rest } = input;
        // Poin 19: a cancellation that costs something, or waits for the driver, needs the customer's explicit confirmation first.
        if ((preview.fee === null || preview.fee > 0) && !accepted) throw new AppError(409, 'CANCEL_CONFIRMATION_REQUIRED', preview.message, { stage: preview.stage, fee: preview.fee, needs_driver: preview.needs_driver });
        if (preview.needs_driver && !(TERMINAL as readonly string[]).includes(order.status)) {
          // The driver is on the way: the bill follows the driver's last region, so the driver confirms it with a region (poin 19).
          const now = new Date();
          await tx.insert(orderEvents).values({ orderId: order.id, eventType: 'order.cancel_requested', fromStatus: order.status, toStatus: order.status, actorType: 'CUSTOMER', actorId: customerId, source: 'CUSTOMER', occurredAt: now, metadata: { reason_code: rest.reason_code, note: rest.note ?? null } });
          await writeAudit(tx, { correlationId: requestId, actorId: customerId, action: 'order.cancel_requested', entityType: 'order', entityId: order.id });
          if (order.assignedDriverId) {
            const [target] = await tx.select({ id: users.id, phone: users.whatsappNumber }).from(drivers).innerJoin(users, eq(users.id, drivers.userId)).where(eq(drivers.id, order.assignedDriverId));
            if (target) await notify(tx, { type: 'USER', id: target.id, phone: target.phone }, {
              kind: 'CANCEL_REQUESTED', dedupeKey: 'cancel-requested:' + order.id, whatsappBody: 'Pelanggan meminta membatalkan pesanan ' + order.orderCode + '. Buka aplikasi ' + await businessName(tx) + ' untuk mengonfirmasi dan memilih posisi terakhir Anda.',
              pushTitle: 'Pelanggan Minta Batal', pushBody: 'Konfirmasi pembatalan ' + order.orderCode + ' dan pilih posisi terakhir Anda.', pushUrl: '/#/order/' + order.id, pushTag: 'cancel-requested:' + order.id, entityType: 'order', entityId: order.id, ttlHours: 6,
            });
          }
          emit('orders', [keys.order(order.id), keys.driver(order.assignedDriverId ?? ''), keys.staff]);
          return { ...summary(order, null), cancel_pending: true };
        }
        return summary(await cancelInTx(tx, order, rest, { type: 'CUSTOMER', actorId: customerId }, requestId), null);
      });
    },


    // ---- Progress -----------------------------------------------------------------------------------
    /** Driver switches the customer's payment between cash and transfer, attaching the transfer proof when needed. Finance still verifies transfers. */
    async changePayment(principal: Principal, orderId: string, input: { payment_method: 'CASH_COD' | 'BANK_TRANSFER'; payment_proof?: string | undefined }, requestId: string) {
      const { actor, driver } = await requireOwnDriver(db, principal, 'orders.progress.own');
      const uploaded = input.payment_proof ? await uploadOrderImage(input.payment_proof, 'payment_proof') : null;
      return db.transaction(async (tx) => {
        const order = await ownOrder(tx, orderId, driver.id, true);
        if ((TERMINAL as readonly string[]).includes(order.status)) throw new AppError(422, 'ORDER_INVALID_STATE', 'Pembayaran tidak dapat diubah setelah order selesai atau dibatalkan.', { current_status: order.status });
        if (order.paymentStatus === 'VERIFIED') throw new AppError(422, 'PAYMENT_ALREADY_VERIFIED', 'Pembayaran sudah diverifikasi dan tidak dapat diubah.');
        if (order.cashDetail) throw new AppError(422, 'PAYMENT_FIXED', 'Cara bayar Tarik/Setor Tunai mengikuti pilihan saat order dibuat.');
        const now = new Date();
        const isTransfer = input.payment_method === 'BANK_TRANSFER';
        const [existing] = await tx.select({ id: payments.id, proofAssetId: payments.proofAssetId }).from(payments).where(eq(payments.orderId, order.id));
        const proof = uploaded ? await insertOrderImage(tx, uploaded, order.id, actor.user.id, requestId) : null;
        const paymentStatus = isTransfer ? 'SUBMITTED' : 'PENDING';
        const values = { method: input.payment_method, status: paymentStatus, proofAssetId: proof ?? existing?.proofAssetId ?? null, claimStatus: isTransfer ? 'NOT_CLAIMED' : 'NOT_APPLICABLE', updatedAt: now };
        if (existing) await tx.update(payments).set(values).where(eq(payments.id, existing.id));
        else await tx.insert(payments).values({ orderId: order.id, amount: order.totalAmount, ...values });
        await tx.update(orders).set({ paymentMethod: input.payment_method, paymentStatus, updatedAt: now }).where(eq(orders.id, order.id));
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'order.payment_changed', entityType: 'order', entityId: order.id, before: { payment_method: order.paymentMethod, payment_status: order.paymentStatus }, after: { payment_method: input.payment_method, payment_status: paymentStatus, proof_attached: Boolean(proof) } });
        return { order_id: order.id, payment_method: input.payment_method, payment_status: paymentStatus };
      });
    },

    async changeDeliveryFeePayer(principal: Principal, orderId: string, input: { delivery_fee_payer: DeliveryFeePayer }, requestId: string) {
      const { actor, driver } = await requireOwnDriver(db, principal, 'orders.progress.own');
      return db.transaction(async (tx) => {
        const order = await ownOrder(tx, orderId, driver.id, true);
        if ((TERMINAL as readonly string[]).includes(order.status)) throw new AppError(422, 'ORDER_INVALID_STATE', 'Pembayar ongkir tidak dapat diubah setelah order berstatus akhir.', { current_status: order.status });
        if (order.paymentStatus === 'VERIFIED') throw new AppError(422, 'PAYMENT_ALREADY_VERIFIED', 'Pembayaran sudah diverifikasi dan tidak dapat diubah.');
        const [service] = await tx.select({ code: serviceTypes.code }).from(serviceTypes).where(eq(serviceTypes.id, order.serviceTypeId));
        if (service?.code !== 'ED_SEND' || !order.partiesSnapshot?.delivery_fee_payer) throw new AppError(422, 'FEE_PAYER_UNAVAILABLE', 'Pembayar ongkir tidak tercatat untuk order Ed Send ini.');
        const [payment] = await tx.select({ status: payments.status }).from(payments).where(eq(payments.orderId, order.id)).for('update');
        if (!payment) throw new AppError(422, 'PAYMENT_NOT_FOUND', 'Data pembayaran order tidak ditemukan.');
        if (payment.status === 'VERIFIED') throw new AppError(422, 'PAYMENT_ALREADY_VERIFIED', 'Pembayaran sudah diverifikasi dan tidak dapat diubah.');
        const previous = order.partiesSnapshot.delivery_fee_payer;
        const [updated] = await tx.update(orders).set({ partiesSnapshot: { ...order.partiesSnapshot, delivery_fee_payer: input.delivery_fee_payer }, updatedAt: new Date() }).where(eq(orders.id, order.id)).returning();
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'order.delivery_fee_payer_changed', entityType: 'order', entityId: order.id, before: { delivery_fee_payer: previous }, after: { delivery_fee_payer: input.delivery_fee_payer } });
        return { delivery_fee_payer: input.delivery_fee_payer, order: summary(updated!, null) };
      });
    },

    /**
     * A new outlet or shop on an order that is not finished yet (Owner, 5 Okt 2026). Its purchase is entered at pickup.
     * Owner, 2 Nov 2026: allowed until Tiba di Customer, each place with its own service. A place added while the driver is
     * already on the way to the customer sends the progress back to Pesanan diambil, so the next step is the new place.
     */
    async addPickupPlace(principal: Principal, orderId: string, place: PickupPlace, requestId: string) {
      const { actor, driver } = await requireOwnDriver(db, principal, 'orders.progress.own');
      return db.transaction(async (tx) => {
        const order = await ownOrder(tx, orderId, driver.id, true);
        if ((TERMINAL as readonly string[]).includes(order.status) || order.status === 'ARRIVED_CUSTOMER') throw new AppError(422, 'ORDER_INVALID_STATE', 'Tempat tidak dapat ditambah setelah tiba di customer, selesai, atau dibatalkan.', { current_status: order.status });
        const ownCode = (order.pricingSnapshot as { service?: { code?: string } } | null)?.service?.code;
        if (ownCode === 'ED_BIKE' || ownCode === 'ED_CAR' || isOnePlaceService(ownCode)) throw new AppError(422, 'VALIDATION_ERROR', 'Tambah tempat hanya untuk Ed Food, Ed Shop, dan Ed Send.');
        const now = new Date();
        const pickup = order.pickupSnapshot as Record<string, unknown> & { additional?: unknown[] };
        const ownService = (order.pricingSnapshot as { service?: { code?: string } } | null)?.service?.code ?? 'ED_SEND';
        if (!placeServiceAllowed(ownService, place.service_code)) throw new AppError(422, 'VALIDATION_ERROR', 'Layanan berbeda per tempat hanya untuk Ed Food, Ed Shop, dan Ed Send.');
        // The place's tariff and charge come from master data here, never from the client (Owner, 6 Okt 2026): LAMKOT pays the
        // master's Tambah Tempat amount, NO LAMKOT pays that region's ongkir.
        const serviceCode = (order.pricingSnapshot as { service?: { code?: string } } | null)?.service?.code ?? 'ED_SEND';
        const context = await loadPricingContext(tx, order.areaId, serviceCode);
        const info = place.region_name ? rateInfo(context.rates, place.region_name, undefined) : null;
        const noLamkot = info?.selected?.tariffType === 'NO_LAMKOT';
        const tariffType = noLamkot ? 'NO_LAMKOT' : 'LAMKOT';
        // Two NO LAMKOT places in a row are priced between them with the order's route (Owner, 22 Okt 2026); see extraPlaceAmount.
        const orderInputs = (order.pricingSnapshot as { inputs?: { tariff_type?: 'LAMKOT' | 'NO_LAMKOT'; route?: 'SEARAH' | 'SEJALAN' | 'BEDA_ARAH' } } | null)?.inputs;
        const earlierRegions = [(pickup as { region_name?: string | null }).region_name, ...((pickup.additional as { region_name?: string | null }[] | undefined) ?? []).map((earlier) => earlier.region_name)];
        // Owner, 8 Nov 2026: a place within 25 m of the pickup/origin is free (the driver's own declaration); over 25 m is priced as usual.
        const over25 = place.over_25m !== false;
        // Cak Ed, 22 Nov 2026: switching the charge off means "within 25 m". The phone's position is checked against the driver's last
        // recorded progress position on this order; GPS error is tolerated up to 25 m more. Without either point the declaration stands.
        let gapMeters: number | null = null;
        if (!over25 && place.latitude !== undefined && place.longitude !== undefined) {
          const [last] = await tx.select({ lat: driverProgressSnapshots.latitude, lng: driverProgressSnapshots.longitude }).from(driverProgressSnapshots).where(and(eq(driverProgressSnapshots.orderId, order.id), isNotNull(driverProgressSnapshots.latitude), isNotNull(driverProgressSnapshots.longitude))).orderBy(desc(driverProgressSnapshots.recordedAt)).limit(1);
          if (last) {
            gapMeters = Math.round(distanceMeters({ lat: place.latitude, lng: place.longitude }, { lat: Number(last.lat), lng: Number(last.lng) }));
            if (gapMeters > PLACE_FREE_RADIUS_METERS + Math.min(place.accuracy_m ?? 0, PLACE_FREE_RADIUS_METERS)) throw new AppError(422, 'PLACE_OVER_25M', 'Posisi Anda Lebih Dari 25 Meter Dari Tempat Sebelumnya. Nyalakan Charge Tambah Tempat.', { distance_m: gapMeters });
          }
        }
        // N20 (audit 28 Nov): the progress snapshots are also sent by the phone, so the claimed position is also checked against the server's own last GPS ping (at most 10 minutes old, 100 m tolerance).
        if (!over25 && place.latitude !== undefined && place.longitude !== undefined) {
          const [ping] = await tx.select({ lat: driverLocations.latitude, lng: driverLocations.longitude, at: driverLocations.recordedAt }).from(driverLocations).where(eq(driverLocations.driverId, driver.id));
          if (ping && Date.now() - new Date(ping.at).getTime() <= 10 * 60 * 1000) {
            const pingGap = Math.round(distanceMeters({ lat: place.latitude, lng: place.longitude }, { lat: Number(ping.lat), lng: Number(ping.lng) }));
            if (pingGap > 100) throw new AppError(422, 'PLACE_OVER_25M', 'Posisi yang Anda kirim tidak cocok dengan lokasi GPS terakhir. Nyalakan Charge Tambah Tempat.', { distance_m: pingGap });
          }
        }
        const stopAmount = !over25 ? 0 : extraPlaceAmount({ tariff_type: orderInputs?.tariff_type ?? 'LAMKOT', route: orderInputs?.route ?? 'BEDA_ARAH', previous_regions: earlierRegions, region: place.region_name }, context.rates, context.rules);
        const additional = [...(pickup.additional ?? []), { service_code: place.service_code ?? null, outlet_id: null, outlet_name: place.outlet_name ?? null, address: place.address, region_name: place.region_name ?? null, tariff_type: tariffType, stop_amount: stopAmount, purchase_amount: 0, ...(over25 ? {} : { over_25m: false }) }];
        // Past a pickup, the count of places already picked up is pinned so the new place is still to visit.
        const pastPickup = order.status === 'PICKED_UP' || order.status === 'GOING_TO_CUSTOMER';
        const nextPickup = { ...pickup, additional, ...(pastPickup ? { picked_stops: pickedStops(order) } : {}) };
        const nextStatus = order.status === 'GOING_TO_CUSTOMER' ? 'PICKED_UP' : order.status;
        await tx.update(orders).set({ pickupSnapshot: nextPickup, status: nextStatus, updatedAt: now }).where(eq(orders.id, order.id));
        await tx.insert(orderEvents).values({ orderId: order.id, eventType: 'order.pickup_added', fromStatus: order.status, toStatus: nextStatus, actorType: 'DRIVER', actorId: actor.user.id, source: 'DRIVER', occurredAt: now, metadata: { service_code: place.service_code ?? ownService, outlet_name: place.outlet_name ?? null, region_name: place.region_name ?? null, stop_amount: stopAmount, over_25m: over25, ...(over25 ? {} : { distance_m: gapMeters }) } });
        // Every added place is priced again by the route plan, so the new place takes its Rute from where it sits (Owner, 2 Nov 2026).
        const planned = await routePlanOf(tx, { ...order, pickupSnapshot: nextPickup });
        const priced = applyAmounts(planned.pickup, planned.destination, planned.plan, planned.view.amounts, planned.view.base_region);
        await tx.update(orders).set({ pickupSnapshot: priced.pickup, destinationSnapshot: priced.destination }).where(eq(orders.id, order.id));
        await settleOrderCharges(tx, { ...order, status: nextStatus, pickupSnapshot: priced.pickup, destinationSnapshot: priced.destination }, requestId, now, { actorId: actor.user.id, extra_stops: additional.length }, null);
        if (noLamkotStops(planned.view) >= 2 && noLamkotStops((await routePlanOf(tx, order)).view) < 2) await queueRouteCheck(tx, order, planned.view, actor.user.displayName, 'route-check:' + order.id + ':place:' + additional.length);
        return { order_id: order.id, extra_stops: additional.length, status: nextStatus };
      });
    },

    /** Rute & Ongkir Tempat from the driver (Owner, 2 Nov 2026). `dry_run` only prices it, for the section's live total. */
    async driverRoutePlan(principal: Principal, orderId: string, input: RoutePlanInput, requestId: string) {
      const { actor, driver } = await requireOwnDriver(db, principal, 'orders.progress.own');
      return db.transaction(async (tx) => {
        const order = await ownOrder(tx, orderId, driver.id, true);
        if ((TERMINAL as readonly string[]).includes(order.status)) throw new AppError(422, 'ORDER_INVALID_STATE', 'Rute tidak dapat diubah setelah order selesai atau dibatalkan. Hubungi Admin.', { current_status: order.status });
        const now = new Date();
        const result = await saveRoutePlan(tx, order, input, { userId: actor.user.id, type: 'DRIVER' }, requestId, now);
        if (result.saved) await queueRouteCheck(tx, order, result.view, actor.user.displayName, 'route-check:' + order.id + ':' + now.getTime());
        return result.view;
      });
    },

    /** Ops Admin checks and changes the Rute of any order, finished or not (Owner, 2 Nov 2026). */
    async adminRoutePlan(principal: Principal, orderId: string, input: RoutePlanInput, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await authorize(tx, principal.userId, principal.sessionId, 'orders.correct');
        const [order] = await tx.select().from(orders).where(and(eq(orders.id, orderId), isNull(orders.deletedAt))).for('update');
        if (!order) throw new AppError(404, 'NOT_FOUND', 'Order tidak ditemukan.');
        if (order.status === 'CANCELLED' || order.status === 'FAILED') throw new AppError(422, 'ORDER_INVALID_STATE', 'Order yang dibatalkan tidak dapat diubah rutenya.', { current_status: order.status });
        const result = await saveRoutePlan(tx, order, input, { userId: actor.user.id, type: 'ADMIN' }, requestId, new Date());
        return result.view;
      });
    },

    /** Boncengan (Owner, 21 Okt 2026): who can ride along. ON BID drivers of the same area with no order of their own. */
    async boncenganCandidates(principal: Principal, q: string) {
      const { driver } = await requireOwnDriver(db, principal, 'orders.progress.own');
      const term = q.trim() ? '%' + q.trim().replace(/[%_]/g, '') + '%' : null;
      const rows = await db.select({ id: drivers.id, name: users.displayName, code: drivers.driverCode, stay_name: drivers.username }).from(drivers).innerJoin(users, eq(users.id, drivers.userId))
        .where(and(eq(drivers.areaId, driver.areaId), ne(drivers.id, driver.id), eq(drivers.bidStatus, 'ON_BID'), isNull(drivers.gpsOffAt), eq(drivers.currentActiveOrderCount, 0), eq(drivers.verificationStatus, 'VERIFIED'), inArray(drivers.status, ['ACTIVE', 'TRAINING']), isNull(drivers.deletedAt),
          term ? or(ilike(users.displayName, term), ilike(drivers.driverCode, term), ilike(drivers.username, term)) : undefined))
        .orderBy(users.displayName).limit(50);
      return rows;
    },

    /** The main driver marks (or removes) the second driver. The ongkir becomes 2,5x and is split 60:40; each driver pays the commission of their share. */
    async setBoncengan(principal: Principal, orderId: string, input: { driver_id: string | null }, requestId: string) {
      const { actor, driver } = await requireOwnDriver(db, principal, 'orders.progress.own');
      return db.transaction(async (tx) => {
        const order = await ownOrder(tx, orderId, driver.id, true);
        if ((TERMINAL as readonly string[]).includes(order.status)) throw new AppError(422, 'ORDER_INVALID_STATE', 'Boncengan tidak dapat diubah setelah order selesai atau dibatalkan.', { current_status: order.status });
        const [invoice] = await tx.select({ status: invoices.status }).from(invoices).where(eq(invoices.orderId, order.id));
        if (invoice?.status === 'FINAL') throw new AppError(422, 'INVOICE_FINAL', 'Invoice sudah final dan tidak bisa diubah.');
        if (order.cashDetail) throw new AppError(422, 'ORDER_INVALID_STATE', 'Tarik/Setor Tunai tidak bisa boncengan.');
        const now = new Date();
        const previous = order.boncenganDriverId;
        let partner: typeof drivers.$inferSelect | null = null;
        if (input.driver_id) {
          const [found] = await tx.select().from(drivers).where(and(eq(drivers.id, input.driver_id), isNull(drivers.deletedAt))).for('update');
          partner = found ?? null;
          if (!partner || partner.id === driver.id || partner.areaId !== driver.areaId || !isOperationalDriver(partner.status) || partner.verificationStatus !== 'VERIFIED') throw new AppError(422, 'DRIVER_NOT_ACTIVE', 'Driver boncengan harus aktif dan terverifikasi di area yang sama.');
          if (partner.id !== previous && (partner.bidStatus !== 'ON_BID' || partner.currentActiveOrderCount > 0)) throw new AppError(422, 'DRIVER_NOT_AVAILABLE', 'Driver boncengan harus ON BID dan belum memegang order.');
        }
        const next = partner ? { boncenganDriverId: partner.id, boncenganMainPercent: BONCENGAN_MAIN_PERCENT } : { boncenganDriverId: null, boncenganMainPercent: null };
        await tx.update(orders).set({ ...next, updatedAt: now }).where(eq(orders.id, order.id));
        await settleOrderCharges(tx, { ...order, ...next }, requestId, now, { actorId: actor.user.id, ongkir_multiplier: partner ? BONCENGAN_MULTIPLIER : null }, null);
        const [priced] = await tx.select().from(orders).where(eq(orders.id, order.id));
        if (partner) {
          const share = commissionShares(priced!).find((item) => item.role === 'BONCENGAN')!;
          if (partner.balanceAmount < share.amount) throw new AppError(422, 'INSUFFICIENT_BALANCE', 'Saldo driver boncengan tidak cukup untuk setoran bagiannya.', { balance: partner.balanceAmount, required: share.amount });
        }
        await tx.insert(orderEvents).values({ orderId: order.id, eventType: partner ? 'order.boncengan_set' : 'order.boncengan_removed', fromStatus: order.status, toStatus: order.status, actorType: 'DRIVER', actorId: actor.user.id, source: 'DRIVER', occurredAt: now, metadata: { boncengan_driver_id: partner?.id ?? null, previous_driver_id: previous } });
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: partner ? 'order.boncengan_set' : 'order.boncengan_removed', entityType: 'order', entityId: order.id, before: { boncengan_driver_id: previous }, after: { boncengan_driver_id: partner?.id ?? null, delivery_fee: priced!.deliveryFeeAmount } });
        if (previous && previous !== partner?.id) await syncDriverState(tx, previous);
        if (partner) await syncDriverState(tx, partner.id);
        return summary(priced!, null);
      });
    },

    /**
     * Tarik/Setor Tunai (Cak Ed, 27 Des 2026): the assigned driver says who handles the money. Handled by the driver, the Biaya Admin is theirs like
     * the ongkir; handled by Admin, it is Cak Ed's and the money goes through a rekening Cak Ed.
     */
    async setCashHandler(principal: Principal, orderId: string, input: { handler: CashHandler; account_id?: string | undefined }, requestId: string) {
      const { actor, driver } = await requireOwnDriver(db, principal, 'orders.progress.own');
      return db.transaction(async (tx) => {
        const order = await ownOrder(tx, orderId, driver.id, true);
        const cash = order.cashDetail as CashDetail | null;
        if (!cash) throw new AppError(422, 'ORDER_INVALID_STATE', 'Order ini bukan Tarik/Setor Tunai.');
        if (!['ASSIGNED', 'GOING_TO_PICKUP', 'ARRIVED_PICKUP'].includes(order.status)) throw new AppError(422, 'ORDER_INVALID_STATE', 'Pilihan tidak bisa diubah setelah uang diproses.', { current_status: order.status });
        // The Nominal already left the rekening Cak Ed: taking it over now would let the driver claim it a second time (audit 28 Des 2026).
        if (cash.admin_proof_file_id) throw new AppError(422, 'ORDER_INVALID_STATE', 'Admin sudah mentransfer uangnya, jadi pilihan tidak bisa diubah.');
        let next: CashDetail = { ...cash, handler: input.handler };
        let method = order.paymentMethod;
        if (input.handler === 'ADMIN' && cash.kind === 'TARIK' && cash.channel === 'DRIVER') {
          if (cash.proof_file_id) throw new AppError(422, 'ORDER_INVALID_STATE', 'Pelanggan sudah mengirim bukti transfer ke rekening Anda, jadi uangnya Anda yang tangani.');
          const accounts = await cashAccounts(tx);
          const account = accounts.find((row) => row.id === input.account_id) ?? (accounts.length === 1 ? accounts[0] : undefined);
          if (!account) throw new AppError(422, 'ACCOUNT_INVALID', 'Pilih rekening Cak Ed tujuan transfer pelanggan.', { field: 'account_id' });
          next = { ...next, channel: 'COMPANY', account_id: account.id, bank_name: account.bank_name, account_number: account.account_number, account_holder: account.account_holder };
          method = 'BANK_TRANSFER';
        }
        if (input.handler === 'ADMIN' && cash.kind === 'TARIK' && !driver.bankAccountNumber) throw new AppError(422, 'ACCOUNT_INVALID', 'Isi dulu rekening Anda di Profil, supaya Admin bisa mentransfer uangnya.', { field: 'account_id' });
        delete next.deposit_account;
        if (input.handler === 'ADMIN' && cash.kind === 'SETOR') {
          const accounts = await cashAccounts(tx);
          const account = accounts.find((row) => row.id === input.account_id) ?? (accounts.length === 1 ? accounts[0] : undefined);
          if (!account) throw new AppError(422, 'ACCOUNT_INVALID', 'Pilih rekening Cak Ed tempat Anda menyetor uang pelanggan.', { field: 'account_id' });
          next.deposit_account = cashAccountText(account);
        }
        const snapshot = { ...(order.pricingSnapshot as Record<string, unknown> & { charges?: { code: string; amount: number }[]; inputs?: Record<string, unknown> }) };
        const fee = input.handler === 'ADMIN' ? (snapshot.charges ?? []).filter((item) => item.code === 'CASH_ADMIN').reduce((sum, item) => sum + item.amount, 0) : 0;
        if (fee > 0) snapshot.company_fee = fee; else delete snapshot.company_fee;
        snapshot.inputs = { ...snapshot.inputs, company_admin_fee: fee > 0 };
        const parking = Number(snapshot.inputs.parking_amount ?? 0);
        const commission = Math.round((order.deliveryFeeAmount + order.additionalChargeAmount - parking - fee) * Number(order.commissionPercent) / 100);
        if (driver.balanceAmount < commission + fee) throw new AppError(422, 'INSUFFICIENT_BALANCE', 'Saldo tidak cukup untuk setoran dan Biaya Admin order ini.', { balance: driver.balanceAmount, required: commission + fee });
        const [updated] = await tx.update(orders).set({ cashDetail: next, pricingSnapshot: snapshot, commissionAmount: commission, paymentMethod: method, itemDescription: cashSummary(next), updatedAt: new Date() }).where(eq(orders.id, order.id)).returning();
        if (method !== order.paymentMethod) await tx.update(payments).set({ method, claimStatus: 'NOT_CLAIMED', updatedAt: new Date() }).where(eq(payments.orderId, order.id));
        await tx.insert(orderEvents).values({ orderId: order.id, eventType: 'order.cash_handler', fromStatus: order.status, toStatus: order.status, actorType: 'DRIVER', actorId: actor.user.id, source: 'DRIVER', occurredAt: new Date(), metadata: { handler: input.handler } });
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'order.cash_handler', entityType: 'order', entityId: order.id, before: { handler: cash.handler ?? null }, after: { handler: input.handler } });
        // Tarik: Admin has to send the money before the driver can leave. Setor: the notice goes once the driver has moved the cash (Selesai).
        if (input.handler === 'ADMIN' && cash.kind === 'TARIK' && cash.handler !== 'ADMIN') await noticeCashTransfer(tx, updated!, driver.username ?? driver.driverCode, 'cek uang pelanggan sudah masuk, lalu transfer Rp' + cash.amount.toLocaleString('id-ID') + ' ke rekening driver ' + [driver.bankName, driver.bankAccountNumber].filter(Boolean).join(' ') + '.');
        emit('orders', [keys.order(order.id), keys.staff]);
        return summary(updated!, null);
      });
    },

    /** Handled by Admin: Admin Keuangan attaches the transfer made from the rekening Cak Ed (Cak Ed, 27 Des 2026). */
    async uploadCashProof(principal: Principal, orderId: string, input: { photo: string }, requestId: string) {
      const uploaded = await uploadOrderImage(input.photo, 'photo');
      return db.transaction(async (tx) => {
        const actor = await authorize(tx, principal.userId, principal.sessionId, 'settlements.verify');
        const [order] = await tx.select().from(orders).where(and(eq(orders.id, orderId), isNull(orders.deletedAt))).for('update');
        if (!order) throw new AppError(404, 'NOT_FOUND', 'Order tidak ditemukan.');
        const cash = order.cashDetail as CashDetail | null;
        if (!cash || cash.handler !== 'ADMIN') throw new AppError(422, 'ORDER_INVALID_STATE', 'Order ini tidak dikelola Admin.');
        if (order.status === 'CANCELLED' || order.status === 'FAILED' || (cash.kind === 'SETOR' && order.status !== 'COMPLETED')) throw new AppError(422, 'ORDER_INVALID_STATE', cash.kind === 'SETOR' ? 'Transfer ke tujuan dilakukan setelah driver menyetor dan menyelesaikan order.' : 'Order sudah dibatalkan.', { current_status: order.status });
        if (cash.admin_proof_file_id) throw new AppError(422, 'ORDER_INVALID_STATE', 'Bukti transfer sudah diunggah.');
        const evidence = await insertOrderImage(tx, uploaded, order.id, actor.user.id, requestId);
        const [updated] = await tx.update(orders).set({ cashDetail: { ...cash, admin_proof_file_id: evidence }, updatedAt: new Date() }).where(eq(orders.id, order.id)).returning();
        await tx.insert(orderEvents).values({ orderId: order.id, eventType: 'order.cash_transferred', fromStatus: order.status, toStatus: order.status, actorType: 'ADMIN', actorId: actor.user.id, source: 'ADMIN', occurredAt: new Date(), metadata: { evidence_file_id: evidence } });
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'order.cash_transferred', entityType: 'order', entityId: order.id, after: { kind: cash.kind, amount: cash.amount } });
        emit('orders', [keys.order(order.id), keys.driver(order.assignedDriverId ?? ''), keys.staff]);
        return summary(updated!, null);
      });
    },

    /** The driver edits the pickup charges after Pesanan Diambil: rain, PP, parking, jumlah, and the purchase per outlet. */
    async updatePickupDetails(principal: Principal, orderId: string, details: PickupDetails, requestId: string) {
      const { actor, driver } = await requireOwnDriver(db, principal, 'orders.progress.own');
      const uploadedItemCheck = details.item_check ? await uploadOrderImage(details.item_check.photo, 'item_check') : null;
      const rainPhoto = await takeRainPhoto(orderId, driver.id, details);
      const { order, rainAsset } = await db.transaction(async (tx) => {
        const order = await ownOrder(tx, orderId, driver.id, true);
        if (!chargesOpen(order)) throw new AppError(422, 'ORDER_INVALID_STATE', 'Rincian charge hanya bisa diubah setelah pesanan diambil.', { current_status: order.status });
        const [invoice] = await tx.select({ status: invoices.status }).from(invoices).where(eq(invoices.orderId, order.id));
        if (invoice?.status === 'FINAL') throw new AppError(422, 'INVOICE_FINAL', 'Invoice sudah final dan tidak bisa diubah.');
        const now = new Date();
        const rainAsset = await recordManualRain(tx, order, details, rainPhoto, driver, actor.user.id, requestId, now);
        if (details.item_description !== undefined) await tx.update(orders).set({ itemDescription: details.item_description, updatedAt: now }).where(eq(orders.id, order.id));
        await settleOrderCharges(tx, order, requestId, now, { actorId: actor.user.id, order_count: details.order_count, item_count: details.item_count, rain: details.rain, round_trip: details.round_trip, parking_amount: details.parking_amount, parking_by_place: details.parking_by_place, order_unit: details.order_unit, goods: details.goods, purchases_replace: details.purchases_replace, item_check: details.item_check, purchases: details.purchases }, uploadedItemCheck);
        return { order, rainAsset };
      });
      checkRainPhoto(order, rainAsset, rainPhoto);
      return { order_id: order.id };
    },

    /** Food and Shop: the driver corrects where the goods are bought, e.g. another branch or stall (Cak Ed, 16 Nov 2026, poin 17). The ongkir is not re-priced here; a change of region goes through Rute & Ongkir Tempat. */
    async updatePickupAddress(principal: Principal, orderId: string, input: { address: string; place_index?: number | undefined }, requestId: string) {
      const { actor, driver } = await requireOwnDriver(db, principal, 'orders.progress.own');
      return db.transaction(async (tx) => {
        const order = await ownOrder(tx, orderId, driver.id, true);
        const code = (order.pricingSnapshot as { service?: { code?: string } } | null)?.service?.code ?? '';
        if (code !== 'ED_FOOD' && code !== 'ED_SHOP' && order.source !== 'CUSTOMER_PORTAL' && !(order.pickupSnapshot as { additional?: unknown[] } | null)?.additional?.length) throw new AppError(422, 'ORDER_NOT_PURCHASE', 'Alamat pembelian hanya untuk order Food atau Shop.');
        if (!['ASSIGNED', 'ACCEPTED', 'GOING_TO_PICKUP', 'ARRIVED_PICKUP'].includes(order.status)) throw new AppError(422, 'ORDER_INVALID_STATE', 'Alamat pembelian hanya bisa diubah sebelum pesanan diambil.', { current_status: order.status });
        const pickup = { ...(order.pickupSnapshot as { address?: string; additional?: { address?: string }[] }) };
        const index = input.place_index ?? 0;
        const before = index === 0 ? pickup.address ?? null : pickup.additional?.[index - 1]?.address ?? null;
        if (index === 0) pickup.address = input.address;
        else if (pickup.additional?.[index - 1]) pickup.additional = pickup.additional.map((place, at) => (at === index - 1 ? { ...place, address: input.address } : place));
        else throw new AppError(422, 'PLACE_NOT_FOUND', 'Tempat tidak ditemukan.');
        const now = new Date();
        await tx.update(orders).set({ pickupSnapshot: pickup, updatedAt: now }).where(eq(orders.id, order.id));
        await tx.insert(orderEvents).values({ orderId: order.id, eventType: 'order.pickup_address_changed', fromStatus: order.status, toStatus: order.status, actorType: 'DRIVER', actorId: actor.user.id, source: 'DRIVER', occurredAt: now, metadata: { place_index: index, before, after: input.address } });
        // N15 (audit 21 Nov): the ongkir is not re-priced, so on a region-priced (NO LAMKOT) order the change is marked "Perlu Dicek" for Admin.
        if (isNoLamkotOrder(order) && before !== input.address) await raiseFraudFlag(tx, { kind: 'PICKUP_REGION_CHANGED', requestId, actorId: actor.user.id, entityType: 'order', entityId: order.id, driverId: driver.id, details: { order_code: order.orderCode, place_index: index, before, after: input.address } });
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'order.pickup_address_changed', entityType: 'order', entityId: order.id, before: { address: before }, after: { address: input.address, place_index: index } });
        emit('orders', [keys.order(order.id), keys.driver(driver.id), keys.staff]);
        return { order_id: order.id, address: input.address };
      });
    },

    /** Ganti Outlet / Ganti Alamat by the driver, before the place is picked up (poin 10). */
    async changePlace(principal: Principal, orderId: string, input: PlaceChangeInput, requestId: string) {
      const { actor, driver } = await requireOwnDriver(db, principal, 'orders.progress.own');
      const uploaded = await uploadOrderImage(input.photo, 'photo');
      const result = await db.transaction(async (tx) => changePlace(tx, await ownOrder(tx, orderId, driver.id, true), input, uploaded, { userId: actor.user.id, type: 'DRIVER' }, requestId, new Date()));
      emit('orders', [keys.order(orderId), keys.driver(driver.id), keys.staff]);
      return result;
    },

    /**
     * Hubungi Pelanggan (Cak Ed, 1 Des 2026): the words the driver sends the customer on WhatsApp when the second outlet is closed too, from the template
     * DRIVER_OUTLET_CONTACT (Owner edits it in Pesan Otomatis). The driver opens it from their own WhatsApp; nothing is sent from the server.
     */
    async outletContact(principal: Principal, orderId: string) {
      const { driver } = await requireOwnDriver(db, principal, 'orders.progress.own');
      const order = await ownOrder(db, orderId, driver.id);
      // The customer's number is shared only while the order is running, not after it ended.
      if (['COMPLETED', 'CANCELLED', 'FAILED'].includes(order.status)) throw new AppError(409, 'ORDER_FINISHED', 'Order sudah selesai, kontak pelanggan tidak ditampilkan lagi.');
      const pickup = order.pickupSnapshot as { outlet_name?: string | null; additional?: { outlet_name?: string | null }[]; address?: string };
      const current = [pickup, ...(pickup.additional ?? [])].map((place) => place.outlet_name).filter(Boolean).pop() ?? 'outlet ini';
      const money = (value: number) => 'Rp' + value.toLocaleString('id-ID');
      const text = await renderMessage(db, 'DRIVER_OUTLET_CONTACT', { nama: order.customerNameSnapshot, kode_order: order.orderCode, outlet: current, biaya_ganti: money(OUTLET_CHANGE_FEE), biaya_batal: money(closedShopFee(2)), usaha: await businessName(db) });
      return { whatsapp: order.customerWhatsappSnapshot, text };
    },

    /** The same change by Ops Admin or HRD, also after the order is completed (within the correction window). */
    async adminChangePlace(principal: Principal, orderId: string, input: PlaceChangeInput, requestId: string) {
      const uploaded = await uploadOrderImage(input.photo, 'photo');
      const result = await db.transaction(async (tx) => {
        const actor = await authorize(tx, principal.userId, principal.sessionId, 'orders.correct');
        const [order] = await tx.select().from(orders).where(and(eq(orders.id, orderId), isNull(orders.deletedAt))).for('update');
        if (!order) throw new AppError(404, 'NOT_FOUND', 'Order tidak ditemukan.');
        return changePlace(tx, order, input, uploaded, { userId: actor.user.id, type: 'ADMIN' }, requestId, new Date());
      });
      emit('orders', [keys.order(orderId), keys.staff]);
      return result;
    },

    /**
     * Tetapkan Outlet (Cak Ed, 29 Nov 2026, Outlet Menyusul): the driver found the outlet the customer left to them. The outlet comes from the master
     * (a new one is saved first with /driver/outlets/resolve), the phone must stand at it, and a camera photo is the proof. The order is then priced from
     * the outlet's region like any outlet; a rise above Rp20.000 waits for Admin OPS, anything else lets the driver go on.
     */
    async setOutlet(principal: Principal, orderId: string, input: OutletSetInput, requestId: string) {
      const { actor, driver } = await requireOwnDriver(db, principal, 'orders.progress.own');
      const uploaded = input.photo ? await uploadOrderImage(input.photo, 'photo') : null;
      const result = await db.transaction(async (tx) => {
        const order = await ownOrder(tx, orderId, driver.id, true);
        if (!outletPending(order.pickupSnapshot)) throw new AppError(422, 'OUTLET_NOT_PENDING', 'Order ini tidak sedang menunggu outlet.');
        if (order.status !== 'GOING_TO_PICKUP') throw new AppError(422, 'ORDER_INVALID_STATE', 'Tekan Mulai Mencari Outlet dulu sebelum menetapkan outlet.', { current_status: order.status });
        const [outlet] = await tx.select().from(outlets).where(and(eq(outlets.id, input.outlet_id), eq(outlets.areaId, order.areaId), eq(outlets.status, 'ACTIVE'), isNull(outlets.deletedAt)));
        if (!outlet) throw new AppError(422, 'OUTLET_NOT_FOUND', 'Outlet tidak ditemukan atau sudah nonaktif.', [{ field: 'outlet_id', code: 'invalid_enum_value' }]);
        if (!uploaded && (outlet.latitude === null || outlet.longitude === null)) throw new AppError(400, 'VALIDATION_ERROR', 'Outlet ini belum punya titik. Foto tampak depan wajib diambil dari kamera.', [{ field: 'photo', code: 'invalid_type' }]);
        const region = outlet.regionName ?? input.region_name;
        if (!region) throw new AppError(400, 'VALIDATION_ERROR', 'Region outlet wajib diisi.', [{ field: 'region_name', code: 'too_small' }]);
        const tolerance = Math.min(input.accuracy_m ?? 0, OUTLET_SET_RADIUS_METERS);
        let distance: number | null = null;
        if (outlet.latitude !== null && outlet.longitude !== null) {
          distance = Math.round(distanceMeters({ lat: input.latitude, lng: input.longitude }, { lat: Number(outlet.latitude), lng: Number(outlet.longitude) }));
          if (distance > OUTLET_SET_RADIUS_METERS + tolerance) throw new AppError(422, 'OUTLET_TOO_FAR', 'Posisi Anda ' + distance + ' m dari titik outlet. Tetapkan outlet saat sudah berada di depan outlet.', { distance_m: distance, radius_m: OUTLET_SET_RADIUS_METERS });
        } else {
          // An outlet without a point takes the driver's position as its point (Cak Ed: outlet baru memakai titik GPS driver); Admin OPS sees who set it.
          if ((input.accuracy_m ?? 0) > 100) throw new AppError(422, 'GPS_NOT_ACCURATE', 'Akurasi GPS terlalu rendah (di atas 100 m). Pindah ke tempat terbuka lalu coba lagi.', { accuracy_m: input.accuracy_m });
          await tx.update(outlets).set({ latitude: input.latitude.toFixed(6), longitude: input.longitude.toFixed(6), ...(!outlet.regionName ? { regionName: region } : {}), updatedAt: new Date() }).where(eq(outlets.id, outlet.id));
          await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'catalog.outlet.point_set_by_driver', entityType: 'outlet', entityId: outlet.id, after: { latitude: input.latitude, longitude: input.longitude, accuracy_m: input.accuracy_m ?? null, order_id: order.id, driver_id: driver.id } });
        }
        const setting: OutletSetting = { outlet_id: outlet.id, outlet_name: outlet.name, address: outlet.address && outlet.address !== '-' ? outlet.address : outlet.name + ', ' + region, region_name: region, latitude: Number(outlet.latitude ?? input.latitude), longitude: Number(outlet.longitude ?? input.longitude) };
        const changed = await changePlace(tx, order, { target: 'PICKUP', place_index: 0, reason: 'OUTLET_DITETAPKAN', photo: input.photo ?? '' }, uploaded, { userId: actor.user.id, type: 'DRIVER' }, requestId, new Date(), setting);
        await tx.insert(orderEvents).values({ orderId: order.id, eventType: 'order.outlet_located', fromStatus: order.status, toStatus: order.status, actorType: 'DRIVER', actorId: actor.user.id, source: 'DRIVER', occurredAt: new Date(), metadata: { outlet_id: outlet.id, latitude: input.latitude, longitude: input.longitude, accuracy_m: input.accuracy_m ?? null, distance_m: distance } });
        return changed;
      });
      emit('orders', [keys.order(orderId), keys.driver(driver.id), keys.staff]);
      return result;
    },

    /** Admin OPS, HRD or Owner answers an outlet whose ongkir rose above the limit: approving lets the driver go on, rejecting sends the order back to searching at the search region's price. */
    async answerOutlet(principal: Principal, orderId: string, input: { approve: boolean; note?: string | undefined }, requestId: string) {
      const result = await db.transaction(async (tx) => {
        const actor = await authorize(tx, principal.userId, principal.sessionId, 'orders.correct');
        const [order] = await tx.select().from(orders).where(and(eq(orders.id, orderId), isNull(orders.deletedAt))).for('update');
        if (!order) throw new AppError(404, 'NOT_FOUND', 'Order tidak ditemukan.');
        if (!outletAwaitingApproval(order.pickupSnapshot)) throw new AppError(422, 'OUTLET_NOT_AWAITING', 'Order ini tidak menunggu persetujuan outlet.');
        const now = new Date();
        const pickup = { ...(order.pickupSnapshot as Record<string, unknown> & { outlet_approval?: { delta: number }; route_plan?: RoutePlan; search_region?: string | null; history?: unknown[] }) };
        const delta = pickup.outlet_approval?.delta ?? 0;
        if (input.approve) {
          await tx.update(orders).set({ pickupSnapshot: { ...pickup, outlet_approval: { status: 'APPROVED', delta, at: now.toISOString(), by: actor.user.id, note: input.note ?? null } }, updatedAt: now }).where(eq(orders.id, order.id));
        } else {
          const searchRegion = pickup.search_region ?? (pickup as { region_name?: string | null }).region_name ?? null;
          const record = { outlet_name: (pickup as { outlet_name?: string | null }).outlet_name ?? null, address: (pickup as { address?: string }).address ?? null, region_name: (pickup as { region_name?: string | null }).region_name ?? null, reason: 'OUTLET_DITOLAK', at: now.toISOString(), by: 'ADMIN' };
          const back = { ...pickup, outlet_id: null, outlet_name: null, address: OUTLET_PENDING_ADDRESS, region_name: searchRegion, latitude: null, longitude: null, outlet_pending: true, search_started_at: now.toISOString(), outlet_approval: { status: 'REJECTED', delta, at: now.toISOString(), by: actor.user.id, note: input.note ?? null }, history: [...(pickup.history ?? []), record] };
          const destination = order.destinationSnapshot as PlanDestination;
          const plan = normalizePlan(pickup.route_plan, stopKeys(back as unknown as PlanPickup, destination));
          const changed = { ...order, pickupSnapshot: { ...back, route_plan: plan } };
          await tx.update(orders).set({ pickupSnapshot: changed.pickupSnapshot, updatedAt: now }).where(eq(orders.id, order.id));
          await saveRoutePlan(tx, changed, { order: plan.order, links: plan.links, ...(searchRegion ? { regions: { P0: searchRegion } } : {}) }, { userId: actor.user.id, type: 'ADMIN' }, requestId, now);
        }
        await tx.insert(orderEvents).values({ orderId: order.id, eventType: input.approve ? 'order.outlet_approved' : 'order.outlet_rejected', fromStatus: order.status, toStatus: order.status, actorType: 'ADMIN', actorId: actor.user.id, source: 'ADMIN', occurredAt: now, metadata: { note: (input.approve ? 'Outlet disetujui' : 'Outlet ditolak, driver kembali mencari') + (input.note ? ': ' + input.note : ''), delivery_fee_delta: delta } });
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: input.approve ? 'order.outlet_approved' : 'order.outlet_rejected', entityType: 'order', entityId: order.id, after: { delta, note: input.note ?? null } });
        return { order_id: order.id, approved: input.approve };
      });
      emit('orders', [keys.order(orderId), keys.staff]);
      return result;
    },

    async progress(principal: Principal, orderId: string, input: { progress_type: string; note?: string | undefined; latitude?: number | undefined; longitude?: number | undefined; accuracy_m?: number | undefined; evidence_photo?: string | undefined; expected_version?: number | undefined; pickup_details?: PickupDetails | undefined; queued?: boolean | undefined; waited_seconds?: number | undefined; region_choice?: string | undefined; region_point?: { latitude: number; longitude: number } | undefined }, requestId: string) {
      const { actor, driver } = await requireOwnDriver(db, principal, 'orders.progress.own');
      // Cak Ed, 24 Des 2026: no progress while the GPS is off. A step saved on the phone without signal was checked there when it was pressed.
      if (!input.queued) assertGpsOn(driver, 'melanjutkan progress');
      const uploaded = input.evidence_photo ? await uploadOrderImage(input.evidence_photo, 'evidence_photo') : null;
      const uploadedPickupItemCheck = input.pickup_details?.item_check ? await uploadOrderImage(input.pickup_details.item_check.photo, 'item_check') : null;
      const rainPhoto = await takeRainPhoto(orderId, driver.id, input.pickup_details);
      const { view, rainAsset } = await db.transaction(async (tx) => {
        let rainAsset: string | null = null;
        let order = await ownOrder(tx, orderId, driver.id, true);
        if (input.expected_version !== undefined && input.expected_version !== order.stateVersion) throw new AppError(409, 'ORDER_VERSION_CONFLICT', 'Order sudah berubah. Muat ulang lalu coba lagi.', { current_version: order.stateVersion });
        const expected = nextProgressFor(order);
        if (!expected || input.progress_type !== expected) {
          throw new AppError(422, 'ORDER_INVALID_STATE', expected ? 'Tahap berikutnya harus ' + expected + '.' : 'Order sudah berada pada status akhir.', { current_status: order.status, allowed_actions: expected ? [expected] : [] });
        }
        // Outlet Menyusul (Cak Ed, 29 Nov 2026): while the outlet is not set, or waits for Admin OPS, the driver can only search.
        if (input.progress_type !== 'GOING_TO_PICKUP' && outletPending(order.pickupSnapshot)) throw new AppError(422, 'OUTLET_PENDING', 'Tetapkan outlet dulu sebelum melanjutkan progress.', { current_status: order.status });
        if (outletAwaitingApproval(order.pickupSnapshot)) throw new AppError(422, 'OUTLET_APPROVAL_PENDING', 'Outlet menunggu persetujuan Admin OPS karena ongkir naik. Tunggu atau hubungi Admin.', { current_status: order.status });
        // Jeda antar progress (Cak Ed, 22 Nov 2026): the length is never shown to the driver, only the appeal. A step saved on the phone
        // without signal is exempt: its real time is only known on the phone and the queue sends the steps back to back.
        if (!input.queued) {
          const wait = await progressWaitSeconds(tx, order, input.progress_type);
          if (wait > 0) throw new AppError(422, 'PROGRESS_TOO_SOON', 'Sesuaikan progress dengan kondisi lapangan.', { retry_after_seconds: wait });
        }
        // Validasi Region (Cak Ed, 30 Nov 2026): Tiba, Pesanan Diambil and Selesai pressed in another region ask the driver which region is right; the answer
        // carries on and stays recorded for Admin. A step saved offline is only recorded, and no GPS or an unmapped place never asks.
        // Akun Uji Coba (Cak Ed, 30 Nov 2026): Owner, Admin OPS and HRD test orders from the office, so no region is checked for them.
        const regionPlace = regionPlaceFor(order, input.progress_type);
        const region = regionPlace && !regionCheckExempt(actor.roleCodes, driver) ? await validateRegion(tx, order, regionPlace, input, input.progress_type, { id: driver.id, userId: actor.user.id }, requestId) : null;
        if (region?.ask) {
          const { order_regions: own, found, distance_m, accuracy_m } = region.check;
          throw new AppError(422, 'REGION_MISMATCH', 'Posisi Anda terbaca di ' + found.join(' / ') + (distance_m ? ', ' + distanceText(distance_m) : '') + ' dari region order (' + own.join(' / ') + '). Pilih region yang benar untuk melanjutkan.',
            { target: regionPlace!.target, place_index: regionPlace!.place_index, order_regions: own, found, distance_m: distance_m ?? null, accuracy_m: accuracy_m ?? null });
        }
        // A replaced region priced the order again; the step goes on from the order as it is now.
        if (region?.check.repriced) order = await ownOrder(tx, orderId, driver.id, true);
        const regionNow = region && afterAnswer(region.check);
        const regionNote = regionNow ? { region_check: regionNow.result, ...(regionNow.result === 'BERBEDA' && regionNow.distance_m && !regionNow.repriced ? { region_distance_m: regionNow.distance_m } : {}) } : regionPlace ? { region_check: 'DIKECUALIKAN' } : {};
        const now = new Date();
        const isRandomOrder = (order.pricingSnapshot as { service?: { code?: string } } | null)?.service?.code === 'ED_RANDOM';
        // Ed-Random: the photo of the result is required to finish (Cak Ed, 9 Des 2026).
        if (isRandomOrder && input.progress_type === 'COMPLETED' && !uploaded) throw new AppError(422, 'EVIDENCE_REQUIRED', 'Foto bukti hasil wajib untuk menyelesaikan order.', { field: 'evidence_photo' });
        // Tarik/Setor Tunai: a Tarik leaves with the cash only after the customer's transfer is on record, and every order ends with a photo
        // (Setor: bukti transfer the customer reads on their invoice; Tarik: the handover).
        const cashOrder = order.cashDetail as CashDetail | null;
        if (cashOrder?.handler === 'ADMIN' && cashOrder.kind === 'TARIK' && input.progress_type === 'GOING_TO_PICKUP' && !cashOrder.admin_proof_file_id) throw new AppError(422, 'ADMIN_TRANSFER_PENDING', 'Tunggu Admin mentransfer uang ke rekening Anda, lalu ambil tunainya.');
        if (cashOrder && !cashOrder.handler && input.progress_type === 'GOING_TO_PICKUP') throw new AppError(422, 'CASH_HANDLER_REQUIRED', 'Pilih dulu siapa yang menangani uangnya: Saya atau Admin.', { field: 'handler' });
        const needsTransfer = cashOrder?.kind === 'TARIK' && input.progress_type === 'GOING_TO_PICKUP' && !cashOrder.proof_file_id;
        if (needsTransfer && !uploaded) throw new AppError(422, 'EVIDENCE_REQUIRED', 'Foto bukti transfer dari pelanggan wajib sebelum uang diantar.', { field: 'evidence_photo' });
        if (cashOrder && input.progress_type === 'COMPLETED' && !uploaded) throw new AppError(422, 'EVIDENCE_REQUIRED', cashOrder.kind === 'SETOR' ? (cashOrder.handler === 'ADMIN' ? 'Foto bukti setor ke Rekening Cak Ed wajib untuk menyelesaikan order.' : 'Foto bukti transfer wajib untuk menyelesaikan order.') : 'Foto serah terima uang wajib untuk menyelesaikan order.', { field: 'evidence_photo' });
        const evidence = uploaded ? await insertOrderImage(tx, uploaded, order.id, actor.user.id, requestId) : null;
        if (needsTransfer) {
          await tx.update(orders).set({ cashDetail: { ...cashOrder, proof_file_id: evidence } }).where(eq(orders.id, order.id));
          if (order.paymentMethod === 'BANK_TRANSFER') {
            await tx.update(payments).set({ proofAssetId: evidence, status: 'SUBMITTED', updatedAt: new Date() }).where(eq(payments.orderId, order.id));
            await tx.update(orders).set({ paymentStatus: 'SUBMITTED' }).where(eq(orders.id, order.id));
          }
        }
        // A step saved without signal carries how long it waited on the phone, so the charge tunggu uses the time it was pressed. An age, not
        // a clock time, so a wrong phone clock changes nothing; never earlier than the step before it.
        let pressedAt: string | undefined;
        if (input.queued && input.waited_seconds) {
          const [before] = await tx.select({ step: orderEvents.toStatus, at: orderEvents.occurredAt, metadata: orderEvents.metadata }).from(orderEvents).where(and(eq(orderEvents.orderId, order.id), eq(orderEvents.eventType, 'order.progress'))).orderBy(desc(orderEvents.occurredAt)).limit(1);
          pressedAt = new Date(Math.max(now.getTime() - input.waited_seconds * 1000, before ? pressTime(before) : new Date(order.createdAt).getTime())).toISOString();
        }
        const completed = input.progress_type === 'COMPLETED';
        // Several outlets: the step names the outlet it is for; `doneBeforeStop` counts the outlets picked up before this step.
        const doneBeforeStop = (order.pickupSnapshot as PickupSnapshot)?.picked_stops ?? 0;
        const multiStop = pickupStops(order.pickupSnapshot as PickupSnapshot) > 1 && ['GOING_TO_PICKUP', 'ARRIVED_PICKUP', 'PICKED_UP'].includes(input.progress_type);
        // Every PICKED_UP counts one outlet as picked up; the next step is the next outlet until all are done (Owner, 6 Okt 2026).
        const pickupNext = input.progress_type === 'PICKED_UP' ? { ...(order.pickupSnapshot as Record<string, unknown>), picked_stops: ((order.pickupSnapshot as PickupSnapshot)?.picked_stops ?? 0) + 1 }
          : input.progress_type === 'GOING_TO_PICKUP' && outletPending(order.pickupSnapshot) ? { ...(order.pickupSnapshot as Record<string, unknown>), search_started_at: now.toISOString() } : null;
        const [updated] = await tx.update(orders).set({ status: input.progress_type, stateVersion: order.stateVersion + 1, updatedAt: now, ...(completed ? { completedAt: now } : {}), ...(pickupNext ? { pickupSnapshot: pickupNext } : {}) }).where(eq(orders.id, order.id)).returning();
        emit('orders', [keys.order(order.id), keys.driver(order.assignedDriverId ?? ''), keys.staff]);
        if (completed) emit('cue_order_completed', [keys.driver(order.assignedDriverId ?? ''), keys.staff]);
        if (input.progress_type in PROGRESS_PHRASES) emit('cue_driver_progress', [keys.staff], { key: input.progress_type, text: 'Driver ' + (driver.username ?? driver.driverCode) + ' ' + PROGRESS_PHRASES[input.progress_type as keyof typeof PROGRESS_PHRASES] });
        await tx.insert(orderEvents).values({ orderId: order.id, eventType: 'order.progress', fromStatus: order.status, toStatus: input.progress_type, actorType: 'DRIVER', actorId: actor.user.id, source: 'DRIVER', occurredAt: now, metadata: { note: input.note ?? null, evidence_file_id: evidence, ...(pressedAt ? { pressed_at: pressedAt } : {}), ...regionNote, ...(multiStop ? { stop: pickupNames(order.pickupSnapshot as PickupSnapshot)[doneBeforeStop] ?? null } : {}) } });
        // Cak Ed, 23 Nov 2026: every progress press keeps the driver's position for Admin to check; the driver is never told and a missing GPS never blocks the step.
        // No fix from the phone: the last location ping (5 minutes at most) stands in, else the row is kept without a point ("lokasi tidak tersedia").
        let spot: { lat: string; lng: string; accuracy: number | null; source: string } | null = input.latitude !== undefined && input.longitude !== undefined ? { lat: input.latitude.toFixed(6), lng: input.longitude.toFixed(6), accuracy: input.accuracy_m ?? null, source: 'DRIVER' } : null;
        if (!spot) {
          const [ping] = await tx.select({ lat: driverLocations.latitude, lng: driverLocations.longitude, accuracy: driverLocations.accuracyM, at: driverLocations.recordedAt }).from(driverLocations).where(eq(driverLocations.driverId, driver.id));
          if (ping && now.getTime() - new Date(ping.at).getTime() <= 5 * 60_000) spot = { lat: String(ping.lat), lng: String(ping.lng), accuracy: ping.accuracy ?? null, source: 'LAST_PING' };
        }
        // Cak Ed, 23 Nov 2026: Tiba, Pesanan Diambil and Menuju Tujuan may share one spot; any other neighbouring pair at one spot (e.g. Menuju Pickup and Tiba) is an anomaly for Admin OPS, HRD and Owner.
        if (spot && !multiStop) {
          const [before] = await tx.select({ step: driverProgressSnapshots.progressType, lat: driverProgressSnapshots.latitude, lng: driverProgressSnapshots.longitude }).from(driverProgressSnapshots)
            .where(and(eq(driverProgressSnapshots.orderId, order.id), isNotNull(driverProgressSnapshots.latitude), isNotNull(driverProgressSnapshots.longitude))).orderBy(desc(driverProgressSnapshots.recordedAt)).limit(1);
          if (before && sameSpotAnomaly(before.step, input.progress_type, distanceMeters({ lat: Number(before.lat), lng: Number(before.lng) }, { lat: Number(spot.lat), lng: Number(spot.lng) }), await loadSameSpotRadius(tx))) {
            await queueAdminNotice(tx, {
              permission: 'orders.correct', template: 'ADMIN_SAME_SPOT', pushTitle: 'Order Anomali: Lokasi Progress Sama', pushBody: 'Order ' + order.orderCode + ': progress berurutan di lokasi yang sama.',
              path: '/order?q=' + encodeURIComponent(order.orderCode), dedupeKey: 'same-spot:' + order.id + ':' + input.progress_type, entityType: 'order', entityId: order.id,
              values: { nama: driver.username ?? driver.driverCode, kode_order: order.orderCode, progress_sebelum: PROGRESS_LABELS[before.step] ?? before.step, progress_sesudah: PROGRESS_LABELS[input.progress_type] ?? input.progress_type },
            });
          }
        }
        await tx.insert(driverProgressSnapshots).values({ orderId: order.id, driverId: driver.id, progressType: input.progress_type, latitude: spot?.lat ?? null, longitude: spot?.lng ?? null, accuracyM: spot?.accuracy ?? null, evidenceAssetId: evidence, source: spot?.source ?? 'UNAVAILABLE', recordedAt: now });
        if (input.progress_type === 'PICKED_UP') {
          const details = input.pickup_details;
          if (details) rainAsset = await recordManualRain(tx, order, details, rainPhoto, driver, actor.user.id, requestId, now);
          if (details?.item_description !== undefined) await tx.update(orders).set({ itemDescription: details.item_description, updatedAt: now }).where(eq(orders.id, order.id));
          await settleOrderCharges(tx, order, requestId, now, { actorId: actor.user.id, order_count: details?.order_count, item_count: details?.item_count, rain: details?.rain, round_trip: details?.round_trip, parking_amount: details?.parking_amount, parking_by_place: details?.parking_by_place, order_unit: details?.order_unit, goods: details?.goods, item_check: details?.item_check, purchases: details?.purchases }, uploadedPickupItemCheck);
        }
        if (completed && cashOrder?.handler === 'ADMIN' && cashOrder.kind === 'SETOR') await noticeCashTransfer(tx, updated!, driver.username ?? driver.driverCode, 'driver sudah menyetor ke ' + (cashOrder.deposit_account ?? 'Rekening Cak Ed') + '. Transfer Rp' + cashOrder.amount.toLocaleString('id-ID') + ' ke ' + cashAccountText(cashOrder) + '.');
        if (completed && isRandomOrder) await settleOrderCharges(tx, order, requestId, now, { actorId: actor.user.id, finishing: true, keep_window: true }, null);
        if (completed) await tx.update(invoices).set({ status: 'FINAL', finalizedAt: now, updatedAt: now }).where(and(eq(invoices.orderId, order.id), eq(invoices.status, 'DRAFT')));
        // Cash is collected by the driver at the door, so a completed COD order is settled; transfers are settled when Finance pays the claim.
        if (completed && order.paymentMethod === 'CASH_COD') {
          await tx.update(payments).set({ status: 'VERIFIED', updatedAt: now }).where(eq(payments.orderId, order.id));
          await tx.update(orders).set({ paymentStatus: 'VERIFIED' }).where(eq(orders.id, order.id));
        }
        if (region) await keepRegionCheck(tx, order.id, region.check, region.known);
        // Titik dan region outlet dari order yang berjalan (Cak Ed, 30 Nov 2026): the position pressed at the pickup fills an outlet that has none yet.
        // Not from a position outside the region of the outlet, nor from an Akun Uji Coba that presses its steps in the office.
        if ((input.progress_type === 'ARRIVED_PICKUP' || input.progress_type === 'PICKED_UP') && input.latitude !== undefined && input.longitude !== undefined && !input.queued && regionNow && regionNow.result !== 'BERBEDA') {
          await learnOutletPosition(tx, order.pickupSnapshot, { latitude: input.latitude, longitude: input.longitude, accuracy_m: input.accuracy_m }, { userId: actor.user.id, driverId: driver.id }, order.id);
        }
        await pushOrderProgress(tx, order, input.progress_type);
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'order.progressed', entityType: 'order', entityId: order.id, before: { status: order.status }, after: { status: input.progress_type } });
        if (completed) {
          await syncDriverState(tx, driver.id);
          // Ed-Random is priced for the last time just above, so its commission and discount are read again.
          const [settled] = isRandomOrder ? await tx.select().from(orders).where(eq(orders.id, order.id)) : [order];
          await postOrderSettlement(tx, settled ?? order, { userId: actor.user.id }, now);
          if (order.boncenganDriverId) {
            await syncDriverState(tx, order.boncenganDriverId);
            // The second driver's saldo is only checked when tagged; by completion it may have dropped. The order must still finish
            // (the customer is waiting and the cash split is already done), so the commission is taken and a negative result is recorded
            // for Admin, while syncDriverState above moves the driver to BREAK at the minimum-saldo limit.
            const [partner] = await tx.select({ balance: drivers.balanceAmount }).from(drivers).where(eq(drivers.id, order.boncenganDriverId));
            if (partner && partner.balance < 0) await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'order.boncengan_balance_negative', entityType: 'order', entityId: order.id, after: { boncengan_driver_id: order.boncenganDriverId, balance: partner.balance } });
          }
          await evaluateAfterCompletion(tx, { id: order.id, customerId: order.customerId }, requestId);
          await flagCompletion(tx, order, driver.id, actor.user.id, input, requestId);
        }
        return { view: summary(updated!, null), rainAsset };
      });
      checkRainPhoto(view, rainAsset, rainPhoto);
      if (input.progress_type === 'GOING_TO_PICKUP') void rain.identify(orderId, driver.id, 'GOING_TO_PICKUP', phoneOf(input));
      return view;
    },

    /**
     * Validasi Region button: the driver checks on the spot that the place lies in the order's region (Cak Ed, 30 Nov 2026), and may answer or correct
     * the region there. Pressed on the road, a position elsewhere is only told to the driver, not kept: they are simply not there yet.
     */
    async regionCheck(principal: Principal, orderId: string, input: RegionInput & { latitude: number; longitude: number }, requestId: string) {
      const { actor, driver } = await requireOwnDriver(db, principal, 'orders.progress.own');
      if (regionCheckExempt(actor.roleCodes, driver)) throw new AppError(422, 'REGION_CHECK_EXEMPT', 'Akun uji coba tidak perlu validasi region.');
      return db.transaction(async (tx) => {
        const order = await ownOrder(tx, orderId, driver.id, true);
        const place = TERMINAL.includes(order.status as never) ? null : regionPlaceFor(order, null);
        if (!place) throw new AppError(422, 'ORDER_INVALID_STATE', 'Order sudah selesai.', { current_status: order.status });
        // Outlet Menyusul: no outlet yet, or Admin OPS is still weighing the ongkir of its region.
        if (outletPending(order.pickupSnapshot)) throw new AppError(422, 'OUTLET_PENDING', 'Tetapkan outlet dulu sebelum validasi region.', { current_status: order.status });
        if (outletAwaitingApproval(order.pickupSnapshot)) throw new AppError(422, 'OUTLET_APPROVAL_PENDING', 'Outlet menunggu persetujuan Admin OPS karena ongkir naik. Tunggu atau hubungi Admin.', { current_status: order.status });
        const { check, known, ask } = await validateRegion(tx, order, place, input, null, { id: driver.id, userId: actor.user.id }, requestId);
        if (!(ask && check.early)) {
          await keepRegionCheck(tx, order.id, check, known);
          emit('orders', [keys.order(order.id), keys.driver(driver.id), keys.staff]);
        }
        return { ...afterAnswer(check), ask };
      });
    },

    // ---- Cancellation -------------------------------------------------------------------------------
    async cancel(principal: Principal, orderId: string, input: { reason_code: string; note?: string | undefined; place_count?: number | undefined }, requestId: string) {
      const { actor, driver } = await requireOwnDriver(db, principal, 'orders.cancel.own');
      return db.transaction(async (tx) => {
        const order = await ownOrder(tx, orderId, driver.id, true);
        return summary(await cancelInTx(tx, order, input, { type: 'DRIVER', actorId: actor.user.id }, requestId), null);
      });
    },

    async adminCancelReasons(principal: Principal) {
      await authorize(db, principal.userId, principal.sessionId, 'orders.cancel.all');
      const rows = await db.select({ code: cancelReasons.code, label: cancelReasons.label, fee_percent: cancelReasons.feePercent, allowed: cancelReasons.allowedActors }).from(cancelReasons).where(eq(cancelReasons.status, 'ACTIVE')).orderBy(cancelReasons.sortOrder);
      return rows.filter((row) => row.allowed.split(',').includes('ADMIN')).map(({ allowed, ...rest }) => { void allowed; return rest; });
    },

    /** Admin cancellation: same reasons and fee rules as a driver cancellation, recorded as an ADMIN action. */
    async adminCancel(principal: Principal, orderId: string, input: { reason_code: string; note?: string | undefined }, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await authorize(tx, principal.userId, principal.sessionId, 'orders.cancel.all');
        const [order] = await tx.select().from(orders).where(and(eq(orders.id, orderId), isNull(orders.deletedAt))).for('update');
        if (!order) throw new AppError(404, 'NOT_FOUND', 'Order tidak ditemukan.');
        return summary(await cancelInTx(tx, order, input, { type: 'ADMIN', actorId: actor.user.id }, requestId), null);
      });
    },

    /** Limited correction of free-text fields while the order is open. Money, driver and status never change here. */
    async adminCorrect(principal: Principal, orderId: string, input: { customer_name?: string | undefined; pickup_address?: string | undefined; destination_address?: string | undefined; item_description?: string | null | undefined; notes?: string | null | undefined; reason: string }, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await authorize(tx, principal.userId, principal.sessionId, 'orders.correct');
        const [order] = await tx.select().from(orders).where(and(eq(orders.id, orderId), isNull(orders.deletedAt))).for('update');
        if (!order) throw new AppError(404, 'NOT_FOUND', 'Order tidak ditemukan.');
        if ((TERMINAL as readonly string[]).includes(order.status)) throw new AppError(422, 'ORDER_INVALID_STATE', 'Order yang sudah berstatus akhir tidak dapat dikoreksi.', { current_status: order.status });
        const pickup = order.pickupSnapshot as Record<string, unknown>;
        const destination = order.destinationSnapshot as Record<string, unknown>;
        const before = { customer_name: order.customerNameSnapshot, pickup_address: pickup.address, destination_address: destination.address, item_description: order.itemDescription, notes: order.notes };
        const now = new Date();
        const [updated] = await tx.update(orders).set({
          ...(input.customer_name ? { customerNameSnapshot: input.customer_name } : {}),
          ...(input.pickup_address ? { pickupSnapshot: { ...pickup, address: input.pickup_address } } : {}),
          ...(input.destination_address ? { destinationSnapshot: { ...destination, address: input.destination_address } } : {}),
          ...(input.item_description !== undefined ? { itemDescription: input.item_description } : {}), ...(input.notes !== undefined ? { notes: input.notes } : {}),
          stateVersion: order.stateVersion + 1, updatedAt: now,
        }).where(eq(orders.id, order.id)).returning();
        await tx.insert(orderEvents).values({ orderId: order.id, eventType: 'order.corrected', fromStatus: order.status, toStatus: order.status, actorType: 'ADMIN', actorId: actor.user.id, source: 'ADMIN', occurredAt: now, metadata: { reason: input.reason } });
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'order.corrected', entityType: 'order', entityId: order.id, before, after: { ...input } });
        return summary(updated!, null);
      });
    },

    /**
     * Charge hujan from the weather satellite (Cak Ed, 16, 22 and 29 Nov 2026; audit 22 Des 2026): the rain on this trip so far, shown to the driver at any
     * step. `apply` switches the charge on in one tap, once the order is picked up and only when the satellite saw rain; otherwise a photo is needed.
     */
    async checkRain(principal: Principal, orderId: string, input: { latitude?: number | undefined; longitude?: number | undefined; apply?: boolean | undefined }, requestId: string) {
      const { actor, driver } = await requireOwnDriver(db, principal, 'orders.progress.own');
      const running = await ownOrder(db, orderId, driver.id);
      if ((TERMINAL as readonly string[]).includes(running.status)) throw new AppError(422, 'ORDER_INVALID_STATE', 'Order sudah selesai.', { current_status: running.status });
      const assertOpen = (order: typeof running) => { if (!chargesOpen(order)) throw new AppError(422, 'ORDER_INVALID_STATE', 'Charge hujan bisa diaktifkan setelah pesanan diambil.', { current_status: order.status }); };
      if (input.apply) assertOpen(running);
      const { weather, step, step_at } = await rain.trip(running, driver.id, phoneOf(input));
      const found = { order_id: orderId, ...weather, reason: weather.available ? null : weather.basis ? 'NO_DATA' as const : 'NO_GPS' as const, step, step_at, applied: false };
      if (!input.apply) return found;
      if (!found.available) throw new AppError(422, 'RAIN_DATA_UNAVAILABLE', 'Data hujan satelit sedang tidak tersedia. Nyalakan charge hujan dengan foto.');
      if (!found.raining) throw new AppError(422, 'NOT_RAINING', 'Satelit tidak mencatat hujan di perjalanan ini. Nyalakan charge hujan dengan foto.', { level: found.level, nearest_km: found.nearest_km });
      return db.transaction(async (tx) => {
        const order = await ownOrder(tx, orderId, driver.id, true);
        assertOpen(order);
        const [invoice] = await tx.select({ status: invoices.status }).from(invoices).where(eq(invoices.orderId, order.id));
        if (invoice?.status === 'FINAL') throw new AppError(422, 'INVOICE_FINAL', 'Invoice sudah final dan tidak bisa diubah.');
        if (((order.pricingSnapshot as { inputs?: { rain?: boolean } } | null)?.inputs)?.rain) return found;
        const now = new Date();
        await settleOrderCharges(tx, order, requestId, now, { actorId: actor.user.id, rain: true }, null);
        await tx.insert(orderEvents).values({ orderId: order.id, eventType: 'order.rain_auto', fromStatus: order.status, toStatus: order.status, actorType: 'DRIVER', actorId: actor.user.id, source: 'SYSTEM', occurredAt: now, metadata: { weather, step, step_at, latitude: input.latitude ?? null, longitude: input.longitude ?? null } });
        emit('orders', [keys.order(order.id), keys.driver(driver.id), keys.staff]);
        return { ...found, applied: true };
      });
    },

    /**
     * Cadangan AI untuk foto nota yang tidak terbaca di HP (Cak Ed, 28 Des 2026). Hanya saran isian: tidak menyimpan apa pun, dan gagal atau
     * lambat cukup dijawab kosong supaya driver mengetik sendiri.
     */
    async readNota(principal: Principal, orderId: string, photo: string): Promise<NotaResult> {
      const { driver } = await requireOwnDriver(db, principal, 'orders.progress.own');
      const order = await ownOrder(db, orderId, driver.id);
      if (!['ASSIGNED', 'ACCEPTED', 'GOING_TO_PICKUP', 'ARRIVED_PICKUP'].includes(order.status)) throw new AppError(422, 'ORDER_INVALID_STATE', 'Nota hanya dibaca sebelum pesanan diambil.', { current_status: order.status });
      return sources.notaReader ? sources.notaReader.read(photo).catch(() => NOTA_UNREAD) : NOTA_UNREAD;
    },

    /** The AI's advice on a rain photo before the driver sends it; it never blocks the photo. */
    async checkRainPhoto(principal: Principal, orderId: string, photo: string) {
      const { driver } = await requireOwnDriver(db, principal, 'orders.progress.own');
      await ownOrder(db, orderId, driver.id);
      return rain.checkPhoto(photo);
    },

    /** Admin looks up the rain at every step of an order, also long after it is finished. */
    async rainEvidence(principal: Principal, orderId: string) {
      await authorize(db, principal.userId, principal.sessionId, 'orders.read.all');
      const [order] = await db.select({ id: orders.id }).from(orders).where(and(eq(orders.id, orderId), isNull(orders.deletedAt)));
      if (!order) throw new AppError(404, 'NOT_FOUND', 'Order tidak ditemukan.');
      return { rows: await rain.evidence(order.id) };
    },

    /** Fallback: the driver asks for the rain charge with a photo and the position; Ops Admin and HRD decide. */
    async requestRain(principal: Principal, orderId: string, input: { photo: string; latitude?: number | undefined; longitude?: number | undefined; note?: string | undefined }, requestId: string) {
      const { actor, driver } = await requireOwnDriver(db, principal, 'orders.progress.own');
      const uploaded = await uploadOrderImage(input.photo, 'rain_photo');
      return db.transaction(async (tx) => {
        const order = await ownOrder(tx, orderId, driver.id, true);
        if (!chargesOpen(order)) throw new AppError(422, 'ORDER_INVALID_STATE', 'Charge hujan bisa diajukan setelah pesanan diambil.', { current_status: order.status });
        if (((order.pricingSnapshot as { inputs?: { rain?: boolean } } | null)?.inputs)?.rain) throw new AppError(422, 'RAIN_ALREADY', 'Charge hujan sudah aktif di order ini.');
        const pending = await latestRainRequest(tx, order.id);
        if (pending?.status === 'PENDING') throw new AppError(409, 'RAIN_PENDING', 'Pengajuan charge hujan masih menunggu admin.');
        const now = new Date();
        const assetId = await insertOrderImage(tx, uploaded, order.id, actor.user.id, requestId);
        await tx.insert(orderEvents).values({ orderId: order.id, eventType: 'order.rain_requested', fromStatus: order.status, toStatus: order.status, actorType: 'DRIVER', actorId: actor.user.id, source: 'DRIVER', occurredAt: now, metadata: { asset_id: assetId, latitude: input.latitude ?? null, longitude: input.longitude ?? null, note: input.note ?? null } });
        await queueAdminNotice(tx, {
          permission: 'orders.correct', template: 'ADMIN_RAIN_REQUEST', pushTitle: 'Pengajuan Charge Hujan', pushBody: 'Order ' + order.orderCode + ' menunggu keputusan charge hujan.',
          path: '/order?q=' + encodeURIComponent(order.orderCode), dedupeKey: 'rain-request:' + order.id + ':' + now.getTime(), entityType: 'order', entityId: order.id,
          values: { nama: driver.username ?? driver.driverCode, kode_order: order.orderCode },
        });
        emit('orders', [keys.order(order.id), keys.driver(driver.id), keys.staff]);
        return { order_id: order.id, status: 'PENDING' };
      });
    },

    /**
     * HRD, Ops Admin and Owner switch the charge hujan of a running order on or off, with a reason (Cak Ed, 23 Nov 2026). Finished orders
     * keep using the 7-day correction; the order is re-priced and the driver is told.
     */
    async adminSetRain(principal: Principal, orderId: string, input: { rain: boolean; reason: string }, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await authorize(tx, principal.userId, principal.sessionId, 'orders.correct');
        const [order] = await tx.select().from(orders).where(and(eq(orders.id, orderId), isNull(orders.deletedAt))).for('update');
        if (!order) throw new AppError(404, 'NOT_FOUND', 'Order tidak ditemukan.');
        if (!chargesOpen(order)) throw new AppError(422, 'ORDER_INVALID_STATE', 'Charge hujan hanya bisa diubah setelah pesanan diambil dan sebelum selesai. Untuk order selesai gunakan Koreksi Order Selesai.', { current_status: order.status });
        const [invoice] = await tx.select({ status: invoices.status }).from(invoices).where(eq(invoices.orderId, order.id));
        if (invoice?.status === 'FINAL') throw new AppError(422, 'INVOICE_FINAL', 'Invoice sudah final dan tidak bisa diubah.');
        const current = Boolean(((order.pricingSnapshot as { inputs?: { rain?: boolean } } | null)?.inputs)?.rain);
        if (current === input.rain) throw new AppError(422, 'RAIN_UNCHANGED', 'Charge hujan sudah ' + (input.rain ? 'aktif' : 'tidak aktif') + ' di order ini.');
        const now = new Date();
        await settleOrderCharges(tx, order, requestId, now, { actorId: actor.user.id, rain: input.rain, keep_window: true }, null);
        await tx.insert(orderEvents).values({ orderId: order.id, eventType: 'order.rain_admin', fromStatus: order.status, toStatus: order.status, actorType: 'ADMIN', actorId: actor.user.id, source: 'ADMIN', occurredAt: now, metadata: { rain: input.rain, reason: input.reason } });
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'order.rain_admin', entityType: 'order', entityId: order.id, before: { rain: current }, after: { rain: input.rain, reason: input.reason } });
        if (order.assignedDriverId) {
          const [target] = await tx.select({ id: users.id, phone: users.whatsappNumber }).from(drivers).innerJoin(users, eq(users.id, drivers.userId)).where(eq(drivers.id, order.assignedDriverId));
          if (target) await notify(tx, { type: 'USER', id: target.id, phone: target.phone }, {
            kind: 'RAIN_REVIEWED', dedupeKey: 'rain-admin:' + order.id + ':' + now.getTime(), whatsappBody: 'Charge hujan order ' + order.orderCode + (input.rain ? ' dinyalakan' : ' dimatikan') + ' oleh admin. Alasan: ' + input.reason,
            pushTitle: input.rain ? 'Charge Hujan Dinyalakan' : 'Charge Hujan Dimatikan', pushBody: 'Order ' + order.orderCode, pushUrl: '/#/order/' + order.id, pushTag: 'rain-admin:' + order.id, entityType: 'order', entityId: order.id, ttlHours: 72,
          });
        }
        emit('orders', [keys.order(order.id), keys.driver(order.assignedDriverId ?? ''), keys.staff]);
        return { order_id: order.id, rain: input.rain };
      });
    },

    /** Ops Admin and HRD approve or reject the manual rain charge; approval switches the charge on and re-prices the order. */
    async reviewRain(principal: Principal, orderId: string, input: { approve: boolean; note?: string | undefined }, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await authorize(tx, principal.userId, principal.sessionId, 'orders.correct');
        const [order] = await tx.select().from(orders).where(and(eq(orders.id, orderId), isNull(orders.deletedAt))).for('update');
        if (!order) throw new AppError(404, 'NOT_FOUND', 'Order tidak ditemukan.');
        const request = await latestRainRequest(tx, order.id);
        if (request?.status !== 'PENDING') throw new AppError(422, 'NO_RAIN_REQUEST', 'Tidak ada pengajuan charge hujan yang menunggu.');
        const now = new Date();
        if (input.approve) {
          if (['COMPLETED', 'CANCELLED', 'FAILED'].includes(order.status)) assertCorrectionWindow(order, now);
          await settleOrderCharges(tx, order, requestId, now, { actorId: actor.user.id, rain: true, keep_window: true }, null);
        }
        await tx.insert(orderEvents).values({ orderId: order.id, eventType: 'order.rain_reviewed', fromStatus: order.status, toStatus: order.status, actorType: 'ADMIN', actorId: actor.user.id, source: 'ADMIN', occurredAt: now, metadata: { approved: input.approve, note: input.note ?? null } });
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'order.rain_reviewed', entityType: 'order', entityId: order.id, before: null, after: { approved: input.approve, note: input.note ?? null } });
        if (order.assignedDriverId) {
          const [target] = await tx.select({ id: users.id, phone: users.whatsappNumber }).from(drivers).innerJoin(users, eq(users.id, drivers.userId)).where(eq(drivers.id, order.assignedDriverId));
          if (target) await notify(tx, { type: 'USER', id: target.id, phone: target.phone }, {
            kind: 'RAIN_REVIEWED', dedupeKey: 'rain-reviewed:' + order.id + ':' + now.getTime(), whatsappBody: 'Pengajuan charge hujan order ' + order.orderCode + (input.approve ? ' disetujui.' : ' ditolak.') + (input.note ? ' Catatan: ' + input.note : ''),
            pushTitle: input.approve ? 'Charge Hujan Disetujui' : 'Charge Hujan Ditolak', pushBody: 'Order ' + order.orderCode, pushUrl: '/#/order/' + order.id, pushTag: 'rain-reviewed:' + order.id, entityType: 'order', entityId: order.id, ttlHours: 72,
          });
        }
        emit('orders', [keys.order(order.id), keys.driver(order.assignedDriverId ?? ''), keys.staff]);
        return { order_id: order.id, approved: input.approve };
      });
    },

    /**
     * Ops Admin and HRD correct a completed order's ongkir, charges and parkir within 7 days (Cak Ed, 16 Nov 2026, poin 9). The driver's saldo follows the new
     * commission; the difference with the customer is settled by the driver directly, who confirms it in the app. The company bears nothing.
     */
    async correctCompleted(principal: Principal, orderId: string, input: CompletedCorrectionInput, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await authorize(tx, principal.userId, principal.sessionId, 'orders.correct');
        const approver = (await accessContext(tx, actor.user.id, principal.sessionId)).permissionKeys.includes('settlements.adjust');
        const [order] = await tx.select().from(orders).where(and(eq(orders.id, orderId), isNull(orders.deletedAt))).for('update');
        if (!order) throw new AppError(404, 'NOT_FOUND', 'Order tidak ditemukan.');
        if (order.status !== 'COMPLETED') throw new AppError(422, 'ORDER_INVALID_STATE', 'Koreksi ini hanya untuk order yang sudah selesai.', { current_status: order.status });
        const now = new Date();
        assertCorrectionWindow(order, now);
        // N12 (audit 21 Nov, Cak Ed option A, 29 Nov 2026): a change of the ongkir above both Rp10.000 and 20% of the current figure by Ops Admin or HRD
        // waits for a second approval (Admin Finance or Owner); smaller changes, and any change by Finance or Owner, apply at once.
        const feeDiff = input.delivery_fee === undefined ? 0 : Math.abs(input.delivery_fee - order.deliveryFeeAmount);
        if (input.delivery_fee !== undefined && !approver && (feeDiff > CORRECTION_FEE_FREE_AMOUNT && feeDiff > order.deliveryFeeAmount * CORRECTION_FEE_FREE_PERCENT / 100)) {
          await tx.insert(orderEvents).values({ orderId: order.id, eventType: 'order.correction_requested', fromStatus: order.status, toStatus: order.status, actorType: 'ADMIN', actorId: actor.user.id, source: 'ADMIN', occurredAt: now, metadata: { delivery_fee: input.delivery_fee, current_fee: order.deliveryFeeAmount, reason: input.reason } });
          await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'order.correction_requested', entityType: 'order', entityId: order.id, before: { delivery_fee: order.deliveryFeeAmount }, after: { delivery_fee: input.delivery_fee, reason: input.reason } });
          const rest: CompletedCorrectionInput = { ...input, delivery_fee: undefined };
          if (rest.rain !== undefined || rest.round_trip !== undefined || rest.parking_amount !== undefined) await applyCompletedCorrection(tx, actor.user.id, order, rest, requestId, now);
          emit('orders', [keys.order(order.id), keys.staff]);
          return { ...summary((await tx.select().from(orders).where(eq(orders.id, order.id)))[0]!, null), pending_approval: true };
        }
        return applyCompletedCorrection(tx, actor.user.id, order, input, requestId, now);
      });
    },

    /** Second approval of a held ongkir correction: Admin Finance or Owner (N12). */
    async reviewCorrection(principal: Principal, orderId: string, input: { decision: 'APPROVE' | 'REJECT'; note?: string | undefined }, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await authorize(tx, principal.userId, principal.sessionId, 'settlements.adjust');
        const [order] = await tx.select().from(orders).where(and(eq(orders.id, orderId), isNull(orders.deletedAt))).for('update');
        if (!order) throw new AppError(404, 'NOT_FOUND', 'Order tidak ditemukan.');
        const trail = await tx.select({ type: orderEvents.eventType, at: orderEvents.occurredAt, metadata: orderEvents.metadata }).from(orderEvents).where(and(eq(orderEvents.orderId, order.id), inArray(orderEvents.eventType, ['order.correction_requested', 'order.correction_approved', 'order.correction_rejected']))).orderBy(desc(orderEvents.occurredAt), desc(orderEvents.id)).limit(1);
        const last = trail[0];
        if (!last || last.type !== 'order.correction_requested') throw new AppError(422, 'NO_PENDING_CORRECTION', 'Tidak ada koreksi ongkir yang menunggu persetujuan.');
        const asked = last.metadata as { delivery_fee: number; reason: string };
        const now = new Date();
        if (input.decision === 'APPROVE') {
          if (order.status !== 'COMPLETED') throw new AppError(422, 'ORDER_INVALID_STATE', 'Koreksi ini hanya untuk order yang sudah selesai.', { current_status: order.status });
          assertCorrectionWindow(order, now);
        }
        await tx.insert(orderEvents).values({ orderId: order.id, eventType: input.decision === 'APPROVE' ? 'order.correction_approved' : 'order.correction_rejected', fromStatus: order.status, toStatus: order.status, actorType: 'ADMIN', actorId: actor.user.id, source: 'ADMIN', occurredAt: now, metadata: { delivery_fee: asked.delivery_fee, note: input.note ?? null } });
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: input.decision === 'APPROVE' ? 'order.correction_approved' : 'order.correction_rejected', entityType: 'order', entityId: order.id, after: { delivery_fee: asked.delivery_fee, note: input.note ?? null } });
        if (input.decision === 'REJECT') { emit('orders', [keys.order(order.id), keys.staff]); return summary(order, null); }
        return applyCompletedCorrection(tx, actor.user.id, order, { delivery_fee: asked.delivery_fee, reason: asked.reason + ' (disetujui)' }, requestId, now);
      });
    },

    /** The driver confirms the correction and that the difference was settled with the customer; Ops Admin and HRD see it in the order history. */
    async confirmCorrection(principal: Principal, orderId: string, requestId: string) {
      const { actor, driver } = await requireOwnDriver(db, principal, 'orders.read.own');
      return db.transaction(async (tx) => {
        const order = await ownOrder(tx, orderId, driver.id, true);
        const [asked] = await tx.select({ at: orderEvents.occurredAt }).from(orderEvents).where(and(eq(orderEvents.orderId, order.id), eq(orderEvents.eventType, 'order.corrected_completed'))).orderBy(desc(orderEvents.occurredAt)).limit(1);
        if (!asked) throw new AppError(422, 'NO_CORRECTION', 'Order ini tidak punya koreksi untuk dikonfirmasi.');
        const [done] = await tx.select({ at: orderEvents.occurredAt }).from(orderEvents).where(and(eq(orderEvents.orderId, order.id), eq(orderEvents.eventType, 'order.correction_confirmed'), gte(orderEvents.occurredAt, asked.at))).limit(1);
        if (done) return { order_id: order.id, confirmed: true };
        const now = new Date();
        await tx.insert(orderEvents).values({ orderId: order.id, eventType: 'order.correction_confirmed', fromStatus: order.status, toStatus: order.status, actorType: 'DRIVER', actorId: actor.user.id, source: 'DRIVER', occurredAt: now, metadata: {} });
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'order.correction_confirmed', entityType: 'order', entityId: order.id });
        emit('orders', [keys.order(order.id), keys.driver(driver.id), keys.staff]);
        return { order_id: order.id, confirmed: true };
      });
    },

    /** Minimal manual dispatch (Owner decision, 27 Sep 2026): Admin picks one driver for an order that has none yet
     * (today, only WAITING_ADMIN orders from the Customer portal). The automatic offer/broadcast/FIFO dispatch from
     * AGENTS.md §5.3 stays deferred; this only covers the "Admin Operasional may... Change Driver" capability. */
    async adminAssignDriver(principal: Principal, orderId: string, driverId: string, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await authorize(tx, principal.userId, principal.sessionId, 'orders.correct');
        const [order] = await tx.select().from(orders).where(and(eq(orders.id, orderId), isNull(orders.deletedAt))).for('update');
        if (!order) throw new AppError(404, 'NOT_FOUND', 'Order tidak ditemukan.');
        if (order.status !== 'WAITING_ADMIN' || order.assignedDriverId) throw new AppError(422, 'ORDER_INVALID_STATE', 'Order ini sudah punya driver atau bukan status menunggu admin.', { current_status: order.status });
        if (await hasLiveOffer(tx, order.id)) throw new AppError(422, 'ORDER_BEING_OFFERED', 'Order ini sedang ditawarkan ke driver. Tunggu jawabannya beberapa detik lagi.');
        await closeDispatch(tx, order.id);
        return summary(await assignWithGroup(tx, order, driverId, { type: 'ADMIN', userId: actor.user.id }, requestId), null);
      });
    },
    /** Dispatch: the driver accepted the offer. Same checks and side effects as Tugaskan Driver, so the STAY queue stays in sync. */
    async assignFromOffer(tx: Transaction, order: typeof orders.$inferSelect, driverId: string, actorUserId: string, requestId: string): Promise<void> {
      await assignWithGroup(tx, order, driverId, { type: 'DRIVER', userId: actorUserId }, requestId);
    },

    // ---- Admin reads --------------------------------------------------------------------------------
    async adminList(principal: Principal, query: { status?: 'ACTIVE' | 'COMPLETED' | 'CANCELLED' | 'WAITING_ADMIN' | undefined; scope?: 'PANEL_TODAY' | undefined; driver_id?: string | undefined; customer_id?: string | undefined; q?: string | undefined; region_check?: RegionFilter | undefined; limit: number; cursor?: string | undefined; page?: number | undefined } & OrderFilter) {
      const actor = await authorize(db, principal.userId, principal.sessionId, 'orders.read.all');
      const cursor = decodeCursor(query.cursor);
      const term = query.q ? '%' + query.q.replace(/[%_\\]/g, '\\$&') + '%' : null;
      const statusFilter = query.status === 'ACTIVE' ? notInArray(orders.status, [...TERMINAL]) : query.status ? eq(orders.status, query.status) : undefined;
      // Panel Status (Cak Ed, 30 Des 2026): today's orders, plus bookings still ahead and anything unfinished from an
      // earlier shift/day. Yesterday's finished orders never clutter the panel.
      const todayStart = new Date(businessDate() + 'T00:00:00+07:00');
      const tomorrowStart = new Date(todayStart.getTime() + 86_400_000);
      const panelToday = query.scope === 'PANEL_TODAY' ? or(
        and(gte(orders.createdAt, todayStart), lt(orders.createdAt, tomorrowStart)),
        and(notInArray(orders.status, [...TERMINAL]), or(lt(orders.createdAt, todayStart), gte(orders.scheduledPickupAt, todayStart))),
      ) : undefined;
      const rows = await db.select({ order: orders, invoiceNumber: invoices.invoiceNumber, invoiceStatus: invoices.status, driverName: users.displayName, driverUsername: drivers.username, driverCode: drivers.driverCode, serviceName: serviceTypes.name })
        .from(orders).innerJoin(serviceTypes, eq(serviceTypes.id, orders.serviceTypeId)).leftJoin(invoices, eq(invoices.orderId, orders.id)).leftJoin(drivers, eq(drivers.id, orders.assignedDriverId)).leftJoin(users, eq(users.id, drivers.userId))
        .where(and(isNull(orders.deletedAt), statusFilter, panelToday, orderFilterSql(query), regionFilterSql(query.region_check), query.driver_id ? eq(orders.assignedDriverId, query.driver_id) : undefined, query.customer_id ? eq(orders.customerId, query.customer_id) : undefined,
          term ? or(ilike(orders.orderCode, term), ilike(orders.customerNameSnapshot, term)) : undefined,
          cursor ? or(lt(orders.createdAt, new Date(cursor.t)), and(eq(orders.createdAt, new Date(cursor.t)), lt(orders.id, cursor.id))) : undefined))
        .orderBy(desc(orders.createdAt), desc(orders.id)).limit(query.limit + 1).offset(pageOffset(query));
      const finance = await seesFinance(db, actor.user.id, principal.sessionId);
      const scope = and(isNull(orders.deletedAt), panelToday, orderFilterSql(query), regionFilterSql(query.region_check), query.driver_id ? eq(orders.assignedDriverId, query.driver_id) : undefined, query.customer_id ? eq(orders.customerId, query.customer_id) : undefined, term ? or(ilike(orders.orderCode, term), ilike(orders.customerNameSnapshot, term)) : undefined);
      const byStatus = await countByColumn(db, orders, orders.status, scope);
      const sum = (keys: readonly string[]) => keys.reduce((total, key) => total + (byStatus[key] ?? 0), 0);
      const all = Object.keys(byStatus).reduce((total, key) => total + (byStatus[key] ?? 0), 0);
      return withStats(pageOf(rows.map((row) => ({ ...adminShape(summary(row.order, row.invoiceNumber ? { number: row.invoiceNumber, status: row.invoiceStatus! } : null), finance), driver_name: row.driverName, driver_username: row.driverUsername, driver_code: row.driverCode, service_name: row.serviceName, region_flags: regionFlags(row.order) })), query.limit, (row) => ({ t: new Date(row.created_at).toISOString(), id: row.id })), { counts: { ACTIVE: all - sum(TERMINAL), COMPLETED: sum(['COMPLETED']), CANCELLED: sum(['CANCELLED']), WAITING_ADMIN: sum(['WAITING_ADMIN']), ALL: all } });
    },

    async adminDetail(principal: Principal, orderId: string) {
      const actor = await authorize(db, principal.userId, principal.sessionId, 'orders.read.all');
      const [order] = await db.select().from(orders).where(and(eq(orders.id, orderId), isNull(orders.deletedAt)));
      if (!order) throw new AppError(404, 'NOT_FOUND', 'Order tidak ditemukan.');
      const detail = await orderDetail(db, order, await seesFinance(db, actor.user.id, principal.sessionId));
      const [driver] = order.assignedDriverId ? await db.select({ name: users.displayName, code: drivers.driverCode }).from(drivers).innerJoin(users, eq(users.id, drivers.userId)).where(eq(drivers.id, order.assignedDriverId)) : [];
      const [converter] = order.convertedByAdminId ? await db.select({ name: users.displayName }).from(users).where(eq(users.id, order.convertedByAdminId)) : [];
      return { ...detail, driver_name: driver?.name ?? null, driver_code: driver?.code ?? null, converted_by_name: converter?.name ?? null, progress_locations: await progressLocations(db, order),
        region_check_exempt: detail.events.some((event) => (event.metadata as { region_check?: string } | null)?.region_check === 'DIKECUALIKAN') };
    },
  };

  /** Where the driver stood at each progress press (Cak Ed, 23 Nov 2026). Staff-only: never part of the driver's own order view. The reference point is the outlet (when it has coordinates) for pickup steps and the customer's shared location for delivery steps. */
  async function progressLocations(store: Store, order: typeof orders.$inferSelect) {
    const rows = await store.select({ id: driverProgressSnapshots.id, step: driverProgressSnapshots.progressType, lat: driverProgressSnapshots.latitude, lng: driverProgressSnapshots.longitude, accuracy: driverProgressSnapshots.accuracyM, source: driverProgressSnapshots.source, at: driverProgressSnapshots.recordedAt })
      .from(driverProgressSnapshots).where(eq(driverProgressSnapshots.orderId, order.id)).orderBy(driverProgressSnapshots.recordedAt);
    const pickup = order.pickupSnapshot as { latitude?: number | null; longitude?: number | null } | null;
    const outlet = pickup?.latitude != null && pickup?.longitude != null ? { label: 'Outlet Pickup', latitude: Number(pickup.latitude), longitude: Number(pickup.longitude) } : null;
    const customer = order.customerSharedAt && order.customerSharedLat !== null && order.customerSharedLng !== null ? { label: 'Lokasi Dibagikan Pelanggan', latitude: Number(order.customerSharedLat), longitude: Number(order.customerSharedLng) } : null;
    return rows.map((row) => {
      const point = row.lat !== null && row.lng !== null ? { latitude: Number(row.lat), longitude: Number(row.lng) } : null;
      const reference = ['GOING_TO_PICKUP', 'ARRIVED_PICKUP', 'PICKED_UP'].includes(row.step) ? outlet : ['GOING_TO_CUSTOMER', 'ARRIVED_CUSTOMER', 'COMPLETED'].includes(row.step) ? customer : null;
      return { id: row.id, progress_type: row.step, recorded_at: row.at, latitude: point?.latitude ?? null, longitude: point?.longitude ?? null, accuracy_m: row.accuracy, source: row.source, reference, distance_m: point && reference ? Math.round(distanceMeters({ lat: point.latitude, lng: point.longitude }, { lat: reference.latitude, lng: reference.longitude })) : null };
    });
  }

  async function seesFinance(store: Store, userId: string, sessionId: string): Promise<boolean> {
    const context = await accessContext(store, userId, sessionId);
    return context.permissionKeys.includes('settlements.read.all');
  }

  /** Ops Admin must not see internal finance detail (RBAC.md §8.2): commission stays with finance and the driver. */
  function adminShape<T extends { commission_percent: number; commission_amount: number }>(view: T, finance: boolean) {
    if (finance) return view;
    const { commission_percent, commission_amount, ...rest } = view;
    void commission_percent; void commission_amount;
    return rest;
  }

  async function orderDetail(store: Store, order: typeof orders.$inferSelect, includeCommission: boolean) {
    const [invoice] = await store.select().from(invoices).where(eq(invoices.orderId, order.id));
    const items = invoice ? await store.select({ kind: invoiceItems.kind, label: invoiceItems.label, amount: invoiceItems.amount }).from(invoiceItems).where(eq(invoiceItems.invoiceId, invoice.id)).orderBy(invoiceItems.sortOrder) : [];
    const purchases = await store.select({ name: orderItems.nameSnapshot, quantity: orderItems.quantity, unit: orderItems.unit, service_code: orderItems.serviceCode, amount: orderItems.subtotal }).from(orderItems).where(and(eq(orderItems.orderId, order.id), eq(orderItems.productType, 'PURCHASE')));
    // Poin 13: what the customer ordered from the Marketplace is fixed; the driver only adds to it. These rows are shown read-only at pickup.
    const fixedItems = order.merchantBranchId
      ? await store.select({ name: orderItems.nameSnapshot, quantity: orderItems.quantity, amount: orderItems.subtotal }).from(orderItems).where(and(eq(orderItems.orderId, order.id), ne(orderItems.productType, 'PURCHASE')))
      : [];
    const events = await store.select({ id: orderEvents.id, event_type: orderEvents.eventType, from_status: orderEvents.fromStatus, to_status: orderEvents.toStatus, actor_type: orderEvents.actorType, occurred_at: orderEvents.occurredAt, metadata: orderEvents.metadata })
      .from(orderEvents).where(and(eq(orderEvents.orderId, order.id), notInArray(orderEvents.eventType, ['order.rain_identified', 'order.rain_photo_checked']))).orderBy(orderEvents.occurredAt);
    const [payment] = await store.select({ status: payments.status, method: payments.method, proof_file_id: payments.proofAssetId, claim_status: payments.claimStatus }).from(payments).where(eq(payments.orderId, order.id));
    const [service] = await store.select({ service_family: serviceTypes.serviceFamily }).from(serviceTypes).where(eq(serviceTypes.id, order.serviceTypeId));
    const base = summary(order, invoice ? { number: invoice.invoiceNumber, status: invoice.status } : null);
    const shaped = includeCommission ? base : adminShape(base, false);
    const cash = await cashWithAccount(store, order);
    const checkRows = await store.select().from(orderItemChecks).where(eq(orderItemChecks.orderId, order.id)).orderBy(orderItemChecks.recipientIndex);
    const itemChecks = checkRows.map((check) => ({ recipient_index: check.recipientIndex, photo_file_id: check.photoAssetId, size_class: check.sizeClass, length_cm: Number(check.lengthCm), width_cm: Number(check.widthCm), height_cm: Number(check.heightCm), weight_kg: Number(check.weightKg), volumetric_kg: Number(check.volumetricKg), dimension_charge: check.dimensionCharge, weight_charge: check.weightCharge, charge_amount: check.chargeAmount }));
    const itemCheck = itemChecks[0] ?? null;
    const customerLocation = order.customerSharedAt ? { latitude: Number(order.customerSharedLat), longitude: Number(order.customerSharedLng), shared_at: order.customerSharedAt } : null;
    // Rain, PP and parking as last saved, so the order detail's charge card shows the right switches (Owner, 6 Okt 2026).
    const savedInputs = ((order.pricingSnapshot as { inputs?: { rain?: boolean; round_trip?: boolean; parking_amount?: number } } | null)?.inputs) ?? {};
    const chargeFlags = { rain: Boolean(savedInputs.rain), round_trip: Boolean(savedInputs.round_trip), parking_amount: savedInputs.parking_amount ?? 0 };
    const pickupSnap = order.pickupSnapshot as PickupSnapshot;
    const pickupTotal = pickupStops(pickupSnap);
    const pastPickup = ['PICKED_UP', 'GOING_TO_CUSTOMER', 'ARRIVED_CUSTOMER', 'COMPLETED'].includes(order.status);
    const pickupStopsInfo = { picked: pickupSnap?.picked_stops ?? (pastPickup ? pickupTotal : 0), total: pickupTotal, labels: pickupLabels(pickupSnap), names: pickupNames(pickupSnap), services: [pickupSnap?.service_code ?? null, ...(pickupSnap?.additional ?? []).map((place) => place.service_code ?? null)] };
    // Rute & Ongkir Tempat (Owner, 2 Nov 2026): Food, Shop and Send orders; Bike and Car have no added places.
    const planCode = (order.pricingSnapshot as { service?: { code?: string } } | null)?.service?.code;
    const routePlan = planCode === 'ED_BIKE' || planCode === 'ED_CAR' || isOnePlaceService(planCode) ? null : await routePlanOf(store, order).then(({ view }) => view, () => null);
    const feeTrail = [...events].reverse().find((entry) => ['order.correction_requested', 'order.correction_approved', 'order.correction_rejected'].includes(entry.event_type));
    const pendingFee = feeTrail?.event_type === 'order.correction_requested' ? { ...(feeTrail.metadata as { delivery_fee: number; current_fee: number; reason: string }), at: feeTrail.occurred_at } : null;
    // Validasi Region: every place with its check, read against the region it has now. `region_checks` is what an app opened before this release reads.
    const regionPlaceViews = regionPlacesView(order);
    const rainRequest = await latestRainRequest(store, order.id);
    const rainIdentified = await latestRainIdentified(store, order.id);
    return { ...shaped, cash, rain_identified: rainIdentified, rain_changes: await rainChanges(store, order.id), route_plan: routePlan, item_count: (order.pricingSnapshot as { inputs?: { item_count?: number } } | null)?.inputs?.item_count ?? 0, pickup_stops: pickupStopsInfo, charge_flags: chargeFlags, pending_fee_correction: pendingFee, rain_request: rainRequest ? { status: rainRequest.status, photo_file_id: rainRequest.assetId, requested_at: rainRequest.at } : null, service_family: service?.service_family ?? null, service_code: (order.pricingSnapshot as { service?: { code?: string } } | null)?.service?.code ?? null, customer_location: customerLocation, region_checks: Object.fromEntries(regionPlaceViews.flatMap((place) => (place.check ? [[place.key, place.check]] : []))), region_places: regionPlaceViews, item_check: itemCheck, item_checks: itemChecks, lines: items, purchases, fixed_items: fixedItems, events, payment: payment ?? null, pricing: (order.pricingSnapshot as { rates?: unknown; base_amount?: number } | null) };
  }
}

/**
 * Peta Region tahap B (Cak Ed, 29 Nov 2026): the map point of an order's destination, with the region its boundary says. region_source is MAP
 * when the region on the order is the one the point falls in, MANUAL when the admin kept or chose another one (the gap is checked in tahap C).
 */
async function destinationPoint(db: Database, destination: { region_name: string; latitude?: number | undefined; longitude?: number | undefined; accuracy_m?: number | undefined }) {
  if (destination.latitude === undefined || destination.longitude === undefined) return {};
  const found = await locate(db, destination.latitude, destination.longitude);
  const key = regionKey(destination.region_name);
  const inside = found.regions.find((item) => item.region_key === key) ?? found.regions[0] ?? null;
  return { latitude: destination.latitude, longitude: destination.longitude, ...(destination.accuracy_m !== undefined ? { accuracy_m: destination.accuracy_m } : {}),
    map_region: inside?.region_name ?? null, region_source: inside && inside.region_key === key ? 'MAP' : 'MANUAL' };
}

/** The order's cash data as staff and driver read it: a Tarik to the driver's own account takes that account from the assigned driver's profile. */
export async function cashWithAccount(store: Database | Transaction, order: { cashDetail: unknown; assignedDriverId: string | null }): Promise<CashDetail | null> {
  const detail = (order.cashDetail ?? null) as CashDetail | null;
  if (!detail || detail.channel !== 'DRIVER' || !order.assignedDriverId) return detail;
  const [driver] = await store.select({ bank: drivers.bankName, number: drivers.bankAccountNumber, name: users.displayName }).from(drivers).innerJoin(users, eq(users.id, drivers.userId)).where(eq(drivers.id, order.assignedDriverId));
  return { ...detail, bank_name: driver?.bank ?? null, account_number: driver?.number ?? null, account_holder: driver?.number ? driver.name : null };
}

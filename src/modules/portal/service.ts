import { and, avg, count, desc, eq, gt, isNull, lt, or, sql } from 'drizzle-orm';
import type { FileStorage } from '../../adapters/storage.js';
import type { Config } from '../../config/env.js';
import type { Database } from '../../db/client.js';
import { driverDocuments, drivers, driverVehicles, fileAssets, invoiceItems, invoices, merchantBranches, merchants, orderEvents, orderItemChecks, orderMessages, orderPortalLinks, orders, payments, ratings, serviceTypes, users } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import { AppError } from '../../shared/errors.js';
import { decodeCursor, pageOf, pageOffset } from '../../shared/pagination.js';
import { hashToken } from '../../shared/security.js';
import { cashWithAccount, TERMINAL } from '../orders/service.js';
import { isOnePlaceService, type CashDetail } from '../../shared/cash-service.js';
import { orderProgressView } from '../orders/progress-view.js';
import type { FastifyRequest } from 'fastify';
import type { Principal } from '../auth/service.js';
import { claimReward, customerRewardSummary } from '../rewards/service.js';
import { RATING_REASON_MAX_SCORE, refreshDriverQuality } from '../ratings/quality.js';

/** Photo id the driver attached when the order reached PICKED_UP, or null when there is none. */
async function pickupEvidenceId(db: Database, orderId: string): Promise<string | null> {
  // Ed-Random: the photo that matters to the customer is the result photo taken at Selesai (Cak Ed, 13 Des 2026), not a pickup nota.
  const [kind] = await db.select({ code: serviceTypes.code, cash: orders.cashDetail }).from(orders).innerJoin(serviceTypes, eq(serviceTypes.id, orders.serviceTypeId)).where(eq(orders.id, orderId));
  // Setor handled by Admin: the customer reads the transfer to the destination, not the driver's own transfer to Cak Ed.
  const cash = kind?.cash as CashDetail | null | undefined;
  if (cash?.kind === 'SETOR' && cash.handler === 'ADMIN') return cash.admin_proof_file_id ?? null;
  const [event] = await db.select({ metadata: orderEvents.metadata }).from(orderEvents).where(and(eq(orderEvents.orderId, orderId), eq(orderEvents.eventType, 'order.progress'), eq(orderEvents.toStatus, isOnePlaceService(kind?.code) ? 'COMPLETED' : 'PICKED_UP'))).orderBy(desc(orderEvents.occurredAt)).limit(1);
  return (event?.metadata as { evidence_file_id?: string | null } | null)?.evidence_file_id ?? null;
}

/** A visit is counted when the previous one is 10+ minutes old, so the page's own refreshes do not inflate it. Failure must never break the invoice. */
async function recordInvoiceView(db: Database, orderId: string): Promise<void> {
  try {
    await db.update(orderPortalLinks).set({ firstViewedAt: sql`coalesce(${orderPortalLinks.firstViewedAt}, now())`, lastViewedAt: sql`now()`, viewCount: sql`${orderPortalLinks.viewCount} + 1` })
      .where(and(eq(orderPortalLinks.orderId, orderId), or(isNull(orderPortalLinks.lastViewedAt), lt(orderPortalLinks.lastViewedAt, sql`now() - interval '10 minutes'`))));
  } catch { /* statistics only */ }
}

const invalidLink = () => new AppError(404, 'PORTAL_LINK_INVALID', 'Link invoice tidak ditemukan atau sudah kedaluwarsa.');

/** The order an invoice link belongs to; a revoked, expired or unknown link is a 404. */
/** How long after completion a customer may still change the driver rating once (Cak Ed, 22 Nov 2026, poin 22). */
const RATING_EDIT_DAYS = 7;
const ratingEditOpen = (order: { status: string; completedAt: Date | null }): boolean => order.status === 'COMPLETED' && Boolean(order.completedAt) && Date.now() - new Date(order.completedAt!).getTime() <= RATING_EDIT_DAYS * 86_400_000;

export async function resolvePortalOrder(db: Database, config: Pick<Config, 'tokenSecret'>, token: string) {
  const [row] = await db.select({ order: orders }).from(orderPortalLinks).innerJoin(orders, eq(orders.id, orderPortalLinks.orderId))
    .where(and(eq(orderPortalLinks.tokenHash, hashToken(token, config.tokenSecret)), isNull(orderPortalLinks.revokedAt), gt(orderPortalLinks.expiresAt, new Date()), isNull(orders.deletedAt)));
  if (!row) throw invalidLink();
  return row.order;
}

/**
 * Customer portal: the link is the credential, scoped to one order. It never exposes a driver phone number
 * (except the one Owner-approved exception in `view()` below), internal commission, other customers' data or
 * free-text progress notes (AGENTS.md §8.4).
 */
/** Cak Ed, 1 Des 2026: rating, bantuan/komplain, and the free-shipping claim need a signed-in customer whose WhatsApp number owns this invoice, so a driver cannot rate himself from the link. */
export function assertInvoiceOwner(order: { customerId: string }, principal: Principal): void {
  if (principal.guest || !principal.userId || principal.customerId !== order.customerId) throw new AppError(403, 'CUSTOMER_MISMATCH', 'Nomor WhatsApp yang masuk bukan pemilik invoice ini. Masuk dengan nomor pelanggan invoice ini.');
}

/** A request with no valid customer session gets 401 CUSTOMER_LOGIN_REQUIRED, which the invoice page answers with the WhatsApp-code login. */
export async function requireCustomerSession(authenticate: (request: FastifyRequest) => Promise<Principal>, request: FastifyRequest, purpose: string): Promise<Principal> {
  try { return await authenticate(request); } catch { throw new AppError(401, 'CUSTOMER_LOGIN_REQUIRED', 'Masuk dengan kode WhatsApp dulu untuk ' + purpose + '.'); }
}

export function createPortalService(db: Database, config: Config, storage: FileStorage) {
  const resolve = (token: string) => resolvePortalOrder(db, config, token);

  const notFound = () => new AppError(404, 'NOT_FOUND', 'Pesanan tidak ditemukan.');

  return {
    /**
     * The customer's own order history, opened from any valid invoice link (Owner decision, 28 Sep 2026: the WhatsApp
     * OTP login is frozen, and the invoice link, which only the customer's own number ever received, is the proof).
     * Everything is scoped to the customer that the link's order belongs to; the list carries no street addresses,
     * so a link that was forwarded reveals as little as possible. Old links that still work also work here.
     */
    async history(token: string, query: { limit: number; cursor?: string | undefined }, requestId: string) {
      const base = await resolve(token);
      const cursor = decodeCursor(query.cursor);
      // The cursor carries milliseconds while the column holds microseconds, so both sides are compared at millisecond precision.
      const createdMs = sql`date_trunc('milliseconds', ${orders.createdAt})`;
      const rows = await db.select({ id: orders.id, code: orders.orderCode, status: orders.status, createdAt: orders.createdAt, total: orders.totalAmount, fee: orders.cancellationFeeAmount, method: orders.paymentMethod, paymentStatus: orders.paymentStatus, destination: orders.destinationSnapshot }).from(orders)
        .where(and(eq(orders.customerId, base.customerId), isNull(orders.deletedAt),
          cursor ? or(sql`${createdMs} < ${cursor.t}::timestamptz`, and(sql`${createdMs} = ${cursor.t}::timestamptz`, lt(orders.id, cursor.id))) : undefined))
        .orderBy(desc(createdMs), desc(orders.id)).limit(query.limit + 1).offset(pageOffset(query));
      const page = pageOf(rows, query.limit, (row) => ({ t: row.createdAt.toISOString(), id: row.id }));
      if (!cursor) await writeAudit(db, { correlationId: requestId, actorId: null, action: 'portal.history.viewed', entityType: 'customer', entityId: base.customerId, metadata: { via_order_id: base.id } });
      return {
        current_order_id: base.id,
        orders: page.data.map((row) => ({
          id: row.id, order_code: row.code, status: row.status, created_at: row.createdAt, payment_method: row.method, payment_status: row.paymentStatus,
          total_amount: row.status === 'CANCELLED' ? row.fee : row.total, region_name: (row.destination as { region_name?: string | null } | null)?.region_name ?? null,
        })),
        page: page.page,
      };
    },

    /** One of the same customer's orders, in a reduced form (no street addresses, no driver phone number, no actions). An order of anyone else is simply not found. */
    async historyOrder(token: string, orderId: string, requestId: string) {
      const base = await resolve(token);
      const [order] = await db.select().from(orders).where(and(eq(orders.id, orderId), eq(orders.customerId, base.customerId), isNull(orders.deletedAt)));
      if (!order) throw notFound();
      const [invoice] = await db.select().from(invoices).where(eq(invoices.orderId, order.id));
      const lines = invoice ? await db.select({ kind: invoiceItems.kind, label: invoiceItems.label, amount: invoiceItems.amount }).from(invoiceItems).where(eq(invoiceItems.invoiceId, invoice.id)).orderBy(invoiceItems.sortOrder) : [];
      const progress = await orderProgressView(db, order);
      const [payment] = await db.select({ status: payments.status, method: payments.method }).from(payments).where(eq(payments.orderId, order.id));
      const [driver] = order.assignedDriverId ? await db.select({ name: users.displayName }).from(drivers).innerJoin(users, eq(users.id, drivers.userId)).where(eq(drivers.id, order.assignedDriverId)) : [];
      const [merchant] = order.merchantBranchId ? await db.select({ name: merchants.name }).from(merchantBranches).innerJoin(merchants, eq(merchants.id, merchantBranches.merchantId)).where(eq(merchantBranches.id, order.merchantBranchId)) : [];
      const destination = order.destinationSnapshot as { region_name?: string | null } | null;
      await writeAudit(db, { correlationId: requestId, actorId: null, action: 'portal.history.order_viewed', entityType: 'order', entityId: order.id, metadata: { via_order_id: base.id } });
      return {
        order_code: order.orderCode, status: order.status, created_at: order.createdAt, completed_at: order.completedAt, region_name: destination?.region_name ?? null, item_description: order.itemDescription,
        driver_name: driver?.name ?? null, merchant_name: merchant?.name ?? null,
        delivery_fee_payer: order.partiesSnapshot?.delivery_fee_payer ?? null,
        payment: payment ? { method: payment.method, status: payment.status } : { method: order.paymentMethod, status: order.paymentStatus },
        invoice: invoice ? { number: invoice.invoiceNumber, status: invoice.status, lines, total_amount: order.status === 'CANCELLED' ? order.cancellationFeeAmount : order.totalAmount } : null,
        cancellation: order.status === 'CANCELLED' ? { fee: order.cancellationFeeAmount } : null,
        progress, events: progress.events.map((event) => ({ status: event.status, occurred_at: event.at })),
      };
    },

    async view(token: string) {
      const order = await resolve(token);
      void recordInvoiceView(db, order.id);
      // Independent reads, run together instead of one after another — this page is on the customer's critical
      // path (opened straight from a WhatsApp link) and had ~10 round trips chained sequentially.
      const [[invoice], progress, [payment], [driver], [vehicle], [rated], [merchant], reward, [unread]] = await Promise.all([
        db.select().from(invoices).where(eq(invoices.orderId, order.id)),
        orderProgressView(db, order),
        db.select({ status: payments.status, method: payments.method, proofAssetId: payments.proofAssetId }).from(payments).where(eq(payments.orderId, order.id)),
        // Owner decision, 25 Sep 2026 (AGENTS.md §6.6/§8.4): the assigned driver's own WhatsApp number is shown on
        // this customer's own order invoice, as the one exception to the usual "never expose Driver phone number"
        // rule — never any other driver's number, and this page is per-order so it can only ever be this driver's.
        order.assignedDriverId ? db.select({ name: users.displayName, whatsapp: users.whatsappNumber, gacorSince: drivers.gacorSince }).from(drivers).innerJoin(users, eq(users.id, drivers.userId)).where(eq(drivers.id, order.assignedDriverId)) : Promise.resolve([]),
        order.assignedDriverId ? db.select({ brand: driverVehicles.brandModel, plate: driverVehicles.plateNumber }).from(driverVehicles).where(eq(driverVehicles.driverId, order.assignedDriverId)).limit(1) : Promise.resolve([]),
        db.select({ score: ratings.score, review: ratings.review, reason: ratings.reasonCode, editedAt: ratings.editedAt }).from(ratings).where(and(eq(ratings.orderId, order.id), eq(ratings.raterType, 'CUSTOMER'), eq(ratings.subjectType, 'DRIVER'))),
        order.merchantBranchId
          ? db.select({ id: merchants.id, name: merchants.name }).from(merchantBranches).innerJoin(merchants, eq(merchants.id, merchantBranches.merchantId)).where(eq(merchantBranches.id, order.merchantBranchId))
          : Promise.resolve([]),
        customerRewardSummary(db, order.customerId),
        db.select({ total: count() }).from(orderMessages).where(and(eq(orderMessages.orderId, order.id), eq(orderMessages.channel, 'CUSTOMER'), eq(orderMessages.senderType, 'DRIVER'), isNull(orderMessages.readAt))),
      ]);
      // These two depend on results above (invoice's id, merchant's existence), so they run in a second,
      // still-parallel wave rather than appended one-by-one.
      const [lines, [merchantRated]] = await Promise.all([
        invoice ? db.select({ kind: invoiceItems.kind, label: invoiceItems.label, amount: invoiceItems.amount }).from(invoiceItems).where(eq(invoiceItems.invoiceId, invoice.id)).orderBy(invoiceItems.sortOrder) : Promise.resolve([]),
        merchant ? db.select({ score: ratings.score, review: ratings.review }).from(ratings).where(and(eq(ratings.orderId, order.id), eq(ratings.raterType, 'CUSTOMER'), eq(ratings.subjectType, 'MERCHANT'))) : Promise.resolve([]),
      ]);
      // Driver's selfie, shown to the customer in the chat header. Served only through this invoice's token (driverPhoto).
      const [selfie] = order.assignedDriverId ? await db.select({ fileId: driverDocuments.fileAssetId }).from(driverDocuments).where(and(eq(driverDocuments.driverId, order.assignedDriverId), eq(driverDocuments.docType, 'SELFIE'))).limit(1) : [];
      // Ed Send "Validasi Barang" result: the photo and measurements the driver recorded, shown on the customer's own invoice.
      const checks = await db.select().from(orderItemChecks).where(eq(orderItemChecks.orderId, order.id)).orderBy(orderItemChecks.recipientIndex);
      const checkView = (check: (typeof checks)[number]) => ({ recipient_index: check.recipientIndex, photo_url: '/api/v1/public/orders/' + token + '/item-photo' + (check.recipientIndex > 0 ? '?recipient=' + check.recipientIndex : ''), size_class: check.sizeClass, length_cm: Number(check.lengthCm), width_cm: Number(check.widthCm), height_cm: Number(check.heightCm), weight_kg: Number(check.weightKg), volumetric_kg: Number(check.volumetricKg), charge_amount: check.chargeAmount });
      const check = checks[0];
      // Lihat Nota: the photo the driver took at pickup, linked to the Pesanan Diambil step.
      const notaFileId = await pickupEvidenceId(db, order.id);
      const [service] = await db.select({ name: serviceTypes.name, code: serviceTypes.code }).from(serviceTypes).where(eq(serviceTypes.id, order.serviceTypeId));
      // Boncengan: the second driver is named on the invoice (name and plate only, never a phone number).
      const [partner] = order.boncenganDriverId ? await db.select({ name: users.displayName, plate: driverVehicles.plateNumber }).from(drivers).innerJoin(users, eq(users.id, drivers.userId)).leftJoin(driverVehicles, eq(driverVehicles.driverId, drivers.id)).where(eq(drivers.id, order.boncenganDriverId)).limit(1) : [];
      type PickupPlaceRow = { address: string; outlet_name?: string | null; merchant_name?: string | null; service_code?: string | null };
      const pickup = order.pickupSnapshot as PickupPlaceRow & { region_name: string | null; additional?: PickupPlaceRow[] };
      // The invoice names every outlet or store (Cak Ed, 28 Des 2026); charges and positions of the places stay out.
      const pickupPlace = (row: PickupPlaceRow) => ({ address: row.address, outlet_name: row.outlet_name ?? row.merchant_name ?? null, service_code: row.service_code ?? null });
      const destination = order.destinationSnapshot as { address: string; region_name: string | null; additional?: { address: string; region_name: string | null; recipient_name?: string | null; quantity?: number }[] };
      return {
        service_name: service?.name ?? null, service_code: service?.code ?? null,
        cash: await cashWithAccount(db, order),
        boncengan_driver: partner ? { name: partner.name, plate_number: partner.plate ?? null } : null,
        order_code: order.orderCode, status: order.status, created_at: order.createdAt, completed_at: order.completedAt, customer_name: order.customerNameSnapshot,
        delivery_fee_payer: order.partiesSnapshot?.delivery_fee_payer ?? null,
        nota_url: notaFileId ? '/api/v1/public/orders/' + token + '/nota' : null,
        item_check: check ? checkView(check) : null, item_checks: checks.map(checkView),
        pickup: { ...pickupPlace(pickup), region_name: pickup.region_name, ...(pickup.additional?.length ? { additional: pickup.additional.map(pickupPlace) } : {}) }, destination: { address: destination.address, region_name: destination.region_name, ...(destination.additional?.length ? { additional: destination.additional.map((place) => ({ address: place.address, region_name: place.region_name, recipient_name: place.recipient_name ?? null, quantity: place.quantity ?? 0 })) } : {}) }, item_description: order.itemDescription, scheduled_pickup_at: order.scheduledPickupAt,
        driver: driver ? { name: driver.name, gacor: driver.gacorSince !== null, whatsapp_number: driver.whatsapp, vehicle: vehicle?.brand ?? null, plate_number: vehicle?.plate ?? null, unread_messages: unread?.total ?? 0, photo_url: selfie?.fileId ? '/api/v1/public/orders/' + token + '/driver-photo' : null } : null,
        payment: payment ? { method: payment.method, status: payment.status, has_proof: Boolean(payment.proofAssetId) } : { method: order.paymentMethod, status: order.paymentStatus, has_proof: false },
        invoice: invoice ? { number: invoice.invoiceNumber, status: invoice.status, issued_at: invoice.issuedAt, lines, total_amount: order.status === 'CANCELLED' ? order.cancellationFeeAmount : order.totalAmount } : null,
        cancellation: order.status === 'CANCELLED' ? { fee: order.cancellationFeeAmount } : null,
        // `events` is what a page opened before this release still reads.
        progress, events: progress.events.map((event) => ({ status: event.status, occurred_at: event.at })), reward, rating: { can_rate: order.status === 'COMPLETED' && !rated && Boolean(order.assignedDriverId), score: rated?.score ?? null, review: rated?.review ?? null, reason: rated?.reason ?? null, can_edit: Boolean(rated && !rated.editedAt && ratingEditOpen(order)), edited: Boolean(rated?.editedAt) },
        merchant: merchant ? { name: merchant.name, rating: { can_rate: order.status === 'COMPLETED' && !merchantRated, score: merchantRated?.score ?? null, review: merchantRated?.review ?? null } } : null,
      };
    },

    /** The selfie of a driver shown in the Marketplace driver list (Cak Ed, 16 Nov 2026): only for drivers who are ON BID and verified, i.e. those the list itself shows. */
    async listedDriverPhoto(driverId: string) {
      const [row] = await db.select({ fileId: driverDocuments.fileAssetId }).from(driverDocuments).innerJoin(drivers, eq(drivers.id, driverDocuments.driverId))
        .where(and(eq(driverDocuments.driverId, driverId), eq(driverDocuments.docType, 'SELFIE'), eq(drivers.bidStatus, 'ON_BID'), eq(drivers.verificationStatus, 'VERIFIED'), isNull(drivers.deletedAt))).limit(1);
      if (!row) throw new AppError(404, 'NOT_FOUND', 'Foto driver belum tersedia.');
      const [asset] = await db.select().from(fileAssets).where(and(eq(fileAssets.id, row.fileId), isNull(fileAssets.deletedAt)));
      if (!asset) throw new AppError(404, 'NOT_FOUND', 'Foto driver belum tersedia.');
      return { bytes: await storage.read(asset.objectKey), mimeType: asset.mimeType };
    },

    /** The assigned driver's selfie for the chat header: only through this invoice's token, never a driver list. */
    async driverPhoto(token: string) {
      const order = await resolve(token);
      if (!order.assignedDriverId) throw new AppError(404, 'NOT_FOUND', 'Foto driver belum tersedia.');
      const [selfie] = await db.select({ fileId: driverDocuments.fileAssetId }).from(driverDocuments).where(and(eq(driverDocuments.driverId, order.assignedDriverId), eq(driverDocuments.docType, 'SELFIE'))).limit(1);
      if (!selfie) throw new AppError(404, 'NOT_FOUND', 'Foto driver belum tersedia.');
      const [asset] = await db.select().from(fileAssets).where(and(eq(fileAssets.id, selfie.fileId), isNull(fileAssets.deletedAt)));
      if (!asset) throw new AppError(404, 'NOT_FOUND', 'Foto driver belum tersedia.');
      return { bytes: await storage.read(asset.objectKey), mimeType: asset.mimeType };
    },

    /** The pickup photo (Lihat Nota) of this invoice's own order, served only through its token. */
    async notaPhoto(token: string) {
      const order = await resolve(token);
      const fileId = await pickupEvidenceId(db, order.id);
      if (!fileId) throw new AppError(404, 'NOT_FOUND', 'Nota belum tersedia.');
      const [asset] = await db.select().from(fileAssets).where(and(eq(fileAssets.id, fileId), eq(fileAssets.ownerId, order.id), isNull(fileAssets.deletedAt)));
      if (!asset) throw new AppError(404, 'NOT_FOUND', 'Nota belum tersedia.');
      return { bytes: await storage.read(asset.objectKey), mimeType: asset.mimeType };
    },

    /** The item-check photo of this invoice's own order, served only through its token. */
    async itemPhoto(token: string, recipient = 0) {
      const order = await resolve(token);
      const [check] = await db.select({ photoAssetId: orderItemChecks.photoAssetId }).from(orderItemChecks).where(and(eq(orderItemChecks.orderId, order.id), eq(orderItemChecks.recipientIndex, recipient)));
      if (!check) throw new AppError(404, 'NOT_FOUND', 'Foto barang tidak ditemukan.');
      const [asset] = await db.select().from(fileAssets).where(and(eq(fileAssets.id, check.photoAssetId), isNull(fileAssets.deletedAt)));
      if (!asset) throw new AppError(404, 'NOT_FOUND', 'Foto barang tidak ditemukan.');
      return { bytes: await storage.read(asset.objectKey), mimeType: asset.mimeType };
    },

    /** The customer's own transfer proof, shown back to them on their own invoice — never any other order's. */
    async paymentProof(token: string) {
      const order = await resolve(token);
      const [payment] = await db.select({ proofAssetId: payments.proofAssetId }).from(payments).where(eq(payments.orderId, order.id));
      if (!payment?.proofAssetId) throw new AppError(404, 'NOT_FOUND', 'Bukti transfer tidak ditemukan.');
      const [asset] = await db.select().from(fileAssets).where(and(eq(fileAssets.id, payment.proofAssetId), isNull(fileAssets.deletedAt)));
      if (!asset) throw new AppError(404, 'NOT_FOUND', 'Bukti transfer tidak ditemukan.');
      return { bytes: await storage.read(asset.objectKey), mimeType: asset.mimeType };
    },

    async claim(token: string, principal: Principal, requestId: string) {
      const order = await resolve(token);
      assertInvoiceOwner(order, principal);
      return db.transaction(async (tx) => {
        const claimed = await claimReward(tx, order.customerId, requestId);
        return { ...claimed, summary: await customerRewardSummary(tx, order.customerId) };
      });
    },

    async shareLocation(token: string, input: { latitude: number; longitude: number }, requestId: string) {
      const order = await resolve(token);
      if ((TERMINAL as readonly string[]).includes(order.status)) throw new AppError(422, 'ORDER_INVALID_STATE', 'Pesanan sudah berstatus akhir.', { current_status: order.status });
      await db.update(orders).set({ customerSharedLat: input.latitude.toFixed(6), customerSharedLng: input.longitude.toFixed(6), customerSharedAt: new Date(), updatedAt: new Date() }).where(eq(orders.id, order.id));
      // Also drops into the shared chat thread (not just the order's "last known location" field) so the driver
      // sees it show up as a message, with a tappable map link, exactly like the request that likely prompted it.
      const mapsUrl = 'https://www.google.com/maps?q=' + input.latitude.toFixed(6) + ',' + input.longitude.toFixed(6);
      await db.insert(orderMessages).values({ orderId: order.id, senderType: 'CUSTOMER', body: 'Lokasi saya saat ini: ' + mapsUrl });
      await writeAudit(db, { correlationId: requestId, actorId: null, action: 'order.customer_location_shared', entityType: 'order', entityId: order.id });
      return { shared: true };
    },

    async rate(token: string, principal: Principal, input: { score: number; review?: string | undefined; reason?: string | undefined }, requestId: string) {
      const order = await resolve(token);
      assertInvoiceOwner(order, principal);
      if (input.reason && input.score > RATING_REASON_MAX_SCORE) throw new AppError(422, 'RATING_REASON_NOT_ALLOWED', 'Alasan hanya untuk penilaian bintang 1 sampai 3.');
      if (order.status !== 'COMPLETED' || !order.assignedDriverId) throw new AppError(422, 'ORDER_INVALID_STATE', 'Rating dapat diberikan setelah pesanan selesai.', { current_status: order.status });
      return db.transaction(async (tx) => {
        const [created] = await tx.insert(ratings).values({ orderId: order.id, subjectType: 'DRIVER', subjectId: order.assignedDriverId!, raterType: 'CUSTOMER', raterId: order.customerId, score: input.score, review: input.review ?? null, reasonCode: input.reason ?? null })
          .onConflictDoNothing().returning({ id: ratings.id });
        if (!created) throw new AppError(409, 'RATING_ALREADY_SUBMITTED', 'Anda sudah memberi rating untuk pesanan ini.');
        await refreshDriverQuality(tx, [order.assignedDriverId!]);
        await writeAudit(tx, { correlationId: requestId, actorId: null, action: 'rating.submitted', entityType: 'rating', entityId: created.id, after: { order_id: order.id, score: input.score, reason: input.reason ?? null } });
        return { score: input.score };
      });
    },

    /** Poin 22 (Cak Ed, 22 Nov 2026): one change of the driver rating, within 7 days of completion; the first answer is kept as history. */
    async editRating(token: string, principal: Principal, input: { score: number; review?: string | undefined; reason?: string | undefined }, requestId: string) {
      const order = await resolve(token);
      assertInvoiceOwner(order, principal);
      if (input.reason && input.score > RATING_REASON_MAX_SCORE) throw new AppError(422, 'RATING_REASON_NOT_ALLOWED', 'Alasan hanya untuk penilaian bintang 1 sampai 3.');
      if (!ratingEditOpen(order)) throw new AppError(422, 'RATING_EDIT_CLOSED', 'Penilaian hanya bisa diubah sampai ' + RATING_EDIT_DAYS + ' hari setelah pesanan selesai.');
      return db.transaction(async (tx) => {
        const [current] = await tx.select().from(ratings).where(and(eq(ratings.orderId, order.id), eq(ratings.raterType, 'CUSTOMER'), eq(ratings.subjectType, 'DRIVER'))).for('update');
        if (!current) throw new AppError(404, 'NOT_FOUND', 'Belum ada penilaian untuk pesanan ini.');
        if (current.editedAt) throw new AppError(409, 'RATING_ALREADY_EDITED', 'Penilaian hanya bisa diubah satu kali.');
        await tx.update(ratings).set({ score: input.score, review: input.review ?? null, reasonCode: input.reason ?? null, editedAt: new Date(), previousScore: current.score, previousReview: current.review, previousReasonCode: current.reasonCode }).where(eq(ratings.id, current.id));
        await refreshDriverQuality(tx, [current.subjectId]);
        await writeAudit(tx, { correlationId: requestId, actorId: null, action: 'rating.edited', entityType: 'rating', entityId: current.id, before: { score: current.score, review: current.review, reason: current.reasonCode }, after: { score: input.score, review: input.review ?? null, reason: input.reason ?? null } });
        return { score: input.score };
      });
    },

    /** Customer rates the Merchant (not the Driver) on the same invoice page — a distinct rating row and a
     * distinct ratingSummary column on `merchants`, gated the same way: only after COMPLETED, once per order. */
    async rateMerchant(token: string, principal: Principal, input: { score: number; review?: string | undefined }, requestId: string) {
      const order = await resolve(token);
      assertInvoiceOwner(order, principal);
      if (order.status !== 'COMPLETED' || !order.merchantBranchId) throw new AppError(422, 'ORDER_INVALID_STATE', 'Rating dapat diberikan setelah pesanan selesai.', { current_status: order.status });
      const [branch] = await db.select({ merchantId: merchantBranches.merchantId }).from(merchantBranches).where(eq(merchantBranches.id, order.merchantBranchId));
      if (!branch) throw new AppError(404, 'NOT_FOUND', 'Merchant tidak ditemukan.');
      return db.transaction(async (tx) => {
        const [created] = await tx.insert(ratings).values({ orderId: order.id, subjectType: 'MERCHANT', subjectId: branch.merchantId, raterType: 'CUSTOMER', raterId: order.customerId, score: input.score, review: input.review ?? null })
          .onConflictDoNothing().returning({ id: ratings.id });
        if (!created) throw new AppError(409, 'RATING_ALREADY_SUBMITTED', 'Anda sudah memberi rating untuk pesanan ini.');
        const [stats] = await tx.select({ average: avg(ratings.score), total: count() }).from(ratings).where(and(eq(ratings.subjectType, 'MERCHANT'), eq(ratings.subjectId, branch.merchantId), eq(ratings.visibility, 'VISIBLE')));
        await tx.update(merchants).set({ ratingSummary: { average: Number(Number(stats?.average ?? 0).toFixed(2)), count: Number(stats?.total ?? 0) }, updatedAt: new Date() }).where(eq(merchants.id, branch.merchantId));
        await writeAudit(tx, { correlationId: requestId, actorId: null, action: 'rating.submitted', entityType: 'rating', entityId: created.id, after: { order_id: order.id, subject: 'MERCHANT', score: input.score } });
        return { score: input.score };
      });
    },
  };
}

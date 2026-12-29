// Mitra Rumah Sakit dan laboratorium (Cak Ed, 15 Nov 2026), tahap 1: master mitra + tujuan + ongkir, driver terpilih, dan order driver
// dengan laporan tiap tempat (waktu, GPS, foto). Not a regular order: it never touches saldo, target, reward, Gacor or ON BID.
import { createHash, randomBytes } from 'node:crypto';
import { and, asc, desc, eq, gte, inArray, isNull, lte, sql } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { drivers, fileAssets, partnerClaimDocuments, partnerClaimSignatures, partnerDrivers, partnerOrderStops, partnerOrders, partnerServices, partners, roles, userRoles, users, type PartnerSendDetails } from '../../db/schema.js';
import { loadBranding } from '../settings/service.js';
import type { QuoteRequest } from '../orders/contracts.js';
import type { FileStorage } from '../../adapters/storage.js';
import { writeAudit } from '../../shared/audit.js';
import { AppError } from '../../shared/errors.js';
import { decodeImageDataUrl } from '../../shared/images.js';
import { businessDate } from '../../shared/time.js';
import type { Principal } from '../auth/service.js';
import { requireOwnDriver } from '../drivers/access.js';
import { assertGpsOn } from '../drivers/operations.js';
import { authorize } from '../rbac/policy.js';
import { commissionFor, driverTotal, invoiceCode, isOutOfHours, minStopGapSeconds, monthKey, patientTotal, reviewFlags, hasFixedStops, stopLabels, STOP_OTW_LABEL, waitingCapped, waitingCharge } from './rules.js';

export type PartnerInput = { code: string; name: string; kind: 'PER_TUJUAN' | 'KUNJUNGAN'; invoice_prefix: string; allow_parking: boolean; allow_waiting: boolean; status: 'ACTIVE' | 'INACTIVE' };
export type ServiceInput = { name: string; patient_fee: number; driver_fee: number; out_of_hours_charge: number; stops: string[] | null; stop_mode: 'ARRIVAL' | 'ADA_KOSONG'; tariff_type?: 'LAMKOT' | 'NO_LAMKOT' | null; commission_percent: number; commission_free_monthly: number; once_per_day: boolean; status: 'ACTIVE' | 'INACTIVE' };
export type StopReport = { result?: 'ADA' | 'KOSONG' | undefined; latitude: number; longitude: number; accuracy_m?: number | undefined; photo?: string | undefined; parking_amount?: number | undefined; note?: string | undefined };

const money = (o: typeof partnerOrders.$inferSelect) => ({ patientFee: o.patientFee, driverFee: o.driverFee, outOfHoursCharge: o.outOfHoursCharge, waitingCharge: o.waitingCharge, parkingAmount: o.parkingAmount });

/** The regular Send price (Master Ongkir by region), supplied by the orders module so both forms charge the same. */
export type SendQuote = (principal: Principal, input: QuoteRequest) => Promise<{ delivery_fee: number; additional_charge: number }>;
const SIGNER_ROLES = ['FINANCE_ADMIN', 'OWNER'] as const;
type SignerRole = (typeof SIGNER_ROLES)[number];
type SendPriceInput = Pick<PartnerSendDetails, 'region'>;
/** Rows written before 27 Des 2026 kept the full Send form; the address outside the mitra was the destination. */
function sendView(stored: PartnerSendDetails | null): PartnerSendDetails | null {
  if (!stored) return null;
  const old = stored as PartnerSendDetails & { destination_address?: string; destination_region?: string };
  return { address: old.address ?? old.destination_address ?? '', region: old.region ?? old.destination_region ?? '', item_description: old.item_description };
}
export const SEND_STOP_LABELS = ['Ambil Barang', 'Serahkan Barang'];
/** Persentase for a Send tambahan when the mitra has none of its own: the same 10% as the tujuan. */
const DEFAULT_PARTNER_PERCENT = '10';

export function createPartnerService(db: Database, storage: FileStorage, sendQuote: SendQuote) {
  const priceSend = async (principal: Principal, send: SendPriceInput) => {
    const quote = await sendQuote(principal, { service_code: 'ED_SEND', tariff_type: 'LAMKOT', route: 'BEDA_ARAH', destination_region: send.region, order_count: 0, item_count: 0, extra_stops: 0, waiting_minutes: 0, parking_amount: 0, night: false, rain: false, out_of_operation: false, round_trip: false, places: [], extra_destinations: [], items: [] });
    return { fee: quote.delivery_fee, charge: quote.additional_charge };
  };

  async function stopsOf(orderIds: string[]) {
    if (!orderIds.length) return new Map<string, (typeof partnerOrderStops.$inferSelect)[]>();
    const rows = await db.select().from(partnerOrderStops).where(inArray(partnerOrderStops.orderId, orderIds)).orderBy(asc(partnerOrderStops.seq));
    const map = new Map<string, (typeof partnerOrderStops.$inferSelect)[]>();
    for (const row of rows) map.set(row.orderId, [...(map.get(row.orderId) ?? []), row]);
    return map;
  }
  const stopView = (row: typeof partnerOrderStops.$inferSelect) => ({ seq: row.seq, label: row.label, result: row.result, reported_at: row.reportedAt?.toISOString() ?? null, latitude: row.latitude === null ? null : Number(row.latitude), longitude: row.longitude === null ? null : Number(row.longitude), photo_file_id: row.photoAssetId });
  const orderView = (o: typeof partnerOrders.$inferSelect, stops: (typeof partnerOrderStops.$inferSelect)[], driverName: string | null, includePatient: boolean) => ({
    id: o.id, invoice_code: o.invoiceCode, service_id: o.serviceId, service_name: o.serviceName, stop_mode: o.stopMode, status: o.status, business_date: o.businessDate, started_at: o.startedAt.toISOString(), completed_at: o.completedAt?.toISOString() ?? null,
    driver_name: driverName, driver_fee: o.driverFee, out_of_hours_charge: o.outOfHoursCharge, waiting_charge: o.waitingCharge, waiting_started_at: o.waitingStartedAt?.toISOString() ?? null, waiting_ended_at: o.waitingEndedAt?.toISOString() ?? null,
    parking_amount: o.parkingAmount, send: sendView(o.sendDetails), driver_total: driverTotal(money(o)), commission_amount: o.commissionAmount, driver_net: driverTotal(money(o)) - o.commissionAmount,
    ...(includePatient ? { patient_fee: o.patientFee, patient_total: patientTotal(money(o)), review_flags: reviewFlags(o.startedAt, stops.map((row) => ({ reportedAt: row.reportedAt, latitude: row.latitude === null ? null : Number(row.latitude), longitude: row.longitude === null ? null : Number(row.longitude) }))) } : {}), stops: stops.map(stopView),
  });

  /** Every completed order of the periode, tujuan perjanjian and Send tambahan together. No driver pay or setoran. */
  async function claimData(partnerId: string, range: { from: string; to: string }, includeDeleted = false) {
    const [partner] = await db.select().from(partners).where(and(eq(partners.id, partnerId), ...(includeDeleted ? [] : [isNull(partners.deletedAt)])));
    if (!partner) throw new AppError(404, 'NOT_FOUND', 'Mitra tidak ditemukan.');
    const rows = await db.select({ order: partnerOrders, driverName: sql<string>`coalesce(${drivers.username}, ${users.displayName})` }).from(partnerOrders).innerJoin(drivers, eq(drivers.id, partnerOrders.driverId)).innerJoin(users, eq(users.id, drivers.userId))
      .where(and(eq(partnerOrders.partnerId, partnerId), eq(partnerOrders.status, 'COMPLETED'), gte(partnerOrders.businessDate, range.from), lte(partnerOrders.businessDate, range.to), isNull(partnerOrders.deletedAt))).orderBy(asc(partnerOrders.startedAt), asc(partnerOrders.invoiceCode));
    const lines = rows.map(({ order, driverName }) => ({
      date: order.businessDate, invoice_code: order.invoiceCode, driver_name: driverName, extra: order.sendDetails !== null,
      tujuan: order.sendDetails ? 'Send: ' + sendView(order.sendDetails)!.region : order.serviceName,
      fee: order.patientFee, charge: order.outOfHoursCharge, waiting: order.waitingCharge, parking: order.parkingAmount, total: patientTotal(money(order)),
    }));
    const sum = (key: 'fee' | 'charge' | 'waiting' | 'parking' | 'total') => lines.reduce((total, line) => total + line[key], 0);
    // The signature covers what is billed; a driver renaming the account does not change the bill.
    const digest = createHash('sha256').update(JSON.stringify([partnerId, range.from, range.to, lines.map((line) => [line.invoice_code, line.date, line.tujuan, line.fee, line.charge, line.waiting, line.parking, line.total])])).digest('hex');
    const branding = await loadBranding(db);
    return {
      company: { name: branding.business_name, address: branding.company_address ?? null, phone: branding.company_phone ?? null, logo_url: branding.logo_file_id ? '/api/v1/public/branding/logo' : null },
      partner: { code: partner.code, name: partner.name }, from: range.from, to: range.to, lines,
      totals: { order_count: lines.length, extra_count: lines.filter((line) => line.extra).length, fee: sum('fee'), charge: sum('charge'), waiting: sum('waiting'), parking: sum('parking'), total: sum('total') },
      digest,
    };
  }

  const claimDigest = (content: string, invoiceNumber: string): string => createHash('sha256').update(JSON.stringify([content, invoiceNumber])).digest('hex');

  /** Who signs for a position: the one downloading when they hold it, otherwise its longest standing active holder. */
  async function signerFor(role: SignerRole, actorId: string) {
    const holders = await db.select({ id: users.id, name: users.displayName }).from(userRoles)
      .innerJoin(roles, eq(roles.id, userRoles.roleId)).innerJoin(users, eq(users.id, userRoles.userId))
      .where(and(eq(roles.code, role), eq(userRoles.status, 'ACTIVE'), isNull(userRoles.deletedAt), isNull(userRoles.revokedAt), eq(users.status, 'ACTIVE'), isNull(users.deletedAt)))
      .orderBy(asc(userRoles.effectiveFrom), asc(users.id));
    return holders.find((holder) => holder.id === actorId) ?? holders[0];
  }

  async function partnerWithServices(partnerId?: string) {
    const rows = await db.select().from(partners).where(and(isNull(partners.deletedAt), ...(partnerId ? [eq(partners.id, partnerId)] : []))).orderBy(asc(partners.sortOrder), asc(partners.name));
    const services = rows.length ? await db.select().from(partnerServices).where(and(inArray(partnerServices.partnerId, rows.map((row) => row.id)), isNull(partnerServices.deletedAt))).orderBy(asc(partnerServices.sortOrder), asc(partnerServices.name)) : [];
    const members = rows.length ? await db.select({ partnerId: partnerDrivers.partnerId, driverId: partnerDrivers.driverId, isCoordinator: partnerDrivers.isCoordinator, name: sql<string>`coalesce(${drivers.username}, ${users.displayName})`, username: drivers.username }).from(partnerDrivers).innerJoin(drivers, eq(drivers.id, partnerDrivers.driverId)).innerJoin(users, eq(users.id, drivers.userId)).where(inArray(partnerDrivers.partnerId, rows.map((row) => row.id))) : [];
    return { rows, services, members };
  }

  return {
    // ---- Admin: sidebar, master data ----------------------------------------------------------------------
    async menu(principal: Principal) {
      await authorize(db, principal.userId, principal.sessionId, 'orders.read.all');
      const rows = await db.select({ id: partners.id, code: partners.code, name: partners.name }).from(partners).where(and(isNull(partners.deletedAt), eq(partners.status, 'ACTIVE'))).orderBy(asc(partners.sortOrder), asc(partners.name));
      return rows;
    },

    async master(principal: Principal) {
      await authorize(db, principal.userId, principal.sessionId, 'orders.read.all');
      const { rows, services, members } = await partnerWithServices();
      const roster = await db.select({ id: drivers.id, name: sql<string>`coalesce(${drivers.username}, ${users.displayName})`, username: drivers.username }).from(drivers).innerJoin(users, eq(users.id, drivers.userId)).where(isNull(drivers.deletedAt)).orderBy(asc(users.displayName)).limit(500);
      return {
        partners: rows.map((partner) => ({
          id: partner.id, code: partner.code, name: partner.name, kind: partner.kind, invoice_prefix: partner.invoicePrefix, allow_parking: partner.allowParking, allow_waiting: partner.allowWaiting, status: partner.status, commission_percent: partner.commissionPercent === null ? null : Number(partner.commissionPercent), reward_percent: partner.rewardPercent === null ? null : Number(partner.rewardPercent), reward_min_orders: partner.rewardMinOrders, penalty_free: partner.penaltyFree,
          services: services.filter((service) => service.partnerId === partner.id).map((service) => ({
            id: service.id, name: service.name, patient_fee: service.patientFee, driver_fee: service.driverFee, out_of_hours_charge: service.outOfHoursCharge, margin: service.patientFee - service.driverFee, tariff_type: service.tariffType, stops: service.stops, stop_labels: stopLabels(service.name, service.stops, hasFixedStops(partner.kind, service.stopMode)),
            stop_mode: service.stopMode, commission_percent: Number(service.commissionPercent), commission_free_monthly: service.commissionFreeMonthly, once_per_day: service.oncePerDay, status: service.status,
          })),
          drivers: members.filter((member) => member.partnerId === partner.id).map((member) => ({ driver_id: member.driverId, name: member.name, username: member.username, is_coordinator: member.isCoordinator })),
        })),
        driver_roster: roster,
      };
    },

    async savePartner(principal: Principal, partnerId: string | null, input: PartnerInput, requestId: string) {
      const actor = await authorize(db, principal.userId, principal.sessionId, 'partners.tariff.manage');
      const code = input.code.trim().toUpperCase();
      const duplicate = await db.select({ id: partners.id }).from(partners).where(and(eq(partners.code, code), isNull(partners.deletedAt)));
      if (duplicate.some((row) => row.id !== partnerId)) throw new AppError(409, 'PARTNER_CODE_TAKEN', 'Kode mitra sudah dipakai.');
      const values = { code, name: input.name.trim(), kind: input.kind, invoicePrefix: input.invoice_prefix.trim().toUpperCase(), allowParking: input.allow_parking, allowWaiting: input.allow_waiting, status: input.status };
      if (!partnerId) {
        const [{ next }] = await db.select({ next: sql<number>`coalesce(max(${partners.sortOrder}), 0) + 1` }).from(partners) as [{ next: number }];
        const [created] = await db.insert(partners).values({ ...values, sortOrder: next }).returning({ id: partners.id });
        await writeAudit(db, { correlationId: requestId, actorId: actor.user.id, action: 'partner.created', entityType: 'partner', entityId: created!.id, after: values });
        return { id: created!.id };
      }
      const [before] = await db.select().from(partners).where(and(eq(partners.id, partnerId), isNull(partners.deletedAt)));
      if (!before) throw new AppError(404, 'NOT_FOUND', 'Mitra tidak ditemukan.');
      await db.update(partners).set({ ...values, updatedAt: new Date() }).where(eq(partners.id, partnerId));
      await writeAudit(db, { correlationId: requestId, actorId: actor.user.id, action: 'partner.updated', entityType: 'partner', entityId: partnerId, before: { name: before.name, status: before.status }, after: values });
      return { id: partnerId };
    },

    /** Persentase Setoran driver mitra: Owner and Finance only (Cak Ed, 23 Des 2026). Orders already made keep their own. */
    async setCommission(principal: Principal, partnerId: string, percent: number | null, requestId: string) {
      const actor = await authorize(db, principal.userId, principal.sessionId, 'finance.rules.manage', true);
      const [before] = await db.select().from(partners).where(and(eq(partners.id, partnerId), isNull(partners.deletedAt)));
      if (!before) throw new AppError(404, 'NOT_FOUND', 'Mitra tidak ditemukan.');
      await db.update(partners).set({ commissionPercent: percent === null ? null : String(percent), updatedAt: new Date() }).where(eq(partners.id, partnerId));
      await writeAudit(db, { correlationId: requestId, actorId: actor.user.id, action: 'partner.commission_set', entityType: 'partner', entityId: partnerId, before: { commission_percent: before.commissionPercent }, after: { commission_percent: percent } });
      return { id: partnerId, commission_percent: percent };
    },

    /** Hak khusus driver order Mitra: reward minimal dan bebas denda target. Owner and Finance only, like Setoran (Cak Ed, 29 Des 2026). */
    async setReward(principal: Principal, partnerId: string, input: { reward_percent: number | null; reward_min_orders: number; penalty_free: boolean }, requestId: string) {
      const actor = await authorize(db, principal.userId, principal.sessionId, 'finance.rules.manage', true);
      const [before] = await db.select().from(partners).where(and(eq(partners.id, partnerId), isNull(partners.deletedAt)));
      if (!before) throw new AppError(404, 'NOT_FOUND', 'Mitra tidak ditemukan.');
      await db.update(partners).set({ rewardPercent: input.reward_percent === null ? null : String(input.reward_percent), rewardMinOrders: input.reward_min_orders, penaltyFree: input.penalty_free, updatedAt: new Date() }).where(eq(partners.id, partnerId));
      await writeAudit(db, { correlationId: requestId, actorId: actor.user.id, action: 'partner.reward_set', entityType: 'partner', entityId: partnerId, before: { reward_percent: before.rewardPercent, reward_min_orders: before.rewardMinOrders, penalty_free: before.penaltyFree }, after: input });
      return { id: partnerId, ...input };
    },

    /** The claim to the mitra for a periode. */
    async claim(principal: Principal, partnerId: string, range: { from: string; to: string }) {
      await authorize(db, principal.userId, principal.sessionId, 'orders.read.all');
      return claimData(partnerId, range);
    },

    /**
     * The claim as it is printed (Cak Ed, 27 Des 2026: every download carries the QR of the Admin Keuangan and the Owner, without a
     * separate approval step). The same content keeps the same codes; who opened it is kept for the verification page and the audit.
     */
    async issueClaim(principal: Principal, partnerId: string, input: { from: string; to: string; invoice_number: string }, requestId: string) {
      const actor = await authorize(db, principal.userId, principal.sessionId, 'orders.read.all');
      const data = await claimData(partnerId, input);
      if (!data.lines.length) return { ...data, signatures: [] };
      const digest = claimDigest(data.digest, input.invoice_number);
      const holders = await Promise.all(SIGNER_ROLES.map(async (role) => ({ role, holder: await signerFor(role, actor.user.id) })));
      const signatures = await db.transaction(async (tx) => {
        const [user] = await tx.select({ name: users.displayName }).from(users).where(eq(users.id, actor.user.id));
        const [created] = await tx.insert(partnerClaimDocuments).values({ partnerId, periodFrom: input.from, periodTo: input.to, invoiceNumber: input.invoice_number, digest, orderCount: data.totals.order_count, totalAmount: data.totals.total, issuedByName: user!.name }).onConflictDoNothing().returning();
        const [document] = created ? [created] : await tx.select().from(partnerClaimDocuments).where(and(eq(partnerClaimDocuments.partnerId, partnerId), eq(partnerClaimDocuments.periodFrom, input.from), eq(partnerClaimDocuments.periodTo, input.to), eq(partnerClaimDocuments.digest, digest)));
        for (const { role, holder } of holders) {
          if (holder) await tx.insert(partnerClaimSignatures).values({ documentId: document!.id, role, code: randomBytes(16).toString('base64url'), userId: holder.id, signerName: holder.name }).onConflictDoNothing();
        }
        if (created) await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'partner.claim_issued', entityType: 'partner_claim_document', entityId: created.id, after: { from: input.from, to: input.to, total: data.totals.total } });
        return tx.select().from(partnerClaimSignatures).where(eq(partnerClaimSignatures.documentId, document!.id));
      });
      return { ...data, signatures: signatures.map((row) => ({ role: row.role, name: row.signerName, signed_at: row.signedAt.toISOString(), code: row.code })) };
    },

    /** What a scanned QR shows. No login: the code is random and only printed on the report. */
    async verifySignature(code: string) {
      const [row] = await db.select({ signature: partnerClaimSignatures, document: partnerClaimDocuments }).from(partnerClaimSignatures)
        .innerJoin(partnerClaimDocuments, eq(partnerClaimDocuments.id, partnerClaimSignatures.documentId)).where(eq(partnerClaimSignatures.code, code));
      if (!row) return null;
      // A mitra that was deleted later keeps its signed reports verifiable.
      const [partner] = await db.select().from(partners).where(eq(partners.id, row.document.partnerId));
      const current = await claimData(row.document.partnerId, { from: row.document.periodFrom, to: row.document.periodTo }, true);
      const branding = await loadBranding(db);
      return {
        company: branding.business_name, partner: partner!.name, from: row.document.periodFrom, to: row.document.periodTo, invoice_number: row.document.invoiceNumber,
        order_count: row.document.orderCount, total: row.document.totalAmount, role: row.signature.role, signer: row.signature.signerName, signed_at: row.signature.signedAt, issued_by: row.document.issuedByName,
        changed: claimDigest(current.digest, row.document.invoiceNumber) !== row.document.digest,
      };
    },

    /** Deleting a partner hides it and its tujuan; the transactions stay for the reports. */
    async deletePartner(principal: Principal, partnerId: string, requestId: string) {
      const actor = await authorize(db, principal.userId, principal.sessionId, 'partners.tariff.manage');
      const now = new Date();
      const open = await db.select({ id: partnerOrders.id }).from(partnerOrders).where(and(eq(partnerOrders.partnerId, partnerId), eq(partnerOrders.status, 'ON_PROGRESS'))).limit(1);
      if (open.length) throw new AppError(409, 'PARTNER_HAS_OPEN_ORDERS', 'Masih ada order mitra yang berjalan. Selesaikan atau batalkan dulu.');
      const [row] = await db.update(partners).set({ deletedAt: now, status: 'INACTIVE', updatedAt: now }).where(and(eq(partners.id, partnerId), isNull(partners.deletedAt))).returning({ id: partners.id });
      if (!row) throw new AppError(404, 'NOT_FOUND', 'Mitra tidak ditemukan.');
      await db.update(partnerServices).set({ deletedAt: now, updatedAt: now }).where(and(eq(partnerServices.partnerId, partnerId), isNull(partnerServices.deletedAt)));
      await writeAudit(db, { correlationId: requestId, actorId: actor.user.id, action: 'partner.deleted', entityType: 'partner', entityId: partnerId });
      return { id: partnerId };
    },

    async saveService(principal: Principal, partnerId: string, serviceId: string | null, input: ServiceInput, requestId: string) {
      // Tariff, commission and free-commission count are money rules: a fresh verification (PIN) is needed (audit 15 Nov, S4).
      const actor = await authorize(db, principal.userId, principal.sessionId, 'partners.tariff.manage', true);
      const [partner] = await db.select({ id: partners.id }).from(partners).where(and(eq(partners.id, partnerId), isNull(partners.deletedAt)));
      if (!partner) throw new AppError(404, 'NOT_FOUND', 'Mitra tidak ditemukan.');
      const values = { name: input.name.trim(), patientFee: input.patient_fee, driverFee: input.driver_fee, outOfHoursCharge: input.out_of_hours_charge, stops: input.stops && input.stops.length ? input.stops : null, stopMode: input.stop_mode, tariffType: input.tariff_type ?? null, commissionPercent: String(input.commission_percent), commissionFreeMonthly: input.commission_free_monthly, oncePerDay: input.once_per_day, status: input.status };
      if (!serviceId) {
        const [{ next }] = await db.select({ next: sql<number>`coalesce(max(${partnerServices.sortOrder}), 0) + 1` }).from(partnerServices).where(eq(partnerServices.partnerId, partnerId)) as [{ next: number }];
        const [created] = await db.insert(partnerServices).values({ partnerId, ...values, sortOrder: next }).returning({ id: partnerServices.id });
        await writeAudit(db, { correlationId: requestId, actorId: actor.user.id, action: 'partner.service_created', entityType: 'partner_service', entityId: created!.id, after: values });
        return { id: created!.id };
      }
      const [before] = await db.select().from(partnerServices).where(and(eq(partnerServices.id, serviceId), eq(partnerServices.partnerId, partnerId), isNull(partnerServices.deletedAt)));
      if (!before) throw new AppError(404, 'NOT_FOUND', 'Tujuan tidak ditemukan.');
      await db.update(partnerServices).set({ ...values, updatedAt: new Date() }).where(eq(partnerServices.id, serviceId));
      await writeAudit(db, { correlationId: requestId, actorId: actor.user.id, action: 'partner.service_updated', entityType: 'partner_service', entityId: serviceId, before: { patient_fee: before.patientFee, driver_fee: before.driverFee, out_of_hours_charge: before.outOfHoursCharge }, after: values });
      return { id: serviceId };
    },

    async deleteService(principal: Principal, partnerId: string, serviceId: string, requestId: string) {
      const actor = await authorize(db, principal.userId, principal.sessionId, 'partners.tariff.manage');
      const now = new Date();
      const [row] = await db.update(partnerServices).set({ deletedAt: now, status: 'INACTIVE', updatedAt: now }).where(and(eq(partnerServices.id, serviceId), eq(partnerServices.partnerId, partnerId), isNull(partnerServices.deletedAt))).returning({ id: partnerServices.id });
      if (!row) throw new AppError(404, 'NOT_FOUND', 'Tujuan tidak ditemukan.');
      await writeAudit(db, { correlationId: requestId, actorId: actor.user.id, action: 'partner.service_deleted', entityType: 'partner_service', entityId: serviceId });
      return { id: serviceId };
    },

    /** Replaces the list of drivers allowed to input orders for this partner. */
    async setDrivers(principal: Principal, partnerId: string, list: { driver_id: string; is_coordinator: boolean }[], requestId: string) {
      const actor = await authorize(db, principal.userId, principal.sessionId, 'catalog.manage');
      const [partner] = await db.select({ id: partners.id }).from(partners).where(and(eq(partners.id, partnerId), isNull(partners.deletedAt)));
      if (!partner) throw new AppError(404, 'NOT_FOUND', 'Mitra tidak ditemukan.');
      const ids = [...new Set(list.map((entry) => entry.driver_id))];
      if (ids.length) {
        const found = await db.select({ id: drivers.id }).from(drivers).where(and(inArray(drivers.id, ids), isNull(drivers.deletedAt)));
        if (found.length !== ids.length) throw new AppError(422, 'DRIVER_NOT_FOUND', 'Sebagian driver tidak ditemukan.');
      }
      await db.transaction(async (tx) => {
        await tx.delete(partnerDrivers).where(eq(partnerDrivers.partnerId, partnerId));
        const unique = new Map(list.map((entry) => [entry.driver_id, entry]));
        if (unique.size) await tx.insert(partnerDrivers).values([...unique.values()].map((entry) => ({ partnerId, driverId: entry.driver_id, isCoordinator: entry.is_coordinator })));
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'partner.drivers_set', entityType: 'partner', entityId: partnerId, after: { driver_ids: ids } });
      });
      return { driver_ids: ids };
    },

    // ---- Admin: transactions ------------------------------------------------------------------------------
    async orders(principal: Principal, partnerId: string, range: { from?: string | undefined; to?: string | undefined }) {
      await authorize(db, principal.userId, principal.sessionId, 'orders.read.all');
      const [partner] = await db.select().from(partners).where(and(eq(partners.id, partnerId), isNull(partners.deletedAt)));
      if (!partner) throw new AppError(404, 'NOT_FOUND', 'Mitra tidak ditemukan.');
      const from = range.from ?? businessDate(new Date(Date.now() - 14 * 86_400_000));
      const to = range.to ?? businessDate();
      const rows = await db.select({ order: partnerOrders, driverName: sql<string>`coalesce(${drivers.username}, ${users.displayName})` }).from(partnerOrders).innerJoin(drivers, eq(drivers.id, partnerOrders.driverId)).innerJoin(users, eq(users.id, drivers.userId))
        .where(and(eq(partnerOrders.partnerId, partnerId), gte(partnerOrders.businessDate, from), lte(partnerOrders.businessDate, to), isNull(partnerOrders.deletedAt))).orderBy(desc(partnerOrders.startedAt)).limit(1000);
      const stops = await stopsOf(rows.map((row) => row.order.id));
      const done = rows.filter((row) => row.order.status === 'COMPLETED');
      return {
        partner: { id: partner.id, code: partner.code, name: partner.name, kind: partner.kind }, from, to,
        totals: {
          order_count: done.length,
          patient_total: done.reduce((sum, row) => sum + patientTotal(money(row.order)), 0),
          driver_total: done.reduce((sum, row) => sum + driverTotal(money(row.order)), 0),
          commission_total: done.reduce((sum, row) => sum + row.order.commissionAmount, 0),
        },
        orders: rows.map((row) => orderView(row.order, stops.get(row.order.id) ?? [], row.driverName, true)),
      };
    },

    /** Only an admin can cancel an order or correct its time, parkir or tunggu (the driver cannot backdate). */
    async adminUpdateOrder(principal: Principal, orderId: string, input: { action: 'CANCEL' | 'CORRECT'; note?: string | undefined; started_at?: string | undefined; parking_amount?: number | undefined; waiting_minutes?: number | undefined }, requestId: string) {
      // Correcting the time, parkir or waiting changes what is claimed and paid, so it needs a fresh verification; cancelling does not.
      const actor = await authorize(db, principal.userId, principal.sessionId, 'orders.correct', input.action === 'CORRECT');
      return db.transaction(async (tx) => {
        const [order] = await tx.select().from(partnerOrders).where(and(eq(partnerOrders.id, orderId), isNull(partnerOrders.deletedAt))).for('update');
        if (!order) throw new AppError(404, 'NOT_FOUND', 'Order mitra tidak ditemukan.');
        const now = new Date();
        if (order.status === 'CANCELLED') throw new AppError(409, 'ORDER_INVALID_STATE', 'Order sudah dibatalkan.');
        if (input.action === 'CANCEL') {
          if (order.status === 'COMPLETED' && !input.note?.trim()) throw new AppError(422, 'NOTE_REQUIRED', 'Membatalkan order yang sudah selesai wajib disertai alasan.');
          await tx.update(partnerOrders).set({ status: 'CANCELLED', cancelledAt: now, cancelNote: input.note ?? null, updatedAt: now }).where(eq(partnerOrders.id, orderId));
          await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'partner_order.cancelled', entityType: 'partner_order', entityId: orderId, before: { status: order.status }, after: { status: 'CANCELLED', note: input.note ?? null } });
          return { id: orderId, status: 'CANCELLED' };
        }
        const patch: Partial<typeof partnerOrders.$inferInsert> = { updatedAt: now };
        if (order.sendDetails && (input.parking_amount || input.waiting_minutes)) throw new AppError(422, 'VALIDATION_ERROR', 'Send tambahan hanya menagih ongkir, tanpa parkir dan charge tunggu.');
        if (input.started_at) {
          const at = new Date(input.started_at);
          patch.startedAt = at;
          patch.businessDate = businessDate(at);
          // A Send tambahan keeps the charge of its own quote.
          if (order.serviceId) {
            const [service] = await tx.select({ out: partnerServices.outOfHoursCharge }).from(partnerServices).where(eq(partnerServices.id, order.serviceId));
            patch.outOfHoursCharge = isOutOfHours(at) ? (service?.out ?? 0) : 0;
          }
        }
        if (input.parking_amount !== undefined) patch.parkingAmount = input.parking_amount;
        if (input.waiting_minutes !== undefined && order.serviceId) {
          const [svc] = await tx.select({ tariff: partnerServices.tariffType }).from(partnerServices).where(eq(partnerServices.id, order.serviceId));
          patch.waitingCharge = waitingCharge(input.waiting_minutes, waitingCapped(svc?.tariff));
        }
        const merged = { ...order, ...patch } as typeof partnerOrders.$inferSelect;
        // A completed order that carried no commission (a free month order, or a 0% service) stays free; otherwise the commission follows the corrected amounts.
        if (order.status === 'COMPLETED' && order.commissionAmount > 0) patch.commissionAmount = commissionFor(money(merged), Number(order.commissionPercent), 1, 0);
        await tx.update(partnerOrders).set(patch).where(eq(partnerOrders.id, orderId));
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'partner_order.corrected', entityType: 'partner_order', entityId: orderId, before: { started_at: order.startedAt, parking_amount: order.parkingAmount, waiting_charge: order.waitingCharge }, after: input });
        return { id: orderId, status: order.status };
      });
    },

    // ---- Driver -----------------------------------------------------------------------------------------
    /** The partners this driver may input for (with the ongkir driver only, never the patient price) and the order in progress. */
    async driverForm(principal: Principal) {
      const { driver } = await requireOwnDriver(db, principal, 'orders.progress.own');
      const links = await db.select({ partnerId: partnerDrivers.partnerId }).from(partnerDrivers).where(eq(partnerDrivers.driverId, driver.id));
      const ids = links.map((link) => link.partnerId);
      const { rows, services } = ids.length ? await (async () => {
        const list = await db.select().from(partners).where(and(inArray(partners.id, ids), isNull(partners.deletedAt), eq(partners.status, 'ACTIVE'))).orderBy(asc(partners.sortOrder));
        const svc = list.length ? await db.select().from(partnerServices).where(and(inArray(partnerServices.partnerId, list.map((row) => row.id)), isNull(partnerServices.deletedAt), eq(partnerServices.status, 'ACTIVE'))).orderBy(asc(partnerServices.sortOrder), asc(partnerServices.name)) : [];
        return { rows: list, services: svc };
      })() : { rows: [], services: [] };
      const today = businessDate();
      const doneToday = await db.select({ serviceId: partnerOrders.serviceId }).from(partnerOrders).where(and(eq(partnerOrders.driverId, driver.id), eq(partnerOrders.businessDate, today), inArray(partnerOrders.status, ['ON_PROGRESS', 'COMPLETED'])));
      const open = await db.select().from(partnerOrders).where(and(eq(partnerOrders.driverId, driver.id), eq(partnerOrders.status, 'ON_PROGRESS'), isNull(partnerOrders.deletedAt))).orderBy(desc(partnerOrders.startedAt));
      const stops = await stopsOf(open.map((order) => order.id));
      const partnerOf = new Map(rows.map((row) => [row.id, row]));
      return {
        partners: rows.map((partner) => ({
          id: partner.id, code: partner.code, name: partner.name, kind: partner.kind, allow_parking: partner.allowParking, allow_waiting: partner.allowWaiting,
          services: services.filter((service) => service.partnerId === partner.id).map((service) => ({
            id: service.id, name: service.name, driver_fee: service.driverFee, stop_labels: stopLabels(service.name, service.stops, hasFixedStops(partner.kind, service.stopMode)), stop_mode: service.stopMode, once_per_day: service.oncePerDay,
            used_today: service.oncePerDay && doneToday.some((entry) => entry.serviceId === service.id),
          })),
        })),
        open_orders: open.map((order) => ({ ...orderView(order, stops.get(order.id) ?? [], null, false), waiting_capped: waitingCapped(services.find((entry) => entry.id === order.serviceId)?.tariffType), partner_name: partnerOf.get(order.partnerId)?.name ?? '', allow_parking: !order.sendDetails && (partnerOf.get(order.partnerId)?.allowParking ?? false), allow_waiting: !order.sendDetails && (partnerOf.get(order.partnerId)?.allowWaiting ?? false) })),
      };
    },

    async driverOrders(principal: Principal) {
      const { driver } = await requireOwnDriver(db, principal, 'orders.progress.own');
      const rows = await db.select({ order: partnerOrders, partnerName: partners.name }).from(partnerOrders).innerJoin(partners, eq(partners.id, partnerOrders.partnerId)).where(and(eq(partnerOrders.driverId, driver.id), isNull(partnerOrders.deletedAt))).orderBy(desc(partnerOrders.startedAt)).limit(50);
      const stops = await stopsOf(rows.map((row) => row.order.id));
      return rows.map((row) => ({ ...orderView(row.order, stops.get(row.order.id) ?? [], null, false), partner_name: row.partnerName }));
    },

    async createOrder(principal: Principal, input: { partner_id: string; service_id: string }, requestId: string) {
      const { actor, driver } = await requireOwnDriver(db, principal, 'orders.progress.own');
      return db.transaction(async (tx) => {
        const [link] = await tx.select({ driverId: partnerDrivers.driverId }).from(partnerDrivers).where(and(eq(partnerDrivers.partnerId, input.partner_id), eq(partnerDrivers.driverId, driver.id)));
        if (!link) throw new AppError(403, 'FORBIDDEN', 'Anda belum terdaftar sebagai driver mitra ini.');
        const [partner] = await tx.select().from(partners).where(and(eq(partners.id, input.partner_id), isNull(partners.deletedAt), eq(partners.status, 'ACTIVE'))).for('update');
        if (!partner) throw new AppError(404, 'NOT_FOUND', 'Mitra tidak ditemukan atau nonaktif.');
        const [service] = await tx.select().from(partnerServices).where(and(eq(partnerServices.id, input.service_id), eq(partnerServices.partnerId, partner.id), isNull(partnerServices.deletedAt), eq(partnerServices.status, 'ACTIVE')));
        if (!service) throw new AppError(404, 'NOT_FOUND', 'Tujuan tidak ditemukan.');
        const now = new Date();
        const today = businessDate(now);
        // A driver may work several Mitra orders at once (Cak Ed, 7 Des 2026); each order keeps its own progress.
        if (service.oncePerDay) {
          const [same] = await tx.select({ id: partnerOrders.id }).from(partnerOrders).where(and(eq(partnerOrders.driverId, driver.id), eq(partnerOrders.serviceId, service.id), eq(partnerOrders.businessDate, today), inArray(partnerOrders.status, ['ON_PROGRESS', 'COMPLETED']), isNull(partnerOrders.deletedAt))).limit(1);
          if (same) throw new AppError(409, 'PARTNER_VISIT_DONE', 'Kunjungan ini sudah dilaporkan hari ini.');
        }
        const [{ seq }] = await tx.update(partners).set({ nextSeq: sql`${partners.nextSeq} + 1` }).where(eq(partners.id, partner.id)).returning({ seq: sql<number>`${partners.nextSeq} - 1` }) as [{ seq: number }];
        const [user] = await tx.select({ name: users.displayName }).from(users).where(eq(users.id, actor.user.id));
        // Nama Stay (Cak Ed, 15 Nov 2026), falling back to the first name when none is set.
        const firstName = driver.username?.trim() || ((user?.name ?? driver.driverCode).trim().split(/\s+/)[0] ?? driver.driverCode);
        const code = invoiceCode(partner.invoicePrefix, now, seq, firstName, service.name);
        const [order] = await tx.insert(partnerOrders).values({
          partnerId: partner.id, serviceId: service.id, driverId: driver.id, invoiceCode: code, serviceName: service.name, stopMode: service.stopMode, patientFee: service.patientFee, driverFee: service.driverFee,
          outOfHoursCharge: isOutOfHours(now) ? service.outOfHoursCharge : 0, commissionPercent: partner.commissionPercent ?? service.commissionPercent, businessDate: today, startedAt: now,
        }).returning();
        await tx.insert(partnerOrderStops).values(stopLabels(service.name, service.stops, hasFixedStops(partner.kind, service.stopMode)).map((label, index) => ({ orderId: order!.id, seq: index + 1, label })));
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'partner_order.created', entityType: 'partner_order', entityId: order!.id, after: { invoice_code: code, service: service.name } });
        return { id: order!.id, invoice_code: code };
      });
    },

    /** Ongkir of a Send tambahan before the driver starts it. */
    async quoteSend(principal: Principal, partnerId: string, send: SendPriceInput) {
      const { driver } = await requireOwnDriver(db, principal, 'orders.progress.own');
      const [link] = await db.select({ driverId: partnerDrivers.driverId }).from(partnerDrivers).where(and(eq(partnerDrivers.partnerId, partnerId), eq(partnerDrivers.driverId, driver.id)));
      if (!link) throw new AppError(403, 'FORBIDDEN', 'Anda belum terdaftar sebagai driver mitra ini.');
      const price = await priceSend(principal, send);
      return { driver_fee: price.fee, charge: price.charge, total: price.fee + price.charge };
    },

    /** Order di luar perjanjian (Cak Ed, 23 Des 2026): the Send fields, priced like a regular Send; only the ongkir is claimed. */
    async createSendOrder(principal: Principal, partnerId: string, send: PartnerSendDetails, requestId: string) {
      const { actor, driver } = await requireOwnDriver(db, principal, 'orders.progress.own');
      const [link] = await db.select({ driverId: partnerDrivers.driverId }).from(partnerDrivers).where(and(eq(partnerDrivers.partnerId, partnerId), eq(partnerDrivers.driverId, driver.id)));
      if (!link) throw new AppError(403, 'FORBIDDEN', 'Anda belum terdaftar sebagai driver mitra ini.');
      const price = await priceSend(principal, send);
      return db.transaction(async (tx) => {
        const [partner] = await tx.select().from(partners).where(and(eq(partners.id, partnerId), isNull(partners.deletedAt), eq(partners.status, 'ACTIVE'))).for('update');
        if (!partner) throw new AppError(404, 'NOT_FOUND', 'Mitra tidak ditemukan atau nonaktif.');
        const now = new Date();
        const [{ seq }] = await tx.update(partners).set({ nextSeq: sql`${partners.nextSeq} + 1` }).where(eq(partners.id, partner.id)).returning({ seq: sql<number>`${partners.nextSeq} - 1` }) as [{ seq: number }];
        const [user] = await tx.select({ name: users.displayName }).from(users).where(eq(users.id, actor.user.id));
        const firstName = driver.username?.trim() || ((user?.name ?? driver.driverCode).trim().split(/\s+/)[0] ?? driver.driverCode);
        const name = 'Send ' + send.region;
        const code = invoiceCode(partner.invoicePrefix, now, seq, firstName, name);
        const [order] = await tx.insert(partnerOrders).values({
          partnerId: partner.id, serviceId: null, sendDetails: send, driverId: driver.id, invoiceCode: code, serviceName: name, stopMode: 'ARRIVAL', patientFee: price.fee, driverFee: price.fee,
          outOfHoursCharge: price.charge, commissionPercent: partner.commissionPercent ?? DEFAULT_PARTNER_PERCENT, businessDate: businessDate(now), startedAt: now,
        }).returning();
        await tx.insert(partnerOrderStops).values(SEND_STOP_LABELS.map((label, index) => ({ orderId: order!.id, seq: index + 1, label })));
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'partner_order.created', entityType: 'partner_order', entityId: order!.id, after: { invoice_code: code, send: true, ongkir: price.fee + price.charge } });
        return { id: order!.id, invoice_code: code };
      });
    },

    /** Parkir can be filled any time while the order runs (like the regular order); the last step keeps whatever was saved. */
    async setParking(principal: Principal, orderId: string, amount: number, requestId: string) {
      const { actor, driver } = await requireOwnDriver(db, principal, 'orders.progress.own');
      return db.transaction(async (tx) => {
        const [order] = await tx.select().from(partnerOrders).where(and(eq(partnerOrders.id, orderId), eq(partnerOrders.driverId, driver.id), isNull(partnerOrders.deletedAt))).for('update');
        if (!order) throw new AppError(404, 'NOT_FOUND', 'Order mitra tidak ditemukan.');
        if (order.status !== 'ON_PROGRESS') throw new AppError(409, 'ORDER_INVALID_STATE', 'Order sudah berada pada status akhir.');
        if (order.sendDetails) throw new AppError(422, 'VALIDATION_ERROR', 'Send tambahan hanya menagih ongkir, tanpa parkir.');
        await tx.update(partnerOrders).set({ parkingAmount: amount, updatedAt: new Date() }).where(eq(partnerOrders.id, order.id));
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'partner_order.parking_set', entityType: 'partner_order', entityId: order.id, before: { parking_amount: order.parkingAmount }, after: { parking_amount: amount } });
        return { id: order.id, parking_amount: amount };
      });
    },

    /** The next place in order. Needs a GPS point; ARRIVAL stops and an "Ada" need a photo. The last place completes the order. */
    async reportStop(principal: Principal, orderId: string, input: StopReport, requestId: string) {
      const { actor, driver } = await requireOwnDriver(db, principal, 'orders.progress.own');
      assertGpsOn(driver, 'melanjutkan progress');
      const [pre] = await db.select({ stopMode: partnerOrders.stopMode, startedAt: partnerOrders.startedAt }).from(partnerOrders).where(and(eq(partnerOrders.id, orderId), eq(partnerOrders.driverId, driver.id)));
      if (!pre) throw new AppError(404, 'NOT_FOUND', 'Order mitra tidak ditemukan.');
      // Checked before the photo is stored so a too-early report leaves no orphan file; the same rule is enforced again under the order lock below.
      const [{ last }] = await db.select({ last: sql<Date | null>`max(${partnerOrderStops.reportedAt})` }).from(partnerOrderStops).where(eq(partnerOrderStops.orderId, orderId)) as [{ last: Date | null }];
      const earlyWait = Math.ceil(minStopGapSeconds() - (Date.now() - new Date(last ?? pre.startedAt).getTime()) / 1000);
      if (earlyWait > 0) throw new AppError(429, 'STOP_TOO_FAST', 'Tunggu ' + Math.ceil(earlyWait / 60) + ' menit lagi sebelum melaporkan tempat berikutnya.', { retry_after_seconds: earlyWait });
      if (pre.stopMode === 'ADA_KOSONG' && !input.result) throw new AppError(422, 'VALIDATION_ERROR', 'Pilih Ada atau Kosong.');
      // OTW Mitra is a movement with nothing to photograph; every other ARRIVAL step carries a live photo.
      const [upcoming] = await db.select({ label: partnerOrderStops.label }).from(partnerOrderStops).where(and(eq(partnerOrderStops.orderId, orderId), isNull(partnerOrderStops.reportedAt))).orderBy(asc(partnerOrderStops.seq)).limit(1);
      const needsPhoto = (pre.stopMode === 'ARRIVAL' && upcoming?.label !== STOP_OTW_LABEL) || input.result === 'ADA';
      if (needsPhoto && !input.photo) throw new AppError(422, 'VALIDATION_ERROR', 'Foto bukti wajib dilampirkan.');
      const uploaded = input.photo ? await (async () => { const decoded = decodeImageDataUrl(input.photo!, 'photo'); const stored = await storage.put(decoded.bytes, decoded.extension, 'orders'); return { objectKey: stored.objectKey, mimeType: decoded.mimeType, sizeBytes: stored.sizeBytes, checksum: stored.checksum }; })() : null;
      return db.transaction(async (tx) => {
        const [order] = await tx.select().from(partnerOrders).where(and(eq(partnerOrders.id, orderId), eq(partnerOrders.driverId, driver.id), isNull(partnerOrders.deletedAt))).for('update');
        if (!order) throw new AppError(404, 'NOT_FOUND', 'Order mitra tidak ditemukan.');
        if (order.status !== 'ON_PROGRESS') throw new AppError(409, 'ORDER_INVALID_STATE', 'Order sudah berada pada status akhir.');
        const stops = await tx.select().from(partnerOrderStops).where(eq(partnerOrderStops.orderId, order.id)).orderBy(asc(partnerOrderStops.seq));
        const next = stops.find((stop) => stop.reportedAt === null);
        if (!next) throw new AppError(409, 'ORDER_INVALID_STATE', 'Semua tempat sudah dilaporkan.');
        const [partner] = await tx.select().from(partners).where(eq(partners.id, order.partnerId));
        const now = new Date();
        const lastReport = [...stops].reverse().find((stop) => stop.reportedAt !== null)?.reportedAt ?? order.startedAt;
        const waitSeconds = Math.ceil(minStopGapSeconds() - (now.getTime() - lastReport.getTime()) / 1000);
        if (waitSeconds > 0) throw new AppError(429, 'STOP_TOO_FAST', 'Tunggu ' + Math.ceil(waitSeconds / 60) + ' menit lagi sebelum melaporkan tempat berikutnya.', { retry_after_seconds: waitSeconds });
        const isLast = next.seq === stops.length;
        let photoId: string | null = null;
        if (uploaded) { const [asset] = await tx.insert(fileAssets).values({ ...uploaded, ownerType: 'ORDER', ownerId: order.id, uploadedBy: actor.user.id }).returning({ id: fileAssets.id }); photoId = asset!.id; }
        await tx.update(partnerOrderStops).set({ result: input.result ?? null, reportedAt: now, latitude: input.latitude.toFixed(6), longitude: input.longitude.toFixed(6), accuracyM: input.accuracy_m ?? null, photoAssetId: photoId, note: input.note ?? null }).where(eq(partnerOrderStops.id, next.id));
        // The wait starts when the driver reports tiba at the tujuan and ends at OTW Mitra (Cak Ed, 16 Nov 2026); the charge follows the TIPE of the tujuan.
        const following = stops.find((stop) => stop.seq === next.seq + 1);
        if (partner?.allowWaiting && order.serviceId && following?.label === STOP_OTW_LABEL) {
          await tx.update(partnerOrders).set({ waitingStartedAt: now, waitingEndedAt: null, updatedAt: now }).where(eq(partnerOrders.id, order.id));
          order.waitingStartedAt = now; order.waitingEndedAt = null;
        }
        if (partner?.allowWaiting && order.serviceId && next.label === STOP_OTW_LABEL && order.waitingStartedAt && !order.waitingEndedAt) {
          const [svc] = await tx.select({ tariff: partnerServices.tariffType }).from(partnerServices).where(eq(partnerServices.id, order.serviceId));
          const charge = waitingCharge((now.getTime() - order.waitingStartedAt.getTime()) / 60_000, waitingCapped(svc?.tariff));
          await tx.update(partnerOrders).set({ waitingEndedAt: now, waitingCharge: charge, updatedAt: now }).where(eq(partnerOrders.id, order.id));
          order.waitingCharge = charge; order.waitingEndedAt = now;
        }
        if (!isLast) { await tx.update(partnerOrders).set({ updatedAt: now }).where(eq(partnerOrders.id, order.id)); return { id: order.id, status: 'ON_PROGRESS', completed: false }; }
        // Last place: close the waiting, add the parkir, take the commission and complete.
        let waiting = order.waitingCharge;
        let waitingEnded = order.waitingEndedAt;
        if (order.waitingStartedAt && !order.waitingEndedAt) { waitingEnded = now; waiting = waitingCharge((now.getTime() - order.waitingStartedAt.getTime()) / 60_000); }
        const parking = order.sendDetails ? 0 : input.parking_amount ?? order.parkingAmount;
        const final = { ...order, waitingCharge: waiting, parkingAmount: parking };
        // Bebas komisi per bulan belongs to a tujuan; a Send tambahan always carries the setoran.
        let ordinal = 1;
        let free = 0;
        if (order.serviceId) {
          const done = await tx.select({ total: sql<number>`count(*)::int` }).from(partnerOrders).where(and(eq(partnerOrders.driverId, driver.id), eq(partnerOrders.serviceId, order.serviceId), eq(partnerOrders.status, 'COMPLETED'), sql`left(${partnerOrders.businessDate}, 7) = ${monthKey(order.startedAt)}`));
          const [service] = await tx.select({ free: partnerServices.commissionFreeMonthly }).from(partnerServices).where(eq(partnerServices.id, order.serviceId));
          ordinal = (done[0]?.total ?? 0) + 1;
          free = service?.free ?? 0;
        }
        const commission = commissionFor(money(final), Number(order.commissionPercent), ordinal, free);
        await tx.update(partnerOrders).set({ status: 'COMPLETED', completedAt: now, waitingCharge: waiting, waitingEndedAt: waitingEnded, parkingAmount: parking, commissionAmount: commission, updatedAt: now }).where(eq(partnerOrders.id, order.id));
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'partner_order.completed', entityType: 'partner_order', entityId: order.id, after: { invoice_code: order.invoiceCode, driver_total: driverTotal(money(final)), commission } });
        return { id: order.id, status: 'COMPLETED', completed: true, driver_total: driverTotal(money(final)), commission_amount: commission };
      });
    },

  };
}
export type PartnerService = ReturnType<typeof createPartnerService>;

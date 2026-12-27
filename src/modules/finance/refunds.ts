import { emit, keys } from '../realtime/hub.js';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, desc, eq, inArray, lt, or, sql, type SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import type { FileStorage } from '../../adapters/storage.js';
import type { Database, Transaction } from '../../db/client.js';
import { driverDeposits, driverRefundRequests, drivers, fileAssets, orders, payments, transferClaims, users } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import { AppError } from '../../shared/errors.js';
import { withIdempotency } from '../../shared/idempotency.js';
import { decodeImageDataUrl } from '../../shared/images.js';
import { countByColumn, decodeCursor, pageOf, pageQuery, withStats, pageOffset } from '../../shared/pagination.js';
import { businessDate } from '../../shared/time.js';
import type { Principal } from '../auth/service.js';
import { applyBidStatus } from '../drivers/operations.js';
import { requireOwnDriver } from '../drivers/access.js';
import { idr, queueAdminNotice, queueDriverNotice } from '../notifications/triggers.js';
import { authorize } from '../rbac/policy.js';
import { findActiveSaldoAccount, postAccountEntry } from './accounts.js';
import { claimableAmount } from './claims.js';
import { driverKasbonRemaining } from './driver-kasbon.js';
import { postEntry } from './ledger.js';

type Tally = { count: number; amount: number };
/** Money the driver would lose by leaving now: an inactive driver can no longer submit a Klaim Transfer or see a top-up through. */
export type RefundOutstanding = { unclaimed: Tally; claims: Tally; deposits: Tally };

async function outstandingOf(store: Database | Transaction, driverIds: string[]): Promise<Map<string, RefundOutstanding>> {
  const found = new Map<string, RefundOutstanding>();
  if (!driverIds.length) return found;
  const tally = (amount: SQL | AnyPgColumn) => ({ count: sql<number>`count(*)::int`, amount: sql<number>`coalesce(sum(${amount}), 0)::int` });
  const [unclaimed, claims, deposits] = [
    await store.select({ driverId: orders.assignedDriverId, ...tally(claimableAmount) }).from(orders).innerJoin(payments, eq(payments.orderId, orders.id))
      .where(and(inArray(orders.assignedDriverId, driverIds), eq(orders.status, 'COMPLETED'), eq(payments.method, 'BANK_TRANSFER'), eq(payments.claimStatus, 'NOT_CLAIMED'), sql`${claimableAmount} > 0`)).groupBy(orders.assignedDriverId),
    await store.select({ driverId: transferClaims.driverId, ...tally(transferClaims.totalAmount) }).from(transferClaims).where(and(inArray(transferClaims.driverId, driverIds), eq(transferClaims.status, 'SUBMITTED'))).groupBy(transferClaims.driverId),
    await store.select({ driverId: driverDeposits.driverId, ...tally(driverDeposits.amount) }).from(driverDeposits).where(and(inArray(driverDeposits.driverId, driverIds), eq(driverDeposits.status, 'PENDING_REVIEW'))).groupBy(driverDeposits.driverId),
  ];
  const pick = (rows: { driverId: string | null; count: number; amount: number }[], id: string): Tally => { const row = rows.find((item) => item.driverId === id); return { count: row?.count ?? 0, amount: row?.amount ?? 0 }; };
  for (const id of driverIds) {
    const all = { unclaimed: pick(unclaimed, id), claims: pick(claims, id), deposits: pick(deposits, id) };
    if (all.unclaimed.count + all.claims.count + all.deposits.count > 0) found.set(id, all);
  }
  return found;
}

const submitSchema = z.object({ reason: z.string().trim().max(300).optional() }).strict();
const reviewSchema = z.object({ decision: z.enum(['APPROVE', 'REJECT']), proof: z.string().min(64).max(1_400_000).optional(), note: z.string().trim().max(300).optional(), confirm_outstanding: z.boolean().optional() }).strict()
  .superRefine((value, context) => {
    if (value.decision === 'APPROVE' && !value.proof) context.addIssue({ code: 'custom', path: ['proof'], message: 'Bukti transfer ke rekening driver wajib diunggah.' });
    if (value.decision === 'REJECT' && (value.note?.length ?? 0) < 3) context.addIssue({ code: 'custom', path: ['note'], message: 'Alasan penolakan wajib diisi.' });
  });
const listQuery = pageQuery.extend({ status: z.enum(['SUBMITTED', 'CANCELLED', 'APPROVED', 'REJECTED']).optional(), id: z.string().uuid().optional() });

export function createRefundService(db: Database, storage: FileStorage) {
  const view = (row: typeof driverRefundRequests.$inferSelect) => ({
    id: row.id, request_number: row.requestNumber, status: row.status, amount: row.amount, reason: row.reason,
    submitted_at: row.submittedAt, cancelled_at: row.cancelledAt, reviewed_at: row.reviewedAt, review_note: row.reviewNote,
    pay_proof_file_id: row.payProofAssetId, paid_amount: row.paidAmount,
  });

  async function nextNumber(tx: Transaction): Promise<string> {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('code:RFD'))`);
    const stamp = businessDate().replaceAll('-', '').slice(2);
    const [row] = await tx.select({ total: sql<number>`count(*)::int` }).from(driverRefundRequests).where(sql`${driverRefundRequests.requestNumber} like ${'RFD-' + stamp + '-%'}`);
    return 'RFD-' + stamp + '-' + String((row?.total ?? 0) + 1).padStart(4, '0');
  }

  return {
    /** Submitting is a resignation signal: the driver is forced OFF BID (Owner, 12 Okt 2026) so no new order can be
     * taken while the request is pending — they can cancel it themselves at any time to go back to normal. */
    async submit(principal: Principal, input: { reason?: string | undefined }, requestId: string) {
      return db.transaction(async (tx) => {
        const { actor, driver: ownDriver } = await requireOwnDriver(tx, principal, 'settlements.claim.own');
        const [driver] = await tx.select().from(drivers).where(eq(drivers.id, ownDriver.id)).for('update');
        if (!driver) throw new AppError(404, 'NOT_FOUND', 'Driver tidak ditemukan.');
        if (await driverKasbonRemaining(tx, driver.id) > 0) throw new AppError(422, 'KASBON_UNPAID', 'Lunasi dulu kasbon Anda sebelum mengajukan refund saldo.');
        if (driver.balanceAmount <= 0) throw new AppError(422, 'NO_BALANCE_TO_REFUND', 'Saldo Anda Rp0 atau kurang, tidak ada yang bisa di-refund.');
        if (driver.currentActiveOrderCount > 0) throw new AppError(422, 'DRIVER_HAS_ACTIVE_ORDERS', 'Selesaikan atau batalkan order aktif Anda sebelum mengajukan resign.', { active_orders: driver.currentActiveOrderCount });
        const [existing] = await tx.select({ id: driverRefundRequests.id }).from(driverRefundRequests).where(and(eq(driverRefundRequests.driverId, driver.id), eq(driverRefundRequests.status, 'SUBMITTED')));
        if (existing) throw new AppError(409, 'REFUND_ALREADY_PENDING', 'Anda sudah punya pengajuan refund yang masih menunggu diproses.');
        const number = await nextNumber(tx);
        const [row] = await tx.insert(driverRefundRequests).values({ requestNumber: number, driverId: driver.id, amount: driver.balanceAmount, reason: input.reason ?? null }).returning();
        emit('finance', [keys.staff, keys.driver(driver.id)]);
        emit('cue_finance_resign', [keys.staff], { text: 'Driver ' + (driver.username ?? driver.driverCode) + ' mengajukan resign dan refund saldo' });
        if (driver.bidStatus !== 'OFF_BID') await applyBidStatus(tx, driver.id, 'OFF_BID', { source: 'DRIVER', actorId: actor.user.id, requestId, reason: 'Mengajukan resign dan refund saldo ' + number });
        await queueAdminNotice(tx, { permission: 'settlements.verify', template: 'ADMIN_NEW_REFUND', pushTitle: 'Refund Menunggu', pushBody: 'Pengajuan refund baru dari ' + actor.user.displayName + '.', path: '/keuangan?tab=refunds&open=' + row!.id, dedupeKey: 'admin-refund:' + row!.id, entityType: 'driver_refund_request', entityId: row!.id, values: { nama: actor.user.displayName, nomor: number, nominal: idr(driver.balanceAmount) } });
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'finance.refund.submitted', entityType: 'driver_refund_request', entityId: row!.id, after: { request_number: number, amount: driver.balanceAmount } });
        return view(row!);
      });
    },

    async ownRequests(principal: Principal, query: { limit: number; cursor?: string | undefined }) {
      const { driver } = await requireOwnDriver(db, principal, 'settlements.claim.own');
      const cursor = decodeCursor(query.cursor);
      const rows = await db.select().from(driverRefundRequests).where(and(eq(driverRefundRequests.driverId, driver.id), cursor ? or(lt(driverRefundRequests.submittedAt, new Date(cursor.t)), and(eq(driverRefundRequests.submittedAt, new Date(cursor.t)), lt(driverRefundRequests.id, cursor.id))) : undefined))
        .orderBy(desc(driverRefundRequests.submittedAt), desc(driverRefundRequests.id)).limit(query.limit + 1).offset(pageOffset(query));
      return pageOf(rows.map(view), query.limit, (row) => ({ t: row.submitted_at.toISOString(), id: row.id }));
    },

    /** The driver changed their mind: only while still SUBMITTED. Does not restore ON BID on its own — the driver goes ON BID themselves, same as any other day. */
    async cancel(principal: Principal, requestIdParam: string, requestId: string) {
      return db.transaction(async (tx) => {
        const { actor, driver } = await requireOwnDriver(tx, principal, 'settlements.claim.own');
        const [row] = await tx.select().from(driverRefundRequests).where(and(eq(driverRefundRequests.id, requestIdParam), eq(driverRefundRequests.driverId, driver.id))).for('update');
        if (!row) throw new AppError(404, 'NOT_FOUND', 'Pengajuan tidak ditemukan.');
        if (row.status !== 'SUBMITTED') throw new AppError(409, 'REFUND_ALREADY_REVIEWED', 'Pengajuan ini sudah diproses.', { status: row.status });
        const [updated] = await tx.update(driverRefundRequests).set({ status: 'CANCELLED', cancelledAt: new Date() }).where(eq(driverRefundRequests.id, row.id)).returning();
        emit('finance', [keys.staff, keys.driver(row.driverId)]);
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'finance.refund.cancelled', entityType: 'driver_refund_request', entityId: row.id, before: { status: 'SUBMITTED' }, after: { status: 'CANCELLED' } });
        return view(updated!);
      });
    },

    async list(principal: Principal, query: { status?: 'SUBMITTED' | 'CANCELLED' | 'APPROVED' | 'REJECTED' | undefined; id?: string | undefined; limit: number; cursor?: string | undefined }) {
      await authorize(db, principal.userId, principal.sessionId, 'settlements.read.all');
      const cursor = decodeCursor(query.cursor);
      const rows = await db.select({ row: driverRefundRequests, driver_code: drivers.driverCode, full_name: users.displayName, bank_name: drivers.bankName, bank_account_number: drivers.bankAccountNumber }).from(driverRefundRequests)
        .innerJoin(drivers, eq(drivers.id, driverRefundRequests.driverId)).innerJoin(users, eq(users.id, drivers.userId))
        .where(and(query.id ? eq(driverRefundRequests.id, query.id) : undefined, query.status ? eq(driverRefundRequests.status, query.status) : undefined, cursor ? or(lt(driverRefundRequests.submittedAt, new Date(cursor.t)), and(eq(driverRefundRequests.submittedAt, new Date(cursor.t)), lt(driverRefundRequests.id, cursor.id))) : undefined))
        .orderBy(desc(driverRefundRequests.submittedAt), desc(driverRefundRequests.id)).limit(query.limit + 1).offset(pageOffset(query));
      const open = await outstandingOf(db, rows.filter((item) => item.row.status === 'SUBMITTED').map((item) => item.row.driverId));
      return withStats(pageOf(rows.map((item) => ({ ...view(item.row), outstanding: item.row.status === 'SUBMITTED' ? open.get(item.row.driverId) ?? null : null, driver_id: item.row.driverId, driver_code: item.driver_code, full_name: item.full_name, bank_name: item.bank_name, bank_account_number: item.bank_account_number })), query.limit, (row) => ({ t: row.submitted_at.toISOString(), id: row.id })), { counts: await countByColumn(db, driverRefundRequests, driverRefundRequests.status) });
    },

    /** Approving pays out the driver's LIVE balance (not the snapshot at submission, which may be stale) and
     * deactivates the account in one step (Owner, 12 Okt 2026). Rejecting leaves the driver OFF BID but otherwise
     * untouched — they go ON BID again themselves whenever they like. */
    async review(principal: Principal, requestIdParam: string, input: { decision: 'APPROVE' | 'REJECT'; proof?: string | undefined; note?: string | undefined; confirm_outstanding?: boolean | undefined }, requestId: string) {
      const image = input.proof ? decodeImageDataUrl(input.proof, 'proof') : null;
      const stored = image ? await storage.put(image.bytes, image.extension, 'refunds') : null; // uploaded before the transaction opens (perf audit, 13 Okt 2026)
      return db.transaction(async (tx) => {
        // Elevated (fresh Google re-login) since APPROVE pays out the driver's whole balance, same as
        // settlements.adjust (Owner decision, 12 Okt 2026 — previously inconsistent, found in a security audit).
        const actor = await authorize(tx, principal.userId, principal.sessionId, 'settlements.verify', true);
        const [row] = await tx.select().from(driverRefundRequests).where(eq(driverRefundRequests.id, requestIdParam)).for('update');
        if (!row) throw new AppError(404, 'NOT_FOUND', 'Pengajuan tidak ditemukan.');
        if (row.status !== 'SUBMITTED') throw new AppError(409, 'REFUND_ALREADY_REVIEWED', 'Pengajuan ini sudah diproses.', { status: row.status });
        const [driver] = await tx.select().from(drivers).where(eq(drivers.id, row.driverId)).for('update');
        if (!driver) throw new AppError(404, 'NOT_FOUND', 'Driver tidak ditemukan.');
        const now = new Date();

        if (input.decision === 'REJECT') {
          const [updated] = await tx.update(driverRefundRequests).set({ status: 'REJECTED', reviewedBy: actor.user.id, reviewedAt: now, reviewNote: input.note ?? null }).where(eq(driverRefundRequests.id, row.id)).returning();
          emit('finance', [keys.staff, keys.driver(row.driverId)]);
          await queueDriverNotice(tx, { driverId: row.driverId, template: 'REFUND_REJECTED', dedupeKey: 'refund:' + row.id, entityType: 'driver_refund_request', entityId: row.id,
            values: { nomor: row.requestNumber, catatan: input.note ? ' (' + input.note + ')' : '' } });
          await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'finance.refund.rejected', entityType: 'driver_refund_request', entityId: row.id, before: { status: 'SUBMITTED' }, after: { status: 'REJECTED' } });
          return view(updated!);
        }

        if (driver.currentActiveOrderCount > 0) throw new AppError(422, 'DRIVER_HAS_ACTIVE_ORDERS', 'Driver punya order aktif baru sejak mengajukan. Selesaikan dulu sebelum menyetujui.', { active_orders: driver.currentActiveOrderCount });
        if (await driverKasbonRemaining(tx, driver.id) > 0) throw new AppError(422, 'KASBON_UNPAID', 'Driver masih punya kasbon yang belum lunas.');
        // A warning, not a block (Cak Ed, 22 Des 2026): Finance may settle it another way, but never approves without having seen it.
        const outstanding = (await outstandingOf(tx, [driver.id])).get(driver.id);
        if (outstanding && !input.confirm_outstanding) throw new AppError(409, 'REFUND_OUTSTANDING', 'Driver ini masih punya Klaim Transfer atau top-up yang belum beres. Selesaikan dulu, atau setujui dengan konfirmasi.', { outstanding });
        const payout = Math.max(0, driver.balanceAmount);
        let proofId: string | null = null;
        if (stored) {
          const [asset] = await tx.insert(fileAssets).values({ objectKey: stored.objectKey, mimeType: image!.mimeType, sizeBytes: stored.sizeBytes, checksum: stored.checksum, ownerType: 'DRIVER_REFUND_REQUEST', ownerId: row.id, uploadedBy: actor.user.id }).returning({ id: fileAssets.id });
          proofId = asset!.id;
        }
        if (payout > 0) {
          await postEntry(tx, { driverId: driver.id, type: 'BALANCE_REFUND', amount: -payout, businessDate: businessDate(), description: 'Refund saldo resign ' + row.requestNumber, createdBy: actor.user.id });
          const saldo = await findActiveSaldoAccount(tx);
          if (saldo) await postAccountEntry(tx, { accountId: saldo.id, direction: 'OUT', amount: payout, source: 'DRIVER_REFUND', referenceId: row.id, businessDate: businessDate(), description: 'Refund saldo resign driver ' + row.requestNumber, createdBy: actor.user.id });
        }
        // A blacklisted driver stays blacklisted: INACTIVE would free the NIK and WhatsApp number for a new registration.
        const driverStatus = driver.status === 'BLACKLISTED' ? 'BLACKLISTED' : 'INACTIVE';
        await tx.update(drivers).set({ status: driverStatus, updatedAt: now }).where(eq(drivers.id, driver.id));
        if (driver.bidStatus !== 'OFF_BID') await applyBidStatus(tx, driver.id, 'OFF_BID', { source: 'ADMIN', actorId: actor.user.id, requestId, reason: 'Resign disetujui: ' + row.requestNumber });
        const [updated] = await tx.update(driverRefundRequests).set({ status: 'APPROVED', reviewedBy: actor.user.id, reviewedAt: now, reviewNote: input.note ?? null, payProofAssetId: proofId, paidAmount: payout }).where(eq(driverRefundRequests.id, row.id)).returning();
        emit('finance', [keys.staff, keys.driver(row.driverId)]);
        await queueDriverNotice(tx, { driverId: row.driverId, template: 'REFUND_APPROVED', dedupeKey: 'refund:' + row.id, entityType: 'driver_refund_request', entityId: row.id,
          values: { nomor: row.requestNumber, nominal: idr(payout) } });
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'finance.refund.approved', entityType: 'driver_refund_request', entityId: row.id, before: { status: 'SUBMITTED' }, after: { status: 'APPROVED', paid_amount: payout, driver_status: driverStatus, ...(outstanding ? { outstanding } : {}) } });
        return view(updated!);
      });
    },
  };
}

type Authenticate = (request: FastifyRequest) => Promise<Principal>;

export function registerRefundRoutes(app: FastifyInstance, db: Database, storage: FileStorage, authenticate: Authenticate) {
  const service = createRefundService(db, storage);
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  const paged = (request: FastifyRequest, result: { data: unknown; page: unknown }) => ({ data: result.data, meta: { request_id: request.id, page: result.page } });
  const id = (params: unknown, name: string): string => z.object({ [name]: z.string().uuid() }).parse(params)[name]!;

  app.get('/api/v1/driver/refund-requests', async (request) => paged(request, await service.ownRequests(await authenticate(request), pageQuery.parse(request.query))));
  app.post('/api/v1/driver/refund-requests', async (request, reply) => {
    const principal = await authenticate(request);
    const input = submitSchema.parse(request.body ?? {});
    const key = typeof request.headers['idempotency-key'] === 'string' ? request.headers['idempotency-key'] : undefined;
    const result = await withIdempotency(db, { actorKey: principal.userId ?? principal.sessionId, path: '/driver/refund-requests', key, payload: input }, async () => ({ status: 201, body: envelope(request, await service.submit(principal, input, request.id)) }));
    if (result.replayed) reply.header('idempotent-replayed', 'true');
    return reply.code(result.status).send(result.body);
  });
  app.post('/api/v1/driver/refund-requests/:request_id/cancel', async (request) => envelope(request, await service.cancel(await authenticate(request), id(request.params, 'request_id'), request.id)));

  app.get('/api/v1/admin/finance/refund-requests', async (request) => paged(request, await service.list(await authenticate(request), listQuery.parse(request.query))));
  app.post('/api/v1/admin/finance/refund-requests/:request_id/review', { bodyLimit: 1_800_000 }, async (request) => {
    const principal = await authenticate(request);
    const input = reviewSchema.parse(request.body);
    return envelope(request, await service.review(principal, id(request.params, 'request_id'), input, request.id));
  });
}

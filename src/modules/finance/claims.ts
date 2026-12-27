import { emit, keys } from '../realtime/hub.js';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, desc, eq, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { FileStorage } from '../../adapters/storage.js';
import type { Database, Transaction } from '../../db/client.js';
import { companyAccounts, driverBalanceEntries, drivers, fileAssets, orders, payments, transferClaims, users } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import { AppError } from '../../shared/errors.js';
import { withIdempotency } from '../../shared/idempotency.js';
import { decodeImageDataUrl } from '../../shared/images.js';
import { countByColumn, decodeCursor, pageOf, pageQuery, withStats, pageOffset } from '../../shared/pagination.js';
import { businessDate } from '../../shared/time.js';
import type { Principal } from '../auth/service.js';
import { requireOwnDriver } from '../drivers/access.js';
import { idr, proofLink, queueAdminNotice, queueDriverNotice } from '../notifications/triggers.js';
import { authorize } from '../rbac/policy.js';
import { postAccountEntry } from './accounts.js';

type ClaimItem = { order_id: string; order_code: string; amount: number };
type ClaimItemWithProof = ClaimItem & { proof_asset_id: string | null };

const claimSchema = z.object({ order_ids: z.array(z.string().uuid()).min(1).max(50) }).strict().refine((value) => new Set(value.order_ids).size === value.order_ids.length, { message: 'Order duplikat.', path: ['order_ids'] });
const reviewSchema = z.object({ decision: z.enum(['PAY', 'REJECT']), proof: z.string().min(64).max(1_400_000).optional(), note: z.string().trim().max(300).optional(), account_id: z.string().uuid().optional() }).strict()
  .superRefine((value, context) => {
    if (value.decision === 'PAY' && !value.proof) context.addIssue({ code: 'custom', path: ['proof'], message: 'Bukti pembayaran ke driver wajib diunggah.' });
    if (value.decision === 'PAY' && !value.account_id) context.addIssue({ code: 'custom', path: ['account_id'], message: 'Pilih rekening yang menerima transfer pelanggan ini.' });
    if (value.decision === 'REJECT' && (value.note?.length ?? 0) < 3) context.addIssue({ code: 'custom', path: ['note'], message: 'Alasan penolakan wajib diisi.' });
  });
const listQuery = pageQuery.extend({ status: z.enum(['SUBMITTED', 'PAID_OUT', 'REJECTED']).optional(), id: z.string().uuid().optional() });

/**
 * What Cak Ed owes the driver for a transfer order: what the customer transferred for the ongkir, charges and goods. A discount on the ongkir already went to
 * the driver's saldo when the order was done (PROMO_REIMBURSEMENT, 22 Des 2026), so it is only added for an order finished before that rule. A Merchant's promo
 * is the Merchant's own: the driver paid the store that much less (storePayable). The commission was already taken from the saldo as well.
 * Tarik Tunai paid into a Cak Ed account: the driver handed the customer their own cash, so the Nominal is owed back too.
 */
export const claimableAmount = sql<number>`(${orders.totalAmount} + case when ${orders.rewardDiscountAmount} > 0 and not exists (
  select 1 from ${driverBalanceEntries} where ${driverBalanceEntries.driverId} = ${orders.assignedDriverId} and ${driverBalanceEntries.orderId} = ${orders.id} and ${driverBalanceEntries.entryType} = 'PROMO_REIMBURSEMENT') then ${orders.rewardDiscountAmount} else 0 end
  + case when ${orders.cashDetail}->>'channel' = 'COMPANY' and coalesce(${orders.cashDetail} ->> 'handler', '') <> 'ADMIN' then (${orders.cashDetail}->>'amount')::int else 0 end)::int`;

export function createClaimService(db: Database, storage: FileStorage) {
  const view = (row: typeof transferClaims.$inferSelect) => ({
    id: row.id, claim_number: row.claimNumber, status: row.status, total_amount: row.totalAmount, items: row.items as ClaimItem[], submitted_at: row.submittedAt,
    reviewed_at: row.reviewedAt, review_note: row.reviewNote, pay_proof_file_id: row.payProofAssetId, account_id: row.accountId,
  });

  async function nextNumber(tx: Transaction): Promise<string> {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('code:KTF'))`);
    const stamp = businessDate().replaceAll('-', '').slice(2);
    const [row] = await tx.select({ total: sql<number>`count(*)::int` }).from(transferClaims).where(sql`${transferClaims.claimNumber} like ${'KTF-' + stamp + '-%'}`);
    return 'KTF-' + stamp + '-' + String((row?.total ?? 0) + 1).padStart(4, '0');
  }

  return {
    async eligible(principal: Principal) {
      const { driver } = await requireOwnDriver(db, principal, 'settlements.claim.own');
      const rows = await db.select({ id: orders.id, order_code: orders.orderCode, customer_name: orders.customerNameSnapshot, completed_at: orders.completedAt, total_paid: orders.totalAmount, amount: claimableAmount })
        .from(orders).innerJoin(payments, eq(payments.orderId, orders.id))
        .where(and(eq(orders.assignedDriverId, driver.id), eq(orders.status, 'COMPLETED'), eq(payments.method, 'BANK_TRANSFER'), eq(payments.claimStatus, 'NOT_CLAIMED'), sql`${claimableAmount} > 0`))
        .orderBy(desc(orders.completedAt)).limit(200);
      const items = rows.map(({ id, ...row }) => ({ order_id: id, ...row }));
      return { items, total_amount: items.reduce((sum, item) => sum + item.amount, 0) };
    },

    async submit(principal: Principal, input: { order_ids: string[] }, requestId: string) {
      const { actor, driver } = await requireOwnDriver(db, principal, 'settlements.claim.own');
      return db.transaction(async (tx) => {
        const rows = await tx.select({ orderId: orders.id, orderCode: orders.orderCode, status: orders.status, driverId: orders.assignedDriverId, amount: claimableAmount, method: payments.method, claim: payments.claimStatus, paymentId: payments.id })
          .from(orders).innerJoin(payments, eq(payments.orderId, orders.id)).where(inArray(orders.id, input.order_ids)).for('update', { of: payments });
        const invalid = input.order_ids.filter((id) => {
          const row = rows.find((item) => item.orderId === id);
          return !row || row.driverId !== driver.id || row.status !== 'COMPLETED' || row.method !== 'BANK_TRANSFER' || row.claim !== 'NOT_CLAIMED' || row.amount <= 0;
        });
        if (invalid.length) throw new AppError(422, 'CLAIM_ORDER_INVALID', 'Sebagian order tidak dapat diklaim (belum selesai, bukan transfer, atau sudah diklaim).', { order_ids: invalid });
        const items: ClaimItem[] = rows.map((row) => ({ order_id: row.orderId, order_code: row.orderCode, amount: row.amount }));
        const total = items.reduce((sum, item) => sum + item.amount, 0);
        const number = await nextNumber(tx);
        const [claim] = await tx.insert(transferClaims).values({ claimNumber: number, driverId: driver.id, totalAmount: total, items }).returning();
        await tx.update(payments).set({ claimStatus: 'SUBMITTED', claimId: claim!.id, updatedAt: new Date() }).where(inArray(payments.id, rows.map((row) => row.paymentId)));
        emit('finance', [keys.staff, keys.driver(driver.id)]);
        emit('cue_finance_claim', [keys.staff], { text: 'Ada pengajuan klaim TF baru dari Driver ' + (driver.username ?? driver.driverCode) });
        await queueAdminNotice(tx, { permission: 'settlements.verify', template: 'ADMIN_NEW_CLAIM', pushTitle: 'Klaim TF Menunggu', pushBody: 'Pengajuan klaim TF baru dari ' + actor.user.displayName + '.', path: '/keuangan?tab=claims&open=' + claim!.id, link: proofLink('klaim', claim!.id), dedupeKey: 'admin-claim:' + claim!.id, entityType: 'transfer_claim', entityId: claim!.id, values: { nama: actor.user.displayName + ' (' + (driver.username ?? driver.driverCode) + ')', nomor: number, nominal: idr(total) } });
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'finance.claim.submitted', entityType: 'transfer_claim', entityId: claim!.id, after: { claim_number: number, total, orders: items.length } });
        return view(claim!);
      });
    },

    async ownClaims(principal: Principal, query: { limit: number; cursor?: string | undefined }) {
      const { driver } = await requireOwnDriver(db, principal, 'settlements.claim.own');
      const cursor = decodeCursor(query.cursor);
      const rows = await db.select().from(transferClaims).where(and(eq(transferClaims.driverId, driver.id), cursor ? or(lt(transferClaims.submittedAt, new Date(cursor.t)), and(eq(transferClaims.submittedAt, new Date(cursor.t)), lt(transferClaims.id, cursor.id))) : undefined))
        .orderBy(desc(transferClaims.submittedAt), desc(transferClaims.id)).limit(query.limit + 1).offset(pageOffset(query));
      return pageOf(rows.map(view), query.limit, (row) => ({ t: row.submitted_at.toISOString(), id: row.id }));
    },

    async list(principal: Principal, query: { status?: 'SUBMITTED' | 'PAID_OUT' | 'REJECTED' | undefined; id?: string | undefined; limit: number; cursor?: string | undefined }) {
      await authorize(db, principal.userId, principal.sessionId, 'settlements.read.all');
      const cursor = decodeCursor(query.cursor);
      const rows = await db.select({ row: transferClaims, driver_code: drivers.driverCode, full_name: users.displayName, bank_name: drivers.bankName, bank_account_number: drivers.bankAccountNumber }).from(transferClaims)
        .innerJoin(drivers, eq(drivers.id, transferClaims.driverId)).innerJoin(users, eq(users.id, drivers.userId))
        .where(and(query.id ? eq(transferClaims.id, query.id) : undefined, query.status ? eq(transferClaims.status, query.status) : undefined, cursor ? or(lt(transferClaims.submittedAt, new Date(cursor.t)), and(eq(transferClaims.submittedAt, new Date(cursor.t)), lt(transferClaims.id, cursor.id))) : undefined))
        .orderBy(desc(transferClaims.submittedAt), desc(transferClaims.id)).limit(query.limit + 1).offset(pageOffset(query));
      // The customer's own transfer proof lives on each order's payment, never copied into the claim snapshot — looked
      // up here so Finance can check it against the mutasi bank before paying (Owner, 11 Okt 2026: was missing entirely).
      const orderIds = rows.flatMap((item) => (item.row.items as ClaimItem[]).map((claimItem) => claimItem.order_id));
      const proofByOrder = orderIds.length
        ? new Map((await db.select({ orderId: payments.orderId, proofAssetId: payments.proofAssetId }).from(payments).where(inArray(payments.orderId, orderIds))).map((row) => [row.orderId, row.proofAssetId]))
        : new Map<string, string | null>();
      const withProof = (claim: ReturnType<typeof view>): ReturnType<typeof view> & { items: ClaimItemWithProof[] } => ({ ...claim, items: claim.items.map((claimItem) => ({ ...claimItem, proof_asset_id: proofByOrder.get(claimItem.order_id) ?? null })) });
      // Finance pays out to this account, so the number is shown in full to the people allowed to see claims.
      return withStats(pageOf(rows.map((item) => ({ ...withProof(view(item.row)), driver_id: item.row.driverId, driver_code: item.driver_code, full_name: item.full_name, bank_name: item.bank_name, bank_account_number: item.bank_account_number })), query.limit, (row) => ({ t: row.submitted_at.toISOString(), id: row.id })), { counts: await countByColumn(db, transferClaims, transferClaims.status) });
    },

    async review(principal: Principal, claimId: string, input: { decision: 'PAY' | 'REJECT'; proof?: string | undefined; note?: string | undefined; account_id?: string | undefined }, requestId: string) {
      const image = input.proof ? decodeImageDataUrl(input.proof, 'proof') : null;
      // Uploaded before the transaction opens (perf audit, 13 Okt 2026) — only when PAY actually needs it, same
      // condition as the insert below.
      const stored = input.decision === 'PAY' && image ? await storage.put(image.bytes, image.extension, 'claims') : null;
      return db.transaction(async (tx) => {
        // Elevated (fresh Google re-login) since PAY moves money to the driver, same as settlements.adjust (Owner
        // decision, 12 Okt 2026 — previously inconsistent, found in a security audit).
        const actor = await authorize(tx, principal.userId, principal.sessionId, 'settlements.verify', true);
        const [claim] = await tx.select().from(transferClaims).where(eq(transferClaims.id, claimId)).for('update');
        if (!claim) throw new AppError(404, 'NOT_FOUND', 'Klaim tidak ditemukan.');
        if (claim.status !== 'SUBMITTED') throw new AppError(409, 'CLAIM_ALREADY_REVIEWED', 'Klaim ini sudah diproses.', { status: claim.status });
        if (input.decision === 'PAY') {
          const [account] = await tx.select({ id: companyAccounts.id }).from(companyAccounts).where(and(eq(companyAccounts.id, input.account_id!), eq(companyAccounts.status, 'ACTIVE'), isNull(companyAccounts.deletedAt)));
          if (!account) throw new AppError(422, 'ACCOUNT_INVALID', 'Rekening penerima tidak ditemukan atau sudah nonaktif. Pilih rekening lain.');
        }
        const now = new Date();
        let proofId: string | null = null;
        if (input.decision === 'PAY' && stored) {
          const [asset] = await tx.insert(fileAssets).values({ objectKey: stored.objectKey, mimeType: image!.mimeType, sizeBytes: stored.sizeBytes, checksum: stored.checksum, ownerType: 'TRANSFER_CLAIM', ownerId: claim.id, uploadedBy: actor.user.id }).returning({ id: fileAssets.id });
          proofId = asset!.id;
        }
        const [updated] = await tx.update(transferClaims).set({ status: input.decision === 'PAY' ? 'PAID_OUT' : 'REJECTED', reviewedBy: actor.user.id, reviewedAt: now, reviewNote: input.note ?? null, payProofAssetId: proofId, accountId: input.decision === 'PAY' ? input.account_id : null }).where(eq(transferClaims.id, claim.id)).returning();
        emit('finance', [keys.staff, keys.driver(updated!.driverId)]);
        if (input.decision === 'PAY' && input.account_id) {
          await postAccountEntry(tx, { accountId: input.account_id, direction: 'IN', amount: claim.totalAmount, source: 'CLAIM_RECEIVED', referenceId: claim.id, businessDate: businessDate(), description: 'Transfer pelanggan untuk klaim ' + claim.claimNumber });
          await postAccountEntry(tx, { accountId: input.account_id, direction: 'OUT', amount: claim.totalAmount, source: 'CLAIM_PAYOUT', referenceId: claim.id, businessDate: businessDate(), description: 'Bayar klaim TF ke driver ' + claim.claimNumber });
        }
        const claimed = await tx.select({ orderId: payments.orderId }).from(payments).where(eq(payments.claimId, claim.id));
        await tx.update(payments).set(input.decision === 'PAY' ? { claimStatus: 'PAID_OUT', status: 'VERIFIED', updatedAt: now } : { claimStatus: 'NOT_CLAIMED', claimId: null, updatedAt: now }).where(eq(payments.claimId, claim.id));
        // Paying the driver means Finance has confirmed the customer's transfer, so the order counts as paid.
        if (input.decision === 'PAY' && claimed.length) await tx.update(orders).set({ paymentStatus: 'VERIFIED' }).where(inArray(orders.id, claimed.map((row) => row.orderId)));
        await queueDriverNotice(tx, { driverId: claim.driverId, template: input.decision === 'PAY' ? 'CLAIM_PAID' : 'CLAIM_REJECTED', dedupeKey: 'claim:' + claim.id, entityType: 'transfer_claim', entityId: claim.id,
          values: input.decision === 'PAY' ? { nomor: claim.claimNumber, nominal: idr(claim.totalAmount) } : { nomor: claim.claimNumber, catatan: input.note ? ' (' + input.note + ')' : '' } });
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: input.decision === 'PAY' ? 'finance.claim.paid' : 'finance.claim.rejected', entityType: 'transfer_claim', entityId: claim.id, before: { status: 'SUBMITTED' }, after: { status: updated!.status, total: claim.totalAmount } });
        return view(updated!);
      });
    },
  };
}

type Authenticate = (request: FastifyRequest) => Promise<Principal>;

export function registerClaimRoutes(app: FastifyInstance, db: Database, storage: FileStorage, authenticate: Authenticate) {
  const service = createClaimService(db, storage);
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  const paged = (request: FastifyRequest, result: { data: unknown; page: unknown }) => ({ data: result.data, meta: { request_id: request.id, page: result.page } });

  app.get('/api/v1/driver/claims/eligible', async (request) => envelope(request, await service.eligible(await authenticate(request))));
  app.get('/api/v1/driver/claims', async (request) => paged(request, await service.ownClaims(await authenticate(request), pageQuery.parse(request.query))));
  app.post('/api/v1/driver/claims', async (request, reply) => {
    const principal = await authenticate(request);
    const input = claimSchema.parse(request.body);
    const key = typeof request.headers['idempotency-key'] === 'string' ? request.headers['idempotency-key'] : undefined;
    const result = await withIdempotency(db, { actorKey: principal.userId ?? principal.sessionId, path: '/driver/claims', key, payload: input }, async () => ({ status: 201, body: envelope(request, await service.submit(principal, input, request.id)) }));
    if (result.replayed) reply.header('idempotent-replayed', 'true');
    return reply.code(result.status).send(result.body);
  });
  app.get('/api/v1/admin/finance/claims', async (request) => paged(request, await service.list(await authenticate(request), listQuery.parse(request.query))));
  app.post('/api/v1/admin/finance/claims/:claim_id/review', { bodyLimit: 1_800_000 }, async (request) => {
    const principal = await authenticate(request);
    const { claim_id } = z.object({ claim_id: z.string().uuid() }).parse(request.params);
    const input = reviewSchema.parse(request.body);
    return envelope(request, await service.review(principal, claim_id, input, request.id));
  });
}

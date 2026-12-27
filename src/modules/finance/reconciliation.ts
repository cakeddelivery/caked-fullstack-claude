import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Database } from '../../db/client.js';
import { accountReconciliations, companyAccounts, driverDeposits, users } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import { AppError } from '../../shared/errors.js';
import { businessDate } from '../../shared/time.js';
import type { Principal } from '../auth/service.js';
import { accountBalanceAsOf, accountBalanceOnDate } from '../reports/accounting.js';
import { authorize } from '../rbac/policy.js';
import { qrisUnsettledAsOf } from './qris.js';

/**
 * Owner, 12 Okt 2026: the ledger balance (`accountBalanceAsOf`) is already realtime — it updates the moment any
 * transaction posts. What was missing was a way to crosscheck it against the REAL balance in the bank. A row here
 * is a point-in-time comparison, not a correction: it never mutates account_transactions. If Admin finds a real
 * difference, they still use the existing "Koreksi manual" entry to fix the ledger itself.
 */
// Pencocokan sesuai kaidah rekonsiliasi (audit alokasi dana, 21 Des 2026): `as_of_date` = tanggal potong saldo bank yang diketik (default hari ini),
// dan selisih wajib diberi catatan penjelasan.
const createSchema = z.object({ actual_balance: z.number().int().min(0).max(1_000_000_000_000), note: z.string().trim().max(300).optional(), as_of_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).strict();
const listQuery = z.object({ limit: z.coerce.number().int().min(1).max(100).default(20) }).strict();

export function createReconciliationService(db: Database) {
  const view = (row: typeof accountReconciliations.$inferSelect & { created_by_name: string | null }) => ({
    id: row.id, account_id: row.accountId, business_date: row.businessDate, ledger_balance: row.ledgerBalance, actual_balance: row.actualBalance,
    difference: row.difference, pending_topup_amount: row.pendingTopupAmount, qris_unsettled_amount: row.qrisUnsettledAmount, unexplained_difference: row.difference + row.qrisUnsettledAmount - row.pendingTopupAmount, note: row.note, created_by: row.created_by_name, created_at: row.createdAt,
  });

  return {
    async create(principal: Principal, accountId: string, input: z.infer<typeof createSchema>, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await authorize(tx, principal.userId, principal.sessionId, 'settlements.adjust', true);
        const [account] = await tx.select({ id: companyAccounts.id, type: companyAccounts.type }).from(companyAccounts).where(and(eq(companyAccounts.id, accountId), isNull(companyAccounts.deletedAt)));
        if (!account) throw new AppError(404, 'NOT_FOUND', 'Rekening tidak ditemukan.');
        const today = businessDate();
        const asOf = input.as_of_date ?? today;
        if (asOf > today) throw new AppError(422, 'AS_OF_IN_FUTURE', 'Tanggal potong tidak boleh di masa depan.');
        // Saldo catatan pada tanggal potong yang sama dengan saldo bank yang diketik; hari ini = saldo catatan saat ini.
        const ledgerBalance = asOf === today ? await accountBalanceAsOf(tx, accountId) : await accountBalanceOnDate(tx, accountId, asOf);
        const difference = input.actual_balance - ledgerBalance;
        // Top-up QRIS yang sudah dicatat masuk tetapi belum cair: di bank memang belum ada (hanya Rekening Saldo).
        const qrisUnsettled = account.type === 'SALDO' ? await qrisUnsettledAsOf(tx, asOf) : 0;
        const gap = difference + qrisUnsettled;
        // Top-up yang sudah ditransfer driver tetapi belum diverifikasi menjelaskan sebagian selisih (uang sudah di bank, belum di catatan aplikasi). Hanya untuk pencocokan hari ini.
        const [pending] = asOf === today && gap > 0 ? await tx.select({ total: sql<string>`coalesce(sum(${driverDeposits.amount}), 0)::bigint` }).from(driverDeposits).where(eq(driverDeposits.status, 'PENDING_REVIEW')) : [];
        const pendingTopupAmount = Math.min(Number(pending?.total ?? 0), Math.max(gap, 0));
        const unexplained = gap - pendingTopupAmount;
        if (unexplained !== 0 && !input.note) throw new AppError(422, 'NOTE_REQUIRED', 'Saldo riil berbeda dari catatan aplikasi (selisih Rp' + unexplained.toLocaleString('id-ID') + ' yang belum dijelaskan). ' + (unexplained > 0 && qrisUnsettled > 0 ? 'Bila QRIS sudah masuk, tandai dulu Sudah Cair. Selain itu tulis catatan penjelasan.' : 'Tulis catatan penjelasan, mis. biaya bank atau salah catat.'), { difference, unexplained });
        const [row] = await tx.insert(accountReconciliations).values({
          accountId, businessDate: asOf, ledgerBalance, actualBalance: input.actual_balance, difference, pendingTopupAmount, qrisUnsettledAmount: qrisUnsettled, note: input.note ?? null, createdBy: actor.user.id,
        }).returning();
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'finance.account.reconciled', entityType: 'company_account', entityId: accountId, after: { as_of_date: asOf, ledger_balance: ledgerBalance, actual_balance: input.actual_balance, difference, pending_topup_amount: pendingTopupAmount, qris_unsettled_amount: qrisUnsettled } });
        return view({ ...row!, created_by_name: actor.user.displayName ?? null });
      });
    },

    async list(principal: Principal, accountId: string, query: z.infer<typeof listQuery>) {
      await authorize(db, principal.userId, principal.sessionId, 'settlements.read.all');
      const rows = await db.select({ row: accountReconciliations, created_by_name: users.displayName }).from(accountReconciliations)
        .leftJoin(users, eq(users.id, accountReconciliations.createdBy)).where(eq(accountReconciliations.accountId, accountId))
        .orderBy(desc(accountReconciliations.createdAt)).limit(query.limit);
      return rows.map((r) => view({ ...r.row, created_by_name: r.created_by_name }));
    },
  };
}

type Authenticate = (request: FastifyRequest) => Promise<Principal>;
export function registerReconciliationRoutes(app: FastifyInstance, db: Database, authenticate: Authenticate): void {
  const service = createReconciliationService(db);
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  const id = (params: unknown): string => z.object({ id: z.string().uuid() }).parse(params).id;

  app.get('/api/v1/admin/accounts/:id/reconciliations', async (request) => envelope(request, await service.list(await authenticate(request), id(request.params), listQuery.parse(request.query))));
  app.post('/api/v1/admin/accounts/:id/reconciliations', async (request, reply) => {
    const principal = await authenticate(request);
    const input = createSchema.parse(request.body);
    reply.code(201).send(envelope(request, await service.create(principal, id(request.params), input, request.id)));
  });
}

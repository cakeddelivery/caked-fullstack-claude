import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, desc, eq, gte, isNull, lte } from 'drizzle-orm';
import { z } from 'zod';
import type { Database, Transaction } from '../../db/client.js';
import { otherIncomes, users } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import { AppError } from '../../shared/errors.js';
import { businessDate } from '../../shared/time.js';
import type { Principal } from '../auth/service.js';
import { findActiveSaldoAccount, postAccountEntry } from '../finance/accounts.js';
import { authorize } from '../rbac/policy.js';
import { assertPeriodOpen } from './period-lock.js';

export const INCOME_KINDS = ['MODAL', 'BUNGA_BANK', 'LAIN'] as const;

const createSchema = z.object({
  kind: z.enum(INCOME_KINDS),
  amount: z.number().int().min(1).max(1_000_000_000),
  income_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  description: z.string().trim().max(500).optional(),
}).strict();
const voidSchema = z.object({ reason: z.string().trim().min(3).max(300) }).strict();
const listQuery = z.object({ since: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), limit: z.coerce.number().int().min(1).max(200).default(50) }).strict();

type IncomeRow = { id: string; kind: string; amount: number; incomeDate: string; description: string | null; createdAt: Date; createdByName: string | null; voidedAt: Date | null; voidReason: string | null };
const view = (row: IncomeRow) => ({
  id: row.id, kind: row.kind, amount: row.amount, income_date: row.incomeDate, description: row.description, created_by: row.createdByName, created_at: row.createdAt,
  voided: row.voidedAt !== null, voided_at: row.voidedAt, void_reason: row.voidReason,
});

/**
 * Pemasukan (Owner, 1 Nov 2026): money that comes in outside the order flow, recorded by Finance/Owner and paid into the Saldo account.
 * MODAL is equity (Arus Kas financing, Neraca modal), BUNGA_BANK and LAIN are income in Laba Rugi. A wrong entry is VOID-ed with a reason.
 */
/** Books one Pemasukan and its Saldo cash-in inside the caller's transaction (also used by typed Koreksi Manual, audit B1). */
export async function recordIncome(tx: Transaction, actorId: string, input: { kind: string; amount: number; income_date: string; description?: string | undefined }, requestId: string) {
  await assertPeriodOpen(tx, input.income_date);
  const [created] = await tx.insert(otherIncomes).values({ kind: input.kind, amount: input.amount, incomeDate: input.income_date, description: input.description ?? null, createdBy: actorId }).returning();
  const saldoAccount = await findActiveSaldoAccount(tx);
  if (saldoAccount) await postAccountEntry(tx, { accountId: saldoAccount.id, direction: 'IN', amount: input.amount, source: 'OTHER_INCOME', referenceId: created!.id, businessDate: input.income_date, description: input.kind });
  await writeAudit(tx, { correlationId: requestId, actorId, action: 'reports.income.created', entityType: 'other_income', entityId: created!.id, after: { kind: input.kind, amount: input.amount, income_date: input.income_date } });
  return created!;
}

export function createIncomeService(db: Database) {
  return {
    async list(principal: Principal, query: z.infer<typeof listQuery>) {
      await authorize(db, principal.userId, principal.sessionId, 'settlements.read.all');
      const rows = await db.select({ id: otherIncomes.id, kind: otherIncomes.kind, amount: otherIncomes.amount, incomeDate: otherIncomes.incomeDate, description: otherIncomes.description, createdAt: otherIncomes.createdAt, createdByName: users.displayName, voidedAt: otherIncomes.voidedAt, voidReason: otherIncomes.voidReason })
        .from(otherIncomes).leftJoin(users, eq(users.id, otherIncomes.createdBy))
        .where(and(isNull(otherIncomes.deletedAt), query.since ? gte(otherIncomes.incomeDate, query.since) : undefined, query.until ? lte(otherIncomes.incomeDate, query.until) : undefined))
        .orderBy(desc(otherIncomes.incomeDate), desc(otherIncomes.createdAt)).limit(query.limit);
      return rows.map(view);
    },

    async create(principal: Principal, input: z.infer<typeof createSchema>, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await authorize(tx, principal.userId, principal.sessionId, 'settlements.adjust', true);
        const created = await recordIncome(tx, actor.user.id, input, requestId);
        return view({ id: created!.id, kind: created!.kind, amount: created!.amount, incomeDate: created!.incomeDate, description: created!.description, createdAt: created!.createdAt, createdByName: actor.user.displayName ?? null, voidedAt: null, voidReason: null });
      });
    },

    async void(principal: Principal, id: string, input: z.infer<typeof voidSchema>, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await authorize(tx, principal.userId, principal.sessionId, 'settlements.adjust', true);
        const [row] = await tx.select().from(otherIncomes).where(and(eq(otherIncomes.id, id), isNull(otherIncomes.deletedAt)));
        if (!row) throw new AppError(404, 'NOT_FOUND', 'Pemasukan tidak ditemukan.');
        if (row.voidedAt) throw new AppError(409, 'ALREADY_VOID', 'Pemasukan ini sudah dibatalkan.');
        await assertPeriodOpen(tx, row.incomeDate);
        await tx.update(otherIncomes).set({ voidedAt: new Date(), voidedBy: actor.user.id, voidReason: input.reason, updatedAt: new Date() }).where(eq(otherIncomes.id, id));
        const saldoAccount = await findActiveSaldoAccount(tx);
        if (saldoAccount) await postAccountEntry(tx, { accountId: saldoAccount.id, direction: 'OUT', amount: row.amount, source: 'OTHER_INCOME_REVERSAL', referenceId: id, businessDate: businessDate(), description: 'Pembatalan pemasukan: ' + row.kind });
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'reports.income.voided', entityType: 'other_income', entityId: id, before: { kind: row.kind, amount: row.amount, income_date: row.incomeDate }, after: { reason: input.reason } });
        return { id, voided: true };
      });
    },
  };
}

type Authenticate = (request: FastifyRequest) => Promise<Principal>;

export function registerIncomeRoutes(app: FastifyInstance, db: Database, authenticate: Authenticate) {
  const service = createIncomeService(db);
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });

  app.get('/api/v1/admin/incomes', async (request) => envelope(request, await service.list(await authenticate(request), listQuery.parse(request.query))));
  app.post('/api/v1/admin/incomes', async (request, reply) => reply.code(201).send(envelope(request, await service.create(await authenticate(request), createSchema.parse(request.body), request.id))));
  app.post('/api/v1/admin/incomes/:id/void', async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    return envelope(request, await service.void(await authenticate(request), id, voidSchema.parse(request.body), request.id));
  });
}

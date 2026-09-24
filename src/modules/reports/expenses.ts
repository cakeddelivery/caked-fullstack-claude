import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, desc, eq, gte, isNull, lte } from 'drizzle-orm';
import { z } from 'zod';
import type { Database } from '../../db/client.js';
import { operatingExpenses, users } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import { AppError } from '../../shared/errors.js';
import { businessDate } from '../../shared/time.js';
import type { Principal } from '../auth/service.js';
import { findActiveSaldoAccount, postAccountEntry } from '../finance/accounts.js';
import { authorize } from '../rbac/policy.js';

const createSchema = z.object({
  category: z.string().trim().min(2).max(60),
  amount: z.number().int().min(1).max(1_000_000_000),
  expense_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  description: z.string().trim().max(500).optional(),
}).strict();
const listQuery = z.object({ since: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), limit: z.coerce.number().int().min(1).max(200).default(50) }).strict();

type ExpenseRow = { id: string; category: string; amount: number; expenseDate: string; description: string | null; createdAt: Date; createdByName: string | null };
const view = (row: ExpenseRow) => ({ id: row.id, category: row.category, amount: row.amount, expense_date: row.expenseDate, description: row.description, created_by: row.createdByName, created_at: row.createdAt });

/**
 * The only source of company overhead (gaji, sewa, dll.) — nothing else in the system tracks it. Recorded manually
 * by Finance/Owner; assumed paid in cash on `expense_date` for the Arus Kas / Laba Rugi / Neraca reports.
 */
export function createExpenseService(db: Database) {
  return {
    async list(principal: Principal, query: z.infer<typeof listQuery>) {
      await authorize(db, principal.userId, principal.sessionId, 'settlements.read.all');
      const rows = await db.select({ id: operatingExpenses.id, category: operatingExpenses.category, amount: operatingExpenses.amount, expenseDate: operatingExpenses.expenseDate, description: operatingExpenses.description, createdAt: operatingExpenses.createdAt, createdByName: users.displayName })
        .from(operatingExpenses).leftJoin(users, eq(users.id, operatingExpenses.createdBy))
        .where(and(isNull(operatingExpenses.deletedAt), query.since ? gte(operatingExpenses.expenseDate, query.since) : undefined, query.until ? lte(operatingExpenses.expenseDate, query.until) : undefined))
        .orderBy(desc(operatingExpenses.expenseDate)).limit(query.limit);
      return rows.map(view);
    },

    async create(principal: Principal, input: z.infer<typeof createSchema>, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await authorize(tx, principal.userId, principal.sessionId, 'settlements.adjust', true);
        const [created] = await tx.insert(operatingExpenses).values({ category: input.category, amount: input.amount, expenseDate: input.expense_date, description: input.description ?? null, createdBy: actor.user.id }).returning();
        const saldoAccount = await findActiveSaldoAccount(tx);
        if (saldoAccount) await postAccountEntry(tx, { accountId: saldoAccount.id, direction: 'OUT', amount: input.amount, source: 'OPERATING_EXPENSE', referenceId: created!.id, businessDate: input.expense_date, description: input.category });
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'reports.expense.created', entityType: 'operating_expense', entityId: created!.id, after: { category: input.category, amount: input.amount, expense_date: input.expense_date } });
        return view({ id: created!.id, category: created!.category, amount: created!.amount, expenseDate: created!.expenseDate, description: created!.description, createdAt: created!.createdAt, createdByName: actor.user.displayName ?? null });
      });
    },

    async remove(principal: Principal, id: string, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await authorize(tx, principal.userId, principal.sessionId, 'settlements.adjust', true);
        const [row] = await tx.select().from(operatingExpenses).where(and(eq(operatingExpenses.id, id), isNull(operatingExpenses.deletedAt)));
        if (!row) throw new AppError(404, 'NOT_FOUND', 'Biaya tidak ditemukan.');
        await tx.update(operatingExpenses).set({ deletedAt: new Date() }).where(eq(operatingExpenses.id, id));
        const saldoAccount = await findActiveSaldoAccount(tx);
        if (saldoAccount) await postAccountEntry(tx, { accountId: saldoAccount.id, direction: 'IN', amount: row.amount, source: 'OPERATING_EXPENSE_REVERSAL', referenceId: id, businessDate: businessDate(), description: 'Pembatalan biaya: ' + row.category });
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'reports.expense.deleted', entityType: 'operating_expense', entityId: id, before: { category: row.category, amount: row.amount } });
        return { id };
      });
    },
  };
}

type Authenticate = (request: FastifyRequest) => Promise<Principal>;

export function registerExpenseRoutes(app: FastifyInstance, db: Database, authenticate: Authenticate) {
  const service = createExpenseService(db);
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });

  app.get('/api/v1/admin/expenses', async (request) => envelope(request, await service.list(await authenticate(request), listQuery.parse(request.query))));
  app.post('/api/v1/admin/expenses', async (request, reply) => reply.code(201).send(envelope(request, await service.create(await authenticate(request), createSchema.parse(request.body), request.id))));
  app.delete('/api/v1/admin/expenses/:id', async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    return envelope(request, await service.remove(await authenticate(request), id, request.id));
  });
}

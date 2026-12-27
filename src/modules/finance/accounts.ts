import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, desc, eq, isNull, lt, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Database, Transaction } from '../../db/client.js';
import { accountTransactions, companyAccounts, users } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import { AppError } from '../../shared/errors.js';
import { decodeCursor, pageOf, pageQuery, pageOffset } from '../../shared/pagination.js';
import { businessDate } from '../../shared/time.js';
import type { Principal } from '../auth/service.js';
import { authorize } from '../rbac/policy.js';
import { recordIncome } from '../reports/incomes.js';
import { recordExpense } from '../reports/expenses.js';
import { assertPeriodOpen, booksLockedThrough } from '../reports/period-lock.js';

export type AccountSource = 'OPENING_BALANCE' | 'DRIVER_DEPOSIT' | 'OPERATING_EXPENSE' | 'OPERATING_EXPENSE_REVERSAL' | 'CLAIM_RECEIVED' | 'CLAIM_PAYOUT' | 'DRIVER_REFUND' | 'MANUAL' | 'OTHER_INCOME' | 'OTHER_INCOME_REVERSAL' | 'STAFF_KASBON' | 'DRIVER_KASBON';

/**
 * Single writer of account_transactions. Sources tied to a reference (a deposit, an expense, a claim) only ever
 * post once per (account, source, reference, direction) — safe to call again from a retried request.
 */
export async function postAccountEntry(tx: Transaction, post: { accountId: string; direction: 'IN' | 'OUT'; amount: number; source: AccountSource; kind?: 'PRIVE' | 'SELISIH' | undefined; referenceId?: string | undefined; businessDate: string; description?: string | undefined; createdBy?: string | null | undefined }) {
  if (!Number.isInteger(post.amount) || post.amount <= 0) return null;
  if (post.referenceId) {
    const [existing] = await tx.select({ id: accountTransactions.id }).from(accountTransactions)
      .where(and(eq(accountTransactions.accountId, post.accountId), eq(accountTransactions.source, post.source), eq(accountTransactions.referenceId, post.referenceId), eq(accountTransactions.direction, post.direction)));
    if (existing) return null;
  }
  const [entry] = await tx.insert(accountTransactions).values({
    accountId: post.accountId, direction: post.direction, amount: post.amount, source: post.source, kind: post.kind ?? null, referenceId: post.referenceId ?? null,
    businessDate: post.businessDate, description: post.description ?? null, createdBy: post.createdBy ?? null,
  }).returning();
  return entry!;
}

export async function findActiveSaldoAccount(tx: Transaction | Database): Promise<{ id: string } | null> {
  const [row] = await tx.select({ id: companyAccounts.id }).from(companyAccounts).where(and(eq(companyAccounts.type, 'SALDO'), eq(companyAccounts.status, 'ACTIVE'), isNull(companyAccounts.deletedAt))).limit(1);
  return row ?? null;
}

/** Current balance of one account (opening balance + all movements), read inside the caller's transaction. */
export async function accountBalance(tx: Transaction | Database, accountId: string): Promise<number> {
  const [row] = await tx.select({ opening: companyAccounts.openingBalance, movement: sql<number>`coalesce(sum(case when ${accountTransactions.direction} = 'IN' then ${accountTransactions.amount} else -${accountTransactions.amount} end), 0)::int` })
    .from(companyAccounts).leftJoin(accountTransactions, eq(accountTransactions.accountId, companyAccounts.id)).where(eq(companyAccounts.id, accountId)).groupBy(companyAccounts.id);
  return row ? row.opening + row.movement : 0;
}

/** The day a rekening's saldo awal is booked on, the same as in the journal. */
export const openingDateOf = (account: { openingDate: string | null; createdAt: Date }): string => account.openingDate ?? businessDate(account.createdAt);

const createSchema = z.object({
  name: z.string().trim().min(2).max(80),
  type: z.enum(['SALDO', 'PASS_THROUGH']),
  bank_name: z.string().trim().max(60).optional(),
  account_number: z.string().trim().max(40).optional(),
  account_holder: z.string().trim().max(80).optional(),
  opening_balance: z.number().int().min(0).max(10_000_000_000).default(0),
}).strict();
const updateSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  bank_name: z.string().trim().max(60).nullable().optional(),
  account_number: z.string().trim().max(40).nullable().optional(),
  account_holder: z.string().trim().max(80).nullable().optional(),
  opening_balance: z.number().int().min(0).max(10_000_000_000).optional(),
  status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
}).strict();
/**
 * Koreksi Manual wajib berjenis (audit B1, Owner 12 Nov 2026), so no correction moves cash without saying what it is:
 * PENDAPATAN_LAIN and MODAL (masuk) become a Pemasukan, BIAYA_BANK and BIAYA_LAIN (keluar) a Pengeluaran, so they reach
 * Laba Rugi or Modal; PRIVE (keluar) is an owner withdrawal (reduces equity); SELISIH is a bank difference or wrong entry.
 */
export const MANUAL_KINDS = ['PENDAPATAN_LAIN', 'MODAL', 'BIAYA_BANK', 'BIAYA_LAIN', 'PRIVE', 'SELISIH'] as const;
const MANUAL_DIRECTION: Record<(typeof MANUAL_KINDS)[number], 'IN' | 'OUT' | null> = { PENDAPATAN_LAIN: 'IN', MODAL: 'IN', BIAYA_BANK: 'OUT', BIAYA_LAIN: 'OUT', PRIVE: 'OUT', SELISIH: null };
const manualEntrySchema = z.object({ direction: z.enum(['IN', 'OUT']), kind: z.enum(MANUAL_KINDS), amount: z.number().int().min(1).max(1_000_000_000), reason: z.string().trim().min(5).max(300) }).strict()
  .refine((input) => !MANUAL_DIRECTION[input.kind] || MANUAL_DIRECTION[input.kind] === input.direction, { message: 'Jenis koreksi tidak cocok dengan arah uang (masuk/keluar).', path: ['kind'] });
const txQuery = pageQuery;

export function createAccountService(db: Database) {
  const movementExpr = sql<number>`coalesce(sum(case when ${accountTransactions.direction} = 'IN' then ${accountTransactions.amount} else -${accountTransactions.amount} end), 0)::int`;
  const txView = (row: typeof accountTransactions.$inferSelect & { created_by_name: string | null }) => ({ id: row.id, direction: row.direction, amount: row.amount, source: row.source, kind: row.kind, reference_id: row.referenceId, business_date: row.businessDate, description: row.description, created_by: row.created_by_name, created_at: row.createdAt });

  return {
    async list(principal: Principal) {
      await authorize(db, principal.userId, principal.sessionId, 'settlements.read.all');
      const rows = await db.select({ id: companyAccounts.id, name: companyAccounts.name, type: companyAccounts.type, bank_name: companyAccounts.bankName, account_number: companyAccounts.accountNumber, account_holder: companyAccounts.accountHolder, opening_balance: companyAccounts.openingBalance, opening_date: companyAccounts.openingDate, created_at: companyAccounts.createdAt, status: companyAccounts.status, movement: movementExpr })
        .from(companyAccounts).leftJoin(accountTransactions, eq(accountTransactions.accountId, companyAccounts.id)).where(isNull(companyAccounts.deletedAt))
        .groupBy(companyAccounts.id).orderBy(companyAccounts.type, companyAccounts.name);
      const lockedThrough = await booksLockedThrough(db);
      return rows.map((row) => ({ id: row.id, name: row.name, type: row.type, bank_name: row.bank_name, account_number: row.account_number, account_holder: row.account_holder, opening_balance: row.opening_balance, opening_locked: Boolean(lockedThrough && openingDateOf({ openingDate: row.opening_date, createdAt: row.created_at }) <= lockedThrough), status: row.status, balance: row.opening_balance + row.movement }));
    },

    async create(principal: Principal, input: z.infer<typeof createSchema>, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await authorize(tx, principal.userId, principal.sessionId, 'settlements.adjust', true);
        if (input.type === 'SALDO') {
          const existing = await findActiveSaldoAccount(tx);
          if (existing) throw new AppError(422, 'SALDO_ACCOUNT_EXISTS', 'Sudah ada rekening Saldo aktif. Nonaktifkan yang lama dulu sebelum menambah yang baru.');
        }
        const [created] = await tx.insert(companyAccounts).values({ name: input.name, type: input.type, bankName: input.bank_name ?? null, accountNumber: input.account_number ?? null, accountHolder: input.account_holder || null, openingBalance: input.opening_balance }).returning();
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'finance.account.created', entityType: 'company_account', entityId: created!.id, after: input });
        return { id: created!.id };
      });
    },

    async update(principal: Principal, id: string, input: z.infer<typeof updateSchema>, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await authorize(tx, principal.userId, principal.sessionId, 'settlements.adjust', true);
        const [row] = await tx.select().from(companyAccounts).where(and(eq(companyAccounts.id, id), isNull(companyAccounts.deletedAt)));
        if (!row) throw new AppError(404, 'NOT_FOUND', 'Rekening tidak ditemukan.');
        // Every top-up, expense and refund posts to THE active Saldo account, so there can only ever be one.
        if (input.status === 'ACTIVE' && row.status !== 'ACTIVE' && row.type === 'SALDO' && await findActiveSaldoAccount(tx)) {
          throw new AppError(422, 'SALDO_ACCOUNT_EXISTS', 'Sudah ada rekening Saldo aktif. Nonaktifkan yang aktif dulu sebelum memakai yang ini.');
        }
        // The saldo awal is part of the closed books (Cak Ed, 22 Des 2026): it only changes again after the Owner reopens them.
        if (input.opening_balance !== undefined && input.opening_balance !== row.openingBalance) await assertPeriodOpen(tx, openingDateOf(row));
        await tx.update(companyAccounts).set({
          name: input.name ?? row.name, bankName: input.bank_name === undefined ? row.bankName : input.bank_name, accountNumber: input.account_number === undefined ? row.accountNumber : input.account_number,
          accountHolder: input.account_holder === undefined ? row.accountHolder : input.account_holder || null,
          openingBalance: input.opening_balance ?? row.openingBalance, status: input.status ?? row.status, updatedAt: new Date(),
        }).where(eq(companyAccounts.id, id));
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'finance.account.updated', entityType: 'company_account', entityId: id, before: { name: row.name, opening_balance: row.openingBalance, status: row.status }, after: input });
        return { id };
      });
    },

    async transactions(principal: Principal, accountId: string, query: { limit: number; cursor?: string | undefined }) {
      await authorize(db, principal.userId, principal.sessionId, 'settlements.read.all');
      const cursor = decodeCursor(query.cursor);
      const rows = await db.select({ row: accountTransactions, created_by_name: users.displayName }).from(accountTransactions).leftJoin(users, eq(users.id, accountTransactions.createdBy))
        .where(and(eq(accountTransactions.accountId, accountId), cursor ? or(lt(accountTransactions.createdAt, new Date(cursor.t)), and(eq(accountTransactions.createdAt, new Date(cursor.t)), lt(accountTransactions.id, cursor.id))) : undefined))
        .orderBy(desc(accountTransactions.createdAt), desc(accountTransactions.id)).limit(query.limit + 1).offset(pageOffset(query));
      const shaped = rows.map((r) => txView({ ...r.row, created_by_name: r.created_by_name }));
      return pageOf(shaped, query.limit, (row) => ({ t: row.created_at.toISOString(), id: row.id }));
    },

    async manualEntry(principal: Principal, accountId: string, input: z.infer<typeof manualEntrySchema>, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await authorize(tx, principal.userId, principal.sessionId, 'settlements.adjust', true);
        const [account] = await tx.select({ id: companyAccounts.id }).from(companyAccounts).where(and(eq(companyAccounts.id, accountId), isNull(companyAccounts.deletedAt)));
        if (!account) throw new AppError(404, 'NOT_FOUND', 'Rekening tidak ditemukan.');
        const today = businessDate();
        if (input.kind === 'PENDAPATAN_LAIN' || input.kind === 'MODAL' || input.kind === 'BIAYA_BANK' || input.kind === 'BIAYA_LAIN') {
          // Income and costs only ever move the company's Saldo account; booking them as Pemasukan/Pengeluaran puts them in Laba Rugi or Modal.
          const saldo = await findActiveSaldoAccount(tx);
          if (saldo?.id !== accountId) throw new AppError(422, 'MANUAL_KIND_NEEDS_SALDO', 'Pendapatan, modal, dan biaya hanya bisa dicatat di rekening Saldo perusahaan. Untuk rekening ini pilih jenis Selisih.');
          const booked = input.kind === 'PENDAPATAN_LAIN' || input.kind === 'MODAL'
            ? await recordIncome(tx, actor.user.id, { kind: input.kind === 'MODAL' ? 'MODAL' : 'LAIN', amount: input.amount, income_date: today, description: 'Koreksi manual: ' + input.reason }, requestId)
            : await recordExpense(tx, actor.user.id, { category: input.kind === 'BIAYA_BANK' ? 'Biaya Bank' : 'Lainnya', amount: input.amount, expense_date: today, description: 'Koreksi manual: ' + input.reason }, requestId);
          await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'finance.account.manual_entry', entityType: 'company_account', entityId: accountId, after: { ...input, booked_as: booked.id } });
          const [entry] = await tx.select().from(accountTransactions).where(and(eq(accountTransactions.accountId, accountId), eq(accountTransactions.referenceId, booked.id)));
          return entry;
        }
        const entry = await postAccountEntry(tx, { accountId, direction: input.direction, amount: input.amount, source: 'MANUAL', kind: input.kind, businessDate: today, description: input.reason, createdBy: actor.user.id });
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'finance.account.manual_entry', entityType: 'company_account', entityId: accountId, after: input });
        return entry;
      });
    },
  };
}

type Authenticate = (request: FastifyRequest) => Promise<Principal>;
export function registerAccountRoutes(app: FastifyInstance, db: Database, authenticate: Authenticate) {
  const service = createAccountService(db);
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  const paged = (request: FastifyRequest, result: { data: unknown; page: unknown }) => ({ data: result.data, meta: { request_id: request.id, page: result.page } });

  app.get('/api/v1/admin/accounts', async (request) => envelope(request, await service.list(await authenticate(request))));
  app.post('/api/v1/admin/accounts', async (request, reply) => reply.code(201).send(envelope(request, await service.create(await authenticate(request), createSchema.parse(request.body), request.id))));
  app.put('/api/v1/admin/accounts/:id', async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    return envelope(request, await service.update(await authenticate(request), id, updateSchema.parse(request.body), request.id));
  });
  app.get('/api/v1/admin/accounts/:id/transactions', async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    return paged(request, await service.transactions(await authenticate(request), id, txQuery.parse(request.query)));
  });
  app.post('/api/v1/admin/accounts/:id/manual-entry', async (request, reply) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    reply.code(201).send(envelope(request, await service.manualEntry(await authenticate(request), id, manualEntrySchema.parse(request.body), request.id)));
  });
}

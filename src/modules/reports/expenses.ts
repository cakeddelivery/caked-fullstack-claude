import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, desc, eq, gte, isNull, lte } from 'drizzle-orm';
import { z } from 'zod';
import type { Database, Transaction } from '../../db/client.js';
import { canonicalExpenseCategory, EXPENSE_CATEGORIES } from '../accounting/coa.js';
import { operatingExpenses, users } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import { AppError } from '../../shared/errors.js';
import { businessDate } from '../../shared/time.js';
import type { Principal } from '../auth/service.js';
import { findActiveSaldoAccount, postAccountEntry } from '../finance/accounts.js';
import { computeMoneyMap } from '../finance/money-map.js';
import { DANA_DENDA_FUND, danaDendaOf } from '../finance/dana-denda.js';
import { authorize } from '../rbac/policy.js';
import { assertPeriodOpen } from './period-lock.js';

const createSchema = z.object({
  // Kategori terkunci (audit A3): only the fixed list; case and spacing are normalised to the canonical name.
  category: z.string().trim().min(2).max(60).transform((value, ctx) => canonicalExpenseCategory(value) ?? (ctx.addIssue({ code: 'custom', message: 'Pilih kategori dari daftar: ' + EXPENSE_CATEGORIES.map((row) => row.name).join(', ') }), z.NEVER)),
  amount: z.number().int().min(1).max(1_000_000_000),
  expense_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  description: z.string().trim().max(500).optional(),
  // Khusus Setoran Pajak: Masa Pajak yang dilunasi (YYYY-MM) dan NTPN dari Coretax (16 karakter huruf/angka; dibiarkan 8-20 supaya tidak menolak format sah).
  tax_period: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Masa Pajak harus berformat tahun-bulan.').optional(),
  tax_ntpn: z.string().trim().regex(/^[A-Za-z0-9]{8,20}$/, 'NTPN hanya huruf dan angka (biasanya 16 karakter).').optional(),
  // Sumber Dana (Cak Ed, 21 Des 2026): kosong = Dana Umum, kecuali kategori Santunan Driver yang otomatis memakai Dana Denda.
  fund_source: z.enum(['UMUM', DANA_DENDA_FUND]).optional(),
}).strict().superRefine((value, ctx) => {
  const isTax = value.category === 'Setoran Pajak';
  if (isTax && !value.tax_period) ctx.addIssue({ code: 'custom', path: ['tax_period'], message: 'Setoran Pajak wajib memilih Masa Pajak. Catat lewat Laporan > Pajak > Catat Setoran.' });
  if (!isTax && (value.tax_period || value.tax_ntpn)) ctx.addIssue({ code: 'custom', path: ['tax_period'], message: 'Masa Pajak dan NTPN hanya untuk kategori Setoran Pajak.' });
});
/** Kategori yang melunasi kewajiban yang sudah disisihkan di Peta Uang (gaji, BPJS driver, pajak): uang bebas tidak berkurang, jadi tidak diperingatkan. */
const PAYS_EARMARKED = new Set(['Gaji', 'Setoran BPJS Driver', 'Setoran Pajak']);
const checkQuery = z.object({ category: z.string().trim().min(1).max(60), amount: z.coerce.number().int().min(1).max(1_000_000_000), fund_source: z.enum(['UMUM', DANA_DENDA_FUND]).optional() }).strict();
/** Santunan Driver memakai Dana Denda kecuali dipilih lain; kategori lain memakai Dana Umum kecuali dipilih Dana Denda. */
const fundOf = (category: string, chosen: 'UMUM' | 'DANA_DENDA' | undefined): 'UMUM' | 'DANA_DENDA' => chosen ?? (category === 'Santunan Driver' ? DANA_DENDA_FUND : 'UMUM');
const voidSchema = z.object({ reason: z.string().trim().min(3).max(300) }).strict();
const listQuery = z.object({ since: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), limit: z.coerce.number().int().min(1).max(200).default(50) }).strict();

type ExpenseRow = { id: string; category: string; amount: number; expenseDate: string; description: string | null; taxPeriod: string | null; taxNtpn: string | null; fundSource: string; createdAt: Date; createdByName: string | null; voidedAt: Date | null; voidReason: string | null };
const view = (row: ExpenseRow) => ({
  id: row.id, category: row.category, amount: row.amount, expense_date: row.expenseDate, description: row.description, tax_period: row.taxPeriod, tax_ntpn: row.taxNtpn, fund_source: row.fundSource, created_by: row.createdByName, created_at: row.createdAt,
  voided: row.voidedAt !== null, voided_at: row.voidedAt, void_reason: row.voidReason,
});

/**
 * The only source of company overhead (gaji, sewa, dll.) — nothing else in the system tracks it. Recorded manually
 * by Finance/Owner; assumed paid in cash on `expense_date` for the Arus Kas / Laba Rugi / Neraca reports.
 * A wrong entry is VOID-ed with a reason: the row stays on record, its Saldo mutation is reversed, and reports skip it.
 */
/** Books one Pengeluaran and its Saldo cash-out inside the caller's transaction (also used by typed Koreksi Manual, audit B1). */
export async function recordExpense(tx: Transaction, actorId: string, input: { category: string; amount: number; expense_date: string; description?: string | undefined; tax_period?: string | undefined; tax_ntpn?: string | undefined; fund_source?: 'UMUM' | 'DANA_DENDA' | undefined }, requestId: string) {
  await assertPeriodOpen(tx, input.expense_date);
  const [created] = await tx.insert(operatingExpenses).values({ category: input.category, amount: input.amount, expenseDate: input.expense_date, description: input.description ?? null, taxPeriod: input.tax_period ?? null, taxNtpn: input.tax_ntpn ?? null, fundSource: fundOf(input.category, input.fund_source), createdBy: actorId }).returning();
  const saldoAccount = await findActiveSaldoAccount(tx);
  if (saldoAccount) await postAccountEntry(tx, { accountId: saldoAccount.id, direction: 'OUT', amount: input.amount, source: 'OPERATING_EXPENSE', referenceId: created!.id, businessDate: input.expense_date, description: input.category });
  await writeAudit(tx, { correlationId: requestId, actorId, action: 'reports.expense.created', entityType: 'operating_expense', entityId: created!.id, after: { category: input.category, amount: input.amount, expense_date: input.expense_date } });
  return created!;
}

export function createExpenseService(db: Database) {
  return {
    async list(principal: Principal, query: z.infer<typeof listQuery>) {
      await authorize(db, principal.userId, principal.sessionId, 'settlements.read.all');
      const rows = await db.select({ id: operatingExpenses.id, category: operatingExpenses.category, amount: operatingExpenses.amount, expenseDate: operatingExpenses.expenseDate, description: operatingExpenses.description, taxPeriod: operatingExpenses.taxPeriod, taxNtpn: operatingExpenses.taxNtpn, fundSource: operatingExpenses.fundSource, createdAt: operatingExpenses.createdAt, createdByName: users.displayName, voidedAt: operatingExpenses.voidedAt, voidReason: operatingExpenses.voidReason })
        .from(operatingExpenses).leftJoin(users, eq(users.id, operatingExpenses.createdBy))
        .where(and(isNull(operatingExpenses.deletedAt), query.since ? gte(operatingExpenses.expenseDate, query.since) : undefined, query.until ? lte(operatingExpenses.expenseDate, query.until) : undefined))
        .orderBy(desc(operatingExpenses.expenseDate), desc(operatingExpenses.createdAt)).limit(query.limit);
      return rows.map(view);
    },

    /** Peringatan Uang Bebas (Cak Ed, 21 Des 2026): bukan blokir. Dipanggil layar sebelum menyimpan; biaya lebih besar dari Uang Bebas Peta Uang berarti memakai uang titipan driver, BPJS, Merchant, gaji, atau pajak. */
    async check(principal: Principal, query: z.infer<typeof checkQuery>) {
      await authorize(db, principal.userId, principal.sessionId, 'settlements.adjust');
      const category = canonicalExpenseCategory(query.category) ?? query.category;
      if (fundOf(category, query.fund_source) === DANA_DENDA_FUND) {
        // Santunan melebihi saldo Dana Denda: peringatan saja (Cak Ed, 21 Des 2026).
        const fund = await danaDendaOf(db);
        const over = query.amount > fund.balance;
        return { over_free_money: false, over_fund: over, free_money: null, fund_balance: fund.balance, amount: query.amount,
          message: over ? 'Saldo Dana Denda hanya Rp' + Math.max(fund.balance, 0).toLocaleString('id-ID') + ', sedangkan pengeluaran ini Rp' + query.amount.toLocaleString('id-ID') + '. Kekurangannya berarti memakai uang perusahaan di luar denda. Tetap catat?' : null };
      }
      const map = await computeMoneyMap(db);
      const over = Boolean(map.account_id) && !PAYS_EARMARKED.has(category) && query.amount > map.company_free_money;
      return { over_free_money: over, over_fund: false, free_money: map.company_free_money, fund_balance: null, amount: query.amount,
        message: over ? 'Uang bebas milik perusahaan hanya Rp' + Math.max(map.company_free_money, 0).toLocaleString('id-ID') + ', sedangkan pengeluaran ini Rp' + query.amount.toLocaleString('id-ID') + '. Selisihnya akan memakai uang titipan driver, BPJS, gaji, pajak, atau Dana Denda. Tetap catat?' : null };
    },

    async create(principal: Principal, input: z.infer<typeof createSchema>, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await authorize(tx, principal.userId, principal.sessionId, 'settlements.adjust', true);
        const created = await recordExpense(tx, actor.user.id, input, requestId);
        return view({ id: created!.id, category: created!.category, amount: created!.amount, expenseDate: created!.expenseDate, description: created!.description, taxPeriod: created!.taxPeriod, taxNtpn: created!.taxNtpn, fundSource: created!.fundSource, createdAt: created!.createdAt, createdByName: actor.user.displayName ?? null, voidedAt: null, voidReason: null });
      });
    },

    async void(principal: Principal, id: string, input: z.infer<typeof voidSchema>, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await authorize(tx, principal.userId, principal.sessionId, 'settlements.adjust', true);
        const [row] = await tx.select().from(operatingExpenses).where(and(eq(operatingExpenses.id, id), isNull(operatingExpenses.deletedAt)));
        if (!row) throw new AppError(404, 'NOT_FOUND', 'Biaya tidak ditemukan.');
        if (row.voidedAt) throw new AppError(409, 'ALREADY_VOID', 'Biaya ini sudah dibatalkan.');
        await assertPeriodOpen(tx, row.expenseDate);
        await tx.update(operatingExpenses).set({ voidedAt: new Date(), voidedBy: actor.user.id, voidReason: input.reason, updatedAt: new Date() }).where(eq(operatingExpenses.id, id));
        const saldoAccount = await findActiveSaldoAccount(tx);
        if (saldoAccount) await postAccountEntry(tx, { accountId: saldoAccount.id, direction: 'IN', amount: row.amount, source: 'OPERATING_EXPENSE_REVERSAL', referenceId: id, businessDate: businessDate(), description: 'Pembatalan biaya: ' + row.category });
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'reports.expense.voided', entityType: 'operating_expense', entityId: id, before: { category: row.category, amount: row.amount, expense_date: row.expenseDate }, after: { reason: input.reason } });
        return { id, voided: true };
      });
    },
  };
}

type Authenticate = (request: FastifyRequest) => Promise<Principal>;

export function registerExpenseRoutes(app: FastifyInstance, db: Database, authenticate: Authenticate) {
  const service = createExpenseService(db);
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });

  app.get('/api/v1/admin/expenses', async (request) => envelope(request, await service.list(await authenticate(request), listQuery.parse(request.query))));
  app.get('/api/v1/admin/expenses/check', async (request) => envelope(request, await service.check(await authenticate(request), checkQuery.parse(request.query))));
  app.post('/api/v1/admin/expenses', async (request, reply) => reply.code(201).send(envelope(request, await service.create(await authenticate(request), createSchema.parse(request.body), request.id))));
  app.post('/api/v1/admin/expenses/:id/void', async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    return envelope(request, await service.void(await authenticate(request), id, voidSchema.parse(request.body), request.id));
  });
}

import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, desc, eq, ilike, inArray, isNull, sql } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { accountReconciliations, driverBalanceEntries, driverDeposits, drivers, merchants, operatingExpenses, roles, salaryWithdrawals, staffProfiles, userRoles, users } from '../../db/schema.js';
import { businessDate } from '../../shared/time.js';
import type { Principal } from '../auth/service.js';
import { trialBalance } from '../accounting/journal.js';
import { accountBalanceAsOf, INCEPTION_DATE, passThroughBalances, taxExpenseOf, taxPaidOf, TAX_ACCRUAL_FROM } from '../reports/accounting.js';
import { authorize } from '../rbac/policy.js';
import { findActiveSaldoAccount } from './accounts.js';
import { staffKasbonOutstanding } from '../hr/kasbon.js';
import { danaDendaOf } from './dana-denda.js';
import { unpaidSalaryOf } from '../reports/salary-accrual.js';

const asNumber = (value: string | number | null | undefined): number => Number(value ?? 0);

/** Unclaimed monthly salary quota for the month: Admin Finance / Owner quota minus what was drawn (Owner, 25 Okt 2026:
 * an unclaimed quota is not carried over, so it is still company money owed to that person until paid). */
export async function quotaRemainingOf(db: Database, period: string): Promise<number> {
  const people = await db.selectDistinct({ user_id: users.id, quota: staffProfiles.monthlyQuota }).from(users)
    .innerJoin(userRoles, eq(userRoles.userId, users.id)).innerJoin(roles, eq(roles.id, userRoles.roleId)).innerJoin(staffProfiles, eq(staffProfiles.userId, users.id))
    .where(and(inArray(roles.code, ['FINANCE_ADMIN', 'OWNER']), eq(userRoles.scopeType, 'GLOBAL'), eq(userRoles.status, 'ACTIVE'), isNull(userRoles.deletedAt), isNull(users.deletedAt)));
  if (!people.length) return 0;
  const taken = await db.select({ user_id: salaryWithdrawals.userId, total: sql<string>`coalesce(sum(${salaryWithdrawals.amount}), 0)::bigint` }).from(salaryWithdrawals)
    .where(and(inArray(salaryWithdrawals.userId, people.map((p) => p.user_id)), eq(salaryWithdrawals.periodMonth, period), isNull(salaryWithdrawals.voidedAt))).groupBy(salaryWithdrawals.userId);
  const takenMap = new Map(taken.map((r) => [r.user_id, asNumber(r.total)]));
  return people.reduce((sum, p) => sum + Math.max(p.quota - (takenMap.get(p.user_id) ?? 0), 0), 0);
}

/**
 * "Peta Uang di Rekening" (Owner, 25 Okt 2026): splits the Saldo bank account into the parts that already belong to
 * someone else and what is left for the company. The reference balance is the real bank balance when it was
 * checked today, otherwise the ledger balance (see finance/reconciliation.ts).
 */
export async function computeMoneyMap(db: Database) {
  const saldo = await findActiveSaldoAccount(db);
  const today = businessDate();
  const ledger = saldo ? await accountBalanceAsOf(db, saldo.id) : 0;
  const [lastCheck] = saldo ? await db.select().from(accountReconciliations).where(eq(accountReconciliations.accountId, saldo.id)).orderBy(desc(accountReconciliations.createdAt)).limit(1) : [];

  const [driverRow] = await db.select({ total: sql<string>`coalesce(sum(${drivers.balanceAmount}), 0)::bigint` }).from(drivers).where(and(isNull(drivers.deletedAt), sql`${drivers.balanceAmount} > 0`));
  const [merchantRow] = await db.select({ total: sql<string>`coalesce(sum(${merchants.balanceAmount}), 0)::bigint` }).from(merchants).where(and(isNull(merchants.deletedAt), sql`${merchants.balanceAmount} > 0`));
  // BPJS is collected from drivers and passed on; the system has no remittance record, so what Finance books as an
  // expense whose category contains "BPJS" counts as already remitted.
  // Dikurangi BPJSTK yang dikembalikan lewat Izin (ADJUSTMENT leave_id + charge bpjstk), sama dengan akun 2-1400 di jurnal/Neraca (audit alokasi dana 21 Des 2026).
  const [bpjsCollected] = await db.select({ total: sql<string>`coalesce(sum(-${driverBalanceEntries.amount}), 0)::bigint` }).from(driverBalanceEntries)
    .where(sql`${driverBalanceEntries.entryType} = 'DAILY_BPJSTK' or (${driverBalanceEntries.entryType} = 'ADJUSTMENT' and ${driverBalanceEntries.metadata} ? 'leave_id' and ${driverBalanceEntries.metadata}->>'charge' = 'bpjstk')`);
  const [bpjsRemitted] = await db.select({ total: sql<string>`coalesce(sum(${operatingExpenses.amount}), 0)::bigint` }).from(operatingExpenses).where(and(ilike(operatingExpenses.category, '%bpjs%'), sql`${operatingExpenses.category} not ilike '%staf%'`, isNull(operatingExpenses.deletedAt), isNull(operatingExpenses.voidedAt)));
  // Every salary already earned but not yet paid (audit B8): Admin Ops/HRD slips not paid yet plus unclaimed Finance/Owner quota, all months.
  // Kasbon already paid out to staff is taken from that salary, so it is not owed from the account again.
  const unpaidSalary = Math.max((await unpaidSalaryOf(db, today)).reduce((sum, item) => sum + item.amount, 0) - await staffKasbonOutstanding(db), 0);
  const taxPayable = Math.max(await taxExpenseOf(db, TAX_ACCRUAL_FROM, today) - await taxPaidOf(db, today), 0);

  const components = [
    { key: 'DRIVER_BALANCE', label: 'Saldo semua driver (termasuk reward)', amount: asNumber(driverRow?.total), note: 'Titipan driver yang belum dipakai. Saldo driver yang minus tidak dihitung.' },
      { key: 'BPJS', label: 'BPJS terkumpul, belum disetor', amount: Math.max(asNumber(bpjsCollected?.total) - asNumber(bpjsRemitted?.total), 0), note: 'Potongan BPJS driver dikurangi Pengeluaran kategori Setoran BPJS Driver. Sama dengan Utang BPJS Driver di Neraca.' },
    { key: 'SALARY_QUOTA', label: 'Gaji belum dibayar', amount: unpaidSalary, note: 'Slip gaji Admin Ops/HRD yang belum dibayar dan sisa kuota Admin Finance/Owner. Sama dengan Utang Gaji di Neraca.' },
    { key: 'TAX', label: 'Pajak belum disetor', amount: taxPayable, note: 'PPh (Final 0,5% atau estimasi PPh Badan, sesuai skema pajak) yang sudah dicatat sebagai beban dikurangi Pengeluaran kategori Setoran Pajak. Sama dengan Utang Pajak di Neraca.' },
  ];
  // Dana Denda (Cak Ed, 21 Des 2026): denda yang diniatkan untuk Santunan Driver tidak termasuk Uang Bebas. Saldo minus (santunan melebihi dana, hanya peringatan) tidak mengurangi yang lain.
  const danaDenda = await danaDendaOf(db);
  components.push({ key: 'DANA_DENDA', label: 'Dana Denda (diikat untuk Santunan Driver)', amount: Math.max(danaDenda.balance, 0), note: 'Semua denda dikurangi Santunan Driver yang sudah dibayar sejak awal pembukuan. Denda tetap pendapatan di Laba Rugi; uangnya hanya disisihkan.' });
  const plotted = components.reduce((sum, c) => sum + c.amount, 0);
  // Top-up yang sudah ditransfer driver tetapi belum diverifikasi: uang mungkin sudah di bank, belum di catatan aplikasi.
  const [pendingTopups] = await db.select({ count: sql<number>`count(*)::int`, total: sql<string>`coalesce(sum(${driverDeposits.amount}), 0)::bigint` }).from(driverDeposits).where(eq(driverDeposits.status, 'PENDING_REVIEW'));
  const checkedToday = lastCheck?.businessDate === today;
  // QRIS yang belum cair tetap uang perusahaan: ditambahkan ke saldo bank yang dicek, sama seperti saldo catatan yang sudah memuatnya.
  const reference = checkedToday && lastCheck ? lastCheck.actualBalance + lastCheck.qrisUnsettledAmount : ledger;
  return {
    account_id: saldo?.id ?? null,
    ledger_balance: ledger,
    last_check: lastCheck ? { business_date: lastCheck.businessDate, actual_balance: lastCheck.actualBalance, ledger_balance: lastCheck.ledgerBalance, difference: lastCheck.difference, note: lastCheck.note, checked_today: checkedToday } : null,
    reference_balance: reference,
    reference_source: checkedToday ? 'ACTUAL' : 'LEDGER',
    components, plotted_total: plotted,
    // Cak Ed, 21 Des 2026: penjualan Merchant tidak masuk rekening CV (Merchant dibayar driver tunai atau jalur Merchant sendiri), jadi saldo ini hanya catatan penjualan untuk Owner, bukan kewajiban dari rekening.
    merchant_sales_record: asNumber(merchantRow?.total),
    company_free_money: reference - plotted,
    shortfall: reference - plotted < 0,
    pending_topups: { count: pendingTopups?.count ?? 0, amount: asNumber(pendingTopups?.total) },
    separate_accounts: { transfer_claims: await passThroughBalances(db) },
  };
}

/**
 * Pembuktian Titipan Driver (audit alokasi dana, 21 Des 2026): total daftar saldo semua driver harus sama dengan akun kontrol Utang Saldo Driver (2-1100)
 * di jurnal/Neraca. Saldo plus = titipan yang harus dikembalikan; saldo minus = piutang dari driver.
 */
export async function driverBalanceProof(db: Database) {
  const [row] = await db.select({
    positive: sql<string>`coalesce(sum(${drivers.balanceAmount}) filter (where ${drivers.balanceAmount} > 0), 0)::bigint`, positiveCount: sql<number>`count(*) filter (where ${drivers.balanceAmount} > 0)::int`,
    negative: sql<string>`coalesce(-sum(${drivers.balanceAmount}) filter (where ${drivers.balanceAmount} < 0), 0)::bigint`, negativeCount: sql<number>`count(*) filter (where ${drivers.balanceAmount} < 0)::int`,
    net: sql<string>`coalesce(sum(${drivers.balanceAmount}), 0)::bigint`,
  }).from(drivers);
  const today = businessDate();
  const trial = await trialBalance(db, INCEPTION_DATE, today);
  const journal = trial.accounts.find((account) => account.code === '2-1100')?.closing ?? 0;
  const net = asNumber(row?.net);
  return { as_of: today, positive_total: asNumber(row?.positive), positive_count: row?.positiveCount ?? 0, negative_total: asNumber(row?.negative), negative_count: row?.negativeCount ?? 0, list_net: net, journal_balance: journal, difference: net - journal, matches: net === journal };
}

export function createMoneyMapService(db: Database) {
  return {
    async driverProof(principal: Principal) {
      await authorize(db, principal.userId, principal.sessionId, 'settlements.read.all');
      return driverBalanceProof(db);
    },

    async danaDenda(principal: Principal) {
      await authorize(db, principal.userId, principal.sessionId, 'settlements.read.all');
      return danaDendaOf(db);
    },

    async get(principal: Principal) {
      await authorize(db, principal.userId, principal.sessionId, 'settlements.read.all');
      return computeMoneyMap(db);
    },
  };
}

type Authenticate = (request: FastifyRequest) => Promise<Principal>;
export function registerMoneyMapRoutes(app: FastifyInstance, db: Database, authenticate: Authenticate): void {
  const service = createMoneyMapService(db);
  app.get('/api/v1/admin/accounts/driver-balance-proof', async (request) => ({ data: await service.driverProof(await authenticate(request)), meta: { request_id: request.id } }));
  app.get('/api/v1/admin/accounts/dana-denda', async (request) => ({ data: await service.danaDenda(await authenticate(request)), meta: { request_id: request.id } }));
  app.get('/api/v1/admin/accounts/money-map', async (request) => ({ data: await service.get(await authenticate(request)), meta: { request_id: request.id } }));
}

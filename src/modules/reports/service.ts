import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, eq, gte, isNotNull, isNull, lt, lte, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Database } from '../../db/client.js';
import { driverBalanceEntries, driverDeposits, drivers, orders, ratings, transferClaims, users } from '../../db/schema.js';
import { AppError } from '../../shared/errors.js';
import { businessDate } from '../../shared/time.js';
import type { Principal } from '../auth/service.js';
import { dayRange } from '../finance/daily-close.js';
import { orderOmsetSql, mainOmsetSql, partnerOmsetSql } from '../finance/ledger.js';
import { accessContext, authorize } from '../rbac/policy.js';
import { trialBalance } from '../accounting/journal.js';
import { cashBalanceAsOf, cashFlowOf, otherIncomeOf, INCEPTION_DATE, sumDriverEntries, LABA_RUGI_COMPONENTS, labaRugiComponentsOf, labaRugiDetailOf, type LabaRugiComponentKey, loadCompanyProfile, merchantRevenueOf, monthlySeries, netIncomeOf, operatingExpenseOf, passThroughBalances, PPH_FINAL_UMKM_RATE, revenueOf, saveCompanyProfile, taxExpenseOf, taxPaidOf, TAX_ACCRUAL_FROM } from './accounting.js';
import { toCsv } from '../import/csv.js';
import { loadBranding } from '../settings/service.js';
import { composeReportDocument, REPORT_TYPES, type ReportData, type ReportType } from './document.js';
import { buildXlsx } from './xlsx.js';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const querySchema = z.object({ type: z.enum(['omset', 'setoran', 'topup-klaim', 'performa', 'laba-rugi', 'arus-kas', 'neraca']), days: z.coerce.number().int().min(1).max(90).default(7), date_from: isoDate.optional(), date_to: isoDate.optional() }).strict()
  .refine((value) => !value.date_from || !value.date_to || value.date_from <= value.date_to, { message: 'Tanggal awal harus sebelum atau sama dengan tanggal akhir.', path: ['date_to'] })
  .refine((value) => !value.date_from || !value.date_to || (new Date(value.date_to).getTime() - new Date(value.date_from).getTime()) / (24 * 60 * 60 * 1000) <= 366, { message: 'Rentang tanggal maksimal 366 hari.', path: ['date_to'] });
const detailQuery = z.object({ component: z.enum(LABA_RUGI_COMPONENTS.map((item) => item.key) as [LabaRugiComponentKey, ...LabaRugiComponentKey[]]), days: z.coerce.number().int().min(1).max(90).default(7), date_from: isoDate.optional(), date_to: isoDate.optional() }).strict()
  .refine((value) => !value.date_from || !value.date_to || value.date_from <= value.date_to, { message: 'Tanggal awal harus sebelum atau sama dengan tanggal akhir.', path: ['date_to'] });
/** Daftar order di balik satu angka/grafik Laporan (klik grafik atau kartu). basis=completed: order selesai menurut waktu selesai (sama dengan Omset);
 * basis=created: semua order menurut waktu dibuat (sama dengan Kepadatan, jendela bergulir `days`). weekday 1=Senin..7=Minggu, jam WIB. */
const orderListQuery = z.object({
  basis: z.enum(['completed', 'created']).default('completed'), days: z.coerce.number().int().min(1).max(90).default(7), date_from: isoDate.optional(), date_to: isoDate.optional(),
  weekday: z.coerce.number().int().min(1).max(7).optional(), hour_from: z.coerce.number().int().min(0).max(23).optional(), hour_to: z.coerce.number().int().min(0).max(23).optional(),
  region: z.string().trim().min(1).max(120).optional(), payment_method: z.string().trim().min(1).max(30).optional(), category: z.enum(['driver', 'marketplace']).optional(),
}).strict().refine((value) => !value.date_from || !value.date_to || value.date_from <= value.date_to, { message: 'Tanggal awal harus sebelum atau sama dengan tanggal akhir.', path: ['date_to'] });
const ORDER_LIST_LIMIT = 200;
const pajakQuery = z.object({ month: z.coerce.number().int().min(1).max(12), year: z.coerce.number().int().min(2020).max(2100) }).strict();
const bulananQuery = z.object({ months: z.coerce.number().int().min(2).max(36).default(12) }).strict();
const tahunanQuery = z.object({ year: z.coerce.number().int().min(2020).max(2100).optional() }).strict();
const kepadatanQuery = z.object({ days: z.coerce.number().int().min(7).max(90).default(30), service: z.string().trim().max(20).optional() }).strict();
const profileSchema = z.object({ name: z.string().trim().min(2).max(120), npwp: z.string().trim().regex(/^[\d.\-]{10,25}$/).nullable() }).strict();
/** Laba Rugi / Arus Kas: a calendar month or any [date_from, date_to] range (Owner, 11 Nov 2026), else the rolling N days ending today. */
function periodOf(days: number, range?: { date_from?: string | undefined; date_to?: string | undefined }) {
  if (range?.date_from && range.date_to) return { sinceDate: range.date_from, today: range.date_to };
  const { sinceDate, today } = windowOf(days);
  return { sinceDate, today };
}
const daysIn = (from: string, to: string): number => Math.round((new Date(to + 'T00:00:00Z').getTime() - new Date(from + 'T00:00:00Z').getTime()) / 86_400_000) + 1;
const monthRange = (year: number, month: number) => ({ since: year + '-' + String(month).padStart(2, '0') + '-01', until: new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10) });

/** Same "how far back" window every report shares: [since, end) in Jakarta business days, `days` inclusive of today. */
function windowOf(days: number) {
  const today = businessDate();
  const end = dayRange(today).end;
  const sinceDate = businessDate(new Date(dayRange(today).start.getTime() - (days - 1) * 24 * 60 * 60 * 1000));
  const since = dayRange(sinceDate).start;
  return { today, sinceDate, since, end, days };
}

/** An explicit [date_from, date_to] range, inclusive both ends — the "filter waktu lain" alternative to the
 * rolling N-days window above, for when the Admin wants a period that does not end today (Owner, 11 Okt 2026). */
function rangeOf(dateFrom: string, dateTo: string) {
  const since = dayRange(dateFrom).start;
  const end = dayRange(dateTo).end;
  const days = Math.round((end.getTime() - since.getTime()) / (24 * 60 * 60 * 1000));
  return { since, end, days };
}

export function createReportService(db: Database) {
  async function requireAccess(principal: Principal) {
    if (!principal.userId) throw new AppError(403, 'FORBIDDEN', 'Akun dengan izin yang sesuai diperlukan.');
    const context = await accessContext(db, principal.userId, principal.sessionId);
    if (!context.permissionKeys.includes('settlements.read.all')) throw new AppError(403, 'FORBIDDEN', 'Permission yang sesuai diperlukan.');
  }

  return {
    async omset(principal: Principal, range: { days: number; date_from?: string | undefined; date_to?: string | undefined }) {
      await requireAccess(principal);
      const { since, end, days } = range.date_from && range.date_to ? rangeOf(range.date_from, range.date_to) : windowOf(range.days);
      const [total] = await db.select({
        completed: sql<number>`count(*)::int`, omset: sql<number>`coalesce(sum(${orderOmsetSql}), 0)::float8`, commission: sql<number>`coalesce(sum(${orders.commissionAmount}), 0)::float8`, revenue: sql<number>`coalesce(sum(${orders.totalAmount}), 0)::float8`,
      }).from(orders).where(and(eq(orders.status, 'COMPLETED'), gte(orders.completedAt, since), lt(orders.completedAt, end)));

      const byPayment = await db.select({ method: orders.paymentMethod, count: sql<number>`count(*)::int`, amount: sql<number>`coalesce(sum(${orders.totalAmount}), 0)::float8` })
        .from(orders).where(and(eq(orders.status, 'COMPLETED'), gte(orders.completedAt, since), lt(orders.completedAt, end))).groupBy(orders.paymentMethod);

      // Owner, 12 Okt 2026: Omset split by income category — Driver delivery orders vs. Marketplace (Merchant) orders.
      const byCategoryRows = await db.select({
        category: sql<'driver' | 'marketplace'>`case when ${orders.merchantBranchId} is null then 'driver' else 'marketplace' end`,
        completed: sql<number>`count(*)::int`, omset: sql<number>`coalesce(sum(${orderOmsetSql}), 0)::float8`,
      }).from(orders).where(and(eq(orders.status, 'COMPLETED'), gte(orders.completedAt, since), lt(orders.completedAt, end)))
        .groupBy(sql`case when ${orders.merchantBranchId} is null then 'driver' else 'marketplace' end`);
      const byCategory = { driver: byCategoryRows.find((row) => row.category === 'driver') ?? { completed: 0, omset: 0 }, marketplace: byCategoryRows.find((row) => row.category === 'marketplace') ?? { completed: 0, omset: 0 } };

      const trendRows = await db.select({
        day: sql<string>`to_char((${orders.completedAt} at time zone 'Asia/Jakarta')::date, 'YYYY-MM-DD')`, completed: sql<number>`count(*)::int`, omset: sql<number>`coalesce(sum(${orderOmsetSql}), 0)::float8`,
      }).from(orders).where(and(eq(orders.status, 'COMPLETED'), gte(orders.completedAt, since), lt(orders.completedAt, end))).groupBy(sql`(${orders.completedAt} at time zone 'Asia/Jakarta')::date`).orderBy(sql`(${orders.completedAt} at time zone 'Asia/Jakarta')::date`);
      const byDay = new Map(trendRows.map((row) => [row.day, row]));
      const trend = [];
      for (let offset = days - 1; offset >= 0; offset -= 1) {
        const key = businessDate(new Date(end.getTime() - (offset + 1) * 24 * 60 * 60 * 1000 + 12 * 60 * 60 * 1000));
        trend.push({ date: key, completed: byDay.get(key)?.completed ?? 0, omset: byDay.get(key)?.omset ?? 0 });
      }

      return { days, total: total ?? { completed: 0, omset: 0, commission: 0, revenue: 0 }, by_category: byCategory, by_payment: byPayment.map((row) => ({ method: row.method, count: row.count, amount: row.amount })), trend };
    },

    async setoran(principal: Principal, days: number) {
      await requireAccess(principal);
      const { sinceDate, today } = windowOf(days);
      const perDriver = await db.select({
        driver_id: driverBalanceEntries.driverId, entry_type: driverBalanceEntries.entryType, total: sql<number>`coalesce(sum(${driverBalanceEntries.amount}), 0)::float8`,
      }).from(driverBalanceEntries).where(and(sql`${driverBalanceEntries.entryType} in ('DAILY_DUES','DAILY_PENALTY','DAILY_BPJSTK','DAILY_REWARD','WEEKLY_ABSENCE_PENALTY')`, gte(driverBalanceEntries.businessDate, sinceDate), lte(driverBalanceEntries.businessDate, today)))
        .groupBy(driverBalanceEntries.driverId, driverBalanceEntries.entryType);

      const driverIds = [...new Set(perDriver.map((row) => row.driver_id))];
      const names = driverIds.length
        ? await db.select({ id: drivers.id, driver_code: drivers.driverCode, full_name: users.displayName }).from(drivers).innerJoin(users, eq(users.id, drivers.userId)).where(sql`${drivers.id} in ${driverIds}`)
        : [];
      const nameOf = new Map(names.map((row) => [row.id, row]));
      const byDriver = new Map<string, { dues: number; penalty: number; bpjstk: number; reward: number }>();
      for (const row of perDriver) {
        const current = byDriver.get(row.driver_id) ?? { dues: 0, penalty: 0, bpjstk: 0, reward: 0 };
        if (row.entry_type === 'DAILY_DUES') current.dues += -row.total;
        else if (row.entry_type === 'DAILY_PENALTY' || row.entry_type === 'WEEKLY_ABSENCE_PENALTY') current.penalty += -row.total;
        else if (row.entry_type === 'DAILY_BPJSTK') current.bpjstk += -row.total;
        else if (row.entry_type === 'DAILY_REWARD') current.reward += row.total;
        byDriver.set(row.driver_id, current);
      }
      const driverRows = [...byDriver.entries()].map(([driverId, entry]) => ({
        driver_id: driverId, driver_code: nameOf.get(driverId)?.driver_code ?? '—', full_name: nameOf.get(driverId)?.full_name ?? '—',
        dues: entry.dues, penalty: entry.penalty, bpjstk: entry.bpjstk, reward: entry.reward, net: entry.reward - entry.dues - entry.penalty - entry.bpjstk,
      })).sort((a, b) => a.net - b.net);

      const negative = await db.select({ id: drivers.id, driver_code: drivers.driverCode, full_name: users.displayName, balance: drivers.balanceAmount })
        .from(drivers).innerJoin(users, eq(users.id, drivers.userId)).where(and(isNull(drivers.deletedAt), sql`${drivers.balanceAmount} < 0`)).orderBy(drivers.balanceAmount);

      return { days, drivers: driverRows, negative_balance_drivers: negative.map((row) => ({ driver_id: row.id, driver_code: row.driver_code, full_name: row.full_name, balance: row.balance })) };
    },

    async topupKlaim(principal: Principal, days: number) {
      await requireAccess(principal);
      const { since, end } = windowOf(days);
      const depositStatuses = ['PENDING_REVIEW', 'APPROVED', 'REJECTED'] as const;
      const depositRows = await db.select({ status: driverDeposits.status, count: sql<number>`count(*)::int`, amount: sql<number>`coalesce(sum(${driverDeposits.amount}), 0)::float8` })
        .from(driverDeposits).where(and(gte(driverDeposits.submittedAt, since), lt(driverDeposits.submittedAt, end))).groupBy(driverDeposits.status);
      const deposits = Object.fromEntries(depositStatuses.map((status) => [status, depositRows.find((row) => row.status === status) ?? { count: 0, amount: 0 }]));

      const claimStatuses = ['SUBMITTED', 'PAID_OUT', 'REJECTED'] as const;
      const claimRows = await db.select({ status: transferClaims.status, count: sql<number>`count(*)::int`, amount: sql<number>`coalesce(sum(${transferClaims.totalAmount}), 0)::float8` })
        .from(transferClaims).where(and(gte(transferClaims.submittedAt, since), lt(transferClaims.submittedAt, end))).groupBy(transferClaims.status);
      const claims = Object.fromEntries(claimStatuses.map((status) => [status, claimRows.find((row) => row.status === status) ?? { count: 0, amount: 0 }]));

      return { days, deposits, claims };
    },

    async performa(principal: Principal, days: number) {
      await requireAccess(principal);
      const { since, end } = windowOf(days);
      const stats = await db.select({
        driver_id: drivers.id, driver_code: drivers.driverCode, full_name: users.displayName,
        completed: sql<number>`count(${orders.id})::int`, omset: sql<number>`coalesce(sum(${mainOmsetSql}), 0)::float8`,
      }).from(drivers).innerJoin(users, eq(users.id, drivers.userId))
        .leftJoin(orders, and(eq(orders.assignedDriverId, drivers.id), eq(orders.status, 'COMPLETED'), gte(orders.completedAt, since), lt(orders.completedAt, end)))
        .where(isNull(drivers.deletedAt)).groupBy(drivers.id, drivers.driverCode, users.displayName);
      // The boncengan driver earns their share of the omset of the orders they rode along on (Owner, 1 Nov 2026).
      const partnerRows = await db.select({ driver_id: orders.boncenganDriverId, completed: sql<number>`count(*)::int`, omset: sql<number>`coalesce(sum(${partnerOmsetSql}), 0)::float8` }).from(orders)
        .where(and(isNotNull(orders.boncenganDriverId), eq(orders.status, 'COMPLETED'), gte(orders.completedAt, since), lt(orders.completedAt, end))).groupBy(orders.boncenganDriverId);
      const partnerOmset = new Map(partnerRows.map((row) => [row.driver_id, row]));

      const ratingRows = await db.select({ driver_id: ratings.subjectId, average: sql<number>`coalesce(avg(${ratings.score}), 0)::float`, count: sql<number>`count(*)::int` })
        .from(ratings).where(and(eq(ratings.subjectType, 'DRIVER'), eq(ratings.visibility, 'VISIBLE'), gte(ratings.createdAt, since), lt(ratings.createdAt, end))).groupBy(ratings.subjectId);
      const ratingOf = new Map(ratingRows.map((row) => [row.driver_id, row]));

      return {
        days,
        drivers: stats.map((row) => ({ ...row, completed: row.completed + (partnerOmset.get(row.driver_id)?.completed ?? 0), omset: row.omset + (partnerOmset.get(row.driver_id)?.omset ?? 0) })).filter((row) => row.completed > 0).map((row) => ({
          driver_id: row.driver_id, driver_code: row.driver_code, full_name: row.full_name, completed: row.completed, omset: row.omset,
          rating_average: Math.round((ratingOf.get(row.driver_id)?.average ?? 0) * 10) / 10, rating_count: ratingOf.get(row.driver_id)?.count ?? 0,
        })).sort((a, b) => b.omset - a.omset),
      };
    },

    async labaRugi(principal: Principal, days: number, range?: { date_from?: string | undefined; date_to?: string | undefined }) {
      await requireAccess(principal);
      const { sinceDate, today } = periodOf(days, range);
      const income = await netIncomeOf(db, sinceDate, today);
      const opex = await operatingExpenseOf(db, sinceDate, today);
      const components = await labaRugiComponentsOf(db, sinceDate, today);
      return { days: daysIn(sinceDate, today), period: { from: sinceDate, to: today }, ...income, operating_expense_by_category: opex.by_category, components };
    },

    async labaRugiDetail(principal: Principal, component: LabaRugiComponentKey, days: number, range?: { date_from?: string | undefined; date_to?: string | undefined }) {
      await requireAccess(principal);
      const { sinceDate, today } = periodOf(days, range);
      const meta = LABA_RUGI_COMPONENTS.find((item) => item.key === component)!;
      return { days, component, label: meta.label, kind: meta.kind, ...(await labaRugiDetailOf(db, component, sinceDate, today)) };
    },

    async arusKas(principal: Principal, days: number, range?: { date_from?: string | undefined; date_to?: string | undefined }) {
      await requireAccess(principal);
      const { sinceDate, today } = periodOf(days, range);
      const flow = await cashFlowOf(db, sinceDate, today);
      const net = flow.cash_in.driver_topup + flow.cash_in.other_income - flow.cash_out.operating_expense - flow.cash_out.driver_refund;
      // Owner, 25 Okt 2026: rewards and collector fees credit a driver's saldo — the money stays in the bank but changes
      // owner from the company to the driver — so they are shown as a reallocation, not as cash leaving the account.
      const [reward, collectorFee] = await Promise.all([sumDriverEntries(db, ['DAILY_REWARD', 'MONTHLY_REWARD'], sinceDate, today), sumDriverEntries(db, ['COLLECTOR_FEE'], sinceDate, today)]);
      return {
        days: daysIn(sinceDate, today), period: { from: sinceDate, to: today },
        opening_cash: flow.opening_cash, closing_cash: flow.closing_cash, other_movement: flow.other_movement,
        operating: { cash_in: flow.cash_in, cash_out: flow.cash_out, net },
        reallocation: { reward_to_driver_balance: reward, collector_fee_to_driver_balance: collectorFee },
        investing: { note: 'Tidak ada data aktivitas investasi (pembelian aset, dll.) di sistem ini.' },
        // Modal masuk (Pemasukan > Modal) is financing; pinjaman is not recorded in this system.
        financing: { capital: flow.financing.capital, note: 'Modal tercatat dari menu Pemasukan. Pinjaman belum dicatat di sistem ini.' },
        net_cash_flow: net + flow.financing.capital,
      };
    },

    /**
     * Neraca from the journal (audit A1, PR 1 + PR 4; Owner 12 Nov 2026), so it balances by construction: saldo awal is
     * Modal, potongan BPJS driver is Utang BPJS Driver, the Merchant admin fee is Piutang Merchant, and Klaim TF money
     * already in the bank waits as Kas Penampung against Utang Klaim TF. Untyped old corrections show on their own line.
     */
    async neraca(principal: Principal) {
      await requireAccess(principal);
      const today = businessDate();
      const [trial, ledgerCash, passThrough] = await Promise.all([trialBalance(db, INCEPTION_DATE, today), cashBalanceAsOf(db), passThroughBalances(db)]);
      const bal = (code: string) => trial.accounts.find((row) => row.code === code)?.closing ?? 0;

      const [receivable] = await db.select({ total: sql<string>`coalesce(sum(-${drivers.balanceAmount}), 0)::float8` }).from(drivers).where(and(isNull(drivers.deletedAt), sql`${drivers.balanceAmount} < 0`));
      const [pendingClaims] = await db.select({ total: sql<string>`coalesce(sum(${transferClaims.totalAmount}), 0)::float8` }).from(transferClaims).where(eq(transferClaims.status, 'SUBMITTED'));
      const receivableTotal = Number(receivable?.total ?? 0);
      const pendingClaimTotal = Number(pendingClaims?.total ?? 0);
      // Utang Saldo Driver (2-1100) is the net of all driver saldo; split it into what drivers are owed and what they owe.
      const payableDriverTotal = bal('2-1100') + receivableTotal;

      const assets = { cash: bal('1-1100'), pass_through_cash: bal('1-1200'), claim_money_pending: pendingClaimTotal, receivable_from_drivers: receivableTotal, receivable_from_merchants: bal('1-1400'), total: 0 };
      assets.total = assets.cash + assets.pass_through_cash + assets.claim_money_pending + assets.receivable_from_drivers + assets.receivable_from_merchants;
      const liabilities = { payable_to_drivers: payableDriverTotal, payable_transfer_claims: bal('2-1200') + pendingClaimTotal, payable_bpjs_drivers: bal('2-1400'), payable_salary: bal('2-1500'), payable_tax: bal('2-1700'), total: 0 };
      liabilities.total = liabilities.payable_to_drivers + liabilities.payable_transfer_claims + liabilities.payable_bpjs_drivers + liabilities.payable_salary + liabilities.payable_tax;
      const equity = { paid_in_capital: bal('3-1000'), prive: bal('3-3000'), retained_earnings: trial.profit_and_loss.net_income + trial.balance_sheet.retained_earnings, unclassified_corrections: bal('9-1000') + bal('9-1100'), total: 0 };
      equity.total = equity.paid_in_capital + equity.prive + equity.retained_earnings + equity.unclassified_corrections;
      return {
        as_of: today, assets, liabilities, equity,
        unreconciled_difference: assets.total - (liabilities.total + equity.total),
        cash_check: { journal: assets.cash, ledger: ledgerCash, difference: ledgerCash - assets.cash },
        pass_through_accounts: passThrough,
        note: 'Neraca disusun dari jurnal otomatis (Laporan > Jurnal), jadi selalu seimbang. Saldo awal rekening dicatat sebagai Modal. "Koreksi belum berjenis" berisi koreksi manual dan penyesuaian saldo lama yang belum punya jenis; mulai sekarang setiap koreksi wajib memilih jenis. Uang tunai COD di tangan driver dan transfer langsung pelanggan ke driver bukan uang perusahaan, jadi tidak tercatat di sini.',
      };
    },

    async pajak(principal: Principal, month: number, year: number) {
      await requireAccess(principal);
      const { since, until } = monthRange(year, month);
      // Peredaran bruto = all company income, not just Driver-side fees (audit C3): Marketplace admin fee, iklan banner and other income too. Modal is equity, never turnover.
      const [driverRevenue, merchantRevenue, other] = await Promise.all([revenueOf(db, since, until), merchantRevenueOf(db, since, until), otherIncomeOf(db, since, until)]);
      const grossTurnover = driverRevenue + merchantRevenue + other.income;
      const profile = await loadCompanyProfile(db);
      const taxDue = Math.round(grossTurnover * PPH_FINAL_UMKM_RATE);
      // Pajak is booked as an expense each month (Beban Pajak); Setoran Pajak expenses pay it down (Utang Pajak).
      const [booked, paid] = await Promise.all([taxExpenseOf(db, TAX_ACCRUAL_FROM, until), taxPaidOf(db, until)]);
      return { month, year, company: profile, gross_turnover: grossTurnover, turnover_breakdown: { driver: driverRevenue, merchant: merchantRevenue, other: other.income }, rate: PPH_FINAL_UMKM_RATE, tax_due: taxDue, tax_booked_total: booked, tax_paid_total: paid, tax_payable: booked - paid };
    },

    async pajakCsv(principal: Principal, month: number, year: number) {
      const result = await this.pajak(principal, month, year);
      const rows = [
        ['CATATAN', 'Estimasi berdasarkan struktur umum SPT Masa PPh Final PP 23. WAJIB diverifikasi konsultan pajak/aplikasi Coretax resmi sebelum digunakan. Bukan nasihat pajak resmi.'],
        ['NPWP', result.company.npwp ?? ''],
        ['Nama WP', result.company.name],
        ['Masa Pajak', String(result.month)],
        ['Tahun Pajak', String(result.year)],
        ['Peredaran Bruto', String(result.gross_turnover)],
        ['Tarif', String(result.rate)],
        ['PPh Terutang', String(result.tax_due)],
      ];
      return toCsv(['Field', 'Value'], rows);
    },

    async ringkasanBulanan(principal: Principal, months: number) {
      await requireAccess(principal);
      const series = await monthlySeries(db, months);
      const current = series.at(-1)!;
      const previous = series.length > 1 ? series.at(-2)! : null;
      const delta = previous ? current.net - previous.net : null;
      const deltaPercent = previous && previous.net !== 0 ? Math.round((delta! / Math.abs(previous.net)) * 1000) / 10 : null;
      const status = current.net > 0 ? 'LABA' : current.net < 0 ? 'RUGI' : 'IMPAS';
      return { current, previous, delta, delta_percent: deltaPercent, status, series };
    },

    /** Ringkasan Tahunan (Owner, 12 Nov 2026): laba bersih tiap bulan Januari–Desember dalam satu tahun, total tahun itu, dan bandingannya dengan tahun sebelumnya. */
    async ringkasanTahunan(principal: Principal, requestedYear?: number) {
      await requireAccess(principal);
      const today = businessDate();
      const thisYear = Number(today.slice(0, 4));
      const thisMonth = Number(today.slice(5, 7));
      const year = requestedYear ?? thisYear;
      const pad = (month: number) => String(month).padStart(2, '0');
      const lastDay = (y: number, month: number) => new Date(Date.UTC(y, month, 0)).toISOString().slice(0, 10);
      // Months still ahead have nothing booked yet, so they are not queried.
      const reached = (month: number) => year < thisYear || (year === thisYear && month <= thisMonth);
      const [months, total, previousTotal] = await Promise.all([
        Promise.all(Array.from({ length: 12 }, async (_, index) => {
          const month = index + 1;
          const figures = reached(month) ? await netIncomeOf(db, year + '-' + pad(month) + '-01', lastDay(year, month)) : null;
          return { year, month, reached: figures !== null, ...(figures ?? { revenue: 0, merchant_revenue: 0, other_revenue: 0, reward_expense: 0, operating_expense: 0, net: 0 }) };
        })),
        year <= thisYear ? netIncomeOf(db, year + '-01-01', year + '-12-31') : Promise.resolve(null),
        year - 1 >= Number(INCEPTION_DATE.slice(0, 4)) ? netIncomeOf(db, (year - 1) + '-01-01', (year - 1) + '-12-31') : Promise.resolve(null),
      ]);
      const empty = { revenue: 0, merchant_revenue: 0, other_revenue: 0, reward_expense: 0, operating_expense: 0, net: 0 };
      const totals = total ?? empty;
      const hasPrevious = previousTotal !== null && (previousTotal.revenue !== 0 || previousTotal.net !== 0 || previousTotal.operating_expense !== 0);
      const delta = hasPrevious ? totals.net - previousTotal.net : null;
      const deltaPercent = hasPrevious && previousTotal.net !== 0 ? Math.round((delta! / Math.abs(previousTotal.net)) * 1000) / 10 : null;
      const status = totals.net > 0 ? 'LABA' : totals.net < 0 ? 'RUGI' : 'IMPAS';
      return { year, months, total: totals, previous: hasPrevious ? { year: year - 1, ...previousTotal } : null, delta, delta_percent: deltaPercent, status };
    },

    /**
     * Kepadatan order (Cak Ed, 12 Nov 2026): berapa order masuk per wilayah tujuan dan per jam (WIB), supaya jelas kapan dan di mana driver paling dibutuhkan.
     * Koordinat order tidak disimpan, jadi "peta"-nya berupa kisi wilayah × jam, bukan titik di peta.
     */
    async orderList(principal: Principal, input: z.infer<typeof orderListQuery>) {
      await requireAccess(principal);
      const completed = input.basis === 'completed';
      const timeColumn = completed ? orders.completedAt : orders.createdAt;
      let sinceAt: Date; let endAt: Date | null = null;
      if (input.date_from && input.date_to) { const range = rangeOf(input.date_from, input.date_to); sinceAt = range.since; endAt = range.end; }
      else if (completed) { const window = windowOf(input.days); sinceAt = window.since; endAt = window.end; }
      else sinceAt = new Date(Date.now() - input.days * 86_400_000);
      const region = sql<string>`coalesce(nullif(${orders.pricingSnapshot}->'rates'->'destination'->>'region', ''), nullif(${orders.destinationSnapshot}->>'region_name', ''), 'Tanpa Wilayah')`;
      const hour = sql<number>`extract(hour from ${orders.createdAt} at time zone 'Asia/Jakarta')::int`;
      const weekday = sql<number>`extract(isodow from ${orders.createdAt} at time zone 'Asia/Jakarta')::int`;
      const where = and(
        completed ? eq(orders.status, 'COMPLETED') : undefined, gte(timeColumn, sinceAt), endAt ? lt(timeColumn, endAt) : undefined,
        input.weekday ? sql`${weekday} = ${input.weekday}` : undefined,
        input.hour_from !== undefined ? sql`${hour} >= ${input.hour_from}` : undefined, input.hour_to !== undefined ? sql`${hour} <= ${input.hour_to}` : undefined,
        input.region ? sql`${region} = ${input.region}` : undefined, input.payment_method ? eq(orders.paymentMethod, input.payment_method) : undefined,
        input.category === 'driver' ? isNull(orders.merchantBranchId) : input.category === 'marketplace' ? isNotNull(orders.merchantBranchId) : undefined,
      );
      const [sum] = await db.select({ count: sql<number>`count(*)::int`, omset: sql<number>`coalesce(sum(${orderOmsetSql}), 0)::float8`, commission: sql<number>`coalesce(sum(${orders.commissionAmount}), 0)::float8`, revenue: sql<number>`coalesce(sum(${orders.totalAmount}), 0)::float8` }).from(orders).where(where);
      const rows = await db.select({ id: orders.id, code: orders.orderCode, status: orders.status, at: timeColumn, driverName: users.displayName, driverCode: drivers.driverCode, region, omset: orderOmsetSql, total: orders.totalAmount, commission: orders.commissionAmount, payment: orders.paymentMethod })
        .from(orders).leftJoin(drivers, eq(drivers.id, orders.assignedDriverId)).leftJoin(users, eq(users.id, drivers.userId)).where(where).orderBy(sql`${timeColumn} desc`).limit(ORDER_LIST_LIMIT);
      return {
        basis: input.basis, total_rows: sum?.count ?? 0, total_omset: Number(sum?.omset ?? 0), total_commission: Number(sum?.commission ?? 0), total_value: Number(sum?.revenue ?? 0), limit: ORDER_LIST_LIMIT,
        rows: rows.map((row) => ({ id: row.id, order_code: row.code, status: row.status, at: row.at, driver_name: row.driverName, driver_code: row.driverCode, region: row.region, omset: Number(row.omset), total_amount: row.total, commission_amount: row.commission, payment_method: row.payment })),
      };
    },

    async kepadatan(principal: Principal, query: { days: number; service?: string | undefined }) {
      await requireAccess(principal);
      const now = new Date();
      const since = new Date(now.getTime() - query.days * 86_400_000);
      const region = sql<string>`coalesce(nullif(${orders.pricingSnapshot}->'rates'->'destination'->>'region', ''), nullif(${orders.destinationSnapshot}->>'region_name', ''), 'Tanpa Wilayah')`;
      const hour = sql<number>`extract(hour from ${orders.createdAt} at time zone 'Asia/Jakarta')::int`;
      const weekday = sql<number>`extract(isodow from ${orders.createdAt} at time zone 'Asia/Jakarta')::int`;
      const rows = await db.select({ region, hour, weekday, total: sql<number>`count(*)::int`, cancelled: sql<number>`count(*) filter (where ${orders.status} = 'CANCELLED')::int` })
        .from(orders).where(and(gte(orders.createdAt, since), query.service ? sql`${orders.pricingSnapshot}->'service'->>'code' = ${query.service}` : undefined)).groupBy(region, hour, weekday);
      const byHour = new Array<number>(24).fill(0);
      const byWeekday = new Array<number>(7).fill(0);
      const regions = new Map<string, { region: string; total: number; cancelled: number; hours: number[] }>();
      for (const row of rows) {
        byHour[row.hour]! += row.total;
        byWeekday[row.weekday - 1]! += row.total;
        const entry = regions.get(row.region) ?? { region: row.region, total: 0, cancelled: 0, hours: new Array<number>(24).fill(0) };
        entry.total += row.total; entry.cancelled += row.cancelled; entry.hours[row.hour]! += row.total;
        regions.set(row.region, entry);
      }
      const list = [...regions.values()].sort((a, b) => b.total - a.total || a.region.localeCompare(b.region));
      const total = byHour.reduce((sum, value) => sum + value, 0);
      const peakHour = total ? byHour.indexOf(Math.max(...byHour)) : null;
      const peakWeekday = total ? byWeekday.indexOf(Math.max(...byWeekday)) + 1 : null;
      const peakCell = list.reduce((best, entry) => Math.max(best, ...entry.hours), 0);
      return { generated_at: now, days: query.days, total, peak_hour: peakHour, peak_weekday: peakWeekday, peak_cell: peakCell, by_hour: byHour, by_weekday: byWeekday, regions: list.slice(0, 30) };
    },

    async companyProfile(principal: Principal) { await requireAccess(principal); return loadCompanyProfile(db); },
    async setCompanyProfile(principal: Principal, input: z.infer<typeof profileSchema>) {
      const actor = await authorize(db, principal.userId, principal.sessionId, 'settlements.adjust', true);
      await saveCompanyProfile(db, input, actor.user.id);
      return loadCompanyProfile(db);
    },
  };
}

type Authenticate = (request: FastifyRequest) => Promise<Principal>;

export function registerReportRoutes(app: FastifyInstance, db: Database, authenticate: Authenticate) {
  const service = createReportService(db);
  app.get('/api/v1/admin/reports', async (request) => {
    const principal = await authenticate(request);
    const query = querySchema.parse(request.query);
    const data = query.type === 'omset' ? await service.omset(principal, { days: query.days, date_from: query.date_from, date_to: query.date_to })
      : query.type === 'setoran' ? await service.setoran(principal, query.days)
      : query.type === 'topup-klaim' ? await service.topupKlaim(principal, query.days)
      : query.type === 'performa' ? await service.performa(principal, query.days)
      : query.type === 'laba-rugi' ? await service.labaRugi(principal, query.days, query)
      : query.type === 'arus-kas' ? await service.arusKas(principal, query.days, query)
      : await service.neraca(principal);
    return { data, meta: { request_id: request.id } };
  });

  app.get('/api/v1/admin/reports/orders', async (request) => {
    const principal = await authenticate(request);
    return { data: await service.orderList(principal, orderListQuery.parse(request.query)), meta: { request_id: request.id } };
  });

  app.get('/api/v1/admin/reports/laba-rugi/detail', async (request) => {
    const principal = await authenticate(request);
    const query = detailQuery.parse(request.query);
    return { data: await service.labaRugiDetail(principal, query.component, query.days, query), meta: { request_id: request.id } };
  });

  // Printable report: the letterhead comes from Branding (the same kop as the invoice); Excel and JPG both read this.
  // Excel and JPG follow the same month or date range as the screen (Owner, 13 Nov 2026), up to 366 days like the report itself.
  const documentQuery = z.object({ type: z.enum(REPORT_TYPES), days: z.coerce.number().int().min(1).max(90).default(7), date_from: isoDate.optional(), date_to: isoDate.optional() }).strict()
    .refine((value) => !value.date_from || !value.date_to || value.date_from <= value.date_to, { message: 'Tanggal awal harus sebelum atau sama dengan tanggal akhir.', path: ['date_to'] })
    .refine((value) => !value.date_from || !value.date_to || (new Date(value.date_to).getTime() - new Date(value.date_from).getTime()) / (24 * 60 * 60 * 1000) <= 366, { message: 'Rentang tanggal maksimal 366 hari.', path: ['date_to'] });
  async function buildDocument(principal: Principal, query: z.infer<typeof documentQuery>) {
    const data: ReportData = query.type === 'laba-rugi' ? { 'laba-rugi': await service.labaRugi(principal, query.days, query) }
      : query.type === 'arus-kas' ? { 'arus-kas': await service.arusKas(principal, query.days, query) }
      : query.type === 'neraca' ? { neraca: await service.neraca(principal) }
      : { 'topup-klaim': await service.topupKlaim(principal, query.days) };
    const branding = await loadBranding(db);
    return composeReportDocument(query.type as ReportType, data, {
      days: query.days, asOf: businessDate(), generatedAt: new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'long', timeStyle: 'short' }),
      company: { name: branding.business_name, address: branding.company_address ?? null, phone: branding.company_phone ?? null, logo_url: branding.logo_file_id ? '/api/v1/public/branding/logo' : null },
    });
  }
  app.get('/api/v1/admin/reports/document', async (request) => {
    const principal = await authenticate(request);
    return { data: await buildDocument(principal, documentQuery.parse(request.query)), meta: { request_id: request.id } };
  });
  app.get('/api/v1/admin/reports/export.xlsx', async (request, reply) => {
    const principal = await authenticate(request);
    const query = documentQuery.parse(request.query);
    const file = buildXlsx(await buildDocument(principal, query));
    return reply.header('content-type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      .header('content-disposition', 'attachment; filename="' + query.type + '-' + new Date().toISOString().slice(0, 10) + '.xlsx"')
      .send(file);
  });
  app.get('/api/v1/admin/reports/pajak', async (request) => {
    const principal = await authenticate(request);
    const query = pajakQuery.parse(request.query);
    return { data: await service.pajak(principal, query.month, query.year), meta: { request_id: request.id } };
  });
  app.get('/api/v1/admin/reports/pajak/export', async (request, reply) => {
    const principal = await authenticate(request);
    const query = pajakQuery.parse(request.query);
    const csv = await service.pajakCsv(principal, query.month, query.year);
    return reply.header('content-type', 'text/csv; charset=utf-8')
      .header('content-disposition', `attachment; filename="pajak-pph-final-umkm-${query.year}-${String(query.month).padStart(2, '0')}.csv"`)
      .send(csv);
  });
  app.get('/api/v1/admin/reports/bulanan', async (request) => {
    const principal = await authenticate(request);
    const query = bulananQuery.parse(request.query);
    return { data: await service.ringkasanBulanan(principal, query.months), meta: { request_id: request.id } };
  });
  app.get('/api/v1/admin/reports/tahunan', async (request) => {
    const principal = await authenticate(request);
    const query = tahunanQuery.parse(request.query);
    return { data: await service.ringkasanTahunan(principal, query.year), meta: { request_id: request.id } };
  });
  app.get('/api/v1/admin/reports/kepadatan', async (request) => {
    const principal = await authenticate(request);
    return { data: await service.kepadatan(principal, kepadatanQuery.parse(request.query)), meta: { request_id: request.id } };
  });
  app.get('/api/v1/admin/reports/company-profile', async (request) => {
    const principal = await authenticate(request);
    return { data: await service.companyProfile(principal), meta: { request_id: request.id } };
  });
  app.put('/api/v1/admin/reports/company-profile', async (request) => {
    const principal = await authenticate(request);
    return { data: await service.setCompanyProfile(principal, profileSchema.parse(request.body)), meta: { request_id: request.id } };
  });
}

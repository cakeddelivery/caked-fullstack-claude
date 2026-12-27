import { and, desc, eq, gte, isNull, lt, lte, sql } from 'drizzle-orm';
import type { Database, Transaction } from '../../db/client.js';
import { accountTransactions, appSettings, companyAccounts, driverBalanceEntries, drivers, operatingExpenses, orders, otherIncomes, users } from '../../db/schema.js';
import { findActiveSaldoAccount } from '../finance/accounts.js';
import { dayRange } from '../finance/daily-close.js';
import { businessDate } from '../../shared/time.js';
import { booksStartDate } from '../finance/books-start.js';
import { UNPAID_SALARY_CATEGORY, unpaidSalaryOf } from './salary-accrual.js';

/** The company's actual earned revenue — what it keeps from a driver's balance, not the delivery fee the driver
 * mostly keeps. Confirmed from src/modules/orders/service.ts: ORDER_COMMISSION debits the driver, and
 * src/modules/finance/daily-close.ts posts DAILY_DUES/DAILY_PENALTY the same way; src/modules/finance/weekly-attendance.ts
 * posts WEEKLY_ABSENCE_PENALTY (Denda Bolos) the same way too. DAILY_BPJSTK is excluded on purpose: it is money
 * collected from the driver to remit to BPJS, a pass-through liability, not company income. */
const REVENUE_ENTRY_TYPES = ['ORDER_COMMISSION', 'DAILY_DUES', 'DAILY_PENALTY', 'WEEKLY_ABSENCE_PENALTY', 'CASH_ADMIN_FEE'] as const;

export async function sumDriverEntries(db: Database, types: readonly string[], since: string, until: string): Promise<number> {
  return sumEntryMagnitude(db, types, since, until);
}

async function sumEntryMagnitude(db: Database, types: readonly string[], since: string, until: string): Promise<number> {
  // ::bigint, not ::int — a cumulative sum across a business's whole history can exceed the 32-bit range long
  // before any single amount does (Postgres then raises "integer out of range" instead of returning a number).
  const [row] = await db.select({ total: sql<string>`coalesce(sum(abs(${driverBalanceEntries.amount})), 0)::bigint` }).from(driverBalanceEntries)
    .where(and(sql`${driverBalanceEntries.entryType} in ${types}`, gte(driverBalanceEntries.businessDate, since), lte(driverBalanceEntries.businessDate, until)));
  return Number(row?.total ?? 0);
}

/** Penyesuaian saldo driver yang mengubah pendapatan perusahaan, bukan sekadar memindahkan uang: (1) koreksi komisi order selesai (metadata `commission_before`),
 * (2) iuran, denda, dan denda bolos yang dibebaskan atau ditagih ulang lewat Izin (metadata `leave_id` + `charge`; BPJSTK tidak ikut karena itu utang, bukan pendapatan),
 * (3) kredit yang membatalkan potongan salah (scripts/correct-*.ts, `correction`/`penalty`). Semuanya entri ADJUSTMENT yang bukan pendapatan dengan sendirinya,
 * jadi tanpa ini angka lama tetap dihitung (Owner, 12 Nov 2026; audit keuangan 13 Des 2026). Dilaporkan sebagai baris pendapatan negatif. */
export const revenueAdjustmentWhere = (since: string, until: string) => and(eq(driverBalanceEntries.entryType, 'ADJUSTMENT'),
  sql`(${driverBalanceEntries.metadata} ? 'correction' or ${driverBalanceEntries.metadata} ? 'penalty' or ${driverBalanceEntries.metadata} ? 'commission_before' or (${driverBalanceEntries.metadata} ? 'leave_id' and ${driverBalanceEntries.metadata}->>'charge' in ('dues', 'penalty', 'absence')))`,
  gte(driverBalanceEntries.businessDate, since), lte(driverBalanceEntries.businessDate, until));
/** Koreksi komisi order selesai (kredit ADJUSTMENT dengan `commission_before`) pada rentang tanggal: mengurangi komisi yang jadi dasar insentif HRD. */
export async function commissionCorrectionOf(db: Database, since: string, until: string): Promise<number> {
  const [row] = await db.select({ total: sql<string>`coalesce(sum(${driverBalanceEntries.amount}), 0)::bigint` }).from(driverBalanceEntries)
    .where(and(eq(driverBalanceEntries.entryType, 'ADJUSTMENT'), sql`${driverBalanceEntries.metadata} ? 'commission_before'`, gte(driverBalanceEntries.businessDate, since), lte(driverBalanceEntries.businessDate, until)));
  return Number(row?.total ?? 0);
}
export async function feeCorrectionOf(db: Database, since: string, until: string): Promise<number> {
  const [row] = await db.select({ total: sql<string>`coalesce(sum(${driverBalanceEntries.amount}), 0)::bigint` }).from(driverBalanceEntries).where(revenueAdjustmentWhere(since, until));
  return Number(row?.total ?? 0);
}
/** Minus saldo written off when a driver disappears (Admin Keuangan > Status Driver > Tidak Ada Kabar / Kabur): a real loss, shown as an operating expense. */
export const DRIVER_WRITEOFF_CATEGORY = 'Kerugian Driver Tidak Ada Kabar';
const writeoffWhere = (since: string, until: string) => and(eq(driverBalanceEntries.entryType, 'ADJUSTMENT'), sql`${driverBalanceEntries.metadata}->>'writeoff' = 'true'`, gte(driverBalanceEntries.businessDate, since), lte(driverBalanceEntries.businessDate, until));
export async function driverWriteoffOf(db: Database, since: string, until: string): Promise<number> {
  const [row] = await db.select({ total: sql<string>`coalesce(sum(${driverBalanceEntries.amount}), 0)::bigint` }).from(driverBalanceEntries).where(writeoffWhere(since, until));
  return Number(row?.total ?? 0);
}
export async function revenueOf(db: Database, since: string, until: string): Promise<number> {
  return (await sumEntryMagnitude(db, REVENUE_ENTRY_TYPES, since, until)) - (await feeCorrectionOf(db, since, until));
}
/** Bonus / kompensasi given through a typed saldo adjustment (audit B1): company money credited to a driver, an expense like rewards. */
const bonusWhere = (since: string, until: string) => and(eq(driverBalanceEntries.entryType, 'ADJUSTMENT'), sql`${driverBalanceEntries.metadata} ? 'bonus'`, gte(driverBalanceEntries.businessDate, since), lte(driverBalanceEntries.businessDate, until));
export async function driverBonusOf(db: Database, since: string, until: string): Promise<number> {
  const [row] = await db.select({ total: sql<string>`coalesce(sum(${driverBalanceEntries.amount}), 0)::bigint` }).from(driverBalanceEntries).where(bonusWhere(since, until));
  return Number(row?.total ?? 0);
}
/** Potongan ongkir yang ditanggung perusahaan (voucher, hadiah game, Gratis Ongkir): what the driver was given back when the order was done, with its later corrections (Cak Ed, 22 Des 2026). */
const promoWhere = (since: string, until: string) => and(sql`(${driverBalanceEntries.entryType} = 'PROMO_REIMBURSEMENT' or (${driverBalanceEntries.entryType} = 'ADJUSTMENT' and ${driverBalanceEntries.metadata} ? 'promo_before'))`, gte(driverBalanceEntries.businessDate, since), lte(driverBalanceEntries.businessDate, until));
export async function promoExpenseOf(db: Database, since: string, until: string): Promise<number> {
  const [row] = await db.select({ total: sql<string>`coalesce(sum(${driverBalanceEntries.amount}), 0)::bigint` }).from(driverBalanceEntries).where(promoWhere(since, until));
  return Number(row?.total ?? 0);
}
export async function rewardExpenseOf(db: Database, since: string, until: string): Promise<number> {
  // Collector fees (poin 23) are likewise company money credited to a driver, so they sit with rewards as an expense.
  return (await sumEntryMagnitude(db, ['DAILY_REWARD', 'MONTHLY_REWARD', 'COLLECTOR_FEE'], since, until)) + (await driverBonusOf(db, since, until)) + (await promoExpenseOf(db, since, until));
}
/** The company's cut of Marketplace orders — `orders.merchant_fee_amount`, previously recorded on every completed
 * Marketplace order but never read by any report (Owner, 12 Okt 2026: fold it into Laba Rugi alongside Driver
 * revenue, since it is real company income too). `completedAt` is the same basis `omset()` uses for Marketplace. */
export async function merchantRevenueOf(db: Database, since: string, until: string): Promise<number> {
  const sinceAt = dayRange(since).start;
  const untilAt = dayRange(until).end;
  const [row] = await db.select({ total: sql<string>`coalesce(sum(${orders.merchantFeeAmount}), 0)::bigint` }).from(orders)
    .where(and(eq(orders.status, 'COMPLETED'), sql`${orders.merchantBranchId} is not null`, gte(orders.completedAt, sinceAt), lt(orders.completedAt, untilAt)));
  return Number(row?.total ?? 0);
}
/** Tanggal biaya di Laba Rugi: gaji memakai bulan kerja (`accrual_date`, tidak pernah melewati hari ini), biaya lain tanggal bayar. */
/** Setoran BPJS driver pays Utang BPJS Driver (money collected from drivers), it is not a company cost (audit B2). BPJSTK Staf stays an expense. */
const notDriverBpjsRemittance = () => sql`not (${operatingExpenses.category} ilike '%bpjs%' and ${operatingExpenses.category} not ilike '%staf%') and ${operatingExpenses.category} not ilike '%pajak%'`;

/**
 * Pajak sebagai beban (Owner, 13 Nov 2026): PPh Final UMKM 0,5% dari peredaran bruto dicatat otomatis tiap bulan sebagai
 * Beban Pajak (dan Utang Pajak di Neraca). Pengeluaran kategori "Pajak"/"Setoran Pajak" adalah pembayarannya: mengurangi
 * Utang Pajak, bukan beban kedua. Berlaku mulai TAX_ACCRUAL_FROM (awal masa uji coba); bulan berjalan dihitung sampai hari ini.
 */
export const PPH_FINAL_UMKM_RATE = 0.005;
export const TAX_ACCRUAL_FROM = '2026-11-01';
export const TAX_EXPENSE_CATEGORY = 'Beban Pajak (PPh Final 0,5%)';
export const TAX_BADAN_CATEGORY = 'Beban Pajak (PPh Badan, Estimasi)';
export type TaxSchemeKind = 'FINAL' | 'UMUM';
export type TaxAccrual = { month: string; date: string; turnover: number; amount: number; breakdown: { driver: number; merchant: number; other: number }; scheme: TaxSchemeKind };
/**
 * Skema pajak (Cak Ed, 21 Des 2026, tahap 2): CV memakai PPh Final 0,5% hanya sampai tahun pajak terakhir masa fasilitas PP 55/2022
 * (PP 20/2026 mencabutnya untuk CV baru). `final_until_year` diisi Owner/Finance setelah mengecek ke Coretax/KPP; kosong = 0,5% terus
 * (perilaku lama). Tahun setelahnya memakai tarif umum PPh Badan (Pasal 17 ayat 2 huruf b, 22%) dengan fasilitas Pasal 31E.
 */
export type TaxScheme = { final_until_year: number | null };
const TAX_SCHEME_KEY = 'tax_scheme';
export async function loadTaxScheme(db: Database): Promise<TaxScheme> {
  const [row] = await db.select().from(appSettings).where(eq(appSettings.key, TAX_SCHEME_KEY));
  const year = (row?.value as { final_until_year?: unknown } | undefined)?.final_until_year;
  return { final_until_year: typeof year === 'number' && Number.isInteger(year) ? year : null };
}
export async function saveTaxScheme(db: Database, value: TaxScheme, actorId: string): Promise<void> {
  await db.insert(appSettings).values({ key: TAX_SCHEME_KEY, value, updatedBy: actorId }).onConflictDoUpdate({ target: appSettings.key, set: { value, updatedBy: actorId, updatedAt: new Date() } });
}
export const taxSchemeOfYear = (scheme: TaxScheme, year: number): TaxSchemeKind => (scheme.final_until_year === null || year <= scheme.final_until_year ? 'FINAL' : 'UMUM');
/** Tarif PPh Badan efektif: 22% dengan Pasal 31E, pengurangan 50% atas bagian penghasilan kena pajak yang sebanding dengan peredaran sampai Rp4,8 miliar (peredaran sampai Rp50 miliar). */
export const PPH_BADAN_RATE = 0.22;
export function badanEffectiveRate(turnover: number): number {
  if (turnover > 50_000_000_000) return PPH_BADAN_RATE;
  const share = turnover <= 4_800_000_000 ? 1 : 4_800_000_000 / turnover;
  return PPH_BADAN_RATE * (1 - 0.5 * share);
}
export type TaxEstimate = { pretax_income: number; turnover: number; effective_rate: number; tax_ytd: number; monthly_average: number; months: number };
const pad2 = (n: number) => String(n).padStart(2, '0');
function monthSegments(since: string, until: string): { month: string; from: string; to: string }[] {
  const out: { month: string; from: string; to: string }[] = [];
  let year = Number(since.slice(0, 4));
  let month = Number(since.slice(5, 7));
  while (true) {
    const first = year + '-' + pad2(month) + '-01';
    if (first > until) break;
    const last = year + '-' + pad2(month) + '-' + pad2(new Date(Date.UTC(year, month, 0)).getUTCDate());
    out.push({ month: year + '-' + pad2(month), from: first > since ? first : since, to: last < until ? last : until });
    month += 1;
    if (month > 12) { month = 1; year += 1; }
  }
  return out;
}
async function monthFigures(db: Database, from: string, to: string): Promise<{ driver: number; merchant: number; other: number }> {
  const [driver, merchant, other] = await Promise.all([revenueOf(db, from, to), merchantRevenueOf(db, from, to), otherIncomeOf(db, from, to)]);
  return { driver, merchant, other: other.income };
}
/** Laba sebelum pajak = Laba Rugi tanpa baris Beban Pajak (dasar PPh Badan; tanpa koreksi fiskal). */
async function pretaxIncomeOf(db: Database, since: string, until: string): Promise<{ turnover: number; pretax: number }> {
  const [figures, reward, opex] = await Promise.all([monthFigures(db, since, until), rewardExpenseOf(db, since, until), operatingExpenseOf(db, since, until, { excludeTax: true })]);
  const turnover = figures.driver + figures.merchant + figures.other;
  return { turnover, pretax: turnover - reward - opex.total };
}
/**
 * Beban PPh Badan estimasi sepanjang tahun: tiap bulan memakai angka kumulatif Januari sampai akhir bulan itu (laba sebelum pajak x tarif efektif),
 * dikurangi beban bulan-bulan sebelumnya, tidak pernah di bawah nol. Selisih akhir tahun menjadi urusan Pasal 29 saat SPT Tahunan.
 */
async function badanYearAccruals(db: Database, year: number, start: string, today: string): Promise<{ rows: TaxAccrual[]; estimate: TaxEstimate | null }> {
  const rows: TaxAccrual[] = [];
  let accrued = 0;
  let estimate: TaxEstimate | null = null;
  const from = year + '-01-01' > start ? year + '-01-01' : start;
  for (const segment of monthSegments(from, year + '-12-31')) {
    const monthEnd = segment.to < today ? segment.to : today;
    if (segment.from > today) break;
    const ytd = await pretaxIncomeOf(db, from, monthEnd);
    const rate = badanEffectiveRate(ytd.turnover);
    const taxYtd = Math.round(Math.max(ytd.pretax, 0) * rate);
    const amount = Math.max(taxYtd - accrued, 0);
    accrued += amount;
    const figures = await monthFigures(db, segment.from, monthEnd);
    rows.push({ month: segment.month, date: monthEnd, turnover: figures.driver + figures.merchant + figures.other, amount, breakdown: figures, scheme: 'UMUM' });
    estimate = { pretax_income: ytd.pretax, turnover: ytd.turnover, effective_rate: rate, tax_ytd: taxYtd, monthly_average: 0, months: rows.length };
  }
  if (estimate) estimate.monthly_average = Math.round(estimate.tax_ytd / estimate.months);
  return { rows, estimate };
}
/** Peredaran bruto = pendapatan driver + biaya admin Merchant + pendapatan lain (modal bukan peredaran). PPh Final dihitung per bulan; PPh Badan (tarif umum) memakai laba kumulatif dan dicatat di akhir bulan (atau hari ini), masuk periode hanya bila tanggal itu ada di dalamnya. */
export async function taxAccrualOf(db: Database, since: string, until: string): Promise<TaxAccrual[]> {
  const booksStart = await booksStartDate(db);
  const start = booksStart && booksStart > TAX_ACCRUAL_FROM ? booksStart : TAX_ACCRUAL_FROM;
  const today = businessDate();
  const scheme = await loadTaxScheme(db);
  const rows: TaxAccrual[] = [];
  const from = since > start ? since : start;
  const to = until < today ? until : today;
  if (from <= to) {
    for (const segment of monthSegments(from, to)) {
      if (taxSchemeOfYear(scheme, Number(segment.month.slice(0, 4))) !== 'FINAL') continue;
      const figures = await monthFigures(db, segment.from, segment.to);
      const turnover = figures.driver + figures.merchant + figures.other;
      const amount = Math.round(Math.max(turnover, 0) * PPH_FINAL_UMKM_RATE);
      if (amount > 0) rows.push({ month: segment.month, date: segment.to, turnover, amount, breakdown: figures, scheme: 'FINAL' });
    }
  }
  if (scheme.final_until_year !== null && since <= today) {
    const lastYear = Number(today.slice(0, 4));
    for (let year = Math.max(scheme.final_until_year + 1, Number(start.slice(0, 4))); year <= lastYear; year += 1) {
      if (year + '-12-31' < since || year + '-01-01' > until) continue;
      const { rows: yearRows } = await badanYearAccruals(db, year, start, today);
      rows.push(...yearRows.filter((row) => row.amount > 0 && row.date >= since && row.date <= until));
    }
  }
  return rows.sort((a, b) => a.month.localeCompare(b.month));
}
export async function taxExpenseOf(db: Database, since: string, until: string): Promise<number> {
  return (await taxAccrualOf(db, since, until)).reduce((sum, row) => sum + row.amount, 0);
}
export type TaxRecapStatus = 'TIDAK_BERLAKU' | 'NIHIL' | 'BERJALAN' | 'BELUM_BAYAR' | 'TELAT' | 'LUNAS';
export type TaxRecapMonth = { month: string; label: string; turnover: number; breakdown: { driver: number; merchant: number; other: number }; tax_due: number; paid: number; remaining: number; due_date: string; status: TaxRecapStatus };
export type TaxRecap = { year: number; scheme: TaxSchemeKind; final_until_year: number | null; estimate: TaxEstimate | null; rate: number; months: TaxRecapMonth[]; totals: { turnover: number; tax_due: number; paid: number; remaining: number }; unassigned_paid: number; payable_total: number; settlements: { id: string; tax_period: string | null; amount: number; expense_date: string; ntpn: string | null; description: string | null }[] };
const MONTH_LABELS = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
/** Batas setor PPh Final UMKM: tanggal 15 bulan berikutnya (Coretax: Mandiri Kode Billing, KAP 411128 KJS 420). */
export function taxDueDate(month: string): string {
  const year = Number(month.slice(0, 4));
  const next = Number(month.slice(5, 7)) + 1;
  return next > 12 ? (year + 1) + '-01-15' : year + '-' + pad2(next) + '-15';
}
/**
 * Rekap pajak setahun: peredaran bruto per sumber, PPh terutang (sama dengan Beban Pajak di Laba Rugi), yang sudah disetor per Masa Pajak,
 * dan status per bulan. Setoran lama tanpa Masa Pajak tidak dibagi ke bulan mana pun; dijumlah di `unassigned_paid` dan tetap mengurangi Utang Pajak.
 */
export async function taxRecapOf(db: Database, year: number): Promise<TaxRecap> {
  const today = businessDate();
  const scheme = await loadTaxScheme(db);
  const kind = taxSchemeOfYear(scheme, year);
  const accruals = await taxAccrualOf(db, year + '-01-01', year + '-12-31');
  const bookStart = await booksStartDate(db);
  const estimate = kind === 'UMUM' && year <= Number(today.slice(0, 4)) ? (await badanYearAccruals(db, year, bookStart && bookStart > TAX_ACCRUAL_FROM ? bookStart : TAX_ACCRUAL_FROM, today)).estimate : null;
  const paidRows = await db.select({ id: operatingExpenses.id, taxPeriod: operatingExpenses.taxPeriod, amount: operatingExpenses.amount, expenseDate: operatingExpenses.expenseDate, ntpn: operatingExpenses.taxNtpn, description: operatingExpenses.description }).from(operatingExpenses)
    .where(sql`${operatingExpenses.deletedAt} is null and ${operatingExpenses.voidedAt} is null and ${operatingExpenses.category} ilike '%pajak%'`)
    .orderBy(operatingExpenses.expenseDate);
  const startOfBooks = (await booksStartDate(db)) ?? '';
  const firstAccrued = startOfBooks > TAX_ACCRUAL_FROM ? startOfBooks : TAX_ACCRUAL_FROM;
  const months: TaxRecapMonth[] = MONTH_LABELS.map((label, index) => {
    const month = year + '-' + pad2(index + 1);
    const accrual = accruals.find((row) => row.month === month);
    const paid = paidRows.filter((row) => row.taxPeriod === month).reduce((sum, row) => sum + row.amount, 0);
    const taxDue = accrual?.amount ?? 0;
    const dueDate = taxDueDate(month);
    const lastDay = month + '-' + pad2(new Date(Date.UTC(year, index + 1, 0)).getUTCDate());
    const remaining = Math.max(taxDue - paid, 0);
    const status: TaxRecapStatus = month < firstAccrued.slice(0, 7) || month > today.slice(0, 7) ? 'TIDAK_BERLAKU'
      : lastDay >= today ? 'BERJALAN'
      : taxDue === 0 && paid === 0 ? 'NIHIL'
      : remaining === 0 ? 'LUNAS'
      : today > dueDate ? 'TELAT' : 'BELUM_BAYAR';
    return { month, label, turnover: accrual?.turnover ?? 0, breakdown: accrual?.breakdown ?? { driver: 0, merchant: 0, other: 0 }, tax_due: taxDue, paid, remaining, due_date: dueDate, status };
  });
  const sum = (pick: (row: TaxRecapMonth) => number) => months.reduce((acc, row) => acc + pick(row), 0);
  const unassigned = paidRows.filter((row) => !row.taxPeriod).reduce((acc, row) => acc + row.amount, 0);
  const booked = await taxExpenseOf(db, TAX_ACCRUAL_FROM, today);
  const paidAll = await taxPaidOf(db, today);
  return {
    year, scheme: kind, final_until_year: scheme.final_until_year, estimate, rate: kind === 'FINAL' ? PPH_FINAL_UMKM_RATE : estimate?.effective_rate ?? badanEffectiveRate(0), months,
    totals: { turnover: sum((row) => row.turnover), tax_due: sum((row) => row.tax_due), paid: sum((row) => row.paid), remaining: sum((row) => row.remaining) },
    unassigned_paid: unassigned, payable_total: booked - paidAll,
    settlements: paidRows.filter((row) => !row.taxPeriod || row.taxPeriod.startsWith(String(year))).map((row) => ({ id: row.id, tax_period: row.taxPeriod, amount: row.amount, expense_date: row.expenseDate, ntpn: row.ntpn, description: row.description })),
  };
}
/** Setoran pajak yang sudah dibayar sampai tanggal tertentu (Pengeluaran kategori pajak yang tidak dibatalkan). */
export async function taxPaidOf(db: Database, until: string): Promise<number> {
  const [row] = await db.select({ total: sql<string>`coalesce(sum(${operatingExpenses.amount}), 0)::bigint` }).from(operatingExpenses)
    .where(and(sql`${operatingExpenses.deletedAt} is null and ${operatingExpenses.voidedAt} is null and ${operatingExpenses.category} ilike '%pajak%'`, lte(operatingExpenses.expenseDate, until)));
  return Number(row?.total ?? 0);
}
const expenseReportDate = () => sql`least(coalesce(${operatingExpenses.accrualDate}, ${operatingExpenses.expenseDate}), ${businessDate()})`;
export async function operatingExpenseOf(db: Database, since: string, until: string, options: { excludeTax?: boolean } = {}): Promise<{ total: number; by_category: { category: string; amount: number }[] }> {
  const raw = await db.select({ category: operatingExpenses.category, amount: sql<string>`coalesce(sum(${operatingExpenses.amount}), 0)::bigint` }).from(operatingExpenses)
    .where(and(sql`${operatingExpenses.deletedAt} is null and ${operatingExpenses.voidedAt} is null`, notDriverBpjsRemittance(), sql`${expenseReportDate()} >= ${since} and ${expenseReportDate()} <= ${until}`)).groupBy(operatingExpenses.category);
  const rows = raw.map((row) => ({ category: row.category, amount: Number(row.amount) }));
  const unpaid = (await unpaidSalaryOf(db, businessDate())).filter((item) => item.date >= since && item.date <= until).reduce((sum, item) => sum + item.amount, 0);
  if (unpaid > 0) rows.push({ category: UNPAID_SALARY_CATEGORY, amount: unpaid });
  const writeoff = await driverWriteoffOf(db, since, until);
  if (writeoff > 0) rows.push({ category: DRIVER_WRITEOFF_CATEGORY, amount: writeoff });
  if (!options.excludeTax) {
    const taxRows = await taxAccrualOf(db, since, until);
    const final = taxRows.filter((row) => row.scheme === 'FINAL').reduce((sum, row) => sum + row.amount, 0);
    const badan = taxRows.filter((row) => row.scheme === 'UMUM').reduce((sum, row) => sum + row.amount, 0);
    if (final > 0) rows.push({ category: TAX_EXPENSE_CATEGORY, amount: final });
    if (badan > 0) rows.push({ category: TAX_BADAN_CATEGORY, amount: badan });
  }
  return { total: rows.reduce((sum, row) => sum + row.amount, 0), by_category: rows };
}

/** Pemasukan (Owner, 1 Nov 2026): `income` (bunga bank + pendapatan lain) counts in Laba Rugi; `capital` (modal) is equity and never income. */
export async function otherIncomeOf(db: Database, since: string, until: string): Promise<{ income: number; capital: number; by_kind: { kind: string; amount: number }[] }> {
  const raw = await db.select({ kind: otherIncomes.kind, amount: sql<string>`coalesce(sum(${otherIncomes.amount}), 0)::bigint` }).from(otherIncomes)
    .where(and(sql`${otherIncomes.deletedAt} is null and ${otherIncomes.voidedAt} is null`, gte(otherIncomes.incomeDate, since), lte(otherIncomes.incomeDate, until))).groupBy(otherIncomes.kind);
  const rows = raw.map((row) => ({ kind: row.kind, amount: Number(row.amount) }));
  const capital = rows.filter((row) => row.kind === 'MODAL').reduce((sum, row) => sum + row.amount, 0);
  return { income: rows.reduce((sum, row) => sum + row.amount, 0) - capital, capital, by_kind: rows };
}

/** `revenue` is Driver-side income (commission, dues, penalties); `merchant_revenue` is the Marketplace admin fee —
 * kept as two fields rather than folded into one so a reader can still see where the money came from, but `net`
 * already counts both (Owner, 12 Okt 2026: Laba Rugi must reflect the whole company, not just Driver operations). */
export type NetIncome = { revenue: number; merchant_revenue: number; other_revenue: number; reward_expense: number; operating_expense: number; net: number };
export async function netIncomeOf(db: Database, since: string, until: string): Promise<NetIncome> {
  const [revenue, merchantRevenue, rewardExpense, opex, other] = await Promise.all([revenueOf(db, since, until), merchantRevenueOf(db, since, until), rewardExpenseOf(db, since, until), operatingExpenseOf(db, since, until), otherIncomeOf(db, since, until)]);
  return { revenue, merchant_revenue: merchantRevenue, other_revenue: other.income, reward_expense: rewardExpense, operating_expense: opex.total, net: revenue + merchantRevenue + other.income - rewardExpense - opex.total };
}

/** Laba Rugi broken down into the individual money sources the Owner wants to click into (Owner, 21 Okt 2026). The
 * entry types are the same ones `revenueOf` / `rewardExpenseOf` add up, so the components always sum to those totals. */
export const LABA_RUGI_COMPONENTS = [
  { key: 'KOMISI', label: 'Komisi order', kind: 'income', entryTypes: ['ORDER_COMMISSION'] },
  { key: 'BIAYA_ADMIN_TUNAI', label: 'Biaya Admin Tarik/Setor', kind: 'income', entryTypes: ['CASH_ADMIN_FEE'] },
  { key: 'IURAN', label: 'Iuran harian', kind: 'income', entryTypes: ['DAILY_DUES'] },
  { key: 'DENDA', label: 'Denda harian', kind: 'income', entryTypes: ['DAILY_PENALTY'] },
  { key: 'DENDA_BOLOS', label: 'Denda bolos mingguan', kind: 'income', entryTypes: ['WEEKLY_ABSENCE_PENALTY'] },
  { key: 'KOREKSI_POTONGAN', label: 'Koreksi komisi, potongan, denda, dan izin', kind: 'income', entryTypes: [] },
  { key: 'BIAYA_ADMIN_MERCHANT', label: 'Biaya admin Merchant', kind: 'income', entryTypes: [] },
  { key: 'PENDAPATAN_LAIN', label: 'Iklan banner, bunga bank dan pendapatan lain', kind: 'income', entryTypes: [] },
  { key: 'REWARD', label: 'Reward driver', kind: 'expense', entryTypes: ['DAILY_REWARD', 'MONTHLY_REWARD'] },
  { key: 'BIAYA_COLLECTOR', label: 'Biaya collector', kind: 'expense', entryTypes: ['COLLECTOR_FEE'] },
  { key: 'BONUS_DRIVER', label: 'Bonus / kompensasi driver', kind: 'expense', entryTypes: [] },
  { key: 'PROMO_ONGKIR', label: 'Promosi ongkir (voucher, hadiah, Gratis Ongkir)', kind: 'expense', entryTypes: [] },
  { key: 'BIAYA_OPERASIONAL', label: 'Biaya operasional', kind: 'expense', entryTypes: [] },
] as const;
export type LabaRugiComponentKey = (typeof LABA_RUGI_COMPONENTS)[number]['key'];
export type LabaRugiComponent = { key: LabaRugiComponentKey; label: string; kind: 'income' | 'expense'; amount: number };

export async function labaRugiComponentsOf(db: Database, since: string, until: string): Promise<LabaRugiComponent[]> {
  return Promise.all(LABA_RUGI_COMPONENTS.map(async (component) => {
    const amount = component.key === 'KOREKSI_POTONGAN' ? -(await feeCorrectionOf(db, since, until))
      : component.key === 'BIAYA_ADMIN_MERCHANT' ? await merchantRevenueOf(db, since, until)
      : component.key === 'BONUS_DRIVER' ? await driverBonusOf(db, since, until)
      : component.key === 'PROMO_ONGKIR' ? await promoExpenseOf(db, since, until)
      : component.key === 'PENDAPATAN_LAIN' ? (await otherIncomeOf(db, since, until)).income
      : component.key === 'BIAYA_OPERASIONAL' ? (await operatingExpenseOf(db, since, until)).total
      : await sumEntryMagnitude(db, component.entryTypes, since, until);
    return { key: component.key, label: component.label, kind: component.kind, amount };
  }));
}

export type LabaRugiDetailRow = { date: string; reference: string; party: string; description: string; amount: number };
export const LABA_RUGI_DETAIL_LIMIT = 200;

/** The individual rows behind one Laba Rugi line, newest first, capped at LABA_RUGI_DETAIL_LIMIT (`total_rows` says how many exist). */
export async function labaRugiDetailOf(db: Database, key: LabaRugiComponentKey, since: string, until: string): Promise<{ rows: LabaRugiDetailRow[]; total_rows: number; total_amount: number }> {
  if (key === 'KOREKSI_POTONGAN') {
    const where = revenueAdjustmentWhere(since, until);
    const [sum] = await db.select({ count: sql<number>`count(*)::int`, total: sql<string>`coalesce(sum(${driverBalanceEntries.amount}), 0)::bigint` }).from(driverBalanceEntries).where(where);
    const rows = await db.select({ date: driverBalanceEntries.businessDate, driverCode: drivers.driverCode, driverName: users.displayName, description: driverBalanceEntries.description, amount: driverBalanceEntries.amount })
      .from(driverBalanceEntries).innerJoin(drivers, eq(drivers.id, driverBalanceEntries.driverId)).innerJoin(users, eq(users.id, drivers.userId))
      .where(where).orderBy(desc(driverBalanceEntries.businessDate), desc(driverBalanceEntries.createdAt)).limit(LABA_RUGI_DETAIL_LIMIT);
    return { rows: rows.map((row) => ({ date: row.date, reference: '-', party: row.driverName + ' (' + row.driverCode + ')', description: row.description, amount: -row.amount })), total_rows: sum?.count ?? 0, total_amount: -Number(sum?.total ?? 0) };
  }
  if (key === 'BONUS_DRIVER' || key === 'PROMO_ONGKIR') {
    const where = key === 'BONUS_DRIVER' ? bonusWhere(since, until) : promoWhere(since, until);
    const [sum] = await db.select({ count: sql<number>`count(*)::int`, total: sql<string>`coalesce(sum(${driverBalanceEntries.amount}), 0)::bigint` }).from(driverBalanceEntries).where(where);
    const rows = await db.select({ date: driverBalanceEntries.businessDate, orderCode: orders.orderCode, driverCode: drivers.driverCode, driverName: users.displayName, description: driverBalanceEntries.description, amount: driverBalanceEntries.amount })
      .from(driverBalanceEntries).innerJoin(drivers, eq(drivers.id, driverBalanceEntries.driverId)).innerJoin(users, eq(users.id, drivers.userId)).leftJoin(orders, eq(orders.id, driverBalanceEntries.orderId))
      .where(where).orderBy(desc(driverBalanceEntries.businessDate), desc(driverBalanceEntries.createdAt)).limit(LABA_RUGI_DETAIL_LIMIT);
    return { rows: rows.map((row) => ({ date: row.date, reference: row.orderCode ?? '-', party: row.driverName + ' (' + row.driverCode + ')', description: row.description, amount: row.amount })), total_rows: sum?.count ?? 0, total_amount: Number(sum?.total ?? 0) };
  }
  if (key === 'BIAYA_ADMIN_MERCHANT') {
    const where = and(eq(orders.status, 'COMPLETED'), sql`${orders.merchantBranchId} is not null`, gte(orders.completedAt, dayRange(since).start), lt(orders.completedAt, dayRange(until).end));
    const [sum] = await db.select({ count: sql<number>`count(*)::int`, total: sql<string>`coalesce(sum(${orders.merchantFeeAmount}), 0)::bigint` }).from(orders).where(where);
    const rows = await db.select({ code: orders.orderCode, completedAt: sql<string>`to_char((${orders.completedAt} at time zone 'Asia/Jakarta')::date, 'YYYY-MM-DD')`, amount: orders.merchantFeeAmount })
      .from(orders).where(where).orderBy(desc(orders.completedAt)).limit(LABA_RUGI_DETAIL_LIMIT);
    return { rows: rows.map((row) => ({ date: row.completedAt, reference: row.code, party: 'Merchant', description: 'Biaya admin order Marketplace', amount: row.amount ?? 0 })), total_rows: sum?.count ?? 0, total_amount: Number(sum?.total ?? 0) };
  }
  if (key === 'PENDAPATAN_LAIN') {
    const where = and(sql`${otherIncomes.deletedAt} is null and ${otherIncomes.voidedAt} is null and ${otherIncomes.kind} <> 'MODAL'`, gte(otherIncomes.incomeDate, since), lte(otherIncomes.incomeDate, until));
    const [sum] = await db.select({ count: sql<number>`count(*)::int`, total: sql<string>`coalesce(sum(${otherIncomes.amount}), 0)::bigint` }).from(otherIncomes).where(where);
    const rows = await db.select({ date: otherIncomes.incomeDate, kind: otherIncomes.kind, description: otherIncomes.description, amount: otherIncomes.amount })
      .from(otherIncomes).where(where).orderBy(desc(otherIncomes.incomeDate), desc(otherIncomes.createdAt)).limit(LABA_RUGI_DETAIL_LIMIT);
    return { rows: rows.map((row) => ({ date: row.date, reference: '-', party: row.kind === 'BUNGA_BANK' ? 'Bunga bank' : row.kind === 'IKLAN_BANNER' ? 'Iklan banner' : 'Pendapatan lain', description: row.description ?? '-', amount: row.amount })), total_rows: sum?.count ?? 0, total_amount: Number(sum?.total ?? 0) };
  }
  if (key === 'BIAYA_OPERASIONAL') {
    const where = and(sql`${operatingExpenses.deletedAt} is null and ${operatingExpenses.voidedAt} is null`, notDriverBpjsRemittance(), sql`${expenseReportDate()} >= ${since} and ${expenseReportDate()} <= ${until}`);
    const [sum] = await db.select({ count: sql<number>`count(*)::int`, total: sql<string>`coalesce(sum(${operatingExpenses.amount}), 0)::bigint` }).from(operatingExpenses).where(where);
    const rows = await db.select({ date: expenseReportDate(), category: operatingExpenses.category, description: operatingExpenses.description, amount: operatingExpenses.amount })
      .from(operatingExpenses).where(where).orderBy(desc(expenseReportDate()), desc(operatingExpenses.createdAt)).limit(LABA_RUGI_DETAIL_LIMIT);
    const unpaid = (await unpaidSalaryOf(db, businessDate())).filter((item) => item.date >= since && item.date <= until);
    const taxRows = await taxAccrualOf(db, since, until);
    const writeoffWhereRows = writeoffWhere(since, until);
    const writeoffs = await db.select({ date: driverBalanceEntries.businessDate, driverCode: drivers.driverCode, driverName: users.displayName, description: driverBalanceEntries.description, amount: driverBalanceEntries.amount })
      .from(driverBalanceEntries).innerJoin(drivers, eq(drivers.id, driverBalanceEntries.driverId)).innerJoin(users, eq(users.id, drivers.userId)).where(writeoffWhereRows).orderBy(desc(driverBalanceEntries.businessDate)).limit(LABA_RUGI_DETAIL_LIMIT);
    const all = [...rows.map((row) => ({ date: String(row.date), reference: '-', party: row.category, description: row.description ?? '-', amount: row.amount })),
      ...unpaid.map((item) => ({ date: item.date, reference: '-', party: UNPAID_SALARY_CATEGORY + ' · ' + item.party, description: item.description, amount: item.amount })),
      ...taxRows.map((row) => ({ date: row.date, reference: '-', party: row.scheme === 'FINAL' ? TAX_EXPENSE_CATEGORY : TAX_BADAN_CATEGORY, description: row.scheme === 'FINAL' ? 'Peredaran bruto ' + row.month + ' Rp' + row.turnover.toLocaleString('id-ID') + ' x 0,5%' : 'Estimasi PPh Badan sampai ' + row.month + ' (laba kumulatif x tarif efektif)', amount: row.amount })),
      ...writeoffs.map((row) => ({ date: row.date, reference: '-', party: DRIVER_WRITEOFF_CATEGORY + ' · ' + row.driverName + ' (' + row.driverCode + ')', description: row.description, amount: row.amount }))]
      .sort((a, b) => b.date.localeCompare(a.date)).slice(0, LABA_RUGI_DETAIL_LIMIT);
    return { rows: all, total_rows: (sum?.count ?? 0) + unpaid.length + taxRows.length + writeoffs.length, total_amount: Number(sum?.total ?? 0) + unpaid.reduce((acc, item) => acc + item.amount, 0) + taxRows.reduce((acc, item) => acc + item.amount, 0) + writeoffs.reduce((acc, item) => acc + item.amount, 0) };
  }
  const component = LABA_RUGI_COMPONENTS.find((item) => item.key === key)!;
  const where = and(sql`${driverBalanceEntries.entryType} in ${component.entryTypes}`, gte(driverBalanceEntries.businessDate, since), lte(driverBalanceEntries.businessDate, until));
  const [sum] = await db.select({ count: sql<number>`count(*)::int`, total: sql<string>`coalesce(sum(abs(${driverBalanceEntries.amount})), 0)::bigint` }).from(driverBalanceEntries).where(where);
  const rows = await db.select({ date: driverBalanceEntries.businessDate, orderCode: orders.orderCode, driverCode: drivers.driverCode, driverName: users.displayName, description: driverBalanceEntries.description, amount: driverBalanceEntries.amount })
    .from(driverBalanceEntries).innerJoin(drivers, eq(drivers.id, driverBalanceEntries.driverId)).innerJoin(users, eq(users.id, drivers.userId)).leftJoin(orders, eq(orders.id, driverBalanceEntries.orderId))
    .where(where).orderBy(desc(driverBalanceEntries.businessDate), desc(driverBalanceEntries.createdAt)).limit(LABA_RUGI_DETAIL_LIMIT);
  return { rows: rows.map((row) => ({ date: row.date, reference: row.orderCode ?? '-', party: row.driverName + ' (' + row.driverCode + ')', description: row.description, amount: Math.abs(row.amount) })), total_rows: sum?.count ?? 0, total_amount: Number(sum?.total ?? 0) };
}

/** No transaction predates this; a safe lower bound for "since the beginning" cumulative figures (Neraca). */
export const INCEPTION_DATE = '2020-01-01';

/**
 * The company's real cash lives only in the one SALDO account (driver top-ups in; operating expenses and resigned-driver
 * refunds out) — Klaim TF never touches it, it only passes through separate PASS_THROUGH accounts. See src/modules/finance/accounts.ts.
 */
export type CashFlow = { cash_in: { driver_topup: number; other_income: number }; financing: { capital: number }; cash_out: { operating_expense: number; driver_refund: number; kasbon: number }; opening_cash: number; closing_cash: number; other_movement: number };
export async function cashFlowOf(db: Database, since: string, until: string): Promise<CashFlow> {
  const saldo = await findActiveSaldoAccount(db);
  if (!saldo) return { cash_in: { driver_topup: 0, other_income: 0 }, financing: { capital: 0 }, cash_out: { operating_expense: 0, driver_refund: 0, kasbon: 0 }, opening_cash: 0, closing_cash: 0, other_movement: 0 };
  const rows = await db.select({ direction: accountTransactions.direction, source: accountTransactions.source, total: sql<string>`coalesce(sum(${accountTransactions.amount}), 0)::bigint` })
    .from(accountTransactions).where(and(eq(accountTransactions.accountId, saldo.id), gte(accountTransactions.businessDate, since), lte(accountTransactions.businessDate, until)))
    .groupBy(accountTransactions.direction, accountTransactions.source);
  const sum = (direction: 'IN' | 'OUT', source: string) => rows.filter((r) => r.direction === direction && r.source === source).reduce((s, r) => s + Number(r.total), 0);
  // Pemasukan: modal is financing, bunga bank and pendapatan lain are operating cash in. Voids are netted off by the reversal rows; the split by kind comes from the incomes table.
  const other = await otherIncomeOf(db, since, until);
  const cashIn = { driver_topup: sum('IN', 'DRIVER_DEPOSIT'), other_income: other.income };
  const cashOut = { operating_expense: sum('OUT', 'OPERATING_EXPENSE') - sum('IN', 'OPERATING_EXPENSE_REVERSAL'), driver_refund: sum('OUT', 'DRIVER_REFUND'),
    // Kasbon paid out less what staff repaid through payroll (drivers repay from their saldo, not through the account).
    kasbon: sum('OUT', 'STAFF_KASBON') + sum('OUT', 'DRIVER_KASBON') - sum('IN', 'STAFF_KASBON') };
  // Kas awal = saldo awal rekening + semua mutasi sebelum periode; kas akhir = kas awal + mutasi dalam periode. Selisih terhadap arus kas yang dijelaskan
  // (koreksi manual, pembatalan lintas bulan, dll.) ditampilkan sebagai "other_movement" supaya laporan selalu cocok dengan mutasi rekening.
  const [before] = await db.select({ movement: movementExpr }).from(accountTransactions).where(and(eq(accountTransactions.accountId, saldo.id), lt(accountTransactions.businessDate, since)));
  const [account] = await db.select({ opening: companyAccounts.openingBalance }).from(companyAccounts).where(eq(companyAccounts.id, saldo.id));
  const opening = (account?.opening ?? 0) + Number(before?.movement ?? 0);
  const [within] = await db.select({ movement: movementExpr }).from(accountTransactions).where(and(eq(accountTransactions.accountId, saldo.id), gte(accountTransactions.businessDate, since), lte(accountTransactions.businessDate, until)));
  const closing = opening + Number(within?.movement ?? 0);
  const explained = cashIn.driver_topup + cashIn.other_income + other.capital - cashOut.operating_expense - cashOut.driver_refund - cashOut.kasbon;
  return { cash_in: cashIn, financing: { capital: other.capital }, cash_out: cashOut, opening_cash: opening, closing_cash: closing, other_movement: closing - opening - explained };
}

const movementExpr = sql<string>`coalesce(sum(case when ${accountTransactions.direction} = 'IN' then ${accountTransactions.amount} else -${accountTransactions.amount} end), 0)::bigint`;

/** Running ledger balance of any one company account — opening balance plus every posted movement. Used both for
 * the SALDO account (company cash) and, since 12 Okt 2026, as the "computed" side of a Saldo crosscheck against the
 * real bank balance (see src/modules/finance/reconciliation.ts). */
export async function accountBalanceAsOf(db: Database | Transaction, accountId: string): Promise<number> {
  const [row] = await db.select({ opening: companyAccounts.openingBalance, movement: movementExpr })
    .from(companyAccounts).leftJoin(accountTransactions, eq(accountTransactions.accountId, companyAccounts.id)).where(eq(companyAccounts.id, accountId)).groupBy(companyAccounts.id);
  return (row?.opening ?? 0) + Number(row?.movement ?? 0);
}

/** Saldo catatan satu rekening pada akhir tanggal tertentu (saldo awal + mutasi bertanggal sampai tanggal itu), untuk pencocokan dengan mutasi bank pada tanggal potong yang sama. */
export async function accountBalanceOnDate(db: Database | Transaction, accountId: string, date: string): Promise<number> {
  const [account] = await db.select({ opening: companyAccounts.openingBalance }).from(companyAccounts).where(eq(companyAccounts.id, accountId));
  const [row] = await db.select({ movement: movementExpr }).from(accountTransactions).where(and(eq(accountTransactions.accountId, accountId), lte(accountTransactions.businessDate, date)));
  return (account?.opening ?? 0) + Number(row?.movement ?? 0);
}

export async function cashBalanceAsOf(db: Database): Promise<number> {
  const saldo = await findActiveSaldoAccount(db);
  if (!saldo) return 0;
  return accountBalanceAsOf(db, saldo.id);
}

export async function passThroughBalances(db: Database): Promise<{ name: string; balance: number }[]> {
  const rows = await db.select({ id: companyAccounts.id, name: companyAccounts.name, opening: companyAccounts.openingBalance, movement: movementExpr })
    .from(companyAccounts).leftJoin(accountTransactions, eq(accountTransactions.accountId, companyAccounts.id)).where(and(eq(companyAccounts.type, 'PASS_THROUGH'), isNull(companyAccounts.deletedAt)))
    .groupBy(companyAccounts.id);
  return rows.map((row) => ({ name: row.name, balance: row.opening + Number(row.movement) }));
}

export async function monthlySeries(db: Database, months: number): Promise<(NetIncome & { year: number; month: number })[]> {
  // Bulan berjalan menurut tanggal WIB, bukan zona waktu server (audit keuangan 13 Des 2026).
  const today = businessDate();
  const nowYear = Number(today.slice(0, 4));
  const nowMonth = Number(today.slice(5, 7));
  const series: (NetIncome & { year: number; month: number })[] = [];
  for (let i = months - 1; i >= 0; i -= 1) {
    const d = new Date(Date.UTC(nowYear, nowMonth - 1 - i, 1));
    const year = d.getUTCFullYear();
    const month = d.getUTCMonth() + 1;
    const since = year + '-' + String(month).padStart(2, '0') + '-01';
    const until = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
    series.push({ year, month, ...(await netIncomeOf(db, since, until)) });
  }
  return series;
}

export type CompanyProfile = { name: string; npwp: string | null };
const PROFILE_KEY = 'company_tax_profile';
const DEFAULT_PROFILE: CompanyProfile = { name: 'Cak Ed Indonesia', npwp: null };

export async function loadCompanyProfile(db: Database): Promise<CompanyProfile> {
  const [row] = await db.select().from(appSettings).where(eq(appSettings.key, PROFILE_KEY));
  return row ? { ...DEFAULT_PROFILE, ...(row.value as Partial<CompanyProfile>) } : DEFAULT_PROFILE;
}
export async function saveCompanyProfile(db: Database, value: CompanyProfile, actorId: string): Promise<void> {
  await db.insert(appSettings).values({ key: PROFILE_KEY, value, updatedBy: actorId }).onConflictDoUpdate({ target: appSettings.key, set: { value, updatedBy: actorId, updatedAt: new Date() } });
}

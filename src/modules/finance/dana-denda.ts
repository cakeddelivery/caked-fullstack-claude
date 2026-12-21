import { and, desc, eq, gte, isNull, lte, sql } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { driverBalanceEntries, operatingExpenses } from '../../db/schema.js';
import { businessDate } from '../../shared/time.js';
import { sumDriverEntries } from '../reports/accounting.js';
import { booksStartDate } from './books-start.js';

/**
 * Dana Denda (Cak Ed, 21 Des 2026, audit alokasi dana): denda adalah pendapatan perusahaan yang DINIATKAN untuk Santunan Driver.
 * Pendapatan tetap tercatat di Laba Rugi dan pajak; Dana Denda hanya sub-buku pelacak: Masuk = semua denda (target harian, bolos,
 * denda manual, dikurangi denda yang dibebaskan lewat Izin), Keluar = Pengeluaran bersumber dana Denda (kategori Santunan Driver).
 * Peta Uang menyisihkan saldonya supaya tidak terhitung Uang Bebas. Dihitung sejak awal pembukuan (1 Jan 2027 setelah reset), atau sejak masa uji coba bila belum diatur.
 */
export const DANA_DENDA_FUND = 'DANA_DENDA';
export const DEFAULT_DANA_DENDA_FROM = '2026-11-01';
const PENALTY_TYPES = ['DAILY_PENALTY', 'WEEKLY_ABSENCE_PENALTY'] as const;

/** Denda manual (ADJUSTMENT `penalty`) menambah, denda yang dibebaskan/ditagih ulang lewat Izin (`leave_id` + charge penalty/absence) mengurangi/menambah: nilainya bertanda, saldo driver dikredit = pendapatan berkurang. */
async function penaltyAdjustmentOf(db: Database, since: string, until: string): Promise<number> {
  const [row] = await db.select({ total: sql<string>`coalesce(sum(${driverBalanceEntries.amount}), 0)::bigint` }).from(driverBalanceEntries)
    .where(and(eq(driverBalanceEntries.entryType, 'ADJUSTMENT'),
      sql`(${driverBalanceEntries.metadata} ? 'penalty' or (${driverBalanceEntries.metadata} ? 'leave_id' and ${driverBalanceEntries.metadata}->>'charge' in ('penalty', 'absence')))`,
      gte(driverBalanceEntries.businessDate, since), lte(driverBalanceEntries.businessDate, until)));
  return Number(row?.total ?? 0);
}

export async function danaDendaIncomeOf(db: Database, since: string, until: string): Promise<number> {
  if (since > until) return 0;
  return (await sumDriverEntries(db, PENALTY_TYPES, since, until)) - (await penaltyAdjustmentOf(db, since, until));
}

export async function danaDendaSpentOf(db: Database, since: string, until: string): Promise<number> {
  if (since > until) return 0;
  const [row] = await db.select({ total: sql<string>`coalesce(sum(${operatingExpenses.amount}), 0)::bigint` }).from(operatingExpenses)
    .where(and(eq(operatingExpenses.fundSource, DANA_DENDA_FUND), isNull(operatingExpenses.deletedAt), isNull(operatingExpenses.voidedAt), gte(operatingExpenses.expenseDate, since), lte(operatingExpenses.expenseDate, until)));
  return Number(row?.total ?? 0);
}

export async function danaDendaOf(db: Database) {
  const today = businessDate();
  const since = (await booksStartDate(db)) ?? DEFAULT_DANA_DENDA_FROM;
  const monthStart = today.slice(0, 7) + '-01';
  const monthFrom = monthStart > since ? monthStart : since;
  const [income, spent, incomeMonth, spentMonth] = await Promise.all([danaDendaIncomeOf(db, since, today), danaDendaSpentOf(db, since, today), danaDendaIncomeOf(db, monthFrom, today), danaDendaSpentOf(db, monthFrom, today)]);
  const recent = await db.select({ id: operatingExpenses.id, category: operatingExpenses.category, amount: operatingExpenses.amount, expenseDate: operatingExpenses.expenseDate, description: operatingExpenses.description })
    .from(operatingExpenses).where(and(eq(operatingExpenses.fundSource, DANA_DENDA_FUND), isNull(operatingExpenses.deletedAt), isNull(operatingExpenses.voidedAt), gte(operatingExpenses.expenseDate, since)))
    .orderBy(desc(operatingExpenses.expenseDate), desc(operatingExpenses.createdAt)).limit(10);
  return {
    since, income, spent, balance: income - spent, income_month: incomeMonth, spent_month: spentMonth,
    recent: recent.map((row) => ({ id: row.id, category: row.category, amount: row.amount, expense_date: row.expenseDate, description: row.description })),
  };
}

import { and, eq, gte, isNull, lt, lte, sql } from 'drizzle-orm';
import type { Database, Transaction } from '../../db/client.js';
import { accountTransactions, appSettings, companyAccounts, driverBalanceEntries, operatingExpenses, orders } from '../../db/schema.js';
import { findActiveSaldoAccount } from '../finance/accounts.js';
import { dayRange } from '../finance/daily-close.js';

/** The company's actual earned revenue — what it keeps from a driver's balance, not the delivery fee the driver
 * mostly keeps. Confirmed from src/modules/orders/service.ts: ORDER_COMMISSION debits the driver, and
 * src/modules/finance/daily-close.ts posts DAILY_DUES/DAILY_PENALTY the same way; src/modules/finance/weekly-attendance.ts
 * posts WEEKLY_ABSENCE_PENALTY (Denda Bolos) the same way too. DAILY_BPJSTK is excluded on purpose: it is money
 * collected from the driver to remit to BPJS, a pass-through liability, not company income. */
const REVENUE_ENTRY_TYPES = ['ORDER_COMMISSION', 'DAILY_DUES', 'DAILY_PENALTY', 'WEEKLY_ABSENCE_PENALTY'] as const;

async function sumEntryMagnitude(db: Database, types: readonly string[], since: string, until: string): Promise<number> {
  // ::bigint, not ::int — a cumulative sum across a business's whole history can exceed the 32-bit range long
  // before any single amount does (Postgres then raises "integer out of range" instead of returning a number).
  const [row] = await db.select({ total: sql<string>`coalesce(sum(abs(${driverBalanceEntries.amount})), 0)::bigint` }).from(driverBalanceEntries)
    .where(and(sql`${driverBalanceEntries.entryType} in ${types}`, gte(driverBalanceEntries.businessDate, since), lte(driverBalanceEntries.businessDate, until)));
  return Number(row?.total ?? 0);
}

export async function revenueOf(db: Database, since: string, until: string): Promise<number> {
  return sumEntryMagnitude(db, REVENUE_ENTRY_TYPES, since, until);
}
export async function rewardExpenseOf(db: Database, since: string, until: string): Promise<number> {
  // Collector fees (poin 23) are likewise company money credited to a driver, so they sit with rewards as an expense.
  return sumEntryMagnitude(db, ['DAILY_REWARD', 'COLLECTOR_FEE'], since, until);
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
export async function operatingExpenseOf(db: Database, since: string, until: string): Promise<{ total: number; by_category: { category: string; amount: number }[] }> {
  const raw = await db.select({ category: operatingExpenses.category, amount: sql<string>`coalesce(sum(${operatingExpenses.amount}), 0)::bigint` }).from(operatingExpenses)
    .where(and(sql`${operatingExpenses.deletedAt} is null and ${operatingExpenses.voidedAt} is null`, gte(operatingExpenses.expenseDate, since), lte(operatingExpenses.expenseDate, until))).groupBy(operatingExpenses.category);
  const rows = raw.map((row) => ({ category: row.category, amount: Number(row.amount) }));
  return { total: rows.reduce((sum, row) => sum + row.amount, 0), by_category: rows };
}

/** `revenue` is Driver-side income (commission, dues, penalties); `merchant_revenue` is the Marketplace admin fee —
 * kept as two fields rather than folded into one so a reader can still see where the money came from, but `net`
 * already counts both (Owner, 12 Okt 2026: Laba Rugi must reflect the whole company, not just Driver operations). */
export type NetIncome = { revenue: number; merchant_revenue: number; reward_expense: number; operating_expense: number; net: number };
export async function netIncomeOf(db: Database, since: string, until: string): Promise<NetIncome> {
  const [revenue, merchantRevenue, rewardExpense, opex] = await Promise.all([revenueOf(db, since, until), merchantRevenueOf(db, since, until), rewardExpenseOf(db, since, until), operatingExpenseOf(db, since, until)]);
  return { revenue, merchant_revenue: merchantRevenue, reward_expense: rewardExpense, operating_expense: opex.total, net: revenue + merchantRevenue - rewardExpense - opex.total };
}

/** No transaction predates this; a safe lower bound for "since the beginning" cumulative figures (Neraca). */
export const INCEPTION_DATE = '2020-01-01';

/**
 * The company's real cash lives only in the one SALDO account (driver top-ups in; operating expenses and resigned-driver
 * refunds out) — Klaim TF never touches it, it only passes through separate PASS_THROUGH accounts. See src/modules/finance/accounts.ts.
 */
export async function cashFlowOf(db: Database, since: string, until: string): Promise<{ cash_in: { driver_topup: number }; cash_out: { operating_expense: number; driver_refund: number } }> {
  const saldo = await findActiveSaldoAccount(db);
  if (!saldo) return { cash_in: { driver_topup: 0 }, cash_out: { operating_expense: 0, driver_refund: 0 } };
  const rows = await db.select({ direction: accountTransactions.direction, source: accountTransactions.source, total: sql<string>`coalesce(sum(${accountTransactions.amount}), 0)::bigint` })
    .from(accountTransactions).where(and(eq(accountTransactions.accountId, saldo.id), gte(accountTransactions.businessDate, since), lte(accountTransactions.businessDate, until)))
    .groupBy(accountTransactions.direction, accountTransactions.source);
  const sum = (direction: 'IN' | 'OUT', source: string) => rows.filter((r) => r.direction === direction && r.source === source).reduce((s, r) => s + Number(r.total), 0);
  return { cash_in: { driver_topup: sum('IN', 'DRIVER_DEPOSIT') }, cash_out: { operating_expense: sum('OUT', 'OPERATING_EXPENSE') - sum('IN', 'OPERATING_EXPENSE_REVERSAL'), driver_refund: sum('OUT', 'DRIVER_REFUND') } };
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
  const now = new Date();
  const series: (NetIncome & { year: number; month: number })[] = [];
  for (let i = months - 1; i >= 0; i -= 1) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const year = d.getFullYear();
    const month = d.getMonth() + 1;
    const since = year + '-' + String(month).padStart(2, '0') + '-01';
    const until = new Date(year, month, 0).toISOString().slice(0, 10);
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

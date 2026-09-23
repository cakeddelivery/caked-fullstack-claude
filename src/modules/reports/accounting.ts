import { and, eq, gte, lte, sql } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { appSettings, driverBalanceEntries, operatingExpenses } from '../../db/schema.js';

/** The company's actual earned revenue — what it keeps from a driver's balance, not the delivery fee the driver
 * mostly keeps. Confirmed from src/modules/orders/service.ts: ORDER_COMMISSION debits the driver, and
 * src/modules/finance/daily-close.ts posts DAILY_DUES/DAILY_PENALTY the same way. DAILY_BPJSTK is excluded on
 * purpose: it is money collected from the driver to remit to BPJS, a pass-through liability, not company income. */
const REVENUE_ENTRY_TYPES = ['ORDER_COMMISSION', 'DAILY_DUES', 'DAILY_PENALTY'] as const;

async function sumEntryMagnitude(db: Database, types: readonly string[], since: string, until: string): Promise<number> {
  const [row] = await db.select({ total: sql<number>`coalesce(sum(abs(${driverBalanceEntries.amount})), 0)::int` }).from(driverBalanceEntries)
    .where(and(sql`${driverBalanceEntries.entryType} in ${types}`, gte(driverBalanceEntries.businessDate, since), lte(driverBalanceEntries.businessDate, until)));
  return row?.total ?? 0;
}

export async function revenueOf(db: Database, since: string, until: string): Promise<number> {
  return sumEntryMagnitude(db, REVENUE_ENTRY_TYPES, since, until);
}
export async function rewardExpenseOf(db: Database, since: string, until: string): Promise<number> {
  return sumEntryMagnitude(db, ['DAILY_REWARD'], since, until);
}
export async function operatingExpenseOf(db: Database, since: string, until: string): Promise<{ total: number; by_category: { category: string; amount: number }[] }> {
  const rows = await db.select({ category: operatingExpenses.category, amount: sql<number>`coalesce(sum(${operatingExpenses.amount}), 0)::int` }).from(operatingExpenses)
    .where(and(sql`${operatingExpenses.deletedAt} is null`, gte(operatingExpenses.expenseDate, since), lte(operatingExpenses.expenseDate, until))).groupBy(operatingExpenses.category);
  return { total: rows.reduce((sum, row) => sum + row.amount, 0), by_category: rows };
}

export type NetIncome = { revenue: number; reward_expense: number; operating_expense: number; net: number };
export async function netIncomeOf(db: Database, since: string, until: string): Promise<NetIncome> {
  const [revenue, rewardExpense, opex] = await Promise.all([revenueOf(db, since, until), rewardExpenseOf(db, since, until), operatingExpenseOf(db, since, until)]);
  return { revenue, reward_expense: rewardExpense, operating_expense: opex.total, net: revenue - rewardExpense - opex.total };
}

/** No transaction predates this; a safe lower bound for "since the beginning" cumulative figures (Neraca). */
export const INCEPTION_DATE = '2020-01-01';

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

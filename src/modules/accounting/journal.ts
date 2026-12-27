import { and, eq, gte, isNotNull, isNull, lt, lte, sql } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { accountTransactions, companyAccounts, driverBalanceEntries, operatingExpenses, orders, otherIncomes } from '../../db/schema.js';
import { businessDate } from '../../shared/time.js';
import { openingDateOf } from '../finance/accounts.js';
import { unpaidSalaryOf } from '../reports/salary-accrual.js';
import { taxAccrualOf, TAX_ACCRUAL_FROM } from '../reports/accounting.js';
import { COA, expenseAccountFor, type AccountCode, type AccountType } from './coa.js';

/**
 * Jurnal Umum (audit A3, PR 4; Owner 12 Nov 2026). Every money event the app already records is turned into a
 * debit-credit entry here, from the source tables themselves, so the journal can never drift from them and every
 * entry balances by construction. Driver ledger rows are grouped per day and type (one line per day, not per order).
 *
 * Where the journal and the existing reports differ on purpose:
 * - Saldo awal rekening is Modal (3-1000), not unexplained cash (audit A1).
 * - Potongan BPJS driver is Utang BPJS Driver (2-1400); a "Setoran BPJS Driver" expense pays that debt, it is not a cost (audit B2).
 * - Koreksi Manual rekening without a type and driver ADJUSTMENT without a type land in 9-xxxx so they stay visible (audit B1).
 * - A voided Pengeluaran/Pemasukan is reversed on the day it was voided; the original entry stays (normal bookkeeping).
 */
export type JournalLine = { account: AccountCode; debit: number; credit: number };
export type JournalEntry = { date: string; source: string; description: string; lines: JournalLine[] };

const DRIVER_COUNTER: Record<string, AccountCode> = {
  DEPOSIT: '1-1100', BALANCE_REFUND: '1-1100',
  ORDER_COMMISSION: '4-1000', DAILY_DUES: '4-1100', DAILY_PENALTY: '4-1300', WEEKLY_ABSENCE_PENALTY: '4-1300',
  DAILY_BPJSTK: '2-1400', DAILY_REWARD: '6-1400', MONTHLY_REWARD: '6-1400', COLLECTOR_FEE: '6-1500', PROMO_REIMBURSEMENT: '6-1900', KASBON_PAYMENT: '1-1600',
  CASH_ADMIN_FEE: '4-1500',
};
const DRIVER_LABEL: Record<string, string> = {
  DEPOSIT: 'Top-up driver disetujui', BALANCE_REFUND: 'Refund saldo driver', ORDER_COMMISSION: 'Komisi order', DAILY_DUES: 'Iuran harian driver',
  DAILY_PENALTY: 'Denda target harian', WEEKLY_ABSENCE_PENALTY: 'Denda bolos', DAILY_BPJSTK: 'Potongan BPJS driver', DAILY_REWARD: 'Reward driver', MONTHLY_REWARD: 'Hadiah bulanan driver',
  COLLECTOR_FEE: 'Fee collector data', PROMO_REIMBURSEMENT: 'Ganti potongan ongkir ke driver', KASBON_PAYMENT: 'Cicilan kasbon driver', CASH_ADMIN_FEE: 'Biaya Admin Tarik/Setor', PROMO_ADJ: 'Koreksi ganti potongan ongkir', COMMISSION_ADJ: 'Koreksi komisi order selesai', LEAVE_DUES: 'Izin: iuran harian dibebaskan/ditagih ulang', LEAVE_PENALTY: 'Izin: denda target dibebaskan/ditagih ulang', LEAVE_ABSENCE: 'Izin: denda bolos dibebaskan/ditagih ulang', LEAVE_BPJSTK: 'Izin: potongan BPJS driver dibebaskan/ditagih ulang', PENALTY: 'Denda manual driver', BONUS: 'Bonus / kompensasi driver', SALAH_CATAT: 'Penyesuaian salah catat saldo driver', CORRECTION: 'Koreksi potongan dikembalikan ke driver', WRITEOFF: 'Tunggakan driver dihapus (tidak ada kabar)', ADJUSTMENT: 'Penyesuaian saldo driver (belum berjenis)',
};
const INCOME_ACCOUNT: Record<string, AccountCode> = { MODAL: '3-1000', BUNGA_BANK: '7-1100', LAIN: '7-1900', IKLAN_BANNER: '4-1400' };
const INCOME_LABEL: Record<string, string> = { MODAL: 'Setoran modal', BUNGA_BANK: 'Bunga bank', LAIN: 'Pendapatan lain', IKLAN_BANNER: 'Iklan banner' };

const cashOf = (type: string): AccountCode => (type === 'PASS_THROUGH' ? '1-1200' : '1-1100');
/** One debit and one credit of the same amount; a negative amount swaps the sides. */
const pair = (debit: AccountCode, credit: AccountCode, amount: number): JournalLine[] =>
  amount >= 0 ? [{ account: debit, debit: amount, credit: 0 }, { account: credit, debit: 0, credit: amount }] : pair(credit, debit, -amount);

const inRange = (date: string, since: string | null, until: string) => (since === null || date >= since) && date <= until;

/** All journal entries dated in [since, until]; `since` null means from the very beginning. */
export async function journalEntries(db: Database, since: string | null, until: string): Promise<JournalEntry[]> {
  const entries: JournalEntry[] = [];
  const push = (date: string, source: string, description: string, lines: JournalLine[]) => {
    if (inRange(date, since, until) && lines.some((line) => line.debit || line.credit)) entries.push({ date, source, description, lines });
  };
  const dateFloor = since ?? '0000-01-01';

  // Saldo awal tiap rekening = modal disetor (Cak Ed, 11 Nov 2026: Rp4.011.060 adalah saldo awal rekening CV).
  const accounts = await db.select({ id: companyAccounts.id, name: companyAccounts.name, type: companyAccounts.type, opening: companyAccounts.openingBalance, openingDate: companyAccounts.openingDate, createdAt: companyAccounts.createdAt }).from(companyAccounts).where(isNull(companyAccounts.deletedAt));
  for (const account of accounts) {
    if (account.opening) push(openingDateOf(account), 'SALDO_AWAL', 'Saldo awal rekening ' + account.name, pair(cashOf(account.type), '3-1000', account.opening));
  }

  // Driver ledger, grouped per day and type. ADJUSTMENT is split by its tag: correction, write-off, or untyped.
  const tag = sql<string>`case when ${driverBalanceEntries.entryType} <> 'ADJUSTMENT' then ${driverBalanceEntries.entryType} when ${driverBalanceEntries.metadata} ? 'commission_before' then 'COMMISSION_ADJ' when ${driverBalanceEntries.metadata} ? 'promo_before' then 'PROMO_ADJ' when ${driverBalanceEntries.metadata} ? 'leave_id' and ${driverBalanceEntries.metadata}->>'charge' in ('dues', 'penalty', 'absence', 'bpjstk') then 'LEAVE_' || upper(${driverBalanceEntries.metadata}->>'charge') when ${driverBalanceEntries.metadata} ? 'correction' then 'CORRECTION' when ${driverBalanceEntries.metadata} ? 'writeoff' then 'WRITEOFF' when ${driverBalanceEntries.metadata} ? 'penalty' then 'PENALTY' when ${driverBalanceEntries.metadata} ? 'bonus' then 'BONUS' when ${driverBalanceEntries.metadata}->>'kind' = 'SALAH_CATAT' then 'SALAH_CATAT' else 'ADJUSTMENT' end`;
  const driverRows = await db.select({ date: driverBalanceEntries.businessDate, tag, amount: sql<string>`sum(${driverBalanceEntries.amount})::bigint`, count: sql<number>`count(*)::int` })
    .from(driverBalanceEntries).where(and(gte(driverBalanceEntries.businessDate, dateFloor), lte(driverBalanceEntries.businessDate, until))).groupBy(driverBalanceEntries.businessDate, tag);
  for (const row of driverRows) {
    const amount = Number(row.amount);
    if (!amount) continue;
    const counter: AccountCode = row.tag === 'COMMISSION_ADJ' ? '4-1000' : row.tag === 'PROMO_ADJ' ? '6-1900' : row.tag === 'LEAVE_DUES' ? '4-1100' : row.tag === 'LEAVE_PENALTY' || row.tag === 'LEAVE_ABSENCE' ? '4-1300' : row.tag === 'LEAVE_BPJSTK' ? '2-1400' : row.tag === 'CORRECTION' ? '4-1900' : row.tag === 'WRITEOFF' ? '6-1600' : row.tag === 'PENALTY' ? '4-1300' : row.tag === 'BONUS' ? '6-1700' : DRIVER_COUNTER[row.tag] ?? '9-1000';
    // Positive amount = the company owes the driver more (credit 2-1100); negative = the driver's saldo pays something.
    push(row.date, 'SALDO_DRIVER', (DRIVER_LABEL[row.tag] ?? row.tag) + ' (' + row.count + ' transaksi)', pair(counter, '2-1100', amount));
  }

  // Bank movements that no other table explains: Klaim TF, koreksi manual, opening entries. Top-ups, refunds, expenses
  // and incomes are journalled from their own tables above/below, so their account rows are skipped here.
  const bankRows = await db.select({ date: accountTransactions.businessDate, source: accountTransactions.source, kind: accountTransactions.kind, direction: accountTransactions.direction, type: companyAccounts.type, amount: sql<string>`sum(${accountTransactions.amount})::bigint`, count: sql<number>`count(*)::int` })
    .from(accountTransactions).innerJoin(companyAccounts, eq(companyAccounts.id, accountTransactions.accountId))
    .where(and(gte(accountTransactions.businessDate, dateFloor), lte(accountTransactions.businessDate, until), sql`${accountTransactions.source} in ('CLAIM_RECEIVED', 'CLAIM_PAYOUT', 'MANUAL', 'OPENING_BALANCE', 'STAFF_KASBON', 'DRIVER_KASBON')`))
    .groupBy(accountTransactions.businessDate, accountTransactions.source, accountTransactions.kind, accountTransactions.direction, companyAccounts.type);
  for (const row of bankRows) {
    const signed = row.direction === 'IN' ? Number(row.amount) : -Number(row.amount);
    const counter: AccountCode = row.source === 'MANUAL' ? (row.kind === 'PRIVE' ? '3-3000' : '9-1100') : row.source === 'OPENING_BALANCE' ? '3-1000' : row.source === 'STAFF_KASBON' ? '1-1500' : row.source === 'DRIVER_KASBON' ? '1-1600' : '2-1200';
    const label = row.source === 'MANUAL' ? (row.kind === 'PRIVE' ? 'Prive (ambil pribadi Owner)' : row.kind === 'SELISIH' ? 'Koreksi selisih / salah catat rekening' : 'Koreksi manual rekening (belum berjenis)') : row.source === 'OPENING_BALANCE' ? 'Saldo awal' : row.source === 'CLAIM_RECEIVED' ? 'Transfer pelanggan untuk klaim TF' : row.source === 'STAFF_KASBON' ? (row.direction === 'OUT' ? 'Kasbon karyawan' : 'Pelunasan kasbon karyawan') : row.source === 'DRIVER_KASBON' ? 'Kasbon driver dicairkan' : 'Klaim TF dibayar ke driver';
    push(row.date, 'REKENING', label + ' (' + row.count + ' transaksi)', pair(cashOf(row.type), counter, signed));
  }

  // Pengeluaran. Salary booked to its work month (#174) goes through Utang Gaji until the payment day.
  const today = businessDate();
  const expenses = await db.select().from(operatingExpenses).where(and(isNull(operatingExpenses.deletedAt), lte(operatingExpenses.expenseDate, until)));
  for (const row of expenses) {
    const account = expenseAccountFor(row.category);
    const label = row.category + (row.description ? ': ' + row.description : '');
    const workDate = row.accrualDate ? (row.accrualDate < today ? row.accrualDate : today) : row.expenseDate;
    if (workDate !== row.expenseDate) {
      push(workDate, 'PENGELUARAN', label + ' (dicatat di bulan kerja)', pair(account, '2-1500', row.amount));
      push(row.expenseDate, 'PENGELUARAN', label + ' (dibayar)', pair('2-1500', '1-1100', row.amount));
    } else {
      push(row.expenseDate, 'PENGELUARAN', label, pair(account, '1-1100', row.amount));
    }
    if (row.voidedAt) push(businessDate(row.voidedAt), 'PENGELUARAN', 'Pembatalan: ' + label, pair('1-1100', account, row.amount));
  }
  // Gaji yang sudah jadi beban bulan kerjanya tetapi belum dibayar (#174).
  for (const item of await unpaidSalaryOf(db, today)) push(item.date, 'GAJI_BELUM_DIBAYAR', 'Gaji belum dibayar: ' + item.party + ' (' + item.description + ')', pair('6-1100', '2-1500', item.amount));

  // Beban Pajak PPh Final per bulan (Owner, 13 Nov 2026); setoran pajak (Pengeluaran kategori Pajak) melunasi Utang Pajak.
  for (const row of await taxAccrualOf(db, TAX_ACCRUAL_FROM, today)) push(row.date, 'PAJAK', (row.scheme === 'FINAL' ? 'Beban PPh Final 0,5% ' : 'Beban PPh Badan (estimasi) ') + row.month + ' (peredaran Rp' + row.turnover.toLocaleString('id-ID') + ')', pair('6-9200', '2-1700', row.amount));

  // Pemasukan (modal, bunga, lain-lain, iklan banner).
  const incomes = await db.select().from(otherIncomes).where(and(isNull(otherIncomes.deletedAt), lte(otherIncomes.incomeDate, until)));
  for (const row of incomes) {
    const account = INCOME_ACCOUNT[row.kind] ?? '7-1900';
    const label = (INCOME_LABEL[row.kind] ?? row.kind) + (row.description ? ': ' + row.description : '');
    push(row.incomeDate, 'PEMASUKAN', label, pair('1-1100', account, row.amount));
    if (row.voidedAt) push(businessDate(row.voidedAt), 'PEMASUKAN', 'Pembatalan: ' + label, pair(account, '1-1100', row.amount));
  }

  // Biaya admin Merchant per order selesai: pendapatan, ditagih ke Merchant.
  const completedDay = sql<string>`to_char(${orders.completedAt} at time zone 'Asia/Jakarta', 'YYYY-MM-DD')`;
  const fees = await db.select({ date: completedDay, amount: sql<string>`sum(${orders.merchantFeeAmount})::bigint`, count: sql<number>`count(*)::int` }).from(orders)
    .where(and(eq(orders.status, 'COMPLETED'), isNotNull(orders.merchantBranchId), isNotNull(orders.completedAt), gte(orders.completedAt, new Date(dateFloor === '0000-01-01' ? '2000-01-01T00:00:00+07:00' : dateFloor + 'T00:00:00+07:00')), lt(orders.completedAt, new Date(new Date(until + 'T00:00:00+07:00').getTime() + 86_400_000))))
    .groupBy(completedDay);
  for (const row of fees) if (Number(row.amount)) push(row.date, 'MERCHANT', 'Biaya admin Merchant (' + row.count + ' order)', pair('1-1400', '4-1200', Number(row.amount)));

  return entries.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.source.localeCompare(b.source)));
}

export type LedgerRow = { code: AccountCode; name: string; type: AccountType; opening: number; debit: number; credit: number; closing: number };

/** Normal balance: assets and expenses are debit accounts, the rest credit; `opening`/`closing` are shown on the normal side. */
const normalSign = (type: AccountType) => (type === 'ASSET' || type === 'EXPENSE' ? 1 : -1);

const dayBefore = (date: string) => new Date(new Date(date + 'T12:00:00Z').getTime() - 86_400_000).toISOString().slice(0, 10);

/**
 * Neraca Saldo (trial balance) for [since, until]. Balance-sheet accounts carry their balance from before `since`;
 * income and expense accounts start the period at zero, and what they earned before rolls into Laba Ditahan.
 */
export async function trialBalance(db: Database, since: string, until: string) {
  const [before, during] = await Promise.all([journalEntries(db, null, dayBefore(since)), journalEntries(db, since, until)]);
  const totals = (entries: JournalEntry[]) => {
    const map = new Map<string, { debit: number; credit: number }>();
    for (const entry of entries) for (const line of entry.lines) {
      const current = map.get(line.account) ?? { debit: 0, credit: 0 };
      current.debit += line.debit; current.credit += line.credit;
      map.set(line.account, current);
    }
    return map;
  };
  const opening = totals(before);
  const period = totals(during);
  let retained = 0; // net debit of income/expense accounts before `since` (positive = past loss)
  const rows: LedgerRow[] = COA.map((account) => {
    const open = opening.get(account.code) ?? { debit: 0, credit: 0 };
    const move = period.get(account.code) ?? { debit: 0, credit: 0 };
    const profitAndLoss = account.type === 'INCOME' || account.type === 'EXPENSE';
    if (profitAndLoss) retained += open.debit - open.credit;
    const openingNet = profitAndLoss ? 0 : (open.debit - open.credit) * normalSign(account.type);
    return { code: account.code, name: account.name, type: account.type, opening: openingNet, debit: move.debit, credit: move.credit, closing: openingNet + (move.debit - move.credit) * normalSign(account.type) };
  });
  const debit = rows.reduce((sum, row) => sum + row.debit, 0);
  const credit = rows.reduce((sum, row) => sum + row.credit, 0);
  const income = rows.filter((row) => row.type === 'INCOME').reduce((sum, row) => sum + row.closing, 0);
  const expense = rows.filter((row) => row.type === 'EXPENSE').reduce((sum, row) => sum + row.closing, 0);
  const assets = rows.filter((row) => row.type === 'ASSET').reduce((sum, row) => sum + row.closing, 0);
  const liabilities = rows.filter((row) => row.type === 'LIABILITY').reduce((sum, row) => sum + row.closing, 0);
  const equity = rows.filter((row) => row.type === 'EQUITY').reduce((sum, row) => sum + row.closing, 0);
  const retainedEarnings = -retained; // Laba ditahan dari periode sebelumnya
  const netIncome = income - expense;
  return {
    period: { from: since, to: until },
    accounts: rows,
    totals: { debit, credit, balanced: debit === credit },
    profit_and_loss: { income, expense, net_income: netIncome },
    balance_sheet: { assets, liabilities, equity, retained_earnings: retainedEarnings, current_profit: netIncome, balanced: assets === liabilities + equity + retainedEarnings + netIncome },
  };
}

/** Buku Besar: every journal line of one account in [since, until], with a running balance on the account's normal side. */
export async function generalLedger(db: Database, code: AccountCode, since: string, until: string) {
  const account = COA.find((row) => row.code === code)!;
  const sign = normalSign(account.type);
  const profitAndLoss = account.type === 'INCOME' || account.type === 'EXPENSE';
  let balance = 0;
  if (!profitAndLoss) for (const entry of await journalEntries(db, null, dayBefore(since))) for (const line of entry.lines) if (line.account === code) balance += (line.debit - line.credit) * sign;
  const opening = balance;
  const rows: { date: string; description: string; debit: number; credit: number; balance: number }[] = [];
  for (const entry of await journalEntries(db, since, until)) for (const line of entry.lines) {
    if (line.account !== code) continue;
    balance += (line.debit - line.credit) * sign;
    rows.push({ date: entry.date, description: entry.description, debit: line.debit, credit: line.credit, balance });
  }
  return { account: { code: account.code, name: account.name, type: account.type }, period: { from: since, to: until }, opening, closing: balance, rows };
}

export const isAccountCode = (value: string): value is AccountCode => COA.some((row) => row.code === value);
export const accountsInRange = inRange;

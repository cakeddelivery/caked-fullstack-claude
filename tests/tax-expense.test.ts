import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { appSettings, operatingExpenses, otherIncomes } from '../src/db/schema.js';
import { badanEffectiveRate, operatingExpenseOf, taxAccrualOf, taxExpenseOf, taxPaidOf, TAX_ACCRUAL_FROM, TAX_BADAN_CATEGORY, TAX_EXPENSE_CATEGORY } from '../src/modules/reports/accounting.js';
import { businessDate } from '../src/shared/time.js';
import { authHeader, createActor, prepareDatabase, requireTestDatabase, testConfig } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe.skipIf(!databaseUrl)('Pajak dicatat sebagai beban (Owner, 13 Nov 2026)', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  const db = resources.db;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let owner: { token: string };
  const today = businessDate();
  const probeIncome = 10_000_000;
  let incomeId = '';
  let expenseId = '';

  beforeAll(async () => {
    await prepareDatabase(db);
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3051));
    owner = await createActor(db, 'OWNER', 'Owner Pajak ' + Date.now(), { type: 'GLOBAL' }, { elevated: true });
  });
  afterAll(async () => {
    if (incomeId) await db.delete(otherIncomes).where(eq(otherIncomes.id, incomeId));
    if (expenseId) await db.delete(operatingExpenses).where(eq(operatingExpenses.id, expenseId));
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('books 0,5% of turnover as Beban Pajak in Laba Rugi, and a Setoran Pajak pays Utang Pajak without being a second expense', async () => {
    if (today < TAX_ACCRUAL_FROM) return;
    const taxBefore = await taxExpenseOf(db, TAX_ACCRUAL_FROM, today);
    const [income] = await db.insert(otherIncomes).values({ kind: 'LAIN', amount: probeIncome, incomeDate: today, description: 'uji pajak' }).returning();
    incomeId = income!.id;
    expect(await taxExpenseOf(db, TAX_ACCRUAL_FROM, today) - taxBefore).toBe(50_000);
    const pnl = await operatingExpenseOf(db, TAX_ACCRUAL_FROM, today);
    expect(pnl.by_category.find((row) => row.category === TAX_EXPENSE_CATEGORY)?.amount).toBe(taxBefore + 50_000);

    const paidBefore = await taxPaidOf(db, today);
    const [expense] = await db.insert(operatingExpenses).values({ category: 'Setoran Pajak', amount: 20_000, expenseDate: today, description: 'uji setoran' }).returning();
    expenseId = expense!.id;
    expect(await taxPaidOf(db, today) - paidBefore).toBe(20_000);
    const after = await operatingExpenseOf(db, TAX_ACCRUAL_FROM, today);
    expect(after.total).toBe(pnl.total); // the payment is not an expense
    expect(after.by_category.some((row) => row.category === 'Setoran Pajak')).toBe(false);

    const neraca = (await app.inject({ method: 'GET', url: '/api/v1/admin/reports?type=neraca', headers: authHeader(owner.token) })).json().data as { liabilities: { payable_tax: number } };
    expect(neraca.liabilities.payable_tax).toBe(await taxExpenseOf(db, TAX_ACCRUAL_FROM, today) - await taxPaidOf(db, today));
  });

  it('records a Setoran Pajak with Masa Pajak and NTPN, shows it in that month of the recap, and drops it again when voided', async () => {
    const post = (body: Record<string, unknown>) => app.inject({ method: 'POST', url: '/api/v1/admin/expenses', headers: authHeader(owner.token), payload: { amount: 12_345, expense_date: today, ...body } });
    const year = Number(today.slice(0, 4));
    const month = today.slice(0, 7);
    expect((await post({ category: 'Setoran Pajak' })).statusCode).toBe(400); // Masa Pajak wajib
    expect((await post({ category: 'Setoran Pajak', tax_period: month, tax_ntpn: 'abc!' })).statusCode).toBe(400); // NTPN huruf/angka saja
    expect((await post({ category: 'Sewa', tax_period: month })).statusCode).toBe(400); // hanya untuk Setoran Pajak
    const recap = async () => (await app.inject({ method: 'GET', url: '/api/v1/admin/reports/pajak/rekap?year=' + year, headers: authHeader(owner.token) })).json().data as { months: { month: string; paid: number; due_date: string }[]; settlements: { id: string; ntpn: string | null }[] };
    const before = (await recap()).months.find((row) => row.month === month)!;
    const created = await post({ category: 'Setoran Pajak', tax_period: month, tax_ntpn: 'ABCD1234EFGH5678' });
    expect(created.statusCode).toBe(201);
    const id = created.json().data.id as string;
    const during = await recap();
    expect(during.months.find((row) => row.month === month)!.paid - before.paid).toBe(12_345);
    expect(during.settlements.find((row) => row.id === id)?.ntpn).toBe('ABCD1234EFGH5678');
    expect(before.due_date).toBe(Number(month.slice(5)) === 12 ? (year + 1) + '-01-15' : year + '-' + String(Number(month.slice(5)) + 1).padStart(2, '0') + '-15');
    expect((await app.inject({ method: 'POST', url: '/api/v1/admin/expenses/' + id + '/void', headers: authHeader(owner.token), payload: { reason: 'Bersihkan data tes' } })).statusCode).toBe(200);
    const after = await recap();
    expect(after.months.find((row) => row.month === month)!.paid).toBe(before.paid);
    expect(after.settlements.some((row) => row.id === id)).toBe(false);
  });

  it('computes the Pasal 31E effective rate: 11% up to Rp4,8 miliar, then phased out, 22% above Rp50 miliar', () => {
    expect(badanEffectiveRate(0)).toBeCloseTo(0.11, 10);
    expect(badanEffectiveRate(4_800_000_000)).toBeCloseTo(0.11, 10);
    expect(badanEffectiveRate(9_600_000_000)).toBeCloseTo(0.165, 10);
    expect(badanEffectiveRate(50_000_001_000)).toBeCloseTo(0.22, 10);
  });

  it('switches Beban Pajak to an estimated PPh Badan (cumulative profit x effective rate) in years after the Final facility ends, and back again', async () => {
    if (today < TAX_ACCRUAL_FROM) return;
    const year = Number(today.slice(0, 4));
    const call = (method: 'GET' | 'PUT', url: string, payload?: Record<string, unknown>) => app.inject({ method, url: '/api/v1/admin/reports/' + url, headers: authHeader(owner.token), ...(payload ? { payload } : {}) });
    expect((await call('PUT', 'tax-scheme', { final_until_year: 2019 })).statusCode).toBe(400);
    const startOfYear = year + '-01-01';
    const finalBefore = await taxExpenseOf(db, startOfYear, today);
    try {
      expect((await call('PUT', 'tax-scheme', { final_until_year: year - 1 })).statusCode).toBe(200);
      const rows = await taxAccrualOf(db, startOfYear, today);
      expect(rows.every((row) => row.scheme === 'UMUM')).toBe(true);
      const recap = (await call('GET', 'pajak/rekap?year=' + year)).json().data as { scheme: string; final_until_year: number; estimate: { tax_ytd: number; effective_rate: number; pretax_income: number } | null; totals: { tax_due: number } };
      expect(recap).toMatchObject({ scheme: 'UMUM', final_until_year: year - 1 });
      expect(recap.estimate).not.toBeNull();
      expect(recap.estimate!.effective_rate).toBeGreaterThanOrEqual(0.11);
      expect(recap.estimate!.tax_ytd).toBe(Math.round(Math.max(recap.estimate!.pretax_income, 0) * recap.estimate!.effective_rate));
      expect(recap.totals.tax_due).toBeGreaterThanOrEqual(recap.estimate!.tax_ytd); // accruals never go below zero, so a loss month cannot give tax back
      const opex = await operatingExpenseOf(db, startOfYear, today);
      expect(opex.by_category.some((row) => row.category === TAX_EXPENSE_CATEGORY)).toBe(false);
      expect(opex.by_category.find((row) => row.category === TAX_BADAN_CATEGORY)?.amount ?? 0).toBe(rows.reduce((sum, row) => sum + row.amount, 0));
      const neraca = (await app.inject({ method: 'GET', url: '/api/v1/admin/reports?type=neraca', headers: authHeader(owner.token) })).json().data as { liabilities: { payable_tax: number } };
      expect(neraca.liabilities.payable_tax).toBe(await taxExpenseOf(db, TAX_ACCRUAL_FROM, today) - await taxPaidOf(db, today));
    } finally {
      await db.delete(appSettings).where(eq(appSettings.key, 'tax_scheme'));
    }
    expect(await taxExpenseOf(db, startOfYear, today)).toBe(finalBefore); // back to Final 0,5% when the setting is cleared
  });
});

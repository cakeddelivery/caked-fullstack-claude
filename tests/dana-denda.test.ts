import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { eq, inArray } from 'drizzle-orm';
import { accountTransactions, driverBalanceEntries, operatingExpenses } from '../src/db/schema.js';
import { businessDate } from '../src/shared/time.js';
import { authHeader, createActor, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig } from './helpers.js';

const databaseUrl = requireTestDatabase();
type Fund = { income: number; spent: number; balance: number; income_month: number; spent_month: number; recent: { id: string }[] };

describe.skipIf(!databaseUrl)('Dana Denda dan Santunan Driver (Cak Ed, 21 Des 2026)', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let areaId = '';
  let finance: { token: string; userId: string };
  let ops: { token: string };
  const driverIds: string[] = [];
  const today = businessDate();

  const call = (method: 'GET' | 'POST', url: string, token: string, payload?: unknown) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...authHeader(token), ...idem(), ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
  const fund = async () => (await call('GET', '/admin/accounts/dana-denda', finance.token)).json().data as Fund;

  beforeAll(async () => {
    ({ areaId } = await prepareDatabase(resources.db));
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3351));
    finance = await createActor(resources.db, 'FINANCE_ADMIN', 'Finance Dana Denda', { type: 'GLOBAL' }, { elevated: true });
    ops = await createActor(resources.db, 'OPS_ADMIN', 'Ops Dana Denda');
  });
  afterAll(async () => {
    const db = resources.db;
    const expenseIds = (await db.select({ id: operatingExpenses.id }).from(operatingExpenses).where(eq(operatingExpenses.createdBy, finance.userId))).map((row) => row.id);
    if (expenseIds.length) await db.delete(accountTransactions).where(inArray(accountTransactions.referenceId, expenseIds));
    if (expenseIds.length) await db.delete(operatingExpenses).where(inArray(operatingExpenses.id, expenseIds));
    if (driverIds.length) await db.delete(driverBalanceEntries).where(inArray(driverBalanceEntries.driverId, driverIds));
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('counts every kind of denda as Dana Denda, net of denda released through Izin, and shows it only to Finance', async () => {
    expect((await call('GET', '/admin/accounts/dana-denda', ops.token)).statusCode).toBe(403);
    const driver = await createDriver(resources.db, areaId, { balanceAmount: 0 });
    driverIds.push(driver.driverId);
    const before = await fund();
    const post = (entryType: string, amount: number, metadata: Record<string, unknown>) => resources.db.insert(driverBalanceEntries).values({ driverId: driver.driverId, entryType, amount, balanceAfter: amount, businessDate: today, description: 'Uji Dana Denda', metadata });
    await post('DAILY_PENALTY', -3000, {});
    await post('WEEKLY_ABSENCE_PENALTY', -6000, {});
    await post('ADJUSTMENT', -2000, { penalty: true, reason: 'denda manual' });
    await post('ADJUSTMENT', 3000, { leave_id: '00000000-0000-0000-0000-000000000003', date: today, charge: 'penalty' });
    await post('ADJUSTMENT', 4000, { leave_id: '00000000-0000-0000-0000-000000000003', date: today, charge: 'bpjstk' }); // BPJSTK is not denda
    const after = await fund();
    expect(after.income - before.income).toBe(3000 + 6000 + 2000 - 3000);
    expect(after.balance - before.balance).toBe(8000);
    expect(after.income_month - before.income_month).toBe(8000);
  });

  it('books Santunan Driver on Dana Denda by default, warns when it exceeds the fund, and reverses on void', async () => {
    const before = await fund();
    const check = async (query: string) => (await call('GET', '/admin/expenses/check?' + query, finance.token)).json().data as { over_fund: boolean; over_free_money: boolean; message: string | null };
    const big = before.balance + 5_000_000;
    expect(await check('category=Santunan%20Driver&amount=' + big)).toMatchObject({ over_fund: true, over_free_money: false });
    expect((await check('category=Santunan%20Driver&amount=1000')).over_fund).toBe(before.balance < 1000);

    const created = await call('POST', '/admin/expenses', finance.token, { category: 'Santunan Driver', amount: 1500, expense_date: today, description: 'Santunan uji' });
    expect(created.statusCode).toBe(201);
    expect(created.json().data).toMatchObject({ category: 'Santunan Driver', fund_source: 'DANA_DENDA' });
    const afterSpend = await fund();
    expect(afterSpend.spent - before.spent).toBe(1500);
    expect(afterSpend.balance - before.balance).toBe(-1500);
    expect(afterSpend.recent.map((row) => row.id)).toContain(created.json().data.id);

    const other = await call('POST', '/admin/expenses', finance.token, { category: 'Internet', amount: 1000, expense_date: today });
    expect(other.json().data.fund_source).toBe('UMUM');
    expect((await fund()).spent).toBe(afterSpend.spent); // a general expense never touches Dana Denda

    const voided = await call('POST', '/admin/expenses/' + created.json().data.id + '/void', finance.token, { reason: 'Salah catat uji' });
    expect(voided.statusCode).toBe(200);
    expect((await fund()).balance).toBe(before.balance);
  });

  it('sets the Dana Denda balance aside in Peta Uang and posts Santunan Driver to Beban Santunan Driver', async () => {
    const map = (await call('GET', '/admin/accounts/money-map', finance.token)).json().data as { components: { key: string; amount: number }[]; plotted_total: number; company_free_money: number; reference_balance: number };
    const component = map.components.find((item) => item.key === 'DANA_DENDA')!;
    expect(component.amount).toBe(Math.max((await fund()).balance, 0));
    expect(map.plotted_total).toBe(map.components.reduce((sum, item) => sum + item.amount, 0));
    expect(map.company_free_money).toBe(map.reference_balance - map.plotted_total);

    const created = await call('POST', '/admin/expenses', finance.token, { category: 'Santunan Driver', amount: 700, expense_date: today });
    expect(created.statusCode).toBe(201);
    const trial = (await call('GET', '/admin/accounting/trial-balance?date_from=' + today + '&date_to=' + today, finance.token)).json().data as { accounts: { code: string; debit: number }[]; totals: { balanced: boolean } };
    expect(trial.totals.balanced).toBe(true);
    expect(trial.accounts.find((row) => row.code === '6-1800')!.debit).toBeGreaterThanOrEqual(700);
  });
});

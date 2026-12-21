import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { eq, inArray } from 'drizzle-orm';
import { accountTransactions, driverBalanceEntries, operatingExpenses, otherIncomes } from '../src/db/schema.js';
import { businessDate } from '../src/shared/time.js';
import { authHeader, createActor, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig } from './helpers.js';

const databaseUrl = requireTestDatabase();

type Trial = { accounts: { code: string; debit: number; credit: number; closing: number }[]; totals: { debit: number; credit: number; balanced: boolean } };

describe.skipIf(!databaseUrl)('Jurnal otomatis, Neraca dari jurnal, dan koreksi wajib berjenis (audit PR 1 + PR 4, Owner 12 Nov 2026)', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let areaId = '';
  let finance: { token: string; userId: string };
  const driverIds: string[] = [];
  let ops: { token: string };

  const call = (method: 'GET' | 'POST', url: string, token: string, payload?: unknown) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...authHeader(token), ...idem(), ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
  const today = businessDate();
  const trial = async () => (await call('GET', '/admin/accounting/trial-balance?date_from=' + today + '&date_to=' + today, finance.token)).json().data as Trial;
  const closing = (data: Trial, code: string) => data.accounts.find((row) => row.code === code)!.closing;
  const neraca = async () => (await call('GET', '/admin/reports?type=neraca', finance.token)).json().data;
  const labaRugi = async () => (await call('GET', '/admin/reports?type=laba-rugi&date_from=' + today + '&date_to=' + today, finance.token)).json().data as { components: { key: string; amount: number }[]; operating_expense: number; net: number };
  const component = (data: Awaited<ReturnType<typeof labaRugi>>, key: string) => data.components.find((row) => row.key === key)!.amount;

  beforeAll(async () => {
    ({ areaId } = await prepareDatabase(resources.db));
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3049));
    finance = await createActor(resources.db, 'FINANCE_ADMIN', 'Finance Jurnal', { type: 'GLOBAL' }, { elevated: true });
    ops = await createActor(resources.db, 'OPS_ADMIN', 'Ops Jurnal');
  });
  afterAll(async () => {
    // Report tests in other files assert exact figures for today; remove everything this file booked.
    const db = resources.db;
    const expenseIds = (await db.select({ id: operatingExpenses.id }).from(operatingExpenses).where(eq(operatingExpenses.createdBy, finance.userId))).map((row) => row.id);
    const incomeIds = (await db.select({ id: otherIncomes.id }).from(otherIncomes).where(eq(otherIncomes.createdBy, finance.userId))).map((row) => row.id);
    if (expenseIds.length + incomeIds.length) await db.delete(accountTransactions).where(inArray(accountTransactions.referenceId, [...expenseIds, ...incomeIds]));
    await db.delete(accountTransactions).where(eq(accountTransactions.createdBy, finance.userId));
    if (expenseIds.length) await db.delete(operatingExpenses).where(inArray(operatingExpenses.id, expenseIds));
    if (incomeIds.length) await db.delete(otherIncomes).where(inArray(otherIncomes.id, incomeIds));
    if (driverIds.length) await db.delete(driverBalanceEntries).where(inArray(driverBalanceEntries.driverId, driverIds));
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('lists the chart of accounts and the locked expense categories, Finance only', async () => {
    expect((await call('GET', '/admin/accounting/accounts', ops.token)).statusCode).toBe(403);
    const data = (await call('GET', '/admin/accounting/accounts', finance.token)).json().data;
    expect(data.accounts.map((row: { code: string }) => row.code)).toEqual(expect.arrayContaining(['1-1100', '2-1100', '2-1400', '3-1000', '4-1000', '6-1100']));
    expect(data.expense_categories.map((row: { name: string }) => row.name)).toContain('Setoran BPJS Driver');
    // Free-text categories are refused; spacing and case are normalised.
    expect((await call('POST', '/admin/expenses', finance.token, { category: 'Jajan', amount: 1000, expense_date: today })).statusCode).toBe(400);
    const sewa = await call('POST', '/admin/expenses', finance.token, { category: '  sewa ', amount: 1000, expense_date: today });
    expect(sewa.json().data.category).toBe('Sewa');
  });

  it('books every typed driver adjustment to the right account and Laba Rugi line, and the journal stays balanced', async () => {
    const driver = await createDriver(resources.db, areaId, { balanceAmount: 0 });
    driverIds.push(driver.driverId);
    const before = await trial();
    const pnlBefore = await labaRugi();
    const adjust = (body: unknown) => call('POST', '/admin/finance/drivers/' + driver.driverId + '/adjustments', finance.token, body);
    expect((await adjust({ amount: 5000, reason: 'Tanpa jenis ditolak' })).statusCode).toBe(400);
    expect((await adjust({ amount: 5000, kind: 'DENDA', reason: 'Denda harus negatif' })).statusCode).toBe(400);
    expect((await adjust({ amount: 20000, kind: 'BONUS', reason: 'Bonus driver teladan' })).statusCode).toBe(201);
    expect((await adjust({ amount: -3000, kind: 'DENDA', reason: 'Denda atribut tidak lengkap' })).statusCode).toBe(201);
    expect((await adjust({ amount: 1000, kind: 'SALAH_CATAT', reason: 'Salah ketik nominal' })).statusCode).toBe(201);

    const after = await trial();
    expect(after.totals.balanced).toBe(true);
    expect(closing(after, '6-1700') - closing(before, '6-1700')).toBe(20000);
    expect(closing(after, '4-1300') - closing(before, '4-1300')).toBe(3000);
    expect(closing(after, '9-1000') - closing(before, '9-1000')).toBe(-1000); // saldo given to the driver by mistake lowers equity until it is fixed
    expect(closing(after, '2-1100') - closing(before, '2-1100')).toBe(18000);

    const pnl = await labaRugi();
    expect(component(pnl, 'BONUS_DRIVER') - component(pnlBefore, 'BONUS_DRIVER')).toBe(20000);
    expect(component(pnl, 'KOREKSI_POTONGAN') - component(pnlBefore, 'KOREKSI_POTONGAN')).toBe(3000);
    expect(Math.abs(pnlBefore.net - pnl.net - 17000)).toBeLessThanOrEqual(20); // Beban Pajak 0,5% follows the changed turnover
  });

  it('counts koreksi komisi order and Izin refunds as revenue changes, not as untyped equity (audit keuangan 13 Des 2026)', async () => {
    const driver = await createDriver(resources.db, areaId, { balanceAmount: 0 });
    driverIds.push(driver.driverId);
    const before = await trial();
    const pnlBefore = await labaRugi();
    const post = (amount: number, metadata: Record<string, unknown>, description: string) => resources.db.insert(driverBalanceEntries).values({ driverId: driver.driverId, entryType: 'ADJUSTMENT', amount, balanceAfter: amount, businessDate: today, description, metadata });
    await post(1000, { reason: 'ongkir turun', commission_before: 3000, commission_after: 2000 }, 'Koreksi komisi order TEST (ongkir)');
    await post(4000, { leave_id: '00000000-0000-0000-0000-000000000001', date: today, charge: 'dues' }, 'Izin: Iuran operasional dibebaskan');
    await post(500, { leave_id: '00000000-0000-0000-0000-000000000001', date: today, charge: 'bpjstk' }, 'Izin: BPJSTK dibebaskan');
    const after = await trial();
    expect(after.totals.balanced).toBe(true);
    expect(closing(after, '4-1000') - closing(before, '4-1000')).toBe(-1000);
    expect(closing(after, '4-1100') - closing(before, '4-1100')).toBe(-4000);
    expect(closing(after, '2-1400') - closing(before, '2-1400')).toBe(-500);
    expect(closing(after, '9-1000') - closing(before, '9-1000')).toBe(0);
    expect(closing(after, '2-1100') - closing(before, '2-1100')).toBe(5500);
    const pnl = await labaRugi();
    expect(component(pnl, 'KOREKSI_POTONGAN') - component(pnlBefore, 'KOREKSI_POTONGAN')).toBe(-5000); // BPJSTK is a debt, not revenue
    expect((await neraca()).unreconciled_difference).toBe(0);
    // Peta Uang memakai angka BPJS yang sama dengan Neraca, termasuk BPJSTK yang dikembalikan lewat Izin (audit alokasi dana, 21 Des 2026).
    await resources.db.insert(driverBalanceEntries).values({ driverId: driver.driverId, entryType: 'DAILY_BPJSTK', amount: -50_000_000, balanceAfter: -50_000_000, businessDate: today, description: 'Potongan BPJS TEST besar', metadata: {} });
    await post(700, { leave_id: '00000000-0000-0000-0000-000000000002', date: today, charge: 'bpjstk' }, 'Izin: BPJSTK dibebaskan (uji Peta Uang)');
    const map = (await call('GET', '/admin/accounts/money-map', finance.token)).json().data as { components: { key: string; amount: number }[] };
    const payable = (await neraca()).liabilities.payable_bpjs_drivers as number;
    expect(payable).toBeGreaterThan(0);
    expect(map.components.find((item) => item.key === 'BPJS')!.amount).toBe(payable);
  });

  it('proves the driver saldo list against the Utang Saldo Driver control account, Finance only (audit alokasi dana, 21 Des 2026)', async () => {
    expect((await call('GET', '/admin/accounts/driver-balance-proof', ops.token)).statusCode).toBe(403);
    const driver = await createDriver(resources.db, areaId, { balanceAmount: 0 });
    driverIds.push(driver.driverId);
    const proof = (await call('GET', '/admin/accounts/driver-balance-proof', finance.token)).json().data as { positive_total: number; negative_total: number; list_net: number; journal_balance: number; difference: number; matches: boolean };
    expect(proof.list_net).toBe(proof.positive_total - proof.negative_total);
    expect(proof.journal_balance).toBe(closing(await trial(), '2-1100'));
    expect(proof.difference).toBe(proof.list_net - proof.journal_balance);
    expect(proof.matches).toBe(proof.difference === 0);
  });

  it('treats a Setoran BPJS Driver as paying the BPJS debt, not as a cost, and keeps Neraca balanced', async () => {
    const pnlBefore = await labaRugi();
    const neracaBefore = await neraca();
    expect((await call('POST', '/admin/expenses', finance.token, { category: 'Setoran BPJS Driver', amount: 4000, expense_date: today })).statusCode).toBe(201);
    const pnl = await labaRugi();
    expect(pnl.operating_expense).toBe(pnlBefore.operating_expense);
    const after = await neraca();
    expect(neracaBefore.liabilities.payable_bpjs_drivers - after.liabilities.payable_bpjs_drivers).toBe(4000);
    expect(after.unreconciled_difference).toBe(0);
  });

  it('requires a kind on every manual bank correction; Prive lowers equity, Pendapatan Lain reaches Laba Rugi', async () => {
    const saldo = ((await call('GET', '/admin/accounts', finance.token)).json().data as { id: string; type: string }[]).find((row) => row.type === 'SALDO')!;
    const before = await neraca();
    const pnlBefore = await labaRugi();
    const entry = (body: unknown) => call('POST', '/admin/accounts/' + saldo.id + '/manual-entry', finance.token, body);
    expect((await entry({ direction: 'OUT', kind: 'PRIVE', amount: 2500, reason: 'Ambil pribadi Owner' })).statusCode).toBe(201);
    expect((await entry({ direction: 'IN', kind: 'PENDAPATAN_LAIN', amount: 1500, reason: 'Cashback bank' })).statusCode).toBe(201);
    const after = await neraca();
    expect(before.equity.prive - after.equity.prive).toBe(2500);
    expect(after.unreconciled_difference).toBe(0);
    expect(Math.abs((await labaRugi()).net - pnlBefore.net - 1500)).toBeLessThanOrEqual(10); // minus 0,5% Beban Pajak on the extra income

    const journal = (await call('GET', '/admin/accounting/journal?date_from=' + today + '&date_to=' + today, finance.token)).json().data;
    expect(journal.totals.balanced).toBe(true);
    expect(journal.entries.some((row: { description: string }) => row.description.startsWith('Prive'))).toBe(true);
    const ledger = (await call('GET', '/admin/accounting/ledger/3-3000?date_from=' + today + '&date_to=' + today, finance.token)).json().data;
    expect(ledger.rows.length).toBeGreaterThanOrEqual(1);
    expect((await call('GET', '/admin/accounting/ledger/9-9999', finance.token)).statusCode).toBe(404);
  });
});

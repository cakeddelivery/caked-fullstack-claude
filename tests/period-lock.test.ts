import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { appSettings, companyAccounts } from '../src/db/schema.js';
import { BOOKS_LOCK_KEY } from '../src/modules/reports/period-lock.js';
import { businessDate } from '../src/shared/time.js';
import { authHeader, createActor, idem, prepareDatabase, requireTestDatabase, testConfig } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe.skipIf(!databaseUrl)('Tutup Buku: closed periods cannot change (audit B7, Owner 12 Nov 2026)', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let owner: { token: string };
  let finance: { token: string };

  const call = (method: 'GET' | 'POST' | 'PUT', url: string, token: string, payload?: unknown) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...authHeader(token), ...idem(), ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3047));
    owner = await createActor(resources.db, 'OWNER', 'Owner Tutup Buku', { type: 'GLOBAL' }, { elevated: true });
    finance = await createActor(resources.db, 'FINANCE_ADMIN', 'Finance Tutup Buku', { type: 'GLOBAL' }, { elevated: true });
  });
  afterAll(async () => {
    await resources.db.delete(appSettings).where(eq(appSettings.key, BOOKS_LOCK_KEY));
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('only the Owner closes the books, never for today, and closed dates refuse new or voided Pengeluaran and Pemasukan', async () => {
    const today = businessDate();
    const old = '2026-01-15';
    const expense = await call('POST', '/admin/expenses', finance.token, { category: 'Sewa', amount: 5000, expense_date: old });
    expect(expense.statusCode).toBe(201);

    expect((await call('PUT', '/admin/period-lock', finance.token, { locked_through: '2026-01-31' })).statusCode).toBe(403);
    expect((await call('PUT', '/admin/period-lock', owner.token, { locked_through: today })).json().error.code).toBe('PERIOD_NOT_ENDED');
    const noCheck = await call('PUT', '/admin/period-lock', owner.token, { locked_through: '2026-01-31' });
    expect(noCheck.statusCode).toBe(409);
    expect(noCheck.json().error.code).toBe('CROSSCHECK_MISSING');
    // A Crosscheck with the same cut-off date satisfies the requirement.
    const saldo = ((await call('GET', '/admin/accounts', finance.token)).json().data as { id: string; type: string }[]).find((row) => row.type === 'SALDO')!;
    expect((await call('POST', '/admin/accounts/' + saldo.id + '/reconciliations', finance.token, { actual_balance: 0, as_of_date: '2026-01-31', note: 'Uji tutup buku' })).statusCode).toBe(201);
    const set = await call('PUT', '/admin/period-lock', owner.token, { locked_through: '2026-01-31' });
    expect(set.statusCode).toBe(200);
    expect((await call('GET', '/admin/period-lock', finance.token)).json().data.locked_through).toBe('2026-01-31');

    expect((await call('POST', '/admin/expenses', finance.token, { category: 'Sewa', amount: 5000, expense_date: '2026-01-31' })).json().error.code).toBe('PERIOD_LOCKED');
    expect((await call('POST', '/admin/incomes', finance.token, { kind: 'LAIN', amount: 5000, income_date: '2026-01-10' })).json().error.code).toBe('PERIOD_LOCKED');
    expect((await call('POST', '/admin/expenses/' + expense.json().data.id + '/void', finance.token, { reason: 'Salah catat' })).json().error.code).toBe('PERIOD_LOCKED');
    expect((await call('POST', '/admin/expenses', finance.token, { category: 'Sewa', amount: 5000, expense_date: today })).statusCode).toBe(201);

    expect((await call('PUT', '/admin/period-lock', owner.token, { locked_through: null })).statusCode).toBe(200);
    expect((await call('POST', '/admin/expenses/' + expense.json().data.id + '/void', finance.token, { reason: 'Salah catat' })).statusCode).toBe(200);
    // Closing without a Crosscheck is only a warning: the Owner can confirm and go on, then reopen.
    expect((await call('PUT', '/admin/period-lock', owner.token, { locked_through: '2026-01-30', confirm_without_crosscheck: true })).statusCode).toBe(200);
    expect((await call('PUT', '/admin/period-lock', owner.token, { locked_through: null })).statusCode).toBe(200);
  });

  it('saldo awal rekening terkunci setelah Tutup Buku, sampai Owner membukanya (Cak Ed, 22 Des 2026)', async () => {
    const saldo = ((await call('GET', '/admin/accounts', finance.token)).json().data as { id: string; type: string; name: string }[]).find((row) => row.type === 'SALDO')!;
    const listed = async () => ((await call('GET', '/admin/accounts', finance.token)).json().data as { id: string; opening_balance: number; opening_locked: boolean }[]).find((row) => row.id === saldo.id)!;
    await resources.db.update(companyAccounts).set({ openingDate: '2026-01-01', openingBalance: 4_000_000 }).where(eq(companyAccounts.id, saldo.id));
    const edit = (token: string, body: object) => call('PUT', '/admin/accounts/' + saldo.id, token, body);

    expect(await listed()).toMatchObject({ opening_locked: false });
    expect((await edit(finance.token, { opening_balance: 4_100_000 })).statusCode).toBe(200);

    expect((await call('PUT', '/admin/period-lock', owner.token, { locked_through: '2026-01-31', confirm_without_crosscheck: true })).statusCode).toBe(200);
    expect(await listed()).toMatchObject({ opening_locked: true, opening_balance: 4_100_000 });
    for (const token of [finance.token, owner.token]) expect((await edit(token, { opening_balance: 9_000_000 })).json().error.code).toBe('PERIOD_LOCKED');
    expect((await listed()).opening_balance).toBe(4_100_000);
    // The rest of the rekening can still be edited, also by a form that sends the unchanged saldo awal along.
    expect((await edit(finance.token, { name: saldo.name, bank_name: 'BRI', opening_balance: 4_100_000 })).statusCode).toBe(200);

    // An account whose saldo awal is dated after the closed period is still open.
    await resources.db.update(companyAccounts).set({ openingDate: '2026-02-01' }).where(eq(companyAccounts.id, saldo.id));
    expect(await listed()).toMatchObject({ opening_locked: false });
    await resources.db.update(companyAccounts).set({ openingDate: '2026-01-01' }).where(eq(companyAccounts.id, saldo.id));

    expect((await call('PUT', '/admin/period-lock', owner.token, { locked_through: null })).statusCode).toBe(200);
    expect((await edit(finance.token, { opening_balance: 0 })).statusCode).toBe(200);
  });
});

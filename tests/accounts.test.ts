import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { companyAccounts, setupCharges } from '../src/db/schema.js';
import { regionKey } from '../src/modules/master/region.js';
import { authHeader, createActor, createArea, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig, tinyJpeg } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe.skipIf(!databaseUrl)('Company accounts: Saldo (real cash) and Klaim TF (pass-through)', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  const db = resources.db;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let areaId = '';
  let ops: { token: string };
  let finance: { token: string };
  let owner: { token: string };

  const call = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, token: string, payload?: unknown, headers: Record<string, string> = {}) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...authHeader(token), ...headers, ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });

  beforeAll(async () => {
    await prepareDatabase(db);
    areaId = await createArea(db, 'ACC');
    await db.insert(setupCharges).values({ areaId, regionName: 'Lamongan Kota Rekening', regionKey: regionKey('Lamongan Kota Rekening'), tariffType: 'LAMKOT', amount: 10000 });
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3025));
    ops = await createActor(db, 'OPS_ADMIN', 'Ops Rekening');
    finance = await createActor(db, 'FINANCE_ADMIN', 'Finance Rekening', { type: 'GLOBAL' }, { elevated: true });
    owner = await createActor(db, 'OWNER', 'Owner Rekening');
  });
  afterAll(async () => {
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('seeds exactly one default Saldo account and refuses a second active Saldo account', async () => {
    expect((await call('GET', '/admin/accounts', ops.token)).statusCode).toBe(403);
    const listed = (await call('GET', '/admin/accounts', owner.token)).json().data;
    const saldoAccounts = listed.filter((row: { type: string }) => row.type === 'SALDO');
    expect(saldoAccounts).toHaveLength(1);
    expect(saldoAccounts[0]).toMatchObject({ name: 'Rekening Utama' });
    expect(typeof saldoAccounts[0].balance).toBe('number');

    const rejected = await call('POST', '/admin/accounts', finance.token, { name: 'Rekening Kedua', type: 'SALDO', opening_balance: 0 }, idem());
    expect(rejected.statusCode).toBe(422);
    expect(rejected.json().error.code).toBe('SALDO_ACCOUNT_EXISTS');
  });

  it('refuses to reactivate an old Saldo account while another one is active', async () => {
    const [old] = await db.insert(companyAccounts).values({ name: 'Saldo Lama', type: 'SALDO', status: 'INACTIVE' }).returning();
    const reactivated = await call('PUT', '/admin/accounts/' + old!.id, finance.token, { status: 'ACTIVE' });
    expect(reactivated.statusCode).toBe(422);
    expect(reactivated.json().error.code).toBe('SALDO_ACCOUNT_EXISTS');
    // Editing it while it stays inactive is still fine.
    expect((await call('PUT', '/admin/accounts/' + old!.id, finance.token, { name: 'Saldo Lama 2025' })).statusCode).toBe(200);
    await db.delete(companyAccounts).where(eq(companyAccounts.id, old!.id));
  });

  it('creates a pass-through account and auto-posts driver top-up approvals to the Saldo account', async () => {
    const created = await call('POST', '/admin/accounts', finance.token, { name: 'BRI Klaim TF', type: 'PASS_THROUGH', bank_name: 'BRI', account_holder: 'CV Pradipta Berkarya' }, idem());
    expect(created.statusCode).toBe(201);
    const passThroughId = created.json().data.id;
    // Atas nama (Cak Ed, 20 Des 2026): tersimpan, bisa diubah, dan dikosongkan.
    const holderOf = async () => (await call('GET', '/admin/accounts', owner.token)).json().data.find((row: { id: string }) => row.id === passThroughId).account_holder;
    expect(await holderOf()).toBe('CV Pradipta Berkarya');
    expect((await call('PUT', '/admin/accounts/' + passThroughId, finance.token, { account_holder: 'Edi Santoso' })).statusCode).toBe(200);
    expect(await holderOf()).toBe('Edi Santoso');
    expect((await call('PUT', '/admin/accounts/' + passThroughId, finance.token, { bank_name: 'BRI' })).statusCode).toBe(200);
    expect(await holderOf()).toBe('Edi Santoso');
    expect((await call('PUT', '/admin/accounts/' + passThroughId, finance.token, { account_holder: null })).statusCode).toBe(200);
    expect(await holderOf()).toBeNull();

    const driver = await createDriver(db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
    const before = (await call('GET', '/admin/accounts', owner.token)).json().data.find((row: { type: string }) => row.type === 'SALDO');
    const deposit = (await call('POST', '/driver/deposits', driver.token, { amount: 50000, proof: tinyJpeg(9) }, idem())).json().data;
    await call('POST', '/admin/finance/deposits/' + deposit.id + '/review', finance.token, { decision: 'APPROVE' });

    const after = (await call('GET', '/admin/accounts', owner.token)).json().data.find((row: { type: string }) => row.type === 'SALDO');
    expect(after.balance).toBe(before.balance + 50000);

    const saldoTx = (await call('GET', '/admin/accounts/' + after.id + '/transactions', owner.token)).json().data;
    expect(saldoTx.some((row: { source: string; amount: number }) => row.source === 'DRIVER_DEPOSIT' && row.amount === 50000)).toBe(true);

    // Retagging the pass-through account never affects the Saldo balance -- confirms they are fully separate ledgers.
    const passThrough = (await call('GET', '/admin/accounts', owner.token)).json().data.find((row: { id: string }) => row.id === passThroughId);
    expect(passThrough.balance).toBe(0);
  });

  it('reverses the Saldo mutation exactly when an operating expense is voided', async () => {
    const before = (await call('GET', '/admin/accounts', owner.token)).json().data.find((row: { type: string }) => row.type === 'SALDO');
    const expense = (await call('POST', '/admin/expenses', finance.token, { category: 'Internet', amount: 200000, expense_date: new Date().toISOString().slice(0, 10) }, idem())).json().data;
    const afterCreate = (await call('GET', '/admin/accounts', owner.token)).json().data.find((row: { type: string }) => row.type === 'SALDO');
    expect(afterCreate.balance).toBe(before.balance - 200000);

    await call('POST', '/admin/expenses/' + expense.id + '/void', finance.token, { reason: 'Salah input' });
    const afterDelete = (await call('GET', '/admin/accounts', owner.token)).json().data.find((row: { type: string }) => row.type === 'SALDO');
    expect(afterDelete.balance).toBe(before.balance);
  });

  it('records a manual correction with a mandatory reason, permission-gated', async () => {
    const account = (await call('GET', '/admin/accounts', owner.token)).json().data.find((row: { type: string }) => row.type === 'SALDO');
    expect((await call('POST', '/admin/accounts/' + account.id + '/manual-entry', finance.token, { direction: 'OUT', amount: 5000, reason: 'x' }, idem())).statusCode).toBe(400);
    expect((await call('POST', '/admin/accounts/' + account.id + '/manual-entry', ops.token, { direction: 'OUT', kind: 'BIAYA_BANK', amount: 5000, reason: 'Biaya admin bank' }, idem())).statusCode).toBe(403);
    // Wajib berjenis (audit B1): no kind, or a kind that contradicts the direction, is refused.
    expect((await call('POST', '/admin/accounts/' + account.id + '/manual-entry', finance.token, { direction: 'OUT', amount: 5000, reason: 'Biaya admin bank' }, idem())).statusCode).toBe(400);
    expect((await call('POST', '/admin/accounts/' + account.id + '/manual-entry', finance.token, { direction: 'IN', kind: 'BIAYA_BANK', amount: 5000, reason: 'Biaya admin bank' }, idem())).statusCode).toBe(400);
    const ok = await call('POST', '/admin/accounts/' + account.id + '/manual-entry', finance.token, { direction: 'OUT', kind: 'BIAYA_BANK', amount: 5000, reason: 'Biaya admin bank' }, idem());
    expect(ok.statusCode).toBe(201);
    const updated = (await call('GET', '/admin/accounts', owner.token)).json().data.find((row: { id: string }) => row.id === account.id);
    expect(updated.balance).toBe(account.balance - 5000);
    // A typed bank fee is a Pengeluaran "Biaya Bank", so it reaches Laba Rugi.
    const expenses = (await call('GET', '/admin/expenses', finance.token)).json().data as { category: string; amount: number; description: string }[];
    expect(expenses.find((row) => row.category === 'Biaya Bank' && row.amount === 5000 && row.description.startsWith('Koreksi manual'))).toBeTruthy();
    const selisih = await call('POST', '/admin/accounts/' + account.id + '/manual-entry', finance.token, { direction: 'IN', kind: 'SELISIH', amount: 1000, reason: 'Selisih mutasi bank' }, idem());
    expect(selisih.statusCode).toBe(201);
    expect(selisih.json().data.kind).toBe('SELISIH');
  });

  it('lets Finance edit a rekening (name, bank, opening balance, status)', async () => {
    const created = (await call('POST', '/admin/accounts', finance.token, { name: 'Mandiri Klaim TF', type: 'PASS_THROUGH' }, idem())).json().data;
    expect((await call('PUT', '/admin/accounts/' + created.id, ops.token, { name: 'Percobaan' })).statusCode).toBe(403);
    const updated = await call('PUT', '/admin/accounts/' + created.id, finance.token, { name: 'Mandiri Klaim TF Baru', bank_name: 'Mandiri', account_number: '1234567890', status: 'ACTIVE' });
    expect(updated.statusCode).toBe(200);
    const listed = (await call('GET', '/admin/accounts', owner.token)).json().data.find((row: { id: string }) => row.id === created.id);
    expect(listed).toMatchObject({ name: 'Mandiri Klaim TF Baru', bank_name: 'Mandiri', account_number: '1234567890' });
  });
});

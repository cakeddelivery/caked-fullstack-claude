import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { customers, merchantBranches, merchants, orders, serviceTypes } from '../src/db/schema.js';
import { merchantRevenueOf, netIncomeOf } from '../src/modules/reports/accounting.js';
import { businessDate } from '../src/shared/time.js';
import { authHeader, createActor, idem, prepareDatabase, requireTestDatabase, testConfig, uniquePhone } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe.skipIf(!databaseUrl)('Company accounting: Saldo crosscheck and Marketplace revenue in Laba Rugi (Owner, 12 Okt 2026)', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  const db = resources.db;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let areaId = '';
  let finance: { token: string };
  let ops: { token: string };

  const call = (method: 'GET' | 'POST', url: string, token: string, payload?: unknown) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...authHeader(token), ...idem(), ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });

  beforeAll(async () => {
    const prepared = await prepareDatabase(db);
    areaId = prepared.areaId;
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3041));
    finance = await createActor(db, 'FINANCE_ADMIN', 'Finance Reconcile', { type: 'GLOBAL' }, { elevated: true });
    ops = await createActor(db, 'OPS_ADMIN', 'Ops Reconcile');
  });
  afterAll(async () => {
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('records a crosscheck comparing the real bank balance to the ledger balance, without changing the ledger', async () => {
    const accountsRes = await call('GET', '/admin/accounts', finance.token);
    const saldo = (accountsRes.json().data as { id: string; type: string; balance: number }[]).find((row) => row.type === 'SALDO');
    expect(saldo).toBeTruthy();
    const ledgerBefore = saldo!.balance;
    // Other test files share this database and can leave the Saldo ledger negative; a bank balance is never negative.
    const actual = Math.max(0, ledgerBefore) + 15000;

    const forbidden = await call('POST', '/admin/accounts/' + saldo!.id + '/reconciliations', ops.token, { actual_balance: actual });
    expect(forbidden.statusCode).toBe(403);

    const res = await call('POST', '/admin/accounts/' + saldo!.id + '/reconciliations', finance.token, { actual_balance: actual, note: 'Dicek langsung di m-banking' });
    expect(res.statusCode).toBe(201);
    expect(res.json().data).toMatchObject({ ledger_balance: ledgerBefore, actual_balance: actual, difference: actual - ledgerBefore, note: 'Dicek langsung di m-banking' });

    const after = await call('GET', '/admin/accounts', finance.token);
    const saldoAfter = (after.json().data as { id: string; type: string; balance: number }[]).find((row) => row.type === 'SALDO');
    expect(saldoAfter!.balance).toBe(ledgerBefore); // the reconciliation never mutates the ledger itself

    const history = await call('GET', '/admin/accounts/' + saldo!.id + '/reconciliations', finance.token);
    expect(history.json().data.length).toBeGreaterThanOrEqual(1);
    expect(history.json().data[0]).toMatchObject({ actual_balance: actual });
  });

  it('compares on the cut-off date, rejects a future date, and requires a note for an unexplained difference (audit alokasi dana, 21 Des 2026)', async () => {
    const saldo = ((await call('GET', '/admin/accounts', finance.token)).json().data as { id: string; type: string }[]).find((row) => row.type === 'SALDO')!;
    const url = '/admin/accounts/' + saldo.id + '/reconciliations';
    const future = await call('POST', url, finance.token, { actual_balance: 0, as_of_date: '2999-01-01', note: 'x' });
    expect(future.statusCode).toBe(422);
    expect(future.json().error.code).toBe('AS_OF_IN_FUTURE');

    // A past cut-off date compares with the ledger as it stood on that date, not the ledger today.
    const first = await call('POST', url, finance.token, { actual_balance: 0, as_of_date: '2020-01-01', note: 'Uji tanggal potong' });
    expect(first.statusCode).toBe(201);
    const ledger = first.json().data.ledger_balance as number;
    expect(first.json().data).toMatchObject({ business_date: '2020-01-01', pending_topup_amount: 0, unexplained_difference: 0 - ledger });

    const noNote = await call('POST', url, finance.token, { actual_balance: ledger + 9, as_of_date: '2020-01-01' });
    expect(noNote.statusCode).toBe(422);
    expect(noNote.json().error.code).toBe('NOTE_REQUIRED');
    const matches = await call('POST', url, finance.token, { actual_balance: ledger, as_of_date: '2020-01-01' });
    expect(matches.statusCode).toBe(201);
    expect(matches.json().data.difference).toBe(0);
  });

  it('includes a completed Marketplace order\'s merchant fee as company revenue, separate from Driver revenue', async () => {
    const owner = await createActor(db, 'MERCHANT', 'Merchant Owner Reconcile');
    const [merchant] = await db.insert(merchants).values({ ownerId: owner.userId, name: 'Toko Uji', nameNormalized: 'toko uji', slug: 'toko-uji-' + Date.now(), merchantType: 'FOOD', areaId }).returning();
    const [branch] = await db.insert(merchantBranches).values({ merchantId: merchant!.id, name: 'Cabang Utama', address: 'Jl. Uji' }).returning();
    const [service] = await db.select().from(serviceTypes).limit(1);
    const [customerRow] = await db.insert(customers).values({ whatsappNumber: uniquePhone(), name: 'Pelanggan Uji' }).returning();
    const since = businessDate();

    await db.insert(orders).values({
      orderCode: 'MKT-TEST-' + Date.now(), serviceTypeId: service!.id, customerId: customerRow!.id, areaId, source: 'CUSTOMER_PORTAL', status: 'COMPLETED',
      paymentMethod: 'CASH_COD', merchantBranchId: branch!.id, merchantFeeAmount: 2500, customerNameSnapshot: 'Pelanggan Uji', customerWhatsappSnapshot: '+6281200000999',
      pickupSnapshot: {}, destinationSnapshot: {}, deliveryFeeAmount: 10000, totalAmount: 10000, commissionPercent: '0', commissionAmount: 0, pricingSnapshot: {}, completedAt: new Date(),
    });

    const merchantRevenue = await merchantRevenueOf(db, since, since);
    expect(merchantRevenue).toBeGreaterThanOrEqual(2500);
    const income = await netIncomeOf(db, since, since);
    expect(income.merchant_revenue).toBeGreaterThanOrEqual(2500);
    expect(income.net).toBe(income.revenue + income.merchant_revenue + income.other_revenue - income.reward_expense - income.operating_expense);
  });

  it('exposes Omset split by category (Driver vs Marketplace) from the report endpoint', async () => {
    const res = await call('GET', '/admin/reports?type=omset&days=1', finance.token);
    expect(res.statusCode).toBe(200);
    const data = res.json().data;
    expect(data.by_category).toHaveProperty('driver');
    expect(data.by_category).toHaveProperty('marketplace');
    expect(data.by_category.marketplace.omset).toBeGreaterThanOrEqual(0);
  });

  it('Laba Rugi and Arus Kas accept a date range, and Arus Kas ties opening and closing cash to the account ledger (Owner, 11 Nov 2026)', async () => {
    const accountsRes = await call('GET', '/admin/accounts', finance.token);
    const saldo = (accountsRes.json().data as { id: string; type: string; balance: number }[]).find((row) => row.type === 'SALDO')!;
    const today = businessDate();
    const before = (await call('GET', '/admin/reports?type=arus-kas&date_from=' + today + '&date_to=' + today, finance.token)).json().data as { closing_cash: number; other_movement: number };
    const manual = await call('POST', '/admin/accounts/' + saldo.id + '/manual-entry', finance.token, { direction: 'IN', kind: 'SELISIH', amount: 7000, reason: 'Uji kas awal dan akhir' });
    expect(manual.statusCode).toBe(201);

    const flow = await call('GET', '/admin/reports?type=arus-kas&date_from=' + today + '&date_to=' + today, finance.token);
    expect(flow.statusCode).toBe(200);
    const data = flow.json().data as { period: { from: string; to: string }; opening_cash: number; closing_cash: number; other_movement: number; net_cash_flow: number };
    expect(data.period).toEqual({ from: today, to: today });
    expect(data.closing_cash).toBe(data.opening_cash + data.net_cash_flow + data.other_movement);
    // Other test files post to the same ledger today, so compare against the figures taken just before the entry.
    expect(data.other_movement - before.other_movement).toBe(7000);
    expect(data.closing_cash - before.closing_cash).toBe(7000);
    const after = await call('GET', '/admin/accounts', finance.token);
    expect((after.json().data as { type: string; balance: number }[]).find((row) => row.type === 'SALDO')!.balance).toBe(data.closing_cash);

    const pnl = await call('GET', '/admin/reports?type=laba-rugi&date_from=' + today + '&date_to=' + today, finance.token);
    expect(pnl.statusCode).toBe(200);
    expect(pnl.json().data.period).toEqual({ from: today, to: today });
    expect(pnl.json().data.days).toBe(1);
    const bad = await call('GET', '/admin/reports?type=laba-rugi&date_from=2026-11-10&date_to=2026-11-01', finance.token);
    expect(bad.statusCode).toBe(400);
  });
});

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq, isNull } from 'drizzle-orm';
import { accountReconciliations, driverDeposits, users } from '../src/db/schema.js';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { authHeader, createActor, createArea, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig, tinyJpeg } from './helpers.js';

const databaseUrl = requireTestDatabase();

/** Cak Ed, 27 Des 2026: top-up QRIS menambah saldo driver saat diverifikasi, tetapi uangnya "belum cair" sampai Finance menandainya. */
describe.skipIf(!databaseUrl)('Top-up QRIS belum cair', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let driver: { driverId: string; token: string };
  let finance: { token: string };
  let ops: { token: string };
  let accountId = '';
  let financeId = '';

  const call = (method: 'GET' | 'POST', url: string, token: string, payload?: unknown, headers: Record<string, string> = {}) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...authHeader(token), ...headers, ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
  const unsettled = async () => (await call('GET', '/admin/finance/qris-unsettled', finance.token)).json().data;
  const balance = async (): Promise<number> => (await call('GET', '/admin/accounts', finance.token)).json().data.find((row: { id: string }) => row.id === accountId).balance;
  async function topUp(amount: number, channel?: 'QRIS') {
    const deposit = (await call('POST', '/driver/deposits', driver.token, { amount, proof: tinyJpeg(3) }, idem())).json().data;
    const reviewed = await call('POST', '/admin/finance/deposits/' + deposit.id + '/review', finance.token, { decision: 'APPROVE', ...(channel ? { channel } : {}) });
    expect(reviewed.statusCode).toBe(200);
    return reviewed.json().data;
  }

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    const areaId = await createArea(resources.db, 'QRS');
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3023));
    driver = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
    finance = await createActor(resources.db, 'FINANCE_ADMIN', 'Finance QRIS', { type: 'GLOBAL' }, { elevated: true });
    financeId = (await resources.db.select({ id: users.id }).from(users).where(eq(users.displayName, 'Finance QRIS')))[0]!.id;
    ops = await createActor(resources.db, 'OPS_ADMIN', 'Ops QRIS');
    const accounts = (await call('GET', '/admin/accounts', finance.token)).json().data;
    const saldo = accounts.find((row: { type: string; status: string }) => row.type === 'SALDO' && row.status === 'ACTIVE')
      ?? (await call('POST', '/admin/accounts', finance.token, { name: 'Saldo QRIS', type: 'SALDO', opening_balance: 0 })).json().data;
    accountId = saldo.id;
  });
  afterAll(async () => {
    // Basis data dipakai bersama: jangan tinggalkan QRIS belum cair atau crosscheck hari ini untuk tes Peta Uang lain.
    await resources.db.update(driverDeposits).set({ settledAt: new Date() }).where(and(eq(driverDeposits.channel, 'QRIS'), isNull(driverDeposits.settledAt)));
    if (financeId) await resources.db.delete(accountReconciliations).where(eq(accountReconciliations.createdBy, financeId));
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('books a QRIS top-up at once, keeps it "belum cair" for the bank crosscheck, then settles it once', async () => {
    // Rekening Saldo bisa sudah minus karena tes lain, sedangkan saldo riil tidak boleh negatif.
    const current = await balance();
    if (current < 0) await topUp(Math.ceil(-current / 1000) * 1000 + 1_000_000);
    const stale = (await unsettled()).days.flatMap((day: { ids: string[] }) => day.ids);
    if (stale.length) await call('POST', '/admin/finance/qris-unsettled/settle', finance.token, { ids: stale });
    const before = await unsettled();
    const start = await balance();
    const qris = await topUp(50_000, 'QRIS');
    const second = await topUp(20_000);
    expect(qris).toMatchObject({ channel: 'QRIS', settled_at: null });
    expect(second.channel).toBe('QRIS');
    expect(await balance()).toBe(start + 70_000);
    const waiting = await unsettled();
    expect(waiting.amount).toBe(before.amount + 70_000);

    // Bank belum menerima QRIS-nya: saldo riil = catatan dikurangi yang belum cair, tanpa selisih yang harus dijelaskan.
    const check = await call('POST', '/admin/accounts/' + accountId + '/reconciliations', finance.token, { actual_balance: (await balance()) - waiting.amount });
    expect(check.statusCode).toBe(201);
    expect(check.json().data).toMatchObject({ qris_unsettled_amount: waiting.amount, unexplained_difference: 0 });
    const map = (await call('GET', '/admin/accounts/money-map', finance.token)).json().data;
    expect(map.reference_balance).toBe(await balance());

    // Cak Ed, 27 Des 2026: dicentang per transaksi; yang belum masuk tetap tinggal di daftar.
    expect(waiting.items.find((item: { id: string }) => item.id === second.id)).toMatchObject({ amount: 20_000, deposit_number: second.deposit_number });
    const partial = await call('POST', '/admin/finance/qris-unsettled/settle', finance.token, { ids: [second.id] });
    expect(partial.json().data).toMatchObject({ count: 1, amount: 20_000 });
    const rest = await unsettled();
    expect(rest.amount).toBe(waiting.amount - 20_000);
    expect(rest.items.map((item: { id: string }) => item.id)).toContain(qris.id);

    const ids = waiting.days.flatMap((day: { ids: string[] }) => day.ids);
    expect((await call('POST', '/admin/finance/qris-unsettled/settle', ops.token, { ids })).statusCode).toBe(403);
    const settled = await call('POST', '/admin/finance/qris-unsettled/settle', finance.token, { ids });
    expect(settled.json().data).toMatchObject({ amount: rest.amount });
    const after = await unsettled();
    expect(after.amount).toBe(0);
    expect(after.settled[0]).toMatchObject({ settled_by: 'Finance QRIS', amount: rest.amount });
    const listed = (await call('GET', '/admin/finance/deposits?id=' + qris.id, finance.token)).json().data;
    expect(listed[0].settled_by).toBe('Finance QRIS');
    expect((await call('POST', '/admin/finance/qris-unsettled/settle', finance.token, { ids })).statusCode).toBe(409);

    // Sesudah cair, saldo riil harus sama penuh dengan catatan.
    const short = await call('POST', '/admin/accounts/' + accountId + '/reconciliations', finance.token, { actual_balance: (await balance()) - 1 });
    expect(short.statusCode).toBe(422);
  });

  it('books every driver top-up as QRIS, without being asked (Cak Ed, 27 Des 2026)', async () => {
    expect((await topUp(15_000)).channel).toBe('QRIS');
  });
});

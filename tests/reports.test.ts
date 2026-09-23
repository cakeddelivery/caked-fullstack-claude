import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { setupCharges } from '../src/db/schema.js';
import { postEntry } from '../src/modules/finance/ledger.js';
import { businessDate } from '../src/shared/time.js';
import { regionKey } from '../src/modules/master/region.js';
import { authHeader, createActor, createArea, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig, tinyJpeg, uniquePhone } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe.skipIf(!databaseUrl)('Reports: omset, setoran, top-up/klaim, performa', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  const db = resources.db;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let areaId = '';
  let driver: { userId: string; driverId: string; token: string };
  let ops: { token: string };
  let finance: { token: string };
  let owner: { token: string };

  const call = (method: 'GET' | 'POST', url: string, token: string, payload?: unknown, headers: Record<string, string> = {}) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...authHeader(token), ...headers, ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
  const report = (type: string, token: string, days = 7) => call('GET', '/admin/reports?type=' + type + '&days=' + days, token);

  const orderBody = (over: Record<string, unknown> = {}) => ({
    service_code: 'ED_SEND', customer_name: 'Bu Sari', customer_whatsapp: uniquePhone(), pickup: { address: 'Toko Berkah' },
    destination: { address: 'Perumahan Deltasari', region_name: 'Lamongan Kota Laporan' }, tariff_type: 'LAMKOT', route: 'BEDA_ARAH', order_count: 1, payment_method: 'CASH_COD', item_description: 'Paket', ...over,
  });
  async function createCompletedOrder(over: Record<string, unknown> = {}) {
    const created = await call('POST', '/driver/orders', driver.token, orderBody(over), idem());
    const order = created.json().data;
    for (const step of ['GOING_TO_PICKUP', 'ARRIVED_PICKUP', 'PICKED_UP', 'GOING_TO_CUSTOMER', 'ARRIVED_CUSTOMER', 'COMPLETED']) {
      await call('POST', '/driver/orders/' + order.id + '/progress', driver.token, { progress_type: step });
    }
    return order;
  }

  beforeAll(async () => {
    await prepareDatabase(db);
    areaId = await createArea(db, 'RPT');
    await db.insert(setupCharges).values({ areaId, regionName: 'Lamongan Kota Laporan', regionKey: regionKey('Lamongan Kota Laporan'), tariffType: 'LAMKOT', amount: 10000 });
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3022));
    driver = await createDriver(db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
    ops = await createActor(db, 'OPS_ADMIN', 'Ops Laporan');
    finance = await createActor(db, 'FINANCE_ADMIN', 'Finance Laporan', { type: 'GLOBAL' }, { elevated: true });
    owner = await createActor(db, 'OWNER', 'Owner Laporan');
  });
  afterAll(async () => {
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('rejects a role without settlements.read.all', async () => {
    expect((await report('omset', ops.token)).statusCode).toBe(403);
    expect((await report('omset', owner.token)).statusCode).toBe(200);
  });

  it('reports omset, payment composition and daily trend from completed orders', async () => {
    await createCompletedOrder({ payment_method: 'CASH_COD' });
    await createCompletedOrder({ payment_method: 'BANK_TRANSFER', payment_proof: tinyJpeg(7) });
    const response = await report('omset', finance.token);
    expect(response.statusCode).toBe(200);
    const data = response.json().data;
    expect(data.total.completed).toBeGreaterThanOrEqual(2);
    const cod = data.by_payment.find((row: { method: string }) => row.method === 'CASH_COD');
    const transfer = data.by_payment.find((row: { method: string }) => row.method === 'BANK_TRANSFER');
    expect(cod.count).toBeGreaterThanOrEqual(1);
    expect(transfer.count).toBeGreaterThanOrEqual(1);
    expect(data.trend.length).toBe(7);
    expect(data.trend.at(-1).completed).toBeGreaterThanOrEqual(2);
  });

  it('reports today\'s dues/penalty/bpjstk/reward per driver, and negative-balance drivers', async () => {
    const solo = await createDriver(db, areaId);
    await db.transaction((tx) => postEntry(tx, { driverId: solo.driverId, type: 'DAILY_DUES', amount: -4000, businessDate: businessDate(), description: 'Iuran harian' }));
    await db.transaction((tx) => postEntry(tx, { driverId: solo.driverId, type: 'DAILY_REWARD', amount: 6000, businessDate: businessDate(), description: 'Reward harian' }));
    const response = await report('setoran', owner.token);
    expect(response.statusCode).toBe(200);
    const row = response.json().data.drivers.find((item: { driver_id: string }) => item.driver_id === solo.driverId);
    expect(row).toMatchObject({ dues: 4000, penalty: 0, bpjstk: 0, reward: 6000, net: 2000 });

    await db.transaction((tx) => postEntry(tx, { driverId: solo.driverId, type: 'ADJUSTMENT', amount: -2_000_000, businessDate: businessDate(), description: 'Uji saldo minus' }));
    const negatives = (await report('setoran', owner.token)).json().data.negative_balance_drivers;
    expect(negatives.some((item: { driver_id: string }) => item.driver_id === solo.driverId)).toBe(true);
  });

  it('reports top-up totals by status', async () => {
    const submitted = (await call('POST', '/driver/deposits', driver.token, { amount: 75000, proof: tinyJpeg(9), note: 'TF laporan' }, idem())).json().data;
    await call('POST', '/admin/finance/deposits/' + submitted.id + '/review', finance.token, { decision: 'APPROVE' });
    const response = await report('topup-klaim', owner.token);
    expect(response.statusCode).toBe(200);
    expect(response.json().data.deposits.APPROVED.count).toBeGreaterThanOrEqual(1);
    expect(response.json().data.deposits.APPROVED.amount).toBeGreaterThanOrEqual(75000);
    expect(response.json().data.claims).toMatchObject({ SUBMITTED: { count: expect.any(Number) }, PAID_OUT: { count: expect.any(Number) }, REJECTED: { count: expect.any(Number) } });
  });

  it('reports driver performance ranked by omset, with zero rating when none exists', async () => {
    const response = await report('performa', owner.token);
    expect(response.statusCode).toBe(200);
    const row = response.json().data.drivers.find((item: { driver_id: string }) => item.driver_id === driver.driverId);
    expect(row).toBeTruthy();
    expect(row.completed).toBeGreaterThanOrEqual(2);
    expect(row.rating_count).toBe(0);
    expect(row.rating_average).toBe(0);
  });
});

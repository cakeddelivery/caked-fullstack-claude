import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { driverDeposits, fileAssets, setupCharges } from '../src/db/schema.js';
import { regionKey } from '../src/modules/master/region.js';
import { authHeader, createActor, createArea, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig, uniquePhone, withDriverParties } from './helpers.js';

const databaseUrl = requireTestDatabase();
const CHAIN = ['GOING_TO_PICKUP', 'ARRIVED_PICKUP', 'PICKED_UP', 'GOING_TO_CUSTOMER', 'ARRIVED_CUSTOMER', 'COMPLETED'];

describe.skipIf(!databaseUrl)('Peringatan anomali (kecurangan dasar)', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  const db = resources.db;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let owner: { token: string };
  let finance: { token: string };
  let driver: { userId: string; driverId: string; token: string };
  let other: { userId: string; driverId: string; token: string };

  const call = (url: string, token: string | null) => app.inject({ method: 'GET', url: '/api/v1' + url, headers: token ? authHeader(token) : {} });
  const place = async (token: string, phone: string) => (await app.inject({ method: 'POST', url: '/api/v1/driver/orders', headers: { ...authHeader(token), 'content-type': 'application/json', ...idem() }, payload: JSON.stringify(withDriverParties({
    service_code: 'ED_SEND', customer_name: 'Bu Sari', customer_whatsapp: phone, pickup: { address: 'Toko Berkah, Jl. Lamongrejo 12' },
    destination: { address: 'Perumahan Deltasari Blok C7', region_name: 'Lamongan Kota' }, tariff_type: 'LAMKOT', route: 'BEDA_ARAH', order_count: 1, payment_method: 'CASH_COD',
  })) })).json().data as { id: string };
  const complete = async (orderId: string, token: string) => {
    for (const step of CHAIN) await app.inject({ method: 'POST', url: '/api/v1/driver/orders/' + orderId + '/progress', headers: { ...authHeader(token), 'content-type': 'application/json' }, payload: JSON.stringify({ progress_type: step }) });
  };
  const depositWithProof = async (driverId: string, number: string, checksum: string) => {
    const [asset] = await db.insert(fileAssets).values({ objectKey: 'deposits/' + number, mimeType: 'image/jpeg', sizeBytes: 10, checksum, ownerType: 'DRIVER_DEPOSIT' }).returning({ id: fileAssets.id });
    await db.insert(driverDeposits).values({ depositNumber: number, driverId, amount: 50_000, depositDate: '2026-11-12', proofAssetId: asset!.id });
  };

  beforeAll(async () => {
    await prepareDatabase(db);
    const areaId = await createArea(db, 'ANM');
    await db.insert(setupCharges).values({ areaId, regionName: 'Lamongan Kota', regionKey: regionKey('Lamongan Kota'), tariffType: 'LAMKOT', amount: 10000 });
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3118));
    owner = await createActor(db, 'OWNER', 'Owner Anomali');
    finance = await createActor(db, 'FINANCE_ADMIN', 'Finance Anomali');
    driver = await createDriver(db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
    other = await createDriver(db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
  });
  afterAll(async () => { await app.close(); await resources.client.end(); rmSync(storageDir, { recursive: true, force: true }); });

  it('is closed to a driver and to anyone not signed in, and open to Finance (who verify top-up proofs)', async () => {
    expect((await call('/admin/anomalies', driver.token)).statusCode).toBe(403);
    expect((await call('/admin/anomalies', null)).statusCode).toBe(401);
    expect((await call('/admin/anomalies', finance.token)).statusCode).toBe(200);
  });

  it('flags the same top-up proof used twice, even across two drivers, and leaves unique proofs alone', async () => {
    await depositWithProof(driver.driverId, 'TOP-ANM-0001', 'same-image-hash');
    await depositWithProof(other.driverId, 'TOP-ANM-0002', 'same-image-hash');
    await depositWithProof(driver.driverId, 'TOP-ANM-0003', 'unique-image-hash');
    const data = (await call('/admin/anomalies', owner.token)).json().data;
    // Other test files may have left identical proof photos of their own, so look only at the deposits made here.
    const dupes = data.items.filter((item: { type: string; refs: string[] }) => item.type === 'DUPLICATE_PROOF' && item.refs.some((ref) => ref.startsWith('TOP-ANM-')));
    expect(dupes).toHaveLength(1);
    expect(dupes[0].refs).toEqual(['TOP-ANM-0001', 'TOP-ANM-0002']);
    expect(dupes[0].severity).toBe('HIGH');
    expect(data.totals.DUPLICATE_PROOF).toBeGreaterThanOrEqual(1);
  });

  it('flags a driver whose orders keep finishing within minutes of being created, and many orders to one customer', async () => {
    const phone = uniquePhone();
    for (let i = 0; i < 5; i += 1) { const order = await place(driver.token, phone); await complete(order.id, driver.token); }
    const data = (await call('/admin/anomalies', owner.token)).json().data;
    const fast = data.items.find((item: { type: string; driver_id: string }) => item.type === 'FAST_COMPLETE' && item.driver_id === driver.driverId);
    expect(fast.count).toBe(5);
    const repeat = data.items.find((item: { type: string; driver_id: string }) => item.type === 'REPEAT_CUSTOMER' && item.driver_id === driver.driverId);
    expect(repeat.count).toBe(5);
    expect(repeat.detail).toContain('****');
    expect(repeat.detail).not.toContain(phone);
    // The other driver has no completed orders, so only the shared proof concerns them.
    expect(data.items.filter((item: { driver_id: string; type: string }) => item.driver_id === other.driverId && item.type !== 'DUPLICATE_PROOF')).toEqual([]);
  });
});

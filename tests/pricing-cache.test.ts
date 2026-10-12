import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { areas, commissionRules, serviceTypes } from '../src/db/schema.js';
import { authHeader, createActor, createArea, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig } from './helpers.js';

const databaseUrl = requireTestDatabase();

/**
 * Master data (ongkir, komisi, konfigurasi rating) is cached in-process (src/shared/cache.ts) because it is read
 * on nearly every quote/order/rating request but changes rarely. The whole point of this suite is proving that
 * every write path invalidates it IMMEDIATELY — a read right after a write must never see the old value, because
 * a quote computed from stale pricing is real money lost. See AGENTS.md §14 batch 38.
 */
describe.skipIf(!databaseUrl)('Master data cache: every write path invalidates immediately (no stale pricing)', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  const db = resources.db;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let areaId = '';
  let areaCode = '';
  let driver: { userId: string; driverId: string; token: string };
  let owner: { userId: string; token: string };

  const call = (method: 'GET' | 'POST' | 'PATCH' | 'PUT', url: string, token: string, payload?: unknown, headers: Record<string, string> = {}) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...authHeader(token), ...headers, ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
  const importCall = (sheet: string, action: 'preview' | 'apply', csv: string, token: string) =>
    call('POST', '/admin/import/' + sheet + '/' + action, token, { csv }, action === 'apply' ? idem() : {});
  const quote = async (region: string) => (await call('POST', '/driver/orders/quote', driver.token, {
    service_code: 'ED_SEND', tariff_type: 'LAMKOT', route: 'BEDA_ARAH', destination_region: region, order_count: 1, night: false, rain: false,
  })).json().data as { delivery_fee: number; additional_charge: number; total_amount: number; commission_amount: number };

  beforeAll(async () => {
    await prepareDatabase(db);
    areaId = await createArea(db, 'CCH');
    areaCode = (await db.select().from(areas).where(eq(areas.id, areaId)))[0]!.code;
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3030));
    driver = await createDriver(db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
    owner = await createActor(db, 'OWNER', 'Owner Cache', { type: 'GLOBAL' }, { elevated: true });
  });
  afterAll(async () => {
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('a quote reflects a setup-charge (ongkir) amount edited one request earlier, not the cached value', async () => {
    const created = (await call('POST', '/admin/setup-charges', owner.token, { area_id: areaId, region_name: 'Cache Kota', tariff_type: 'LAMKOT', amount: 11000 }, idem())).json().data;
    expect((await quote('Cache Kota')).delivery_fee).toBe(11000);
    await call('PATCH', '/admin/setup-charges/' + created.id, owner.token, { amount: 17000 });
    expect((await quote('Cache Kota')).delivery_fee).toBe(17000);
    // A second, unrelated read must not have resurrected the stale entry either.
    expect((await quote('Cache Kota')).delivery_fee).toBe(17000);
  });

  it('a quote reflects a setup-charge amount changed through the "rates" bulk-import sheet (raw batched write, not createSetupCharge/updateSetupCharge)', async () => {
    await call('POST', '/admin/setup-charges', owner.token, { area_id: areaId, region_name: 'Cache Impor', tariff_type: 'LAMKOT', amount: 9000 }, idem());
    expect((await quote('Cache Impor')).delivery_fee).toBe(9000);
    const csv = 'Area,Region,Tipe,Ongkir\n' + areaCode + ',Cache Impor,LAMKOT,21000';
    expect((await importCall('rates', 'apply', csv, owner.token)).statusCode).toBe(200);
    expect((await quote('Cache Impor')).delivery_fee).toBe(21000);
  });

  it('a quote reflects a commission change immediately', async () => {
    const [service] = await db.select().from(serviceTypes).where(eq(serviceTypes.code, 'ED_SEND'));
    const [originalRule] = await db.select().from(commissionRules).where(and(eq(commissionRules.serviceTypeId, service!.id), eq(commissionRules.status, 'ACTIVE')));
    const originalPercent = Number(originalRule!.percent);
    const changedPercent = originalPercent === 40 ? 41 : 40; // never a no-op against whatever this shared service's commission currently is
    try {
      await call('POST', '/admin/setup-charges', owner.token, { area_id: areaId, region_name: 'Cache Komisi', tariff_type: 'LAMKOT', amount: 10000 }, idem());
      const before = await quote('Cache Komisi');
      await call('PUT', '/admin/service-types/' + service!.id + '/commission', owner.token, { percent: changedPercent });
      const after = await quote('Cache Komisi');
      expect(after.commission_amount).not.toBe(before.commission_amount);
      expect(after.commission_amount).toBe(Math.round(after.total_amount * (changedPercent / 100)));
    } finally {
      // ED_SEND's commission is shared, global master data every other test file also reads — always restore it.
      await call('PUT', '/admin/service-types/' + service!.id + '/commission', owner.token, { percent: originalPercent });
    }
  });

  it('rating config changes are visible to the very next read, not after a delay', async () => {
    const before = (await call('GET', '/admin/rating-config', owner.token)).json().data;
    const changed = { period_days: 21, weight_customer: 50, weight_performance: 30, weight_professional: 20, target_on_bid_days: before.target_on_bid_days, target_orders: before.target_orders, status: 'ACTIVE' };
    await call('PUT', '/admin/rating-config', owner.token, changed);
    const after = (await call('GET', '/admin/rating-config', owner.token)).json().data;
    expect(after).toMatchObject({ period_days: 21, weight_customer: 50, weight_performance: 30, weight_professional: 20 });
    // Put the shared default back so other suites in this database are not affected.
    await call('PUT', '/admin/rating-config', owner.token, { period_days: 30, weight_customer: 40, weight_performance: 35, weight_professional: 25, target_on_bid_days: before.target_on_bid_days, target_orders: before.target_orders, status: 'ACTIVE' });
  });
});

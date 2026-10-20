import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { setupCharges } from '../src/db/schema.js';
import { regionKey } from '../src/modules/master/region.js';
import { authHeader, createArea, createDriver, prepareDatabase, requireTestDatabase, testConfig } from './helpers.js';

const databaseUrl = requireTestDatabase();
describe.skipIf(!databaseUrl)('driver region master (read-only)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cak-ed-regions-'));
  const { db, client } = createDatabase(databaseUrl ?? 'postgres://unused');
  let app: Awaited<ReturnType<typeof buildApp>>;
  let driver: Awaited<ReturnType<typeof createDriver>>;
  let empty: Awaited<ReturnType<typeof createDriver>>;
  beforeAll(async () => {
    await prepareDatabase(db);
    const areaId = await createArea(db, 'region-dropdown');
    driver = await createDriver(db, areaId);
    empty = await createDriver(db, await createArea(db, 'region-empty'));
    const otherArea = await createArea(db, 'region-other');
    await db.insert(setupCharges).values([
      { areaId, regionName: 'Wilayah A', regionKey: regionKey('Wilayah A'), tariffType: 'LAMKOT', amount: 5000 },
      { areaId, regionName: 'Wilayah A', regionKey: regionKey('Wilayah A'), tariffType: 'NO_LAMKOT', amount: 7000 },
      { areaId, regionName: 'Wilayah B', regionKey: regionKey('Wilayah B'), tariffType: 'NO_LAMKOT', amount: 8000 },
      { areaId, regionName: 'Nonaktif', regionKey: regionKey('Nonaktif'), tariffType: 'LAMKOT', amount: 1000, status: 'INACTIVE' },
      { areaId, regionName: 'Dihapus', regionKey: regionKey('Dihapus'), tariffType: 'LAMKOT', amount: 1000, deletedAt: new Date() },
      { areaId: otherArea, regionName: 'Area Lain', regionKey: regionKey('Area Lain'), tariffType: 'LAMKOT', amount: 1000 },
    ]);
    app = await buildApp(testConfig(databaseUrl!, dir));
  });
  afterAll(async () => { await app?.close(); await client.end({ timeout: 5 }); rmSync(dir, { recursive: true, force: true }); });
  it('requires existing driver authentication', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/v1/driver/order-regions' })).statusCode).toBe(401);
  });
  it('returns only active, non-deleted master tariffs in the driver area, deduped', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/v1/driver/order-regions', headers: authHeader(driver.token) });
    expect(response.statusCode).toBe(200);
    expect(response.json().data).toEqual([
      { name: 'Wilayah A', tariff_types: ['LAMKOT', 'NO_LAMKOT'] },
      { name: 'Wilayah B', tariff_types: ['NO_LAMKOT'] },
    ]);
    const form = await app.inject({ method: 'GET', url: '/api/v1/driver/order-form', headers: authHeader(driver.token) });
    expect(form.json().data.regions).toEqual(response.json().data);
  });
  it('returns a truthful empty master, without invented fallback regions', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/v1/driver/order-regions', headers: authHeader(empty.token) });
    expect(response.statusCode).toBe(200);
    expect(response.json().data).toEqual([]);
  });
});

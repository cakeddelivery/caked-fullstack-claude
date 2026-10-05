import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { setupCharges } from '../src/db/schema.js';
import { regionKey } from '../src/modules/master/region.js';
import { authHeader, createActor, createArea, createDriver, prepareDatabase, requireTestDatabase, testConfig } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe.skipIf(!databaseUrl)('Cek Ongkir for Ops Admin (read-only price check, Owner 5 Okt 2026)', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-ongkir-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let ops: { token: string };
  let driver: { token: string };

  const call = (token: string, payload: unknown) => app.inject({ method: 'POST', url: '/api/v1/admin/shipping-check', headers: { ...authHeader(token), 'content-type': 'application/json' }, payload: JSON.stringify(payload) });

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    const areaId = await createArea(resources.db, 'OGK');
    await resources.db.insert(setupCharges).values({ areaId, regionName: 'Lamongan Kota', regionKey: regionKey('Lamongan Kota'), tariffType: 'LAMKOT', amount: 10000 });
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3021));
    ops = await createActor(resources.db, 'OPS_ADMIN', 'Ops Cek Ongkir');
    driver = await createDriver(resources.db, areaId, { bidStatus: 'OFF_BID' });
  });
  afterAll(async () => {
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('prices a destination for Ops Admin without saving anything', async () => {
    const res = await call(ops.token, { service_code: 'ED_FOOD', tariff_type: 'LAMKOT', route: 'BEDA_ARAH', destination_region: 'Lamongan Kota', order_count: 0, rain: false, round_trip: false });
    expect(res.statusCode).toBe(200);
    const data = res.json().data as { delivery_fee: number; total_amount: number; lines: { code: string }[]; window: { night: boolean; out_of_operation: boolean } };
    expect(data.delivery_fee).toBeGreaterThan(0);
    expect(data.total_amount).toBe(data.lines.reduce((sum, line) => sum + (line as { amount: number }).amount, 0));
    expect(typeof data.window.night).toBe('boolean');
  });

  it('needs a region to price a NO LAMKOT order from', async () => {
    const res = await call(ops.token, { service_code: 'ED_FOOD', tariff_type: 'NO_LAMKOT', route: 'BEDA_ARAH', destination_region: 'Lamongan Kota', order_count: 0, rain: false, round_trip: false });
    expect(res.statusCode).toBe(422);
  });

  it('is closed to drivers', async () => {
    const res = await call(driver.token, { service_code: 'ED_FOOD', tariff_type: 'LAMKOT', route: 'BEDA_ARAH', destination_region: 'Lamongan Kota', order_count: 0, rain: false, round_trip: false });
    expect(res.statusCode).toBe(403);
  });
});

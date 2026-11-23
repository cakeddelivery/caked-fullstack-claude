import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { setupCharges } from '../src/db/schema.js';
import { regionKey } from '../src/modules/master/region.js';
import { authHeader, createActor, createArea, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig, uniquePhone, withDriverParties } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe.skipIf(!databaseUrl)('Lokasi driver di tiap progress (Cak Ed, 23 Nov 2026)', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let areaId = '';
  const call = (method: 'GET' | 'POST', url: string, token: string, payload?: unknown, headers: Record<string, string> = {}) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...authHeader(token), ...headers, ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    areaId = await createArea(resources.db, 'PRL');
    await resources.db.insert(setupCharges).values({ areaId, regionName: 'Lamongan Kota', regionKey: regionKey('Lamongan Kota'), tariffType: 'LAMKOT', amount: 10000 });
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3032));
  });
  afterAll(async () => { await app?.close(); await resources.client.end(); rmSync(storageDir, { recursive: true, force: true }); });

  it('keeps the position of every progress press for admin, and never blocks a press without GPS', async () => {
    const driver = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
    const admin = await createActor(resources.db, 'OPS_ADMIN', 'prl-admin');
    const created = await call('POST', '/driver/orders', driver.token, withDriverParties({
      service_code: 'ED_SEND', customer_name: 'Pelanggan', customer_whatsapp: uniquePhone(), pickup: { address: 'Toko Berkah, Jl. Lamongrejo 12' },
      destination: { address: 'Perumahan Deltasari Blok C7', region_name: 'Lamongan Kota' }, tariff_type: 'LAMKOT', route: 'BEDA_ARAH', order_count: 1, payment_method: 'CASH_COD',
    }), idem());
    expect(created.statusCode).toBe(201);
    const id = created.json().data.id as string;
    expect((await call('POST', '/driver/orders/' + id + '/progress', driver.token, { progress_type: 'GOING_TO_PICKUP', latitude: -7.116, longitude: 112.416, accuracy_m: 12 })).statusCode).toBe(200);
    const bare = await call('POST', '/driver/orders/' + id + '/progress', driver.token, { progress_type: 'ARRIVED_PICKUP' });
    expect(bare.statusCode).toBe(200);
    // The driver's own view carries no trace of it.
    const own = await call('GET', '/driver/orders/' + id, driver.token);
    expect(JSON.stringify(own.json())).not.toContain('progress_locations');
    const detail = await call('GET', '/admin/orders/' + id, admin.token);
    expect(detail.statusCode).toBe(200);
    const rows = detail.json().data.progress_locations as { progress_type: string; latitude: number | null; accuracy_m: number | null; source: string }[];
    expect(rows.map((row) => row.progress_type)).toEqual(['GOING_TO_PICKUP', 'ARRIVED_PICKUP']);
    expect(rows[0]).toMatchObject({ latitude: -7.116, accuracy_m: 12, source: 'DRIVER' });
    expect(rows[1]).toMatchObject({ latitude: null, source: 'UNAVAILABLE' });
  });
});

import { sameSpotAnomaly } from '../src/modules/orders/service.js';
describe('Aturan lokasi sama antar progress', () => {
  it('allows Tiba, Pesanan Diambil and Menuju Tujuan at one spot, flags the neighbours around them', () => {
    expect(sameSpotAnomaly('ARRIVED_PICKUP', 'PICKED_UP', 5)).toBe(false);
    expect(sameSpotAnomaly('PICKED_UP', 'GOING_TO_CUSTOMER', 5)).toBe(false);
    expect(sameSpotAnomaly('GOING_TO_PICKUP', 'ARRIVED_PICKUP', 5)).toBe(true);
    expect(sameSpotAnomaly('GOING_TO_CUSTOMER', 'ARRIVED_CUSTOMER', 5)).toBe(true);
    expect(sameSpotAnomaly('ARRIVED_CUSTOMER', 'COMPLETED', 5)).toBe(false);
    expect(sameSpotAnomaly('GOING_TO_PICKUP', 'ARRIVED_PICKUP', 2000)).toBe(false);
  });
});

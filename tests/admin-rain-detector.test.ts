import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { areas, orderEvents, regionBoundaries, setupCharges } from '../src/db/schema.js';
import { regionKey } from '../src/modules/master/region.js';
import type { Geometry } from '../src/modules/regionmap/geo.js';
import { authHeader, createActor, createArea, createDriver, fakeSatellite, prepareDatabase, requireTestDatabase, sky, testConfig } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe.skipIf(!databaseUrl)('Charge hujan detector for Admin and Owner (Cak Ed, 29 Nov 2026)', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-rain-detector-'));
  const resources = createDatabase(databaseUrl!);
  const satellite = fakeSatellite();
  let app: Awaited<ReturnType<typeof buildApp>>;
  let ops: { token: string };
  let driver: { token: string };
  const pickupName = 'Hujan Asal Uji';
  const destinationName = 'Hujan Tujuan Uji';

  const call = (url: string, token: string, payload: unknown) => app.inject({ method: 'POST', url: '/api/v1' + url, headers: { ...authHeader(token), 'content-type': 'application/json', 'idempotency-key': crypto.randomUUID() }, payload: JSON.stringify(payload) });
  const orderBody = (extra: Record<string, unknown> = {}) => ({
    service_code: 'ED_FOOD', customer_name: 'Pelanggan Hujan', customer_whatsapp: '0812' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0'),
    pickup: { address: 'Jl. Asal No. 1', region_name: pickupName }, destination: { address: 'Jl. Tujuan No. 2', region_name: destinationName }, payment_method: 'CASH_COD', ...extra,
  });

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    const areaId = await createArea(resources.db, 'ZZZ');
    // The shared test database may hold other areas and the service area is the first by code, so the destination is priced in every active area.
    for (const area of await resources.db.select({ id: areas.id }).from(areas)) await resources.db.insert(setupCharges).values({ areaId: area.id, regionName: destinationName, regionKey: regionKey(destinationName), tariffType: 'LAMKOT', amount: 10000 }).onConflictDoNothing();
    const square: Geometry = { type: 'Polygon', coordinates: [[[112.0, -7.2], [112.02, -7.2], [112.02, -7.18], [112.0, -7.18], [112.0, -7.2]]] };
    for (const name of [pickupName, destinationName]) {
      await resources.db.insert(regionBoundaries).values({ areaId, regionKey: regionKey(name), regionName: name, geometry: square, minLng: 112.0, minLat: -7.2, maxLng: 112.02, maxLat: -7.18, status: 'ACTIVE', source: 'MANUAL', matchType: 'MANUAL', confidence: 100 });
    }
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3098), { rainSatellite: satellite });
    ops = await createActor(resources.db, 'OPS_ADMIN', 'Ops Detektor Hujan');
    driver = await createDriver(resources.db, areaId, { bidStatus: 'OFF_BID' });
  });
  afterAll(async () => {
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('reads the satellite at the pickup region and reports rain', async () => {
    satellite.now = () => sky('HERE', '2026-12-22T07:20:00Z');
    const res = await call('/admin/rain-lookup', ops.token, { pickup_region: pickupName, destination_region: destinationName });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toMatchObject({ available: true, raining: true, level: 'HERE', mm_per_hour: 3.2, observed_at: '2026-12-22T07:20:00.000Z', basis: 'PICKUP_REGION', region_name: pickupName, unmapped: [] });
  });

  it('falls back to the destination region when the pickup region has no boundary, and names the one that is missing', async () => {
    satellite.now = () => sky('NONE');
    const res = await call('/admin/rain-lookup', ops.token, { pickup_region: 'Region Tanpa Peta', destination_region: destinationName });
    expect(res.json().data).toMatchObject({ available: true, raining: false, basis: 'DESTINATION_REGION', unmapped: ['Region Tanpa Peta'] });
    const none = await call('/admin/rain-lookup', ops.token, { pickup_region: 'Region Tanpa Peta', destination_region: 'Region Tanpa Peta' });
    expect(none.json().data).toMatchObject({ available: false, raining: false, basis: null, unmapped: ['Region Tanpa Peta'] });
  });

  it('reads the map pin when Cek Ongkir gives one', async () => {
    satellite.now = (latitude, longitude) => sky(latitude === -7.5 && longitude === 112.5 ? 'HERE' : 'NONE');
    const res = await call('/admin/rain-lookup', ops.token, { latitude: -7.5, longitude: 112.5, destination_region: destinationName });
    expect(res.json().data).toMatchObject({ available: true, raining: true, basis: 'POINT' });
  });

  it('says the weather is unavailable instead of guessing', async () => {
    satellite.now = () => sky(null);
    const res = await call('/admin/rain-lookup', ops.token, { destination_region: destinationName });
    expect(res.json().data).toMatchObject({ available: false, raining: false, level: null, basis: 'DESTINATION_REGION' });
  });

  it('is closed to drivers', async () => {
    expect((await call('/admin/rain-lookup', driver.token, { destination_region: destinationName })).statusCode).toBe(403);
  });

  it('prices the rain charge into the manual order when the satellite sees rain, and keeps the reading on the order', async () => {
    satellite.now = () => sky('HERE');
    const dry = (await call('/admin/orders/quote', ops.token, { service_code: 'ED_FOOD', destination_region: destinationName })).json().data as { total_amount: number };
    const wet = (await call('/admin/orders/quote', ops.token, { service_code: 'ED_FOOD', destination_region: destinationName, rain: true })).json().data as { total_amount: number };
    expect(wet.total_amount).toBe(dry.total_amount + 3000);
    const created = await call('/admin/orders', ops.token, orderBody({ rain: true }));
    expect(created.statusCode, created.body).toBe(201);
    const [event] = await resources.db.select().from(orderEvents).where(and(eq(orderEvents.orderId, created.json().data.id), eq(orderEvents.eventType, 'order.rain_admin')));
    expect(event!.metadata).toMatchObject({ rain: true, reason: null, weather: { level: 'HERE', raining: true, basis: 'PICKUP_REGION' } });
  });

  it('needs a reason to switch the charge on when the rain is only nearby, when it is dry and when there is no data', async () => {
    for (const level of ['NEAR', 'NONE', null] as const) {
      satellite.now = () => sky(level);
      const refused = await call('/admin/orders', ops.token, orderBody({ rain: true }));
      expect(refused.statusCode).toBe(422);
      expect(refused.json().error.code).toBe('RAIN_REASON_REQUIRED');
    }
    const accepted = await call('/admin/orders', ops.token, orderBody({ rain: true, rain_reason: 'Hujan deras di lokasi menurut pelanggan' }));
    expect(accepted.statusCode).toBe(201);
  });
});

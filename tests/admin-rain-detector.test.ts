import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { areas, orderEvents, regionBoundaries, setupCharges } from '../src/db/schema.js';
import { regionKey } from '../src/modules/master/region.js';
import type { Geometry } from '../src/modules/regionmap/geo.js';
import { authHeader, createActor, createArea, createDriver, prepareDatabase, requireTestDatabase, testConfig } from './helpers.js';

const databaseUrl = requireTestDatabase();

/** An Open-Meteo answer whose newest finished slot carries `mm` of rain, in the shape rainFromForecast reads. */
function forecast(mm: number): unknown {
  const now = Date.now();
  const slot = (offsetMin: number) => new Date(now + offsetMin * 60_000).toISOString().slice(0, 16);
  return { utc_offset_seconds: 0, minutely_15: { time: [slot(-45), slot(-30), slot(-15)], precipitation: [mm, mm, mm] }, hourly: { time: [slot(30)], precipitation: [mm] }, current: { weather_code: 0 } };
}

describe.skipIf(!databaseUrl)('Charge hujan detector for Admin and Owner (Cak Ed, 29 Nov 2026)', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-rain-detector-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let ops: { token: string };
  let driver: { token: string };
  const pickupName = 'Hujan Asal Uji';
  const destinationName = 'Hujan Tujuan Uji';

  const call = (url: string, token: string, payload: unknown) => app.inject({ method: 'POST', url: '/api/v1' + url, headers: { ...authHeader(token), 'content-type': 'application/json', 'idempotency-key': crypto.randomUUID() }, payload: JSON.stringify(payload) });
  const stubWeather = (mm: number | null) => vi.stubGlobal('fetch', vi.fn(async () => (mm === null ? new Response('x', { status: 500 }) : new Response(JSON.stringify(forecast(mm)), { status: 200 }))));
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
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3098));
    ops = await createActor(resources.db, 'OPS_ADMIN', 'Ops Detektor Hujan');
    driver = await createDriver(resources.db, areaId, { bidStatus: 'OFF_BID' });
  });
  afterEach(() => { vi.unstubAllGlobals(); });
  afterAll(async () => {
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('reads the weather at the pickup region and reports rain', async () => {
    stubWeather(1);
    const res = await call('/admin/rain-lookup', ops.token, { pickup_region: pickupName, destination_region: destinationName });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toMatchObject({ available: true, raining: true, basis: 'PICKUP_REGION' });
  });

  it('falls back to the destination region when the pickup region has no boundary', async () => {
    stubWeather(0);
    const res = await call('/admin/rain-lookup', ops.token, { pickup_region: 'Region Tanpa Peta', destination_region: destinationName });
    expect(res.json().data).toMatchObject({ available: true, raining: false, basis: 'DESTINATION_REGION' });
  });

  it('says the weather is unavailable instead of guessing', async () => {
    stubWeather(null);
    const res = await call('/admin/rain-lookup', ops.token, { destination_region: destinationName });
    expect(res.json().data).toMatchObject({ available: false, raining: false });
  });

  it('is closed to drivers', async () => {
    expect((await call('/admin/rain-lookup', driver.token, { destination_region: destinationName })).statusCode).toBe(403);
  });

  it('prices the rain charge into the manual order when the reading says rain', async () => {
    stubWeather(1);
    const dry = (await call('/admin/orders/quote', ops.token, { service_code: 'ED_FOOD', destination_region: destinationName })).json().data as { total_amount: number };
    const wet = (await call('/admin/orders/quote', ops.token, { service_code: 'ED_FOOD', destination_region: destinationName, rain: true })).json().data as { total_amount: number };
    expect(wet.total_amount).toBeGreaterThanOrEqual(dry.total_amount);
    const created = await call('/admin/orders', ops.token, orderBody({ rain: true }));
    expect(created.statusCode).toBe(201);
    const [event] = await resources.db.select().from(orderEvents).where(eq(orderEvents.orderId, created.json().data.id));
    expect(event).toBeTruthy();
  });

  it('needs a reason to switch the charge on when the weather is dry or missing', async () => {
    stubWeather(0);
    const refused = await call('/admin/orders', ops.token, orderBody({ rain: true }));
    expect(refused.statusCode).toBe(422);
    expect(refused.json().error.code).toBe('RAIN_REASON_REQUIRED');
    const accepted = await call('/admin/orders', ops.token, orderBody({ rain: true, rain_reason: 'Hujan deras di lokasi menurut pelanggan' }));
    expect(accepted.statusCode).toBe(201);
  });
});

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { appSettings, setupCharges } from '../src/db/schema.js';
import { regionKey } from '../src/modules/master/region.js';
import { loadPricingContext } from '../src/modules/pricing/context.js';
import { regionTariffFee, ROUTE_FARE_KEY, routeBaseFare, routeDeliveryFee } from '../src/modules/pricing/route-fare.js';
import { authHeader, createActor, createArea, idem, prepareDatabase, requireTestDatabase, testConfig } from './helpers.js';

describe('Ongkir Rute OSRM: rumus', () => {
  const config = { per_km: 1950, minimum: 7000 };
  it('membulatkan ke atas kelipatan Rp1.000 dan menjaga minimum', () => {
    expect(routeBaseFare(1, config)).toBe(7000);
    expect(routeBaseFare(10, config)).toBe(20000); // 19.500 naik ke 20.000
    expect(routeBaseFare(3.1, { per_km: 2000, minimum: 0 })).toBe(7000); // 6.200 naik ke 7.000 (6.100 jadi 7.000)
    expect(routeBaseFare(40.9, config)).toBe(80000); // 79.755
  });
  it('mengalikan pengali layanan lalu membulatkan ke atas', () => {
    expect(routeDeliveryFee(9000, { fareRatio: 1.5, minimumFare: 7000 })).toBe(14000);
    expect(routeDeliveryFee(5000, { fareRatio: 1, minimumFare: 7000 })).toBe(7000);
  });
});

const databaseUrl = requireTestDatabase();
describe.skipIf(!databaseUrl)('Ongkir Rute OSRM: layar uji Cek Ongkir', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-route-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let owner: { token: string };
  let areaId = '';
  const calls: string[] = [];
  let osrmDown = false;
  const fetcher = (async (url: string | URL | Request) => {
    calls.push(String(url));
    if (osrmDown) throw new Error('jaringan putus');
    return new Response(JSON.stringify({ code: 'Ok', routes: [{ distance: 12_345, duration: 1_500 }] }), { status: 200 });
  }) as unknown as typeof fetch;
  const call = (method: 'GET' | 'POST' | 'PUT', url: string, token: string, payload?: unknown) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...authHeader(token), ...idem(), ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    areaId = await createArea(resources.db, 'ZRTF'); // sorts last, so it never becomes the first active area other test files rely on
    await resources.db.insert(setupCharges).values([
      { areaId, regionName: 'Kota Rute', regionKey: regionKey('Kota Rute'), tariffType: 'NO_LAMKOT', amount: 7000 },
      { areaId, regionName: 'Desa Jauh Rute', regionKey: regionKey('Desa Jauh Rute'), tariffType: 'NO_LAMKOT', amount: 20000 },
    ]);
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3319), { routeFetcher: fetcher });
    owner = await createActor(resources.db, 'OWNER', 'Owner Rute', { type: 'GLOBAL' }, { elevated: true });
  });
  afterAll(async () => {
    await resources.db.delete(appSettings).where(eq(appSettings.key, ROUTE_FARE_KEY));
    await app?.close();
    rmSync(storageDir, { recursive: true, force: true });
  });

  const body = { from: { latitude: -7.1186, longitude: 112.4166 }, to: { latitude: -7.2, longitude: 112.5 }, service_code: 'ED_FOOD' };

  it('menghitung jarak jalan dan ongkir rute dengan pengaturan bawaan', async () => {
    const res = await call('POST', '/admin/route-fare/test', owner.token, body);
    expect(res.statusCode).toBe(200);
    const data = res.json().data;
    expect(data.distance_km).toBe(12.35);
    expect(data.per_km).toBe(1950);
    expect(data.base_fare % 1000).toBe(0);
    expect(data.base_fare).toBe(25000); // 12,35 km x 1.950 = 24.082 naik ke 25.000
    expect(calls.at(-1)).toContain('112.4166,-7.1186;112.5,-7.2');
  });

  it('membandingkan dengan tarif region NO LAMKOT dua region', async () => {
    const context = await loadPricingContext(resources.db, areaId, 'ED_FOOD');
    const both = regionTariffFee(context, 'Kota Rute', 'Desa Jauh Rute');
    expect(both.note).toBeNull();
    expect(both.fee).toBeGreaterThanOrEqual(20000);
    expect(both.fee! % 1000).toBe(0);
    expect(regionTariffFee(context, 'Kota Rute', 'Tidak Ada Rute').fee).toBeNull();
  });

  it('pengaturan tarif per km disimpan dan dipakai berikutnya', async () => {
    const saved = await call('PUT', '/admin/settings/route-fare', owner.token, { per_km: 2000, minimum: 8000, osrm_url: 'https://osrm.example.test' });
    expect(saved.statusCode).toBe(200);
    const res = await call('POST', '/admin/route-fare/test', owner.token, body);
    expect(res.json().data.base_fare).toBe(25000); // 12,35 x 2.000 = 24.700 naik ke 25.000
    expect(res.json().data.minimum).toBe(8000);
    expect(calls.at(-1)).toContain('https://osrm.example.test/route/v1/driving/');
    expect((await call('PUT', '/admin/settings/route-fare', owner.token, { per_km: 2000, minimum: 7500, osrm_url: 'https://osrm.example.test' })).statusCode).toBe(400);
  });

  it('server OSRM mati: pesan jelas, bukan error server', async () => {
    osrmDown = true;
    const res = await call('POST', '/admin/route-fare/test', owner.token, body);
    expect(res.statusCode).toBe(502);
    expect(res.json().error.code).toBe('ROUTE_UNAVAILABLE');
    osrmDown = false;
  });
});

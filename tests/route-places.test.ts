import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { areas, geofenceConfigs, regionBoundaries, setupCharges } from '../src/db/schema.js';
import { regionKey } from '../src/modules/master/region.js';
import { extraByRoute } from '../src/modules/pricing/route-places.js';
import type { PricingRules } from '../src/modules/pricing/quote.js';
import { authHeader, createActor, createArea, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig } from './helpers.js';

const rules = (ratio: number, surcharge: number): PricingRules => ({
  service: { id: 's', code: 'ED_SEND', name: 'Ed Send', fareRatio: ratio, minimumFare: 7000, sameDirectionSurcharge: surcharge, active: true },
  commission: { ruleId: 'c', percent: 15 }, charges: {}, quantityTiers: [],
} as unknown as PricingRules);

describe('Banyak tempat: nominal per Rute terhadap tujuan terakhir', () => {
  it('Beda arah = tarif tempat x Pengali, Searah = 50% tarif, Sejalan = Tambahan Sejalan', () => {
    expect(extraByRoute('BEDA_ARAH', 30000, 20000, rules(1, 0))).toBe(20000);
    expect(extraByRoute('SEARAH', 30000, 20000, rules(1, 0))).toBe(10000);
    expect(extraByRoute('SEJALAN', 30000, 20000, rules(1, 0))).toBe(0);
    expect(extraByRoute('SEJALAN', 30000, 20000, rules(1, 4000))).toBe(4000);
    expect(extraByRoute('BEDA_ARAH', 30000, 15000, rules(1.5, 0))).toBe(23000); // 15.000 x 1,5 = 22.500 naik ke 23.000
  });
});

const databaseUrl = requireTestDatabase();
describe.skipIf(!databaseUrl)('Banyak tempat: analisis Cek Ongkir', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-places-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let owner: { token: string };
  const call = (url: string, payload: unknown) => app.inject({ method: 'POST', url: '/api/v1' + url, headers: { ...authHeader(owner.token), ...idem(), 'content-type': 'application/json' }, payload: JSON.stringify(payload) });
  const square = (lng: number, lat: number) => ({ type: 'Polygon' as const, coordinates: [[[lng, lat], [lng + 0.02, lat], [lng + 0.02, lat + 0.02], [lng, lat + 0.02], [lng, lat]]] });
  // OSRM stand-in: road distance = straight-line distance, so the simpang equals the geometric offset.
  const metres = (a: [number, number], b: [number, number]): number => Math.hypot((a[0] - b[0]) * 111_195 * Math.cos(-7.1 * Math.PI / 180), (a[1] - b[1]) * 111_195);
  const seen: string[] = [];
  const fetcher = (async (url: string | URL | Request) => {
    const text = String(url);
    const points = text.split('/driving/')[1]!.split('?')[0]!.split(';').map((pair) => pair.split(',').map(Number) as [number, number]);
    if (text.includes('/table/')) return new Response(JSON.stringify({ code: 'Ok', distances: points.map((a) => points.map((b) => metres(a, b))), sources: points.map(() => ({ distance: 3 })) }), { status: 200 });
    seen.push(text);
    const legs = points.slice(1).map((point, index) => ({ distance: metres(points[index]!, point), duration: 600 }));
    return new Response(JSON.stringify({ code: 'Ok', routes: [{ distance: legs.reduce((sum, leg) => sum + leg.distance, 0), duration: 600 * legs.length, legs, geometry: { coordinates: points } }] }), { status: 200 });
  }) as unknown as typeof fetch;
  const REGIONS: [string, number, number, 'LAMKOT' | 'NO_LAMKOT', number][] = [
    ['Kota Plc Uji', 112.90, -7.10, 'LAMKOT', 7000],
    ['Desa Nol Plc', 113.00, -7.10, 'NO_LAMKOT', 10000],
    ['Desa Jalan Plc', 113.10, -7.10, 'NO_LAMKOT', 15000], ['Desa Miring Plc', 113.10, -7.05, 'NO_LAMKOT', 20000],
    ['Desa Tegak Plc', 113.00, -7.00, 'NO_LAMKOT', 25000], ['Desa Ujung Plc', 113.20, -7.10, 'NO_LAMKOT', 30000],
  ];
  const cleanup = async (): Promise<void> => {
    const keys = REGIONS.map(([name]) => regionKey(name));
    await resources.db.delete(regionBoundaries).where(inArray(regionBoundaries.regionKey, keys));
    await resources.db.delete(setupCharges).where(inArray(setupCharges.regionKey, keys));
  };
  beforeAll(async () => {
    await prepareDatabase(resources.db);
    // The analysis prices by the first active area (same as Cek Ongkir), so the test regions go there; their names are unique.
    await createArea(resources.db, 'ZRPL');
    const [firstArea] = await resources.db.select({ id: areas.id }).from(areas).where(and(eq(areas.status, 'ACTIVE'), isNull(areas.deletedAt))).orderBy(areas.code).limit(1);
    const areaId = firstArea!.id;
    // Another test file may leave a geofence (titik nol) on this shared area; the 0 point of these tests must be the origin.
    await resources.db.delete(geofenceConfigs).where(eq(geofenceConfigs.areaId, areaId));
    await cleanup();
    for (const [name, lng, lat, type, amount] of REGIONS) {
      await resources.db.insert(setupCharges).values({ areaId, regionName: name, regionKey: regionKey(name), tariffType: type, amount });
      await resources.db.insert(regionBoundaries).values({ areaId, regionKey: regionKey(name), regionName: name, geometry: square(lng, lat) as never, minLng: lng, minLat: lat, maxLng: lng + 0.02, maxLat: lat + 0.02, status: 'ACTIVE', source: 'MANUAL', matchType: 'MANUAL', confidence: 100 });
    }
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3322), { routeFetcher: fetcher });
    owner = await createActor(resources.db, 'OWNER', 'Owner Tempat', { type: 'GLOBAL' }, { elevated: true });
  });
  afterAll(async () => { await cleanup(); await app?.close(); rmSync(storageDir, { recursive: true, force: true }); });

  it('tujuan terakhir = ongkir tertinggi; tiap tempat dinilai terhadap jalur 0 ke C, jumlah tempat bebas', async () => {
    const res = await call('/admin/route-places/analyze', {
      service_code: 'ED_SEND', origin: { region_name: 'Desa Nol Plc' }, destination: { region_name: 'Desa Jalan Plc' },
      extras: [{ region_name: 'Desa Miring Plc' }, { region_name: 'Desa Tegak Plc' }, { region_name: 'Desa Ujung Plc' }],
    });
    expect(res.json(), JSON.stringify(res.json())).toMatchObject({ data: expect.anything() });
    const data = res.json().data;
    expect(data.final_destination).toMatchObject({ region: 'Desa Ujung Plc', tariff: 30000 });
    expect(data.destination_region).toBe('Desa Ujung Plc');
    expect(data.tariff_type).toBe('NO_LAMKOT');
    const byRegion = Object.fromEntries(data.places.map((row: { region: string }) => [row.region, row]));
    expect(byRegion['Desa Jalan Plc']).toMatchObject({ route: 'SEJALAN', final_destination: false }); // di jalur 0 ke C
    expect(byRegion['Desa Miring Plc'].route).toBe('SEARAH'); // simpang jauh, sudut sekitar 26 derajat
    expect(byRegion['Desa Tegak Plc'].route).toBe('BEDA_ARAH'); // sudut 90 derajat
    expect(byRegion['Desa Ujung Plc'].final_destination).toBe(true);
    expect(data.extra_stops).toBe(3);
    expect(data.extra_stop_amount).toBe(data.places.filter((row: { final_destination: boolean }) => !row.final_destination).reduce((sum: number, row: { amount: number }) => sum + row.amount, 0));
    expect(data.geometry).not.toBeNull();
    // Jalur digambar lewat semua tempat: titik nol, tempat-tempat menurut urutan di jalan, lalu C.
    expect(data.waypoints.length).toBe(5);
    expect(data.waypoints[0].key).toBe('P0');
    expect(data.waypoints[4].key).toBe(data.final_destination.key);
    expect(data.legs).toHaveLength(4);
    // Layanan motor menghindari tol (exclude=motorway) dan memakai server motor; ED_CAR tidak mengecualikan apa pun.
    expect(data.avoid).toBe('motorway');
    expect(data.exclude_applied).toBe(true);
    expect(seen.some((url) => url.includes('/route/v1/') && url.includes('exclude=motorway'))).toBe(true);
    const car = await call('/admin/route-places/analyze', { service_code: 'ED_CAR', origin: { region_name: 'Desa Nol Plc' }, destination: { region_name: 'Desa Ujung Plc' }, extras: [{ region_name: 'Desa Tegak Plc' }] });
    expect(car.json().data.avoid).toBeNull();
  });
  it('driver mendapat saran Rute dari region saja', async () => {
    const [firstArea] = await resources.db.select({ id: areas.id }).from(areas).where(and(eq(areas.status, 'ACTIVE'), isNull(areas.deletedAt))).orderBy(areas.code).limit(1);
    const driver = await createDriver(resources.db, firstArea!.id);
    const res = await app.inject({ method: 'POST', url: '/api/v1/driver/orders/route-suggest', headers: { ...authHeader(driver.token), ...idem(), 'content-type': 'application/json' }, payload: JSON.stringify({ service_code: 'ED_SEND', origin_region: 'Desa Nol Plc', destination_region: 'Desa Ujung Plc', extra_regions: ['Desa Jalan Plc', 'Desa Tegak Plc'] }) });
    expect(res.statusCode).toBe(200);
    const extras = Object.fromEntries(res.json().data.extras.map((row: { region: string }) => [row.region, row]));
    expect(extras['Desa Jalan Plc'].route).toBe('SEJALAN');
    expect(extras['Desa Tegak Plc'].route).toBe('BEDA_ARAH');
    expect(extras['Desa Ujung Plc']?.final_destination ?? true).toBe(true);
    const denied = await call('/driver/orders/route-suggest', { service_code: 'ED_SEND', origin_region: 'Desa Nol Plc', destination_region: 'Desa Ujung Plc' });
    expect(denied.statusCode).toBeGreaterThanOrEqual(400);
  });
  it('titik nol area dipakai sebagai 0 bila asal NO LAMKOT', async () => {
    const [firstArea] = await resources.db.select({ id: areas.id }).from(areas).where(and(eq(areas.status, 'ACTIVE'), isNull(areas.deletedAt))).orderBy(areas.code).limit(1);
    await resources.db.delete(geofenceConfigs).where(eq(geofenceConfigs.areaId, firstArea!.id));
    const [fence] = await resources.db.insert(geofenceConfigs).values({ areaId: firstArea!.id, name: 'Titik Nol Uji', latitude: '-7.100000', longitude: '112.990000', radiusM: 5000 }).returning();
    try {
      const body = { service_code: 'ED_SEND', origin: { region_name: 'Desa Nol Plc' }, destination: { region_name: 'Desa Ujung Plc' }, extras: [{ region_name: 'Desa Jalan Plc' }] };
      const data = (await call('/admin/route-places/analyze', body)).json().data;
      expect(data.zero).toBe('AREA');
      expect(data.waypoints[0].label).toBe('Titik Nol Area');
      const lamkot = (await call('/admin/route-places/analyze', { ...body, origin: { region_name: 'Kota Plc Uji' } })).json().data;
      expect(lamkot.zero).toBe('ASAL');
    } finally { await resources.db.delete(geofenceConfigs).where(eq(geofenceConfigs.id, fence!.id)); }
  });
  it('tempat LAMKOT juga ikut digambar di jalur', async () => {
    const res = await call('/admin/route-places/analyze', { service_code: 'ED_SEND', origin: { region_name: 'Desa Nol Plc' }, destination: { region_name: 'Desa Ujung Plc' }, extras: [{ region_name: 'Kota Plc Uji' }, { region_name: 'Desa Tegak Plc' }] });
    expect(res.statusCode).toBe(200);
    const keys = res.json().data.waypoints.map((item: { key: string }) => item.key);
    expect(keys).toContain('X1');
    expect(keys).toContain('X2');
    expect(res.json().data.legs).toHaveLength(keys.length - 1);
  });
  it('tujuan LAMKOT bukan charge, tempat tambahan LAMKOT tetap Tambah Tempat', async () => {
    const res = await call('/admin/route-places/analyze', { service_code: 'ED_SEND', origin: { region_name: 'Desa Nol Plc' }, destination: { region_name: 'Kota Plc Uji' }, extras: [{ region_name: 'Desa Ujung Plc' }, { region_name: 'Kota Plc Uji' }] });
    expect(res.statusCode).toBe(200);
    const places = res.json().data.places as { key: string; amount: number; note: string }[];
    expect(places.find((row) => row.key === 'D0')).toMatchObject({ amount: 0, note: 'Tujuan LAMKOT (Bukan Charge)' });
    expect(places.find((row) => row.key === 'X2')!.amount).toBeGreaterThan(0);
    expect(res.json().data.extra_stops).toBe(1);
  });
  it('order yang seluruhnya LAMKOT tetap menggambar jalur lewat semua tempat', async () => {
    const res = await call('/admin/route-places/analyze', { service_code: 'ED_SEND', origin: { region_name: 'Kota Plc Uji' }, destination: { region_name: 'Kota Plc Uji' }, extras: [{ region_name: 'Kota Plc Uji' }] });
    expect(res.statusCode).toBe(200);
    const data = res.json().data;
    expect(data.geometry).not.toBeNull();
    expect(data.waypoints.map((item: { key: string }) => item.key)).toEqual(['P0', 'X1', 'D0']);
  });
  it('koreksi HRD menggantikan saran Rute dan mengubah nominal', async () => {
    const body = (route?: string) => ({ service_code: 'ED_SEND', origin: { region_name: 'Desa Nol Plc' }, destination: { region_name: 'Desa Ujung Plc' }, extras: [{ region_name: 'Desa Tegak Plc', ...(route ? { route } : {}) }] });
    const auto = (await call('/admin/route-places/analyze', body())).json().data.places[1];
    const fixed = (await call('/admin/route-places/analyze', body('SEJALAN'))).json().data.places[1];
    expect(auto.route).toBe('BEDA_ARAH');
    expect(fixed).toMatchObject({ route: 'SEJALAN', suggested_route: 'BEDA_ARAH', note: 'Rute Dikoreksi' });
    expect(fixed.amount).toBeLessThan(auto.amount);
  });
  it('titik koordinat dikenali regionnya dari Peta Region; order LAMKOT memakai tujuan terjauh sebagai dasar', async () => {
    const res = await call('/admin/route-places/analyze', {
      service_code: 'ED_SEND', origin: { latitude: -7.09, longitude: 112.91 }, destination: { region_name: 'Kota Plc Uji' },
      extras: [{ latitude: -7.09, longitude: 113.21 }, { region_name: 'Kota Plc Uji' }],
    });
    expect(res.json(), JSON.stringify(res.json())).toHaveProperty('data');
    const data = res.json().data;
    expect(data.origin).toMatchObject({ region: 'Kota Plc Uji', region_source: 'POINT' });
    expect(data.tariff_type).toBe('LAMKOT');
    expect(data.destination_region).toBe('Kota Plc Uji');
    expect(data.base_region).toBe('Desa Ujung Plc');
    expect(data.places[1]).toMatchObject({ region: 'Desa Ujung Plc', region_source: 'POINT', final_destination: true });
    expect(data.places[2]).toMatchObject({ tariff_type: 'LAMKOT' });
  });
  it('region tanpa tarif ditolak dengan pesan jelas', async () => {
    const res = await call('/admin/route-places/analyze', { service_code: 'ED_SEND', origin: { region_name: 'Desa Nol Plc' }, destination: { region_name: 'Desa Tak Ada' }, extras: [] });
    expect(res.statusCode).toBe(422);
  });
});

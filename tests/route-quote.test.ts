import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { createDatabase } from '../src/db/client.js';
import { appSettings, geofenceConfigs, setupCharges } from '../src/db/schema.js';
import { loadPricingContext } from '../src/modules/pricing/context.js';
import { computeQuote } from '../src/modules/pricing/quote.js';
import { regionKey } from '../src/modules/master/region.js';
import { routeFareBasis, tripRouteLine } from '../src/modules/pricing/route-quote.js';
import { ROUTE_FARE_KEY } from '../src/modules/pricing/route-fare.js';
import { createArea, prepareDatabase, requireTestDatabase } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe.skipIf(!databaseUrl)('Ongkir rute marketplace: titik nol, asal, tujuan', () => {
  const resources = createDatabase(databaseUrl!);
  let areaId = '';
  const urls: string[] = [];
  let down = false;
  // Every OSRM call is 10 km, so a trip titik nol -> asal -> tujuan is 20 km.
  const fetcher = (async (url: string | URL | Request) => {
    urls.push(String(url));
    if (down) throw new Error('jaringan putus');
    return new Response(JSON.stringify({ code: 'Ok', routes: [{ distance: 10_000, duration: 900, geometry: { coordinates: [[112.4, -7.1], [112.5, -7.2]] } }] }), { status: 200 });
  }) as unknown as typeof fetch;
  const at = (latitude: number, longitude: number) => ({ latitude, longitude });

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    areaId = await createArea(resources.db, 'ZRQT');
    await resources.db.insert(geofenceConfigs).values({ areaId, name: 'Alun-alun', latitude: '-7.119400', longitude: '112.409400', radiusM: 60000 });
    await resources.db.insert(setupCharges).values([
      { areaId, regionName: 'Kota Q', regionKey: regionKey('Kota Q'), tariffType: 'LAMKOT', amount: 7000 },
      { areaId, regionName: 'Kota Q Dua', regionKey: regionKey('Kota Q Dua'), tariffType: 'LAMKOT', amount: 7000 },
      { areaId, regionName: 'Desa Q', regionKey: regionKey('Desa Q'), tariffType: 'NO_LAMKOT', amount: 20000 },
      { areaId, regionName: 'Desa Mahal Q', regionKey: regionKey('Desa Mahal Q'), tariffType: 'NO_LAMKOT', amount: 40000 },
    ]);
  });
  afterAll(async () => {
    await resources.db.delete(appSettings).where(eq(appSettings.key, ROUTE_FARE_KEY));
    await resources.db.delete(geofenceConfigs).where(eq(geofenceConfigs.areaId, areaId));
    await resources.client.end();
  });

  it('menjumlah jarak titik nol ke asal dan asal ke tujuan, profil motor, dibulatkan ke atas', async () => {
    const context = await loadPricingContext(resources.db, areaId, 'ED_BIKE');
    const basis = await routeFareBasis(resources.db, areaId, 'ED_BIKE', context.rates, { pickup: { ...at(-7.15, 112.45), region_name: 'Desa Q' }, destination: { ...at(-7.2, 112.5), region_name: 'Desa Q' } }, fetcher);
    expect(basis).not.toBeNull();
    expect(urls).toHaveLength(3); // titik nol -> asal, asal -> tujuan, plus titik nol -> tujuan for the 10% lock check
    expect(urls[0]).toContain('112.4094,-7.1194;112.45,-7.15'); // titik nol -> asal
    expect(urls[1]).toContain('112.45,-7.15;112.5,-7.2'); // asal -> tujuan
    expect(basis!.info).toMatchObject({ basis: 'ROUTE', profile: 'MOTOR', distance_km: 20 });
    expect(basis!.base).toBe(39000); // 20 km x 1.950
    expect(basis!.base % 1000).toBe(0);
  });

  it('ongkir memakai dasar rute dan tetap menerapkan Pengali layanan; wilayah tak bertarif tidak menghalangi', async () => {
    const context = await loadPricingContext(resources.db, areaId, 'ED_BIKE');
    const quote = computeQuote({ tariff_type: 'LAMKOT', route: 'BEDA_ARAH', destination_region: 'Desa Belum Bertarif', order_count: 0, extra_stops: 0, waiting_minutes: 0, rain: false, round_trip: false, route_base: 39000, night: false, out_of_operation: false }, context.rates, context.rules);
    expect(quote.deliveryFee).toBeGreaterThanOrEqual(39000);
    expect(quote.deliveryFee % 1000).toBe(0);
    expect(quote.snapshot.base_amount).toBe(39000);
  });

  it('perjalanan LAMKOT ke LAMKOT tetap tarif flat kota; satu sisi NO LAMKOT memakai rute', async () => {
    const context = await loadPricingContext(resources.db, areaId, 'ED_BIKE');
    const before = urls.length;
    expect(await routeFareBasis(resources.db, areaId, 'ED_BIKE', context.rates, { pickup: { ...at(-7.12, 112.41), region_name: 'Kota Q' }, destination: { ...at(-7.13, 112.42), region_name: 'Kota Q Dua' } }, fetcher)).toBeNull();
    expect(urls.length).toBe(before);
    expect(await routeFareBasis(resources.db, areaId, 'ED_BIKE', context.rates, { pickup: { ...at(-7.12, 112.41), region_name: 'Kota Q' }, destination: { ...at(-7.2, 112.5), region_name: 'Desa Q' } }, fetcher)).not.toBeNull();
  });

  it('region NO LAMKOT yang tarifnya menyimpang lebih dari 10% dari rumus dikunci ke tarif region', async () => {
    const context = await loadPricingContext(resources.db, areaId, 'ED_BIKE');
    // Each OSRM call is 10 km = Rp20.000 by the formula: Desa Q (Rp20.000) is in step, Desa Mahal Q (Rp40.000) is locked.
    const locked = await routeFareBasis(resources.db, areaId, 'ED_BIKE', context.rates, { pickup: { ...at(-7.15, 112.45), region_name: 'Desa Q' }, destination: { ...at(-7.2, 112.5), region_name: 'Desa Mahal Q' } }, fetcher);
    expect(locked).toBeNull();
    const lockedPickup = await routeFareBasis(resources.db, areaId, 'ED_BIKE', context.rates, { pickup: { ...at(-7.15, 112.45), region_name: 'Desa Mahal Q' }, destination: { ...at(-7.2, 112.5), region_name: 'Desa Q' } }, fetcher);
    expect(lockedPickup).toBeNull();
  });

  it('layanan Car memakai alamat OSRM mobil; OSRM mati atau tanpa titik nol berarti tarif region', async () => {
    await resources.db.insert(appSettings).values({ key: ROUTE_FARE_KEY, value: { per_km: 1950, minimum: 7000, osrm_url: 'http://umum.test', osrm_car_url: 'http://mobil.test', osrm_motor_url: 'http://motor.test' } }).onConflictDoUpdate({ target: appSettings.key, set: { value: { per_km: 1950, minimum: 7000, osrm_url: 'http://umum.test', osrm_car_url: 'http://mobil.test', osrm_motor_url: 'http://motor.test' } } });
    const context = await loadPricingContext(resources.db, areaId, 'ED_CAR');
    const points = { pickup: { ...at(-7.15, 112.45), region_name: 'Desa Q' }, destination: { ...at(-7.2, 112.5), region_name: 'Desa Q' } };
    urls.length = 0;
    const car = await routeFareBasis(resources.db, areaId, 'ED_CAR', context.rates, points, fetcher);
    expect(urls.every((url) => url.startsWith('http://mobil.test'))).toBe(true);
    expect(car!.info).toMatchObject({ profile: 'CAR' });
    down = true;
    expect(await routeFareBasis(resources.db, areaId, 'ED_CAR', context.rates, points, fetcher)).toBeNull();
    down = false;
    const withoutZero = await createArea(resources.db, 'ZRQU');
    expect(await routeFareBasis(resources.db, withoutZero, 'ED_CAR', context.rates, points, fetcher)).toBeNull();
  });
  it('draws the trip line on the map whatever the fare basis, and gives null when the route server is down', async () => {
    const line = await tripRouteLine(resources.db, 'ED_BIKE', at(-7.15, 112.45), at(-7.2, 112.5), fetcher);
    expect(line).toMatchObject({ distance_km: 10 });
    expect(line!.geometry.length).toBeGreaterThan(1);
    down = true;
    expect(await tripRouteLine(resources.db, 'ED_BIKE', at(-7.15, 112.45), at(-7.2, 112.5), fetcher)).toBeNull();
    down = false;
  });
});

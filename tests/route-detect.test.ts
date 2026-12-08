import { afterAll, beforeAll, describe('Searah dibatasi belokan 20% (Cak Ed, 8 Des 2026)', () => {
  it('sudut sempit tetap Beda arah bila belokan lebih dari 20% jarak 0 ke C', () => {
    expect(classifyRoute(5500, 38, 25000)).toMatchObject({ route: 'BEDA_ARAH', rule: 'BEDA_ARAH_BELOK_JAUH' });
    expect(classifyRoute(1244, 29.4, 25000)).toMatchObject({ route: 'SEARAH' });
    expect(classifyRoute(5000, 30, 25000)).toMatchObject({ route: 'SEARAH' });
    expect(classifyRoute(80, 80, 25000)).toMatchObject({ route: 'SEJALAN' });
  });
});

describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { appSettings, regionBoundaries } from '../src/db/schema.js';
import { regionKey } from '../src/modules/master/region.js';
import { ROUTE_FARE_KEY } from '../src/modules/pricing/route-fare.js';
import { authHeader, createActor, createArea, idem, prepareDatabase, requireTestDatabase, testConfig } from './helpers.js';
import { bearingAngle, classifyRoute, detectRoute, osrmUrlFor, straightOffsetMeters } from '../src/modules/pricing/route-detect.js';

const o = { latitude: -7.1, longitude: 112.4 };
// ~111 m per 0.001 derajat lintang
const north = (meters: number) => ({ latitude: o.latitude + meters / 111_195, longitude: o.longitude });
const east = (meters: number) => ({ latitude: o.latitude, longitude: o.longitude + meters / (111_195 * Math.cos(o.latitude * Math.PI / 180)) });
const pt = (p: { latitude: number; longitude: number }) => ({ ...p, source: 'POINT' as const });

describe('Rute otomatis: aturan', () => {
  it('tepi jalan, belok dekat, searah, beda arah', () => {
    expect(classifyRoute(0, 90)).toEqual({ route: 'SEJALAN', rule: 'TEPI_JALAN' });
    expect(classifyRoute(20, 90)).toEqual({ route: 'SEJALAN', rule: 'TEPI_JALAN' });
    expect(classifyRoute(21, 90)).toEqual({ route: 'SEJALAN', rule: 'BELOK_DEKAT' });
    expect(classifyRoute(100, 90)).toEqual({ route: 'SEJALAN', rule: 'BELOK_DEKAT' });
    expect(classifyRoute(101, 45)).toEqual({ route: 'SEARAH', rule: 'SEARAH_SUDUT' });
    expect(classifyRoute(101, 45.1)).toEqual({ route: 'BEDA_ARAH', rule: 'BEDA_ARAH_SUDUT' });
  });
  it('sudut dan simpang garis lurus', () => {
    expect(bearingAngle(o, north(1000), north(5000))).toBe(0);
    expect(bearingAngle(o, north(1000), east(5000))).toBeCloseTo(90, 0);
    expect(bearingAngle(o, north(1000), { latitude: o.latitude - 0.05, longitude: o.longitude })).toBeCloseTo(180, 0);
    expect(bearingAngle(o, north(5), north(5000))).toBe(0); // B menempel titik nol
    expect(straightOffsetMeters(o, east(300), north(5000))).toBeGreaterThan(250);
    expect(straightOffsetMeters(o, north(1000), north(5000))).toBeLessThan(1);
  });
  it('alamat OSRM: mobil untuk ED_CAR, motor untuk layanan lain, jatuh ke osrm_url', () => {
    const c = { osrm_url: 'http://a', osrm_car_url: 'http://car', osrm_motor_url: 'http://motor' };
    expect(osrmUrlFor(c, 'ED_CAR')).toBe('http://car');
    expect(osrmUrlFor(c, 'ED_SEND')).toBe('http://motor');
    expect(osrmUrlFor({ osrm_url: 'http://a' }, 'ED_CAR')).toBe('http://a');
  });
});

describe('Rute otomatis: deteksi', () => {
  const table = (originVia: number, viaTo: number, originTo: number, snap = [5, 5, 5]) => (async (url: string | URL | Request) => {
    expect(String(url)).toContain('/table/v1/driving/');
    return new Response(JSON.stringify({ code: 'Ok', distances: [[0, originVia, originTo], [originVia, 0, viaTo], [originTo, viaTo, 0]], sources: snap.map((distance) => ({ distance })) }), { status: 200 });
  }) as unknown as typeof fetch;
  const input = { origin: pt(o), via: pt(north(1000)), to: pt(north(5000)), osrmUrl: 'http://osrm' };

  it('B di jalur: simpang 0 = Sejalan tepi jalan', async () => {
    const r = await detectRoute(input, table(1000, 4000, 5000));
    expect(r).toMatchObject({ route: 'SEJALAN', rule: 'TEPI_JALAN', basis: 'JALAN', offset_m: 0, needs_review: false });
  });
  it('belok 60 m masuk Sejalan dan simpang tercatat', async () => {
    const r = await detectRoute(input, table(1060, 4060, 5000));
    expect(r).toMatchObject({ route: 'SEJALAN', rule: 'BELOK_DEKAT', offset_m: 60 });
  });
  it('simpang jauh searah sudut kecil = Searah, sudut besar = Beda arah', async () => {
    expect((await detectRoute(input, table(1500, 4500, 5000))).route).toBe('SEARAH');
    const sideways = { ...input, to: pt(east(5000)) };
    expect((await detectRoute(sideways, table(1500, 6500, 5000))).route).toBe('BEDA_ARAH');
  });
  it('titik jauh dari jalan dan titik dari region butuh cek HRD', async () => {
    const r = await detectRoute({ ...input, via: { ...input.via, source: 'REGION', region_name: 'Babat' } }, table(1000, 4000, 5000, [5, 250, 5]));
    expect(r.needs_review).toBe(true);
    expect(r.reasons.join(' ')).toContain('250 m dari jalan');
    expect(r.reasons.join(' ')).toContain('tengah region Babat');
  });
  it('OSRM mati: cadangan garis lurus berlabel estimasi dan perlu cek', async () => {
    const r = await detectRoute(input, (async () => { throw new Error('mati'); }) as unknown as typeof fetch);
    expect(r).toMatchObject({ basis: 'ESTIMASI_GARIS_LURUS', needs_review: true, route: 'SEJALAN' });
  });
});

const databaseUrl = requireTestDatabase();
describe.skipIf(!databaseUrl)('Rute otomatis: layar uji', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-detect-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let owner: { token: string };
  const urls: string[] = [];
  let down = false;
  const fetcher = (async (url: string | URL | Request) => {
    urls.push(String(url));
    if (down) throw new Error('mati');
    return new Response(JSON.stringify({ code: 'Ok', distances: [[0, 1060, 5000], [1060, 0, 4060], [5000, 4060, 0]], sources: [{ distance: 3 }, { distance: 4 }, { distance: 5 }] }), { status: 200 });
  }) as unknown as typeof fetch;
  const call = (method: 'POST' | 'PUT', url: string, payload: unknown) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...authHeader(owner.token), ...idem(), 'content-type': 'application/json' }, payload: JSON.stringify(payload) });
  const square = (lng: number, lat: number) => ({ type: 'Polygon' as const, coordinates: [[[lng, lat], [lng + 0.02, lat], [lng + 0.02, lat + 0.02], [lng, lat + 0.02], [lng, lat]]] });

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    const areaId = await createArea(resources.db, 'ZRDT');
    for (const [name, lng] of [['Desa Nol Uji', 112.0], ['Desa Bee Uji', 112.1], ['Desa Cee Uji', 112.2]] as const) {
      await resources.db.insert(regionBoundaries).values({ areaId, regionKey: regionKey(name), regionName: name, geometry: square(lng, -7.1) as never, minLng: lng, minLat: -7.1, maxLng: lng + 0.02, maxLat: -7.08, status: 'ACTIVE', source: 'MANUAL', matchType: 'MANUAL', confidence: 100 });
    }
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3321), { routeFetcher: fetcher });
    owner = await createActor(resources.db, 'OWNER', 'Owner Deteksi', { type: 'GLOBAL' }, { elevated: true });
  });
  afterAll(async () => {
    await resources.db.delete(appSettings).where(eq(appSettings.key, ROUTE_FARE_KEY));
    await app?.close();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('region tanpa koordinat memakai titik tengah dan ditandai perlu cek', async () => {
    const res = await call('POST', '/admin/route-detect/test', { origin: { region_name: 'Desa Nol Uji' }, via: { region_name: 'Desa Bee Uji' }, to: { region_name: 'Desa Cee Uji' }, service_code: 'ED_SEND' });
    expect(res.statusCode).toBe(200);
    const data = res.json().data;
    expect(data).toMatchObject({ route: 'SEJALAN', rule: 'BELOK_DEKAT', offset_m: 60, basis: 'JALAN', needs_review: true });
    expect(data.points.via.source).toBe('REGION');
  });
  it('koordinat dipakai apa adanya; mobil dan motor memakai server masing-masing', async () => {
    const put = await call('PUT', '/admin/settings/route-fare', { osrm_car_url: 'http://car.test:5000', osrm_motor_url: 'http://motor.test:5001' });
    expect(put.statusCode).toBe(200);
    expect(put.json().data.per_km).toBe(1950); // pengaturan lama tidak terhapus
    const point = (latitude: number) => ({ latitude, longitude: 112.4 });
    urls.length = 0;
    await call('POST', '/admin/route-detect/test', { origin: point(-7.1), via: point(-7.09), to: point(-7.05), service_code: 'ED_CAR' });
    await call('POST', '/admin/route-detect/test', { origin: point(-7.1), via: point(-7.09), to: point(-7.05), service_code: 'ED_FOOD' });
    expect(urls[0]).toContain('http://car.test:5000/table/v1/driving/');
    expect(urls[1]).toContain('http://motor.test:5001/table/v1/driving/');
  });
  it('OSRM mati tetap menjawab dengan estimasi; region tanpa batas ditolak jelas', async () => {
    down = true;
    const res = await call('POST', '/admin/route-detect/test', { origin: { latitude: -7.1, longitude: 112.4 }, via: { latitude: -7.09, longitude: 112.4 }, to: { latitude: -7.05, longitude: 112.4 } });
    down = false;
    expect(res.json().data).toMatchObject({ basis: 'ESTIMASI_GARIS_LURUS', needs_review: true });
    const unknown = await call('POST', '/admin/route-detect/test', { origin: { region_name: 'Desa Tidak Ada' }, via: { region_name: 'Desa Bee Uji' }, to: { region_name: 'Desa Cee Uji' } });
    expect(unknown.statusCode).toBe(422);
    expect(unknown.json().error.code).toBe('REGION_POINT_UNKNOWN');
  });
});

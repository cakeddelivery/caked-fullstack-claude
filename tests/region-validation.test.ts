import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq, inArray } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { regionBoundaries, setupCharges } from '../src/db/schema.js';
import { regionKey } from '../src/modules/master/region.js';
import type { Geometry } from '../src/modules/regionmap/geo.js';
import { regionCheckExempt, regionTargetFor, regionTargetForStatus } from '../src/modules/orders/region-check.js';
import { authHeader, createActor, createArea, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig, uniquePhone, withDriverParties } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe('Validasi Region: which place a step checks', () => {
  it('checks Asal at Tiba/Pesanan Diambil and Tujuan at Tiba/Selesai', () => {
    expect(regionTargetFor('GOING_TO_PICKUP')).toBeNull();
    expect(regionTargetFor('ARRIVED_PICKUP')).toBe('ASAL');
    expect(regionTargetFor('PICKED_UP')).toBe('ASAL');
    expect(regionTargetFor('GOING_TO_CUSTOMER')).toBeNull();
    expect(regionTargetFor('ARRIVED_CUSTOMER')).toBe('TUJUAN');
    expect(regionTargetFor('COMPLETED')).toBe('TUJUAN');
    expect(regionTargetForStatus('GOING_TO_PICKUP')).toBe('ASAL');
    expect(regionTargetForStatus('PICKED_UP')).toBe('TUJUAN');
  });

  it('skips the check for Akun Uji Coba and for drivers who are also Owner, Admin OPS or HRD', () => {
    expect(regionCheckExempt(['DRIVER'], { regionCheckExempt: false })).toBe(false);
    expect(regionCheckExempt(['DRIVER'], { regionCheckExempt: true })).toBe(true);
    for (const role of ['OWNER', 'OPS_ADMIN', 'HRD']) expect(regionCheckExempt(['DRIVER', role], { regionCheckExempt: false })).toBe(true);
    expect(regionCheckExempt(['DRIVER', 'FINANCE_ADMIN'], { regionCheckExempt: false })).toBe(false);
  });
});

describe.skipIf(!databaseUrl)('Validasi Region driver (Cak Ed, 30 Nov 2026)', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-region-validation-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let areaId = '';
  const home = 'Validasi Kota Uji';
  const other = 'Validasi Lain Uji';
  const third = 'Validasi Ketiga Uji';
  // Two squares far from every other test's boundaries: home at lng 114.90-114.92, other at 114.95-114.97.
  const square = (lng: number): Geometry => ({ type: 'Polygon', coordinates: [[[lng, -8.92], [lng + 0.02, -8.92], [lng + 0.02, -8.90], [lng, -8.90], [lng, -8.92]]] });
  const inHome = { latitude: -8.91, longitude: 114.91 };
  const inOther = { latitude: -8.91, longitude: 114.96 };
  const offMap = { latitude: -8.5, longitude: 114.5 };
  const call = (method: 'GET' | 'POST', url: string, token: string, payload?: unknown) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...authHeader(token), ...idem(), ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });

  async function newOrder(): Promise<{ id: string; token: string; driverId: string }> {
    const driver = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
    const created = await call('POST', '/driver/orders', driver.token, withDriverParties({
      service_code: 'ED_SEND', customer_name: 'Pelanggan', customer_whatsapp: uniquePhone(), pickup: { address: 'Toko Uji, Jl. Uji 1', region_name: home },
      destination: { address: 'Rumah Uji Blok A1', region_name: home }, tariff_type: 'LAMKOT', route: 'BEDA_ARAH', order_count: 1, payment_method: 'CASH_COD',
    }));
    expect(created.statusCode, created.body).toBe(201);
    const id = created.json().data.id as string;
    expect((await call('POST', '/driver/orders/' + id + '/progress', driver.token, { progress_type: 'GOING_TO_PICKUP' })).statusCode).toBe(200);
    return { id, token: driver.token, driverId: driver.driverId };
  }

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    areaId = await createArea(resources.db, 'RVL');
    await resources.db.insert(setupCharges).values({ areaId, regionName: home, regionKey: regionKey(home), tariffType: 'LAMKOT', amount: 10000 });
    await resources.db.insert(setupCharges).values({ areaId, regionName: other, regionKey: regionKey(other), tariffType: 'LAMKOT', amount: 15000 });
    await resources.db.insert(setupCharges).values({ areaId, regionName: third, regionKey: regionKey(third), tariffType: 'LAMKOT', amount: 12000 });
    await resources.db.delete(regionBoundaries).where(inArray(regionBoundaries.regionKey, [regionKey(home), regionKey(other), regionKey(third)]));
    for (const [name, lng] of [[home, 114.9], [other, 114.95], [third, 114.98]] as const) {
      await resources.db.insert(regionBoundaries).values({ areaId, regionKey: regionKey(name), regionName: name, geometry: square(lng), minLng: lng, minLat: -8.92, maxLng: lng + 0.02, maxLat: -8.90, status: 'ACTIVE', source: 'MANUAL', matchType: 'MANUAL', confidence: 100 });
    }
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3087));
  });
  afterAll(async () => {
    await resources.db.delete(regionBoundaries).where(inArray(regionBoundaries.regionKey, [regionKey(home), regionKey(other), regionKey(third)]));
    await app?.close(); await resources.client.end(); rmSync(storageDir, { recursive: true, force: true });
  });

  it('refuses Tiba from another region, then lets it through at the right place and keeps the check', async () => {
    const { id, token } = await newOrder();
    const wrong = await call('POST', '/driver/orders/' + id + '/progress', token, { progress_type: 'ARRIVED_PICKUP', ...inOther, accuracy_m: 10 });
    expect(wrong.statusCode).toBe(422);
    expect(wrong.json().error).toMatchObject({ code: 'REGION_MISMATCH', details: { target: 'ASAL', order_regions: [home], found: [other] } });
    const right = await call('POST', '/driver/orders/' + id + '/progress', token, { progress_type: 'ARRIVED_PICKUP', ...inHome, accuracy_m: 10 });
    expect(right.statusCode).toBe(200);
    const detail = await call('GET', '/driver/orders/' + id, token);
    expect(detail.json().data.region_checks.ASAL).toMatchObject({ result: 'SESUAI', found: [home], via: 'PROGRESS', progress: 'ARRIVED_PICKUP' });
    const admin = await createActor(resources.db, 'OPS_ADMIN', 'rvl-admin');
    expect((await call('GET', '/admin/orders/' + id, admin.token)).json().data.region_checks.ASAL.result).toBe('SESUAI');
  });

  it('never blocks a step without GPS, outside the map, or sent late from the offline queue', async () => {
    const bare = await newOrder();
    expect((await call('POST', '/driver/orders/' + bare.id + '/progress', bare.token, { progress_type: 'ARRIVED_PICKUP' })).statusCode).toBe(200);
    expect((await call('GET', '/driver/orders/' + bare.id, bare.token)).json().data.region_checks.ASAL.result).toBe('BELUM');

    const unmapped = await newOrder();
    expect((await call('POST', '/driver/orders/' + unmapped.id + '/progress', unmapped.token, { progress_type: 'ARRIVED_PICKUP', ...offMap })).statusCode).toBe(200);
    expect((await call('GET', '/driver/orders/' + unmapped.id, unmapped.token)).json().data.region_checks.ASAL.result).toBe('TIDAK_DI_PETA');

    const late = await newOrder();
    expect((await call('POST', '/driver/orders/' + late.id + '/progress', late.token, { progress_type: 'ARRIVED_PICKUP', ...inOther, queued: true })).statusCode).toBe(200);
    expect((await call('GET', '/driver/orders/' + late.id, late.token)).json().data.region_checks.ASAL.result).toBe('BERBEDA');
  });

  it('checks on demand from the Validasi Region button, only for the own driver', async () => {
    const { id, token } = await newOrder();
    const res = await call('POST', '/driver/orders/' + id + '/region-check', token, inOther);
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toMatchObject({ target: 'ASAL', result: 'BERBEDA', found: [other], via: 'TOMBOL' });
    const fixed = await call('POST', '/driver/orders/' + id + '/region-check', token, inHome);
    expect(fixed.json().data.result).toBe('SESUAI');
    expect((await call('GET', '/driver/orders/' + id, token)).json().data.region_checks.ASAL.result).toBe('SESUAI');
    const stranger = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
    expect((await call('POST', '/driver/orders/' + id + '/region-check', stranger.token, inHome)).statusCode).toBeGreaterThanOrEqual(403);
  });

  it('lets an Akun Uji Coba set by Admin OPS progress anywhere, without the Validasi Region card', async () => {
    const { id, token, driverId } = await newOrder();
    const admin = await createActor(resources.db, 'OPS_ADMIN', 'rvl-admin-uji');
    expect((await call('POST', '/admin/drivers/' + driverId + '/test-account', admin.token, { region_check_exempt: true })).statusCode).toBe(400);
    const set = await call('POST', '/admin/drivers/' + driverId + '/test-account', admin.token, { region_check_exempt: true, reason: 'Uji coba kantor' });
    expect(set.statusCode).toBe(200);
    expect((await call('GET', '/admin/drivers/' + driverId, admin.token)).json().data.region_check_exempt).toBe(true);
    expect((await call('POST', '/driver/orders/' + id + '/progress', token, { progress_type: 'ARRIVED_PICKUP', ...inOther, accuracy_m: 10 })).statusCode).toBe(200);
    const detail = (await call('GET', '/driver/orders/' + id, token)).json().data;
    expect(detail.region_check_exempt).toBe(true);
    expect(detail.region_checks).toEqual({});
    expect((await call('POST', '/driver/orders/' + id + '/region-check', token, inOther)).json().error.code).toBe('REGION_CHECK_EXEMPT');
    const finance = await createActor(resources.db, 'FINANCE_ADMIN', 'rvl-finance');
    expect((await call('POST', '/admin/drivers/' + driverId + '/test-account', finance.token, { region_check_exempt: false, reason: 'Coba' })).statusCode).toBe(403);
  });

  it('accepts a position just outside the order region, and never refuses when the order region is not on the map', async () => {
    const near = await newOrder();
    // 0.002 degrees (about 220 m) west of the home square, inside no region.
    expect((await call('POST', '/driver/orders/' + near.id + '/progress', near.token, { progress_type: 'ARRIVED_PICKUP', latitude: -8.91, longitude: 114.898 })).statusCode).toBe(200);
    expect((await call('GET', '/driver/orders/' + near.id, near.token)).json().data.region_checks.ASAL.result).toBe('TIDAK_DI_PETA');
    // Inside the other square but 300 m from home: still accepted.
    await resources.db.update(regionBoundaries).set({ geometry: square(114.9227), minLng: 114.9227, maxLng: 114.9427 }).where(eq(regionBoundaries.regionKey, regionKey(other)));
    try {
      const edge = await newOrder();
      const res = await call('POST', '/driver/orders/' + edge.id + '/region-check', edge.token, { latitude: -8.91, longitude: 114.923 });
      expect(res.json().data).toMatchObject({ result: 'SESUAI', found: [other] });
    } finally {
      await resources.db.update(regionBoundaries).set({ geometry: square(114.95), minLng: 114.95, maxLng: 114.97 }).where(eq(regionBoundaries.regionKey, regionKey(other)));
    }
    // The order's region has no boundary: a driver inside another region is not refused.
    await resources.db.update(regionBoundaries).set({ status: 'PENDING' }).where(eq(regionBoundaries.regionKey, regionKey(home)));
    try {
      const unmapped = await newOrder();
      expect((await call('POST', '/driver/orders/' + unmapped.id + '/progress', unmapped.token, { progress_type: 'ARRIVED_PICKUP', ...inOther })).statusCode).toBe(200);
      expect((await call('GET', '/driver/orders/' + unmapped.id, unmapped.token)).json().data.region_checks.ASAL.result).toBe('TIDAK_DI_PETA');
    } finally {
      await resources.db.update(regionBoundaries).set({ status: 'ACTIVE' }).where(eq(regionBoundaries.regionKey, regionKey(home)));
    }
  });

  it('lets the driver pick the region when the position reads as another one, and keeps the choice', async () => {
    const { id, token } = await newOrder();
    const refused = await call('POST', '/driver/orders/' + id + '/progress', token, { progress_type: 'ARRIVED_PICKUP', ...inOther, region_choice: 'Region Lain Sama Sekali' });
    expect(refused.json().error.code).toBe('REGION_MISMATCH');
    const picked = await call('POST', '/driver/orders/' + id + '/progress', token, { progress_type: 'ARRIVED_PICKUP', ...inOther, region_choice: other });
    expect(picked.statusCode).toBe(200);
    const detail = (await call('GET', '/driver/orders/' + id, token)).json().data;
    expect(detail.region_checks.ASAL).toMatchObject({ result: 'BERBEDA', chosen: other, found: [other], repriced: { from: home, to: other } });
    expect(detail.pickup.region_name).toBe(other);
    expect(detail.status).toBe('ARRIVED_PICKUP');
    // Picking the order's own region keeps it and its ongkir.
    const keep = await newOrder();
    expect((await call('POST', '/driver/orders/' + keep.id + '/progress', keep.token, { progress_type: 'ARRIVED_PICKUP', ...inOther, region_choice: home })).statusCode).toBe(200);
    const kept = (await call('GET', '/driver/orders/' + keep.id, keep.token)).json().data;
    expect(kept.pickup.region_name).toBe(home);
    expect(kept.region_checks.ASAL.repriced).toBeUndefined();
  });

  it('accepts a region the driver confirms with a pin on the map, only when the pin lies in it', async () => {
    const { id, token } = await newOrder();
    const noPin = await call('POST', '/driver/orders/' + id + '/progress', token, { progress_type: 'ARRIVED_PICKUP', ...inOther, region_choice: third });
    expect(noPin.json().error.code).toBe('REGION_MISMATCH');
    const wrongPin = await call('POST', '/driver/orders/' + id + '/progress', token, { progress_type: 'ARRIVED_PICKUP', ...inOther, region_choice: third, region_point: inHome });
    expect(wrongPin.json().error.code).toBe('REGION_MISMATCH');
    // Audit N24: a pin inside the region but far from the driver's own position (more than 1.5 km) is ignored.
    const farPin = await call('POST', '/driver/orders/' + id + '/progress', token, { progress_type: 'ARRIVED_PICKUP', ...inOther, region_choice: third, region_point: { latitude: -8.91, longitude: 114.999 } });
    expect(farPin.json().error.code).toBe('REGION_MISMATCH');
    const pin = { latitude: -8.91, longitude: 114.981 };
    const nearDriver = { latitude: -8.91, longitude: 114.969 };
    expect((await call('POST', '/driver/orders/' + id + '/progress', token, { progress_type: 'ARRIVED_PICKUP', ...nearDriver, region_choice: third, region_point: pin })).statusCode).toBe(200);
    const detail = (await call('GET', '/driver/orders/' + id, token)).json().data;
    expect(detail.region_checks.ASAL).toMatchObject({ chosen: third, chosen_point: pin, repriced: { from: home, to: third } });
    expect(detail.pickup.region_name).toBe(third);
  });
});

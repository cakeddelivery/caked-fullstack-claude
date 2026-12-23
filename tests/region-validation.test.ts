import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq, inArray } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { auditLogs, driverLocations, drivers, orderEvents, orders, outlets, regionBoundaries, setupCharges } from '../src/db/schema.js';
import { regionKey } from '../src/modules/master/region.js';
import type { Geometry } from '../src/modules/regionmap/geo.js';
import { regionCheckExempt } from '../src/modules/orders/region-check.js';
import { authHeader, createActor, createArea, createCustomer, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig, tinyJpeg, uniquePhone, withDriverParties } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe('Validasi Region: who is checked', () => {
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
  // On the map but without a tariff, and with a NO LAMKOT tariff only.
  const bare = 'Validasi Tanpa Tarif Uji';
  const far = 'Validasi Jauh Uji';
  const everyKey = [home, other, third, bare, far].map(regionKey);
  // Two squares far from every other test's boundaries: home at lng 114.90-114.92, other at 114.95-114.97.
  const square = (lng: number): Geometry => ({ type: 'Polygon', coordinates: [[[lng, -8.92], [lng + 0.02, -8.92], [lng + 0.02, -8.90], [lng, -8.90], [lng, -8.92]]] });
  const inHome = { latitude: -8.91, longitude: 114.91 };
  const inOther = { latitude: -8.91, longitude: 114.96 };
  const offMap = { latitude: -8.5, longitude: 114.5 };
  const call = (method: 'GET' | 'POST', url: string, token: string, payload?: unknown) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...authHeader(token), ...idem(), ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });

  async function newOrder(over: Record<string, unknown> = {}): Promise<{ id: string; token: string; driverId: string }> {
    const driver = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
    const created = await call('POST', '/driver/orders', driver.token, withDriverParties({
      service_code: 'ED_SEND', customer_name: 'Pelanggan', customer_whatsapp: uniquePhone(), pickup: { address: 'Toko Uji, Jl. Uji 1', region_name: home },
      destination: { address: 'Rumah Uji Blok A1', region_name: home }, tariff_type: 'LAMKOT', route: 'BEDA_ARAH', order_count: 1, payment_method: 'CASH_COD', ...over,
    }));
    expect(created.statusCode, created.body).toBe(201);
    const id = created.json().data.id as string;
    expect((await call('POST', '/driver/orders/' + id + '/progress', driver.token, { progress_type: 'GOING_TO_PICKUP' })).statusCode).toBe(200);
    return { id, token: driver.token, driverId: driver.driverId };
  }

  const step = (order: { id: string; token: string }, progress_type: string, extra: Record<string, unknown> = {}) => call('POST', '/driver/orders/' + order.id + '/progress', order.token, { progress_type, ...extra });
  const press = (order: { id: string; token: string }, body: Record<string, unknown>) => call('POST', '/driver/orders/' + order.id + '/region-check', order.token, body);
  const detailOf = async (order: { id: string; token: string }) => (await call('GET', '/driver/orders/' + order.id, order.token)).json().data;

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    areaId = await createArea(resources.db, 'RVL');
    await resources.db.insert(setupCharges).values({ areaId, regionName: home, regionKey: regionKey(home), tariffType: 'LAMKOT', amount: 10000 });
    await resources.db.insert(setupCharges).values({ areaId, regionName: other, regionKey: regionKey(other), tariffType: 'LAMKOT', amount: 15000 });
    await resources.db.insert(setupCharges).values({ areaId, regionName: third, regionKey: regionKey(third), tariffType: 'LAMKOT', amount: 12000 });
    await resources.db.insert(setupCharges).values({ areaId, regionName: far, regionKey: regionKey(far), tariffType: 'NO_LAMKOT', amount: 30000 });
    await resources.db.delete(regionBoundaries).where(inArray(regionBoundaries.regionKey, everyKey));
    for (const [name, lng] of [[home, 114.9], [other, 114.95], [third, 114.98], [bare, 115.01], [far, 115.04]] as const) {
      await resources.db.insert(regionBoundaries).values({ areaId, regionKey: regionKey(name), regionName: name, geometry: square(lng), minLng: lng, minLat: -8.92, maxLng: lng + 0.02, maxLat: -8.90, status: 'ACTIVE', source: 'MANUAL', matchType: 'MANUAL', confidence: 100 });
    }
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3087));
  });
  afterAll(async () => {
    await resources.db.delete(regionBoundaries).where(inArray(regionBoundaries.regionKey, everyKey));
    await app?.close(); await resources.client.end(); rmSync(storageDir, { recursive: true, force: true });
  });

  it('refuses Tiba from another region, then lets it through at the right place and keeps the check', async () => {
    const { id, token } = await newOrder();
    const wrong = await call('POST', '/driver/orders/' + id + '/progress', token, { progress_type: 'ARRIVED_PICKUP', ...inOther, accuracy_m: 10 });
    expect(wrong.statusCode).toBe(422);
    expect(wrong.json().error).toMatchObject({ code: 'REGION_MISMATCH', details: { target: 'ASAL', place_index: 0, order_regions: [home], found: [other], accuracy_m: 10 } });
    // The driver reads how far off the position is, and that a choice carries on (it is a question, not a block).
    expect(wrong.json().error.details.distance_m).toBeGreaterThan(4000);
    expect(wrong.json().error.message).toBe('Posisi Anda terbaca di ' + other + ', 4,4 km dari region order (' + home + '). Pilih region yang benar untuk melanjutkan.');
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
    // Admin reads that this order was left unchecked on purpose, also after the switch is turned off again.
    expect((await call('POST', '/admin/drivers/' + driverId + '/test-account', admin.token, { region_check_exempt: false, reason: 'Selesai uji coba' })).statusCode).toBe(200);
    expect((await call('GET', '/admin/orders/' + id, admin.token)).json().data.region_check_exempt).toBe(true);
    const checked = await newOrder();
    expect((await call('GET', '/admin/orders/' + checked.id, admin.token)).json().data.region_check_exempt).toBe(false);
  });

  it('accepts a position just outside the order region, and never refuses when the order region is not on the map', async () => {
    const near = await newOrder();
    // 0.002 degrees (about 220 m) west of the home square, inside no region: measured to the order's region all the same.
    expect((await call('POST', '/driver/orders/' + near.id + '/progress', near.token, { progress_type: 'ARRIVED_PICKUP', latitude: -8.91, longitude: 114.898 })).statusCode).toBe(200);
    expect((await call('GET', '/driver/orders/' + near.id, near.token)).json().data.region_checks.ASAL).toMatchObject({ result: 'SESUAI', found: [], distance_m: 220 });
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
    expect(detail.region_checks.ASAL).toMatchObject({ result: 'SESUAI', chosen: other, found: [other], repriced: { from: home, to: other } });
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

  // ---- Audit 22 Des 2026 ----------------------------------------------------------------------------------------------------------------
  it('asks once per place: a region the driver replaced or confirmed is not asked again at the next step', async () => {
    const replaced = await newOrder();
    expect((await step(replaced, 'ARRIVED_PICKUP', { ...inOther, accuracy_m: 12, region_choice: other })).statusCode).toBe(200);
    expect((await step(replaced, 'PICKED_UP', { ...inOther, accuracy_m: 9 })).statusCode).toBe(200);
    expect((await detailOf(replaced)).region_checks.ASAL).toMatchObject({ result: 'SESUAI', chosen: other, repriced: { from: home, to: other }, progress: 'ARRIVED_PICKUP' });

    const confirmed = await newOrder();
    expect((await step(confirmed, 'ARRIVED_PICKUP', { ...inOther, region_choice: home })).statusCode).toBe(200);
    expect((await step(confirmed, 'PICKED_UP', inOther)).statusCode).toBe(200);
    expect((await detailOf(confirmed)).region_checks.ASAL).toMatchObject({ result: 'BERBEDA', chosen: home });

    // Proven at Tiba, then Pesanan Diambil pressed on the road: the region of the place is not in question any more.
    const late = await newOrder();
    expect((await step(late, 'ARRIVED_PICKUP', inHome)).statusCode).toBe(200);
    expect((await step(late, 'PICKED_UP', inOther)).statusCode).toBe(200);
    const data = await detailOf(late);
    expect(data.region_checks.ASAL).toMatchObject({ result: 'SESUAI', found: [home] });
    // Admin still reads in the history that the step was pressed far from the region.
    expect(data.events.find((event: { to_status: string }) => event.to_status === 'PICKED_UP').metadata).toMatchObject({ region_check: 'BERBEDA', region_distance_m: expect.any(Number) });
  });

  it('keeps a clear result when a later step has no GPS', async () => {
    const order = await newOrder();
    await step(order, 'ARRIVED_PICKUP', { ...inHome, accuracy_m: 8 });
    await step(order, 'PICKED_UP');
    expect((await detailOf(order)).region_checks.ASAL).toMatchObject({ result: 'SESUAI', accuracy_m: 8, distance_m: 0, latitude: inHome.latitude, longitude: inHome.longitude, source: 'DRIVER' });
  });

  it('does not judge a position that is too coarse, and says why', async () => {
    const order = await newOrder();
    // About 660 m east of home, inside the other square moved next to it, with an accuracy of 400 m.
    await resources.db.update(regionBoundaries).set({ geometry: square(114.925), minLng: 114.925, maxLng: 114.945 }).where(eq(regionBoundaries.regionKey, regionKey(other)));
    try {
      expect((await step(order, 'ARRIVED_PICKUP', { latitude: -8.91, longitude: 114.926, accuracy_m: 400 })).statusCode).toBe(200);
    } finally {
      await resources.db.update(regionBoundaries).set({ geometry: square(114.95), minLng: 114.95, maxLng: 114.97 }).where(eq(regionBoundaries.regionKey, regionKey(other)));
    }
    expect((await detailOf(order)).region_checks.ASAL).toMatchObject({ result: 'BELUM', reason: 'GPS_KURANG_AKURAT', accuracy_m: 400 });
  });

  it('uses the ping of the last minute when the phone gives no position, but only to confirm', async () => {
    const ping = (driverId: string, point: { latitude: number; longitude: number }, secondsAgo: number, accuracyM = 15) => resources.db.insert(driverLocations)
      .values({ driverId, latitude: String(point.latitude), longitude: String(point.longitude), accuracyM, recordedAt: new Date(Date.now() - secondsAgo * 1000) });
    const seen = await newOrder();
    await ping(seen.driverId, inHome, 20);
    await step(seen, 'ARRIVED_PICKUP');
    expect((await detailOf(seen)).region_checks.ASAL).toMatchObject({ result: 'SESUAI', source: 'LAST_PING', accuracy_m: 15 });

    // A step sent late from the phone was pressed somewhere else: where the driver is now says nothing about it.
    const queued = await newOrder();
    await ping(queued.driverId, inHome, 20);
    await step(queued, 'ARRIVED_PICKUP', { queued: true });
    expect((await detailOf(queued)).region_checks.ASAL).toMatchObject({ result: 'BELUM', reason: 'TANPA_GPS' });

    for (const [point, age, accuracy] of [[inOther, 20, 15], [inHome, 200, 15], [inHome, 20, 900]] as const) {
      const order = await newOrder();
      await ping(order.driverId, point, age, accuracy);
      expect((await step(order, 'ARRIVED_PICKUP')).statusCode).toBe(200);
      expect((await detailOf(order)).region_checks.ASAL).toMatchObject({ result: 'BELUM', reason: 'TANPA_GPS' });
    }
  });

  it('lets the driver settle a different region with the button, with the answer in the history and in Log Audit', async () => {
    const order = await newOrder();
    const asked = await press(order, { ...inOther, accuracy_m: 14 });
    expect(asked.json().data).toMatchObject({ result: 'BERBEDA', ask: true, order_regions: [home], found: [other], accuracy_m: 14 });
    expect((await press(order, { ...inOther, region_choice: 'Region Lain Sama Sekali' })).json().data).toMatchObject({ result: 'BERBEDA', ask: true });
    const settled = await press(order, { ...inOther, accuracy_m: 14, region_choice: other });
    expect(settled.json().data).toMatchObject({ result: 'SESUAI', ask: false, chosen: other, repriced: { from: home, to: other } });
    const data = await detailOf(order);
    expect(data.pickup.region_name).toBe(other);
    expect(data.events.filter((event: { event_type: string }) => event.event_type === 'order.region_chosen').map((event: { metadata: unknown }) => event.metadata)).toMatchObject([{ target: 'ASAL', place_index: 0, from: home, to: other }]);
    const flags = await resources.db.select({ after: auditLogs.afterData }).from(auditLogs).where(and(eq(auditLogs.entityId, order.id), eq(auditLogs.action, 'fraud.pickup_region_changed')));
    expect(flags.map((row) => row.after)).toMatchObject([{ via: 'VALIDASI_REGION', before: home, after: other, driver_id: order.driverId }]);
    // The next step at the same spot goes on at once.
    expect((await step(order, 'ARRIVED_PICKUP', { ...inOther, accuracy_m: 14 })).statusCode).toBe(200);
  });

  it('the button on the road only looks ahead: it accuses nobody and does not answer for Tiba', async () => {
    const order = await newOrder();
    expect((await press(order, inOther)).json().data).toMatchObject({ result: 'BERBEDA', ask: true });
    // Still on the way: nothing is held against the driver.
    expect((await detailOf(order)).region_checks).toEqual({});
    // Passing through the region of the order proves nothing about the place either: Tiba elsewhere still asks.
    expect((await press(order, inHome)).json().data).toMatchObject({ result: 'SESUAI', ask: false, early: true });
    expect((await step(order, 'ARRIVED_PICKUP', inOther)).json().error.code).toBe('REGION_MISMATCH');
    expect((await step(order, 'ARRIVED_PICKUP', { ...inOther, region_choice: home })).statusCode).toBe(200);
    expect((await detailOf(order)).region_checks.ASAL).toMatchObject({ result: 'BERBEDA', chosen: home, via: 'PROGRESS' });
    // At the place the button counts in full.
    const arrived = await newOrder();
    await step(arrived, 'ARRIVED_PICKUP');
    expect((await press(arrived, inOther)).json().data).toMatchObject({ result: 'BERBEDA', ask: true });
    expect((await detailOf(arrived)).region_checks.ASAL).toMatchObject({ result: 'BERBEDA', via: 'TOMBOL' });
  });

  it('remembers the first region and ongkir when the region is replaced twice', async () => {
    const order = await newOrder();
    await press(order, { ...inOther, region_choice: other });
    const res = await step(order, 'ARRIVED_PICKUP', { latitude: -8.91, longitude: 114.99, region_choice: third });
    expect(res.statusCode, res.body).toBe(200);
    expect((await detailOf(order)).region_checks.ASAL).toMatchObject({ chosen: third, repriced: { from: home, to: third } });
  });

  it('takes the spelling of the Master Ongkir for the chosen region', async () => {
    await resources.db.update(regionBoundaries).set({ regionName: other.toUpperCase() }).where(eq(regionBoundaries.regionKey, regionKey(other)));
    try {
      const order = await newOrder();
      expect((await step(order, 'ARRIVED_PICKUP', { ...inOther, region_choice: other.toUpperCase() })).statusCode).toBe(200);
      const data = await detailOf(order);
      expect(data.pickup.region_name).toBe(other);
      expect(data.region_checks.ASAL).toMatchObject({ result: 'SESUAI', chosen: other, repriced: { from: home, to: other } });
    } finally {
      await resources.db.update(regionBoundaries).set({ regionName: other }).where(eq(regionBoundaries.regionKey, regionKey(other)));
    }
  });

  it('keeps the charge tunggu and the nota photo when the region is replaced at Pesanan Diambil', async () => {
    const order = await newOrder();
    await step(order, 'ARRIVED_PICKUP');
    await resources.db.update(orderEvents).set({ occurredAt: new Date(Date.now() - 100 * 60_000) }).where(and(eq(orderEvents.orderId, order.id), eq(orderEvents.toStatus, 'ARRIVED_PICKUP')));
    expect((await step(order, 'PICKED_UP', { ...inOther, region_choice: other, evidence_photo: tinyJpeg(60) })).statusCode).toBe(200);
    const waiting = async () => ((await detailOf(order)).lines as { label: string; amount: number }[]).find((line) => line.label.startsWith('Waktu tunggu'))?.amount;
    const first = await waiting();
    expect(first).toBeGreaterThan(0);
    const link = (await call('POST', '/driver/orders/' + order.id + '/portal-link', order.token, {})).json().data.portal_url as string;
    const nota = async () => (await app.inject({ method: 'GET', url: '/api/v1/public/orders/' + link.split('/').pop() })).json().data.nota_url as string | null;
    expect(await nota()).not.toBeNull();
    // The region of the customer is replaced on the road, an hour after the pickup: no extra waiting time, and the customer still sees the nota.
    await resources.db.update(orderEvents).set({ occurredAt: new Date(Date.now() - 60 * 60_000) }).where(and(eq(orderEvents.orderId, order.id), eq(orderEvents.toStatus, 'PICKED_UP')));
    await resources.db.update(orderEvents).set({ occurredAt: new Date(Date.now() - 160 * 60_000) }).where(and(eq(orderEvents.orderId, order.id), eq(orderEvents.toStatus, 'ARRIVED_PICKUP')));
    await press(order, { ...inOther, region_choice: other });
    await press(order, { ...inHome, region_choice: home });
    expect(await waiting()).toBe(first);
    expect(await nota()).not.toBeNull();
  });

  it('lets the driver take a wrong choice back with the button', async () => {
    const order = await newOrder();
    await press(order, { ...inOther, region_choice: other });
    expect((await press(order, inHome)).json().data).toMatchObject({ result: 'BERBEDA', ask: true, order_regions: [other], found: [home] });
    // Closing the question changes nothing.
    expect((await detailOf(order)).region_checks.ASAL).toMatchObject({ chosen: other });
    await press(order, { ...inHome, region_choice: home });
    const data = await detailOf(order);
    expect(data.pickup.region_name).toBe(home);
    expect(data.region_checks.ASAL).toMatchObject({ result: 'SESUAI', chosen: home });
    expect(data.region_checks.ASAL.repriced).toBeUndefined();
  });

  it('checks every outlet by itself', async () => {
    const order = await newOrder({ service_code: 'ED_FOOD', pickup: { outlet_name: 'Warung Satu', address: 'Jl. Uji Satu 1', region_name: home }, extra_pickups: [{ outlet_name: 'Warung Dua', address: 'Jl. Uji Dua 2', region_name: other }], destination: { address: 'Rumah Uji Blok A1', region_name: third } });
    const pickedUp = (place: { latitude: number; longitude: number }, extra = {}) => step(order, 'PICKED_UP', { ...place, evidence_photo: tinyJpeg(51), pickup_details: { purchases: [] }, ...extra });
    await step(order, 'ARRIVED_PICKUP', inHome);
    expect((await pickedUp(inHome)).statusCode).toBe(200);
    // The first outlet is done, so the button is about the second one, not the customer.
    expect((await press(order, inOther)).json().data).toMatchObject({ target: 'ASAL', place_index: 1, result: 'SESUAI', order_regions: [other] });
    await step(order, 'GOING_TO_PICKUP');
    expect((await step(order, 'ARRIVED_PICKUP', inOther)).statusCode).toBe(200);
    await step(order, 'PICKED_UP', { ...inOther, evidence_photo: tinyJpeg(52), pickup_details: { purchases: [] } });
    const places = (await detailOf(order)).region_places as { key: string; name: string | null; phase: string; regions: string[]; check: { result: string } | null }[];
    expect(places.map((place) => [place.key, place.name, place.phase, place.check?.result ?? null])).toEqual([['ASAL', 'Warung Satu', 'LEWAT', 'SESUAI'], ['ASAL_1', 'Warung Dua', 'LEWAT', 'SESUAI'], ['TUJUAN', null, 'SEKARANG', null]]);
  });

  it('accepts outlets visited the other way round, but not one place pressed for both', async () => {
    const twoOutlets = () => newOrder({ service_code: 'ED_FOOD', pickup: { outlet_name: 'Warung Satu', address: 'Jl. Uji Satu 1', region_name: home }, extra_pickups: [{ outlet_name: 'Warung Dua', address: 'Jl. Uji Dua 2', region_name: other }], destination: { address: 'Rumah Uji Blok A1', region_name: third } });
    const visit = async (order: { id: string; token: string }, place: { latitude: number; longitude: number }, seed: number) => {
      const arrived = await step(order, 'ARRIVED_PICKUP', place);
      if (arrived.statusCode === 200) await step(order, 'PICKED_UP', { ...place, evidence_photo: tinyJpeg(seed), pickup_details: { purchases: [] } });
      return arrived;
    };
    const swapped = await twoOutlets();
    expect((await visit(swapped, inOther, 71)).statusCode).toBe(200);
    await step(swapped, 'GOING_TO_PICKUP');
    expect((await visit(swapped, inHome, 72)).statusCode).toBe(200);
    expect((await detailOf(swapped)).region_checks).toMatchObject({ ASAL: { result: 'SESUAI', other_region: other }, ASAL_1: { result: 'SESUAI', other_region: home } });

    const still = await twoOutlets();
    expect((await visit(still, inHome, 73)).statusCode).toBe(200);
    await step(still, 'GOING_TO_PICKUP');
    expect((await visit(still, inHome, 74)).json().error).toMatchObject({ code: 'REGION_MISMATCH', details: { place_index: 1, order_regions: [other], found: [home] } });

    // Both pressed at the second outlet: that one is right, and the first one was never visited.
    const second = await twoOutlets();
    expect((await visit(second, inOther, 75)).statusCode).toBe(200);
    expect((await detailOf(second)).region_checks.ASAL.result).toBe('SESUAI');
    await step(second, 'GOING_TO_PICKUP');
    expect((await visit(second, inOther, 76)).statusCode).toBe(200);
    expect((await detailOf(second)).region_checks).toMatchObject({ ASAL: { result: 'BERBEDA' }, ASAL_1: { result: 'SESUAI' } });
    const admin = await createActor(resources.db, 'OPS_ADMIN', 'rvl-admin-outlets');
    const marked = (await call('GET', '/admin/orders?limit=100&region_check=BERBEDA', admin.token)).json().data as { id: string; region_flag: string }[];
    expect(marked.filter((row) => [swapped.id, still.id, second.id].includes(row.id))).toMatchObject([{ id: second.id, region_flag: 'BERBEDA' }]);
  });

  it('moves only the outlet the driver is at', async () => {
    const order = await newOrder({ service_code: 'ED_FOOD', pickup: { outlet_name: 'Warung Satu', address: 'Jl. Uji Satu 1', region_name: home }, extra_pickups: [{ outlet_name: 'Warung Dua', address: 'Jl. Uji Dua 2', region_name: home }], destination: { address: 'Rumah Uji Blok A1', region_name: home } });
    await step(order, 'ARRIVED_PICKUP', inHome);
    await step(order, 'PICKED_UP', { ...inHome, evidence_photo: tinyJpeg(53), pickup_details: { purchases: [] } });
    await step(order, 'GOING_TO_PICKUP');
    expect((await step(order, 'ARRIVED_PICKUP', inOther)).json().error.details).toMatchObject({ target: 'ASAL', place_index: 1 });
    expect((await step(order, 'ARRIVED_PICKUP', { ...inOther, region_choice: other })).statusCode).toBe(200);
    const data = await detailOf(order);
    expect(data.pickup.region_name).toBe(home);
    expect(data.pickup.additional[0].region_name).toBe(other);
    expect(data.region_checks.ASAL_1).toMatchObject({ result: 'SESUAI', repriced: { from: home, to: other } });
    expect(data.region_checks.ASAL.repriced).toBeUndefined();
  });

  it('records a choice it cannot apply, tells why, and never stops the step', async () => {
    const send = await newOrder({ extra_destinations: [{ address: 'Rumah Uji Blok B2', region_name: home, recipient_name: 'Penerima Dua', quantity: 1 }] });
    await step(send, 'ARRIVED_PICKUP', inHome);
    await step(send, 'PICKED_UP', { ...inHome, evidence_photo: tinyJpeg(54) });
    await step(send, 'GOING_TO_CUSTOMER');
    expect((await step(send, 'ARRIVED_CUSTOMER', { ...inOther, region_choice: other })).statusCode).toBe(200);
    const several = await detailOf(send);
    expect(several.destination.region_name).toBe(home);
    expect(several.region_checks.TUJUAN).toMatchObject({ result: 'BERBEDA', chosen: other, not_moved: 'BANYAK_PENERIMA' });
    expect(several.events.find((event: { event_type: string }) => event.event_type === 'order.region_chosen').metadata).toMatchObject({ from: home, to: other, not_moved: 'BANYAK_PENERIMA' });

    const order = await newOrder();
    expect((await step(order, 'ARRIVED_PICKUP', { latitude: -8.91, longitude: 115.02, region_choice: bare })).statusCode).toBe(200);
    const data = await detailOf(order);
    expect(data.pickup.region_name).toBe(home);
    expect(data.region_checks.ASAL).toMatchObject({ result: 'BERBEDA', chosen: bare, not_moved: 'BELUM_ADA_TARIF' });
    expect(data.region_checks.ASAL.repriced).toBeUndefined();
  });

  it('Ed-Random has one place: the choice moves its region and ongkir together, and Selesai is checked there', async () => {
    const order = await newOrder();
    const [row] = await resources.db.select({ pricing: orders.pricingSnapshot }).from(orders).where(eq(orders.id, order.id));
    await resources.db.update(orders).set({ pricingSnapshot: { ...(row!.pricing as object), service: { code: 'ED_RANDOM' } } }).where(eq(orders.id, order.id));
    expect((await step(order, 'ARRIVED_PICKUP', { ...inOther, region_choice: other })).statusCode).toBe(200);
    const moved = await detailOf(order);
    expect(moved.pickup.region_name).toBe(other);
    expect(moved.destination.region_name).toBe(other);
    expect(moved.region_checks.ASAL.repriced.delivery_fee_after).toBeGreaterThan(moved.region_checks.ASAL.repriced.delivery_fee_before);
    // Ganti Alamat to a third region: the place is validated from scratch, against the new region.
    const changed = await call('POST', '/driver/orders/' + order.id + '/places/change', order.token, { target: 'DESTINATION', place_index: 0, reason: 'PINDAH_PELANGGAN', photo: tinyJpeg(61), address: 'Rumah Bantuan Baru C4', region_name: third });
    expect(changed.statusCode, changed.body).toBe(200);
    expect((await detailOf(order)).region_places).toMatchObject([{ key: 'ASAL', regions: [third], check: null }]);
    expect((await press(order, inOther)).json().data).toMatchObject({ result: 'BERBEDA', ask: true, order_regions: [third] });
    await press(order, { ...inOther, region_choice: other });
    expect((await step(order, 'PICKED_UP', inOther)).statusCode).toBe(200);
    expect((await press(order, inOther)).json().data).toMatchObject({ target: 'ASAL', result: 'SESUAI' });
    expect((await step(order, 'COMPLETED', { ...inOther, evidence_photo: tinyJpeg(55) })).statusCode).toBe(200);
    expect(Object.keys((await detailOf(order)).region_checks)).toEqual(['ASAL']);
  });

  it('never sends the driver position to the customer', async () => {
    const order = await newOrder();
    await step(order, 'ARRIVED_PICKUP', { ...inHome, accuracy_m: 8 });
    const [row] = await resources.db.select({ customerId: orders.customerId }).from(orders).where(eq(orders.id, order.id));
    const customer = await createCustomer(resources.db);
    await resources.db.update(orders).set({ customerId: customer.customerId }).where(eq(orders.id, order.id));
    expect(row).toBeDefined();
    const list = await call('GET', '/customer/orders?limit=20', customer.token);
    expect(list.json().data).toHaveLength(1);
    expect(list.body).not.toContain('region_checks');
  });

  it('does not take a position far from the region as the point of the outlet', async () => {
    const outlet = async (name: string) => (await resources.db.insert(outlets).values({ areaId, name: name + ' ' + Date.now(), nameNormalized: name.toLowerCase() + ' ' + Date.now(), address: 'Jl. Uji Outlet 1', regionName: home }).returning())[0]!;
    const point = async (id: string) => (await resources.db.select({ latitude: outlets.latitude }).from(outlets).where(eq(outlets.id, id)))[0]!.latitude;
    const food = (outletId: string) => newOrder({ service_code: 'ED_FOOD', pickup: { outlet_id: outletId, region_name: home } });
    const far = await outlet('Warung Jauh Uji');
    await step(await food(far.id), 'ARRIVED_PICKUP', { ...inOther, accuracy_m: 10, region_choice: home });
    expect(await point(far.id)).toBeNull();
    const near = await outlet('Warung Dekat Uji');
    await step(await food(near.id), 'ARRIVED_PICKUP', { ...inHome, accuracy_m: 10 });
    expect(await point(near.id)).not.toBeNull();
    // Akun Uji Coba presses its steps from the office.
    const office = await outlet('Warung Kantor Uji');
    const test = await food(office.id);
    await resources.db.update(drivers).set({ regionCheckExempt: true }).where(eq(drivers.id, test.driverId));
    await step(test, 'ARRIVED_PICKUP', { ...inHome, accuracy_m: 10 });
    expect(await point(office.id)).toBeNull();
  });

  it('has no pickup region to validate or replace until the outlet is set and approved (Outlet Menyusul)', async () => {
    const order = await newOrder();
    const pickup = async (over: Record<string, unknown>) => {
      const [row] = await resources.db.select({ snapshot: orders.pickupSnapshot }).from(orders).where(eq(orders.id, order.id));
      await resources.db.update(orders).set({ pickupSnapshot: { ...(row!.snapshot as Record<string, unknown>), ...over } }).where(eq(orders.id, order.id));
    };
    await pickup({ outlet_pending: true });
    expect((await press(order, { ...inOther, region_choice: other })).json().error).toMatchObject({ code: 'OUTLET_PENDING' });
    // Admin OPS is weighing the ongkir of this very region: it does not change underneath them.
    await pickup({ outlet_pending: false, outlet_approval: { status: 'PENDING', delta: 30_000, at: new Date().toISOString() } });
    expect((await press(order, { ...inOther, region_choice: other })).json().error).toMatchObject({ code: 'OUTLET_APPROVAL_PENDING' });
    expect((await detailOf(order)).pickup.region_name).toBe(home);
    await pickup({ outlet_approval: { status: 'APPROVED', delta: 30_000, at: new Date().toISOString() } });
    expect((await press(order, inHome)).json().data.result).toBe('SESUAI');
  });

  it('starts over at a place the driver replaced (Ganti Alamat)', async () => {
    const order = await newOrder();
    await step(order, 'ARRIVED_PICKUP', inHome);
    await step(order, 'PICKED_UP', { ...inHome, evidence_photo: tinyJpeg(56) });
    await step(order, 'GOING_TO_CUSTOMER');
    await step(order, 'ARRIVED_CUSTOMER', inHome);
    expect((await detailOf(order)).region_checks.TUJUAN).toMatchObject({ result: 'SESUAI' });
    const changed = await call('POST', '/driver/orders/' + order.id + '/places/change', order.token, { target: 'DESTINATION', place_index: 0, reason: 'PINDAH_PELANGGAN', photo: tinyJpeg(57), address: 'Rumah Baru Blok C3', region_name: other });
    expect(changed.statusCode, changed.body).toBe(200);
    const data = await detailOf(order);
    expect(data.region_checks.TUJUAN).toBeUndefined();
    expect(data.region_checks.ASAL).toMatchObject({ result: 'SESUAI' });
    expect((await step(order, 'COMPLETED', inHome)).json().error.code).toBe('REGION_MISMATCH');
    expect((await step(order, 'COMPLETED', inOther)).statusCode).toBe(200);
  });

  it('prices the order as NO LAMKOT when the region the driver is in only has that tariff', async () => {
    const order = await newOrder();
    await step(order, 'ARRIVED_PICKUP', inHome);
    await step(order, 'PICKED_UP', { ...inHome, evidence_photo: tinyJpeg(58) });
    await step(order, 'GOING_TO_CUSTOMER');
    const res = await step(order, 'ARRIVED_CUSTOMER', { latitude: -8.91, longitude: 115.05, region_choice: far });
    expect(res.statusCode, res.body).toBe(200);
    const data = await detailOf(order);
    expect(data.destination.region_name).toBe(far);
    expect(data.region_checks.TUJUAN.repriced).toMatchObject({ from: home, to: far, delivery_fee_before: 10000, delivery_fee_after: 30000 });
    expect(data.delivery_fee).toBe(30000);
  });

  it('shows Admin which orders to look at, and filters them', async () => {
    const admin = await createActor(resources.db, 'OPS_ADMIN', 'rvl-admin-list');
    const fine = await newOrder(); const replaced = await newOrder(); const confirmed = await newOrder(); const blank = await newOrder();
    await step(fine, 'ARRIVED_PICKUP', inHome); await step(replaced, 'ARRIVED_PICKUP', { ...inOther, region_choice: other });
    await step(confirmed, 'ARRIVED_PICKUP', { ...inOther, region_choice: home }); await step(blank, 'ARRIVED_PICKUP');
    await step(fine, 'PICKED_UP', { ...inHome, evidence_photo: tinyJpeg(59) }); await step(fine, 'GOING_TO_CUSTOMER'); await step(fine, 'ARRIVED_CUSTOMER', inHome);
    const ids = new Map([[fine.id, 'fine'], [replaced.id, 'replaced'], [confirmed.id, 'confirmed'], [blank.id, 'blank']]);
    const list = async (filter: string) => {
      const res = await call('GET', '/admin/orders?limit=100' + filter, admin.token);
      expect(res.statusCode, res.body).toBe(200);
      return (res.json().data as { id: string; region_flag: string | null }[]).filter((row) => ids.has(row.id)).map((row) => [ids.get(row.id), row.region_flag]).sort();
    };
    expect(await list('')).toEqual([['blank', null], ['confirmed', 'BERBEDA'], ['fine', null], ['replaced', 'DIGANTI']]);
    expect(await list('&region_check=DIGANTI')).toEqual([['replaced', 'DIGANTI']]);
    expect(await list('&region_check=BERBEDA')).toEqual([['confirmed', 'BERBEDA']]);
    expect(await list('&region_check=SESUAI')).toEqual([['fine', null]]);
    expect(await list('&region_check=BELUM')).toEqual([['blank', null], ['confirmed', 'BERBEDA'], ['replaced', 'DIGANTI']]);
    expect((await call('GET', '/driver/orders?region_check=BERBEDA', fine.token)).statusCode).toBe(400);
  });
});

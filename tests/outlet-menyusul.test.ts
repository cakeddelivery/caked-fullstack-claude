import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { orders, outlets, setupCharges } from '../src/db/schema.js';
import { regionKey } from '../src/modules/master/region.js';
import { flagLongOutletSearches } from '../src/modules/orders/outlet-search.js';
import { authHeader, createActor, createArea, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig, tinyJpeg, uniquePhone, withDriverParties } from './helpers.js';

const databaseUrl = requireTestDatabase();

/** Outlet Menyusul (Cak Ed, 29 Nov 2026): the customer leaves the outlet to the driver, who sets it once found. */
describe.skipIf(!databaseUrl)('Outlet Menyusul', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let areaId = '';
  let driver: { userId: string; driverId: string; token: string };
  let hrd: { userId: string; token: string };
  let photoSeed = 700;

  const call = (method: 'GET' | 'POST', url: string, token: string, payload?: unknown, headers: Record<string, string> = {}) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...authHeader(token), ...headers, ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
  const create = async (overrides: Record<string, unknown> = {}) => {
    const response = await call('POST', '/driver/orders', driver.token, withDriverParties({
      service_code: 'ED_FOOD', customer_name: 'Bu Rina', customer_whatsapp: uniquePhone(), pickup: { outlet_pending: true, region_name: 'Lamongan Kota' },
      destination: { address: 'Perumahan Deltasari Blok A1', region_name: 'Lamongan Kota' }, tariff_type: 'LAMKOT', route: 'BEDA_ARAH', order_count: 1, payment_method: 'CASH_COD', ...overrides,
    }), idem());
    return response;
  };
  const detail = async (orderId: string) => (await call('GET', '/driver/orders/' + orderId, driver.token)).json().data as { status: string; delivery_fee: number; total_amount: number; next_progress: string | null; pickup: { outlet_pending?: boolean; search_started_at?: string; outlet_name?: string | null; region_name: string | null; address: string; outlet_approval?: { status: string; delta: number } } };
  const makeOutlet = async (name: string, region: string, point: { lat: number; lng: number } | null) => {
    const [row] = await resources.db.insert(outlets).values({ areaId, name, nameNormalized: name.toLowerCase(), address: 'Jl. ' + name, regionName: region, status: 'ACTIVE', ...(point ? { latitude: point.lat.toFixed(6), longitude: point.lng.toFixed(6) } : {}) }).returning();
    return row!.id;
  };
  const setOutlet = (orderId: string, outletId: string, at: { lat: number; lng: number }, withPhoto = true) =>
    call('POST', '/driver/orders/' + orderId + '/outlet', driver.token, { outlet_id: outletId, ...(withPhoto ? { photo: tinyJpeg(photoSeed += 1) } : {}), latitude: at.lat, longitude: at.lng, accuracy_m: 10 });
  const search = async (orderId: string) => {
    const started = await call('POST', '/driver/orders/' + orderId + '/progress', driver.token, { progress_type: 'GOING_TO_PICKUP' });
    expect(started.statusCode, started.body).toBe(200);
  };

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    areaId = await createArea(resources.db, 'OMN');
    await resources.db.insert(setupCharges).values([
      { areaId, regionName: 'Lamongan Kota', regionKey: regionKey('Lamongan Kota'), tariffType: 'LAMKOT', amount: 10000 },
      { areaId, regionName: 'Babat', regionKey: regionKey('Babat'), tariffType: 'NO_LAMKOT', amount: 20000 },
      { areaId, regionName: 'Paciran', regionKey: regionKey('Paciran'), tariffType: 'NO_LAMKOT', amount: 60000 },
    ]);
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3341));
    driver = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
    hrd = await createActor(resources.db, 'HRD', 'HRD Uji Outlet');
  });
  afterAll(async () => {
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('creates an order without an outlet and keeps it from moving past searching', async () => {
    const response = await create();
    expect(response.statusCode, response.body).toBe(201);
    const order = response.json().data as { id: string };
    const fresh = await detail(order.id);
    expect(fresh.pickup).toMatchObject({ outlet_pending: true, address: 'Outlet belum ditentukan', region_name: 'Lamongan Kota' });
    await search(order.id);
    const searching = await detail(order.id);
    expect(searching.status).toBe('GOING_TO_PICKUP');
    expect(searching.pickup.search_started_at).toBeTruthy();
    const blocked = await call('POST', '/driver/orders/' + order.id + '/progress', driver.token, { progress_type: 'ARRIVED_PICKUP' });
    expect(blocked.statusCode).toBe(422);
    expect(blocked.json().error.code).toBe('OUTLET_PENDING');
  });

  it('refuses outlet terserah for Ed Send and with extra places', async () => {
    expect((await create({ service_code: 'ED_SEND', item_description: 'Dokumen' })).statusCode).toBe(400);
    expect((await create({ extra_pickups: [{ address: 'Warung Dua, Jl. Lamongrejo 2' }] })).statusCode).toBe(400);
    expect((await create({ pickup: { outlet_pending: true } })).statusCode).toBe(400);
  });

  it('sets a listed outlet standing at it, prices from its region and lets the driver go on', async () => {
    const order = (await create()).json().data as { id: string };
    const outletId = await makeOutlet('Warung Deltasari', 'Lamongan Kota', { lat: -7.1160, lng: 112.4160 });
    // Not started searching yet.
    expect((await setOutlet(order.id, outletId, { lat: -7.1160, lng: 112.4160 })).statusCode).toBe(422);
    await search(order.id);
    const far = await setOutlet(order.id, outletId, { lat: -7.1300, lng: 112.4160 });
    expect(far.statusCode).toBe(422);
    expect(far.json().error.code).toBe('OUTLET_TOO_FAR');
    // A listed outlet with a point needs no photo: the phone's position is the proof.
    const done = await setOutlet(order.id, outletId, { lat: -7.1161, lng: 112.4161 }, false);
    expect(done.statusCode, done.body).toBe(200);
    const after = await detail(order.id);
    expect(after.pickup).toMatchObject({ outlet_name: 'Warung Deltasari', region_name: 'Lamongan Kota', outlet_approval: { status: 'APPROVED', delta: 0 } });
    expect(after.pickup.outlet_pending).toBeUndefined();
    // Once set it cannot be set again.
    expect((await setOutlet(order.id, outletId, { lat: -7.1161, lng: 112.4161 })).statusCode).toBe(422);
  });

  it('gives an outlet without a point the driver\'s position', async () => {
    const order = (await create()).json().data as { id: string };
    const outletId = await makeOutlet('Bakso Baru Tanpa Titik', 'Lamongan Kota', null);
    await search(order.id);
    // A new outlet (no point yet) needs the front photo.
    const photoless = await setOutlet(order.id, outletId, { lat: -7.2, lng: 112.5 }, false);
    expect(photoless.statusCode).toBe(400);
    const done = await setOutlet(order.id, outletId, { lat: -7.2, lng: 112.5 });
    expect(done.statusCode, done.body).toBe(200);
    const [saved] = await resources.db.select().from(outlets).where(eq(outlets.id, outletId));
    expect(Number(saved!.latitude)).toBeCloseTo(-7.2, 5);
    expect(Number(saved!.longitude)).toBeCloseTo(112.5, 5);
  });

  it('lets a small ongkir rise through and holds a big one for Admin OPS, who can send the driver back', async () => {
    const small = (await create()).json().data as { id: string; total_amount: number };
    const babat = await makeOutlet('Soto Babat', 'Babat', { lat: -7.10, lng: 112.20 });
    await search(small.id);
    expect((await setOutlet(small.id, babat, { lat: -7.10, lng: 112.20 })).statusCode).toBe(200);
    const smallAfter = await detail(small.id);
    expect(smallAfter.total_amount).toBeGreaterThan(small.total_amount);
    expect(smallAfter.pickup.outlet_approval!.status).toBe('APPROVED');

    const big = (await create()).json().data as { id: string; total_amount: number };
    const paciran = await makeOutlet('Sate Paciran', 'Paciran', { lat: -6.88, lng: 112.37 });
    await search(big.id);
    expect((await setOutlet(big.id, paciran, { lat: -6.88, lng: 112.37 })).statusCode).toBe(200);
    const held = await detail(big.id);
    expect(held.pickup.outlet_approval).toMatchObject({ status: 'PENDING' });
    expect(held.pickup.outlet_approval!.delta).toBeGreaterThan(20_000);
    const blocked = await call('POST', '/driver/orders/' + big.id + '/progress', driver.token, { progress_type: 'ARRIVED_PICKUP' });
    expect(blocked.statusCode).toBe(422);
    expect(blocked.json().error.code).toBe('OUTLET_APPROVAL_PENDING');

    const rejected = await call('POST', '/admin/orders/' + big.id + '/outlet-approval', hrd.token, { approve: false, note: 'Terlalu jauh' });
    expect(rejected.statusCode, rejected.body).toBe(200);
    const back = await detail(big.id);
    expect(back.pickup).toMatchObject({ outlet_pending: true, region_name: 'Lamongan Kota', address: 'Outlet belum ditentukan' });
    expect(back.total_amount).toBe(big.total_amount);
    expect((await call('POST', '/admin/orders/' + big.id + '/outlet-approval', hrd.token, { approve: true })).statusCode).toBe(422);

    // The driver finds another outlet and, this time, Admin OPS approves.
    expect((await setOutlet(big.id, paciran, { lat: -6.88, lng: 112.37 })).statusCode).toBe(200);
    expect((await call('POST', '/admin/orders/' + big.id + '/outlet-approval', driver.token, { approve: true })).statusCode).toBe(403);
    expect((await call('POST', '/admin/orders/' + big.id + '/outlet-approval', hrd.token, { approve: true })).statusCode).toBe(200);
    const go = await call('POST', '/driver/orders/' + big.id + '/progress', driver.token, { progress_type: 'ARRIVED_PICKUP' });
    expect(go.statusCode, go.body).toBe(200);
  });

  it('cancels with Outlet tidak ditemukan at no cost', async () => {
    const order = (await create()).json().data as { id: string };
    await search(order.id);
    const cancelled = await call('POST', '/driver/orders/' + order.id + '/cancel', driver.token, { reason_code: 'OUTLET_NOT_FOUND' });
    expect(cancelled.statusCode, cancelled.body).toBe(200);
    expect((await detail(order.id)).status).toBe('CANCELLED');
  });

  it('alerts once when the search passes 60 minutes', async () => {
    const order = (await create()).json().data as { id: string };
    await search(order.id);
    expect(await flagLongOutletSearches(resources.db, new Date())).toBe(0);
    const later = new Date(Date.now() + 61 * 60_000);
    expect(await flagLongOutletSearches(resources.db, later)).toBeGreaterThanOrEqual(1);
    expect(await flagLongOutletSearches(resources.db, later)).toBe(0);
    const [row] = await resources.db.select({ status: orders.status }).from(orders).where(eq(orders.id, order.id));
    expect(row!.status).toBe('GOING_TO_PICKUP');
  });
});

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { orderEvents, setupCharges } from '../src/db/schema.js';
import { regionKey } from '../src/modules/master/region.js';
import { authHeader, createArea, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig, uniquePhone, withDriverParties } from './helpers.js';

const databaseUrl = requireTestDatabase();

/** Revisi Cak Ed 22 Nov 2026, tahap 1: jeda antar progress, charge tambah tempat <= 25 m, layanan di daftar order. */
describe.skipIf(!databaseUrl)('Revisi 22 Nov tahap 1', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let areaId = '';
  let driver: { userId: string; driverId: string; token: string };

  const call = (method: 'GET' | 'POST', url: string, token: string, payload?: unknown, headers: Record<string, string> = {}) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...authHeader(token), ...headers, ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
  const create = async (service = 'ED_FOOD') => {
    const response = await call('POST', '/driver/orders', driver.token, withDriverParties({
      service_code: service, customer_name: 'Bu Rina', customer_whatsapp: uniquePhone(), pickup: { address: 'Warung Satu, Jl. Lamongrejo 1' },
      destination: { address: 'Perumahan Deltasari Blok A1', region_name: 'Lamongan Kota' }, tariff_type: 'LAMKOT', route: 'BEDA_ARAH', order_count: 1, payment_method: 'CASH_COD', item_description: 'Nasi 2 bungkus',
    }), idem());
    expect(response.statusCode).toBe(201);
    return response.json().data as { id: string; state_version: number };
  };
  const progress = (orderId: string, progress_type: string, extra: Record<string, unknown> = {}) => call('POST', '/driver/orders/' + orderId + '/progress', driver.token, { progress_type, ...extra });
  /** Moves the last progress event of an order back in time, as if the driver had waited. */
  const ageLastProgress = (orderId: string, seconds: number) => resources.db.update(orderEvents).set({ occurredAt: new Date(Date.now() - seconds * 1000) }).where(eq(orderEvents.orderId, orderId));

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    areaId = await createArea(resources.db, 'R22');
    await resources.db.insert(setupCharges).values({ areaId, regionName: 'Lamongan Kota', regionKey: regionKey('Lamongan Kota'), tariffType: 'LAMKOT', amount: 10000 });
    app = await buildApp({ ...testConfig(databaseUrl!, storageDir, 3311), progressGapSeconds: 120 });
    driver = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
  });
  afterAll(async () => {
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('asks for a 2 minute gap between progress steps without naming it, except for steps saved offline', async () => {
    const order = await create();
    expect((await progress(order.id, 'GOING_TO_PICKUP')).statusCode).toBe(200);
    const soon = await progress(order.id, 'ARRIVED_PICKUP');
    expect(soon.statusCode).toBe(422);
    expect(soon.json().error.code).toBe('PROGRESS_TOO_SOON');
    expect(soon.json().error.message).toBe('Sesuaikan progress dengan kondisi lapangan.');
    const detail = (await call('GET', '/driver/orders/' + order.id, driver.token)).json().data;
    expect(detail.progress_wait_seconds).toBeGreaterThan(100);
    expect(detail.progress_wait_seconds).toBeLessThanOrEqual(120);
    // A step kept on the phone without signal is sent right after the one before it.
    expect((await progress(order.id, 'ARRIVED_PICKUP', { queued: true })).statusCode).toBe(200);
    await ageLastProgress(order.id, 121);
    expect((await call('GET', '/driver/orders/' + order.id, driver.token)).json().data.progress_wait_seconds).toBe(0);
    expect((await progress(order.id, 'PICKED_UP')).statusCode).toBe(200);
  });

  it('keeps the Tambah Tempat charge on by default and checks a free place is really within 25 m', async () => {
    const order = await create();
    await resources.db.update(orderEvents).set({ occurredAt: new Date(Date.now() - 600_000) }).where(eq(orderEvents.orderId, order.id));
    expect((await progress(order.id, 'GOING_TO_PICKUP', { latitude: -7.1167, longitude: 112.4167, accuracy_m: 5 })).statusCode).toBe(200);
    const charged = await call('POST', '/driver/orders/' + order.id + '/pickups', driver.token, { outlet_name: 'Warung Dua', address: 'Jl. Lamongrejo 2' });
    expect(charged.statusCode).toBe(200);
    // About 200 m away from the last recorded position: the free declaration is refused.
    const far = await call('POST', '/driver/orders/' + order.id + '/pickups', driver.token, { outlet_name: 'Warung Tiga', address: 'Jl. Lamongrejo 30', over_25m: false, latitude: -7.1185, longitude: 112.4167, accuracy_m: 5 });
    expect(far.statusCode).toBe(422);
    expect(far.json().error.code).toBe('PLACE_OVER_25M');
    // About 10 m away: free.
    const near = await call('POST', '/driver/orders/' + order.id + '/pickups', driver.token, { outlet_name: 'Warung Empat', address: 'Jl. Lamongrejo 3', over_25m: false, latitude: -7.11679, longitude: 112.4167, accuracy_m: 5 });
    expect(near.statusCode).toBe(200);
    const places = (await call('GET', '/driver/orders/' + order.id, driver.token)).json().data.pickup.additional as { outlet_name: string; stop_amount: number }[];
    expect(places.find((place) => place.outlet_name === 'Warung Dua')!.stop_amount).toBeGreaterThan(0);
    expect(places.find((place) => place.outlet_name === 'Warung Empat')!.stop_amount).toBe(0);
  });

  it('names the service of every order in the driver list', async () => {
    await create('ED_SEND');
    const rows = (await call('GET', '/driver/orders?scope=active&limit=10', driver.token)).json().data as { service_code: string; service_name: string }[];
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((row) => row.service_code && row.service_name)).toBe(true);
    expect(rows.some((row) => row.service_code === 'ED_SEND' && row.service_name === 'Ed Send')).toBe(true);
  });
});

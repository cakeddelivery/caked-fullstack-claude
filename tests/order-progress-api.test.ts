import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { setupCharges } from '../src/db/schema.js';
import { regionKey } from '../src/modules/master/region.js';
import { authHeader, createActor, createArea, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig, tinyJpeg, uniquePhone } from './helpers.js';

const databaseUrl = requireTestDatabase();

/** Cak Ed, 22 Des 2026: the same progress for every role that sees an order. The customer and the Merchant get the steps with their hours, never the audit trail behind them. */
describe.skipIf(!databaseUrl)('Progress order untuk pelanggan dan Merchant', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-progress-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let ops: { token: string }; let merchant: { token: string }; let driver: { driverId: string; token: string };
  let orderId = ''; let portal = '';
  const call = (method: 'GET' | 'POST' | 'PATCH', url: string, token: string | null, payload?: unknown) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...(token ? authHeader(token) : {}), ...idem(), ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
  const press = async (progress_type: string, extra: Record<string, unknown> = {}) => {
    const answer = await call('POST', '/driver/orders/' + orderId + '/progress', driver.token, { progress_type, ...extra });
    expect(answer.statusCode, answer.body).toBe(200);
  };
  type Progress = { service_code: string; service_family: string; stops: { total: number; picked: number; names: (string | null)[] }; events: { status: string; at: string }[] };
  const statuses = (progress: Progress): string[] => progress.events.map((event) => event.status);

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    const areaId = await createArea(resources.db, 'OPG');
    await resources.db.insert(setupCharges).values({ areaId, regionName: 'Lamongan Kota', regionKey: regionKey('Lamongan Kota'), tariffType: 'LAMKOT', amount: 8000 });
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3134));
    ops = await createActor(resources.db, 'OPS_ADMIN', 'Ops Progress');
    merchant = await createActor(resources.db, 'MERCHANT', 'Pemilik Progress');
    await call('POST', '/merchant/profile', merchant.token, { name: 'Warung Progress', merchant_type: 'FOOD', area_id: areaId, address: 'Jl. Progress No. 1' });
    const branchId = (await call('GET', '/merchant/branches', merchant.token)).json().data[0].id as string;
    await call('PATCH', '/admin/merchant-branches/' + branchId + '/region', ops.token, { region_name: 'Lamongan Kota', tariff_type: 'LAMKOT' });
    const meal = (await call('POST', '/merchant/products', merchant.token, { branch_id: branchId, name: 'Soto', price: 15_000 })).json().data.id as string;
    const guest = (await call('POST', '/auth/guest', null, { whatsapp_number: uniquePhone(), name: 'Pelanggan Progress' })).json().data.session.access_token as string;
    const checkout = await call('POST', '/customer/orders', guest, { merchant_branch_id: branchId, items: [{ product_id: meal, quantity: 1 }], destination: { address: 'Jl. Tujuan No. 2', region_name: 'Lamongan Kota' }, payment_method: 'CASH_COD' });
    expect(checkout.statusCode, checkout.body).toBe(201);
    orderId = checkout.json().data.id as string;
    portal = '/public/orders/' + (checkout.json().data.portal_url as string).split('/').at(-1);
    driver = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', balanceAmount: 200_000 });
  }, 60_000);
  afterAll(async () => { await app?.close(); await resources.client.end(); rmSync(storageDir, { recursive: true, force: true }); });

  it('pelanggan melihat langkah sejak mencari driver', async () => {
    const progress = (await call('GET', portal, null)).json().data.progress as Progress;
    expect(progress).toMatchObject({ service_code: 'ED_FOOD', service_family: 'MARKETPLACE', stops: { total: 1, picked: 0 } });
    expect(statuses(progress)).toEqual(['WAITING_ADMIN']);
  });

  it('Merchant dan pelanggan melihat langkah yang sama, tanpa catatan yang tidak memindahkan order', async () => {
    expect((await call('POST', '/admin/orders/' + orderId + '/assign-driver', ops.token, { driver_id: driver.driverId })).statusCode).toBe(200);
    await press('GOING_TO_PICKUP');
    await press('ARRIVED_PICKUP');
    await press('PICKED_UP', { evidence_photo: tinyJpeg(40) });
    const photo = await call('POST', '/driver/orders/' + orderId + '/rain-request', driver.token, { photo: tinyJpeg(41) });
    expect(photo.statusCode, photo.body).toBeLessThan(300);
    const expected = ['WAITING_ADMIN', 'ASSIGNED', 'GOING_TO_PICKUP', 'ARRIVED_PICKUP', 'PICKED_UP'];
    const seen = (await call('GET', portal, null)).json().data;
    expect(statuses(seen.progress)).toEqual(expected);
    const mine = (await call('GET', '/merchant/orders/' + orderId, merchant.token)).json().data;
    expect(statuses(mine.progress)).toEqual(expected);
    expect(Object.keys(mine.progress.events[0]).sort()).toEqual(['at', 'status']);
    expect(statuses((await call('GET', portal + '/history/' + orderId, null)).json().data.progress)).toEqual(expected);
  });

  it('Merchant tidak melihat nama toko lain pada order yang sama', async () => {
    const added = await call('POST', '/driver/orders/' + orderId + '/pickups', driver.token, { outlet_name: 'Toko Sebelah', address: 'Jl. Sebelah No. 9', region_name: 'Lamongan Kota' });
    expect(added.statusCode, added.body).toBeLessThan(300);
    const mine = (await call('GET', '/merchant/orders/' + orderId, merchant.token)).json().data.progress as Progress;
    expect(mine.stops.total).toBe(2);
    expect(JSON.stringify(mine)).not.toContain('Toko Sebelah');
    const seen = (await call('GET', portal, null)).json().data.progress as Progress;
    expect(seen.stops.names[1]).toBe('Toko Sebelah');
  });
});

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { appSettings, driverLocations, drivers, orderAssignments, orderOffers, orders, setupCharges } from '../src/db/schema.js';
import { regionKey } from '../src/modules/master/region.js';
import { createDispatchService, DISPATCH_SETTINGS_KEY } from '../src/modules/orders/dispatch.js';
import { buildDurationTable, median, referenceRegion, remainingMinutes, typicalMinutes } from '../src/modules/orders/driver-request.js';
import { authHeader, createActor, createArea, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig, uniquePhone, withDriverParties } from './helpers.js';

const fee = (region: string): number => ({ babat: 14000, 'lamongan kota': 8000 } as Record<string, number>)[region.toLowerCase()] ?? 0;

describe('Perkiraan menit tunggu driver', () => {
  it('memakai wilayah dengan ongkir lebih tinggi sebagai acuan, seri ke tujuan', () => {
    expect(referenceRegion('Lamongan Kota', 'Babat', fee)).toBe('Babat');
    expect(referenceRegion('Babat', 'Lamongan Kota', fee)).toBe('Babat');
    expect(referenceRegion('Lamongan Kota', 'Lamongan Kota', fee)).toBe('Lamongan Kota');
    expect(referenceRegion('Desa A', 'Desa B', fee)).toBe('Desa B');
    expect(referenceRegion(null, 'Babat', fee)).toBe('Babat');
    expect(referenceRegion(undefined, null, fee)).toBeNull();
  });

  it('memakai nilai tengah wilayah itu, atau semua wilayah bila datanya kurang, atau tidak ada perkiraan', () => {
    const rows = [
      { pickup: 'Lamongan Kota', destination: 'Babat', minutes: 30 }, { pickup: 'Babat', destination: 'Lamongan Kota', minutes: 40 }, { pickup: null, destination: 'Babat', minutes: 50 },
      { pickup: null, destination: 'Lamongan Kota', minutes: 10 }, { pickup: null, destination: 'Lamongan Kota', minutes: 12 },
      { pickup: null, destination: 'Babat', minutes: 1 }, { pickup: null, destination: 'Babat', minutes: 999 },
    ];
    const table = buildDurationTable(rows, fee);
    expect(table.all).toHaveLength(5);
    expect(typicalMinutes(table, 'babat')).toEqual({ minutes: 40, basis: 'REGION' });
    expect(typicalMinutes(table, 'Desa Baru')).toEqual({ minutes: 30, basis: 'ALL' });
    expect(typicalMinutes(buildDurationTable(rows.slice(0, 2), fee), 'Babat')).toBeNull();
    expect(median([4, 1, 3, 2])).toBe(2.5);
  });

  it('menghitung sisa menit dari lama berjalan dan tidak pernah di bawah batas bawah', () => {
    expect(remainingMinutes(20, 5)).toBe(15);
    expect(remainingMinutes(20, 5.2)).toBe(15);
    expect(remainingMinutes(20, 19.5)).toBe(2);
    expect(remainingMinutes(20, 45)).toBe(2);
  });
});

const databaseUrl = requireTestDatabase();
// Nicknames are unique across the shared test database, which is never reset.
const tag = Date.now().toString(36).slice(-5);

describe.skipIf(!databaseUrl)('Marketplace: pelanggan memilih driver dan gender', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  const db = resources.db;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let areaId = '';
  let branchId = '';
  let productId = '';
  let guest = '';
  let maker: { userId: string; driverId: string; token: string };
  let free: { userId: string; driverId: string; token: string };
  let busy: { userId: string; driverId: string; token: string };
  let busyOrderId = '';
  const worker = createDispatchService(db, async () => { throw new Error('unused'); });

  const call = (method: 'GET' | 'POST' | 'PATCH' | 'PUT', url: string, token: string | null, payload?: unknown, headers: Record<string, string> = {}) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...(token ? authHeader(token) : {}), ...headers, ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
  const settings = (value: { enabled: boolean; offer_seconds: number; max_drivers: number }) => db.insert(appSettings).values({ key: DISPATCH_SETTINGS_KEY, value }).onConflictDoUpdate({ target: appSettings.key, set: { value } });
  /** An order as a driver would enter it: it starts assigned to that driver. */
  const driverOrder = async (who: { token: string; driverId: string }) => {
    await db.update(drivers).set({ bidStatus: 'ON_BID', currentOperationalState: 'STAY', currentActiveOrderCount: 0 }).where(eq(drivers.id, who.driverId));
    const response = await call('POST', '/driver/orders', who.token, withDriverParties({
      service_code: 'ED_SEND', customer_name: 'Bu Sari', customer_whatsapp: uniquePhone(), pickup: { address: 'Toko Berkah, Jl. Lamongrejo 12' },
      destination: { address: 'Perumahan Deltasari Blok C7', region_name: 'Lamongan Kota' }, tariff_type: 'LAMKOT', route: 'BEDA_ARAH', order_count: 1, payment_method: 'CASH_COD',
    }), idem());
    expect(response.statusCode).toBe(201);
    return (response.json().data as { id: string }).id;
  };
  const checkout = (extra: Record<string, unknown>) => call('POST', '/customer/orders', guest, {
    merchant_branch_id: branchId, items: [{ product_id: productId, quantity: 1 }], destination: { address: 'Perumahan Melati Blok A1', region_name: 'Lamongan Kota' }, payment_method: 'CASH_COD', ...extra,
  }, idem());
  const listing = async (gender?: 'L' | 'P') => (await call('POST', '/marketplace/drivers', null, { merchant_branch_id: branchId, destination_region: 'Lamongan Kota', ...(gender ? { gender } : {}) })).json().data as {
    drivers: { id: string; name: string; gender: string | null; status: string; wait_minutes: number | null; is_gacor: boolean }[]; gender_counts: { all: number; L: number; P: number } };
  const pendingOffer = async (orderId: string) => (await db.select().from(orderOffers).where(and(eq(orderOffers.orderId, orderId), eq(orderOffers.status, 'PENDING'))))[0];
  const answer = (token: string, offerId: string, action: 'accept' | 'decline') => app.inject({ method: 'POST', url: '/api/v1/driver/offers/' + offerId + '/' + action, headers: authHeader(token) });

  beforeAll(async () => {
    await prepareDatabase(db);
    areaId = await createArea(db, 'RQD');
    await db.insert(setupCharges).values([
      { areaId, regionName: 'Lamongan Kota', regionKey: regionKey('Lamongan Kota'), tariffType: 'LAMKOT', amount: 8000 },
      { areaId, regionName: 'Babat', regionKey: regionKey('Babat'), tariffType: 'LAMKOT', amount: 14000 },
    ]);
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3133));
    const ops = await createActor(db, 'OPS_ADMIN', 'Ops Request');
    const merchant = await createActor(db, 'MERCHANT', 'Pemilik Warung Request');
    await call('POST', '/merchant/profile', merchant.token, { name: 'Warung Pilih Driver ' + Date.now(), merchant_type: 'FOOD', area_id: areaId, address: 'Jl. Pilih Driver No. 1' });
    branchId = (await call('GET', '/merchant/branches', merchant.token)).json().data[0].id as string;
    await call('PATCH', '/admin/merchant-branches/' + branchId + '/region', ops.token, { region_name: 'Lamongan Kota', tariff_type: 'LAMKOT' });
    productId = (await call('POST', '/merchant/products', merchant.token, { branch_id: branchId, name: 'Nasi Goreng', price: 20000, category: 'Makanan' })).json().data.id as string;
    guest = (await call('POST', '/auth/guest', null, { whatsapp_number: uniquePhone(), name: 'Pelanggan Pilih Driver' })).json().data.session.access_token as string;

    maker = await createDriver(db, areaId, { username: 'Pembuat' + tag });
    // Finished orders of 18, 20 and 22 minutes in this area give the history the estimate is built from.
    for (const minutes of [18, 20, 22]) {
      const id = await driverOrder(maker);
      const finished = new Date(Date.now() - 3_600_000);
      await db.update(orderAssignments).set({ assignedAt: new Date(finished.getTime() - minutes * 60_000), status: 'ENDED', endedAt: finished }).where(eq(orderAssignments.orderId, id));
      await db.update(orders).set({ status: 'COMPLETED', completedAt: finished }).where(eq(orders.id, id));
    }
    await db.update(drivers).set({ bidStatus: 'OFF_BID', currentOperationalState: null, currentActiveOrderCount: 0 }).where(eq(drivers.id, maker.driverId));

    free = await createDriver(db, areaId, { username: 'Dewi' + tag, gender: 'P', bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
    busy = await createDriver(db, areaId, { username: 'Bagas' + tag, gender: 'L', bidStatus: 'ON_BID', gacorSince: new Date() });
    busyOrderId = await driverOrder(busy);
    await db.update(orderAssignments).set({ assignedAt: new Date(Date.now() - 5 * 60_000) }).where(eq(orderAssignments.orderId, busyOrderId));
  });
  afterAll(async () => {
    await settings({ enabled: false, offer_seconds: 30, max_drivers: 3 });
    await app.close(); await resources.client.end(); rmSync(storageDir, { recursive: true, force: true });
  });

  it('shows who is ON BID, who is free, the minutes a busy driver still needs, and how many of each gender', async () => {
    const data = await listing();
    expect(data.gender_counts).toEqual({ all: 2, L: 1, P: 1 });
    // Gacor first, then ready drivers, then the smallest wait (Cak Ed, 16 Nov 2026).
    expect(data.drivers.map((row) => row.name)).toEqual(['Bagas' + tag, 'Dewi' + tag]);
    expect(data.drivers[1]).toMatchObject({ status: 'READY', wait_minutes: 0, gender: 'P', photo_url: null });
    expect(data.drivers[0]).toMatchObject({ status: 'BUSY', is_gacor: true, gender: 'L' });
    // Usual 20 minutes in Lamongan Kota, 5 of them already gone.
    expect(data.drivers[0]!.wait_minutes).toBeGreaterThanOrEqual(14);
    expect(data.drivers[0]!.wait_minutes).toBeLessThanOrEqual(16);
    expect(JSON.stringify(data)).not.toContain('whatsapp');

    const women = await listing('P');
    expect(women.drivers.map((row) => row.name)).toEqual(['Dewi' + tag]);
    expect(women.gender_counts).toEqual({ all: 2, L: 1, P: 1 });
    expect((await call('POST', '/marketplace/drivers', null, { merchant_branch_id: branchId, destination_region: 'Lamongan Kota', gender: 'X' })).statusCode).toBe(400);
  });

  it('offers the order to the chosen busy driver at once, even with automatic dispatch off, and an accept assigns it', async () => {
    await settings({ enabled: false, offer_seconds: 30, max_drivers: 3 });
    const response = await checkout({ requested_driver_id: busy.driverId });
    expect(response.statusCode).toBe(201);
    expect(response.json().data).toMatchObject({ request_offer: 'SENT', requested: { driver_id: busy.driverId, gender: null } });
    const orderId = response.json().data.id as string;
    const offer = await pendingOffer(orderId);
    expect(offer).toMatchObject({ driverId: busy.driverId, tier: 'REQUEST' });
    const shown = (await call('GET', '/driver/offers/current', busy.token)).json().data.offer;
    expect(shown).toMatchObject({ order_id: orderId, tier: 'REQUEST', requested_by_customer: true });
    expect(shown.seconds_left).toBeGreaterThan(30);
    expect((await answer(busy.token, offer!.id, 'accept')).statusCode).toBe(200);
    const [order] = await db.select().from(orders).where(eq(orders.id, orderId));
    expect(order).toMatchObject({ status: 'ASSIGNED', assignedDriverId: busy.driverId });
  });

  it('moves on without a queue penalty when the chosen driver declines, and Ops Admin gets it while dispatch is off', async () => {
    await settings({ enabled: false, offer_seconds: 30, max_drivers: 3 });
    const response = await checkout({ requested_driver_id: free.driverId, requested_gender: 'P' });
    expect(response.statusCode).toBe(201);
    const orderId = response.json().data.id as string;
    const offer = await pendingOffer(orderId);
    expect(offer!.driverId).toBe(free.driverId);
    const declined = await answer(free.token, offer!.id, 'decline');
    expect(declined.json().data).toMatchObject({ status: 'DECLINED', miss_count: 0, moved_to_back: false });
    expect(await pendingOffer(orderId)).toBeUndefined();
    const [order] = await db.select().from(orders).where(eq(orders.id, orderId));
    expect(order).toMatchObject({ status: 'WAITING_ADMIN', assignedDriverId: null, dispatchState: null, requestedGender: 'P' });
    const [driver] = await db.select().from(drivers).where(eq(drivers.id, free.driverId));
    expect(driver!.offerMissCount).toBe(0);
    await db.update(orders).set({ status: 'CANCELLED' }).where(eq(orders.id, orderId));
  });

  it('continues the usual dispatch, only among drivers of the asked gender, when the chosen driver does not answer', async () => {
    await settings({ enabled: true, offer_seconds: 30, max_drivers: 3 });
    const man = await createDriver(db, areaId, { username: 'Joko' + tag, gender: 'L', bidStatus: 'ON_BID', currentOperationalState: 'STAY', staySince: new Date(Date.now() - 90 * 60_000) });
    const woman = await createDriver(db, areaId, { username: 'Sari' + tag, gender: 'P', bidStatus: 'ON_BID', currentOperationalState: 'STAY', staySince: new Date(Date.now() - 10 * 60_000) });
    for (const who of [man, woman]) await db.insert(driverLocations).values({ driverId: who.driverId, latitude: '-7.119000', longitude: '112.415000' });
    await db.update(drivers).set({ bidStatus: 'OFF_BID', currentOperationalState: null }).where(eq(drivers.id, free.driverId));

    const response = await checkout({ requested_gender: 'P' });
    expect(response.statusCode).toBe(201);
    const orderId = response.json().data.id as string;
    // Joko waited longest but is not a woman: only Sari is offered.
    expect((await pendingOffer(orderId))!.driverId).toBe(woman.driverId);
    await db.update(drivers).set({ bidStatus: 'OFF_BID', currentOperationalState: null }).where(eq(drivers.id, man.driverId));
    await db.update(orderOffers).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(orderOffers.orderId, orderId));
    await worker.tick();
    expect(await pendingOffer(orderId)).toBeUndefined();
    const [order] = await db.select().from(orders).where(eq(orders.id, orderId));
    expect(order!.dispatchState).toBe('NEEDS_ADMIN');
    await db.update(orders).set({ status: 'CANCELLED' }).where(eq(orders.id, orderId));
    await settings({ enabled: false, offer_seconds: 30, max_drivers: 3 });
  });

  it('refuses a driver or gender that is no longer available', async () => {
    await db.update(drivers).set({ bidStatus: 'OFF_BID' }).where(eq(drivers.areaId, areaId));
    const gone = await checkout({ requested_driver_id: free.driverId });
    expect(gone.statusCode).toBe(422);
    expect(gone.json().error.code).toBe('REQUESTED_DRIVER_UNAVAILABLE');
    const none = await checkout({ requested_gender: 'P' });
    expect(none.statusCode).toBe(422);
    expect(none.json().error.code).toBe('NO_DRIVER_FOR_GENDER');

    await db.update(drivers).set({ bidStatus: 'ON_BID', currentOperationalState: 'STAY' }).where(eq(drivers.id, free.driverId));
    const mismatch = await checkout({ requested_driver_id: free.driverId, requested_gender: 'L' });
    expect(mismatch.statusCode).toBe(422);
    expect(mismatch.json().error.code).toBe('REQUESTED_DRIVER_GENDER');
    // Without a request the order is made as always.
    expect((await checkout({})).statusCode).toBe(201);
  });
});

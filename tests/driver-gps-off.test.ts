import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { appSettings, driverLocations, drivers, orderAssignments, orderOffers, orders, setupCharges } from '../src/db/schema.js';
import { regionKey } from '../src/modules/master/region.js';
import { closeDispatch, DISPATCH_SETTINGS_KEY, startDispatch } from '../src/modules/orders/dispatch.js';
import { listRequestableDrivers } from '../src/modules/orders/driver-request.js';
import { authHeader, createActor, createArea, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig, tinyJpeg, uniquePhone, withDriverParties } from './helpers.js';

const databaseUrl = requireTestDatabase();
type Person = { userId: string; driverId: string; token: string };
const HERE = { latitude: -7.119, longitude: 112.415, accuracy_m: 15 };

/** Cak Ed, 22 Des 2026: GPS yang dimatikan setelah ON BID mengunci order baru sampai menyala lagi; sejak 24 Des 2026 progress order berjalan juga terkunci. */
describe.skipIf(!databaseUrl)('GPS dimatikan setelah ON BID', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  const db = resources.db;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let areaId = '';
  let ops: { userId: string; token: string };
  let first: Person;
  let second: Person;
  const json = { 'content-type': 'application/json' };

  const post = (url: string, token: string, body: Record<string, unknown> = {}) => app.inject({ method: 'POST', url: '/api/v1' + url, headers: { ...authHeader(token), ...json, ...idem() }, payload: JSON.stringify(body) });
  const get = (url: string, token: string) => app.inject({ url: '/api/v1' + url, headers: authHeader(token) });
  const gpsOff = (who: Person, reason = 'OFF') => post('/driver/location/off', who.token, { reason });
  const report = (who: Person, at: Record<string, number> = HERE) => post('/driver/location', who.token, at);
  const row = async (who: Person) => (await db.select().from(drivers).where(eq(drivers.id, who.driverId)))[0]!;
  const newOrder = (who: Person) => post('/driver/orders', who.token, withDriverParties({
    service_code: 'ED_SEND', customer_name: 'Bu Sari', customer_whatsapp: uniquePhone(), pickup: { address: 'Toko Berkah, Jl. Lamongrejo 12' },
    destination: { address: 'Perumahan Deltasari Blok C7', region_name: 'Lamongan Kota' }, tariff_type: 'LAMKOT', route: 'BEDA_ARAH', order_count: 1, payment_method: 'CASH_COD',
  }));
  /** Order pelanggan yang belum punya driver, dibuat dari order driver lalu dilepas. */
  async function waitingOrder(): Promise<string> {
    const created = await newOrder(second);
    expect(created.statusCode).toBe(201);
    const id = (created.json().data as { id: string }).id;
    await db.update(orderAssignments).set({ status: 'ENDED', endedAt: new Date() }).where(eq(orderAssignments.orderId, id));
    await db.update(orders).set({ status: 'WAITING_ADMIN', assignedDriverId: null }).where(eq(orders.id, id));
    await reset();
    return id;
  }
  const begin = (orderId: string) => db.transaction(async (tx) => { const [order] = await tx.select().from(orders).where(eq(orders.id, orderId)); await startDispatch(tx, order!); });
  const stop = (orderId: string) => db.transaction(async (tx) => { await closeDispatch(tx, orderId); await tx.update(orders).set({ status: 'CANCELLED' }).where(eq(orders.id, orderId)); });
  const pending = async (orderId: string) => (await db.select().from(orderOffers).where(and(eq(orderOffers.orderId, orderId), eq(orderOffers.status, 'PENDING'))))[0];

  /** `first` menunggu paling lama di antrean, `second` di belakangnya; keduanya ON BID dengan GPS menyala. */
  async function reset(): Promise<void> {
    for (const [who, minutes] of [[first, 60], [second, 30]] as const) {
      await db.update(drivers).set({ bidStatus: 'ON_BID', currentOperationalState: 'STAY', currentActiveOrderCount: 0, staySince: new Date(Date.now() - minutes * 60_000), gpsOffAt: null }).where(eq(drivers.id, who.driverId));
      await db.insert(driverLocations).values({ driverId: who.driverId, latitude: '-7.119000', longitude: '112.415000' }).onConflictDoUpdate({ target: driverLocations.driverId, set: { recordedAt: new Date() } });
    }
  }

  beforeAll(async () => {
    await prepareDatabase(db);
    areaId = await createArea(db, 'GPSX');
    await db.insert(setupCharges).values({ areaId, regionName: 'Lamongan Kota', regionKey: regionKey('Lamongan Kota'), tariffType: 'LAMKOT', amount: 10000 });
    await db.insert(appSettings).values({ key: DISPATCH_SETTINGS_KEY, value: { enabled: true, offer_seconds: 30, max_drivers: 3 } }).onConflictDoUpdate({ target: appSettings.key, set: { value: { enabled: true, offer_seconds: 30, max_drivers: 3 } } });
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3177));
    ops = await createActor(db, 'OPS_ADMIN', 'Ops GPS');
    first = await createDriver(db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
    second = await createDriver(db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
  });
  beforeEach(reset);
  afterAll(async () => {
    await db.update(appSettings).set({ value: { enabled: false, offer_seconds: 30, max_drivers: 3 } }).where(eq(appSettings.key, DISPATCH_SETTINGS_KEY));
    await app?.close(); await resources.client.end(); rmSync(storageDir, { recursive: true, force: true });
  });

  it('mencatat GPS mati sekali saja, menolak isian yang tidak dikenal, dan hanya untuk driver sendiri', async () => {
    expect((await gpsOff(first, 'SEMBARANG')).statusCode).toBe(400);
    expect((await gpsOff({ ...first, token: ops.token })).statusCode).toBe(403);
    const off = await gpsOff(first);
    expect(off.statusCode).toBe(200);
    expect(off.json().data).toMatchObject({ gps_off: true });
    const since = (await row(first)).gpsOffAt!;
    expect(since).toBeInstanceOf(Date);
    await gpsOff(first, 'DENIED');
    expect((await row(first)).gpsOffAt).toEqual(since);
  });

  it('tidak berlaku saat OFF BID, dan OFF BID menghapus tandanya', async () => {
    await gpsOff(first);
    expect((await post('/driver/status', first.token, { bid_status: 'OFF_BID' })).statusCode).toBe(200);
    expect((await row(first)).gpsOffAt).toBeNull();
    expect((await gpsOff(first)).json().data).toMatchObject({ gps_off: false });
    expect((await row(first)).gpsOffAt).toBeNull();
  });

  it('menolak membuat order sampai posisi HP terbaca lagi, tanpa menunggu jeda laporan', async () => {
    await report(first);
    await gpsOff(first);
    const refused = await newOrder(first);
    expect(refused.statusCode).toBe(422);
    expect(refused.json().error.code).toBe('GPS_OFF');
    // Posisi yang terlalu kasar belum membuka kunci.
    expect((await report(first, { ...HERE, accuracy_m: 5000 })).json().data).toMatchObject({ accepted: false, reason: 'LOW_ACCURACY' });
    expect((await row(first)).gpsOffAt).not.toBeNull();
    expect((await report(first)).json().data.accepted).toBe(true);
    expect((await row(first)).gpsOffAt).toBeNull();
    expect((await newOrder(first)).statusCode).toBe(201);
  });

  it('melewati driver itu saat order ditawarkan, dan tempat antreannya kembali setelah GPS menyala', async () => {
    const orderId = await waitingOrder();
    await gpsOff(first);
    await begin(orderId);
    expect((await pending(orderId))!.driverId).toBe(second.driverId);
    await stop(orderId);

    await report(first);
    const next = await waitingOrder();
    await begin(next);
    expect((await pending(next))!.driverId).toBe(first.driverId);
    await stop(next);
  });

  it('menolak menerima penawaran yang sudah masuk, lalu bisa diterima setelah GPS menyala', async () => {
    const orderId = await waitingOrder();
    await begin(orderId);
    const offer = (await pending(orderId))!;
    expect(offer.driverId).toBe(first.driverId);
    await gpsOff(first);
    const refused = await post('/driver/offers/' + offer.id + '/accept', first.token);
    expect(refused.statusCode).toBe(422);
    expect(refused.json().error.code).toBe('GPS_OFF');
    expect((await pending(orderId))!.id).toBe(offer.id);
    await report(first);
    expect((await post('/driver/offers/' + offer.id + '/accept', first.token)).statusCode).toBe(200);
  });

  it('tidak menampilkan driver itu ke pelanggan yang memilih driver', async () => {
    const seen = async () => (await listRequestableDrivers(db, { areaId, commissionAmount: 0 })).drivers.map((item) => item.id);
    expect(await seen()).toEqual(expect.arrayContaining([first.driverId, second.driverId]));
    await gpsOff(first);
    expect(await seen()).toEqual([second.driverId]);
  });

  it('progress order berjalan ikut terkunci sampai posisi HP terbaca lagi', async () => {
    const created = (await newOrder(first)).json().data as { id: string };
    const step = () => post('/driver/orders/' + created.id + '/progress', first.token, { progress_type: 'GOING_TO_PICKUP' });
    await gpsOff(first);
    const refused = await step();
    expect(refused.statusCode).toBe(422);
    expect(refused.json().error.code).toBe('GPS_OFF');
    await report(first);
    expect((await step()).statusCode).toBe(200);
  });

  it('progress yang tersimpan di HP saat tanpa sinyal tetap diterima', async () => {
    const created = (await newOrder(first)).json().data as { id: string };
    await gpsOff(first);
    expect((await post('/driver/orders/' + created.id + '/progress', first.token, { progress_type: 'GOING_TO_PICKUP', queued: true })).statusCode).toBe(200);
  });

  it('admin melihat driver yang GPS-nya mati di Live Tracking', async () => {
    await gpsOff(first);
    const drivers = (await get('/admin/operations/live?area_id=' + areaId, ops.token)).json().data.drivers as { id: string; gps_off_since: string | null }[];
    expect(drivers.find((item) => item.id === first.driverId)!.gps_off_since).toEqual(expect.any(String));
    expect(drivers.find((item) => item.id === second.driverId)!.gps_off_since).toBeNull();
  });

  it('ON BID dengan posisi menghapus tanda GPS mati', async () => {
    await db.update(drivers).set({ bidStatus: 'BREAK', currentOperationalState: 'BREAK', staySince: null, balanceAmount: 100_000 }).where(eq(drivers.id, first.driverId));
    await gpsOff(first);
    expect((await row(first)).gpsOffAt).not.toBeNull();
    await post('/driver/attendance', first.token, { type: 'CHECK_IN', photo: tinyJpeg(5), ...HERE });
    expect((await post('/driver/status', first.token, { bid_status: 'ON_BID', ...HERE })).statusCode).toBe(200);
    expect((await row(first)).gpsOffAt).toBeNull();
  });
});

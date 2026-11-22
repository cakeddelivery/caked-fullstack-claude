import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { appSettings, driverLocations, drivers, orderAssignments, orderOffers, orders, serviceTypes, setupCharges } from '../src/db/schema.js';
import { assessGacor } from '../src/modules/drivers/gacor.js';
import { regionKey } from '../src/modules/master/region.js';
import { closeDispatch, createDispatchService, DISPATCH_SETTINGS_KEY, startDispatch } from '../src/modules/orders/dispatch.js';
import { authHeader, createActor, createArea, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig, uniquePhone, withDriverParties } from './helpers.js';

const databaseUrl = requireTestDatabase();
type Person = { userId: string; driverId: string; token: string };

describe('Penilaian Gacor', () => {
  it('menandai driver yang perlu dievaluasi dan yang masih baik', () => {
    expect(assessGacor({ completed: 40, fee: 900_000, cancelled: 0, ratingCount: 10, ratingAverage: 4.8 })).toEqual({ verdict: 'BAIK', flags: [] });
    const weak = assessGacor({ completed: 5, fee: 50_000, cancelled: 3, ratingCount: 4, ratingAverage: 4.1 });
    expect(weak.verdict).toBe('EVALUASI');
    expect(weak.flags.map((flag) => flag.code)).toEqual(['RATING_LOW', 'FEW_ORDERS', 'CANCELS']);
    // Rating needs a few reviews before it counts against a driver.
    expect(assessGacor({ completed: 30, fee: 1, cancelled: 0, ratingCount: 2, ratingAverage: 3 }).verdict).toBe('BAIK');
  });
});

describe.skipIf(!databaseUrl)('Menu Gacor dan urutan penawaran dispatch', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  const db = resources.db;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let admin: { userId: string; token: string };
  let maker: Person;
  let plainA: Person;
  let plainB: Person;
  let star: Person;
  const worker = createDispatchService(db, async () => { throw new Error('unused'); });
  const json = { 'content-type': 'application/json' };

  const settings = (value: { enabled: boolean; offer_seconds: number; max_drivers: number }) => db.insert(appSettings).values({ key: DISPATCH_SETTINGS_KEY, value }).onConflictDoUpdate({ target: appSettings.key, set: { value } });
  const waitingOrder = async () => {
    await db.update(drivers).set({ bidStatus: 'ON_BID', currentOperationalState: 'STAY', currentActiveOrderCount: 0 }).where(eq(drivers.id, maker.driverId));
    const response = await app.inject({ method: 'POST', url: '/api/v1/driver/orders', headers: { ...authHeader(maker.token), ...json, ...idem() }, payload: JSON.stringify(withDriverParties({
      service_code: 'ED_SEND', customer_name: 'Bu Sari', customer_whatsapp: uniquePhone(), pickup: { address: 'Toko Berkah, Jl. Lamongrejo 12' },
      destination: { address: 'Perumahan Deltasari Blok C7', region_name: 'Lamongan Kota' }, tariff_type: 'LAMKOT', route: 'BEDA_ARAH', order_count: 1, payment_method: 'CASH_COD',
    })) });
    const id = (response.json().data as { id: string }).id;
    await db.update(orderAssignments).set({ status: 'ENDED', endedAt: new Date() }).where(eq(orderAssignments.orderId, id));
    await db.update(orders).set({ status: 'WAITING_ADMIN', assignedDriverId: null }).where(eq(orders.id, id));
    await db.update(drivers).set({ bidStatus: 'OFF_BID', currentOperationalState: null, currentActiveOrderCount: 0, staySince: null }).where(eq(drivers.id, maker.driverId));
    return id;
  };
  const begin = (orderId: string) => db.transaction(async (tx) => { const [order] = await tx.select().from(orders).where(eq(orders.id, orderId)); await startDispatch(tx, order!); });
  const stop = (orderId: string) => db.transaction(async (tx) => { await closeDispatch(tx, orderId); await tx.update(orders).set({ status: 'CANCELLED' }).where(eq(orders.id, orderId)); });
  const pendingOffer = async (orderId: string) => (await db.select().from(orderOffers).where(and(eq(orderOffers.orderId, orderId), eq(orderOffers.status, 'PENDING'))))[0];
  const answer = (token: string, offerId: string, action: 'accept' | 'decline') => app.inject({ method: 'POST', url: '/api/v1/driver/offers/' + offerId + '/' + action, headers: authHeader(token) });
  const board = async () => (await app.inject({ url: '/api/v1/admin/gacor', headers: authHeader(admin.token) })).json().data as {
    gacor: { driver_id: string }[]; suggestions: { driver_id: string; reasons: string[] }[]; performance: { driver_id: string; verdict: string }[]; regular: { driver_id: string }[];
  };

  beforeAll(async () => {
    await prepareDatabase(db);
    const areaId = await createArea(db, 'GCR');
    await db.insert(setupCharges).values({ areaId, regionName: 'Lamongan Kota', regionKey: regionKey('Lamongan Kota'), tariffType: 'LAMKOT', amount: 10000 });
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3131));
    admin = await createActor(db, 'OPS_ADMIN', 'Ops Gacor');
    maker = await createDriver(db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
    const stay = (minutes: number) => ({ bidStatus: 'ON_BID' as const, currentOperationalState: 'STAY' as const, staySince: new Date(Date.now() - minutes * 60_000) });
    plainA = await createDriver(db, areaId, stay(60));
    plainB = await createDriver(db, areaId, stay(50));
    star = await createDriver(db, areaId, stay(5));
    for (const driver of [plainA, plainB, star]) await db.insert(driverLocations).values({ driverId: driver.driverId, latitude: '-7.119000', longitude: '112.415000' });
  });
  afterAll(async () => {
    await settings({ enabled: false, offer_seconds: 30, max_drivers: 3 });
    await app.close(); await resources.client.end(); rmSync(storageDir, { recursive: true, force: true });
  });

  it('admin menambah dan menghapus driver Gacor, dan driver biasa tidak boleh', async () => {
    expect((await app.inject({ url: '/api/v1/admin/gacor', headers: authHeader(star.token) })).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: '/api/v1/admin/gacor', headers: { ...authHeader(star.token), ...json }, payload: JSON.stringify({ driver_id: star.driverId }) })).statusCode).toBe(403);
    const added = await app.inject({ method: 'POST', url: '/api/v1/admin/gacor', headers: { ...authHeader(admin.token), ...json }, payload: JSON.stringify({ driver_id: star.driverId }) });
    expect(added.statusCode).toBe(200);
    expect((await board()).gacor.map((row) => row.driver_id)).toContain(star.driverId);
    const again = await app.inject({ method: 'POST', url: '/api/v1/admin/gacor', headers: { ...authHeader(admin.token), ...json }, payload: JSON.stringify({ driver_id: star.driverId }) });
    expect(again.statusCode).toBe(409);
    // The home screen and the customer's driver card read the badge from the driver record.
    const home = await app.inject({ url: '/api/v1/driver/home', headers: authHeader(star.token) });
    expect(home.json().data.driver.gacor).toBe(true);
    const removed = await app.inject({ method: 'DELETE', url: '/api/v1/admin/gacor/' + star.driverId, headers: authHeader(admin.token) });
    expect(removed.statusCode).toBe(200);
    expect((await board()).gacor.map((row) => row.driver_id)).not.toContain(star.driverId);
    expect((await app.inject({ method: 'DELETE', url: '/api/v1/admin/gacor/' + star.driverId, headers: authHeader(admin.token) })).statusCode).toBe(409);
  });

  it('merekomendasikan driver reguler dari klasemen sebulan terakhir dan bisa diabaikan', async () => {
    const finished = async (driver: Person, times: number) => {
      for (let index = 0; index < times; index += 1) {
        const id = await waitingOrder();
        await db.update(orders).set({ status: 'COMPLETED', assignedDriverId: driver.driverId, completedAt: new Date() }).where(eq(orders.id, id));
      }
    };
    // The standings are global, so these two finish far more orders than any driver of the other test files.
    await finished(plainA, 41);
    await finished(plainB, 40);
    const first = await board();
    const suggested = first.suggestions.map((row) => row.driver_id);
    expect(suggested.slice(0, 2)).toEqual([plainA.driverId, plainB.driverId]);
    expect(first.suggestions[0]!.reasons.join(' ')).toContain('Peringkat 1 jumlah order');
    expect(first.regular.map((row) => row.driver_id)).toContain(star.driverId);

    expect((await app.inject({ method: 'POST', url: '/api/v1/admin/gacor/' + plainB.driverId + '/dismiss', headers: authHeader(admin.token) })).statusCode).toBe(200);
    expect((await board()).suggestions.map((row) => row.driver_id)).not.toContain(plainB.driverId);

    await app.inject({ method: 'POST', url: '/api/v1/admin/gacor', headers: { ...authHeader(admin.token), ...json }, payload: JSON.stringify({ driver_id: plainA.driverId }) });
    const after = await board();
    expect(after.suggestions.map((row) => row.driver_id)).not.toContain(plainA.driverId);
    // 41 finished orders, no bad ratings and no cancellations: doing well.
    expect(after.performance.find((row) => row.driver_id === plainA.driverId)!.verdict).toBe('BAIK');
    await app.inject({ method: 'DELETE', url: '/api/v1/admin/gacor/' + plainA.driverId, headers: authHeader(admin.token) });
  });

  it('menawarkan ke driver Gacor lebih dulu, tanpa sanksi antrean saat menolak, lalu ke antrean STAY', async () => {
    await app.inject({ method: 'POST', url: '/api/v1/admin/gacor', headers: { ...authHeader(admin.token), ...json }, payload: JSON.stringify({ driver_id: star.driverId }) });
    await settings({ enabled: true, offer_seconds: 30, max_drivers: 3 });
    await db.update(drivers).set({ offerMissCount: 0, offerMissDate: null }).where(eq(drivers.id, star.driverId));
    const [before] = await db.select().from(drivers).where(eq(drivers.id, star.driverId));

    // Ed Send is light work: the Gacor driver is offered first even though he joined the queue last.
    const light = await waitingOrder();
    await begin(light);
    const first = await pendingOffer(light);
    expect(first).toMatchObject({ driverId: star.driverId, tier: 'GACOR' });
    const declined = await answer(star.token, first!.id, 'decline');
    expect(declined.json().data).toMatchObject({ status: 'DECLINED', miss_count: 0, moved_to_back: false });
    // The Gacor driver tried once; the order moves on to the STAY queue.
    expect(await pendingOffer(light)).toMatchObject({ driverId: plainA.driverId, tier: 'STAY' });
    const [after] = await db.select().from(drivers).where(eq(drivers.id, star.driverId));
    expect(after!.staySince!.getTime()).toBe(before!.staySince!.getTime());
    expect(after!.offerMissCount).toBe(0);
    await stop(light);

    // A Food order with a small ongkir is not light work: the Gacor driver waits his turn in the queue.
    const [food] = await db.select().from(serviceTypes).where(eq(serviceTypes.code, 'ED_FOOD'));
    const heavy = await waitingOrder();
    await db.update(orders).set({ serviceTypeId: food!.id }).where(eq(orders.id, heavy));
    await begin(heavy);
    expect(await pendingOffer(heavy)).toMatchObject({ driverId: plainA.driverId, tier: 'STAY' });
    await stop(heavy);

    // An ongkir above Rp50.000 goes to Gacor first whatever the service.
    const big = await waitingOrder();
    const [row] = await db.select().from(orders).where(eq(orders.id, big));
    await db.update(orders).set({ serviceTypeId: food!.id, deliveryFeeAmount: 60_000, totalAmount: row!.totalAmount - row!.deliveryFeeAmount + 60_000 }).where(eq(orders.id, big));
    await begin(big);
    expect(await pendingOffer(big)).toMatchObject({ driverId: star.driverId, tier: 'GACOR' });
    await stop(big);
  });

  it('memilih driver ber-rating 4,5 ke atas yang sedang jalan 1 order bila antrean kosong, dan Gacor yang sedang jalan tetap ditawari', async () => {
    const [food] = await db.select().from(serviceTypes).where(eq(serviceTypes.code, 'ED_FOOD'));
    const rated = (average: number) => ({ ratingSummary: { average, count: 30, raw_average: average, is_new: false } });
    // Nobody waits in the queue any more: everyone is on the road.
    await db.update(drivers).set({ currentOperationalState: 'ON_PROGRESS', currentActiveOrderCount: 1, staySince: null, ...rated(4.2) }).where(eq(drivers.id, plainA.driverId));
    await db.update(drivers).set({ currentOperationalState: 'ON_PROGRESS', currentActiveOrderCount: 2, staySince: null, ...rated(4.8) }).where(eq(drivers.id, plainB.driverId));
    await db.update(drivers).set({ currentOperationalState: 'ON_PROGRESS', currentActiveOrderCount: 1, staySince: null }).where(eq(drivers.id, star.driverId));
    const third = await createDriver(db, (await db.select().from(drivers).where(eq(drivers.id, plainA.driverId)))[0]!.areaId, { bidStatus: 'ON_BID', currentOperationalState: 'ON_PROGRESS', currentActiveOrderCount: 1, ...rated(4.6) });
    await db.insert(driverLocations).values({ driverId: third.driverId, latitude: '-7.119000', longitude: '112.415000' });

    // Heavy order: Gacor is skipped, the queue is empty, so the rating round picks the 4.6 driver who runs exactly one order before the 4.8 driver with two.
    const heavy = await waitingOrder();
    await db.update(orders).set({ serviceTypeId: food!.id }).where(eq(orders.id, heavy));
    await begin(heavy);
    const first = await pendingOffer(heavy);
    expect(first).toMatchObject({ driverId: third.driverId, tier: 'RATING' });
    await answer(third.token, first!.id, 'decline');
    expect(await pendingOffer(heavy)).toMatchObject({ driverId: plainB.driverId, tier: 'RATING' });
    // The 4.2 driver never gets an offer, and nobody else is left after that.
    await worker.tick(new Date(Date.now() + 60_000));
    expect(await pendingOffer(heavy)).toBeUndefined();
    const offered = (await db.select().from(orderOffers).where(eq(orderOffers.orderId, heavy))).map((offer) => offer.driverId);
    expect(offered).not.toContain(plainA.driverId);
    const [needs] = await db.select().from(orders).where(eq(orders.id, heavy));
    expect(needs!.dispatchState).toBe('NEEDS_ADMIN');
    await stop(heavy);

    // A light order goes to the Gacor driver even though he is on the road already.
    const light = await waitingOrder();
    await begin(light);
    expect(await pendingOffer(light)).toMatchObject({ driverId: star.driverId, tier: 'GACOR' });
    await stop(light);
  });
});

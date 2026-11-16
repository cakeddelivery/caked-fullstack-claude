import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq, like } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { appSettings, driverLocations, drivers, notificationOutbox, orderAssignments, orderOffers, orders, setupCharges } from '../src/db/schema.js';
import { regionKey } from '../src/modules/master/region.js';
import { createDispatchService, DISPATCH_SETTINGS_KEY, startDispatch } from '../src/modules/orders/dispatch.js';
import { authHeader, createActor, createArea, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig, uniquePhone, withDriverParties } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe.skipIf(!databaseUrl)('Dispatch order ke driver', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  const db = resources.db;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let admin: { userId: string; token: string };
  let maker: { userId: string; driverId: string; token: string };
  const queue: { userId: string; driverId: string; token: string }[] = [];
  const worker = createDispatchService(db, async () => { throw new Error('unused'); });

  const settings = (value: { enabled: boolean; offer_seconds: number; max_drivers: number }) => db.insert(appSettings).values({ key: DISPATCH_SETTINGS_KEY, value }).onConflictDoUpdate({ target: appSettings.key, set: { value } });
  /** An order that waits for a driver, as a customer or admin order does: made by a helper driver, then released. */
  const waitingOrder = async () => {
    await db.update(drivers).set({ bidStatus: 'ON_BID', currentOperationalState: 'STAY', currentActiveOrderCount: 0 }).where(eq(drivers.id, maker.driverId));
    const response = await app.inject({ method: 'POST', url: '/api/v1/driver/orders', headers: { ...authHeader(maker.token), 'content-type': 'application/json', ...idem() }, payload: JSON.stringify(withDriverParties({
      service_code: 'ED_SEND', customer_name: 'Bu Sari', customer_whatsapp: uniquePhone(), pickup: { address: 'Toko Berkah, Jl. Lamongrejo 12' },
      destination: { address: 'Perumahan Deltasari Blok C7', region_name: 'Lamongan Kota' }, tariff_type: 'LAMKOT', route: 'BEDA_ARAH', order_count: 1, payment_method: 'CASH_COD',
    })) });
    const id = (response.json().data as { id: string }).id;
    await db.update(orderAssignments).set({ status: 'ENDED', endedAt: new Date() }).where(eq(orderAssignments.orderId, id));
    await db.update(orders).set({ status: 'WAITING_ADMIN', assignedDriverId: null }).where(eq(orders.id, id));
    await db.update(drivers).set({ bidStatus: 'OFF_BID', currentOperationalState: null, currentActiveOrderCount: 0, staySince: null }).where(eq(drivers.id, maker.driverId));
    return id;
  };
  const begin = async (orderId: string) => db.transaction(async (tx) => { const [order] = await tx.select().from(orders).where(eq(orders.id, orderId)); await startDispatch(tx, order!); });
  const pendingOffer = async (orderId: string) => (await db.select().from(orderOffers).where(and(eq(orderOffers.orderId, orderId), eq(orderOffers.status, 'PENDING'))))[0];
  const current = async (token: string) => ((await app.inject({ url: '/api/v1/driver/offers/current', headers: authHeader(token) })).json().data as { offer: null | Record<string, unknown> }).offer;
  const answer = (token: string, offerId: string, action: 'accept' | 'decline') => app.inject({ method: 'POST', url: '/api/v1/driver/offers/' + offerId + '/' + action, headers: authHeader(token) });
  const later = () => new Date(Date.now() + 60_000);

  beforeAll(async () => {
    await prepareDatabase(db);
    const areaId = await createArea(db, 'DSP');
    await db.insert(setupCharges).values({ areaId, regionName: 'Lamongan Kota', regionKey: regionKey('Lamongan Kota'), tariffType: 'LAMKOT', amount: 10000 });
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3127));
    admin = await createActor(db, 'OPS_ADMIN', 'Ops Dispatch');
    maker = await createDriver(db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
    for (let index = 0; index < 3; index += 1) {
      const driver = await createDriver(db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY', staySince: new Date(Date.now() - (60 - index * 10) * 60_000) });
      await db.insert(driverLocations).values({ driverId: driver.driverId, latitude: '-7.119000', longitude: '112.415000' });
      queue.push(driver);
    }
  });
  afterAll(async () => {
    await settings({ enabled: false, offer_seconds: 30, max_drivers: 3 });
    await app.close(); await resources.client.end(); rmSync(storageDir, { recursive: true, force: true });
  });

  it('does nothing while the switch is off', async () => {
    await settings({ enabled: false, offer_seconds: 30, max_drivers: 3 });
    const orderId = await waitingOrder();
    await begin(orderId);
    expect(await pendingOffer(orderId)).toBeUndefined();
    const [order] = await db.select().from(orders).where(eq(orders.id, orderId));
    expect(order!.dispatchState).toBeNull();
    expect((await app.inject({ method: 'POST', url: '/api/v1/admin/orders/' + orderId + '/assign-driver', headers: { ...authHeader(admin.token), 'content-type': 'application/json' }, payload: JSON.stringify({ driver_id: queue[2]!.driverId }) })).statusCode).toBe(200);
    await db.update(drivers).set({ currentOperationalState: 'STAY', currentActiveOrderCount: 0, staySince: new Date(Date.now() - 40 * 60_000) }).where(eq(drivers.id, queue[2]!.driverId));
    await db.update(orders).set({ status: 'CANCELLED' }).where(eq(orders.id, orderId));
  });

  it('offers to the longest-waiting STAY driver, moves on after a decline and a timeout, and the accept assigns the order', async () => {
    await settings({ enabled: true, offer_seconds: 30, max_drivers: 3 });
    const orderId = await waitingOrder();
    await begin(orderId);
    const first = await pendingOffer(orderId);
    expect(first!.driverId).toBe(queue[0]!.driverId);
    const shown = await current(queue[0]!.token);
    expect(shown).toMatchObject({ order_id: orderId, service_name: expect.any(String), pickup_address: 'Toko Berkah, Jl. Lamongrejo 12', destination_address: 'Perumahan Deltasari Blok C7', delivery_fee: 10000, miss_count: 0, miss_limit: 2 });
    expect(await current(queue[1]!.token)).toBeNull();
    // Ops Admin waits while a driver is deciding.
    const blocked = await app.inject({ method: 'POST', url: '/api/v1/admin/orders/' + orderId + '/assign-driver', headers: { ...authHeader(admin.token), 'content-type': 'application/json' }, payload: JSON.stringify({ driver_id: queue[1]!.driverId }) });
    expect(blocked.statusCode).toBe(422);
    expect(blocked.json().error.code).toBe('ORDER_BEING_OFFERED');
    // Another driver cannot answer someone else's offer.
    expect((await answer(queue[1]!.token, first!.id, 'accept')).statusCode).toBe(404);

    const declined = await answer(queue[0]!.token, first!.id, 'decline');
    expect(declined.json().data).toMatchObject({ status: 'DECLINED', miss_count: 1, moved_to_back: false });
    const second = await pendingOffer(orderId);
    expect(second!.driverId).toBe(queue[1]!.driverId);

    expect((await worker.tick(later())).expired).toBeGreaterThanOrEqual(1);
    const third = await pendingOffer(orderId);
    expect(third!.driverId).toBe(queue[2]!.driverId);
    const [ignored] = await db.select().from(drivers).where(eq(drivers.id, queue[1]!.driverId));
    expect(ignored!.offerMissCount).toBe(1);
    // The offer made at the "later" tick is still open for a real-time accept only if its expiry is in the future; refresh it.
    await db.update(orderOffers).set({ expiresAt: new Date(Date.now() + 30_000) }).where(eq(orderOffers.id, third!.id));

    const accepted = await answer(queue[2]!.token, third!.id, 'accept');
    expect(accepted.statusCode).toBe(200);
    const [order] = await db.select().from(orders).where(eq(orders.id, orderId));
    expect(order).toMatchObject({ status: 'ASSIGNED', assignedDriverId: queue[2]!.driverId, dispatchState: null });
    const [assignment] = await db.select().from(orderAssignments).where(and(eq(orderAssignments.orderId, orderId), eq(orderAssignments.status, 'ACTIVE')));
    expect(assignment!.mode).toBe('OFFER_ACCEPTED');
    // In sync with the queue: the driver who took it is no longer STAY.
    const [taker] = await db.select().from(drivers).where(eq(drivers.id, queue[2]!.driverId));
    expect(taker!.currentOperationalState).not.toBe('STAY');
    expect(taker!.staySince).toBeNull();
    expect((await answer(queue[2]!.token, third!.id, 'accept')).statusCode).toBe(422);
  });

  it('sends a driver to the end of the queue at the second miss and hands the order to Ops Admin when nobody takes it', async () => {
    await settings({ enabled: true, offer_seconds: 30, max_drivers: 2 });
    const orderId = await waitingOrder();
    await begin(orderId);
    const first = await pendingOffer(orderId);
    expect(first!.driverId).toBe(queue[0]!.driverId);
    const [before] = await db.select().from(drivers).where(eq(drivers.id, queue[0]!.driverId));
    const declined = await answer(queue[0]!.token, first!.id, 'decline');
    expect(declined.json().data).toMatchObject({ status: 'DECLINED', moved_to_back: true });
    const [after] = await db.select().from(drivers).where(eq(drivers.id, queue[0]!.driverId));
    expect(after!.staySince!.getTime()).toBeGreaterThan(before!.staySince!.getTime());
    expect(after!.offerMissCount).toBe(0);

    const second = await pendingOffer(orderId);
    expect(second!.driverId).toBe(queue[1]!.driverId);
    await worker.tick(later());
    expect(await pendingOffer(orderId)).toBeUndefined();
    const [order] = await db.select().from(orders).where(eq(orders.id, orderId));
    expect(order!.dispatchState).toBe('NEEDS_ADMIN');
    expect((await db.select().from(notificationOutbox).where(like(notificationOutbox.dedupeKey, 'dispatch-admin:' + orderId + '%'))).length).toBeGreaterThanOrEqual(1);

    const pending = await app.inject({ url: '/api/v1/admin/dispatch/pending', headers: authHeader(admin.token) });
    expect(pending.statusCode).toBe(200);
    const item = (pending.json().data.items as { order_id: string; offered_count: number; stay: { id: string; queue_position: number }[]; recommended: unknown[] }[]).find((row) => row.order_id === orderId)!;
    expect(item.offered_count).toBe(2);
    expect(item.stay.map((row) => row.id)).toContain(queue[0]!.driverId);
    // ON BID drivers who are on the road are listed too, even while the STAY queue has drivers (16 Nov 2026).
    expect(item.recommended.length).toBeGreaterThanOrEqual(1);
    expect((await app.inject({ url: '/api/v1/admin/dispatch/pending', headers: authHeader(queue[0]!.token) })).statusCode).toBe(403);

    // Ops Admin assigns by hand, which closes the dispatch.
    const assigned = await app.inject({ method: 'POST', url: '/api/v1/admin/orders/' + orderId + '/assign-driver', headers: { ...authHeader(admin.token), 'content-type': 'application/json' }, payload: JSON.stringify({ driver_id: queue[0]!.driverId }) });
    expect(assigned.statusCode).toBe(200);
    const [done] = await db.select().from(orders).where(eq(orders.id, orderId));
    expect(done!.dispatchState).toBeNull();
  });

  it('keeps the switch for the Owner only and validates it', async () => {
    const owner = await createActor(db, 'OWNER', 'Owner Dispatch', { type: 'GLOBAL' }, { elevated: true });
    const headers = { ...authHeader(owner.token), 'content-type': 'application/json' };
    expect((await app.inject({ method: 'PUT', url: '/api/v1/admin/settings/order-dispatch', headers, payload: JSON.stringify({ enabled: true, offer_seconds: 5, max_drivers: 3 }) })).statusCode).toBe(400);
    const saved = await app.inject({ method: 'PUT', url: '/api/v1/admin/settings/order-dispatch', headers, payload: JSON.stringify({ enabled: false, offer_seconds: 45, max_drivers: 4 }) });
    expect(saved.statusCode).toBe(200);
    expect((await app.inject({ url: '/api/v1/admin/settings/order-dispatch', headers: authHeader(owner.token) })).json().data).toMatchObject({ enabled: false, offer_seconds: 45, max_drivers: 4, miss_limit: 2 });
    expect((await app.inject({ url: '/api/v1/admin/settings/order-dispatch', headers: authHeader(queue[0]!.token) })).statusCode).toBe(403);
  });
});

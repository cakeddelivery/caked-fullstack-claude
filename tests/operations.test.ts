import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { driverLocations, driverStatusEvents, drivers, geofenceConfigs, orders, setupCharges } from '../src/db/schema.js';
import { REGISTRY } from '../src/modules/rbac/registry.js';
import { regionKey } from '../src/modules/master/region.js';
import { authHeader, createActor, createArea, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig, uniquePhone, withDriverParties } from './helpers.js';

const databaseUrl = requireTestDatabase();
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000);

describe('Operations permissions in the registry', () => {
  it('gives drivers only the right to report their own location, and Owner and Ops the live view', () => {
    const grants = (code: string) => REGISTRY.find((role) => role.code === code)!.permissionKeys as string[];
    expect(grants('DRIVER')).toContain('drivers.location.report.own');
    expect(grants('DRIVER')).not.toContain('operations.read');
    expect(grants('OPS_ADMIN')).toContain('operations.read');
    expect(grants('OWNER')).toEqual(expect.arrayContaining(['operations.read', 'drivers.location.report.own']));
    expect(grants('FINANCE_ADMIN')).not.toContain('operations.read');
    expect(grants('OPS_ADMIN')).not.toContain('drivers.location.report.own');
  });
});

describe.skipIf(!databaseUrl)('Operations: driver location, live tracking, operations dashboard', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  const db = resources.db;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let areaId = '';
  let ops: { token: string };
  let finance: { token: string };
  let owner: { token: string };
  let first: { userId: string; driverId: string; token: string };
  let second: { userId: string; driverId: string; token: string };
  let third: { userId: string; driverId: string; token: string };
  let resting: { userId: string; driverId: string; token: string };
  let offline: { userId: string; driverId: string; token: string };

  const call = (method: 'GET' | 'POST', url: string, token?: string, payload?: unknown, headers: Record<string, string> = {}) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...(token ? authHeader(token) : {}), ...headers, ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
  const live = async (token = ops.token) => (await call('GET', '/admin/operations/live?area_id=' + areaId, token)).json().data as {
    counts: Record<string, number>; stages: Record<string, number>; center: { radius_m: number } | null;
    drivers: { id: string; driver_code: string; operational_state: string; queue_position: number | null; gacor: boolean; group_position: number | null; stay_minutes: number | null; break_minutes: number | null; order: { order_code: string; status: string; minutes_in_status: number } | null; orders: { id: string; order_code: string; status: string }[]; location: { stale: boolean; latitude: number } | null }[];
  };
  const placeOrder = async (driver: { token: string }) => (await call('POST', '/driver/orders', driver.token, withDriverParties({
    service_code: 'ED_SEND', customer_name: 'Bu Sari', customer_whatsapp: uniquePhone(), pickup: { address: 'Toko Berkah, Jl. Lamongrejo 12' },
    destination: { address: 'Perumahan Deltasari Blok C7', region_name: 'Lamongan Kota' }, tariff_type: 'LAMKOT', route: 'BEDA_ARAH', order_count: 1, payment_method: 'CASH_COD',
  }), idem())).json().data as { id: string };

  beforeAll(async () => {
    await prepareDatabase(db);
    areaId = await createArea(db, 'OPR');
    await db.insert(setupCharges).values({ areaId, regionName: 'Lamongan Kota', regionKey: regionKey('Lamongan Kota'), tariffType: 'LAMKOT', amount: 10000 });
    await db.insert(geofenceConfigs).values({ areaId, name: 'Pusat Uji', latitude: '-7.118700', longitude: '112.417000', radiusM: 5000, enforced: false });
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3023));
    ops = await createActor(db, 'OPS_ADMIN', 'Ops Operasional');
    finance = await createActor(db, 'FINANCE_ADMIN', 'Finance Operasional');
    owner = await createActor(db, 'OWNER', 'Owner Operasional');
    // Created out of order on purpose: the queue must follow staySince, not creation order.
    third = await createDriver(db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY', staySince: minutesAgo(5) });
    first = await createDriver(db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY', staySince: minutesAgo(40) });
    second = await createDriver(db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY', staySince: minutesAgo(20) });
    resting = await createDriver(db, areaId, { bidStatus: 'BREAK', currentOperationalState: 'BREAK' });
    offline = await createDriver(db, areaId);
    await db.insert(driverStatusEvents).values({ driverId: resting.driverId, fromState: 'ON_BID', toState: 'BREAK', source: 'DRIVER', occurredAt: minutesAgo(25) });
  });
  afterAll(async () => {
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('accepts a position only while ON BID or on BREAK, at a sane rate and accuracy', async () => {
    expect((await call('POST', '/driver/location', undefined, { latitude: -7.1, longitude: 112.4 })).statusCode).toBe(401);
    expect((await call('POST', '/driver/location', ops.token, { latitude: -7.1, longitude: 112.4 })).statusCode).toBe(403);
    expect((await call('POST', '/driver/location', first.token, { latitude: 95, longitude: 112.4 })).statusCode).toBe(400);
    expect((await call('POST', '/driver/location', first.token, { latitude: -7.1, longitude: 112.4, extra: 1 })).statusCode).toBe(400);

    const refused = await call('POST', '/driver/location', offline.token, { latitude: -7.1, longitude: 112.4 });
    expect(refused.json().data).toMatchObject({ accepted: false, reason: 'OFF_BID' });
    expect(await db.select().from(driverLocations).where(eq(driverLocations.driverId, offline.driverId))).toHaveLength(0);

    const ok = await call('POST', '/driver/location', first.token, { latitude: -7.1187, longitude: 112.417, accuracy_m: 12.4 });
    expect(ok.json().data).toMatchObject({ accepted: true });
    const [stored] = await db.select().from(driverLocations).where(eq(driverLocations.driverId, first.driverId));
    expect(stored).toMatchObject({ latitude: '-7.118700', longitude: '112.417000', accuracyM: 12 });
    expect((await call('POST', '/driver/location', first.token, { latitude: -7.12, longitude: 112.42 })).json().data).toMatchObject({ accepted: false, reason: 'TOO_FREQUENT' });
    await db.update(driverLocations).set({ recordedAt: minutesAgo(1) }).where(eq(driverLocations.driverId, first.driverId));
    expect((await call('POST', '/driver/location', first.token, { latitude: -7.12, longitude: 112.42, accuracy_m: 5000 })).json().data).toMatchObject({ accepted: false, reason: 'LOW_ACCURACY' });
    expect((await call('POST', '/driver/location', first.token, { latitude: -7.12, longitude: 112.42, accuracy_m: 20 })).json().data.accepted).toBe(true);
    const [moved] = await db.select().from(driverLocations).where(eq(driverLocations.driverId, first.driverId));
    expect(moved!.latitude).toBe('-7.120000');
  });

  it('erases the last position when the driver goes OFF BID', async () => {
    await db.insert(driverLocations).values({ driverId: second.driverId, latitude: '-7.130000', longitude: '112.430000', recordedAt: minutesAgo(1) });
    const off = await call('POST', '/driver/status', second.token, { bid_status: 'OFF_BID' });
    expect(off.statusCode).toBe(200);
    expect(await db.select().from(driverLocations).where(eq(driverLocations.driverId, second.driverId))).toHaveLength(0);
    const [row] = await db.select().from(drivers).where(eq(drivers.id, second.driverId));
    expect(row).toMatchObject({ bidStatus: 'OFF_BID', currentOperationalState: null, staySince: null });
    // Back to work for the next tests: the queue place is fresh, i.e. last.
    await db.update(drivers).set({ bidStatus: 'ON_BID', currentOperationalState: 'STAY', staySince: minutesAgo(20) }).where(eq(drivers.id, second.driverId));
  });

  it('shows the live picture to Ops and Owner only', async () => {
    expect((await call('GET', '/admin/operations/live', finance.token)).statusCode).toBe(403);
    expect((await call('GET', '/admin/operations/live', first.token)).statusCode).toBe(403);
    expect((await call('GET', '/admin/operations/live')).statusCode).toBe(401);
    expect((await call('GET', '/admin/operations/live?area_id=' + areaId, owner.token)).statusCode).toBe(200);
    const data = await live();
    expect(data.center).toMatchObject({ radius_m: 5000 });
    expect(data.counts).toMatchObject({ on_bid: 3, stay: 3, on_progress: 0, on_break: 1 });
    expect(data.drivers.map((driver) => driver.driver_code)).not.toContain((await db.select().from(drivers).where(eq(drivers.id, offline.driverId)))[0]!.driverCode);
  });

  it('orders the STAY queue first come, first served, whatever the creation order', async () => {
    const { drivers: list } = await live();
    const queue = list.filter((driver) => driver.operational_state === 'STAY');
    expect(queue.map((driver) => driver.id)).toEqual([first.driverId, second.driverId, third.driverId]);
    expect(queue.map((driver) => driver.queue_position)).toEqual([1, 2, 3]);
    expect(queue[0]!.stay_minutes).toBeGreaterThanOrEqual(39);
    expect(queue[2]!.stay_minutes).toBeLessThanOrEqual(6);
  });

  it('keeps a separate STAY queue for Gacor drivers and regular drivers (Cak Ed, 1 Dec 2026)', async () => {
    await db.update(drivers).set({ gacorSince: new Date() }).where(eq(drivers.id, third.driverId));
    try {
      const queue = (await live()).drivers.filter((driver) => driver.operational_state === 'STAY');
      expect(queue.find((driver) => driver.id === third.driverId)).toMatchObject({ gacor: true, group_position: 1, queue_position: 3 });
      expect(queue.filter((driver) => !driver.gacor).map((driver) => [driver.id, driver.group_position])).toEqual([[first.driverId, 1], [second.driverId, 2]]);
    } finally { await db.update(drivers).set({ gacorSince: null }).where(eq(drivers.id, third.driverId)); }
  });

  it('follows a driver through an order: leaves the queue, then joins it at the back when the order ends', async () => {
    const created = await placeOrder(first);
    let data = await live();
    const busy = data.drivers.find((driver) => driver.id === first.driverId)!;
    expect(busy).toMatchObject({ operational_state: 'ON_PROGRESS', queue_position: null, stay_minutes: null });
    expect(busy.order).toMatchObject({ status: 'ASSIGNED' });
    // The pin on the map counts these and its popup lists them, each opening the order detail.
    expect(busy.orders).toHaveLength(1);
    expect(busy.orders[0]).toMatchObject({ order_code: busy.order!.order_code, status: 'ASSIGNED' });
    expect(data.stages).toMatchObject({ ASSIGNED: 1 });
    expect(data.counts).toMatchObject({ stay: 2, on_progress: 1, on_bid: 3 });
    expect(data.drivers.filter((driver) => driver.operational_state === 'STAY').map((driver) => driver.id)).toEqual([second.driverId, third.driverId]);

    const cancelled = await call('POST', '/admin/orders/' + created.id + '/cancel', ops.token, { reason_code: 'CUSTOMER_CHANGED_MIND' });
    expect(cancelled.statusCode).toBe(200);
    data = await live();
    expect(data.drivers.filter((driver) => driver.operational_state === 'STAY').map((driver) => driver.id)).toEqual([second.driverId, third.driverId, first.driverId]);
  });

  it('lists who is on BREAK and how long, and flags positions that stopped updating', async () => {
    await db.insert(driverLocations).values({ driverId: third.driverId, latitude: '-7.140000', longitude: '112.440000', recordedAt: minutesAgo(10) }).onConflictDoUpdate({ target: driverLocations.driverId, set: { recordedAt: minutesAgo(10) } });
    await db.update(driverLocations).set({ recordedAt: new Date() }).where(eq(driverLocations.driverId, first.driverId));
    const data = await live();
    const pause = data.drivers.find((driver) => driver.id === resting.driverId)!;
    expect(pause.break_minutes).toBeGreaterThanOrEqual(24);
    expect(pause.location).toBeNull();
    expect(data.drivers.find((driver) => driver.id === third.driverId)!.location).toMatchObject({ stale: true });
    expect(data.drivers.find((driver) => driver.id === first.driverId)!.location).toMatchObject({ stale: false });
    expect(data.counts.with_location).toBe(1);
    const searched = (await call('GET', '/admin/operations/live?area_id=' + areaId + '&q=' + encodeURIComponent('zzzz-tidak-ada'), ops.token)).json().data;
    expect(searched.drivers).toHaveLength(0);
  });

  it('gives Ops an overview of orders, drivers and merchants, and surfaces slow orders', async () => {
    expect((await call('GET', '/admin/operations/dashboard', finance.token)).statusCode).toBe(403);
    expect((await call('GET', '/admin/operations/dashboard', first.token)).statusCode).toBe(403);
    const created = await placeOrder(second);
    await db.update(orders).set({ updatedAt: minutesAgo(45) }).where(eq(orders.id, created.id));
    await db.update(drivers).set({ balanceAmount: -1000 }).where(eq(drivers.id, offline.driverId));
    const response = await call('GET', '/admin/operations/dashboard', ops.token);
    expect(response.statusCode).toBe(200);
    const data = response.json().data;
    expect(data.orders.created_today).toBeGreaterThanOrEqual(1);
    expect(data.orders.active_now).toBeGreaterThanOrEqual(1);
    expect(data.orders.active_by_status).toMatchObject({ ASSIGNED: expect.any(Number) });
    const slow = (data.slow_orders as { order_code: string; minutes_in_status: number; driver_code: string }[]).find((row) => row.minutes_in_status >= 45);
    expect(slow).toBeTruthy();
    expect(data.drivers.on_bid).toBeGreaterThanOrEqual(3);
    expect(data.drivers.blocked_by_balance).toBeGreaterThanOrEqual(1);
    expect(data.merchants).toMatchObject({ active_outlets: expect.any(Number), active_products: expect.any(Number) });
    expect(JSON.stringify(data)).not.toContain('balance_amount');
    await db.update(drivers).set({ balanceAmount: 1_000_000 }).where(eq(drivers.id, offline.driverId));
  });
});

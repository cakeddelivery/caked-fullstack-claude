import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { driverBalanceEntries, notificationOutbox, orders, setupCharges } from '../src/db/schema.js';
import { regionKey } from '../src/modules/master/region.js';
import { authHeader, createActor, createArea, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig, uniquePhone, withDriverParties } from './helpers.js';

const databaseUrl = requireTestDatabase();

type View = { base_region: string | null; stops: { key: string; region_name: string | null; no_lamkot: boolean; amount: number }[]; links: { from: string; to: string; route: string }[]; total: number; lamkot_count: number; no_lamkot_count: number };

describe.skipIf(!databaseUrl)('Rute & Ongkir Tempat (Owner, 2 Nov 2026)', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-route-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let areaId = '';
  let driver: { userId: string; driverId: string; token: string };
  let owner: { userId: string; token: string };

  const call = (method: 'GET' | 'POST', url: string, token: string, payload?: unknown) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...authHeader(token), ...(payload === undefined ? {} : { 'content-type': 'application/json' }), ...(method === 'POST' ? idem() : {}) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
  const createOrder = async () => {
    const res = await call('POST', '/driver/orders', driver.token, withDriverParties({
      service_code: 'ED_FOOD', customer_name: 'Bu Sari', customer_whatsapp: uniquePhone(), pickup: { address: 'Warung Bu Siti, Jl. Pertama 1', region_name: 'Rute Kota' },
      extra_pickups: [{ outlet_name: 'Toko Sukodadi', address: 'Jl. Kedua 2', region_name: 'Rute Sukodadi' }, { outlet_name: 'Toko Babat', address: 'Jl. Ketiga 3', region_name: 'Rute Babat' }],
      destination: { address: 'Perumahan Deltasari Blok C7', region_name: 'Rute Kota' }, tariff_type: 'LAMKOT', route: 'BEDA_ARAH', payment_method: 'CASH_COD',
    }));
    expect(res.statusCode).toBe(201);
    return res.json().data as { id: string };
  };
  const detail = async (orderId: string) => (await call('GET', '/driver/orders/' + orderId, driver.token)).json().data as { total_amount: number; route_plan: View };

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    areaId = await createArea(resources.db, 'RTP');
    await resources.db.insert(setupCharges).values([
      { areaId, regionName: 'Rute Kota', regionKey: regionKey('Rute Kota'), tariffType: 'LAMKOT', amount: 10000 },
      { areaId, regionName: 'Rute Sukodadi', regionKey: regionKey('Rute Sukodadi'), tariffType: 'NO_LAMKOT', amount: 12000 },
      { areaId, regionName: 'Rute Babat', regionKey: regionKey('Rute Babat'), tariffType: 'NO_LAMKOT', amount: 20000 },
    ]);
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3027));
    driver = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
    owner = await createActor(resources.db, 'OWNER', 'Owner Rute', { type: 'GLOBAL' }, { elevated: true });
    await createActor(resources.db, 'OPS_ADMIN', 'Ops Rute');
  });
  afterAll(async () => {
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('shows the places in route order with a Rute between the two NO LAMKOT regions, and tells Ops Admin to check', async () => {
    const order = await createOrder();
    const { route_plan: plan } = await detail(order.id);
    expect(plan.stops.map((stop) => stop.key)).toEqual(['P0', 'P1', 'P2', 'D0']);
    expect(plan.stops.map((stop) => stop.no_lamkot)).toEqual([false, true, true, false]);
    expect(plan.links).toEqual([expect.objectContaining({ from: 'P1', to: 'P2', route: 'BEDA_ARAH' })]);
    // Cak Ed, 22 Nov 2026: the highest NO LAMKOT place (Babat) is the ongkir utama, Sukodadi is charged by its Rute against it, and the
    // LAMKOT destination is not a charge (Cak Ed, 8 Des 2026).
    expect(plan.base_region).toBe('Rute Babat');
    expect(plan.stops[1]!.amount).toBeGreaterThan(0);
    expect(plan.stops[2]!.amount).toBe(0);
    expect(plan.lamkot_count).toBe(0);
    const queued = await resources.db.select().from(notificationOutbox).where(and(eq(notificationOutbox.entityId, order.id), eq(notificationOutbox.kind, 'ADMIN_ROUTE_CHECK')));
    expect(queued.length).toBeGreaterThan(0);
  });

  it('re-prices the order when the driver picks Searah and reorders the places, and previews without saving', async () => {
    const order = await createOrder();
    const before = await detail(order.id);
    const preview = await call('POST', '/driver/orders/' + order.id + '/route-plan', driver.token, { order: ['P0', 'P1', 'P2', 'D0'], links: { 'P1>P2': 'SEARAH' }, dry_run: true });
    expect(preview.statusCode).toBe(200);
    const previewed = preview.json().data as View;
    expect(previewed.total).toBeLessThan(before.route_plan.total);
    expect((await detail(order.id)).total_amount).toBe(before.total_amount);

    const saved = await call('POST', '/driver/orders/' + order.id + '/route-plan', driver.token, { order: ['P0', 'P2', 'P1', 'D0'], links: { 'P2>P1': 'SEARAH' } });
    expect(saved.statusCode).toBe(200);
    const after = await detail(order.id);
    expect(after.route_plan.stops.map((stop) => stop.key)).toEqual(['P0', 'P2', 'P1', 'D0']);
    // Babat now comes first, so it is the ongkir utama (20.000 instead of 12.000) and Sukodadi pairs with it by Searah.
    expect(after.route_plan.base_region).toBe('Rute Babat');
    expect(after.route_plan.stops[1]!.amount).toBe(0);
    expect(after.route_plan.links[0]).toMatchObject({ from: 'P2', to: 'P1', route: 'SEARAH' });
    expect(after.total_amount).not.toBe(before.total_amount);

    const wrong = await call('POST', '/driver/orders/' + order.id + '/route-plan', driver.token, { order: ['P1', 'P0', 'P2', 'D0'] });
    expect(wrong.statusCode).toBe(422);
  });

  it('lets Ops Admin change the Rute of a completed order and settles the commission difference on the driver saldo', async () => {
    const order = await createOrder();
    await resources.db.update(orders).set({ status: 'COMPLETED' }).where(eq(orders.id, order.id));
    const [before] = await resources.db.select().from(orders).where(eq(orders.id, order.id));
    const changed = await call('POST', '/admin/orders/' + order.id + '/route-plan', owner.token, { order: ['P0', 'P1', 'P2', 'D0'], links: { 'P1>P2': 'SEARAH' } });
    expect(changed.statusCode).toBe(200);
    const [after] = await resources.db.select().from(orders).where(eq(orders.id, order.id));
    expect(after!.commissionAmount).toBeLessThan(before!.commissionAmount);
    const adjustments = await resources.db.select().from(driverBalanceEntries).where(and(eq(driverBalanceEntries.orderId, order.id), eq(driverBalanceEntries.entryType, 'ADJUSTMENT')));
    expect(adjustments.map((row) => row.amount)).toEqual([before!.commissionAmount - after!.commissionAmount]);
    // The driver can no longer change it once the order has ended.
    const late = await call('POST', '/driver/orders/' + order.id + '/route-plan', driver.token, { order: ['P0', 'P1', 'P2', 'D0'] });
    expect(late.statusCode).toBe(422);
  });
});

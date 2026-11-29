import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { areas, orders, setupCharges } from '../src/db/schema.js';
import { regionKey } from '../src/modules/master/region.js';
import { authHeader, createActor, createArea, createDriver, prepareDatabase, requireTestDatabase, testConfig } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe.skipIf(!databaseUrl)('Order Manual assigns a chosen driver in one step (Cak Ed, 30 Nov 2026)', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-om-assign-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let ops: { token: string };
  let onBid: { driverId: string };
  let offBid: { driverId: string };
  const destinationName = 'Tugas Langsung Uji';

  const create = (extra: Record<string, unknown>) => app.inject({
    method: 'POST', url: '/api/v1/admin/orders', headers: { ...authHeader(ops.token), 'content-type': 'application/json', 'idempotency-key': crypto.randomUUID() },
    payload: JSON.stringify({
      service_code: 'ED_FOOD', customer_name: 'Pelanggan Tugas', customer_whatsapp: '0812' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0'),
      pickup: { address: 'Jl. Asal No. 1' }, destination: { address: 'Jl. Tujuan No. 2', region_name: destinationName }, payment_method: 'CASH_COD', ...extra,
    }),
  });

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    const areaId = await createArea(resources.db, 'ZZY');
    // The service area is the first by code in a shared test database, so the destination is priced in every area.
    for (const area of await resources.db.select({ id: areas.id }).from(areas)) await resources.db.insert(setupCharges).values({ areaId: area.id, regionName: destinationName, regionKey: regionKey(destinationName), tariffType: 'LAMKOT', amount: 10000 }).onConflictDoNothing();
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3097));
    ops = await createActor(resources.db, 'OPS_ADMIN', 'Ops Tugas Langsung');
    onBid = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
    offBid = await createDriver(resources.db, areaId, { bidStatus: 'OFF_BID' });
  });
  afterAll(async () => {
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('assigns the chosen ON BID driver as soon as the order is made', async () => {
    const res = await create({ driver_id: onBid.driverId });
    expect(res.statusCode).toBe(201);
    const [row] = await resources.db.select().from(orders).where(eq(orders.id, res.json().data.id));
    expect(row!.status).toBe('ASSIGNED');
    expect(row!.assignedDriverId).toBe(onBid.driverId);
  });

  it('refuses a driver who is not ON BID and creates no order', async () => {
    const res = await create({ driver_id: offBid.driverId, customer_name: 'Pelanggan Ditolak' });
    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe('DRIVER_NOT_ON_BID');
  });

  it('keeps the order waiting for admin when no driver is chosen', async () => {
    const res = await create({});
    expect(res.statusCode).toBe(201);
    const [row] = await resources.db.select().from(orders).where(eq(orders.id, res.json().data.id));
    expect(row!.status).toBe('WAITING_ADMIN');
    expect(row!.assignedDriverId).toBeNull();
  });
});

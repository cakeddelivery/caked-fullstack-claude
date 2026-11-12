import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq, like } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { notificationOutbox, orders, setupCharges } from '../src/db/schema.js';
import { regionKey } from '../src/modules/master/region.js';
import { sendScheduledOrderReminders } from '../src/modules/orders/scheduled.js';
import { authHeader, createActor, createArea, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig, uniquePhone, withDriverParties } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe.skipIf(!databaseUrl)('Pengingat order terjadwal', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  const db = resources.db;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let driver: { userId: string; driverId: string; token: string };

  const place = async () => (await app.inject({ method: 'POST', url: '/api/v1/driver/orders', headers: { ...authHeader(driver.token), 'content-type': 'application/json', ...idem() }, payload: JSON.stringify(withDriverParties({
    service_code: 'ED_SEND', customer_name: 'Bu Sari', customer_whatsapp: uniquePhone(), pickup: { address: 'Toko Berkah, Jl. Lamongrejo 12' },
    destination: { address: 'Perumahan Deltasari Blok C7', region_name: 'Lamongan Kota' }, tariff_type: 'LAMKOT', route: 'BEDA_ARAH', order_count: 1, payment_method: 'CASH_COD',
  })) })).json().data as { id: string };
  const inMinutes = (minutes: number) => new Date(Date.now() + minutes * 60_000);
  const outbox = async (key: string) => db.select().from(notificationOutbox).where(like(notificationOutbox.dedupeKey, key + '%'));

  beforeAll(async () => {
    await prepareDatabase(db);
    const areaId = await createArea(db, 'SCH');
    await db.insert(setupCharges).values({ areaId, regionName: 'Lamongan Kota', regionKey: regionKey('Lamongan Kota'), tariffType: 'LAMKOT', amount: 10000 });
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3119));
    await createActor(db, 'OPS_ADMIN', 'Ops Terjadwal');
    driver = await createDriver(db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
  });
  afterAll(async () => { await app.close(); await resources.client.end(); rmSync(storageDir, { recursive: true, force: true }); });

  it('reminds the driver of an order due in 20 minutes once, and ignores orders that are far off or not scheduled', async () => {
    const soon = await place();
    const far = await place();
    await place();
    await db.update(orders).set({ scheduledPickupAt: inMinutes(20) }).where(eq(orders.id, soon.id));
    await db.update(orders).set({ scheduledPickupAt: inMinutes(180) }).where(eq(orders.id, far.id));
    const first = await sendScheduledOrderReminders(db);
    expect(first).toEqual({ driver: 1, admin: 0 });
    expect(await outbox('sched-driver:' + soon.id)).toHaveLength(1);
    expect(await outbox('sched-driver:' + far.id)).toHaveLength(0);
    // A second run does not send the same reminder again.
    await sendScheduledOrderReminders(db);
    expect(await outbox('sched-driver:' + soon.id)).toHaveLength(1);
  });

  it('alerts Ops Admin when a scheduled order is close and still has no driver', async () => {
    const open = await place();
    await db.update(orders).set({ scheduledPickupAt: inMinutes(10), assignedDriverId: null, status: 'WAITING_ADMIN' }).where(eq(orders.id, open.id));
    const result = await sendScheduledOrderReminders(db);
    expect(result.admin).toBe(1);
    const rows = await outbox('sched-admin:' + open.id);
    expect(rows.length).toBeGreaterThanOrEqual(1);
    expect(rows[0]!.body).toContain('belum ada driver');
  });

  it('stops reminding once the order has started or ended', async () => {
    const started = await place();
    await db.update(orders).set({ scheduledPickupAt: inMinutes(5), status: 'GOING_TO_PICKUP' }).where(eq(orders.id, started.id));
    await sendScheduledOrderReminders(db);
    expect(await outbox('sched-driver:' + started.id)).toHaveLength(0);
    expect(await db.select({ id: orders.id }).from(orders).where(and(eq(orders.id, started.id), eq(orders.status, 'GOING_TO_PICKUP')))).toHaveLength(1);
  });
});

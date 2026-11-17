import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq, like } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { auditLogs, orders, setupCharges, users, drivers } from '../src/db/schema.js';
import { gpsSignals } from '../src/modules/fraud/service.js';
import { regionKey } from '../src/modules/master/region.js';
import { isSelfOrder } from '../src/modules/rewards/service.js';
import { authHeader, createArea, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig, tinyJpeg, uniquePhone, withDriverParties } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe('GPS signals', () => {
  const ping = (lat: string, lng: string, ageMs: number) => ({ latitude: lat, longitude: lng, recordedAt: new Date(Date.now() - ageMs) });
  it('flags exact repeats, zero accuracy and a jump from the last ping, but not an ordinary fix', () => {
    expect(gpsSignals({ latitude: -7.116, longitude: 112.416, accuracy_m: 12 }, [{ latitude: '-7.116010', longitude: '112.416020' }], ping('-7.116100', '112.416100', 60_000))).toEqual([]);
    expect(gpsSignals({ latitude: -7.116, longitude: 112.416, accuracy_m: 0 }, [], null).map((item) => item.kind)).toEqual(['GPS_ACCURACY_ZERO']);
    expect(gpsSignals({ latitude: -7.116, longitude: 112.416 }, [{ latitude: '-7.116000', longitude: '112.416000' }], null).map((item) => item.kind)).toEqual(['GPS_COORDINATES_REPEATED']);
    expect(gpsSignals({ latitude: -7.3, longitude: 112.6 }, [], ping('-7.116000', '112.416000', 5 * 60_000)).map((item) => item.kind)).toEqual(['GPS_JUMP']);
    // An old ping says nothing about a jump, and a fix without coordinates has nothing to check.
    expect(gpsSignals({ latitude: -7.3, longitude: 112.6 }, [], ping('-7.116000', '112.416000', 60 * 60_000))).toEqual([]);
    expect(gpsSignals({}, [], null)).toEqual([]);
  });
});

describe.skipIf(!databaseUrl)('Fraud signals', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let areaId = '';
  const call = (method: 'GET' | 'POST', url: string, token: string, payload?: unknown, headers: Record<string, string> = {}) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...authHeader(token), ...headers, ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
  const flags = (kind: string) => resources.db.select().from(auditLogs).where(like(auditLogs.action, 'fraud.' + kind));

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    areaId = await createArea(resources.db, 'FRD');
    await resources.db.insert(setupCharges).values({ areaId, regionName: 'Lamongan Kota', regionKey: regionKey('Lamongan Kota'), tariffType: 'LAMKOT', amount: 10000 });
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3031));
  });
  afterAll(async () => { await app?.close(); await resources.client.end(); rmSync(storageDir, { recursive: true, force: true }); });

  it('refuses a top-up proof image that was already submitted, and records it', async () => {
    const first = await createDriver(resources.db, areaId);
    const second = await createDriver(resources.db, areaId);
    const proof = tinyJpeg(41);
    expect((await call('POST', '/driver/deposits', first.token, { amount: 50000, proof }, idem())).statusCode).toBe(201);
    const reused = await call('POST', '/driver/deposits', second.token, { amount: 50000, proof }, idem());
    expect(reused.statusCode).toBe(409);
    expect(reused.json().error.code).toBe('PROOF_ALREADY_USED');
    expect((await call('POST', '/driver/deposits', second.token, { amount: 50000, proof: tinyJpeg(42) }, idem())).statusCode).toBe(201);
    const rows = await flags('proof_image_reused');
    expect(rows.some((row) => row.entityId === second.driverId)).toBe(true);
  });

  it('notes a repeated attendance photo and repeated coordinates without blocking the check-out', async () => {
    const driver = await createDriver(resources.db, areaId);
    const photo = tinyJpeg(51);
    const here = { latitude: -7.116, longitude: 112.416, accuracy_m: 0 };
    expect((await call('POST', '/driver/attendance', driver.token, { type: 'CHECK_IN', photo, ...here }, idem())).statusCode).toBe(201);
    expect((await call('POST', '/driver/attendance', driver.token, { type: 'CHECK_OUT', photo, ...here }, idem())).statusCode).toBe(201);
    const mine = (kind: string) => flags(kind).then((rows) => rows.filter((row) => (row.afterData as { driver_id?: string } | null)?.driver_id === driver.driverId));
    expect((await mine('photo_reused')).length).toBe(1);
    expect((await mine('gps_coordinates_repeated')).length).toBe(1);
    expect((await mine('gps_accuracy_zero')).length).toBe(2);
  });

  it('does not count a driver ordering for their own number, and records it', async () => {
    const driver = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
    const [own] = await resources.db.select({ phone: users.whatsappNumber }).from(drivers).innerJoin(users, eq(users.id, drivers.userId)).where(eq(drivers.id, driver.driverId));
    const create = (phone: string) => call('POST', '/driver/orders', driver.token, withDriverParties({
      service_code: 'ED_SEND', customer_name: 'Pelanggan', customer_whatsapp: phone, pickup: { address: 'Toko Berkah, Jl. Lamongrejo 12' },
      destination: { address: 'Perumahan Deltasari Blok C7', region_name: 'Lamongan Kota' }, tariff_type: 'LAMKOT', route: 'BEDA_ARAH', order_count: 1, payment_method: 'CASH_COD',
    }), idem());
    const mine = await create(own!.phone);
    const other = await create(uniquePhone());
    expect([mine.statusCode, other.statusCode]).toEqual([201, 201]);
    const [selfOrder] = await resources.db.select({ id: orders.id }).from(orders).where(and(eq(orders.id, mine.json().data.id)));
    const [normalOrder] = await resources.db.select({ id: orders.id }).from(orders).where(eq(orders.id, other.json().data.id));
    expect(await isSelfOrder(resources.db, selfOrder!.id)).toBe(true);
    expect(await isSelfOrder(resources.db, normalOrder!.id)).toBe(false);
    for (const id of [selfOrder!.id, normalOrder!.id]) {
      for (const step of ['GOING_TO_PICKUP', 'ARRIVED_PICKUP', 'PICKED_UP', 'GOING_TO_CUSTOMER', 'ARRIVED_CUSTOMER', 'COMPLETED']) expect((await call('POST', '/driver/orders/' + id + '/progress', driver.token, { progress_type: step })).statusCode).toBe(200);
    }
    const rows = await flags('self_order');
    const flagged = rows.map((row) => row.entityId);
    expect(flagged).toContain(selfOrder!.id);
    expect(flagged).not.toContain(normalOrder!.id);
  });
  it('flags a customer who keeps landing on the same driver, without blocking anything (poin 23)', async () => {
    const driver = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
    const phone = uniquePhone();
    const ids: string[] = [];
    for (let i = 0; i < 4; i += 1) {
      const created = await call('POST', '/driver/orders', driver.token, withDriverParties({
        service_code: 'ED_SEND', customer_name: 'Pelanggan', customer_whatsapp: phone, pickup: { address: 'Toko Berkah, Jl. Lamongrejo 12' },
        destination: { address: 'Perumahan Deltasari Blok C7', region_name: 'Lamongan Kota' }, tariff_type: 'LAMKOT', route: 'BEDA_ARAH', order_count: 1, payment_method: 'CASH_COD',
      }), idem());
      expect(created.statusCode).toBe(201);
      const id = created.json().data.id as string;
      ids.push(id);
      for (const step of ['GOING_TO_PICKUP', 'ARRIVED_PICKUP', 'PICKED_UP', 'GOING_TO_CUSTOMER', 'ARRIVED_CUSTOMER', 'COMPLETED']) expect((await call('POST', '/driver/orders/' + id + '/progress', driver.token, { progress_type: step })).statusCode).toBe(200);
    }
    const flagged = (await flags('repeated_pair')).map((row) => row.entityId).filter((id) => ids.includes(id as string));
    expect(flagged).toEqual([ids[3]]);
  });
});

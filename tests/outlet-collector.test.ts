import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { driverBalanceEntries, drivers, outlets, setupCharges } from '../src/db/schema.js';
import { regionKey } from '../src/modules/master/region.js';
import { authHeader, createActor, createArea, createDriver, prepareDatabase, requireTestDatabase, testConfig, tinyJpeg } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe.skipIf(!databaseUrl)('Poin 23: collector data outlet', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let areaId = '';
  let ops: { userId: string; token: string };
  let finance: { userId: string; token: string };
  let collector: { userId: string; driverId: string; token: string };
  let other: { userId: string; driverId: string; token: string };
  const suffix = String(Date.now()).slice(-6);

  const call = (method: 'GET' | 'POST' | 'PUT', url: string, token: string, payload?: unknown) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...authHeader(token), ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
  const body = (name: string, extra: Record<string, unknown> = {}) => ({
    name, service_family: 'FOOD', address: 'Jl. Veteran 10, Lamongan', region_name: 'Lamongan Kota', latitude: -7.12, longitude: 112.41,
    whatsapp_number: '081234567890', open_time: '08:00', close_time: '22:00', front_photo: tinyJpeg(1), ...extra,
  });
  const balanceOf = async (driverId: string) => (await resources.db.select({ balance: drivers.balanceAmount }).from(drivers).where(eq(drivers.id, driverId)))[0]!.balance;

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    areaId = await createArea(resources.db, 'COL');
    await resources.db.insert(setupCharges).values({ areaId, regionName: 'Lamongan Kota', regionKey: regionKey('Lamongan Kota'), tariffType: 'LAMKOT', amount: 10000 });
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3031));
    ops = await createActor(resources.db, 'OPS_ADMIN', 'Ops Collector');
    finance = await createActor(resources.db, 'FINANCE_ADMIN', 'Finance Collector');
    collector = await createDriver(resources.db, areaId);
    other = await createDriver(resources.db, areaId);
  });
  afterAll(async () => {
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('lets only an Admin-designated driver collect outlet data', async () => {
    expect((await call('GET', '/driver/collector', collector.token)).json().data.enabled).toBe(false);
    const refused = await call('POST', '/driver/collector/outlets', collector.token, body('Warung A ' + suffix));
    expect(refused.statusCode).toBe(403);
    expect(refused.json().error.code).toBe('COLLECTOR_NOT_ENABLED');
    expect((await call('PUT', '/admin/drivers/' + collector.driverId + '/collector', finance.token, { enabled: true, fee_amount: 5000 })).statusCode).toBe(403);
    expect((await call('PUT', '/admin/drivers/' + collector.driverId + '/collector', collector.token, { enabled: true, fee_amount: 5000 })).statusCode).toBe(403);
    const designated = await call('PUT', '/admin/drivers/' + collector.driverId + '/collector', ops.token, { enabled: true, fee_amount: 5000 });
    expect(designated.statusCode).toBe(200);
    expect(designated.json().data).toMatchObject({ enabled: true, fee_amount: 5000 });
    expect((await call('GET', '/driver/collector', collector.token)).json().data).toMatchObject({ enabled: true, fee_amount: 5000 });
    expect((await call('GET', '/admin/collectors', ops.token)).json().data.map((row: { id: string }) => row.id)).toContain(collector.driverId);
  });

  it('requires the mandatory data and a known region, keeps files private, and rejects duplicate pending names', async () => {
    const name = 'Warung B ' + suffix;
    expect((await call('POST', '/driver/collector/outlets', collector.token, body(name, { front_photo: undefined }))).statusCode).toBe(400);
    expect((await call('POST', '/driver/collector/outlets', collector.token, body(name, { latitude: undefined }))).statusCode).toBe(400);
    expect((await call('POST', '/driver/collector/outlets', collector.token, body(name, { whatsapp_number: 'abcdefghij' }))).statusCode).toBe(422);
    const badRegion = await call('POST', '/driver/collector/outlets', collector.token, body(name, { region_name: 'Desa Fiktif' }));
    expect(badRegion.statusCode).toBe(422);

    const created = await call('POST', '/driver/collector/outlets', collector.token, body(name, { menu_photo: tinyJpeg(2) }));
    expect(created.statusCode).toBe(201);
    const row = created.json().data;
    expect(row).toMatchObject({ status: 'SUBMITTED', fee_amount: 5000, whatsapp_number: '+6281234567890', region_name: 'Lamongan Kota' });
    expect(row.menu_photo_file_id).toBeTruthy();
    expect((await call('POST', '/driver/collector/outlets', collector.token, body(name))).json().error.code).toBe('OUTLET_SUBMISSION_DUPLICATE');

    expect((await call('GET', '/files/' + row.front_photo_file_id, collector.token)).statusCode).toBe(200);
    expect((await call('GET', '/files/' + row.front_photo_file_id, ops.token)).statusCode).toBe(200);
    expect((await call('GET', '/files/' + row.front_photo_file_id, other.token)).statusCode).toBe(404);
    expect((await call('GET', '/driver/collector/outlets', other.token)).statusCode).toBe(403);
    expect((await call('GET', '/driver/collector/outlets', collector.token)).json().data.map((item: { id: string }) => item.id)).toContain(row.id);
  });

  it('credits the fee to the saldo only when an Admin approves, and creates the outlet', async () => {
    const name = 'Warung C ' + suffix;
    const row = (await call('POST', '/driver/collector/outlets', collector.token, body(name))).json().data;
    const before = await balanceOf(collector.driverId);
    expect((await call('POST', '/admin/outlet-submissions/' + row.id + '/review', finance.token, { decision: 'APPROVE' })).statusCode).toBe(403);
    expect((await call('GET', '/admin/outlet-submissions?status=SUBMITTED', ops.token)).json().data.map((item: { id: string }) => item.id)).toContain(row.id);
    expect(await balanceOf(collector.driverId)).toBe(before);

    const approved = await call('POST', '/admin/outlet-submissions/' + row.id + '/review', ops.token, { decision: 'APPROVE' });
    expect(approved.statusCode).toBe(200);
    expect(approved.json().data).toMatchObject({ status: 'APPROVED' });
    expect(await balanceOf(collector.driverId)).toBe(before + 5000);
    const [entry] = await resources.db.select().from(driverBalanceEntries).where(and(eq(driverBalanceEntries.driverId, collector.driverId), eq(driverBalanceEntries.entryType, 'COLLECTOR_FEE')));
    expect(entry).toMatchObject({ amount: 5000, balanceAfter: before + 5000 });
    const [outlet] = await resources.db.select().from(outlets).where(eq(outlets.id, approved.json().data.outlet_id));
    expect(outlet).toMatchObject({ name, whatsappNumber: '+6281234567890', regionName: 'Lamongan Kota', serviceFamily: 'FOOD', areaId });

    expect((await call('POST', '/admin/outlet-submissions/' + row.id + '/review', ops.token, { decision: 'APPROVE' })).json().error.code).toBe('OUTLET_SUBMISSION_REVIEWED');
    expect(await balanceOf(collector.driverId)).toBe(before + 5000);
    expect((await call('POST', '/driver/collector/outlets', collector.token, body(name))).json().error.code).toBe('OUTLET_NAME_TAKEN');
  });

  it('pays nothing when a submission is rejected, which needs a reason, and stops a driver who is no longer a collector', async () => {
    const row = (await call('POST', '/driver/collector/outlets', collector.token, body('Warung D ' + suffix, { service_family: 'SHOP' }))).json().data;
    const before = await balanceOf(collector.driverId);
    expect((await call('POST', '/admin/outlet-submissions/' + row.id + '/review', ops.token, { decision: 'REJECT' })).statusCode).toBe(400);
    const rejected = await call('POST', '/admin/outlet-submissions/' + row.id + '/review', ops.token, { decision: 'REJECT', note: 'Foto buram' });
    expect(rejected.json().data).toMatchObject({ status: 'REJECTED', review_note: 'Foto buram', outlet_id: null });
    expect(await balanceOf(collector.driverId)).toBe(before);

    expect((await call('PUT', '/admin/drivers/' + collector.driverId + '/collector', ops.token, { enabled: false })).json().data).toMatchObject({ enabled: false, fee_amount: 0 });
    expect((await call('POST', '/driver/collector/outlets', collector.token, body('Warung E ' + suffix))).json().error.code).toBe('COLLECTOR_NOT_ENABLED');
  });
});

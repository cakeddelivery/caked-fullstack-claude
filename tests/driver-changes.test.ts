import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq, sql } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { driverDocuments, drivers, driverVehicles, fileAssets } from '../src/db/schema.js';
import { authHeader, createActor, createArea, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig, tinyJpeg } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe.skipIf(!databaseUrl)('Driver profile changes and account management', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let areaId = '';
  let ops: { userId: string; token: string };
  let opsNotElevated: { userId: string; token: string };
  let finance: { userId: string; token: string };

  const call = (method: 'GET' | 'POST' | 'PATCH', url: string, token: string, payload?: unknown, headers: Record<string, string> = {}) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...authHeader(token), ...headers, ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
  const row = async (driverId: string) => (await resources.db.select().from(drivers).where(eq(drivers.id, driverId)))[0]!;

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    areaId = await createArea(resources.db, 'CHG');
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3009));
    ops = await createActor(resources.db, 'OPS_ADMIN', 'Ops Change', { type: 'GLOBAL' }, { elevated: true });
    opsNotElevated = await createActor(resources.db, 'OPS_ADMIN', 'Ops Change Not Elevated');
    finance = await createActor(resources.db, 'FINANCE_ADMIN', 'Finance Change');
  });
  afterAll(async () => {
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('holds every self-service change until an admin approves it, then applies it once', async () => {
    const driver = await createDriver(resources.db, areaId, { email: 'lama@example.com', addressText: 'Alamat lama 1' });
    await resources.db.insert(driverVehicles).values({ driverId: driver.driverId, brandModel: 'Honda Beat', plateNumber: 'S 1234 AB', manufactureYear: 2018 });
    const submitted = await call('POST', '/driver/profile-changes', driver.token, {
      email: 'baru@example.com', address_text: 'Jl. Baru No. 5 Lamongan', bank_name: 'BCA', bank_account_number: '1234567890',
      plate_number: 'S 9999 ZZ', sim_photo: tinyJpeg(7), sim_expires_on: '2099-01-01',
    }, idem());
    expect(submitted.statusCode).toBe(201);
    const change = submitted.json().data;
    expect(change.status).toBe('PENDING');
    expect(change.categories.map((item: { code: string }) => item.code)).toEqual(['PROFILE', 'BANK', 'VEHICLE', 'DOCUMENT']);
    expect(change.changes.bank.bank_account_number).toBe('••••7890');

    // Nothing changed yet.
    expect((await row(driver.driverId)).email).toBe('lama@example.com');
    const second = await call('POST', '/driver/profile-changes', driver.token, { email: 'lagi@example.com' }, idem());
    expect(second.statusCode).toBe(409);
    expect(second.json().error.code).toBe('CHANGE_REQUEST_PENDING');

    // Only reviewers see it, with the real account number, and can open the pending photo.
    expect((await call('GET', '/admin/driver-changes', finance.token)).statusCode).toBe(403);
    const detail = (await call('GET', '/admin/driver-changes/' + change.id, ops.token)).json().data;
    expect(detail.changes.bank.bank_account_number).toBe('1234567890');
    expect(detail.before.profile.email).toBe('lama@example.com');
    const photoId = detail.changes.documents[0].file_id;
    expect((await call('GET', '/files/' + photoId, ops.token)).statusCode).toBe(200);
    expect((await call('GET', '/files/' + photoId, driver.token)).statusCode).toBe(200);
    const stranger = await createDriver(resources.db, areaId);
    expect((await call('GET', '/files/' + photoId, stranger.token)).statusCode).toBe(404);

    expect((await call('POST', '/admin/driver-changes/' + change.id + '/review', driver.token, { decision: 'APPROVE' })).statusCode).toBe(403);
    expect((await call('POST', '/admin/driver-changes/' + change.id + '/review', ops.token, { decision: 'REJECT' })).statusCode).toBe(400);
    const approved = await call('POST', '/admin/driver-changes/' + change.id + '/review', ops.token, { decision: 'APPROVE', note: 'Data cocok' });
    expect(approved.json().data.status).toBe('APPROVED');
    const after = await row(driver.driverId);
    expect(after).toMatchObject({ email: 'baru@example.com', addressText: 'Jl. Baru No. 5 Lamongan', bankName: 'BCA', bankAccountNumber: '1234567890' });
    const [vehicle] = await resources.db.select().from(driverVehicles).where(eq(driverVehicles.driverId, driver.driverId));
    expect(vehicle).toMatchObject({ plateNumber: 'S 9999 ZZ', brandModel: 'Honda Beat' });
    const [sim] = await resources.db.select().from(driverDocuments).where(eq(driverDocuments.driverId, driver.driverId));
    expect(sim).toMatchObject({ docType: 'SIM', fileAssetId: photoId, expiresOn: '2099-01-01' });
    expect((await call('POST', '/admin/driver-changes/' + change.id + '/review', ops.token, { decision: 'APPROVE' })).statusCode).toBe(409);
    expect((await resources.db.select().from(fileAssets).where(eq(fileAssets.id, photoId)))[0]!.ownerType).toBe('DRIVER_CHANGE');

    // A new request is possible again and a rejection changes nothing.
    const next = (await call('POST', '/driver/profile-changes', driver.token, { email: 'ditolak@example.com' }, idem())).json().data;
    const rejected = await call('POST', '/admin/driver-changes/' + next.id + '/review', ops.token, { decision: 'REJECT', note: 'Email tidak valid' });
    expect(rejected.json().data).toMatchObject({ status: 'REJECTED', review_note: 'Email tidak valid' });
    expect((await row(driver.driverId)).email).toBe('baru@example.com');
    const own = (await call('GET', '/driver/profile-changes', driver.token)).json().data;
    expect(own.map((item: { status: string }) => item.status)).toEqual(['REJECTED', 'APPROVED']);
    expect(own[1].changes.bank.bank_account_number).toBe('••••7890');
  });

  it('validates change requests', async () => {
    const driver = await createDriver(resources.db, areaId);
    expect((await call('POST', '/driver/profile-changes', driver.token, {}, idem())).statusCode).toBe(400);
    expect((await call('POST', '/driver/profile-changes', driver.token, { bank_name: 'BCA' }, idem())).statusCode).toBe(400);
    expect((await call('POST', '/driver/profile-changes', driver.token, { sim_photo: tinyJpeg(1) }, idem())).statusCode).toBe(400);
    expect((await call('POST', '/driver/profile-changes', driver.token, { sim_expires_on: '2099-01-01' }, idem())).statusCode).toBe(400);
    expect((await call('POST', '/driver/profile-changes', driver.token, { sim_photo: tinyJpeg(1), sim_expires_on: '2001-01-01' }, idem())).statusCode).toBe(400);
    expect((await call('POST', '/driver/profile-changes', driver.token, { full_name: 'Nama Baru' }, idem())).statusCode).toBe(400);
    expect((await call('POST', '/driver/profile-changes', ops.token, { email: 'x@example.com' }, idem())).statusCode).toBe(403);
    // No vehicle on file: a plate alone cannot be approved into a record, so it is refused up front.
    const noVehicle = await call('POST', '/driver/profile-changes', driver.token, { plate_number: 'S 1 AB' }, idem());
    expect(noVehicle.statusCode).toBe(400);
    expect(noVehicle.json().error.details).toEqual([{ field: 'vehicle_brand_model', code: 'too_small' }]);
    expect((await call('POST', '/driver/profile-changes', driver.token, { plate_number: 'S 1 AB', vehicle_brand_model: 'Honda Vario' }, idem())).statusCode).toBe(201);
  });

  it('suspending/deactivating a driver requires an elevated session, same as the money-moving actions (security audit, 13 Okt 2026)', async () => {
    const driver = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
    const blocked = await call('PATCH', '/admin/drivers/' + driver.driverId, opsNotElevated.token, { status: 'SUSPENDED', reason: 'Pelanggaran' });
    expect(blocked.statusCode).toBe(403);
    expect(blocked.json().error.code).toBe('ELEVATION_REQUIRED');
    // Reactivating to ACTIVE and a bare BPJSTK toggle stay non-elevated — only actually suspending/deactivating is gated.
    const reactivate = await call('PATCH', '/admin/drivers/' + driver.driverId, opsNotElevated.token, { status: 'ACTIVE', reason: 'Tidak ada perubahan' });
    expect(reactivate.statusCode).toBe(200);
  });

  it('Owner and Admin OPS correct an active driver\'s data columns with a reason; Finance cannot (poin 22)', async () => {
    const driver = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
    const path = '/admin/drivers/' + driver.driverId + '/profile';
    expect((await call('PATCH', path, finance.token, { full_name: 'Nama Baru', reason: 'Salah ketik' })).statusCode).toBe(403);
    expect((await call('PATCH', path, ops.token, { full_name: 'Nama Baru' })).statusCode).toBe(400);
    expect((await call('PATCH', path, ops.token, { reason: 'Salah ketik' })).statusCode).toBe(400);
    expect((await call('PATCH', path, ops.token, { bank_name: 'BCA', reason: 'Salah ketik' })).statusCode).toBe(400);
    const done = await call('PATCH', path, ops.token, { full_name: 'Nama Baru Driver', address_text: 'Jl. Contoh No 1 Lamongan', reason: 'Salah ketik' });
    expect(done.statusCode).toBe(200);
    const audit = await resources.db.execute(sql`select count(*)::int as n from audit_logs where action = 'driver.profile_edited'`);
    expect(JSON.stringify(audit)).toMatch(/"n":[1-9]/);
  });

  it('suspends and reactivates accounts, ending the shift and blocking work while suspended', async () => {
    const driver = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
    expect((await call('PATCH', '/admin/drivers/' + driver.driverId, finance.token, { status: 'SUSPENDED', reason: 'Pelanggaran' })).statusCode).toBe(403);
    expect((await call('PATCH', '/admin/drivers/' + driver.driverId, ops.token, { status: 'SUSPENDED' })).statusCode).toBe(400);
    const busy = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'ON_PROGRESS', currentActiveOrderCount: 1 });
    const refused = await call('PATCH', '/admin/drivers/' + busy.driverId, ops.token, { status: 'INACTIVE', reason: 'Berhenti' });
    expect(refused.statusCode).toBe(422);
    expect(refused.json().error.code).toBe('DRIVER_HAS_ACTIVE_ORDERS');

    const done = await call('PATCH', '/admin/drivers/' + driver.driverId, ops.token, { status: 'SUSPENDED', reason: 'Pelanggaran berat', bpjstk_active: true });
    expect(done.json().data).toMatchObject({ status: 'SUSPENDED', bpjstk_active: true });
    expect(await row(driver.driverId)).toMatchObject({ status: 'SUSPENDED', bidStatus: 'OFF_BID' });
    expect((await call('POST', '/driver/profile-changes', driver.token, { email: 'x@example.com' }, idem())).statusCode).toBe(403);
    expect((await call('POST', '/driver/status', driver.token, { bid_status: 'ON_BID', latitude: -7.12, longitude: 112.415 })).statusCode).toBeGreaterThanOrEqual(400);
    const back = await call('PATCH', '/admin/drivers/' + driver.driverId, ops.token, { status: 'ACTIVE', reason: 'Sudah dibina' });
    expect(back.json().data.status).toBe('ACTIVE');
  });
});

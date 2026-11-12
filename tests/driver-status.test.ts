import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { driverLocations, driverStatusEvents, geofenceConfigs } from '../src/db/schema.js';
import { applyBidStatus } from '../src/modules/drivers/operations.js';
import { authHeader, createActor, createArea, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig, tinyJpeg } from './helpers.js';

const databaseUrl = requireTestDatabase();
// Kantor Cak Ed di Lamongan (titik uji). 0,01 derajat lintang sekitar 1,1 km.
const CENTER = { latitude: -7.12, longitude: 112.415 };

describe.skipIf(!databaseUrl)('Driver status, attendance and geofence', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let openArea = '';
  let fencedArea = '';
  let ops: { userId: string; token: string };
  let finance: { userId: string; token: string };

  const status = (token: string, bid_status: string) => app.inject({ method: 'POST', url: '/api/v1/driver/status', headers: { ...authHeader(token), 'content-type': 'application/json' }, payload: JSON.stringify({ bid_status }) });
  const attend = (token: string, body: Record<string, unknown>, headers: Record<string, string> = idem()) =>
    app.inject({ method: 'POST', url: '/api/v1/driver/attendance', headers: { ...authHeader(token), ...headers, 'content-type': 'application/json' }, payload: JSON.stringify({ photo: tinyJpeg(4), ...body }) });

  beforeAll(async () => {
    const { areaId } = await prepareDatabase(resources.db);
    void areaId;
    openArea = await createArea(resources.db, 'OPEN');
    fencedArea = await createArea(resources.db, 'FENCE');
    await resources.db.insert(geofenceConfigs).values({ areaId: fencedArea, name: 'Titik Nol', latitude: CENTER.latitude.toFixed(6), longitude: CENTER.longitude.toFixed(6), radiusM: 500, enforced: true });
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3004));
    ops = await createActor(resources.db, 'OPS_ADMIN', 'Ops Status');
    finance = await createActor(resources.db, 'FINANCE_ADMIN', 'Finance Status');
  });
  afterAll(async () => {
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('blocks ON BID until today has a check-in, and never starts a shift from BREAK', async () => {
    const driver = await createDriver(resources.db, openArea);
    const early = await status(driver.token, 'ON_BID');
    expect(early.statusCode).toBe(422);
    expect(early.json().error.code).toBe('ATTENDANCE_REQUIRED');
    const invalid = await status(driver.token, 'BREAK');
    expect(invalid.statusCode).toBe(422);
    expect(invalid.json().error.code).toBe('DRIVER_INVALID_STATE');
    expect((await status(driver.token, 'NONSENSE')).statusCode).toBe(400);
  });

  it('records check-in once per day, then allows ON BID as STAY, BREAK and OFF BID with an event trail', async () => {
    const driver = await createDriver(resources.db, openArea);
    const checkIn = await attend(driver.token, { type: 'CHECK_IN', location_note: 'Depan kantor' });
    expect(checkIn.statusCode).toBe(201);
    expect(checkIn.json().data.geofence_status).toBe('DISABLED');
    const duplicate = await attend(driver.token, { type: 'CHECK_IN' });
    expect(duplicate.statusCode).toBe(409);
    expect(duplicate.json().error.code).toBe('ALREADY_CHECKED_IN');

    const on = await status(driver.token, 'ON_BID');
    expect(on.statusCode).toBe(200);
    expect(on.json().data).toMatchObject({ bid_status: 'ON_BID', operational_state: 'STAY', changed: true });
    expect((await status(driver.token, 'ON_BID')).json().data.changed).toBe(false);
    expect((await status(driver.token, 'BREAK')).json().data.operational_state).toBe('BREAK');
    expect((await status(driver.token, 'ON_BID')).json().data.operational_state).toBe('STAY');
    const off = await status(driver.token, 'OFF_BID');
    expect(off.json().data).toMatchObject({ bid_status: 'OFF_BID', operational_state: null });

    const events = await resources.db.select().from(driverStatusEvents).where(eq(driverStatusEvents.driverId, driver.driverId));
    expect(events.map((row) => row.fromState + '>' + row.toState)).toEqual(['OFF_BID>ON_BID', 'ON_BID>BREAK', 'BREAK>ON_BID', 'ON_BID>OFF_BID']);
    expect(events.every((row) => row.source === 'DRIVER')).toBe(true);
  });

  // Owner decision, 4 Okt 2026: once a Driver OFF BIDs (ends their shift), they cannot ON BID again that same day —
  // only the Driver's own self-service toggle is capped; an Admin-driven change is unaffected (checked via a direct
  // ADMIN-sourced call, since there is no Admin "force ON BID" endpoint yet to exercise through the API).
  it('refuses a second ON BID the same day once the Driver has gone OFF BID, but not for a non-Driver source', async () => {
    const driver = await createDriver(resources.db, openArea);
    await attend(driver.token, { type: 'CHECK_IN' });
    await status(driver.token, 'ON_BID');
    await status(driver.token, 'OFF_BID');
    const again = await status(driver.token, 'ON_BID');
    expect(again.statusCode).toBe(422);
    expect(again.json().error.code).toBe('ON_BID_ONCE_PER_DAY');

    await resources.db.transaction(async (tx) => {
      const result = await applyBidStatus(tx, driver.driverId, 'ON_BID', { source: 'ADMIN', actorId: null, requestId: 'test-admin-override' });
      expect(result.changed).toBe(true);
    });
  });

  it('refuses absen masuk for a driver whose saldo blocks ON BID, and records nothing', async () => {
    const driver = await createDriver(resources.db, openArea, { balanceAmount: 0 });
    const blocked = await attend(driver.token, { type: 'CHECK_IN' });
    expect(blocked.statusCode).toBe(422);
    expect(blocked.json().error.code).toBe('BALANCE_TOO_LOW');
    const home = (await app.inject({ url: '/api/v1/driver/home', headers: authHeader(driver.token) })).json().data;
    expect(home.attendance.checked_in).toBe(false);
    expect((await status(driver.token, 'ON_BID')).statusCode).toBe(422);
  });

  it('ends the shift on check-out and rejects a check-out that has no check-in', async () => {
    const driver = await createDriver(resources.db, openArea);
    const orphan = await attend(driver.token, { type: 'CHECK_OUT' });
    expect(orphan.statusCode).toBe(422);
    await attend(driver.token, { type: 'CHECK_IN' });
    await status(driver.token, 'ON_BID');
    const out = await attend(driver.token, { type: 'CHECK_OUT' });
    expect(out.statusCode).toBe(201);
    const home = (await app.inject({ url: '/api/v1/driver/home', headers: authHeader(driver.token) })).json().data;
    expect(home.driver.bid_status).toBe('OFF_BID');
    expect(home.attendance).toMatchObject({ checked_in: true, checked_out: true });
    expect((await attend(driver.token, { type: 'CHECK_OUT' })).json().error.code).toBe('ALREADY_CHECKED_OUT');
  });

  it('enforces the geofence with a clear reason, and stores nothing when it refuses', async () => {
    const driver = await createDriver(resources.db, fencedArea);
    const noGps = await attend(driver.token, { type: 'CHECK_IN' });
    expect(noGps.statusCode).toBe(422);
    expect(noGps.json().error.code).toBe('GEOFENCE_LOCATION_REQUIRED');
    const far = await attend(driver.token, { type: 'CHECK_IN', latitude: CENTER.latitude + 0.05, longitude: CENTER.longitude });
    expect(far.statusCode).toBe(422);
    expect(far.json().error.code).toBe('GEOFENCE_OUTSIDE');
    expect(far.json().error.details.distance_m).toBeGreaterThan(5000);
    expect((await status(driver.token, 'ON_BID')).json().error.code).toBe('ATTENDANCE_REQUIRED');

    const near = await attend(driver.token, { type: 'CHECK_IN', latitude: CENTER.latitude + 0.001, longitude: CENTER.longitude, accuracy_m: 12 });
    expect(near.statusCode).toBe(201);
    expect(near.json().data.geofence_status).toBe('INSIDE');
    expect(near.json().data.distance_m).toBeLessThan(200);
    expect((await status(driver.token, 'ON_BID')).statusCode).toBe(200);
  });

  it('keeps an idle ON BID driver outside the area geofence ON PROGRESS and out of the queue until they are back inside', async () => {
    const driver = await createDriver(resources.db, fencedArea);
    await attend(driver.token, { type: 'CHECK_IN', latitude: CENTER.latitude + 0.001, longitude: CENTER.longitude });
    const stateOf = async () => (await app.inject({ url: '/api/v1/driver/home', headers: authHeader(driver.token) })).json().data.driver.operational_state;
    const report = async (latitude: number) => {
      // The server rate-limits reports to one per few seconds; age the stored position so the next report is accepted.
      await resources.db.update(driverLocations).set({ recordedAt: new Date(Date.now() - 60_000) }).where(eq(driverLocations.driverId, driver.driverId));
      const res = await app.inject({ method: 'POST', url: '/api/v1/driver/location', headers: { ...authHeader(driver.token), 'content-type': 'application/json' }, payload: JSON.stringify({ latitude, longitude: CENTER.longitude }) });
      expect(res.json().data.accepted).toBe(true);
    };
    expect((await status(driver.token, 'ON_BID')).statusCode).toBe(200);
    expect(await stateOf()).toBe('STAY');
    await report(CENTER.latitude + 0.05);
    expect(await stateOf()).toBe('ON_PROGRESS');
    await report(CENTER.latitude + 0.001);
    expect(await stateOf()).toBe('STAY');
    await report(CENTER.latitude + 0.05);
    expect(await stateOf()).toBe('ON_PROGRESS');
    // Going OFF BID erases the position, so a later ON BID is not held back by a stale one.
    expect((await status(driver.token, 'OFF_BID')).statusCode).toBe(200);
  });

  it('keeps suspended drivers off the road', async () => {
    const driver = await createDriver(resources.db, openArea, { status: 'SUSPENDED' });
    expect((await attend(driver.token, { type: 'CHECK_IN' })).json().error.code).toBe('DRIVER_NOT_ACTIVE');
    expect((await status(driver.token, 'ON_BID')).statusCode).toBe(403);
  });

  it('replays an attendance retry with the same idempotency key instead of failing', async () => {
    const driver = await createDriver(resources.db, openArea);
    const headers = idem();
    const photo = tinyJpeg(4);
    const first = await attend(driver.token, { type: 'CHECK_IN', photo }, headers);
    const second = await attend(driver.token, { type: 'CHECK_IN', photo }, headers);
    expect(second.statusCode).toBe(201);
    expect(second.json().data.id).toBe(first.json().data.id);
    expect((await attend(driver.token, { type: 'CHECK_OUT' }, {})).json().error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
  });

  it('validates attendance input and only accepts a real image', async () => {
    const driver = await createDriver(resources.db, openArea);
    expect((await attend(driver.token, { type: 'LEMBUR' })).statusCode).toBe(400);
    expect((await attend(driver.token, { type: 'CHECK_IN', latitude: 95, longitude: 10 })).statusCode).toBe(400);
    expect((await attend(driver.token, { type: 'CHECK_IN', latitude: -7.1 })).statusCode).toBe(400);
    const fake = await attend(driver.token, { type: 'CHECK_IN', photo: 'data:image/jpeg;base64,' + Buffer.from('bukan gambar sama sekali, hanya teks biasa yang cukup panjang').toString('base64') });
    expect(fake.statusCode).toBe(400);
  });

  it('shows admins the attendance log and lets only the owner or a reviewer open the selfie', async () => {
    const driver = await createDriver(resources.db, openArea);
    const other = await createDriver(resources.db, openArea);
    const created = (await attend(driver.token, { type: 'CHECK_IN' })).json().data;

    const list = await app.inject({ url: '/api/v1/admin/attendance?driver_id=' + driver.driverId, headers: authHeader(ops.token) });
    expect(list.statusCode).toBe(200);
    expect(list.json().data).toHaveLength(1);
    expect(list.json().data[0].id).toBe(created.id);
    expect((await app.inject({ url: '/api/v1/admin/attendance', headers: authHeader(finance.token) })).statusCode).toBe(403);
    expect((await app.inject({ url: '/api/v1/admin/attendance', headers: authHeader(driver.token) })).statusCode).toBe(403);
    expect((await app.inject({ url: '/api/v1/admin/attendance?date=2020-13-45', headers: authHeader(ops.token) })).statusCode).toBe(200);

    expect((await app.inject({ url: '/api/v1/files/' + created.photo_file_id, headers: authHeader(driver.token) })).statusCode).toBe(200);
    expect((await app.inject({ url: '/api/v1/files/' + created.photo_file_id, headers: authHeader(ops.token) })).statusCode).toBe(200);
    expect((await app.inject({ url: '/api/v1/files/' + created.photo_file_id, headers: authHeader(other.token) })).statusCode).toBe(404);
  });

  it('only serves the driver home to accounts that hold a driver profile', async () => {
    expect((await app.inject('/api/v1/driver/home')).statusCode).toBe(401);
    expect((await app.inject({ url: '/api/v1/driver/home', headers: authHeader(ops.token) })).statusCode).toBe(403);
    const driver = await createDriver(resources.db, fencedArea);
    const home = (await app.inject({ url: '/api/v1/driver/home', headers: authHeader(driver.token) })).json().data;
    expect(home.driver.driver_code).toMatch(/^DRE-/);
    expect(home.geofence).toMatchObject({ name: 'Titik Nol', radius_m: 500, enforced: true });
    expect(home.attendance.checked_in).toBe(false);
  });
});

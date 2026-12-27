import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { appSettings, staffAttendance } from '../src/db/schema.js';
import { authHeader, createActor, idem, prepareDatabase, requireTestDatabase, testConfig } from './helpers.js';

const databaseUrl = requireTestDatabase();
const OFFICE = { latitude: -7.1194, longitude: 112.4094, radius_m: 100 };
const AT_OFFICE = { latitude: -7.11945, longitude: 112.40945, accuracy_m: 20 };
const AT_HOME = { latitude: -7.1294, longitude: 112.4094, accuracy_m: 20 };

describe.skipIf(!databaseUrl)('Staff clock in and out only at the office (Cak Ed, 27 Des 2026)', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  const db = resources.db;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let owner: { token: string; userId: string };

  const call = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, token: string, payload?: unknown) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...authHeader(token), ...idem(), ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });

  beforeAll(async () => {
    await prepareDatabase(db);
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3043));
    owner = await createActor(db, 'OWNER', 'Owner Lokasi', { type: 'GLOBAL' }, { elevated: true });
  });
  afterAll(async () => {
    // The setting is shared by every test file: leave attendance unchecked for the others.
    await db.delete(appSettings).where(eq(appSettings.key, 'office_location'));
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('lets only the Owner set the office', async () => {
    const ops = await createActor(db, 'OPS_ADMIN', 'Ops Setting');
    expect((await call('PUT', '/admin/settings/office-location', ops.token, OFFICE)).statusCode).toBe(403);
    expect((await call('PUT', '/admin/settings/office-location', owner.token, { ...OFFICE, radius_m: 5 })).statusCode).toBe(400);
    const saved = await call('PUT', '/admin/settings/office-location', owner.token, OFFICE);
    expect(saved.statusCode).toBe(200);
    expect(saved.json().data.office).toEqual(OFFICE);
  });

  it('refuses a press without GPS, with a rough position or outside the radius, for check-in and check-out', async () => {
    expect((await call('PUT', '/admin/settings/office-location', owner.token, OFFICE)).statusCode).toBe(200);
    for (const role of ['OPS_ADMIN', 'HRD']) {
      const staff = await createActor(db, role, 'Staf Kantor ' + role);
      const press = async (path: 'check-in' | 'check-out', body: object) => (await call('POST', '/staff/attendance/' + path, staff.token, body));
      const report = { saved_contact_count: 0 };
      expect((await call('GET', '/staff/attendance/today', staff.token)).json().data.office).toEqual(OFFICE);
      expect((await press('check-in', {})).json().error.code).toBe('OFFICE_LOCATION_REQUIRED');
      expect((await press('check-in', { ...AT_OFFICE, accuracy_m: 800 })).json().error.code).toBe('OFFICE_LOCATION_INACCURATE');
      expect((await press('check-in', AT_HOME)).json().error.code).toBe('OFFICE_OUTSIDE');
      expect((await press('check-in', AT_OFFICE)).statusCode).toBe(201);

      expect((await press('check-out', report)).json().error.code).toBe('OFFICE_LOCATION_REQUIRED');
      expect((await press('check-out', { ...report, ...AT_HOME })).json().error.code).toBe('OFFICE_OUTSIDE');
      expect((await press('check-out', { ...report, ...AT_OFFICE })).statusCode).toBe(201);

      const rows = await db.select().from(staffAttendance).where(eq(staffAttendance.userId, staff.userId));
      expect(rows).toHaveLength(2);
      for (const row of rows) expect(row.distanceM).toBeLessThan(20);
      const [listed] = (await call('GET', '/staff/shift-reports?limit=5', staff.token)).json().data;
      expect(listed).toMatchObject({ check_in_distance_m: expect.any(Number), check_out_distance_m: expect.any(Number), checked_out_at: expect.any(String) });
    }
  });

  it('does not hold the Owner to it, and stops checking once the office is removed', async () => {
    expect((await call('PUT', '/admin/settings/office-location', owner.token, OFFICE)).statusCode).toBe(200);
    expect((await call('POST', '/staff/attendance/check-in', owner.token, {})).statusCode).toBe(201);
    expect((await call('DELETE', '/admin/settings/office-location', owner.token)).statusCode).toBe(200);
    const ops = await createActor(db, 'OPS_ADMIN', 'Ops Tanpa Titik');
    expect((await call('POST', '/staff/attendance/check-in', ops.token, {})).statusCode).toBe(201);
  });
});

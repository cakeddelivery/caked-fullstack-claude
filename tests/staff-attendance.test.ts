import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { authHeader, createActor, createCustomer, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig, tinyJpeg } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe.skipIf(!databaseUrl)('Admin Ops attendance and mandatory end-of-shift report (Owner, 12 Okt 2026)', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  const db = resources.db;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let areaId = '';
  let finance: { token: string };

  const call = (method: 'GET' | 'POST', url: string, token: string, payload?: unknown) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...authHeader(token), ...idem(), ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });

  beforeAll(async () => {
    const prepared = await prepareDatabase(db);
    areaId = prepared.areaId;
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3042));
    finance = await createActor(db, 'FINANCE_ADMIN', 'Finance Shift', { type: 'GLOBAL' }, { elevated: true });
  });
  afterAll(async () => {
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('requires check-in before check-out, blocks a second check-in/out the same day, and is forbidden to non-Ops roles', async () => {
    const ops = await createActor(db, 'OPS_ADMIN', 'Ops Attendance 1');

    expect((await call('POST', '/staff/attendance/check-out', ops.token, { rejected_order_count: 0, pending_order_count: 0, saved_contact_count: 0 })).statusCode).toBe(422);
    expect((await call('POST', '/staff/attendance/check-out', ops.token, { rejected_order_count: 0, pending_order_count: 0, saved_contact_count: 0 })).json().error.code).toBe('ATTENDANCE_REQUIRED');

    const in1 = await call('POST', '/staff/attendance/check-in', ops.token);
    expect(in1.statusCode).toBe(201);
    expect((await call('POST', '/staff/attendance/check-in', ops.token)).statusCode).toBe(409);

    const finance2 = await createActor(db, 'FINANCE_ADMIN', 'Finance NoAttend');
    expect((await call('POST', '/staff/attendance/check-in', finance2.token)).statusCode).toBe(403);

    const summary = await call('GET', '/staff/attendance/shift-summary', ops.token);
    expect(summary.statusCode).toBe(200);
    expect(summary.json().data).toMatchObject({ display_name: 'Ops Attendance 1', completed_order_count: expect.any(Number), cancelled_by_reason: expect.any(Array) });
    expect((await call('GET', '/staff/attendance/shift-summary', finance2.token)).statusCode).toBe(403);

    const out1 = await call('POST', '/staff/attendance/check-out', ops.token, { rejected_order_count: 2, pending_order_count: 1, saved_contact_count: 3, cancels: [{ reason: 'BREAK_JUMAT', count: 1 }, { reason: 'TIBA_TIBA', count: 2 }] });
    expect(out1.statusCode).toBe(201);
    expect(out1.json().data.report).toMatchObject({ rejected_order_count: 2, pending_order_count: 1, saved_contact_count: 3, cancels: [{ reason: 'BREAK_JUMAT', count: 1 }, { reason: 'TIBA_TIBA', count: 2 }], complaints: [] });
    // Only Save Contact is mandatory (Cak Ed, 15 Nov 2026): every other report field may be left out.
    const ops3 = await createActor(db, 'OPS_ADMIN', 'Ops Attendance 3');
    await call('POST', '/staff/attendance/check-in', ops3.token);
    expect((await call('POST', '/staff/attendance/check-out', ops3.token, { complaints: [] })).statusCode).toBe(400);
    expect((await call('POST', '/staff/attendance/check-out', ops3.token, { saved_contact_count: 0, cancels: [{ reason: 'TIBA_TIBA', count: 1 }, { reason: 'TIBA_TIBA', count: 1 }] })).statusCode).toBe(400);
    const minimal = await call('POST', '/staff/attendance/check-out', ops3.token, { saved_contact_count: 0 });
    expect(minimal.statusCode).toBe(201);
    expect(minimal.json().data.report).toMatchObject({ rejected_order_count: 0, pending_order_count: 0, cancels: [] });
    expect(out1.json().data.report.shift_started_at).toBeTruthy();
    expect((await call('POST', '/staff/attendance/check-out', ops.token, { rejected_order_count: 0, pending_order_count: 0, saved_contact_count: 0 })).statusCode).toBe(409);

    const today = await call('GET', '/staff/attendance/today', ops.token);
    expect(today.json().data.checked_in).toBeTruthy();
    expect(today.json().data.checked_out).toBeTruthy();
  });

  it('checkout with a complaint ticket links it to a customer/driver and stores evidence; resolving it requires proof', async () => {
    const ops = await createActor(db, 'OPS_ADMIN', 'Ops Attendance 2');
    const driver = await createDriver(db, areaId);
    const customer = await createCustomer(db);

    await call('POST', '/staff/attendance/check-in', ops.token);
    const out = await call('POST', '/staff/attendance/check-out', ops.token, {
      rejected_order_count: 0, pending_order_count: 0, saved_contact_count: 0,
      complaints: [{ reason: 'Driver terlambat sampai lokasi', customer_id: customer.customerId, driver_id: driver.driverId, evidence: tinyJpeg(1) }],
    });
    expect(out.statusCode).toBe(201);
    const complaint = out.json().data.report.complaints[0];
    expect(complaint).toMatchObject({ status: 'PROSES', customer_id: customer.customerId, driver_id: driver.driverId });
    expect(complaint.evidence_file_id).toBeTruthy();

    const own = await call('GET', '/staff/shift-reports', ops.token);
    expect(own.json().data[0].complaints).toHaveLength(1);

    const adminList = await call('GET', '/admin/staff/shift-reports', finance.token);
    const found = adminList.json().data.find((report: { id: string }) => report.id === out.json().data.report.id);
    expect(found).toBeTruthy();
    expect(found.complaints[0].customer_name).toBeTruthy();
    expect(found.complaints[0].driver_name).toBeTruthy();

    const anotherOps = await createActor(db, 'OPS_ADMIN', 'Ops Attendance 3');
    expect((await call('GET', '/admin/staff/shift-reports', anotherOps.token)).statusCode).toBe(403);

    const resolved = await call('POST', '/admin/staff/shift-complaints/' + complaint.id + '/resolve', finance.token, { resolution: tinyJpeg(2) });
    expect(resolved.statusCode).toBe(200);
    expect(resolved.json().data.status).toBe('CLEAR');
    expect((await call('POST', '/admin/staff/shift-complaints/' + complaint.id + '/resolve', finance.token, { resolution: tinyJpeg(3) })).statusCode).toBe(409);

    // STAFF_SHIFT_COMPLAINT was missing from the shared /files/:id dispatcher entirely (every role 404'd on both
    // the evidence and resolution photos, Finance Admin/Owner included) until this was found in a security audit
    // (audit, 12 Okt 2026). Evidence is stored against the shift report's own id, resolution against the
    // complaint's id — both must resolve to the staff member whose shift it was.
    expect((await call('GET', '/files/' + complaint.evidence_file_id, finance.token)).statusCode).toBe(200);
    expect((await call('GET', '/files/' + complaint.evidence_file_id, ops.token)).statusCode).toBe(200);
    expect((await call('GET', '/files/' + resolved.json().data.resolution_file_id, finance.token)).statusCode).toBe(200);
    expect((await call('GET', '/files/' + resolved.json().data.resolution_file_id, ops.token)).statusCode).toBe(200);
    expect((await call('GET', '/files/' + complaint.evidence_file_id, anotherOps.token)).statusCode).toBe(404);
  });

  it('lets the Admin Ops who filed a complaint resolve their own, but not another Ops’ complaint', async () => {
    const ops = await createActor(db, 'OPS_ADMIN', 'Ops Attendance 4');
    await call('POST', '/staff/attendance/check-in', ops.token);
    const out = await call('POST', '/staff/attendance/check-out', ops.token, { rejected_order_count: 0, pending_order_count: 0, saved_contact_count: 0, complaints: [{ reason: 'Komplain pelanggan soal estimasi waktu', evidence: tinyJpeg(4) }] });
    const complaint = out.json().data.report.complaints[0];

    const otherOps = await createActor(db, 'OPS_ADMIN', 'Ops Attendance 5');
    expect((await call('POST', '/admin/staff/shift-complaints/' + complaint.id + '/resolve', otherOps.token, { resolution: tinyJpeg(5) })).statusCode).toBe(403);

    const bySelf = await call('POST', '/admin/staff/shift-complaints/' + complaint.id + '/resolve', ops.token, { resolution: tinyJpeg(6) });
    expect(bySelf.statusCode).toBe(200);
    expect(bySelf.json().data.status).toBe('CLEAR');
  });
});

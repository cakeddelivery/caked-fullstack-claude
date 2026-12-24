import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { regionKey } from '../src/modules/master/region.js';
import { createDatabase } from '../src/db/client.js';
import { areas, auditLogs, driverBalanceEntries, driverDeposits, setupCharges, userRoles, users } from '../src/db/schema.js';
import { authHeader, createActor, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig, tinyJpeg, uniquePhone } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe.skipIf(!databaseUrl)('HP Cak Ed: top-up verification and shift report under the name of the admin on duty (Cak Ed, 23 Des 2026)', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const { db, client } = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let owner: { userId: string; token: string }; let finance: { userId: string; token: string };
  let rina: { userId: string; token: string }; let dimas: { userId: string; token: string };
  let driver: Awaited<ReturnType<typeof createDriver>>;
  let phone = ''; let first = { id: '', proof_file_id: '' };
  const login = { password: 'HpCakEd2026' };

  const call = (method: 'GET' | 'POST' | 'PUT' | 'PATCH', url: string, token: string, payload?: unknown) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...(token ? authHeader(token) : {}), ...idem(), ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
  const signIn = async () => (await call('POST', '/auth/password/login', '', { identifier: 'hpcaked', password: login.password, device: { name: 'HP Cak Ed', platform: 'web' } }));
  const topUp = async (amount: number): Promise<{ id: string; proof_file_id: string }> => (await call('POST', '/driver/deposits', driver.token, { amount, proof: tinyJpeg(amount % 250) })).json().data;
  const start = (user: { userId: string }, pin: string, token = phone) => call('POST', '/staff/duty/start', token, { user_id: user.userId, pin });
  const errorOf = (response: { json: () => { error?: { code: string } } }) => response.json().error?.code;

  beforeAll(async () => {
    const { areaId } = await prepareDatabase(db);
    // A phone account left behind by an interrupted run would change what this file starts from.
    await db.update(users).set({ status: 'INACTIVE', deletedAt: new Date() }).where(eq(users.userType, 'DUTY_PHONE'));
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3077));
    owner = await createActor(db, 'OWNER', 'Owner HP', { type: 'GLOBAL' }, { elevated: true });
    finance = await createActor(db, 'FINANCE_ADMIN', 'Finance HP', { type: 'GLOBAL' }, { elevated: true });
    rina = await createActor(db, 'OPS_ADMIN', 'Rina', { type: 'GLOBAL' }, { elevated: true });
    dimas = await createActor(db, 'OPS_ADMIN', 'Dimas', { type: 'GLOBAL' }, { elevated: true });
    driver = await createDriver(db, areaId);
    expect((await call('PUT', '/auth/step-up-pin', rina.token, { new_pin: '274961' })).statusCode).toBe(200);
  });
  afterAll(async () => {
    // Other files check out the old way (report with Absen Pulang), which applies only while no such phone is active.
    await db.update(users).set({ status: 'INACTIVE', deletedAt: new Date() }).where(eq(users.userType, 'DUTY_PHONE'));
    await app?.close();
    await client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('is an account only the Owner makes, once, and it signs in with its own username and password', async () => {
    expect((await call('GET', '/staff/attendance/today', rina.token)).json().data).toMatchObject({ report_on_phone: false, report_done: false });
    expect((await call('POST', '/owner/duty-phone', finance.token, login)).statusCode).toBe(403);
    expect((await call('POST', '/owner/duty-phone', owner.token, login)).statusCode).toBe(201);
    expect(errorOf(await call('POST', '/owner/duty-phone', owner.token, login))).toBe('DUTY_PHONE_EXISTS');
    const signedIn = await signIn();
    expect(signedIn.statusCode).toBe(200);
    phone = signedIn.json().data.session.access_token;
    const me = (await call('GET', '/auth/me', phone)).json().data;
    expect(me.permissions).toEqual(['staff.duty.operate']);
  });

  it('opens nothing before an admin is on duty, and never the rest of Keuangan', async () => {
    const deposit = await topUp(51_000);
    first = deposit;
    expect((await call('GET', '/staff/duty', phone)).json().data.active).toBeNull();
    expect(errorOf(await call('GET', '/admin/finance/deposits', phone))).toBe('DUTY_OFFICER_REQUIRED');
    expect(errorOf(await call('POST', '/admin/finance/deposits/' + deposit.id + '/review', phone, { decision: 'APPROVE' }))).toBe('DUTY_OFFICER_REQUIRED');
    expect((await call('GET', '/files/' + deposit.proof_file_id, phone)).statusCode).toBe(404);
    for (const path of ['/admin/finance/claims', '/admin/finance/balance-entries', '/admin/finance/balances', '/admin/orders', '/owner/users', '/admin/drivers']) expect((await call('GET', path, phone)).statusCode, path).toBe(403);
    expect((await call('POST', '/staff/attendance/check-in', phone)).statusCode).toBe(403);
  });

  it('lets only an admin who checked in today start, with their own PIN', async () => {
    expect(errorOf(await start(rina, '274961'))).toBe('ATTENDANCE_REQUIRED');
    await call('POST', '/staff/attendance/check-in', rina.token);
    await call('POST', '/staff/attendance/check-in', dimas.token);
    const officers = (await call('GET', '/staff/duty', phone)).json().data.officers as { user_id: string; has_pin: boolean }[];
    expect(officers.find((row) => row.user_id === rina.userId)).toMatchObject({ display_name: 'Rina', has_pin: true, report_done: false });
    expect(officers.find((row) => row.user_id === dimas.userId)).toMatchObject({ has_pin: false });
    expect(errorOf(await start(dimas, '835204'))).toBe('PIN_NOT_SET');
    expect(errorOf(await start(rina, '835204'))).toBe('PIN_INVALID');
    // The PIN of an admin opens HP Cak Ed only from HP Cak Ed.
    expect((await start(rina, '274961', dimas.token)).statusCode).toBe(403);
    const started = await start(rina, '274961');
    expect(started.statusCode).toBe(200);
    expect(started.json().data.active).toMatchObject({ user_id: rina.userId, display_name: 'Rina', reviewed_count: 0 });
  });

  it('records the admin on duty as the one who verified or rejected, also for Finance and in the ledger', async () => {
    const [good, bad, own] = [await topUp(52_000), await topUp(53_000), first];
    expect((await call('GET', '/files/' + good.proof_file_id, phone)).statusCode).toBe(200);
    expect((await call('POST', '/admin/finance/deposits/' + good.id + '/review', phone, { decision: 'APPROVE' })).statusCode).toBe(200);
    expect((await call('POST', '/admin/finance/deposits/' + bad.id + '/review', phone, { decision: 'REJECT', note: 'Bukti buram' })).statusCode).toBe(200);
    const [row] = await db.select().from(driverDeposits).where(eq(driverDeposits.id, good.id));
    expect(row!.reviewedBy).toBe(rina.userId);
    expect(row!.reviewedViaUserId).toBeTruthy();
    const [entry] = await db.select().from(driverBalanceEntries).where(eq(driverBalanceEntries.id, row!.ledgerEntryId!));
    expect(entry!.createdBy).toBe(rina.userId);
    const [log] = await db.select().from(auditLogs).where(and(eq(auditLogs.entityId, good.id), eq(auditLogs.action, 'finance.deposit.approved')));
    expect(log!.actorId).toBe(rina.userId);
    const seen = (await call('GET', '/admin/finance/deposits?driver_id=' + driver.driverId, finance.token)).json().data as { id: string; reviewed_by: string | null }[];
    expect(seen.find((item) => item.id === good.id)!.reviewed_by).toBe('Rina (HP Cak Ed)');
    expect(seen.find((item) => item.id === bad.id)!.reviewed_by).toBe('Rina (HP Cak Ed)');
    // Finance on their own account still works as before and shows their own name.
    expect((await call('POST', '/admin/finance/deposits/' + own.id + '/review', finance.token, { decision: 'APPROVE' })).statusCode).toBe(200);
    const after = (await call('GET', '/admin/finance/deposits?id=' + own.id, finance.token)).json().data as { reviewed_by: string }[];
    expect(after[0]!.reviewed_by).toBe('Finance HP');
    expect((await call('GET', '/staff/duty', phone)).json().data.active.reviewed_count).toBe(2);
    // The driver is not told which admin decided.
    expect((await call('GET', '/driver/deposits', driver.token)).body).not.toContain('Rina');
  });

  it('locks again on Ganti', async () => {
    expect((await call('POST', '/staff/duty/end', phone)).json().data.active).toBeNull();
    expect(errorOf(await call('GET', '/admin/finance/deposits', phone))).toBe('DUTY_OFFICER_REQUIRED');
    expect((await start(rina, '274961')).statusCode).toBe(200);
  });

  it('holds Absen Pulang until the report is sent from the phone, and the report ends the duty', async () => {
    const waiting = await topUp(54_000);
    expect((await call('GET', '/staff/attendance/today', rina.token)).json().data).toMatchObject({ report_on_phone: true, report_done: false });
    expect(errorOf(await call('POST', '/staff/attendance/check-out', rina.token, { saved_contact_count: 1 }))).toBe('SHIFT_REPORT_REQUIRED');
    expect((await call('GET', '/staff/duty/shift-summary', phone)).json().data).toMatchObject({ display_name: 'Rina', completed_order_count: expect.any(Number) });
    expect((await call('GET', '/staff/duty/search?kind=customer&q=081', phone)).statusCode).toBe(400);
    expect((await call('POST', '/staff/duty/report', phone, {})).statusCode).toBe(400);
    expect((await call('POST', '/staff/duty/report', phone, { saved_contact_count: 6, complaints: [{ reason: 'Tanpa driver', target: 'DRIVER', evidence: tinyJpeg(11) }] })).statusCode).toBe(400);
    // Pelanggan is found by WhatsApp number from the 4th digit; their orders follow, the latest first.
    await db.insert(setupCharges).values({ areaId: (await db.select({ id: areas.id }).from(areas).orderBy(areas.code).limit(1))[0]!.id, regionName: 'Komplain Uji', regionKey: regionKey('Komplain Uji'), tariffType: 'LAMKOT', amount: 10000 }).onConflictDoNothing();
    const whatsapp = uniquePhone();
    const makeOrder = async () => {
      const created = await call('POST', '/admin/orders', rina.token, { service_code: 'ED_FOOD', customer_name: 'Pelanggan Komplain', customer_whatsapp: whatsapp, pickup: { address: 'Jl. Asal No. 1' }, destination: { address: 'Jl. Tujuan No. 2', region_name: 'Komplain Uji' }, payment_method: 'CASH_COD' });
      expect(created.statusCode, created.body).toBe(201);
      return created.json().data as { id: string; order_code: string };
    };
    const older = await makeOrder();
    const order = await makeOrder();
    const digits = whatsapp.replace(/\D/g, '').replace(/^62/, '0');
    const people = (await call('GET', '/staff/duty/search?kind=customer&q=' + digits, phone)).json().data as { id: string; name: string }[];
    expect(people[0]).toMatchObject({ name: 'Pelanggan Komplain' });
    const theirs = (await call('GET', '/staff/duty/search?kind=orders&customer_id=' + people[0]!.id, phone)).json().data as { id: string; driver: null }[];
    expect(theirs.map((row) => row.id)).toEqual([order.id, older.id]);
    expect((await call('GET', '/staff/attendance/customer-search?q=' + digits, rina.token)).json().data[0].id).toBe(people[0]!.id);
    expect((await call('GET', '/staff/attendance/customer-orders?customer_id=' + people[0]!.id, rina.token)).json().data).toHaveLength(2);
    const found = { id: order.id, customer: { id: people[0]!.id } };
    const sent = await call('POST', '/staff/duty/report', phone, { saved_contact_count: 6, pending_order_count: 1, cancels: [{ reason: 'CUSTOMER_BATAL', count: 1 }], complaints: [
      { reason: 'Paket basah', target: 'DRIVER', driver_id: driver.driverId, order_id: found.id, customer_id: found.customer.id, evidence: tinyJpeg(9) },
      { reason: 'Balasan lambat', target: 'ADMIN', evidence: tinyJpeg(10) },
    ] });
    expect(sent.statusCode).toBe(201);
    expect(sent.json().data.report).toMatchObject({ saved_contact_count: 6, pending_order_count: 1, complaints: [
      { reason: 'Paket basah', status: 'PROSES', target: 'DRIVER', order_id: found.id, order_code: order.order_code },
      { reason: 'Balasan lambat', target: 'ADMIN', admin_name: 'Rina', order_id: null },
    ] });

    const duty = (await call('GET', '/staff/duty', phone)).json().data;
    expect(duty.active).toBeNull();
    expect(duty.officers.find((row: { user_id: string }) => row.user_id === rina.userId)).toMatchObject({ report_done: true });
    expect(errorOf(await start(rina, '274961'))).toBe('SHIFT_REPORT_DONE');
    expect(errorOf(await call('POST', '/admin/finance/deposits/' + waiting.id + '/review', phone, { decision: 'APPROVE' }))).toBe('DUTY_OFFICER_REQUIRED');

    expect((await call('GET', '/staff/attendance/today', rina.token)).json().data.report_done).toBe(true);
    expect((await call('GET', '/staff/shift-reports', rina.token)).json().data[0]).toMatchObject({ saved_contact_count: 6 });
    expect((await call('POST', '/staff/attendance/check-out', rina.token, {})).statusCode).toBe(201);
    expect(errorOf(await call('POST', '/staff/attendance/check-out', rina.token, {}))).toBe('ALREADY_CHECKED_OUT');
    expect((await call('GET', '/staff/duty', phone)).json().data.officers.some((row: { user_id: string }) => row.user_id === rina.userId)).toBe(false);
  });

  it('stops at once when the admin loses the role, and locks a PIN after five wrong tries', async () => {
    expect((await call('PUT', '/auth/step-up-pin', dimas.token, { new_pin: '835204' })).statusCode).toBe(200);
    expect((await start(dimas, '835204')).statusCode).toBe(200);
    await db.update(userRoles).set({ status: 'REVOKED', revokedAt: new Date() }).where(eq(userRoles.userId, dimas.userId));
    expect((await call('GET', '/staff/duty', phone)).json().data.active).toBeNull();
    expect(errorOf(await call('GET', '/admin/finance/deposits', phone))).toBe('DUTY_OFFICER_REQUIRED');
    await db.update(userRoles).set({ status: 'ACTIVE', revokedAt: null }).where(eq(userRoles.userId, dimas.userId));
    for (let attempt = 0; attempt < 5; attempt += 1) expect(errorOf(await start(dimas, '111222'))).toBe('PIN_INVALID');
    expect((await start(dimas, '835204')).statusCode).toBe(429);
  });

  it('is shut off by the Owner: a new password signs the phone out, and without the phone the report goes with Absen Pulang again', async () => {
    login.password = 'HpCakEd2027';
    expect((await call('PATCH', '/owner/duty-phone', owner.token, { password: login.password })).statusCode).toBe(200);
    expect((await call('GET', '/staff/duty', phone)).statusCode).toBe(401);
    expect((await signIn()).statusCode).toBe(200);
    expect((await call('PATCH', '/owner/duty-phone', owner.token, { status: 'INACTIVE' })).json().data).toMatchObject({ status: 'INACTIVE', username: 'hpcaked' });
    expect((await signIn()).statusCode).toBe(401);
    expect((await call('POST', '/staff/attendance/check-out', dimas.token, { saved_contact_count: 0 })).statusCode).toBe(201);
  });
});

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { auditLogs, driverApplications, drivers, fileAssets, notificationOutbox, userPasswords, userRoles, users } from '../src/db/schema.js';
import { verifySecret } from '../src/shared/security.js';
import { authHeader, createActor, idem, issueSession, prepareDatabase, requireTestDatabase, testConfig, tinyJpeg, tinyPng, uniqueNik, uniquePhone } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe.skipIf(!databaseUrl)('Driver onboarding, review and profile', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let areaId = '';
  let ops: { userId: string; token: string };
  let finance: { userId: string; token: string };
  let stranger: { userId: string; token: string };
  let ipCounter = 0;

  const application = (overrides: Record<string, unknown> = {}) => ({
    whatsapp_number: uniquePhone(), full_name: 'Budi Santoso', email: 'budi@example.com', nik: uniqueNik(), gender: 'L', birth_date: '1995-04-12', education: 'SMA',
    address_text: 'Jl. Merdeka No. 10, Lamongan', region_name: 'Lamongan Kota', vehicle_brand_model: 'Honda Vario 125', plate_number: 'S 1234 AB', vehicle_year: 2021,
    sim_expires_on: '2031-01-01', stnk_expires_on: '2030-06-30', bank_name: 'BCA', bank_account_number: '1234567890',
    selfie_photo: tinyJpeg(1), sim_photo: tinyJpeg(2), stnk_photo: tinyJpeg(3), vehicle_photo: tinyPng(), ktp_photo: tinyJpeg(4), platform_experience: 'NO', consent: true, ...overrides,
  });
  const submit = (body: unknown, headers: Record<string, string> = idem()) =>
    app.inject({ method: 'POST', url: '/api/v1/public/driver-applications', remoteAddress: '10.20.30.' + (++ipCounter), headers: { 'content-type': 'application/json', ...headers }, payload: JSON.stringify(body) });

  beforeAll(async () => {
    ({ areaId } = await prepareDatabase(resources.db));
    app = await buildApp(testConfig(databaseUrl!, storageDir));
    ops = await createActor(resources.db, 'OPS_ADMIN', 'Ops Test');
    finance = await createActor(resources.db, 'FINANCE_ADMIN', 'Finance Test');
    stranger = await createActor(resources.db, 'CUSTOMER', 'Bukan Driver', { type: 'SELF' });
  });
  afterAll(async () => {
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('accepts a public application, stores photos privately and never echoes personal data', async () => {
    const response = await submit(application());
    expect(response.statusCode).toBe(201);
    const created = response.json().data;
    expect(created.status).toBe('PENDING');
    expect(response.body).not.toMatch(/nik|bank|selfie/i);
    const assets = await resources.db.select().from(fileAssets).where(eq(fileAssets.ownerId, created.id));
    expect(assets).toHaveLength(5);
    expect(assets.every((asset) => asset.visibility === 'PRIVATE' && existsSync(join(storageDir, asset.objectKey)))).toBe(true);
    expect(assets.map((asset) => asset.mimeType).sort()).toEqual(['image/jpeg', 'image/jpeg', 'image/jpeg', 'image/jpeg', 'image/png']);
  });

  it('gives each applicant their own admin link: a selfie preview, then only that applicant\'s popup', async () => {
    const created = (await submit(application({ full_name: 'Siti Uji' }))).json().data;
    const page = await app.inject({ method: 'GET', url: '/driver/verifikasi/' + created.id, headers: { host: 'localhost:3000' } });
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain('og:image" content="http://localhost:3000/pratinjau/pendaftar/' + created.id + '"');
    expect(page.body).toContain('Siti Uji');
    expect(page.body).toContain('url=/#/driver/verifikasi?buka=' + created.id);
    expect(page.body).not.toContain('<script');
    const image = await app.inject({ method: 'GET', url: '/pratinjau/pendaftar/' + created.id });
    expect(image.statusCode).toBe(200);
    expect(image.headers['content-type']).toBe('image/jpeg');
    // Unknown ids show nothing; a decided application no longer exposes its selfie.
    expect((await app.inject({ method: 'GET', url: '/pratinjau/pendaftar/' + '00000000-0000-4000-8000-000000000000' })).statusCode).toBe(404);
    await resources.db.update(driverApplications).set({ status: 'REJECTED' }).where(eq(driverApplications.id, created.id));
    expect((await app.inject({ method: 'GET', url: '/pratinjau/pendaftar/' + created.id })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/driver/verifikasi/' + created.id, headers: { host: 'localhost:3000' } })).statusCode).toBe(302);
  });

  it('replays the same idempotency key without creating a second application', async () => {
    const body = application();
    const headers = idem();
    const first = await submit(body, headers);
    const second = await submit(body, headers);
    expect(second.statusCode).toBe(201);
    expect(second.json().data.id).toBe(first.json().data.id);
    expect(second.headers['idempotent-replayed']).toBe('true');
    const conflict = await submit(application({ full_name: 'Orang Lain' }), headers);
    expect(conflict.statusCode).toBe(409);
    expect(conflict.json().error.code).toBe('IDEMPOTENCY_CONFLICT');
    expect((await submit(application(), {})).json().error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
  });

  it('requires explicit consent before a public application is accepted', async () => {
    const withoutConsent = await submit(application({ consent: undefined }));
    expect(withoutConsent.statusCode).toBe(400);
    expect(withoutConsent.json().error.details.map((item: { field: string }) => item.field)).toContain('consent');
    const notChecked = await submit(application({ consent: false }));
    expect(notChecked.statusCode).toBe(400);
    const before = (await resources.db.select().from(driverApplications)).length;
    await submit(application({ consent: undefined }));
    expect((await resources.db.select().from(driverApplications)).length).toBe(before);
    const accepted = await submit(application());
    expect(accepted.statusCode).toBe(201);
    const [row] = await resources.db.select({ consentAcceptedAt: driverApplications.consentAcceptedAt }).from(driverApplications).where(eq(driverApplications.id, accepted.json().data.id));
    expect(row!.consentAcceptedAt).toBeInstanceOf(Date);
  });

  it('validates fields and image content before anything is stored', async () => {
    const bad = await submit(application({ nik: '123', sim_expires_on: '2020-01-01', bank_account_number: undefined }));
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.details.map((item: { field: string }) => item.field)).toEqual(expect.arrayContaining(['nik', 'sim_expires_on', 'bank_account_number']));
    const missingYear = await submit(application({ vehicle_year: undefined }));
    expect(missingYear.statusCode).toBe(400);
    expect(missingYear.json().error.details.map((item: { field: string }) => item.field)).toContain('vehicle_year');
    const missingExperience = await submit(application({ platform_experience: undefined }));
    expect(missingExperience.statusCode).toBe(400);
    expect(missingExperience.json().error.details.map((item: { field: string }) => item.field)).toContain('platform_experience');
    const missingPlatformName = await submit(application({ platform_experience: 'YES' }));
    expect(missingPlatformName.statusCode).toBe(400);
    expect(missingPlatformName.json().error.details.map((item: { field: string }) => item.field)).toContain('platform_name');
    const notImage = await submit(application({ selfie_photo: 'data:image/jpeg;base64,' + Buffer.from('this is definitely not a jpeg image file at all, just text bytes').toString('base64') }));
    expect(notImage.statusCode).toBe(400);
    expect(notImage.json().error.details[0].field).toBe('selfie_photo');
    const before = (await resources.db.select().from(fileAssets)).length;
    await submit(application({ nik: '1' }));
    expect((await resources.db.select().from(fileAssets)).length).toBe(before);
  });

  it('refuses a second pending application for the same number or NIK with one generic answer', async () => {
    const first = application();
    expect((await submit(first)).statusCode).toBe(201);
    const samePhone = await submit(application({ whatsapp_number: first.whatsapp_number }));
    const sameNik = await submit(application({ nik: first.nik }));
    for (const response of [samePhone, sameNik]) {
      expect(response.statusCode).toBe(409);
      expect(response.json().error.code).toBe('APPLICATION_NOT_ALLOWED');
    }
    expect(samePhone.json().error.message).toBe(sameNik.json().error.message);
  });

  it('refuses a blacklisted driver who registers again, by NIK or WhatsApp, with a clear message', async () => {
    const old = application();
    const [user] = await resources.db.insert(users).values({ userType: 'DRIVER', displayName: 'Driver Kabur Uji', whatsappNumber: old.whatsapp_number, status: 'ACTIVE' }).returning({ id: users.id });
    await resources.db.insert(drivers).values({ userId: user!.id, driverCode: 'BLK-' + old.nik.slice(-6), areaId, status: 'BLACKLISTED', verificationStatus: 'VERIFIED', bidStatus: 'OFF_BID', nik: old.nik });
    const before = (await resources.db.select().from(fileAssets)).length;
    for (const payload of [application({ nik: old.nik }), application({ whatsapp_number: old.whatsapp_number })]) {
      const response = await submit(payload);
      expect(response.statusCode).toBe(403);
      expect(response.json().error.code).toBe('DRIVER_BLACKLISTED');
      expect(response.json().error.message).toBe('Mohon maaf, Anda tidak bisa mendaftar sebagai driver Cak Ed Delivery.');
    }
    expect((await resources.db.select().from(fileAssets)).length).toBe(before);
  });

  it('limits application review to roles that hold the permission', async () => {
    expect((await app.inject('/api/v1/admin/driver-applications')).statusCode).toBe(401);
    expect((await app.inject({ url: '/api/v1/admin/driver-applications', headers: authHeader(finance.token) })).statusCode).toBe(403);
    expect((await app.inject({ url: '/api/v1/admin/driver-applications', headers: authHeader(stranger.token) })).statusCode).toBe(403);
    const list = await app.inject({ url: '/api/v1/admin/driver-applications?status=PENDING&limit=2', headers: authHeader(ops.token) });
    expect(list.statusCode).toBe(200);
    expect(list.json().data.length).toBeGreaterThan(0);
    expect(list.json().meta.page.limit).toBe(2);
  });

  it('shows the reviewer the full application with masked bank data and readable documents', async () => {
    const body = application({ platform_experience: 'YES', platform_name: 'GoFood' });
    const id = (await submit(body)).json().data.id as string;
    const detail = (await app.inject({ url: '/api/v1/admin/driver-applications/' + id, headers: authHeader(ops.token) })).json().data;
    expect(detail.nik).toBe(body.nik);
    expect(detail.bank_account_number).toBe('••••••7890');
    expect(detail.platform_experience).toBe('YES');
    expect(detail.platform_name).toBe('GoFood');
    expect(detail.documents.map((item: { type: string }) => item.type).sort()).toEqual(['KTP', 'SELFIE', 'SIM', 'STNK', 'VEHICLE_PHOTO']);
    const file = await app.inject({ url: '/api/v1/files/' + detail.documents[0].file_id, headers: authHeader(ops.token) });
    expect(file.statusCode).toBe(200);
    expect(file.headers['content-type']).toContain('image/');
    expect(file.headers['x-content-type-options']).toBe('nosniff');
    expect((await app.inject({ url: '/api/v1/files/' + detail.documents[0].file_id, headers: authHeader(stranger.token) })).statusCode).toBe(404);
    expect((await app.inject({ url: '/api/v1/files/' + detail.documents[0].file_id })).statusCode).toBe(401);
  });

  it('approval sets Nama Stay as username, a default password, and WhatsApps the credentials with change-password steps', async () => {
    const stay = 'stay' + Date.now().toString(36).slice(-6);
    const id = (await submit(application())).json().data.id as string;
    const approve = await app.inject({ method: 'POST', url: '/api/v1/admin/driver-applications/' + id + '/approve', headers: { ...authHeader(ops.token), ...idem() }, payload: { area_id: areaId, username: stay } });
    expect(approve.statusCode).toBe(200);
    const [driver] = await resources.db.select().from(drivers).where(eq(drivers.id, approve.json().data.driver_id));
    expect(driver!.username).toBe(stay);
    const [pw] = await resources.db.select().from(userPasswords).where(eq(userPasswords.userId, driver!.userId));
    expect(await verifySecret('cakeddelivery', pw!.passwordHash)).toBe(true);
    const [sent] = await resources.db.select().from(notificationOutbox).where(and(eq(notificationOutbox.entityId, id), eq(notificationOutbox.kind, 'DRIVER_APPROVED')));
    expect(sent!.body).toContain(stay);
    expect(sent!.body).toContain('cakeddelivery');
    expect(sent!.body).toContain('Kata Sandi');
    expect(sent!.body).toContain('WAJIB');

    // The new driver is forced to change the shared password: /auth/me flags it, a wrong current password is refused, a good change clears the flag.
    const token = await issueSession(resources.db, driver!.userId);
    expect((await app.inject({ url: '/api/v1/auth/me', headers: authHeader(token) })).json().data.must_change_password).toBe(true);
    const change = (current_password: string, new_password: string) => app.inject({ method: 'POST', url: '/api/v1/auth/password/first-change', headers: authHeader(token), payload: { current_password, new_password } });
    expect((await change('salahsalah1', 'Baru12345')).statusCode).toBe(401);
    expect((await change('cakeddelivery', 'cakeddelivery')).statusCode).toBe(400);
    expect((await change('cakeddelivery', 'Baru12345')).statusCode).toBe(200);
    expect((await app.inject({ url: '/api/v1/auth/me', headers: authHeader(token) })).json().data.must_change_password).toBe(false);
    expect((await change('Baru12345', 'Lain12345')).statusCode).toBe(409);

    const second = (await submit(application())).json().data.id as string;
    const clash = await app.inject({ method: 'POST', url: '/api/v1/admin/driver-applications/' + second + '/approve', headers: { ...authHeader(ops.token), ...idem() }, payload: { area_id: areaId, username: stay.toUpperCase() } });
    expect(clash.statusCode).toBe(409);
    expect(clash.json().error.code).toBe('USERNAME_TAKEN');
  });

  it('approves into a driver with a code, SELF role, documents and audit trail, exactly once', async () => {
    const body = application();
    const id = (await submit(body)).json().data.id as string;
    const approve = await app.inject({ method: 'POST', url: '/api/v1/admin/driver-applications/' + id + '/approve', headers: { ...authHeader(ops.token), ...idem() }, payload: { area_id: areaId, note: 'Dokumen lengkap' } });
    expect(approve.statusCode).toBe(200);
    const result = approve.json().data;
    expect(result.driver_code).toMatch(/^DRE-\d{4}-\d{4}$/);

    const [driver] = await resources.db.select().from(drivers).where(eq(drivers.id, result.driver_id));
    expect(driver!.bidStatus).toBe('OFF_BID');
    expect(driver!.verificationStatus).toBe('VERIFIED');
    const [user] = await resources.db.select().from(users).where(eq(users.id, driver!.userId));
    expect(user!.whatsappNumber).toBe(body.whatsapp_number);
    const grants = await resources.db.select().from(userRoles).where(eq(userRoles.userId, user!.id));
    expect(grants).toHaveLength(1);
    expect(grants[0]!.scopeType).toBe('SELF');
    expect(grants[0]!.scopeId).toBe(driver!.id);
    const [stored] = await resources.db.select().from(driverApplications).where(eq(driverApplications.id, id));
    expect(stored!.status).toBe('APPROVED');
    const logs = await resources.db.select().from(auditLogs).where(eq(auditLogs.entityId, id));
    expect(logs.map((row) => row.action)).toEqual(expect.arrayContaining(['driver_application.submitted', 'driver_application.approved']));

    const again = await app.inject({ method: 'POST', url: '/api/v1/admin/driver-applications/' + id + '/approve', headers: { ...authHeader(ops.token), ...idem() }, payload: { area_id: areaId } });
    expect(again.statusCode).toBe(422);
    expect(again.json().error.code).toBe('APPLICATION_INVALID_STATE');
  });

  it('counts only today\'s interviews in the dashboard queues (red dot on the HRD Interview tab)', async () => {
    const dashboard = async () => (await app.inject({ method: 'GET', url: '/api/v1/admin/dashboard?days=1', headers: authHeader(ops.token) })).json().data.queues.interviews_today as number;
    const before = await dashboard();
    const inviteAt = async (when: Date) => {
      const id = (await submit(application())).json().data.id as string;
      expect((await app.inject({ method: 'POST', url: '/api/v1/admin/driver-applications/' + id + '/interview', headers: { ...authHeader(ops.token), ...idem() }, payload: { scheduled_at: new Date(Date.now() + 20 * 3_600_000).toISOString(), location: 'Kantor Cak Ed' } })).statusCode).toBe(200);
      await resources.db.update(driverApplications).set({ interviewAt: when }).where(eq(driverApplications.id, id));
    };
    await inviteAt(new Date());
    expect(await dashboard()).toBe(before + 1);
    await inviteAt(new Date(Date.now() + 3 * 86_400_000));
    expect(await dashboard()).toBe(before + 1);
  });

  it('lets the invited applicant confirm attendance by personal link, notifies staff, reminds at H-1 and lets HRD mark Datang', async () => {
    const body = application();
    const id = (await submit(body)).json().data.id as string;
    const admin = (path: string, payload: unknown, token = ops.token) => app.inject({ method: 'POST', url: '/api/v1/admin/driver-applications/' + id + path, headers: { ...authHeader(token), ...idem() }, payload: payload as object });
    const when = new Date(Date.now() + 20 * 3_600_000).toISOString();
    expect((await admin('/interview', { scheduled_at: when, location: 'Kantor Cak Ed' })).statusCode).toBe(200);
    const [sent] = await resources.db.select().from(notificationOutbox).where(and(eq(notificationOutbox.entityId, id), eq(notificationOutbox.kind, 'DRIVER_INTERVIEW_INVITE')));
    const token = /\/interview\/([A-Za-z0-9_-]{43})/.exec(sent!.body)?.[1];
    expect(token).toBeTruthy();

    const view = await app.inject({ method: 'GET', url: '/api/v1/public/interviews/' + token });
    expect(view.statusCode).toBe(200);
    expect(view.json().data.response).toBeNull();
    expect((await app.inject({ method: 'GET', url: '/api/v1/public/interviews/' + 'x'.repeat(43) })).statusCode).toBe(404);
    const answer = (payload: object) => app.inject({ method: 'POST', url: '/api/v1/public/interviews/' + token + '/respond', payload });
    expect((await answer({ response: 'RESCHEDULE' })).statusCode).toBe(422);
    expect((await answer({ response: 'RESCHEDULE', note: 'Bisa lusa jam 13.00' })).statusCode).toBe(200);
    expect((await answer({ response: 'ATTENDING' })).statusCode).toBe(200);
    const [row] = await resources.db.select().from(driverApplications).where(eq(driverApplications.id, id));
    expect(row!.interviewResponse).toBe('ATTENDING');
    const notices = await resources.db.select().from(notificationOutbox).where(and(eq(notificationOutbox.entityId, id), eq(notificationOutbox.kind, 'ADMIN_INTERVIEW_RESPONSE')));
    expect(notices.length).toBeGreaterThan(0);

    // the Interview tab and detail expose the answer; HRD marks the real attendance
    const list = await app.inject({ method: 'GET', url: '/api/v1/admin/driver-applications?status=INTERVIEW&limit=100', headers: authHeader(ops.token) });
    expect(list.json().data.find((item: { id: string }) => item.id === id).interview_response).toBe('ATTENDING');
    expect((await admin('/attendance', { result: 'ARRIVED' }, stranger.token)).statusCode).toBe(403);
    expect((await admin('/attendance', { result: 'ARRIVED' })).statusCode).toBe(200);
    const detail = await app.inject({ method: 'GET', url: '/api/v1/admin/driver-applications/' + id, headers: authHeader(ops.token) });
    expect(detail.json().data.interview_attendance).toBe('ARRIVED');
    expect(detail.json().data.interview_invited_at).toBeTruthy();

    // an unanswered invitation gets exactly one reminder
    const other = application();
    const otherId = (await submit(other)).json().data.id as string;
    expect((await app.inject({ method: 'POST', url: '/api/v1/admin/driver-applications/' + otherId + '/interview', headers: { ...authHeader(ops.token), ...idem() }, payload: { scheduled_at: new Date(Date.now() + 20 * 3_600_000).toISOString(), location: 'Kantor Cak Ed' } })).statusCode).toBe(200);
    const noon = new Date(); noon.setUTCHours(5, 0, 0, 0); // 12.00 WIB
    await resources.db.update(driverApplications).set({ interviewInvitedAt: new Date(noon.getTime() - 4 * 3_600_000) }).where(eq(driverApplications.id, otherId));
    const { runInterviewReminders } = await import('../src/modules/drivers/interview.js');
    await resources.db.update(driverApplications).set({ interviewAt: new Date(noon.getTime() + 20 * 3_600_000) }).where(eq(driverApplications.id, otherId));
    expect(await runInterviewReminders(resources.db, noon)).toBeGreaterThanOrEqual(1);
    expect(await runInterviewReminders(resources.db, noon)).toBe(0);
    const reminders = await resources.db.select().from(notificationOutbox).where(and(eq(notificationOutbox.entityId, otherId), eq(notificationOutbox.kind, 'DRIVER_INTERVIEW_REMINDER')));
    expect(reminders).toHaveLength(1);
    expect(reminders[0]!.body).toContain('/interview/');
  });

  it('invites to interview with one click, then approves into TRAINING, works like Active, and is activated by Ops', async () => {
    const body = application();
    const id = (await submit(body)).json().data.id as string;
    const post = (path: string, payload: unknown, token = ops.token) => app.inject({ method: 'POST', url: '/api/v1/admin/driver-applications/' + id + path, headers: { ...authHeader(token), ...idem() }, payload: payload as object });
    const when = new Date(Date.now() + 2 * 86_400_000).toISOString();

    expect((await post('/interview', { scheduled_at: new Date(Date.now() - 86_400_000).toISOString(), location: 'Kantor Cak Ed' })).statusCode).toBe(422);
    expect((await post('/interview', { scheduled_at: when, location: 'Kantor Cak Ed' }, stranger.token)).statusCode).toBe(403);
    const invite = await post('/interview', { scheduled_at: when, location: 'Kantor Cak Ed' });
    expect(invite.statusCode).toBe(200);
    expect(invite.json().data.status).toBe('INTERVIEW');
    const [sent] = await resources.db.select().from(notificationOutbox).where(and(eq(notificationOutbox.entityId, id), eq(notificationOutbox.kind, 'DRIVER_INTERVIEW_INVITE')));
    expect(sent!.recipient).toBe(body.whatsapp_number);
    expect(sent!.body).toContain('Kantor Cak Ed');
    expect(sent!.body).not.toContain('{');

    // an applicant in INTERVIEW still blocks a duplicate application
    expect((await submit(application({ whatsapp_number: body.whatsapp_number }))).statusCode).toBe(409);

    const approve = await post('/approve', { area_id: areaId, initial_status: 'TRAINING' });
    expect(approve.statusCode).toBe(200);
    const driverId = approve.json().data.driver_id as string;
    const [driver] = await resources.db.select().from(drivers).where(eq(drivers.id, driverId));
    expect(driver!.status).toBe('TRAINING');

    // a training driver can log in and works like an Active one: ON BID is not refused for their status
    const token = await issueSession(resources.db, driver!.userId);
    expect((await app.inject({ url: '/api/v1/driver/profile', headers: authHeader(token) })).statusCode).toBe(200);
    const bid = await app.inject({ method: 'POST', url: '/api/v1/driver/status', headers: { ...authHeader(token), ...idem() }, payload: { bid_status: 'ON_BID', latitude: -7.12, longitude: 112.415 } });
    expect(bid.json().error?.code).not.toBe('DRIVER_NOT_ACTIVE');

    const activate = await app.inject({ method: 'PATCH', url: '/api/v1/admin/drivers/' + driverId, headers: { ...authHeader(ops.token), ...idem() }, payload: { status: 'ACTIVE', reason: 'Training selesai' } });
    expect(activate.statusCode).toBe(200);
    expect(activate.json().data.status).toBe('ACTIVE');
  });

  it('lets Ops set a unique Nama Stay that shows in the list, search and stay queue', async () => {
    const { createDriver } = await import('./helpers.js');
    const first = await createDriver(resources.db, areaId);
    const second = await createDriver(resources.db, areaId);
    const nama = 'Stay' + Math.random().toString(36).slice(2, 10);
    const patch = (driverId: string, payload: object) => app.inject({ method: 'PATCH', url: '/api/v1/admin/drivers/' + driverId, headers: { ...authHeader(ops.token), ...idem() }, payload });
    expect((await patch(first.driverId, { username: 'a b', reason: 'Nama Stay' })).statusCode).toBe(400);
    const ok = await patch(first.driverId, { username: nama, reason: 'Nama Stay' });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().data.username).toBe(nama);
    const clash = await patch(second.driverId, { username: nama.toUpperCase(), reason: 'Nama Stay' });
    expect(clash.statusCode).toBe(409);
    expect(clash.json().error.code).toBe('USERNAME_TAKEN');

    const list = await app.inject({ url: '/api/v1/admin/drivers?q=' + nama, headers: authHeader(ops.token) });
    expect(list.json().data.map((row: { username: string }) => row.username)).toEqual([nama]);
    const cleared = await patch(first.driverId, { username: null, reason: 'Hapus Nama Stay' });
    expect(cleared.json().data.username).toBeNull();
  });

  it('rejects with a mandatory note and blocks a second decision', async () => {
    const id = (await submit(application())).json().data.id as string;
    const noNote = await app.inject({ method: 'POST', url: '/api/v1/admin/driver-applications/' + id + '/reject', headers: { ...authHeader(ops.token), ...idem() }, payload: {} });
    expect(noNote.statusCode).toBe(400);
    const reject = await app.inject({ method: 'POST', url: '/api/v1/admin/driver-applications/' + id + '/reject', headers: { ...authHeader(ops.token), ...idem() }, payload: { note: 'Foto SIM buram' } });
    expect(reject.statusCode).toBe(200);
    expect(reject.json().data.status).toBe('REJECTED');
    const approve = await app.inject({ method: 'POST', url: '/api/v1/admin/driver-applications/' + id + '/approve', headers: { ...authHeader(ops.token), ...idem() }, payload: { area_id: areaId } });
    expect(approve.statusCode).toBe(422);
  });

  it('lets an approved driver read only their own profile and documents', async () => {
    const mine = application();
    const other = application();
    const ids: string[] = [];
    for (const item of [mine, other]) {
      const id = (await submit(item)).json().data.id as string;
      const approved = await app.inject({ method: 'POST', url: '/api/v1/admin/driver-applications/' + id + '/approve', headers: { ...authHeader(ops.token), ...idem() }, payload: { area_id: areaId } });
      ids.push(approved.json().data.driver_id);
    }
    const [mineDriver] = await resources.db.select().from(drivers).where(eq(drivers.id, ids[0]!));
    const [otherDriver] = await resources.db.select().from(drivers).where(eq(drivers.id, ids[1]!));
    const token = await issueSession(resources.db, mineDriver!.userId);

    const profile = await app.inject({ url: '/api/v1/driver/profile', headers: authHeader(token) });
    expect(profile.statusCode).toBe(200);
    const data = profile.json().data;
    expect(data.full_name).toBe('Budi Santoso');
    expect(data.bank_account_masked).toBe('••••••7890');
    expect(profile.body).not.toContain(mine.bank_account_number);
    expect(data.vehicles[0].plate_number).toBe('S 1234 AB');
    expect(data.documents).toHaveLength(5);

    const ownFile = await app.inject({ url: '/api/v1/files/' + data.documents[0].file_id, headers: authHeader(token) });
    expect(ownFile.statusCode).toBe(200);
    const otherProfile = await createDriverProfile(otherDriver!.id);
    expect((await app.inject({ url: '/api/v1/files/' + otherProfile.documents[0].file_id, headers: authHeader(token) })).statusCode).toBe(404);
    expect((await app.inject({ url: '/api/v1/admin/drivers', headers: authHeader(token) })).statusCode).toBe(403);
    expect((await app.inject({ url: '/api/v1/driver/profile', headers: authHeader(stranger.token) })).statusCode).toBe(403);
  });

  async function createDriverProfile(driverId: string) {
    return (await app.inject({ url: '/api/v1/admin/drivers/' + driverId, headers: authHeader(ops.token) })).json().data;
  }

  it('lists the directory with search and cursor pages for admin roles', async () => {
    const list = await app.inject({ url: '/api/v1/admin/drivers?limit=1', headers: authHeader(finance.token) });
    expect(list.statusCode).toBe(200);
    expect(list.json().meta.page.has_more).toBe(true);
    const next = await app.inject({ url: '/api/v1/admin/drivers?limit=1&cursor=' + encodeURIComponent(list.json().meta.page.next_cursor), headers: authHeader(finance.token) });
    expect(next.json().data[0].id).not.toBe(list.json().data[0].id);
    expect((await app.inject({ url: '/api/v1/admin/drivers?q=Budi', headers: authHeader(ops.token) })).json().data.length).toBeGreaterThan(0);
    expect((await app.inject({ url: '/api/v1/admin/drivers?cursor=garbage', headers: authHeader(ops.token) })).statusCode).toBe(400);
    const counts = list.json().meta.page.counts as Record<string, number>;
    expect(counts.ALL).toBe(counts.ACTIVE! + counts.TRAINING! + counts.INACTIVE! + counts.SUSPENDED! + counts.BLACKLISTED!);
    const active = await app.inject({ url: '/api/v1/admin/drivers?limit=100&status=ACTIVE', headers: authHeader(ops.token) });
    expect(active.json().meta.page.total).toBe(counts.ACTIVE);
    expect(active.json().data.every((row: { status: string }) => row.status === 'ACTIVE')).toBe(true);
  });
  it('connects a resigned (imported, loginless) driver to an account when reactivated', async () => {
    const wa = uniquePhone();
    const [user] = await resources.db.insert(users).values({ userType: 'DRIVER', displayName: 'Driver Resign Uji', whatsappNumber: wa, status: 'INACTIVE' }).returning({ id: users.id });
    const [made] = await resources.db.insert(drivers).values({ userId: user!.id, driverCode: 'RSG-' + wa.slice(-6), username: null, areaId, status: 'INACTIVE', verificationStatus: 'VERIFIED', bidStatus: 'OFF_BID', balanceAmount: 0 }).returning({ id: drivers.id });
    const patch = (payload: object) => app.inject({ method: 'PATCH', url: '/api/v1/admin/drivers/' + made!.id, headers: { ...authHeader(ops.token), ...idem() }, payload });
    const noStay = await patch({ status: 'ACTIVE', reason: 'Kembali bekerja' });
    expect(noStay.statusCode).toBe(422);
    expect(noStay.json().error.code).toBe('USERNAME_REQUIRED');
    const stay = 'resign' + wa.slice(-6);
    const ok = await patch({ status: 'ACTIVE', username: stay, reason: 'Kembali bekerja' });
    expect(ok.statusCode).toBe(200);
    const [pw] = await resources.db.select().from(userPasswords).where(eq(userPasswords.userId, user!.id));
    expect(pw?.mustChange).toBe(true);
    expect(await verifySecret('cakeddelivery', pw!.passwordHash)).toBe(true);
    const roleRows = await resources.db.select().from(userRoles).where(eq(userRoles.userId, user!.id));
    expect(roleRows).toHaveLength(1);
    const [row] = await resources.db.select({ status: users.status }).from(users).where(eq(users.id, user!.id));
    expect(row?.status).toBe('ACTIVE');
    // a second status change must not duplicate the role
    await patch({ status: 'INACTIVE', reason: 'Berhenti lagi' });
    await patch({ status: 'ACTIVE', reason: 'Kembali lagi' });
    expect(await resources.db.select().from(userRoles).where(eq(userRoles.userId, user!.id))).toHaveLength(1);
  });
  it('does not reactivate a driver whose saldo is still minus (arrears must be paid first)', async () => {
    const wa = uniquePhone();
    const [user] = await resources.db.insert(users).values({ userType: 'DRIVER', displayName: 'Driver Tunggakan Uji', whatsappNumber: wa, status: 'INACTIVE' }).returning({ id: users.id });
    const [made] = await resources.db.insert(drivers).values({ userId: user!.id, driverCode: 'TGK-' + wa.slice(-6), username: 'tunggakan' + wa.slice(-6), areaId, status: 'INACTIVE', verificationStatus: 'VERIFIED', bidStatus: 'OFF_BID', balanceAmount: -5000 }).returning({ id: drivers.id });
    const patch = (payload: object) => app.inject({ method: 'PATCH', url: '/api/v1/admin/drivers/' + made!.id, headers: { ...authHeader(ops.token), ...idem() }, payload });
    const blocked = await patch({ status: 'ACTIVE', reason: 'Kembali bekerja' });
    expect(blocked.statusCode).toBe(422);
    expect(blocked.json().error.code).toBe('DRIVER_HAS_ARREARS');
    await resources.db.update(drivers).set({ balanceAmount: 0 }).where(eq(drivers.id, made!.id));
    expect((await patch({ status: 'ACTIVE', reason: 'Kembali bekerja' })).statusCode).toBe(200);
    await resources.db.update(drivers).set({ status: 'BLACKLISTED' }).where(eq(drivers.id, made!.id));
    const black = await patch({ status: 'ACTIVE', reason: 'Coba aktifkan blacklist' });
    expect(black.statusCode).toBe(422);
    expect(black.json().error.code).toBe('DRIVER_BLACKLISTED');
  });
});

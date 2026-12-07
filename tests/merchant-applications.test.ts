import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq, isNull } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { areas, merchantBranches, merchantCategories, merchants, roles, userRoles, users } from '../src/db/schema.js';
import { authHeader, createActor, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig, tinyJpeg, tinyPng, uniqueNik, uniquePhone } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe.skipIf(!databaseUrl)('Merchant registration and registration identity rules (PostgreSQL integration)', () => {
  const resources = createDatabase(databaseUrl!);
  const storageDir = join(tmpdir(), 'cak-ed-merchant-app-' + randomUUID());
  const google = { clientId: 'test-client-id', clientSecret: 'test-client-secret', redirectUri: 'http://localhost:3096/api/v1/auth/google/callback' };
  let googleUserinfo = { sub: 'sub-default', email: 'default@example.com', email_verified: true };
  const fetcher: typeof fetch = async (input) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith('https://oauth2.googleapis.com/token')) return new Response(JSON.stringify({ access_token: 'test-access-token' }), { status: 200 });
    if (url.startsWith('https://openidconnect.googleapis.com/v1/userinfo')) return new Response(JSON.stringify(googleUserinfo), { status: 200 });
    throw new Error('unexpected fetch in test: ' + url);
  };
  let app: Awaited<ReturnType<typeof buildApp>>;
  let areaId: string;
  let categoryId = '';
  let ops: { userId: string; token: string };
  let ip = 0;

  const tag = () => randomUUID().slice(0, 8);
  const merchantBody = (overrides: Record<string, unknown> = {}) => ({
    owner_name: 'Ibu Sari', whatsapp_number: uniquePhone(), email: 'sari-' + randomUUID() + '@example.com', outlet_name: 'Warung Sari ' + tag(), merchant_type: 'FOOD',
    address_text: 'Jl. Pahlawan No. 5, Lamongan', region_name: 'Lamongan Kota', consent: true, no_markup_pledge: true,
    category_id: categoryId, logo: tinyJpeg(41), front_photo: tinyJpeg(42), ...overrides,
  });
  const submitMerchant = (body: unknown, headers: Record<string, string> = idem()) =>
    app.inject({ method: 'POST', url: '/api/v1/public/merchant-applications', remoteAddress: '10.40.30.' + (++ip), headers: { 'content-type': 'application/json', ...headers }, payload: JSON.stringify(body) });
  const driverBody = (overrides: Record<string, unknown> = {}) => ({
    whatsapp_number: uniquePhone(), full_name: 'Budi Santoso', email: 'budi-' + randomUUID() + '@example.com', nik: uniqueNik(), gender: 'L', birth_date: '1995-04-12',
    address_text: 'Jl. Merdeka No. 10, Lamongan', region_name: 'Lamongan Kota', vehicle_brand_model: 'Honda Vario 125', plate_number: 'S 1234 AB', vehicle_year: 2021,
    sim_expires_on: '2031-01-01', stnk_expires_on: '2030-06-30', selfie_photo: tinyJpeg(1), sim_photo: tinyJpeg(2), stnk_photo: tinyJpeg(3), vehicle_photo: tinyPng(), ktp_photo: tinyJpeg(4), platform_experience: 'NO', consent: true, ...overrides,
  });
  const submitDriver = (body: unknown) => app.inject({ method: 'POST', url: '/api/v1/public/driver-applications', remoteAddress: '10.41.30.' + (++ip), headers: { 'content-type': 'application/json', ...idem() }, payload: JSON.stringify(body) });
  const approve = (id: string, token: string, extra: Record<string, unknown> = {}) => app.inject({ method: 'POST', url: `/api/v1/admin/merchant-applications/${id}/approve`, headers: { ...authHeader(token), ...idem() }, payload: { area_id: areaId, region_name: 'Tumenggungan', tariff_type: 'LAMKOT', ...extra } });

  beforeAll(async () => {
    ({ areaId } = await prepareDatabase(resources.db));
    const [category] = await resources.db.select({ id: merchantCategories.id }).from(merchantCategories).where(eq(merchantCategories.merchantType, 'FOOD')).limit(1);
    categoryId = category!.id;
    app = await buildApp({ ...testConfig(databaseUrl!, storageDir, 3096), google }, { googleFetcher: fetcher });
    ops = await createActor(resources.db, 'OPS_ADMIN', 'Ops pendaftaran merchant');
  });
  afterAll(async () => { await app?.close(); await resources.client.end(); rmSync(storageDir, { recursive: true, force: true }); });

  it('accepts a public application and keeps the list behind the catalog permission', async () => {
    const body = merchantBody();
    const created = await submitMerchant(body);
    expect(created.statusCode).toBe(201);
    expect(created.json().data.status).toBe('PENDING');
    expect(JSON.stringify(created.json())).not.toContain(body.email);

    expect((await app.inject('/api/v1/admin/merchant-applications')).statusCode).toBe(401);
    const finance = await createActor(resources.db, 'FINANCE_ADMIN', 'Finance');
    expect((await app.inject({ url: '/api/v1/admin/merchant-applications', headers: authHeader(finance.token) })).statusCode).toBe(403);
    const list = await app.inject({ url: '/api/v1/admin/merchant-applications?status=PENDING', headers: authHeader(ops.token) });
    expect(list.statusCode).toBe(200);
    expect(list.json().data.some((row: { outlet_name: string }) => row.outlet_name === body.outlet_name)).toBe(true);
  });

  it('requires the no-markup pledge, and a PPN proof when the outlet has PPN', async () => {
    const noPledge = await submitMerchant(merchantBody({ no_markup_pledge: undefined }));
    expect(noPledge.statusCode).toBe(400);
    const vatNoProof = await submitMerchant(merchantBody({ vat_registered: true }));
    expect(vatNoProof.statusCode).toBe(400);
    const withProof = merchantBody({ vat_registered: true, vat_proof: tinyJpeg(43) });
    expect((await submitMerchant(withProof)).statusCode).toBe(201);
    const list = await app.inject({ url: '/api/v1/admin/merchant-applications?status=PENDING', headers: authHeader(ops.token) });
    const row = list.json().data.find((item: { outlet_name: string }) => item.outlet_name === withProof.outlet_name);
    expect(row.vat_registered).toBe(true);
    expect(row.no_markup_accepted_at).toBeTruthy();
    const proof = await app.inject({ url: '/api/v1/files/' + row.vat_proof_file_id, headers: authHeader(ops.token) });
    expect(proof.statusCode).toBe(200);
    const finance = await createActor(resources.db, 'FINANCE_ADMIN', 'Finance PPN');
    expect((await app.inject({ url: '/api/v1/files/' + row.vat_proof_file_id, headers: authHeader(finance.token) })).statusCode).toBe(404);
  });

  it('serves one landing link per Area and remembers the Area on the application', async () => {
    const code = 'T' + tag().slice(0, 2).toUpperCase().replace(/[^A-Z]/g, 'X');
    await resources.db.insert(areas).values({ code, name: 'Kota Uji ' + code });
    for (const kind of ['driver', 'merchant']) {
      const page = await app.inject({ url: '/gabung/' + kind + '/' + code.toLowerCase() });
      expect(page.statusCode).toBe(200);
      expect(page.body).toContain('href="/daftar/' + kind + '?area=' + code + '"');
      expect(page.body).toContain('Kota Uji ' + code);
      expect(page.body).not.toContain('Lamongan Kota');
      expect(page.body).not.toContain('{{AREA}}');
      const plain = await app.inject({ url: '/gabung/' + kind });
      expect(plain.statusCode).toBe(302);
      expect(plain.headers.location).toMatch(new RegExp('^/gabung/' + kind + '/[A-Za-z0-9_-]+$'));
    }
    expect((await app.inject({ url: '/gabung/driver/ZZZZ' })).statusCode).toBe(404);
    expect((await app.inject({ url: '/gabung/lain' })).statusCode).toBe(400);
    const body = merchantBody({ area_code: code.toLowerCase() });
    expect((await submitMerchant(body)).statusCode).toBe(201);
    const list = await app.inject({ url: '/api/v1/admin/merchant-applications?status=PENDING', headers: authHeader(ops.token) });
    expect(list.json().data.find((row: { outlet_name: string }) => row.outlet_name === body.outlet_name).registration_area_code).toBe(code);
  });

  it('refuses a WhatsApp number or email already used by a Driver, and lets a Driver register with different data', async () => {
    const driver = await createDriver(resources.db, areaId);
    const [driverUser] = await resources.db.select().from(users).where(eq(users.id, driver.userId));
    const email = 'driver-' + randomUUID() + '@example.com';
    await resources.db.update(users).set({ email }).where(eq(users.id, driver.userId));

    const sameWhatsapp = await submitMerchant(merchantBody({ whatsapp_number: driverUser!.whatsappNumber }));
    expect(sameWhatsapp.statusCode).toBe(409);
    expect(sameWhatsapp.json().error.code).toBe('APPLICATION_NOT_ALLOWED');
    const sameEmail = await submitMerchant(merchantBody({ email: email.toUpperCase() }));
    expect(sameEmail.statusCode).toBe(409);
    expect(sameEmail.json().error.code).toBe('APPLICATION_NOT_ALLOWED');
    const different = await submitMerchant(merchantBody());
    expect(different.statusCode).toBe(201);
  });

  it('refuses a WhatsApp number or email that a pending driver application already holds', async () => {
    const phone = uniquePhone();
    const email = 'pending-driver-' + randomUUID() + '@example.com';
    expect((await submitDriver(driverBody({ whatsapp_number: phone, email }))).statusCode).toBe(201);
    expect((await submitMerchant(merchantBody({ whatsapp_number: phone }))).statusCode).toBe(409);
    expect((await submitMerchant(merchantBody({ email }))).statusCode).toBe(409);
  });

  it('requires a different outlet name for every registration, ignoring case and spacing', async () => {
    const outlet = 'Kedai Unik ' + tag();
    expect((await submitMerchant(merchantBody({ outlet_name: outlet }))).statusCode).toBe(201);
    const again = await submitMerchant(merchantBody({ outlet_name: '  ' + outlet.toUpperCase().replace(' ', '   ') + ' ' }));
    expect(again.statusCode).toBe(409);
    expect(again.json().error.code).toBe('OUTLET_NAME_TAKEN');
    // Same person, another outlet: allowed with new contact data (one login is one Merchant).
    expect((await submitMerchant(merchantBody({ outlet_name: 'Kedai Lain ' + tag() }))).statusCode).toBe(201);
    const sameIdentity = await submitMerchant(merchantBody({ whatsapp_number: (await resources.db.select().from(users).limit(1))[0]!.whatsappNumber }));
    expect(sameIdentity.statusCode).toBe(409);
  });

  it('approves into a user, a MERCHANT role and a verified profile that can sign in with Google, then blocks the outlet name', async () => {
    const body = merchantBody();
    const created = await submitMerchant(body);
    const id = created.json().data.id as string;
    const withoutRegion = await app.inject({ method: 'POST', url: `/api/v1/admin/merchant-applications/${id}/approve`, headers: { ...authHeader(ops.token), ...idem() }, payload: { area_id: areaId } });
    expect(withoutRegion.statusCode).toBeGreaterThanOrEqual(400); // region and tariff are required to verify a merchant
    expect((await approve(id, ops.token)).statusCode).toBe(200);
    expect((await approve(id, ops.token)).statusCode).toBe(422); // already processed

    const [user] = await resources.db.select().from(users).where(and(eq(users.email, body.email), isNull(users.deletedAt)));
    expect(user?.userType).toBe('MERCHANT');
    const [merchant] = await resources.db.select().from(merchants).where(eq(merchants.ownerId, user!.id));
    expect(merchant?.name).toBe(body.outlet_name);
    expect(merchant?.verificationStatus).toBe('VERIFIED');
    const [branch] = await resources.db.select().from(merchantBranches).where(eq(merchantBranches.merchantId, merchant!.id));
    expect(branch?.regionName).toBe('Tumenggungan');
    expect(branch?.tariffType).toBe('LAMKOT');
    const [role] = await resources.db.select().from(roles).where(eq(roles.code, 'MERCHANT'));
    const [assignment] = await resources.db.select().from(userRoles).where(and(eq(userRoles.userId, user!.id), eq(userRoles.roleId, role!.id)));
    expect(assignment?.scopeType).toBe('SELF');

    googleUserinfo = { sub: 'sub-' + randomUUID(), email: body.email, email_verified: true };
    const start = await app.inject({ url: '/api/v1/auth/google/login/start', remoteAddress: '10.42.0.1' });
    const state = new URL(start.headers.location as string).searchParams.get('state')!;
    const login = await app.inject({ url: '/api/v1/auth/google/callback?' + new URLSearchParams({ code: 'code', state }).toString(), remoteAddress: '10.42.0.1' });
    expect(login.headers.location).toBe('/');
    expect(login.headers['set-cookie']).toBeDefined();

    const taken = await submitMerchant(merchantBody({ outlet_name: body.outlet_name }));
    expect(taken.json().error.code).toBe('OUTLET_NAME_TAKEN');
  });

  it('rejects with a reason, and a rejected applicant may register again', async () => {
    const body = merchantBody();
    const id = (await submitMerchant(body)).json().data.id as string;
    const bad = await app.inject({ method: 'POST', url: `/api/v1/admin/merchant-applications/${id}/reject`, headers: { ...authHeader(ops.token), ...idem() }, payload: { note: 'x' } });
    expect(bad.statusCode).toBe(400);
    const rejected = await app.inject({ method: 'POST', url: `/api/v1/admin/merchant-applications/${id}/reject`, headers: { ...authHeader(ops.token), ...idem() }, payload: { note: 'Alamat tidak jelas' } });
    expect(rejected.statusCode).toBe(200);
    expect((await submitMerchant(body)).statusCode).toBe(201);
  });

  it('refuses approval when the identity was taken after submission', async () => {
    const body = merchantBody();
    const id = (await submitMerchant(body)).json().data.id as string;
    await resources.db.insert(users).values({ userType: 'CUSTOMER', displayName: 'Serobot', whatsappNumber: body.whatsapp_number });
    const res = await approve(id, ops.token);
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('IDENTITY_TAKEN');
  });

  it('allows a NIK only once for Drivers: blocked while pending and once a Driver exists, open again after a rejection', async () => {
    const nik = uniqueNik();
    const first = await submitDriver(driverBody({ nik }));
    expect(first.statusCode).toBe(201);
    expect((await submitDriver(driverBody({ nik }))).statusCode).toBe(409); // pending

    const applicationId = first.json().data.id as string;
    const rejected = await app.inject({ method: 'POST', url: `/api/v1/admin/driver-applications/${applicationId}/reject`, headers: { ...authHeader(ops.token), ...idem() }, payload: { note: 'Foto kurang jelas' } });
    expect(rejected.statusCode).toBe(200);
    const retry = await submitDriver(driverBody({ nik }));
    expect(retry.statusCode).toBe(201);

    const approved = await app.inject({ method: 'POST', url: `/api/v1/admin/driver-applications/${retry.json().data.id}/approve`, headers: { ...authHeader(ops.token), ...idem() }, payload: { area_id: areaId } });
    expect(approved.statusCode).toBe(200);
    expect((await submitDriver(driverBody({ nik }))).statusCode).toBe(409); // now a Driver
  });
});

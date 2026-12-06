import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { merchantCategories, merchants, merchantApplications } from '../src/db/schema.js';
import { authHeader, createActor, idem, prepareDatabase, requireTestDatabase, testConfig, tinyJpeg, uniquePhone } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe.skipIf(!databaseUrl)('Merchant registration: category, logo, front photo, pin (Owner, 5 Okt 2026)', () => {
  const storageDir = join(tmpdir(), 'cak-ed-merchant-photo-' + randomUUID());
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let ops: { token: string };
  let areaId = '';
  let foodCategory = '';
  let approvedMerchantId = '';
  let shopCategory = '';
  let ip = 0;

  const tag = () => randomUUID().slice(0, 8);
  const body = (overrides: Record<string, unknown> = {}) => ({
    owner_name: 'Ibu Dina', whatsapp_number: uniquePhone(), email: 'dina-' + randomUUID() + '@example.com', outlet_name: 'Warung Dina ' + tag(), merchant_type: 'FOOD',
    address_text: 'Jl. Kenanga No. 2, Lamongan', region_name: 'Lamongan Kota', consent: true, no_markup_pledge: true,
    category_id: foodCategory, logo: tinyJpeg(51), front_photo: tinyJpeg(52), ...overrides,
  });
  const submit = (payload: unknown) => app.inject({ method: 'POST', url: '/api/v1/public/merchant-applications', remoteAddress: '10.44.10.' + (++ip), headers: { 'content-type': 'application/json', ...idem() }, payload: JSON.stringify(payload) });

  beforeAll(async () => {
    ({ areaId } = await prepareDatabase(resources.db));
    const [food] = await resources.db.select({ id: merchantCategories.id }).from(merchantCategories).where(and(eq(merchantCategories.merchantType, 'FOOD'), eq(merchantCategories.name, 'Minuman'))).limit(1);
    const [shop] = await resources.db.select({ id: merchantCategories.id }).from(merchantCategories).where(and(eq(merchantCategories.merchantType, 'SHOP'), eq(merchantCategories.name, 'Sembako'))).limit(1);
    foodCategory = food!.id; shopCategory = shop!.id;
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3097));
    ops = await createActor(resources.db, 'OPS_ADMIN', 'Ops kategori merchant');
  });
  afterAll(async () => {
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('refuses a category that belongs to the other business type, and a missing logo or front photo', async () => {
    expect((await submit(body({ category_id: shopCategory }))).json().error.code).toBe('CATEGORY_INVALID');
    expect((await submit(body({ logo: undefined }))).statusCode).toBe(400);
    expect((await submit(body({ front_photo: undefined }))).statusCode).toBe(400);
  });

  it('refuses a pin with only one coordinate', async () => {
    expect((await submit(body({ latitude: -7.1 }))).statusCode).toBe(400);
  });

  it('keeps the category, photos, and pin on the application, and copies them to the merchant on approval', async () => {
    const created = await submit(body({ latitude: -7.119412, longitude: 112.409121 }));
    expect(created.statusCode).toBe(201);
    const applicationId = created.json().data.id as string;
    const [application] = await resources.db.select().from(merchantApplications).where(eq(merchantApplications.id, applicationId));
    expect(application).toMatchObject({ categoryId: foodCategory });
    expect(application!.logoAssetId).toBeTruthy();
    expect(Number(application!.latitude)).toBeCloseTo(-7.119412, 5);

    const approved = await app.inject({ method: 'POST', url: '/api/v1/admin/merchant-applications/' + applicationId + '/approve', headers: { ...authHeader(ops.token), 'content-type': 'application/json', ...idem() }, payload: JSON.stringify({ area_id: areaId, region_name: 'Tumenggungan', tariff_type: 'LAMKOT', note: 'Disetujui' }) });
    expect(approved.statusCode).toBe(200);
    const [approvedApplication] = await resources.db.select().from(merchantApplications).where(eq(merchantApplications.id, applicationId));
    const [merchant] = await resources.db.select().from(merchants).where(eq(merchants.id, approvedApplication!.merchantId!));
    expect(merchant).toMatchObject({ categoryId: foodCategory, logoAssetId: application!.logoAssetId, frontPhotoAssetId: application!.frontPhotoAssetId });
    expect(Number(merchant!.longitude)).toBeCloseTo(112.409121, 5);
    approvedMerchantId = merchant!.id;
  });

  it('serves a merchant photo only when it is public and the merchant is active', async () => {
    const logo = await app.inject({ method: 'GET', url: '/api/v1/public/merchants/' + approvedMerchantId + '/photos/logo' });
    expect(logo.statusCode).toBe(200);
    expect(logo.headers['content-type']).toContain('image/jpeg');
    expect((await app.inject({ method: 'GET', url: '/api/v1/public/merchants/' + randomUUID() + '/photos/logo' })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/api/v1/public/merchants/' + approvedMerchantId + '/photos/other' })).statusCode).toBe(400);
  });

  it('lists only the active categories of the chosen type, and Owner-side edits take effect', async () => {
    const food = await app.inject({ method: 'GET', url: '/api/v1/public/merchant-categories?merchant_type=FOOD' });
    expect(food.json().data.map((row: { name: string }) => row.name)).toContain('Makanan Berat');
    const created = await app.inject({ method: 'POST', url: '/api/v1/admin/merchant-categories', headers: { ...authHeader(ops.token), 'content-type': 'application/json', ...idem() }, payload: JSON.stringify({ merchant_type: 'FOOD', name: 'Uji Kategori ' + tag() }) });
    expect(created.statusCode).toBe(200);
    const id = created.json().data.id as string;
    const off = await app.inject({ method: 'PATCH', url: '/api/v1/admin/merchant-categories/' + id, headers: { ...authHeader(ops.token), 'content-type': 'application/json' }, payload: JSON.stringify({ status: 'INACTIVE' }) });
    expect(off.statusCode).toBe(200);
    const after = await app.inject({ method: 'GET', url: '/api/v1/public/merchant-categories?merchant_type=FOOD' });
    expect(after.json().data.map((row: { id: string }) => row.id)).not.toContain(id);
    const removed = await app.inject({ method: 'DELETE', url: '/api/v1/admin/merchant-categories/' + id, headers: authHeader(ops.token) });
    expect(removed.statusCode).toBe(200);
  });
});

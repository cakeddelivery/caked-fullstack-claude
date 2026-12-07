import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { merchantCategories, outlets, setupCharges } from '../src/db/schema.js';
import { regionKey } from '../src/modules/master/region.js';
import { openNow } from '../src/shared/hours.js';
import { authHeader, createActor, createArea, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig, tinyJpeg, uniquePhone } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe('Jam operasional WIB', () => {
  it('reads open and closed in Jakarta time, including overnight and 24:00', () => {
    const at = (hhmm: string) => new Date('2026-10-21T' + hhmm + ':00+07:00');
    expect(openNow('08:00', '22:00', at('09:30'))).toBe(true);
    expect(openNow('08:00', '22:00', at('22:00'))).toBe(false);
    expect(openNow('18:00', '02:00', at('01:00'))).toBe(true);
    expect(openNow('00:00', '24:00', at('23:59'))).toBe(true);
    expect(openNow(null, null)).toBeNull();
  });
});

describe.skipIf(!databaseUrl)('Menu Merchant: outlet list, hours, and the claim foundation (Owner, 21 Okt 2026)', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-merchant-outlets-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let areaId = '';
  let categoryId = '';
  let ops: { userId: string; token: string };
  let collector: { userId: string; driverId: string; token: string };
  const tag = randomUUID().slice(0, 6);
  let ip = 0;

  const call = (method: 'GET' | 'POST' | 'PUT' | 'PATCH', url: string, token: string, payload?: unknown) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...authHeader(token), ...(payload === undefined ? {} : { 'content-type': 'application/json' }), ...(method === 'POST' ? idem() : {}) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
  const publicGet = (url: string) => app.inject({ method: 'GET', url: '/api/v1' + url, remoteAddress: '10.50.30.' + (++ip) });
  const collect = async (name: string, extra: Record<string, unknown> = {}) => {
    const sent = await call('POST', '/driver/collector/outlets', collector.token, {
      name, service_family: 'FOOD', address: 'Jl. Sunan Giri 5, Lamongan', region_name: 'Lamongan Kota', latitude: -7.12, longitude: 112.41, open_time: '08:00', close_time: '22:00', front_photo: tinyJpeg(1), ...extra,
    });
    expect(sent.statusCode).toBe(201);
    const id = sent.json().data.id as string;
    const approved = await call('POST', '/admin/outlet-submissions/' + id + '/review', ops.token, { decision: 'APPROVE' });
    expect(approved.statusCode).toBe(200);
    return approved.json().data.outlet_id as string;
  };
  const application = (outletName: string, extra: Record<string, unknown> = {}) => ({
    owner_name: 'Pak Budi', whatsapp_number: uniquePhone(), email: 'budi-' + randomUUID() + '@example.com', outlet_name: outletName, merchant_type: 'FOOD', address_text: 'Jl. Sunan Giri 5, Lamongan',
    region_name: 'Lamongan Kota', consent: true, no_markup_pledge: true, category_id: categoryId, logo: tinyJpeg(41), front_photo: tinyJpeg(42), ...extra,
  });
  const submitApplication = (body: unknown) => app.inject({ method: 'POST', url: '/api/v1/public/merchant-applications', remoteAddress: '10.51.30.' + (++ip), headers: { 'content-type': 'application/json', ...idem() }, payload: JSON.stringify(body) });

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    areaId = await createArea(resources.db, 'MRC');
    await resources.db.insert(setupCharges).values({ areaId, regionName: 'Lamongan Kota', regionKey: regionKey('Lamongan Kota'), tariffType: 'LAMKOT', amount: 10000 });
    const [category] = await resources.db.select({ id: merchantCategories.id }).from(merchantCategories).where(eq(merchantCategories.merchantType, 'FOOD')).limit(1);
    categoryId = category!.id;
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3095));
    ops = await createActor(resources.db, 'OPS_ADMIN', 'Ops Merchant');
    collector = await createDriver(resources.db, areaId);
    await call('PUT', '/admin/drivers/' + collector.driverId + '/collector', ops.token, { enabled: true, fee_amount: 500 });
  });
  afterAll(async () => {
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('takes hours and the owner number on the collect form, with both WhatsApp numbers optional', async () => {
    const name = 'Warung Hours ' + tag;
    const noHours = await call('POST', '/driver/collector/outlets', collector.token, { name, service_family: 'FOOD', address: 'Jl. Veteran 10, Lamongan', region_name: 'Lamongan Kota', latitude: -7.12, longitude: 112.41, front_photo: tinyJpeg(1) });
    expect(noHours.statusCode).toBe(400);
    const badHours = await call('POST', '/driver/collector/outlets', collector.token, { name, service_family: 'FOOD', address: 'Jl. Veteran 10, Lamongan', region_name: 'Lamongan Kota', latitude: -7.12, longitude: 112.41, open_time: '8:00', close_time: '25:00', front_photo: tinyJpeg(1) });
    expect(badHours.statusCode).toBe(400);
    const outletId = await collect(name, { open_time: '10:00', close_time: '24:00', owner_whatsapp: '0812-3456-7000' });
    const [row] = await resources.db.select().from(outlets).where(eq(outlets.id, outletId));
    expect(row).toMatchObject({ openTime: '10:00', closeTime: '24:00', ownerWhatsapp: '+628123456700 0'.replace(' ', ''), whatsappNumber: null });
    expect(row!.frontPhotoAssetId).not.toBeNull();
    const wrongOwner = await call('POST', '/driver/collector/outlets', collector.token, { name: name + ' 2', service_family: 'FOOD', address: 'Jl. Veteran 10, Lamongan', region_name: 'Lamongan Kota', latitude: -7.12, longitude: 112.41, open_time: '08:00', close_time: '17:00', owner_whatsapp: 'abcdefghij', front_photo: tinyJpeg(1) });
    expect(wrongOwner.statusCode).toBe(422);
  });

  it('lists outlets with claim-status categories, open or closed now, and edits hours from the Merchant menu', async () => {
    const outletId = await collect('Kopi Menu ' + tag);
    const list = await call('GET', '/admin/merchant-outlets?q=' + encodeURIComponent('Kopi Menu ' + tag), ops.token);
    expect(list.statusCode).toBe(200);
    const data = list.json().data as { counts: Record<string, number>; items: { id: string; claim_status: string; open_time: string; open_now: boolean | null; collector_name: string | null }[] };
    expect(data.counts).toMatchObject({ ALL: 1, UNCLAIMED: 1, CLAIMED: 0 });
    expect(data.items[0]).toMatchObject({ id: outletId, claim_status: 'UNCLAIMED', open_time: '08:00' });
    expect(typeof data.items[0]!.open_now).toBe('boolean');
    expect(data.items[0]!.collector_name).toBe('Driver Uji');

    const patched = await call('PATCH', '/admin/outlets/' + outletId, ops.token, { open_time: '00:00', close_time: '24:00', owner_whatsapp: '081200000001', whatsapp_number: null });
    expect(patched.statusCode).toBe(200);
    const half = await call('PATCH', '/admin/outlets/' + outletId, ops.token, { open_time: '09:00' });
    expect(half.statusCode).toBe(400);
    const after = (await call('GET', '/admin/merchant-outlets?status=UNCLAIMED&q=' + encodeURIComponent('Kopi Menu ' + tag), ops.token)).json().data.items[0];
    expect(after).toMatchObject({ open_time: '00:00', close_time: '24:00', open_now: true, owner_whatsapp: '+6281200000001' });

    await call('PATCH', '/admin/outlets/' + outletId, ops.token, { status: 'INACTIVE' });
    expect((await call('GET', '/admin/merchant-outlets?status=INACTIVE&q=' + encodeURIComponent('Kopi Menu ' + tag), ops.token)).json().data.items).toHaveLength(1);
    expect((await call('GET', '/admin/merchant-outlets', collector.token)).statusCode).toBe(403);
  });

  it('suggests similar unclaimed outlets to a new merchant and lets an Admin confirm the claim on approval', async () => {
    const outletId = await collect('Geprekin Express ' + tag);
    const similar = await publicGet('/public/outlet-matches?name=' + encodeURIComponent('Geprekin Expres ' + tag));
    expect(similar.statusCode).toBe(200);
    expect(similar.json().data.map((row: { id: string }) => row.id)).toContain(outletId);
    expect(similar.json().data[0]).not.toHaveProperty('whatsapp_number');
    expect((await publicGet('/public/outlet-matches?name=' + encodeURIComponent('Toko Sepatu Lain'))).json().data).toHaveLength(0);

    const claimed = await submitApplication(application('Geprekin Express ' + tag + ' Resmi', { claim_outlet_id: outletId }));
    expect(claimed.statusCode).toBe(201);
    const applicationId = claimed.json().data.id as string;
    // The outlet is now pending: hidden from suggestions, shown in its own category, and a second claim is refused.
    expect((await publicGet('/public/outlet-matches?name=' + encodeURIComponent('Geprekin Express ' + tag))).json().data.map((row: { id: string }) => row.id)).not.toContain(outletId);
    expect((await call('GET', '/admin/merchant-outlets?status=CLAIM_PENDING&q=' + encodeURIComponent('Geprekin Express ' + tag), ops.token)).json().data.items.map((row: { id: string }) => row.id)).toEqual([outletId]);
    expect((await submitApplication(application('Geprekin Lain ' + tag, { claim_outlet_id: outletId }))).statusCode).toBe(409);
    const shown = (await call('GET', '/admin/merchant-applications?status=PENDING', ops.token)).json().data.find((row: { id: string }) => row.id === applicationId);
    expect(shown.claim_outlet).toMatchObject({ id: outletId, name: 'Geprekin Express ' + tag });

    const approved = await call('POST', '/admin/merchant-applications/' + applicationId + '/approve', ops.token, { area_id: areaId, region_name: 'Tumenggungan', tariff_type: 'LAMKOT' });
    expect(approved.statusCode).toBe(200);
    const item = (await call('GET', '/admin/merchant-outlets?status=CLAIMED&q=' + encodeURIComponent('Geprekin Express ' + tag), ops.token)).json().data.items[0];
    expect(item).toMatchObject({ id: outletId, claim_status: 'CLAIMED', merchant_name: 'Geprekin Express ' + tag + ' Resmi' });
    expect((await submitApplication(application('Geprekin Ketiga ' + tag, { claim_outlet_id: outletId }))).statusCode).toBe(409);
  });

  it('frees the outlet again when the claiming application is rejected, and refuses an unknown outlet', async () => {
    const outletId = await collect('Bakso Claim ' + tag);
    const created = await submitApplication(application('Bakso Claim Baru ' + tag, { claim_outlet_id: outletId }));
    expect(created.statusCode).toBe(201);
    expect((await call('POST', '/admin/merchant-applications/' + created.json().data.id + '/reject', ops.token, { note: 'Bukan pemilik' })).statusCode).toBe(200);
    expect((await call('GET', '/admin/merchant-outlets?status=UNCLAIMED&q=' + encodeURIComponent('Bakso Claim ' + tag), ops.token)).json().data.items.map((row: { id: string }) => row.id)).toEqual([outletId]);
    expect((await submitApplication(application('Bakso Fiktif ' + tag, { claim_outlet_id: randomUUID() }))).statusCode).toBe(422);
  });
});

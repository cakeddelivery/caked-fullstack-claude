import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { setupCharges } from '../src/db/schema.js';
import { regionKey } from '../src/modules/master/region.js';
import { authHeader, createArea, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig, tinyJpeg, uniquePhone, withDriverParties } from './helpers.js';

const databaseUrl = requireTestDatabase();
const CHAIN = ['GOING_TO_PICKUP', 'ARRIVED_PICKUP', 'PICKED_UP', 'GOING_TO_CUSTOMER', 'ARRIVED_CUSTOMER', 'COMPLETED'];

describe.skipIf(!databaseUrl)('Driver payment change and customer Lihat Nota', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-nota-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let areaId = '';
  let driver: { userId: string; driverId: string; token: string };

  const call = (method: 'GET' | 'POST', url: string, token: string | null, payload?: unknown, headers: Record<string, string> = {}) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...(token ? authHeader(token) : {}), ...headers, ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
  const body = (whatsapp: string) => withDriverParties({
    service_code: 'ED_SEND', customer_name: 'Bu Sari', customer_whatsapp: whatsapp, pickup: { address: 'Toko Berkah, Jl. Lamongrejo 12' },
    destination: { address: 'Perumahan Deltasari Blok C7', region_name: 'Lamongan Kota' }, tariff_type: 'LAMKOT', route: 'BEDA_ARAH', order_count: 1, payment_method: 'CASH_COD',
  });
  const create = async (whatsapp: string) => (await call('POST', '/driver/orders', driver.token, body(whatsapp), idem())).json().data as { id: string; portal_url: string };
  const tokenOf = (portalUrl: string) => portalUrl.replace('/portal/', '');

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    areaId = await createArea(resources.db, 'NTA');
    await resources.db.insert(setupCharges).values({ areaId, regionName: 'Lamongan Kota', regionKey: regionKey('Lamongan Kota'), tariffType: 'LAMKOT', amount: 10000 });
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3011));
    driver = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
  });
  afterAll(async () => {
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('lets the assigned driver switch cash to transfer with proof, and keeps Finance verification ahead', async () => {
    const order = await create(uniquePhone());
    const transferNoProof = await call('POST', '/driver/orders/' + order.id + '/payment', driver.token, { payment_method: 'BANK_TRANSFER' });
    expect(transferNoProof.statusCode).toBe(400);

    const changed = await call('POST', '/driver/orders/' + order.id + '/payment', driver.token, { payment_method: 'BANK_TRANSFER', payment_proof: tinyJpeg(11) });
    expect(changed.statusCode).toBe(200);
    expect(changed.json().data).toEqual({ order_id: order.id, payment_method: 'BANK_TRANSFER', payment_status: 'SUBMITTED' });

    const detail = await call('GET', '/driver/orders/' + order.id, driver.token);
    expect(detail.json().data).toMatchObject({ payment_method: 'BANK_TRANSFER', payment_status: 'SUBMITTED' });
    expect(detail.json().data.payment.proof_file_id).toBeTruthy();
  });

  it('switches back to cash without touching the verified state', async () => {
    const order = await create(uniquePhone());
    await call('POST', '/driver/orders/' + order.id + '/payment', driver.token, { payment_method: 'BANK_TRANSFER', payment_proof: tinyJpeg(12) });
    const back = await call('POST', '/driver/orders/' + order.id + '/payment', driver.token, { payment_method: 'CASH_COD' });
    expect(back.statusCode).toBe(200);
    expect(back.json().data.payment_status).toBe('PENDING');
  });

  it('refuses a payment change for an order that is already completed', async () => {
    const order = await create(uniquePhone());
    for (const step of CHAIN) await call('POST', '/driver/orders/' + order.id + '/progress', driver.token, { progress_type: step, ...(step === 'PICKED_UP' ? { evidence_photo: tinyJpeg(13) } : {}) });
    const late = await call('POST', '/driver/orders/' + order.id + '/payment', driver.token, { payment_method: 'CASH_COD' });
    expect(late.statusCode).toBe(422);
    expect(late.json().error.code).toBe('ORDER_INVALID_STATE');
  });

  it('shows Lihat Nota on the customer invoice only after pickup, with the photo the driver took', async () => {
    const order = await create(uniquePhone());
    const token = tokenOf(order.portal_url);
    const before = await call('GET', '/public/orders/' + token, null);
    expect(before.json().data.nota_url).toBeNull();
    expect((await call('GET', '/public/orders/' + token + '/nota', null)).statusCode).toBe(404);

    await call('POST', '/driver/orders/' + order.id + '/progress', driver.token, { progress_type: 'GOING_TO_PICKUP' });
    await call('POST', '/driver/orders/' + order.id + '/progress', driver.token, { progress_type: 'ARRIVED_PICKUP' });
    await call('POST', '/driver/orders/' + order.id + '/progress', driver.token, { progress_type: 'PICKED_UP', evidence_photo: tinyJpeg(14) });

    const after = await call('GET', '/public/orders/' + token, null);
    expect(after.json().data.nota_url).toBe('/api/v1/public/orders/' + token + '/nota');
    const photo = await call('GET', '/public/orders/' + token + '/nota', null);
    expect(photo.statusCode).toBe(200);
    expect(photo.headers['content-type']).toContain('image/jpeg');
    expect(photo.headers['content-security-policy']).toContain('sandbox');
  });

  it('never serves another order\'s nota through a different token', async () => {
    const mine = await create(uniquePhone());
    const other = await create(uniquePhone());
    await call('POST', '/driver/orders/' + other.id + '/progress', driver.token, { progress_type: 'GOING_TO_PICKUP' });
    await call('POST', '/driver/orders/' + other.id + '/progress', driver.token, { progress_type: 'ARRIVED_PICKUP' });
    await call('POST', '/driver/orders/' + other.id + '/progress', driver.token, { progress_type: 'PICKED_UP', evidence_photo: tinyJpeg(15) });
    expect((await call('GET', '/public/orders/' + tokenOf(mine.portal_url) + '/nota', null)).statusCode).toBe(404);
  });
});

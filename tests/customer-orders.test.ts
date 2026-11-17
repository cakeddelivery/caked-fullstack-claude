import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { setupCharges } from '../src/db/schema.js';
import { regionKey } from '../src/modules/master/region.js';
import { authHeader, createArea, createCustomer, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig, uniquePhone, withDriverParties } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe.skipIf(!databaseUrl)('Customer order history (self-service, WhatsApp-OTP-verified accounts only)', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let areaId = '';
  let driver: { userId: string; driverId: string; token: string };
  let customer: { userId: string; customerId: string; whatsappNumber: string; token: string };
  let otherCustomer: { userId: string; customerId: string; whatsappNumber: string; token: string };

  const call = (method: 'GET' | 'POST', url: string, token: string | null, payload?: unknown, headers: Record<string, string> = {}) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...(token ? authHeader(token) : {}), ...headers, ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
  const body = (whatsapp: string) => withDriverParties({
    service_code: 'ED_SEND', customer_name: 'Bu Sari', customer_whatsapp: whatsapp, pickup: { address: 'Toko Berkah, Jl. Lamongrejo 12' },
    destination: { address: 'Perumahan Deltasari Blok C7', region_name: 'Lamongan Kota' }, tariff_type: 'LAMKOT', route: 'BEDA_ARAH', order_count: 1, payment_method: 'CASH_COD',
  });
  const create = async (whatsapp: string) => {
    const response = await call('POST', '/driver/orders', driver.token, body(whatsapp), idem());
    if (response.statusCode !== 201) throw new Error('create failed: ' + response.statusCode + ' ' + response.body);
    return response.json().data as { id: string; order_code: string };
  };

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    areaId = await createArea(resources.db, 'CUO');
    await resources.db.insert(setupCharges).values({ areaId, regionName: 'Lamongan Kota', regionKey: regionKey('Lamongan Kota'), tariffType: 'LAMKOT', amount: 10000 });
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3029));
    driver = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
    customer = await createCustomer(resources.db);
    otherCustomer = await createCustomer(resources.db);
  });
  afterAll(async () => {
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it("lists only the signed-in customer's own orders, newest first, with no driver commission fields", async () => {
    const orderA = await create(customer.whatsappNumber);
    const orderB = await create(customer.whatsappNumber);
    await create(otherCustomer.whatsappNumber);

    const response = await call('GET', '/customer/orders?limit=20', customer.token);
    expect(response.statusCode).toBe(200);
    const data = response.json().data as { id: string }[];
    expect(data.map((row) => row.id)).toEqual([orderB.id, orderA.id]);
    expect(response.body).not.toMatch(/commission/);
  });

  it('lets the customer open one of their own orders through a fresh portal link', async () => {
    const order = await create(customer.whatsappNumber);
    const response = await call('POST', '/customer/orders/' + order.id + '/portal-link', customer.token, {});
    expect(response.statusCode).toBe(200);
    const portalUrl = response.json().data.portal_url as string;
    expect(portalUrl).toMatch(/^\/portal\//);
    const token = portalUrl.replace('/portal/', '');
    expect((await call('GET', '/public/orders/' + token, null)).statusCode).toBe(200);
  });

  it('keeps the invoice link the customer already has when opening an order from Pesanan Saya', async () => {
    const order = await create(customer.whatsappNumber);
    const first = (await call('POST', '/customer/orders/' + order.id + '/portal-link', customer.token, {})).json().data.portal_url as string;
    const second = (await call('POST', '/customer/orders/' + order.id + '/portal-link', customer.token, {})).json().data.portal_url as string;
    expect(second).toBe(first);
    expect((await call('GET', '/public/orders/' + first.replace('/portal/', ''), null)).statusCode).toBe(200);
  });

  it('never lets a customer see or open an order that belongs to someone else', async () => {
    const order = await create(otherCustomer.whatsappNumber);
    const listed = (await call('GET', '/customer/orders?limit=50', customer.token)).json().data as { id: string }[];
    expect(listed.some((row) => row.id === order.id)).toBe(false);
    expect((await call('POST', '/customer/orders/' + order.id + '/portal-link', customer.token, {})).statusCode).toBe(404);
  });

  it('rejects a Guest session that has never verified a WhatsApp OTP', async () => {
    const guest = await call('POST', '/auth/guest', null, { whatsapp_number: uniquePhone(), name: 'Tamu' });
    expect(guest.statusCode).toBe(201);
    const guestToken = guest.json().data.session.access_token as string;
    expect((await call('GET', '/customer/orders', guestToken)).statusCode).toBe(403);
    expect((await call('POST', '/customer/orders/' + (await create(customer.whatsappNumber)).id + '/portal-link', guestToken, {})).statusCode).toBe(403);
  });
});

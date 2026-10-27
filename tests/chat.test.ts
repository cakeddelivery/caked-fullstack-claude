import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { orders, setupCharges } from '../src/db/schema.js';
import { regionKey } from '../src/modules/master/region.js';
import { authHeader, createArea, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig, uniquePhone, withDriverParties } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe.skipIf(!databaseUrl)('In-app chat and customer live location share', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let areaId = '';
  let driver: { userId: string; driverId: string; token: string };
  let otherDriver: { userId: string; driverId: string; token: string };

  const call = (method: 'GET' | 'POST', url: string, token: string | null, payload?: unknown, headers: Record<string, string> = {}) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...(token ? authHeader(token) : {}), ...headers, ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
  const body = (whatsapp: string, over: Record<string, unknown> = {}) => withDriverParties({
    service_code: 'ED_SEND', customer_name: 'Bu Sari', customer_whatsapp: whatsapp, pickup: { address: 'Toko Berkah, Jl. Lamongrejo 12' },
    destination: { address: 'Perumahan Deltasari Blok C7', region_name: 'Lamongan Kota' }, tariff_type: 'LAMKOT', route: 'BEDA_ARAH', order_count: 1, payment_method: 'CASH_COD', ...over,
  });
  const create = async (whatsapp: string) => {
    const response = await call('POST', '/driver/orders', driver.token, body(whatsapp), idem());
    if (response.statusCode !== 201) throw new Error('create failed: ' + response.statusCode + ' ' + response.body);
    return response.json().data as { id: string; portal_url: string };
  };
  const tokenOf = (portalUrl: string) => portalUrl.replace('/portal/', '');
  const complete = async (orderId: string) => {
    for (const step of ['GOING_TO_PICKUP', 'ARRIVED_PICKUP', 'PICKED_UP', 'GOING_TO_CUSTOMER', 'ARRIVED_CUSTOMER', 'COMPLETED']) await call('POST', '/driver/orders/' + orderId + '/progress', driver.token, { progress_type: step });
  };

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    areaId = await createArea(resources.db, 'CHT');
    await resources.db.insert(setupCharges).values({ areaId, regionName: 'Lamongan Kota', regionKey: regionKey('Lamongan Kota'), tariffType: 'LAMKOT', amount: 10000 });
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3027));
    driver = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
    otherDriver = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
  });
  afterAll(async () => {
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('lets the driver and the customer exchange messages on the same order thread', async () => {
    const order = await create(uniquePhone());
    const token = tokenOf(order.portal_url);

    const empty = await call('GET', '/driver/orders/' + order.id + '/messages', driver.token);
    expect(empty.json().data).toEqual([]);

    const fromDriver = await call('POST', '/driver/orders/' + order.id + '/messages', driver.token, { body: 'Saya sudah menuju lokasi Anda.' });
    expect(fromDriver.statusCode).toBe(200);
    expect(fromDriver.json().data).toMatchObject({ sender_type: 'DRIVER', body: 'Saya sudah menuju lokasi Anda.', read_at: null });

    // Opening the thread is what marks the other side's messages read (WhatsApp-style grey -> purple ticks in the UI).
    const seenByCustomer = await call('GET', '/public/orders/' + token + '/messages', null);
    expect(seenByCustomer.json().data).toHaveLength(1);
    expect(seenByCustomer.json().data[0]).toMatchObject({ sender_type: 'DRIVER' });
    expect(seenByCustomer.json().data[0].read_at).toBeTruthy();

    const fromCustomer = await call('POST', '/public/orders/' + token + '/messages', null, { body: 'Baik, saya tunggu ya.' });
    expect(fromCustomer.statusCode).toBe(200);
    expect(fromCustomer.json().data.read_at).toBeNull();

    const seenByDriver = await call('GET', '/driver/orders/' + order.id + '/messages', driver.token);
    expect(seenByDriver.json().data.map((item: { sender_type: string }) => item.sender_type)).toEqual(['DRIVER', 'CUSTOMER']);
    expect(seenByDriver.json().data[1].read_at).toBeTruthy();
  });

  it('counts unread messages for the chat entry point badge, on both sides', async () => {
    const order = await create(uniquePhone());
    const token = tokenOf(order.portal_url);
    await call('POST', '/public/orders/' + token + '/messages', null, { body: 'Kapan sampai kak?' });
    await call('POST', '/public/orders/' + token + '/messages', null, { body: 'Halo?' });
    expect((await call('GET', '/driver/orders/' + order.id, driver.token)).json().data.unread_messages).toBe(2);
    // Opening the driver thread marks those read; a fresh unread from the driver's own side then shows up for the customer.
    await call('GET', '/driver/orders/' + order.id + '/messages', driver.token);
    expect((await call('GET', '/driver/orders/' + order.id, driver.token)).json().data.unread_messages).toBe(0);
    await call('POST', '/driver/orders/' + order.id + '/messages', driver.token, { body: 'Sebentar lagi ya.' });
    expect((await call('GET', '/public/orders/' + token, null)).json().data.driver.unread_messages).toBe(1);
  });

  it('stops a link holder from flooding one order after 20 customer messages in an hour', async () => {
    const order = await create(uniquePhone());
    const url = '/public/orders/' + tokenOf(order.portal_url) + '/messages';
    for (let i = 0; i < 20; i += 1) expect((await call('POST', url, null, { body: 'Pesan ' + i })).statusCode).toBe(200);
    const blocked = await call('POST', url, null, { body: 'Pesan ke-21' });
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json().error.code).toBe('RATE_LIMITED');
    // The driver can still answer.
    expect((await call('POST', '/driver/orders/' + order.id + '/messages', driver.token, { body: 'Ya kak.' })).statusCode).toBe(200);
  });

  it('rejects an empty or oversized message body', async () => {
    const order = await create(uniquePhone());
    expect((await call('POST', '/driver/orders/' + order.id + '/messages', driver.token, { body: '' })).statusCode).toBe(400);
    expect((await call('POST', '/driver/orders/' + order.id + '/messages', driver.token, { body: 'x'.repeat(1001) })).statusCode).toBe(400);
    expect((await call('POST', '/public/orders/' + tokenOf(order.portal_url) + '/messages', null, { body: '' })).statusCode).toBe(400);
  });

  it('never lets a driver read or send messages on an order assigned to someone else', async () => {
    const order = await create(uniquePhone());
    expect((await call('GET', '/driver/orders/' + order.id + '/messages', otherDriver.token)).statusCode).toBe(404);
    expect((await call('POST', '/driver/orders/' + order.id + '/messages', otherDriver.token, { body: 'halo' })).statusCode).toBe(404);
  });

  it('closes the chat once the order reaches a terminal status', async () => {
    const order = await create(uniquePhone());
    await complete(order.id);
    const attempt = await call('POST', '/public/orders/' + tokenOf(order.portal_url) + '/messages', null, { body: 'Masih bisa chat?' });
    expect(attempt.statusCode).toBe(422);
    expect(attempt.json().error.code).toBe('ORDER_INVALID_STATE');
  });

  it('lets the customer share their live location from the portal, visible to the driver on the order detail', async () => {
    const order = await create(uniquePhone());
    const before = await call('GET', '/driver/orders/' + order.id, driver.token);
    expect(before.json().data.customer_location).toBeNull();

    const shared = await call('POST', '/public/orders/' + tokenOf(order.portal_url) + '/location', null, { latitude: -7.119544, longitude: 112.415671 });
    expect(shared.statusCode).toBe(200);

    const after = await call('GET', '/driver/orders/' + order.id, driver.token);
    expect(after.json().data.customer_location).toMatchObject({ latitude: -7.119544, longitude: 112.415671 });
    const [row] = await resources.db.select({ lat: orders.customerSharedLat, lng: orders.customerSharedLng }).from(orders).where(eq(orders.id, order.id));
    expect(Number(row!.lat)).toBeCloseTo(-7.119544, 5);
    expect(Number(row!.lng)).toBeCloseTo(112.415671, 5);
  });

  it('rejects an out-of-range location and a location shared after the order is terminal', async () => {
    const order = await create(uniquePhone());
    const invalid = await call('POST', '/public/orders/' + tokenOf(order.portal_url) + '/location', null, { latitude: 999, longitude: 112 });
    expect(invalid.statusCode).toBe(400);
    await complete(order.id);
    const late = await call('POST', '/public/orders/' + tokenOf(order.portal_url) + '/location', null, { latitude: -7.1, longitude: 112.4 });
    expect(late.statusCode).toBe(422);
  });

  it('drops a chat message with a tappable map link when the customer shares their location', async () => {
    const order = await create(uniquePhone());
    const shared = await call('POST', '/public/orders/' + tokenOf(order.portal_url) + '/location', null, { latitude: -7.119544, longitude: 112.415671 });
    expect(shared.statusCode).toBe(200);
    const messages = (await call('GET', '/driver/orders/' + order.id + '/messages', driver.token)).json().data as { sender_type: string; body: string }[];
    expect(messages.at(-1)).toMatchObject({ sender_type: 'CUSTOMER' });
    expect(messages.at(-1)!.body).toContain('https://www.google.com/maps?q=-7.119544,112.415671');
  });
});

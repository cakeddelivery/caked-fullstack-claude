import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, asc, eq, like } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { notificationOutbox, setupCharges } from '../src/db/schema.js';
import { regionKey } from '../src/modules/master/region.js';
import { authHeader, createActor, createArea, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig, uniquePhone, withDriverParties } from './helpers.js';

const databaseUrl = requireTestDatabase();
const subscription = (seed: string) => ({ endpoint: 'https://push.example.test/' + seed + Date.now(), keys: { p256dh: 'p256dh-key-'.padEnd(24, 'p'), auth: 'auth-key-'.padEnd(14, 'a') } });

describe.skipIf(!databaseUrl)('Push notifications: what is queued, for whom, and where a tap leads', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let areaId = '';
  let driver: { userId: string; driverId: string; token: string };
  let otherDriver: { userId: string; driverId: string; token: string };
  let ops: { token: string };

  const call = (method: 'GET' | 'POST', url: string, token: string | null, payload?: unknown, headers: Record<string, string> = {}) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...(token ? authHeader(token) : {}), ...headers, ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
  const createOrder = async () => {
    const response = await call('POST', '/driver/orders', driver.token, withDriverParties({
      service_code: 'ED_SEND', customer_name: 'Bu Sari', customer_whatsapp: uniquePhone(), pickup: { address: 'Toko Berkah, Jl. Lamongrejo 12' },
      destination: { address: 'Perumahan Deltasari Blok C7', region_name: 'Lamongan Kota' }, tariff_type: 'LAMKOT', route: 'BEDA_ARAH', order_count: 1, payment_method: 'CASH_COD',
    }), idem());
    if (response.statusCode !== 201) throw new Error('create failed: ' + response.statusCode + ' ' + response.body);
    return response.json().data as { id: string; portal_url: string };
  };
  const pushRows = (recipient: string, kind: string) => resources.db.select().from(notificationOutbox).where(and(eq(notificationOutbox.channel, 'PUSH'), eq(notificationOutbox.recipient, recipient), eq(notificationOutbox.kind, kind))).orderBy(asc(notificationOutbox.createdAt));
  const payloads = async (recipient: string, kind: string) => (await pushRows(recipient, kind)).map((row) => JSON.parse(row.body) as { title: string; body: string; url: string | null; tag?: string });

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    areaId = await createArea(resources.db, 'PSH');
    await resources.db.insert(setupCharges).values({ areaId, regionName: 'Lamongan Kota', regionKey: regionKey('Lamongan Kota'), tariffType: 'LAMKOT', amount: 10000 });
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3073));
    driver = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
    otherDriver = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
    ops = await createActor(resources.db, 'OPS_ADMIN', 'Ops Push');
    expect((await call('POST', '/push/subscribe', driver.token, subscription('drv'))).statusCode).toBe(200);
  });
  afterAll(async () => {
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('pushes a driver message to the customer who allowed notifications, straight onto the chat', async () => {
    const order = await createOrder();
    const token = order.portal_url.replace('/portal/', '');
    expect((await call('POST', '/public/orders/' + token + '/push-subscribe', null, subscription('cust'))).statusCode).toBe(200);

    await call('POST', '/driver/orders/' + order.id + '/messages', driver.token, { body: 'Saya sudah menuju lokasi Anda.' });
    await call('POST', '/driver/orders/' + order.id + '/messages', driver.token, { body: 'Mohon share lokasi ya.' });
    const sent = await payloads('order:' + order.id, 'ORDER_CHAT');
    expect(sent).toHaveLength(2);
    expect(sent[0]).toMatchObject({ title: 'Pesan Dari Driver', body: 'Saya sudah menuju lokasi Anda.', tag: 'chat:' + order.id });
    expect(sent[0]!.url).toBe('http://localhost:3073' + order.portal_url + '#chat');
  });

  it('does not push to a customer who never allowed notifications, and never over WhatsApp', async () => {
    const order = await createOrder();
    await call('POST', '/driver/orders/' + order.id + '/messages', driver.token, { body: 'Halo, saya driver Anda.' });
    const rows = await resources.db.select().from(notificationOutbox).where(and(eq(notificationOutbox.entityId, order.id), eq(notificationOutbox.kind, 'ORDER_CHAT')));
    expect(rows).toHaveLength(0);
  });

  it('pushes order progress to the customer: picked up, on the way, arrived, completed', async () => {
    const order = await createOrder();
    const token = order.portal_url.replace('/portal/', '');
    await call('POST', '/public/orders/' + token + '/push-subscribe', null, subscription('prog'));
    for (const step of ['GOING_TO_PICKUP', 'ARRIVED_PICKUP', 'PICKED_UP', 'GOING_TO_CUSTOMER', 'ARRIVED_CUSTOMER', 'COMPLETED']) {
      const response = await call('POST', '/driver/orders/' + order.id + '/progress', driver.token, { progress_type: step }, idem());
      expect(response.statusCode).toBe(200);
    }
    const titles = (await payloads('order:' + order.id, 'ORDER_PROGRESS')).map((item) => item.title);
    expect(titles).toEqual(['Pesanan Sudah Diambil', 'Driver Menuju Lokasi Anda', 'Driver Sudah Tiba', 'Pesanan Selesai']);
  });

  it('pushes a customer message to the driver, one per message, leading to the order chat', async () => {
    const order = await createOrder();
    const token = order.portal_url.replace('/portal/', '');
    await call('POST', '/public/orders/' + token + '/messages', null, { body: 'Saya di depan rumah warna hijau.' });
    await call('POST', '/public/orders/' + token + '/messages', null, { body: 'Pagar hitam ya.' });
    const sent = await payloads('user:' + driver.userId, 'CHAT_MESSAGE');
    const mine = sent.filter((item) => item.tag === 'chat:' + order.id);
    expect(mine).toHaveLength(2);
    expect(mine[0]!.url).toContain('/#/order/' + order.id + '?chat=1');
    expect(await payloads('user:' + otherDriver.userId, 'CHAT_MESSAGE')).toHaveLength(0);
  });

  it('pushes an admin announcement to drivers who allowed notifications, and only to them', async () => {
    const created = await call('POST', '/admin/announcements', ops.token, { title: 'Libur Nasional', body: 'Kantor tutup besok, order tetap jalan seperti biasa.' });
    expect(created.statusCode).toBe(200);
    const mine = await payloads('user:' + driver.userId, 'ANNOUNCEMENT');
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ title: 'Libur Nasional', tag: 'announcement' });
    expect(mine[0]!.url).toMatch(/\/#\/beranda$/);
    expect(await pushRows('user:' + otherDriver.userId, 'ANNOUNCEMENT')).toHaveLength(0);
  });

  it('keeps WhatsApp to one chat nudge a day for a driver without push', async () => {
    // otherDriver has no subscription; make them the order's driver by creating the order as them.
    const mine = await call('POST', '/driver/orders', otherDriver.token, withDriverParties({
      service_code: 'ED_SEND', customer_name: 'Pak Budi', customer_whatsapp: uniquePhone(), pickup: { address: 'Toko Makmur, Jl. Veteran 3' },
      destination: { address: 'Perumahan Deltasari Blok A1', region_name: 'Lamongan Kota' }, tariff_type: 'LAMKOT', route: 'BEDA_ARAH', order_count: 1, payment_method: 'CASH_COD',
    }), idem());
    expect(mine.statusCode).toBe(201);
    const other = mine.json().data as { id: string; portal_url: string };
    const otherToken = other.portal_url.replace('/portal/', '');
    await call('POST', '/public/orders/' + otherToken + '/messages', null, { body: 'Satu.' });
    await call('POST', '/public/orders/' + otherToken + '/messages', null, { body: 'Dua.' });
    const whatsapp = await resources.db.select().from(notificationOutbox).where(and(eq(notificationOutbox.entityId, other.id), eq(notificationOutbox.kind, 'CHAT_MESSAGE'), like(notificationOutbox.channel, 'WHATSAPP')));
    expect(whatsapp).toHaveLength(1);
  });
});

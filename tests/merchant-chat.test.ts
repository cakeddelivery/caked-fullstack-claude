import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { merchantBranches, merchants, orders, setupCharges } from '../src/db/schema.js';
import { regionKey } from '../src/modules/master/region.js';
import { authHeader, createActor, createArea, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig, uniquePhone, withDriverParties } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe.skipIf(!databaseUrl)('Chat driver dan merchant (poin 11)', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  const call = (method: 'GET' | 'POST', url: string, token: string, payload?: unknown, headers: Record<string, string> = {}) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...authHeader(token), ...headers, ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3017));
  });
  afterAll(async () => {
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('driver and the merchant of the order talk in their own thread, kept apart from the customer chat, and admin can read it', async () => {
    const areaId = await createArea(resources.db, 'MCH');
    await resources.db.insert(setupCharges).values({ areaId, regionName: 'Lamongan Kota', regionKey: regionKey('Lamongan Kota'), tariffType: 'LAMKOT', amount: 10000 });
    const driver = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
    const stranger = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
    const merchant = await createActor(resources.db, 'MERCHANT', 'Pemilik Chat');
    const otherMerchant = await createActor(resources.db, 'MERCHANT', 'Pemilik Lain');
    const ops = await createActor(resources.db, 'OPS_ADMIN', 'Ops Chat');
    const finance = await createActor(resources.db, 'FINANCE_ADMIN', 'Finance Chat');
    const profile = (token: string, name: string) => call('POST', '/merchant/profile', token, { name: name + ' ' + Date.now(), merchant_type: 'FOOD', area_id: areaId, address: 'Jl. Melati No. 1', contact_reference: '+6281300000001' });
    expect((await profile(merchant.token, 'Warung Chat')).statusCode).toBe(200);
    expect((await profile(otherMerchant.token, 'Warung Lain')).statusCode).toBe(200);
    const [shop] = await resources.db.select().from(merchants).where(eq(merchants.ownerId, merchant.userId));
    const [branch] = await resources.db.select().from(merchantBranches).where(eq(merchantBranches.merchantId, shop!.id));

    const plain = await call('POST', '/driver/orders', driver.token, withDriverParties({
      service_code: 'ED_SEND', customer_name: 'Bu Sari', customer_whatsapp: uniquePhone(), pickup: { address: 'Warung Chat' },
      destination: { address: 'Jl. Uji', region_name: 'Lamongan Kota' }, tariff_type: 'LAMKOT', route: 'BEDA_ARAH', order_count: 1, payment_method: 'CASH_COD', item_description: 'Nasi',
    }), idem());
    expect(plain.statusCode, JSON.stringify(plain.json())).toBe(201);
    const order = plain.json().data;
    const path = '/driver/orders/' + order.id + '/merchant-messages';
    expect((await call('POST', path, driver.token, { body: 'Halo' })).statusCode).toBe(422);
    await resources.db.update(orders).set({ merchantBranchId: branch!.id }).where(eq(orders.id, order.id));

    expect((await call('POST', path, driver.token, { body: 'Saya sudah di lokasi' })).statusCode).toBe(200);
    expect((await call('POST', path, stranger.token, { body: 'Nyelonong' })).statusCode).toBe(404);
    expect((await call('POST', '/merchant/orders/' + order.id + '/messages', otherMerchant.token, { body: 'Bukan order saya' })).statusCode).toBe(404);
    expect((await call('POST', '/merchant/orders/' + order.id + '/messages', merchant.token, { body: 'Pesanan sudah siap' })).statusCode).toBe(200);
    const merchantView = (await call('GET', '/merchant/orders/' + order.id + '/messages', merchant.token)).json().data;
    expect(merchantView.map((row: { sender_type: string }) => row.sender_type)).toEqual(['DRIVER', 'MERCHANT']);
    const driverView = (await call('GET', path, driver.token)).json().data;
    expect(driverView.find((row: { sender_type: string; read_at: string | null }) => row.sender_type === 'DRIVER').read_at).not.toBeNull();
    expect((await call('GET', '/driver/orders/' + order.id + '/messages', driver.token)).json().data).toEqual([]);
    expect((await call('GET', '/admin/orders/' + order.id + '/merchant-messages', ops.token)).json().data).toHaveLength(2);
    expect((await call('GET', '/admin/orders/' + order.id + '/merchant-messages', finance.token)).statusCode).toBe(200);
    expect((await call('GET', '/admin/orders/' + order.id + '/merchant-messages', merchant.token)).statusCode).toBe(403);
    // N14: phone numbers typed in the text are hidden, and a flood is stopped (60 per sender per order per hour).
    expect((await call('POST', path, driver.token, { body: 'Telepon 0812-3456-7890 ya' })).json().data.body).toBe('Telepon [nomor disembunyikan] ya');
    for (let sent = 0; sent < 58; sent += 1) expect((await call('POST', path, driver.token, { body: 'Tes ' + sent })).statusCode).toBe(200);
    expect((await call('POST', path, driver.token, { body: 'Kelebihan' })).statusCode).toBe(429);
  });
});

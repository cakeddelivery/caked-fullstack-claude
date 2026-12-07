import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { orders, setupCharges } from '../src/db/schema.js';
import { regionKey } from '../src/modules/master/region.js';
import { authHeader, createActor, createArea, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig, uniquePhone } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe.skipIf(!databaseUrl)('Marketplace: keranjang multi toko (Cak Ed, 7 Des 2026)', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let areaId = '';
  let ops: { userId: string; token: string };
  const stores: { branchId: string; productId: string; token: string }[] = [];

  const call = (method: 'GET' | 'POST' | 'PATCH', url: string, token: string | null, payload?: unknown, headers: Record<string, string> = {}) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...(token ? authHeader(token) : {}), ...headers, ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
  const guestToken = async (): Promise<string> => (await call('POST', '/auth/guest', null, { whatsapp_number: uniquePhone(), name: 'Pelanggan Keranjang' })).json().data.session.access_token as string;

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    areaId = await createArea(resources.db, 'CRT');
    await resources.db.insert(setupCharges).values({ areaId, regionName: 'Lamongan Kota', regionKey: regionKey('Lamongan Kota'), tariffType: 'LAMKOT', amount: 7000 });
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3027));
    ops = await createActor(resources.db, 'OPS_ADMIN', 'Ops Admin Keranjang');
    for (const [index, type] of (['FOOD', 'FOOD', 'SHOP'] as const).entries()) {
      const owner = await createActor(resources.db, 'MERCHANT', 'Pemilik Keranjang ' + index);
      await call('POST', '/merchant/profile', owner.token, { name: 'Toko Keranjang ' + index + ' ' + Date.now(), merchant_type: type, area_id: areaId, address: 'Jl. Keranjang No. ' + index });
      const branchId = (await call('GET', '/merchant/branches', owner.token)).json().data[0].id as string;
      await call('PATCH', '/admin/merchant-branches/' + branchId + '/region', ops.token, { region_name: 'Lamongan Kota', tariff_type: 'LAMKOT' });
      const productId = (await call('POST', '/merchant/products', owner.token, { branch_id: branchId, name: 'Produk ' + index, price: 10000 * (index + 1) })).json().data.id as string;
      stores.push({ branchId, productId, token: owner.token });
    }
  });
  afterAll(async () => {
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  const cart = (count: number) => stores.slice(0, count).map((store) => ({ merchant_branch_id: store.branchId, items: [{ product_id: store.productId, quantity: 1 }] }));

  it('prices one ongkir utama plus a Tambah Tempat for every other store, Food and Shop mixed', async () => {
    const one = await call('POST', '/marketplace/cart-quote', null, { stores: cart(1), destination_region: 'Lamongan Kota' });
    expect(one.statusCode).toBe(200);
    expect(one.json().data).toMatchObject({ delivery_fee: 7000, additional_charge: 0, product_subtotal: 10000, total_amount: 17000 });

    const three = await call('POST', '/marketplace/cart-quote', null, { stores: cart(3), destination_region: 'Lamongan Kota' });
    expect(three.statusCode).toBe(200);
    // Ongkir utama 7.000 + 2 x Tambah Tempat 4.000 (master); products 10.000 + 20.000 + 30.000.
    expect(three.json().data).toMatchObject({ delivery_fee: 15000, product_subtotal: 60000, total_amount: 75000, places: 3 });
    expect(three.json().data.stores.map((row: { delivery_fee: number }) => row.delivery_fee)).toEqual([7000, 4000, 4000]);
    expect(JSON.stringify(three.json().data.ongkir)).toContain('Tambah tempat');
  });

  it('refuses the same store twice in one cart', async () => {
    const twice = [...cart(1), ...cart(1)];
    expect((await call('POST', '/marketplace/cart-quote', null, { stores: twice, destination_region: 'Lamongan Kota' })).statusCode).toBe(400);
  });

  it('checks out one order per store, offers only the main one, and gives all of them to the driver who takes it', async () => {
    const guest = await guestToken();
    const checkout = await call('POST', '/customer/cart-orders', guest, { stores: cart(3), destination: { address: 'Perumahan Melati Blok A1', region_name: 'Lamongan Kota' }, payment_method: 'CASH_COD' }, idem());
    expect(checkout.statusCode).toBe(201);
    const data = checkout.json().data;
    expect(data.orders).toHaveLength(3);
    expect(data.total_amount).toBe(17000);

    const rows = await Promise.all(data.orders.map((row: { id: string }) => resources.db.select().from(orders).where(eq(orders.id, row.id)).then((found) => found[0]!)));
    expect(rows.map((row) => row.checkoutSeq)).toEqual([0, 1, 2]);
    expect(new Set(rows.map((row) => row.checkoutGroupId)).size).toBe(1);
    expect(rows.map((row) => row.deliveryFeeAmount)).toEqual([7000, 4000, 4000]);
    expect(rows.map((row) => row.totalAmount)).toEqual([17000, 24000, 34000]);
    expect(rows.every((row) => row.status === 'WAITING_ADMIN')).toBe(true);

    const driver = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID' });
    const assigned = await call('POST', '/admin/orders/' + rows[1]!.id + '/assign-driver', ops.token, { driver_id: driver.driverId });
    expect(assigned.statusCode).toBe(200);
    const after = await Promise.all(rows.map((row) => resources.db.select().from(orders).where(eq(orders.id, row.id)).then((found) => found[0]!)));
    expect(after.map((row) => row.status)).toEqual(['ASSIGNED', 'ASSIGNED', 'ASSIGNED']);
    expect(after.every((row) => row.assignedDriverId === driver.driverId)).toBe(true);
  });

  it('keeps a single-store cart as one ordinary order without a group', async () => {
    const guest = await guestToken();
    const checkout = await call('POST', '/customer/cart-orders', guest, { stores: cart(1), destination: { address: 'Jl. Sendiri No. 2', region_name: 'Lamongan Kota' }, payment_method: 'CASH_COD' }, idem());
    expect(checkout.statusCode).toBe(201);
    const [row] = await resources.db.select().from(orders).where(eq(orders.id, checkout.json().data.id));
    expect(row).toMatchObject({ checkoutGroupId: null, checkoutSeq: null, deliveryFeeAmount: 7000 });
  });
});

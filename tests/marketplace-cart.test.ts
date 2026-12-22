import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { geofenceConfigs, merchantBranches, orders, setupCharges } from '../src/db/schema.js';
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
    await resources.db.insert(setupCharges).values([
      { areaId, regionName: 'Babat Uji', regionKey: regionKey('Babat Uji'), tariffType: 'NO_LAMKOT', amount: 20000 },
      { areaId, regionName: 'Sukodadi Uji', regionKey: regionKey('Sukodadi Uji'), tariffType: 'NO_LAMKOT', amount: 12000 },
    ]);
    for (const [index, type] of (['FOOD', 'FOOD', 'SHOP', 'FOOD', 'FOOD'] as const).entries()) {
      const owner = await createActor(resources.db, 'MERCHANT', 'Pemilik Keranjang ' + index);
      await call('POST', '/merchant/profile', owner.token, { name: 'Toko Keranjang ' + index + ' ' + Date.now(), merchant_type: type, area_id: areaId, address: 'Jl. Keranjang No. ' + index });
      const branchId = (await call('GET', '/merchant/branches', owner.token)).json().data[0].id as string;
      await call('PATCH', '/admin/merchant-branches/' + branchId + '/region', ops.token, { region_name: ['Lamongan Kota', 'Lamongan Kota', 'Lamongan Kota', 'Babat Uji', 'Sukodadi Uji'][index], tariff_type: index < 3 ? 'LAMKOT' : 'NO_LAMKOT' });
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

  it('keeps one product with different requests as separate lines the Merchant can read (Cak Ed, 22 Des 2026)', async () => {
    const store = stores[0]!;
    const product = (await call('POST', '/merchant/products', store.token, { branch_id: store.branchId, name: 'Seblak Ori Lv 1', price: 9000 })).json().data;
    const choices = (await call('POST', '/merchant/options', store.token, { product_id: product.id, name: 'Request', selection_type: 'MULTIPLE', choices: [{ name: 'Tanpa Mie', price_delta: 0 }, { name: 'Kuah Nyemek', price_delta: 0 }] })).json().data.choices as { id: string; name: string }[];
    const tanpaMie = choices.find((choice) => choice.name === 'Tanpa Mie'), nyemek = choices.find((choice) => choice.name === 'Kuah Nyemek');
    const items = [
      { product_id: product.id, quantity: 1, option_choice_ids: [tanpaMie!.id] },
      { product_id: product.id, quantity: 2, option_choice_ids: [nyemek!.id] },
      { product_id: product.id, quantity: 1, option_choice_ids: [nyemek!.id], note: 'Kuah Dipisah' },
    ];
    const token = await guestToken();
    const created = await call('POST', '/customer/cart-orders', token, { stores: [{ merchant_branch_id: store.branchId, items }], destination: { address: 'Jl. Request No. 1', region_name: 'Lamongan Kota' }, payment_method: 'CASH_COD' }, idem());
    expect(created.statusCode).toBe(201);
    // The Merchant sees an order once a driver has it.
    const orderId = created.json().data.orders[0].id as string;
    const driver = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID' });
    expect((await call('POST', '/admin/orders/' + orderId + '/assign-driver', ops.token, { driver_id: driver.driverId })).statusCode).toBe(200);
    const order = (await call('GET', '/merchant/orders/' + orderId, store.token)).json().data;
    expect(order.items.map((item: { product_name: string; requests: string[]; note: string | null; quantity: number; subtotal: number }) => [item.product_name, item.requests, item.note, item.quantity, item.subtotal])).toEqual([
      ['Seblak Ori Lv 1', ['Tanpa Mie'], null, 1, 9000], ['Seblak Ori Lv 1', ['Kuah Nyemek'], null, 2, 18000], ['Seblak Ori Lv 1', ['Kuah Nyemek'], 'Kuah Dipisah', 1, 9000]]);
    // The Driver and the invoice read the full name, so the note has to be in it too.
    expect(order.items[2].name).toBe('Seblak Ori Lv 1 (Kuah Nyemek) - Catatan: Kuah Dipisah');
  });

  it('tells the Merchant when a product of that name is already in the branch', async () => {
    const store = stores[1]!;
    const add = (name: string) => call('POST', '/merchant/products', store.token, { branch_id: store.branchId, name, price: 5000 });
    expect((await add('Es Teh Manis')).statusCode).toBe(200);
    const again = await add('es teh  manis');
    expect([again.statusCode, again.json().error.code]).toEqual([409, 'PRODUCT_NAME_TAKEN']);
    const other = (await add('Es Jeruk')).json().data.id as string;
    expect((await call('PATCH', '/merchant/products/' + other, store.token, { name: 'Es Teh Manis' })).statusCode).toBe(409);
    expect((await call('PATCH', '/merchant/products/' + other, store.token, { name: 'Es Jeruk', price: 6000 })).statusCode).toBe(200);
  });

  it('prices NO LAMKOT stores by the Rute the system decides (Beda arah when the map has no positions) and checks out the same amount it quoted', async () => {
    const mixed = [stores[0]!, stores[3]!, stores[4]!].map((store) => ({ merchant_branch_id: store.branchId, items: [{ product_id: store.productId, quantity: 1 }] }));
    const quote = await call('POST', '/marketplace/cart-quote', null, { stores: mixed, destination_region: 'Lamongan Kota' });
    expect(quote.statusCode).toBe(200);
    const data = quote.json().data;
    expect(data.delivery_fee).toBeGreaterThan(7000);
    expect(JSON.stringify(data.ongkir)).not.toMatch(/%|×/);

    const guest = await guestToken();
    const checkout = await call('POST', '/customer/cart-orders', guest, { stores: mixed, destination: { address: 'Perumahan Melati Blok B2', region_name: 'Lamongan Kota' }, payment_method: 'CASH_COD' }, idem());
    expect(checkout.statusCode).toBe(201);
    expect(checkout.json().data.group.total_amount).toBe(data.total_amount);
    expect(checkout.json().data.group.delivery_fee).toBe(data.delivery_fee);
  });

  it('prices a place that lies on the way to another as Sejalan once the system knows the positions', async () => {
    const mixed = [stores[0]!, stores[3]!, stores[4]!].map((store) => ({ merchant_branch_id: store.branchId, items: [{ product_id: store.productId, quantity: 1 }] }));
    const before = (await call('POST', '/marketplace/cart-quote', null, { stores: mixed, destination_region: 'Lamongan Kota' })).json().data;
    // Titik nol, then Sukodadi 11 km and Babat 22 km further east on the same line.
    await resources.db.insert(geofenceConfigs).values({ areaId, name: 'Titik Nol Uji', latitude: '-7.120000', longitude: '112.330000', radiusM: 5000 });
    await resources.db.update(merchantBranches).set({ latitude: '-7.120000', longitude: '112.530000' }).where(eq(merchantBranches.id, stores[3]!.branchId));
    await resources.db.update(merchantBranches).set({ latitude: '-7.120000', longitude: '112.430000' }).where(eq(merchantBranches.id, stores[4]!.branchId));
    const after = (await call('POST', '/marketplace/cart-quote', null, { stores: mixed, destination_region: 'Lamongan Kota' })).json().data;
    expect(after.delivery_fee).toBeLessThan(before.delivery_fee);
  });
});

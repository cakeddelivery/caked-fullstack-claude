import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { orderItems, orders, setupCharges } from '../src/db/schema.js';
import { regionKey } from '../src/modules/master/region.js';
import { authHeader, createActor, createArea, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig, uniquePhone, withDriverParties } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe.skipIf(!databaseUrl)('Catalog: outlets, products and priced order items', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let areaId = '';
  let otherAreaId = '';
  let ops: { userId: string; token: string };
  let finance: { userId: string; token: string };
  let driver: { userId: string; driverId: string; token: string };

  const call = (method: 'GET' | 'POST' | 'PATCH', url: string, token: string, payload?: unknown, headers: Record<string, string> = {}) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...authHeader(token), ...headers, ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
  const suffix = String(Date.now()).slice(-6);

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    areaId = await createArea(resources.db, 'CAT');
    otherAreaId = await createArea(resources.db, 'CAT2');
    await resources.db.insert(setupCharges).values({ areaId, regionName: 'Lamongan Kota', regionKey: regionKey('Lamongan Kota'), tariffType: 'LAMKOT', amount: 10000 });
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3011));
    ops = await createActor(resources.db, 'OPS_ADMIN', 'Ops Catalog');
    finance = await createActor(resources.db, 'FINANCE_ADMIN', 'Finance Catalog');
    driver = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
  });
  afterAll(async () => {
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('manages outlets with unique names per area and driver-side lookup limited to the own area', async () => {
    const body = { area_id: areaId, name: 'Warung Bu Tini ' + suffix, address: 'Jl. Veteran 10, Lamongan', region_name: 'Lamongan Kota', latitude: -7.1, longitude: 112.4, service_family: 'FOOD' };
    expect((await call('POST', '/admin/outlets', finance.token, body)).statusCode).toBe(403);
    const created = await call('POST', '/admin/outlets', ops.token, body);
    expect(created.statusCode).toBe(201);
    const outlet = created.json().data;
    expect(outlet).toMatchObject({ name: body.name, latitude: -7.1, status: 'ACTIVE' });
    expect((await call('POST', '/admin/outlets', ops.token, { ...body, name: body.name.toUpperCase() })).json().error.code).toBe('OUTLET_NAME_TAKEN');
    expect((await call('POST', '/admin/outlets', ops.token, { ...body, name: 'Tanpa Bujur ' + suffix, longitude: undefined })).statusCode).toBe(400);
    await call('POST', '/admin/outlets', ops.token, { ...body, area_id: otherAreaId, name: 'Outlet Area Lain ' + suffix });

    const seen = (await call('GET', '/driver/outlets?q=Tini ' + suffix, driver.token)).json().data;
    expect(seen.map((row: { id: string }) => row.id)).toEqual([outlet.id]);
    expect((await call('GET', '/driver/outlets?q=Area Lain', driver.token)).json().data).toHaveLength(0);
    expect((await call('GET', '/driver/outlets', ops.token)).statusCode).toBe(403);

    const renamed = await call('PATCH', '/admin/outlets/' + outlet.id, ops.token, { address: 'Jl. Veteran 12, Lamongan', status: 'INACTIVE' });
    expect(renamed.json().data).toMatchObject({ address: 'Jl. Veteran 12, Lamongan', status: 'INACTIVE' });
    expect((await call('GET', '/driver/outlets?q=Tini ' + suffix, driver.token)).json().data).toHaveLength(0);
    const listed = (await call('GET', '/admin/outlets?status=INACTIVE&q=Tini ' + suffix, finance.token)).json().data;
    expect(listed).toHaveLength(1);
  });

  it('manages products and prices order items on the server', async () => {
    const nasi = (await call('POST', '/admin/products', ops.token, { name: 'Nasi Goreng ' + suffix, product_type: 'FOOD', price: 15000, unit: 'Porsi' })).json().data;
    const teh = (await call('POST', '/admin/products', ops.token, { name: 'Es Teh ' + suffix, product_type: 'DRINK', price: 4000 })).json().data;
    const off = (await call('POST', '/admin/products', ops.token, { name: 'Menu Habis ' + suffix, price: 9000, status: 'INACTIVE' })).json().data;
    expect((await call('POST', '/admin/products', ops.token, { name: 'nasi goreng ' + suffix, price: 1000 })).json().error.code).toBe('PRODUCT_NAME_TAKEN');
    expect((await call('POST', '/admin/products', finance.token, { name: 'X Produk', price: 1000 })).statusCode).toBe(403);
    expect((await call('GET', '/driver/products?q=' + suffix, driver.token)).json().data.map((row: { id: string }) => row.id).sort()).toEqual([nasi.id, teh.id].sort());

    // Client-side prices are ignored by design: only product ids and quantities are accepted.
    const forged = await call('POST', '/driver/orders/quote', driver.token, { service_code: 'ED_FOOD', tariff_type: 'LAMKOT', route: 'BEDA_ARAH', destination_region: 'Lamongan Kota', order_count: 1, items: [{ product_id: nasi.id, quantity: 1, price: 1 }] });
    expect(forged.statusCode).toBe(400);
    const quote = (await call('POST', '/driver/orders/quote', driver.token, { service_code: 'ED_FOOD', tariff_type: 'LAMKOT', route: 'BEDA_ARAH', destination_region: 'Lamongan Kota', order_count: 1, items: [{ product_id: nasi.id, quantity: 2 }, { product_id: teh.id, quantity: 3 }] })).json().data;
    expect(quote.product_subtotal).toBe(2 * 15000 + 3 * 4000);
    expect(quote.total_amount).toBe(quote.delivery_fee + quote.additional_charge + 42000);

    const outlet = (await call('POST', '/admin/outlets', ops.token, { area_id: areaId, name: 'Depot Sate ' + suffix, address: 'Jl. Sunan Drajat 3', region_name: 'Lamongan Kota' })).json().data;
    const request = withDriverParties({
      service_code: 'ED_FOOD', customer_name: 'Pak Hadi', customer_whatsapp: uniquePhone(), pickup: { outlet_id: outlet.id }, destination: { address: 'Perum Griya Asri B4', region_name: 'Lamongan Kota' },
      tariff_type: 'LAMKOT', route: 'BEDA_ARAH', order_count: 1, payment_method: 'CASH_COD', items: [{ product_id: nasi.id, quantity: 2 }, { product_id: teh.id, quantity: 3 }],
    });
    const unavailable = await call('POST', '/driver/orders', driver.token, { ...request, items: [{ product_id: off.id, quantity: 1 }] }, idem());
    expect(unavailable.statusCode).toBe(422);
    expect(unavailable.json().error.code).toBe('PRODUCT_NOT_FOUND');
    const wrongArea = (await call('POST', '/admin/outlets', ops.token, { area_id: otherAreaId, name: 'Depot Jauh ' + suffix, address: 'Jl. Jauh 1', region_name: 'Lamongan Kota' })).json().data;
    expect((await call('POST', '/driver/orders', driver.token, { ...request, pickup: { outlet_id: wrongArea.id } }, idem())).json().error.code).toBe('OUTLET_NOT_FOUND');

    const created = await call('POST', '/driver/orders', driver.token, request, idem());
    expect(created.statusCode).toBe(201);
    const order = created.json().data;
    expect(order.total_amount).toBe(quote.total_amount);
    expect(order.pickup).toMatchObject({ address: 'Jl. Sunan Drajat 3', outlet_name: outlet.name, outlet_id: outlet.id });
    expect(order.lines.map((line: { kind: string }) => line.kind)).toEqual(['DELIVERY_FEE', 'ADDITIONAL_CHARGE', 'PRODUCT', 'PRODUCT']);
    const [stored] = await resources.db.select().from(orders).where(eq(orders.id, order.id));
    expect(stored).toMatchObject({ subtotalAmount: 42000, totalAmount: quote.total_amount });
    const items = await resources.db.select().from(orderItems).where(eq(orderItems.orderId, order.id));
    expect(items.map((row) => [row.nameSnapshot, row.quantity, row.unitPrice, row.subtotal]).sort()).toEqual([['Es Teh ' + suffix, 3, 4000, 12000], ['Nasi Goreng ' + suffix, 2, 15000, 30000]].sort());

    // A later price change never touches an existing order.
    await call('PATCH', '/admin/products/' + nasi.id, ops.token, { price: 99000 });
    expect((await call('GET', '/driver/orders/' + order.id, driver.token)).json().data.total_amount).toBe(quote.total_amount);
    // Commission is taken from the ongkir plus biaya tambahan, never from purchases (Owner, 4 Okt 2026).
    expect(order.commission_amount).toBe(Math.round((quote.delivery_fee + quote.additional_charge) * 0.15));
  });

  it('requires either an outlet or an address for the pickup point', async () => {
    const response = await call('POST', '/driver/orders', driver.token, withDriverParties({
      service_code: 'ED_SEND', customer_name: 'Bu Sari', customer_whatsapp: uniquePhone(), pickup: {}, destination: { address: 'Perumahan Deltasari Blok C7', region_name: 'Lamongan Kota' },
      tariff_type: 'LAMKOT', route: 'BEDA_ARAH', order_count: 1, payment_method: 'CASH_COD',
    }), idem());
    expect(response.statusCode).toBe(400);
  });

  describe('find-or-create for the driver order form (Owner decision: new names go active immediately)', () => {
    it('creates a new outlet scoped to the driver\'s own area, then reuses it on a repeat name (case/space-insensitive)', async () => {
      const name = 'Warung Baru ' + suffix;
      const first = await call('POST', '/driver/outlets/resolve', driver.token, { name, address: 'Jl. Uji 1' });
      expect(first.statusCode).toBe(200);
      expect(first.json().data.status).toBe('ACTIVE');
      const again = await call('POST', '/driver/outlets/resolve', driver.token, { name: '  warung   baru ' + suffix + '  ', address: 'alamat lain' });
      expect(again.json().data.id).toBe(first.json().data.id);
      // Listed immediately for other drivers in the same area, per orders.create.own scope.
      const listed = (await call('GET', '/driver/outlets?q=' + encodeURIComponent(name), driver.token)).json().data;
      expect(listed.some((row: { id: string }) => row.id === first.json().data.id)).toBe(true);
    });

    it('scopes outlet reuse to the area: a same-named outlet in another area is a different row', async () => {
      const otherDriver = await createDriver(resources.db, otherAreaId, { bidStatus: 'ON_BID' });
      const name = 'Toko Lintas Area ' + suffix;
      const here = await call('POST', '/driver/outlets/resolve', driver.token, { name, address: 'Di sini' });
      expect(here.statusCode).toBe(200);
      const there = await call('POST', '/driver/outlets/resolve', otherDriver.token, { name, address: 'Di sana' });
      expect(there.statusCode).toBe(200);
      expect(there.json().data.id).not.toBe(here.json().data.id);
    });

    it('creates a new product with the given price and unit, then reuses it by normalized name', async () => {
      const name = 'Es Kopi Baru ' + suffix;
      const created = await call('POST', '/driver/products/resolve', driver.token, { name, price: 12000, unit: 'Porsi' });
      expect(created.statusCode).toBe(200);
      expect(created.json().data).toMatchObject({ name, price: 12000, unit: 'Porsi', status: 'ACTIVE' });
      const reused = await call('POST', '/driver/products/resolve', driver.token, { name: name.toUpperCase(), price: 999, unit: 'Pcs' });
      expect(reused.json().data.id).toBe(created.json().data.id);
      // Reusing an existing product ignores the new price/unit sent — it is not silently repriced.
      expect(reused.json().data.price).toBe(12000);
    });

    it('is only reachable by an authenticated driver, not a bare admin permission', async () => {
      expect((await call('POST', '/driver/outlets/resolve', ops.token, { name: 'Toko X', address: 'Alamat X' })).statusCode).toBe(403);
      expect((await call('POST', '/driver/products/resolve', finance.token, { name: 'Produk X', price: 1000, unit: 'Pcs' })).statusCode).toBe(403);
    });
  });
});

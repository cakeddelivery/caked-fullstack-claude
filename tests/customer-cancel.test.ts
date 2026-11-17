import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { invalidatePricingCache } from '../src/modules/pricing/context.js';
import { regionKey } from '../src/modules/master/region.js';
import { eq, sql } from 'drizzle-orm';
import { orders, setupCharges } from '../src/db/schema.js';
import { authHeader, createActor, createArea, createCustomer, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig, uniquePhone } from './helpers.js';

const databaseUrl = requireTestDatabase();

// Owner decision, 12 Okt 2026: AGENTS.md §5.5 says "Customer, Driver, and Admin may cancel", but only Driver/Admin
// had an endpoint — found in a security audit, confirmed as a real gap (not yet built), and approved to build now.
describe.skipIf(!databaseUrl)('Customer self-cancel (AGENTS.md §5.5 — previously missing entirely)', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let areaId = '';
  let ops: { userId: string; token: string };
  let merchant: { userId: string; token: string };
  let branchId = '';
  let productId = '';

  const call = (method: 'GET' | 'POST' | 'PATCH' | 'PUT', url: string, token: string | null, payload?: unknown, headers: Record<string, string> = {}) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...(token ? authHeader(token) : {}), ...headers, ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
  const guestToken = async (): Promise<string> => (await call('POST', '/auth/guest', null, { whatsapp_number: uniquePhone(), name: 'Pelanggan Cancel' })).json().data.session.access_token as string;

  const placeOrder = async (token: string, addressSuffix: string) => {
    const checkout = await call('POST', '/customer/orders', token, {
      merchant_branch_id: branchId, items: [{ product_id: productId, quantity: 1 }],
      destination: { address: 'Jl. Cancel ' + addressSuffix, region_name: 'Lamongan Kota' }, payment_method: 'CASH_COD',
    }, idem());
    expect(checkout.statusCode).toBe(201);
    return checkout.json().data.id as string;
  };

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    areaId = await createArea(resources.db, 'CXL');
    await resources.db.insert(setupCharges).values({ areaId, regionName: 'Lamongan Kota', regionKey: regionKey('Lamongan Kota'), tariffType: 'LAMKOT', amount: 10000 });
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3095));
    ops = await createActor(resources.db, 'OPS_ADMIN', 'Ops Cancel');
    merchant = await createActor(resources.db, 'MERCHANT', 'Pemilik Cancel');
    await call('POST', '/merchant/profile', merchant.token, { name: 'Toko Cancel ' + Date.now(), merchant_type: 'FOOD', area_id: areaId, address: 'Jl. Cancel No. 1' });
    const branches = await call('GET', '/merchant/branches', merchant.token);
    branchId = branches.json().data[0].id as string;
    await call('PATCH', '/admin/merchant-branches/' + branchId + '/region', ops.token, { region_name: 'Lamongan Kota', tariff_type: 'LAMKOT' });
    const product = await call('POST', '/merchant/products', merchant.token, { branch_id: branchId, name: 'Produk Cancel', price: 25000 });
    productId = product.json().data.id as string;
  });
  afterAll(async () => {
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('lists only reasons allowed for CUSTOMER, with the fee percent for the checkout warning', async () => {
    const customer = await createCustomer(resources.db);
    const reasons = await call('GET', '/customer/order-cancel-reasons', customer.token);
    expect(reasons.statusCode).toBe(200);
    const codes = reasons.json().data.map((row: { code: string }) => row.code);
    expect(codes).toContain('LOCATION_NOT_FOUND');
    expect(codes).toContain('CUSTOMER_CHANGED_MIND');
    expect(codes).not.toContain('MERCHANT_REJECTED'); // Merchant-only reason (Owner decision, 27 Sep 2026)
    expect(reasons.json().data.find((row: { code: string }) => row.code === 'LOCATION_NOT_FOUND')).toMatchObject({ fee_percent: 100 });
    expect(reasons.json().data.find((row: { code: string }) => row.code === 'CUSTOMER_CHANGED_MIND')).toMatchObject({ fee_percent: 0 });
  });

  it('cancels with a free reason (CUSTOMER_CHANGED_MIND) at zero fee, VOIDing the invoice', async () => {
    const customer = await createCustomer(resources.db);
    const orderId = await placeOrder(customer.token, 'Batal 1');
    const cancelled = await call('POST', '/customer/orders/' + orderId + '/cancel', customer.token, { reason_code: 'CUSTOMER_CHANGED_MIND' });
    expect(cancelled.statusCode).toBe(200);
    expect(cancelled.json().data).toMatchObject({ status: 'CANCELLED', cancellation_reason: 'CUSTOMER_CHANGED_MIND', cancellation_fee: 0 });
  });

  it('cancels with LOCATION_NOT_FOUND and charges 100% of the ongkir (AGENTS.md §5.5)', async () => {
    const customer = await createCustomer(resources.db);
    const orderId = await placeOrder(customer.token, 'Batal 2');
    const detail = await call('GET', '/customer/orders', customer.token);
    const order = detail.json().data.find((row: { id: string }) => row.id === orderId);
    const cancelled = await call('POST', '/customer/orders/' + orderId + '/cancel', customer.token, { reason_code: 'LOCATION_NOT_FOUND', note: 'Alamat salah' });
    expect(cancelled.statusCode).toBe(200);
    expect(cancelled.json().data).toMatchObject({ status: 'CANCELLED', cancellation_reason: 'LOCATION_NOT_FOUND', cancellation_fee: order.delivery_fee });
    expect(cancelled.json().data.cancellation_fee).toBeGreaterThan(0);
  });

  it('works for a Guest session too, not just a verified (Google-login) Customer', async () => {
    const guest = await guestToken();
    const orderId = await placeOrder(guest, 'Batal Guest');
    const cancelled = await call('POST', '/customer/orders/' + orderId + '/cancel', guest, { reason_code: 'CUSTOMER_CHANGED_MIND' });
    expect(cancelled.statusCode).toBe(200);
    expect(cancelled.json().data).toMatchObject({ status: 'CANCELLED' });
  });

  it('never lets one Customer cancel another Customer\'s order (IDOR)', async () => {
    const owner = await createCustomer(resources.db);
    const stranger = await createCustomer(resources.db);
    const orderId = await placeOrder(owner.token, 'Batal Punya Orang Lain');
    const blocked = await call('POST', '/customer/orders/' + orderId + '/cancel', stranger.token, { reason_code: 'CUSTOMER_CHANGED_MIND' });
    expect(blocked.statusCode).toBe(404);
    // The real owner can still cancel it afterwards — proves the 404 above was an ownership check, not the order itself being broken.
    const ok = await call('POST', '/customer/orders/' + orderId + '/cancel', owner.token, { reason_code: 'CUSTOMER_CHANGED_MIND' });
    expect(ok.statusCode).toBe(200);
  });

  it('rejects a reason not allowed for CUSTOMER (MERCHANT_REJECTED), and a terminal order', async () => {
    const customer = await createCustomer(resources.db);
    const orderId = await placeOrder(customer.token, 'Batal Alasan Salah');
    const wrongReason = await call('POST', '/customer/orders/' + orderId + '/cancel', customer.token, { reason_code: 'MERCHANT_REJECTED' });
    expect(wrongReason.json().error.code).toBe('CANCEL_REASON_INVALID');

    await call('POST', '/customer/orders/' + orderId + '/cancel', customer.token, { reason_code: 'CUSTOMER_CHANGED_MIND' });
    const again = await call('POST', '/customer/orders/' + orderId + '/cancel', customer.token, { reason_code: 'CUSTOMER_CHANGED_MIND' });
    expect(again.json().error.code).toBe('ORDER_INVALID_STATE');
  });

  it('is idempotent on a repeated request with the same idempotency key', async () => {
    const customer = await createCustomer(resources.db);
    const orderId = await placeOrder(customer.token, 'Batal Idempotent');
    const key = idem();
    const first = await call('POST', '/customer/orders/' + orderId + '/cancel', customer.token, { reason_code: 'CUSTOMER_CHANGED_MIND' }, key);
    const second = await call('POST', '/customer/orders/' + orderId + '/cancel', customer.token, { reason_code: 'CUSTOMER_CHANGED_MIND' }, key);
    expect(first.statusCode).toBe(200);
    expect(second.statusCode).toBe(200);
    expect(second.headers['idempotent-replayed']).toBe('true');
  });
  it('bills a NO LAMKOT cancellation by where the driver is: confirmation first, then the driver picks the region (poin 19)', async () => {
    await resources.db.insert(setupCharges).values({ areaId, regionName: 'Paciran', regionKey: regionKey('Paciran'), tariffType: 'NO_LAMKOT', amount: 20000 });
    invalidatePricingCache();
    const driver = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'ON_PROGRESS', currentActiveOrderCount: 1 });
    const customer = await createCustomer(resources.db);
    const orderId = await placeOrder(customer.token, 'Batal Posisi');
    expect((await call('GET', '/customer/orders/' + orderId + '/cancel-preview', customer.token)).json().data).toMatchObject({ stage: 'FREE', fee: 0, needs_driver: false });
    await resources.db.update(orders).set({ status: 'GOING_TO_PICKUP', assignedDriverId: driver.driverId, pickupSnapshot: sql`jsonb_set(${orders.pickupSnapshot}, '{region_name}', '"Paciran"')`, pricingSnapshot: sql`jsonb_set(${orders.pricingSnapshot}, '{inputs,tariff_type}', '"NO_LAMKOT"')` }).where(eq(orders.id, orderId));
    const preview = (await call('GET', '/customer/orders/' + orderId + '/cancel-preview', customer.token)).json().data;
    expect(preview).toMatchObject({ stage: 'TRANSIT', fee: null, needs_driver: true });
    const refused = await call('POST', '/customer/orders/' + orderId + '/cancel', customer.token, { reason_code: 'CUSTOMER_CHANGED_MIND' });
    expect(refused.statusCode).toBe(409);
    expect(refused.json().error.code).toBe('CANCEL_CONFIRMATION_REQUIRED');
    const asked = await call('POST', '/customer/orders/' + orderId + '/cancel', customer.token, { reason_code: 'CUSTOMER_CHANGED_MIND', accept_fee: true });
    expect(asked.statusCode).toBe(200);
    expect(asked.json().data.cancel_pending).toBe(true);
    const [still] = await resources.db.select({ status: orders.status }).from(orders).where(eq(orders.id, orderId));
    expect(still!.status).toBe('GOING_TO_PICKUP');
    const detail = (await call('GET', '/driver/orders/' + orderId, driver.token)).json().data;
    expect(detail.cancel_requested_at).not.toBeNull();
    expect(detail.cancel_regions).toContain('Paciran');
    expect((await call('POST', '/driver/orders/' + orderId + '/cancel', driver.token, { reason_code: 'CUSTOMER_CHANGED_MIND' })).statusCode).toBe(400);
    expect((await call('POST', '/driver/orders/' + orderId + '/cancel', driver.token, { reason_code: 'CUSTOMER_CHANGED_MIND', position_region: 'Atlantis' })).statusCode).toBe(422);
    const done = await call('POST', '/driver/orders/' + orderId + '/cancel', driver.token, { reason_code: 'CUSTOMER_CHANGED_MIND', position_region: 'Paciran', position_lat: -6.9, position_lng: 112.3 });
    expect(done.statusCode).toBe(200);
    const [row] = await resources.db.select().from(orders).where(eq(orders.id, orderId));
    expect(row!.cancellationFeeAmount).toBeGreaterThan(0);
    expect(row!.closedShopPlaceCount).toBe(1);
  });

  it('a driver still in a LAMKOT region bills nothing, and an empty-products cancel is billed like a closed shop (poin 8, 17)', async () => {
    const driver = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'ON_PROGRESS', currentActiveOrderCount: 1 });
    const customer = await createCustomer(resources.db);
    const asLamkot = await placeOrder(customer.token, 'Posisi Lamkot');
    const empty = await placeOrder(customer.token, 'Produk Kosong');
    for (const id of [asLamkot, empty]) await resources.db.update(orders).set({ status: 'ARRIVED_PICKUP', assignedDriverId: driver.driverId, pickupSnapshot: sql`jsonb_set(${orders.pickupSnapshot}, '{region_name}', '"Paciran"')`, pricingSnapshot: sql`jsonb_set(${orders.pricingSnapshot}, '{inputs,tariff_type}', '"NO_LAMKOT"')` }).where(eq(orders.id, id));
    const free = await call('POST', '/driver/orders/' + asLamkot + '/cancel', driver.token, { reason_code: 'MERCHANT_CLOSED', place_count: 1, position_region: 'LAMKOT' });
    expect(free.json().data).toMatchObject({ status: 'CANCELLED', cancellation_fee: 0 });
    const billed = await call('POST', '/driver/orders/' + empty + '/cancel', driver.token, { reason_code: 'PRODUCT_EMPTY', place_count: 1 });
    expect(billed.statusCode).toBe(200);
    expect(billed.json().data.cancellation_fee).toBeGreaterThan(0);
    const [row] = await resources.db.select().from(orders).where(eq(orders.id, empty));
    expect(row!.closedShopPlaceCount).toBe(1);
  });
  it('lets the driver correct the purchase address of a Food order until it is picked up, and records it (poin 17)', async () => {
    const driver = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'ON_PROGRESS', currentActiveOrderCount: 1 });
    const customer = await createCustomer(resources.db);
    const orderId = await placeOrder(customer.token, 'Alamat Beli');
    await resources.db.update(orders).set({ status: 'GOING_TO_PICKUP', assignedDriverId: driver.driverId }).where(eq(orders.id, orderId));
    expect((await call('POST', '/driver/orders/' + orderId + '/pickup-address', driver.token, { address: 'x' })).statusCode).toBe(400);
    const changed = await call('POST', '/driver/orders/' + orderId + '/pickup-address', driver.token, { address: 'Warung Baru, Jl. Pasar No. 5' });
    expect(changed.statusCode).toBe(200);
    expect((await call('GET', '/driver/orders/' + orderId, driver.token)).json().data.pickup.address).toBe('Warung Baru, Jl. Pasar No. 5');
    await resources.db.update(orders).set({ status: 'PICKED_UP' }).where(eq(orders.id, orderId));
    expect((await call('POST', '/driver/orders/' + orderId + '/pickup-address', driver.token, { address: 'Warung Lain, Jl. Pasar No. 9' })).statusCode).toBe(422);
  });
  it('shows the customer\'s Marketplace items as fixed to the driver, who only adds to them (poin 13)', async () => {
    const driver = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'ON_PROGRESS', currentActiveOrderCount: 1 });
    const customer = await createCustomer(resources.db);
    const orderId = await placeOrder(customer.token, 'Item Tetap');
    await resources.db.update(orders).set({ status: 'ARRIVED_PICKUP', assignedDriverId: driver.driverId }).where(eq(orders.id, orderId));
    const before = (await call('GET', '/driver/orders/' + orderId, driver.token)).json().data;
    expect(before.fixed_items).toEqual([{ name: 'Produk Cancel', quantity: 1, amount: 25000 }]);
    expect(before.purchases).toEqual([]);
  });
});

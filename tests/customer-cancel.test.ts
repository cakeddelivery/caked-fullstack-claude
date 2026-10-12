import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { regionKey } from '../src/modules/master/region.js';
import { setupCharges } from '../src/db/schema.js';
import { authHeader, createActor, createArea, createCustomer, idem, prepareDatabase, requireTestDatabase, testConfig, uniquePhone } from './helpers.js';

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
});

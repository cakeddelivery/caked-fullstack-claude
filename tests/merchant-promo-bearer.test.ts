import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { merchants, orders, setupCharges } from '../src/db/schema.js';
import { runWeeklyMerchantSettlement } from '../src/modules/finance/merchant-settlement.js';
import { regionKey } from '../src/modules/master/region.js';
import { authHeader, createActor, createArea, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig, tinyJpeg, uniquePhone } from './helpers.js';

const databaseUrl = requireTestDatabase();
const CHAIN = ['GOING_TO_PICKUP', 'ARRIVED_PICKUP', 'PICKED_UP', 'GOING_TO_CUSTOMER', 'ARRIVED_CUSTOMER', 'COMPLETED'];

/** Cak Ed, 22 Des 2026: a promo made by the Merchant is paid by the Merchant. The driver pays the store the shopping minus the promo, so what they collect still leaves the full ongkir. */
describe.skipIf(!databaseUrl)('Promo Merchant ditanggung Merchant', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let areaId = ''; let guest = ''; let branchId = ''; let merchantId = '';
  let ops: { token: string }; let merchant: { token: string }; let owner: { userId: string };
  let meal = ''; let drink = '';
  const call = (method: 'GET' | 'POST' | 'PATCH', url: string, token: string | null, payload?: unknown) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...(token ? authHeader(token) : {}), ...idem(), ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });

  async function assignedOrder(productId: string, payment: 'CASH_COD' | 'BANK_TRANSFER' = 'CASH_COD') {
    const checkout = await call('POST', '/customer/orders', guest, {
      merchant_branch_id: branchId, items: [{ product_id: productId, quantity: 1 }],
      destination: { address: 'Jl. Promo Toko No. 2', region_name: 'Lamongan Kota' }, payment_method: payment, ...(payment === 'BANK_TRANSFER' ? { payment_proof: tinyJpeg(6) } : {}),
    });
    expect(checkout.statusCode, checkout.body).toBe(201);
    const id = checkout.json().data.id as string;
    const driver = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', balanceAmount: 200_000 });
    expect((await call('POST', '/admin/orders/' + id + '/assign-driver', ops.token, { driver_id: driver.driverId })).statusCode).toBe(200);
    return { id, driver, order: (await call('GET', '/driver/orders/' + id, driver.token)).json().data };
  }
  const withPromo = async (promo: Record<string, unknown>, run: () => Promise<void>) => {
    const created = await call('POST', '/merchant/promos', merchant.token, { branch_id: branchId, ...promo });
    expect(created.statusCode, created.body).toBe(200);
    try { await run(); } finally { await call('PATCH', '/merchant/promos/' + created.json().data.id, merchant.token, { status: 'INACTIVE' }); }
  };

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    areaId = await createArea(resources.db, 'PMB');
    await resources.db.insert(setupCharges).values({ areaId, regionName: 'Lamongan Kota', regionKey: regionKey('Lamongan Kota'), tariffType: 'LAMKOT', amount: 8000 });
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3133));
    ops = await createActor(resources.db, 'OPS_ADMIN', 'Ops Promo Toko');
    owner = await createActor(resources.db, 'OWNER', 'Owner Promo Toko');
    merchant = await createActor(resources.db, 'MERCHANT', 'Pemilik Promo Toko');
    await call('POST', '/merchant/profile', merchant.token, { name: 'Warung Promo ' + Date.now(), merchant_type: 'FOOD', area_id: areaId, address: 'Jl. Promo No. 1' });
    merchantId = (await call('GET', '/merchant/profile', merchant.token)).json().data.id as string;
    branchId = (await call('GET', '/merchant/branches', merchant.token)).json().data[0].id as string;
    await call('PATCH', '/admin/merchant-branches/' + branchId + '/region', ops.token, { region_name: 'Lamongan Kota', tariff_type: 'LAMKOT' });
    const product = async (name: string, price: number) => (await call('POST', '/merchant/products', merchant.token, { branch_id: branchId, name, price })).json().data.id as string;
    meal = await product('Nasi Boranan', 30_000); drink = await product('Es Teh', 3_000);
    guest = (await call('POST', '/auth/guest', null, { whatsapp_number: uniquePhone(), name: 'Pelanggan Promo' })).json().data.session.access_token as string;
  }, 60_000);
  afterAll(async () => { await app?.close(); await resources.client.end(); rmSync(storageDir, { recursive: true, force: true }); });

  it('menyuruh driver membayar toko sebesar belanja dikurangi promo, dan toko melihat angka yang sama', async () => {
    await withPromo({ name: 'Hemat 5rb', discount_type: 'FIXED', discount_amount: 5_000 }, async () => {
      const { id, order } = await assignedOrder(meal);
      expect(order).toMatchObject({ product_subtotal: 30_000, promo_discount: 5_000, total_amount: 33_000, store_payable: 25_000 });
      expect(order.total_amount - order.store_payable).toBe(order.delivery_fee);
      expect((await call('GET', '/merchant/orders/' + id, merchant.token)).json().data).toMatchObject({ product_subtotal: 30_000, promo_discount: 5_000, store_payable: 25_000 });
    });
  });

  it('tanpa promo, toko menerima harga belanja penuh', async () => {
    const { order } = await assignedOrder(meal);
    expect(order).toMatchObject({ promo_discount: 0, store_payable: 30_000 });
  });

  it('memotong ongkir paling banyak sebesar belanja, karena toko tidak bisa membayar lebih dari yang dijualnya', async () => {
    await withPromo({ name: 'Gratis Ongkir 6rb', discount_type: 'FREE_ONGKIR', discount_amount: 6_000 }, async () => {
      expect((await assignedOrder(meal)).order).toMatchObject({ promo_discount: 6_000, store_payable: 24_000, total_amount: 32_000 });
      expect((await assignedOrder(drink)).order).toMatchObject({ promo_discount: 3_000, store_payable: 0, total_amount: 8_000 });
    });
  });

  it('menghitung penjualan toko dari uang yang benar-benar diterima, di ringkasan dan penyelesaian mingguan', async () => {
    await withPromo({ name: 'Hemat 5rb Lagi', discount_type: 'FIXED', discount_amount: 5_000 }, async () => {
      const { id, driver } = await assignedOrder(meal);
      for (const step of CHAIN) expect((await call('POST', '/driver/orders/' + id + '/progress', driver.token, { progress_type: step })).statusCode).toBe(200);
      const summary = (await call('GET', '/merchant/finance-summary', merchant.token)).json().data;
      expect(summary).toMatchObject({ order_count: 1, gross_sales: 25_000 });
      expect(summary.net_amount).toBe(25_000 - summary.admin_fee_total);
      await runWeeklyMerchantSettlement(resources.db, { now: new Date(Date.now() + 7 * 86_400_000), trigger: 'MANUAL', runBy: owner.userId, requestId: 'promo-bearer' });
      const [row] = await resources.db.select({ balance: merchants.balanceAmount }).from(merchants).where(eq(merchants.id, merchantId));
      expect(row!.balance).toBe(25_000 - summary.admin_fee_total);
    });
  });

  it('Klaim Transfer mengganti belanja yang benar dibayar driver ke toko, tanpa promo', async () => {
    await withPromo({ name: 'Hemat 5rb', discount_type: 'FIXED', discount_amount: 5_000 }, async () => {
      const { id, driver, order } = await assignedOrder(meal, 'BANK_TRANSFER');
      await resources.db.update(orders).set({ status: 'COMPLETED', completedAt: new Date() }).where(eq(orders.id, id));
      const claim = await call('POST', '/driver/claims', driver.token, { order_ids: [id] });
      expect(claim.statusCode, claim.body).toBe(201);
      expect(claim.json().data.total_amount).toBe(order.store_payable + order.delivery_fee);
    });
  });
});

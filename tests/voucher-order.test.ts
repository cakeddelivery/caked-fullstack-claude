import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { invoiceItems, invoices, orders, payments, rewardRedemptions, setupCharges, vouchers } from '../src/db/schema.js';
import { regionKey } from '../src/modules/master/region.js';
import { authHeader, createActor, createArea, createCustomer, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig, tinyJpeg, withDriverParties } from './helpers.js';

const databaseUrl = requireTestDatabase();

/** Audit 22 Des 2026: a voucher is granted at checkout, but the ongkir can still change on the road (Ganti Alamat, Ganti Outlet, koreksi admin). */
describe.skipIf(!databaseUrl)('Voucher Potongan Ongkir pada order yang ongkirnya berubah', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  const db = resources.db;
  const far = 'Vocer Jauh ' + Date.now(); const near = 'Vocer Dekat ' + Date.now();
  let app: Awaited<ReturnType<typeof buildApp>>;
  let areaId = '';
  let owner: { token: string }; let ops: { token: string };
  const call = (method: 'GET' | 'POST', url: string, token: string, payload?: unknown) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...authHeader(token), ...idem(), ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
  const orderRow = async (id: string) => (await db.select().from(orders).where(eq(orders.id, id)))[0]!;

  /** A customer with a saved voucher, and a driver who takes their Ed Send order to the far region. */
  async function voucherOrder(amount: number) {
    const batchId = (await call('POST', '/admin/vouchers/batches', owner.token, { kind: 'PERSONAL', name: 'Kartu Uji Order', amount, validity_days: 30, quota: 1 })).json().data.id as string;
    const [voucher] = await db.select().from(vouchers).where(eq(vouchers.batchId, batchId));
    const customer = await createCustomer(db);
    expect((await call('POST', '/customer/vouchers/claim', customer.token, { code: voucher!.code })).statusCode).toBe(200);
    const driver = await createDriver(db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY', balanceAmount: 200_000 });
    const created = await call('POST', '/driver/orders', driver.token, withDriverParties({
      service_code: 'ED_SEND', customer_name: 'Bu Vocer', customer_whatsapp: customer.whatsappNumber, pickup: { address: 'Toko Berkah, Jl. Lamongrejo 12' },
      destination: { address: 'Perumahan Vocer Blok A1', region_name: far }, tariff_type: 'LAMKOT', route: 'BEDA_ARAH', order_count: 1, payment_method: 'CASH_COD',
    }));
    expect(created.statusCode, created.body).toBe(201);
    return { driver, id: created.json().data.id as string };
  }
  const move = (token: string, id: string, region: string) => call('POST', '/driver/orders/' + id + '/places/change', token, { target: 'DESTINATION', place_index: 0, reason: 'PINDAH_PELANGGAN', address: 'Jl. Vocer Pindah No. 3', region_name: region, photo: tinyJpeg(7) });

  beforeAll(async () => {
    await prepareDatabase(db);
    areaId = await createArea(db, 'VOR');
    await db.insert(setupCharges).values([[far, 30_000], [near, 8_000]].map(([regionName, amount]) => ({ areaId, regionName: String(regionName), regionKey: regionKey(String(regionName)), tariffType: 'LAMKOT', amount: Number(amount) })));
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3129));
    owner = await createActor(db, 'OWNER', 'Owner Vocer Order');
    ops = await createActor(db, 'OPS_ADMIN', 'Ops Vocer Order');
  }, 60_000);
  afterAll(async () => { await app?.close(); await resources.client.end(); rmSync(storageDir, { recursive: true, force: true }); });

  it('memotong paling banyak sebesar ongkir yang baru, jadi alamat bisa pindah ke region yang lebih murah', async () => {
    const { driver, id } = await voucherOrder(50_000);
    const before = await orderRow(id);
    expect(before.rewardDiscountAmount).toBeGreaterThan(8_000);
    const moved = await move(driver.token, id, near);
    expect(moved.statusCode, moved.body).toBe(200);
    const after = await orderRow(id);
    expect(after.deliveryFeeAmount).toBeLessThan(before.deliveryFeeAmount);
    expect(after.rewardDiscountAmount).toBe(after.deliveryFeeAmount + after.additionalChargeAmount);
    expect(after.totalAmount).toBe(after.subtotalAmount);
    // Invoice, payment and the reward report follow the smaller discount.
    const [invoice] = await db.select().from(invoices).where(eq(invoices.orderId, id));
    const lines = await db.select().from(invoiceItems).where(eq(invoiceItems.invoiceId, invoice!.id));
    expect(lines.filter((line) => line.kind === 'DISCOUNT').map((line) => line.amount)).toEqual([after.rewardDiscountAmount]);
    expect((await db.select().from(payments).where(eq(payments.orderId, id)))[0]!.amount).toBe(after.totalAmount);
    expect((await db.select().from(rewardRedemptions).where(eq(rewardRedemptions.orderId, id)))[0]!.discountAmount).toBe(after.rewardDiscountAmount);

    // Back to the dear region: the customer gets the discount granted at checkout again, not the reduced one.
    expect((await move(driver.token, id, far)).statusCode).toBe(200);
    expect((await orderRow(id)).rewardDiscountAmount).toBe(before.rewardDiscountAmount);
  });

  it('koreksi ongkir order selesai oleh Admin OPS tidak membuat total di bawah nol', async () => {
    const { driver, id } = await voucherOrder(50_000);
    for (const step of ['GOING_TO_PICKUP', 'ARRIVED_PICKUP', 'PICKED_UP', 'GOING_TO_CUSTOMER', 'ARRIVED_CUSTOMER', 'COMPLETED']) expect((await call('POST', '/driver/orders/' + id + '/progress', driver.token, { progress_type: step })).statusCode).toBe(200);
    const corrected = await call('POST', '/admin/orders/' + id + '/correct-completed', ops.token, { delivery_fee: 8_000, reason: 'Salah region tujuan' });
    expect(corrected.statusCode, corrected.body).toBe(200);
    // A correction above the free limit waits for a second person.
    const reviewed = await call('POST', '/admin/orders/' + id + '/correction-review', owner.token, { decision: 'APPROVE' });
    expect(reviewed.statusCode, reviewed.body).toBe(200);
    const after = await orderRow(id);
    expect(after.deliveryFeeAmount).toBe(8_000);
    expect(after.totalAmount).toBe(after.subtotalAmount);
  });
});

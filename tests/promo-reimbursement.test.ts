import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { driverBalanceEntries, drivers, orderEvents, orders, setupCharges, vouchers } from '../src/db/schema.js';
import { autoCompleteOpenOrders } from '../src/modules/orders/auto-complete.js';
import { regionKey } from '../src/modules/master/region.js';
import { businessDate } from '../src/shared/time.js';
import { authHeader, createActor, createArea, createCustomer, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig, tinyJpeg, withDriverParties } from './helpers.js';

const databaseUrl = requireTestDatabase();

/** Cak Ed, 22 Des 2026: the driver collects the ongkir minus the voucher, prize or Gratis Ongkir, so the company puts that discount on the driver's saldo when the order is done. */
describe.skipIf(!databaseUrl)('Potongan ongkir diganti ke saldo driver', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  const db = resources.db;
  const far = 'Ganti Jauh ' + Date.now(); const near = 'Ganti Dekat ' + Date.now();
  let app: Awaited<ReturnType<typeof buildApp>>;
  let areaId = '';
  let owner: { token: string }; let ops: { token: string };
  const call = (method: 'GET' | 'POST', url: string, token: string, payload?: unknown) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...authHeader(token), ...idem(), ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
  const orderRow = async (id: string) => (await db.select().from(orders).where(eq(orders.id, id)))[0]!;

  /** A customer with a saved voucher, and a driver who takes their Ed Send order to the far region. */
  async function voucherOrder(amount: number, payment: 'CASH_COD' | 'BANK_TRANSFER' = 'CASH_COD') {
    const batchId = (await call('POST', '/admin/vouchers/batches', owner.token, { kind: 'PERSONAL', name: 'Kartu Uji Order', amount, validity_days: 30, quota: 1 })).json().data.id as string;
    const [voucher] = await db.select().from(vouchers).where(eq(vouchers.batchId, batchId));
    const customer = await createCustomer(db);
    expect((await call('POST', '/customer/vouchers/claim', customer.token, { code: voucher!.code })).statusCode).toBe(200);
    const driver = await createDriver(db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY', balanceAmount: 200_000 });
    const created = await call('POST', '/driver/orders', driver.token, withDriverParties({
      service_code: 'ED_SEND', customer_name: 'Bu Vocer', customer_whatsapp: customer.whatsappNumber, pickup: { address: 'Toko Berkah, Jl. Lamongrejo 12' },
      destination: { address: 'Perumahan Vocer Blok A1', region_name: far }, tariff_type: 'LAMKOT', route: 'BEDA_ARAH', order_count: 1, payment_method: payment, ...(payment === 'BANK_TRANSFER' ? { payment_proof: tinyJpeg(4) } : {}),
    }));
    expect(created.statusCode, created.body).toBe(201);
    return { driver, id: created.json().data.id as string };
  }

  beforeAll(async () => {
    await prepareDatabase(db);
    areaId = await createArea(db, 'PRM');
    await db.insert(setupCharges).values([[far, 30_000], [near, 8_000]].map(([regionName, amount]) => ({ areaId, regionName: String(regionName), regionKey: regionKey(String(regionName)), tariffType: 'LAMKOT', amount: Number(amount) })));
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3131));
    owner = await createActor(db, 'OWNER', 'Owner Ganti Potongan');
    ops = await createActor(db, 'OPS_ADMIN', 'Ops Ganti Potongan');
  }, 60_000);
  afterAll(async () => { await app?.close(); await resources.client.end(); rmSync(storageDir, { recursive: true, force: true }); });

  const complete = async (token: string, id: string, extra: Record<string, unknown> = {}) => {
    for (const step of ['GOING_TO_PICKUP', 'ARRIVED_PICKUP', 'PICKED_UP', 'GOING_TO_CUSTOMER', 'ARRIVED_CUSTOMER', 'COMPLETED']) {
      const pressed = await call('POST', '/driver/orders/' + id + '/progress', token, { progress_type: step, ...(step === 'COMPLETED' ? extra : {}) });
      expect(pressed.statusCode, step + ' ' + pressed.body).toBe(200);
    }
  };
  /** Every saldo movement of one order, oldest first. */
  const entriesOf = (id: string) => db.select({ driverId: driverBalanceEntries.driverId, type: driverBalanceEntries.entryType, amount: driverBalanceEntries.amount, metadata: driverBalanceEntries.metadata }).from(driverBalanceEntries)
    .where(eq(driverBalanceEntries.orderId, id)).orderBy(asc(driverBalanceEntries.createdAt));
  const sum = (rows: { amount: number }[]) => rows.reduce((total, row) => total + row.amount, 0);
  const report = async () => (await call('GET', '/admin/reports?type=laba-rugi&date_from=' + businessDate() + '&date_to=' + businessDate(), owner.token)).json().data as { net: number; reward_expense: number; components: { key: string; amount: number }[] };
  const trial = async () => (await call('GET', '/admin/accounting/trial-balance?date_from=' + businessDate() + '&date_to=' + businessDate(), owner.token)).json().data as { totals: { balanced: boolean }; accounts: { code: string; closing: number }[] };
  const promoOf = (data: Awaited<ReturnType<typeof report>>) => data.components.find((row) => row.key === 'PROMO_ONGKIR')?.amount;
  const accountOf = (data: Awaited<ReturnType<typeof trial>>, code: string) => data.accounts.find((row) => row.code === code)?.closing ?? 0;

  it('menambah saldo driver sebesar potongan ketika order selesai', async () => {
    const { driver, id } = await voucherOrder(10_000);
    await complete(driver.token, id);
    const order = await orderRow(id);
    expect(order.rewardDiscountAmount).toBe(10_000);
    expect((await entriesOf(id)).map((row) => [row.type, row.amount])).toEqual([['PROMO_REIMBURSEMENT', 10_000], ['ORDER_COMMISSION', -order.commissionAmount]]);
    const [saldo] = await db.select({ balance: drivers.balanceAmount }).from(drivers).where(eq(drivers.id, driver.driverId));
    expect(saldo!.balance).toBe(200_000 - order.commissionAmount + 10_000);
  });

  it('tidak diganti dua kali pada order transfer: Klaim Transfer hanya membayar uang yang benar ditransfer pelanggan', async () => {
    const { driver, id } = await voucherOrder(10_000, 'BANK_TRANSFER');
    await complete(driver.token, id);
    const order = await orderRow(id);
    expect((await entriesOf(id)).filter((row) => row.type === 'PROMO_REIMBURSEMENT').map((row) => row.amount)).toEqual([10_000]);
    const eligible = (await call('GET', '/driver/claims/eligible', driver.token)).json().data as { items: { amount: number }[]; total_amount: number };
    expect(eligible).toMatchObject({ items: [{ amount: order.totalAmount }], total_amount: order.totalAmount });
    const claim = await call('POST', '/driver/claims', driver.token, { order_ids: [id] });
    expect(claim.statusCode, claim.body).toBe(201);
    // Transfer from the customer plus the discount on the saldo is the whole ongkir and charge.
    expect(claim.json().data.total_amount + 10_000).toBe(order.deliveryFeeAmount + order.additionalChargeAmount);
  });

  it('order transfer yang selesai sebelum aturan ini, tanpa ganti potongan di saldo, tetap diklaim penuh', async () => {
    const { driver, id } = await voucherOrder(10_000, 'BANK_TRANSFER');
    await complete(driver.token, id);
    await db.delete(driverBalanceEntries).where(and(eq(driverBalanceEntries.orderId, id), eq(driverBalanceEntries.entryType, 'PROMO_REIMBURSEMENT')));
    const order = await orderRow(id);
    const claim = await call('POST', '/driver/claims', driver.token, { order_ids: [id] });
    expect(claim.json().data.total_amount).toBe(order.totalAmount + 10_000);
  });

  it('order transfer yang seluruh ongkirnya dipotong tidak punya apa-apa untuk diklaim', async () => {
    const { driver, id } = await voucherOrder(50_000, 'BANK_TRANSFER');
    await complete(driver.token, id);
    expect((await orderRow(id)).totalAmount).toBe(0);
    expect((await call('GET', '/driver/claims/eligible', driver.token)).json().data.items).toEqual([]);
    expect((await call('POST', '/driver/claims', driver.token, { order_ids: [id] })).json().error.code).toBe('CLAIM_ORDER_INVALID');
  });

  it('tidak menambah apa pun untuk order tanpa potongan', async () => {
    const { driver, id } = await voucherOrder(10_000);
    const { totalAmount } = await orderRow(id);
    await db.update(orders).set({ rewardDiscountAmount: 0, totalAmount: totalAmount + 10_000 }).where(eq(orders.id, id));
    await complete(driver.token, id);
    expect((await entriesOf(id)).map((row) => row.type)).toEqual(['ORDER_COMMISSION']);
  });

  it('dibagi seperti ongkir pada order Boncengan', async () => {
    const { driver, id } = await voucherOrder(10_000);
    const partner = await createDriver(db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY', balanceAmount: 200_000 });
    await db.update(orders).set({ boncenganDriverId: partner.driverId, boncenganMainPercent: 60 }).where(eq(orders.id, id));
    await complete(driver.token, id);
    const promo = (await entriesOf(id)).filter((row) => row.type === 'PROMO_REIMBURSEMENT');
    expect(new Map(promo.map((row) => [row.driverId, row.amount]))).toEqual(new Map([[driver.driverId, 6_000], [partner.driverId, 4_000]]));
    const view = (await call('GET', '/driver/orders/' + id, driver.token)).json().data as { boncengan_split: { main: { promo: number }; partner: { promo: number } } };
    expect([view.boncengan_split.main.promo, view.boncengan_split.partner.promo]).toEqual([6_000, 4_000]);
  });

  it('ikut diganti pada order yang diselesaikan sistem pukul 23.59', async () => {
    const { driver, id } = await voucherOrder(10_000);
    expect(await autoCompleteOpenOrders(db, [driver.driverId], 'uji-ganti-potongan')).toBe(1);
    expect((await entriesOf(id)).filter((row) => row.type === 'PROMO_REIMBURSEMENT').map((row) => row.amount)).toEqual([10_000]);
  });

  it('mengikuti koreksi order selesai, juga ketika dikoreksi dua kali', async () => {
    const { driver, id } = await voucherOrder(50_000);
    await complete(driver.token, id);
    const correct = async (fee: number) => {
      const asked = await call('POST', '/admin/orders/' + id + '/correct-completed', ops.token, { delivery_fee: fee, reason: 'Salah region tujuan' });
      expect(asked.statusCode, asked.body).toBe(200);
      if ((await orderRow(id)).deliveryFeeAmount !== fee) {
        const reviewed = await call('POST', '/admin/orders/' + id + '/correction-review', owner.token, { decision: 'APPROVE' });
        expect(reviewed.statusCode, reviewed.body).toBe(200);
      }
      const order = await orderRow(id);
      expect(order.deliveryFeeAmount).toBe(fee);
      return order;
    };
    for (const fee of [8_000, 12_000]) {
      const order = await correct(fee);
      const rows = await entriesOf(id);
      const isPromo = (row: (typeof rows)[number]) => row.type === 'PROMO_REIMBURSEMENT' || 'promo_before' in (row.metadata as object);
      expect(sum(rows.filter(isPromo))).toBe(order.rewardDiscountAmount);
      expect(-sum(rows.filter((row) => !isPromo(row)))).toBe(order.commissionAmount);
    }
  });

  it('tercatat sebagai beban promosi di Laba Rugi dan Jurnal, termasuk selisih koreksi', async () => {
    const [pnlBefore, booksBefore] = [await report(), await trial()];
    const { driver, id } = await voucherOrder(50_000);
    await complete(driver.token, id);
    await call('POST', '/admin/orders/' + id + '/correct-completed', ops.token, { delivery_fee: 8_000, reason: 'Salah region tujuan' });
    await call('POST', '/admin/orders/' + id + '/correction-review', owner.token, { decision: 'APPROVE' });
    const order = await orderRow(id);
    expect(order.deliveryFeeAmount).toBe(8_000);
    const [pnl, books] = [await report(), await trial()];
    expect(promoOf(pnl)! - (promoOf(pnlBefore) ?? 0)).toBe(order.rewardDiscountAmount);
    expect(pnl.reward_expense - pnlBefore.reward_expense).toBe(order.rewardDiscountAmount);
    expect(books.totals.balanced).toBe(true);
    expect(accountOf(books, '6-1900') - accountOf(booksBefore, '6-1900')).toBe(order.rewardDiscountAmount);
    expect(accountOf(books, '9-1000')).toBe(accountOf(booksBefore, '9-1000'));
    // The clicked line shows the same money, order by order.
    const detail = (await call('GET', '/admin/reports/laba-rugi/detail?component=PROMO_ONGKIR&date_from=' + businessDate() + '&date_to=' + businessDate(), owner.token)).json().data as { total_amount: number; rows: { reference: string }[] };
    expect(detail.total_amount).toBe(promoOf(pnl));
    expect(detail.rows.map((row) => row.reference)).toContain(order.orderCode);
  });

  it('memotong komisi Ed-Random sesuai biaya akhirnya, yang baru dihitung saat order selesai', async () => {
    const { driver, id } = await voucherOrder(10_000);
    for (const step of ['GOING_TO_PICKUP', 'ARRIVED_PICKUP', 'PICKED_UP', 'GOING_TO_CUSTOMER', 'ARRIVED_CUSTOMER']) expect((await call('POST', '/driver/orders/' + id + '/progress', driver.token, { progress_type: step })).statusCode).toBe(200);
    const before = await orderRow(id);
    await db.update(orders).set({ pricingSnapshot: { ...(before.pricingSnapshot as object), service: { code: 'ED_RANDOM' } } }).where(eq(orders.id, id));
    // Two hours of work: the duration charge only appears when the order is finished.
    await db.update(orderEvents).set({ occurredAt: new Date(Date.now() - 2 * 3_600_000) }).where(and(eq(orderEvents.orderId, id), inArray(orderEvents.toStatus, ['PICKED_UP'])));
    const done = await call('POST', '/driver/orders/' + id + '/progress', driver.token, { progress_type: 'COMPLETED', evidence_photo: tinyJpeg(9) });
    expect(done.statusCode, done.body).toBe(200);
    const order = await orderRow(id);
    expect(order.commissionAmount).toBeGreaterThan(before.commissionAmount);
    expect((await entriesOf(id)).filter((row) => row.type === 'ORDER_COMMISSION').map((row) => row.amount)).toEqual([-order.commissionAmount]);
  });
});

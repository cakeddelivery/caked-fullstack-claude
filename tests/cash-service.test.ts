import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { areas, companyAccounts, drivers, notificationOutbox, orders, payments, setupCharges } from '../src/db/schema.js';
import { mainOmsetSql } from '../src/modules/finance/ledger.js';
import { autoCompleteOpenOrders } from '../src/modules/orders/auto-complete.js';
import { regionKey } from '../src/modules/master/region.js';
import { authHeader, createActor, createArea, createCustomer, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig, tinyJpeg } from './helpers.js';

const databaseUrl = requireTestDatabase();

/** Cak Ed, 23 Des 2026: Setor/Tarik Tunai at one address. The order holds only Ongkir and Biaya Admin; the Nominal passes through. */
describe.skipIf(!databaseUrl)('Layanan Tarik dan Setor Tunai', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  const db = resources.db;
  const region = 'Tunai ' + Date.now();
  let app: Awaited<ReturnType<typeof buildApp>>;
  let areaId = ''; let accountId = '';
  let ops: { token: string }; let finance: { token: string };
  const call = (method: 'GET' | 'POST', url: string, token: string, payload?: unknown) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...authHeader(token), ...idem(), ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
  const orderRow = async (id: string) => (await db.select().from(orders).where(eq(orders.id, id)))[0]!;
  const paymentRow = async (id: string) => (await db.select().from(payments).where(eq(payments.orderId, id)))[0]!;

  beforeAll(async () => {
    // The amounts below are daytime amounts. Outside 07.00-23.00 WIB an order also pays Luar Jam Operasional (and at night the Charge
    // Malam), so the clock starts at the last 12.00 WIB that has passed, and keeps running from there.
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date());
    const noon = Date.parse(day + 'T12:00:00+07:00');
    vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
    vi.setSystemTime(noon <= Date.now() ? noon : noon - 86_400_000);
    await prepareDatabase(db);
    areaId = await createArea(db, 'TNI');
    // A customer's own order is priced in the service area (the first active one), an admin test driver in the area made here.
    const [service] = await db.select({ id: areas.id }).from(areas).where(and(eq(areas.status, 'ACTIVE'), isNull(areas.deletedAt))).orderBy(areas.code).limit(1);
    await db.insert(setupCharges).values([...new Set([areaId, service!.id])].map((id) => ({ areaId: id, regionName: region, regionKey: regionKey(region), tariffType: 'LAMKOT', amount: 10_000 })));
    const [account] = await db.insert(companyAccounts).values({ name: 'TF Uji ' + region, type: 'PASS_THROUGH', bankName: 'BRI', accountNumber: '1234567890', accountHolder: 'CV Uji' }).returning();
    accountId = account!.id;
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3132));
    ops = await createActor(db, 'OPS_ADMIN', 'Ops Tunai');
    finance = await createActor(db, 'FINANCE_ADMIN', 'Finance Tunai');
  }, 60_000);
  afterAll(async () => {
    if (accountId) await db.update(companyAccounts).set({ status: 'INACTIVE' }).where(eq(companyAccounts.id, accountId));
    await app?.close(); await resources.client.end(); rmSync(storageDir, { recursive: true, force: true });
    vi.useRealTimers();
  });

  const driverFor = () => createDriver(db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY', balanceAmount: 200_000, bankName: 'BCA', bankAccountNumber: '555000111' });

  /** Admin types the order in and assigns it at once. */
  async function cashOrder(cash: Record<string, unknown>) {
    const driver = await driverFor();
    const customer = await createCustomer(db);
    const created = await call('POST', '/admin/orders', ops.token, {
      service_code: 'ED_CASH', customer_name: 'Bu Tunai', customer_whatsapp: customer.whatsappNumber, pickup: { address: 'Jl. Uang 1', region_name: region },
      destination: { address: 'Jl. Uang 1', region_name: region }, driver_id: driver.driverId, payment_method: 'CASH_COD', cash,
    });
    expect(created.statusCode, created.body).toBe(201);
    return { driver, customer, id: created.json().data.id as string };
  }
  const step = (token: string, id: string, progress_type: string, extra: Record<string, unknown> = {}) => call('POST', '/driver/orders/' + id + '/progress', token, { progress_type, ...extra });
  // The account is named: other test files leave their own rekening TF active.
  const handle = (token: string, id: string, handler: 'DRIVER' | 'ADMIN') => call('POST', '/driver/orders/' + id + '/cash-handler', token, { handler, account_id: accountId });
  const balanceOf = async (driverId: string) => (await db.select({ balance: drivers.balanceAmount }).from(drivers).where(eq(drivers.id, driverId)))[0]!.balance;
  const press = async (token: string, id: string, progress_type: string, extra: Record<string, unknown> = {}) => {
    const response = await step(token, id, progress_type, extra);
    expect(response.statusCode, progress_type + ' ' + response.body).toBe(200);
  };

  it('Setor Tunai: total hanya ongkir dan Biaya Admin, dan baru selesai dengan foto bukti transfer', async () => {
    const { driver, id } = await cashOrder({ kind: 'SETOR', amount: 2_000_000, bank_name: 'Mandiri', account_number: '9001', account_holder: 'Pak Tujuan' });
    const order = await orderRow(id);
    expect([order.deliveryFeeAmount, order.additionalChargeAmount, order.totalAmount, order.paymentMethod]).toEqual([10_000, 5_000, 15_000, 'CASH_COD']);
    expect(order.itemDescription).toBe('Setor Tunai Rp2.000.000 ke Mandiri 9001 a.n. Pak Tujuan');
    expect((await step(driver.token, id, 'GOING_TO_PICKUP')).json().error.code).toBe('CASH_HANDLER_REQUIRED');
    expect((await handle(driver.token, id, 'DRIVER')).statusCode).toBe(200);
    for (const progress of ['GOING_TO_PICKUP', 'ARRIVED_PICKUP', 'PICKED_UP']) await press(driver.token, id, progress);
    expect((await step(driver.token, id, 'COMPLETED')).json().error.code).toBe('EVIDENCE_REQUIRED');
    await press(driver.token, id, 'COMPLETED', { evidence_photo: tinyJpeg() });
    expect((await orderRow(id)).status).toBe('COMPLETED');
    expect((await call('GET', '/driver/claims/eligible', driver.token)).json().data.items).toEqual([]);
  });

  it('Tarik Tunai ke rekening driver: bukti transfer wajib sebelum berangkat, tanpa Klaim TF', async () => {
    const { driver, id } = await cashOrder({ kind: 'TARIK', amount: 500_000, pay_to: 'DRIVER' });
    const detail = (await call('GET', '/driver/orders/' + id, driver.token)).json().data as { cash: { account_number: string; bank_name: string } };
    expect(detail.cash).toMatchObject({ bank_name: 'BCA', account_number: '555000111' });
    await handle(driver.token, id, 'DRIVER');
    expect((await step(driver.token, id, 'GOING_TO_PICKUP')).json().error.code).toBe('EVIDENCE_REQUIRED');
    await press(driver.token, id, 'GOING_TO_PICKUP', { evidence_photo: tinyJpeg(1) });
    await press(driver.token, id, 'ARRIVED_PICKUP');
    await press(driver.token, id, 'PICKED_UP');
    await press(driver.token, id, 'COMPLETED', { evidence_photo: tinyJpeg(2) });
    expect((await orderRow(id)).cashDetail).toMatchObject({ proof_file_id: expect.any(String) });
    expect((await call('GET', '/driver/claims/eligible', driver.token)).json().data.items).toEqual([]);
  });

  it('Tarik Tunai ke rekening Cak Ed: Klaim TF mengembalikan nominal beserta ongkir dan Biaya Admin', async () => {
    const options = (await call('GET', '/marketplace/cash-options', ops.token)).json().data as { admin_fee: number; accounts: { id: string }[] };
    expect(options.admin_fee).toBe(5_000);
    expect(options.accounts.map((account) => account.id)).toContain(accountId);
    const { driver, id } = await cashOrder({ kind: 'TARIK', amount: 750_000, pay_to: accountId });
    expect((await orderRow(id)).paymentMethod).toBe('BANK_TRANSFER');
    await handle(driver.token, id, 'DRIVER');
    await press(driver.token, id, 'GOING_TO_PICKUP', { evidence_photo: tinyJpeg(3) });
    expect(await paymentRow(id)).toMatchObject({ method: 'BANK_TRANSFER', status: 'SUBMITTED', claimStatus: 'NOT_CLAIMED' });
    const change = await call('POST', '/driver/orders/' + id + '/payment', driver.token, { payment_method: 'CASH_COD' });
    expect(change.json().error.code).toBe('PAYMENT_FIXED');
    await press(driver.token, id, 'ARRIVED_PICKUP');
    await press(driver.token, id, 'PICKED_UP');
    await press(driver.token, id, 'COMPLETED', { evidence_photo: tinyJpeg(4) });
    const eligible = (await call('GET', '/driver/claims/eligible', driver.token)).json().data as { total_amount: number };
    expect(eligible.total_amount).toBe(765_000);
    const [saldo] = await db.select({ balance: drivers.balanceAmount }).from(drivers).where(eq(drivers.id, driver.driverId));
    expect(saldo!.balance).toBe(200_000 - (await orderRow(id)).commissionAmount);
  });

  it('Admin yang handle: Biaya Admin dipotong dari saldo untuk Cak Ed, di luar setoran dan omset driver', async () => {
    const { driver, id } = await cashOrder({ kind: 'TARIK', amount: 300_000, pay_to: 'DRIVER' });
    const before = await orderRow(id);
    expect((await handle(driver.token, id, 'ADMIN')).statusCode).toBe(200);
    const chosen = await orderRow(id);
    expect(chosen.cashDetail).toMatchObject({ handler: 'ADMIN', channel: 'COMPANY' });
    expect(chosen.paymentMethod).toBe('BANK_TRANSFER');
    expect(chosen.totalAmount).toBe(15_000);
    expect(chosen.commissionAmount).toBe(Math.round(10_000 * Number(before.commissionPercent) / 100));
    expect((await step(driver.token, id, 'GOING_TO_PICKUP', { evidence_photo: tinyJpeg(5) })).json().error.code).toBe('ADMIN_TRANSFER_PENDING');
    expect((await call('POST', '/admin/orders/' + id + '/cash-proof', ops.token, { photo: tinyJpeg(7) })).statusCode).toBe(403);
    expect((await call('POST', '/admin/orders/' + id + '/cash-proof', finance.token, { photo: tinyJpeg(7) })).statusCode).toBe(200);
    await press(driver.token, id, 'GOING_TO_PICKUP', { evidence_photo: tinyJpeg(5) });
    await press(driver.token, id, 'ARRIVED_PICKUP');
    await press(driver.token, id, 'PICKED_UP');
    // The pickup step prices the order again: the choice must survive it.
    expect((await orderRow(id)).commissionAmount).toBe(chosen.commissionAmount);
    expect((await handle(driver.token, id, 'DRIVER')).json().error.code).toBe('ORDER_INVALID_STATE');
    await press(driver.token, id, 'COMPLETED', { evidence_photo: tinyJpeg(6) });
    expect(await balanceOf(driver.driverId)).toBe(200_000 - chosen.commissionAmount - 5_000);
    const [omset] = await db.select({ omset: sql<number>`coalesce(sum(${mainOmsetSql}), 0)::int` }).from(orders).where(eq(orders.id, id));
    expect(omset!.omset).toBe(10_000);
    // Admin already sent the Nominal, so the claim is only the Ongkir and Biaya Admin the customer paid to Cak Ed.
    expect((await call('GET', '/driver/claims/eligible', driver.token)).json().data.total_amount).toBe(15_000);
  });

  it('Setor dikelola Admin: driver menyetor ke rekening Cak Ed, Admin Keuangan yang mentransfer ke tujuan', async () => {
    const { driver, id } = await cashOrder({ kind: 'SETOR', amount: 1_000_000, bank_name: 'Mandiri', account_number: '9002', account_holder: 'Pak Tujuan' });
    const chosen = await call('POST', '/driver/orders/' + id + '/cash-handler', driver.token, { handler: 'ADMIN', account_id: accountId });
    expect(chosen.statusCode, chosen.body).toBe(200);
    for (const progress of ['GOING_TO_PICKUP', 'ARRIVED_PICKUP', 'PICKED_UP']) await press(driver.token, id, progress);
    expect((await call('POST', '/admin/orders/' + id + '/cash-proof', finance.token, { photo: tinyJpeg(8) })).json().error.code).toBe('ORDER_INVALID_STATE');
    await press(driver.token, id, 'COMPLETED', { evidence_photo: tinyJpeg(9) });
    expect((await call('POST', '/admin/orders/' + id + '/cash-proof', finance.token, { photo: tinyJpeg(10) })).statusCode).toBe(200);
    expect((await orderRow(id)).cashDetail).toMatchObject({ handler: 'ADMIN', deposit_account: 'BRI 1234567890 a.n. CV Uji', admin_proof_file_id: expect.any(String) });
    expect(await balanceOf(driver.driverId)).toBe(200_000 - (await orderRow(id)).commissionAmount - 5_000);
  });

  it('Tarik dikelola Admin: setelah Admin mentransfer Nominal, driver tidak bisa mengambil alih lalu mengklaimnya lagi', async () => {
    const { driver, id } = await cashOrder({ kind: 'TARIK', amount: 400_000, pay_to: 'DRIVER' });
    expect((await handle(driver.token, id, 'ADMIN')).statusCode).toBe(200);
    expect((await call('POST', '/admin/orders/' + id + '/cash-proof', finance.token, { photo: tinyJpeg(11) })).statusCode).toBe(200);
    expect((await handle(driver.token, id, 'DRIVER')).json().error?.code).toBe('ORDER_INVALID_STATE');
    expect((await orderRow(id)).cashDetail).toMatchObject({ handler: 'ADMIN', admin_proof_file_id: expect.any(String) });
    await press(driver.token, id, 'GOING_TO_PICKUP', { evidence_photo: tinyJpeg(12) });
    for (const progress of ['ARRIVED_PICKUP', 'PICKED_UP']) await press(driver.token, id, progress);
    await press(driver.token, id, 'COMPLETED', { evidence_photo: tinyJpeg(13) });
    expect((await call('GET', '/driver/claims/eligible', driver.token)).json().data.total_amount).toBe(15_000);
  });

  it('Tarik dikelola Admin: setelah Admin mentransfer Nominal, hanya Admin yang bisa membatalkan', async () => {
    const { driver, customer, id } = await cashOrder({ kind: 'TARIK', amount: 350_000, pay_to: 'DRIVER' });
    expect((await handle(driver.token, id, 'ADMIN')).statusCode).toBe(200);
    expect((await call('POST', '/admin/orders/' + id + '/cash-proof', finance.token, { photo: tinyJpeg(14) })).statusCode).toBe(200);
    const refused = await call('POST', '/driver/orders/' + id + '/cancel', driver.token, { reason_code: 'CUSTOMER_NOT_RESPONDING' });
    expect(refused.json().error?.code, refused.body).toBe('CASH_ALREADY_TRANSFERRED');
    const byCustomer = await call('POST', '/customer/orders/' + id + '/cancel', customer.token, { reason_code: 'CUSTOMER_CHANGED_MIND' });
    expect(byCustomer.json().error?.code, byCustomer.body).toBe('CASH_ALREADY_TRANSFERRED');
    expect((await orderRow(id)).status).toBe('ASSIGNED');
    const cancelled = await call('POST', '/admin/orders/' + id + '/cancel', ops.token, { reason_code: 'CUSTOMER_NOT_RESPONDING' });
    expect(cancelled.statusCode, cancelled.body).toBe(200);
  });

  it('Setor dikelola Admin yang ditutup sistem pukul 23.59 tetap memberi tahu Admin Keuangan untuk mentransfer', async () => {
    const { driver, id } = await cashOrder({ kind: 'SETOR', amount: 600_000, bank_name: 'Mandiri', account_number: '9003', account_holder: 'Pak Tujuan' });
    expect((await handle(driver.token, id, 'ADMIN')).statusCode).toBe(200);
    await press(driver.token, id, 'GOING_TO_PICKUP');
    const notices = async () => (await db.select({ body: notificationOutbox.body }).from(notificationOutbox).where(and(eq(notificationOutbox.entityId, id), eq(notificationOutbox.kind, 'ADMIN_CASH_TRANSFER')))).map((row) => row.body);
    expect(await notices()).toEqual([]);
    expect(await autoCompleteOpenOrders(db, [driver.driverId], 'uji-setor-otomatis')).toBe(1);
    const sent = await notices();
    expect(sent.length).toBeGreaterThan(0);
    expect(sent[0]).toContain('ditutup otomatis');
    expect(sent[0]).toContain('Rp600.000 ke Mandiri 9003 a.n. Pak Tujuan');
  });

  it('pelanggan memesan sendiri, dan menolak rekening yang tidak dikenal atau transaksi yang kosong', async () => {
    const customer = await createCustomer(db);
    const body = { service_code: 'ED_CASH', pickup: { address: 'Jl. Uang 2', region_name: region }, destination: { address: 'Jl. Uang 2', region_name: region }, payment_method: 'CASH_COD' };
    expect((await call('POST', '/customer/service-orders', customer.token, body)).statusCode).toBe(400);
    expect((await call('POST', '/customer/service-orders', customer.token, { ...body, cash: { kind: 'TARIK', amount: 100_000, pay_to: 'DRIVER' } })).json().error.code).toBe('ACCOUNT_INVALID');
    const wrong = await call('POST', '/customer/service-orders', customer.token, { ...body, cash: { kind: 'TARIK', amount: 100_000, pay_to: '00000000-0000-4000-8000-000000000000' } });
    expect(wrong.json().error.code).toBe('ACCOUNT_INVALID');
    const made = await call('POST', '/customer/service-orders', customer.token, { ...body, cash: { kind: 'TARIK', amount: 100_000, pay_to: accountId } });
    expect(made.statusCode, made.body).toBe(201);
    expect(made.json().data.total_amount).toBe(15_000);
  });
});

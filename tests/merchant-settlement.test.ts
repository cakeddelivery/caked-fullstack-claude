import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { merchants, merchantSettlements, orders, setupCharges } from '../src/db/schema.js';
import { attendanceAddDays, attendanceWeekStart } from '../src/modules/finance/attendance-fees.js';
import { businessDate } from '../src/shared/time.js';
import { regionKey } from '../src/modules/master/region.js';
import { runWeeklyMerchantSettlement } from '../src/modules/finance/merchant-settlement.js';
import { authHeader, createActor, createArea, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig } from './helpers.js';

const databaseUrl = requireTestDatabase();
const DRIVER_PROGRESS_CHAIN = ['GOING_TO_PICKUP', 'ARRIVED_PICKUP', 'PICKED_UP', 'GOING_TO_CUSTOMER', 'ARRIVED_CUSTOMER', 'COMPLETED'];
/** A settlement only covers finished weeks, so orders completed today are settled as seen from next week. */
const nextWeek = (): Date => new Date(Date.now() + 7 * 86_400_000);
const shopName = 'Toko Settlement ' + Date.now();

describe.skipIf(!databaseUrl)('Merchant settlement: weekly billing and Admin Keuangan balance corrections', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let areaId = '';
  let owner: { userId: string; token: string };
  let finance: { userId: string; token: string };
  let ops: { userId: string; token: string };
  let merchant: { userId: string; token: string };
  let merchantId = '';
  let branchId = '';
  let productId = '';

  const call = (method: 'GET' | 'POST' | 'PATCH' | 'PUT', url: string, token: string | null, payload?: unknown, headers: Record<string, string> = {}) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...(token ? authHeader(token) : {}), ...headers, ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
  const guestToken = async (): Promise<string> => (await call('POST', '/auth/guest', null, { whatsapp_number: '628' + Date.now().toString().slice(-10), name: 'Pelanggan Settlement' })).json().data.session.access_token as string;

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    areaId = await createArea(resources.db, 'STL');
    await resources.db.insert(setupCharges).values({ areaId, regionName: 'Lamongan Kota', regionKey: regionKey('Lamongan Kota'), tariffType: 'LAMKOT', amount: 8000 });
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3017));
    owner = await createActor(resources.db, 'OWNER', 'Owner Settlement', { type: 'GLOBAL' }, { elevated: true });
    finance = await createActor(resources.db, 'FINANCE_ADMIN', 'Finance Settlement', { type: 'GLOBAL' }, { elevated: true });
    ops = await createActor(resources.db, 'OPS_ADMIN', 'Ops Settlement');
    merchant = await createActor(resources.db, 'MERCHANT', 'Pemilik Settlement');
    await call('POST', '/merchant/profile', merchant.token, { name: shopName, merchant_type: 'FOOD', area_id: areaId, address: 'Jl. Settlement No. 1' });
    const branches = await call('GET', '/merchant/branches', merchant.token);
    branchId = branches.json().data[0].id as string;
    await call('PATCH', '/admin/merchant-branches/' + branchId + '/region', ops.token, { region_name: 'Lamongan Kota', tariff_type: 'LAMKOT' });
    const product = await call('POST', '/merchant/products', merchant.token, { branch_id: branchId, name: 'Produk Settlement', price: 30000 });
    productId = product.json().data.id as string;
    merchantId = (await call('GET', '/merchant/profile', merchant.token)).json().data.id as string;
  });
  afterAll(async () => {
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('posts one AUTO settlement per Merchant for the week\'s COMPLETED orders, idempotent on a repeated run', async () => {
    const guest = await guestToken();
    const checkout = await call('POST', '/customer/orders', guest, {
      merchant_branch_id: branchId, items: [{ product_id: productId, quantity: 1 }],
      destination: { address: 'Jl. Settlement Selesai No. 1', region_name: 'Lamongan Kota' }, payment_method: 'CASH_COD',
    }, idem());
    const orderId = checkout.json().data.id as string;
    const driver = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID' });
    await call('POST', '/admin/orders/' + orderId + '/assign-driver', ops.token, { driver_id: driver.driverId });
    for (const step of DRIVER_PROGRESS_CHAIN) await call('POST', '/driver/orders/' + orderId + '/progress', driver.token, { progress_type: step });

    const [before] = await resources.db.select({ balance: merchants.balanceAmount }).from(merchants).where(eq(merchants.id, merchantId));
    const first = await runWeeklyMerchantSettlement(resources.db, { now: nextWeek(), trigger: 'MANUAL', runBy: owner.userId, requestId: 'test-settlement-1' });
    expect(first.merchants_processed).toBeGreaterThanOrEqual(1);
    expect(first.total_net_amount).toBeGreaterThanOrEqual(30000 - 500); // subtotal 30000 minus the Rp500 admin fee

    const [after] = await resources.db.select({ balance: merchants.balanceAmount }).from(merchants).where(eq(merchants.id, merchantId));
    expect(after!.balance).toBe(before!.balance + (30000 - 500));

    // Re-running the same week is a no-op for a Merchant already posted (unique index + onConflictDoNothing).
    const rows = await resources.db.select().from(merchantSettlements).where(eq(merchantSettlements.merchantId, merchantId));
    const autoCountBefore = rows.filter((row) => row.kind === 'AUTO').length;
    await runWeeklyMerchantSettlement(resources.db, { now: nextWeek(), trigger: 'MANUAL', runBy: owner.userId, requestId: 'test-settlement-2' });
    const rowsAfter = await resources.db.select().from(merchantSettlements).where(eq(merchantSettlements.merchantId, merchantId));
    expect(rowsAfter.filter((row) => row.kind === 'AUTO').length).toBe(autoCountBefore);
    const [stillSame] = await resources.db.select({ balance: merchants.balanceAmount }).from(merchants).where(eq(merchants.id, merchantId));
    expect(stillSame!.balance).toBe(after!.balance);
  });

  it('lets the Merchant see its own settlement history and running balance', async () => {
    const own = await call('GET', '/merchant/settlements', merchant.token);
    expect(own.statusCode).toBe(200);
    expect(own.json().data.entries.length).toBeGreaterThanOrEqual(1);
    expect(own.json().data.entries[0]).toMatchObject({ kind: 'AUTO' });
    expect(typeof own.json().data.balance_amount).toBe('number');
  });

  it('lets Admin Keuangan adjust a Merchant balance, enforcing the -50000 floor (Owner decision, 27 Sep 2026)', async () => {
    expect((await call('POST', '/admin/finance/merchants/' + merchantId + '/adjustments', ops.token, { amount: -1000, note: 'Coba tanpa izin' }, idem())).statusCode).toBe(403);

    const [current] = await resources.db.select({ balance: merchants.balanceAmount }).from(merchants).where(eq(merchants.id, merchantId));
    const overshoot = -(current!.balance + 50000) - 1; // one rupiah past the floor
    const blocked = await call('POST', '/admin/finance/merchants/' + merchantId + '/adjustments', finance.token, { amount: overshoot, note: 'Melebihi batas' }, idem());
    expect(blocked.json().error.code).toBe('BALANCE_FLOOR_EXCEEDED');

    const atFloor = -(current!.balance + 50000); // lands exactly on -50000, still allowed
    const adjusted = await call('POST', '/admin/finance/merchants/' + merchantId + '/adjustments', finance.token, { amount: atFloor, note: 'Koreksi ke batas' }, idem());
    expect(adjusted.statusCode).toBe(201);
    const [floored] = await resources.db.select({ balance: merchants.balanceAmount }).from(merchants).where(eq(merchants.id, merchantId));
    expect(floored!.balance).toBe(-50000);

    // Admin's own view of the Merchant's balance list and settlement history reflects the correction.
    const list = await call('GET', '/admin/finance/merchants?q=' + encodeURIComponent(shopName), finance.token);
    expect(list.json().data.find((row: { id: string }) => row.id === merchantId)).toMatchObject({ balance_amount: -50000 });
    const history = await call('GET', '/admin/finance/merchants/' + merchantId + '/settlements', finance.token);
    expect(history.json().data.some((row: { kind: string }) => row.kind === 'MANUAL_ADJUSTMENT')).toBe(true);

    // Restore for hygiene (not strictly required, but keeps this merchant's balance sane if other tests run after).
    await call('POST', '/admin/finance/merchants/' + merchantId + '/adjustments', finance.token, { amount: 50000, note: 'Pulihkan' }, idem());
  });

  it('clamps the AUTOMATIC weekly settlement at the same -50000 floor as the manual correction path (Owner decision, 12 Okt 2026 — previously unenforced here)', async () => {
    const otherMerchant = await createActor(resources.db, 'MERCHANT', 'Pemilik Settlement Floor');
    await call('POST', '/merchant/profile', otherMerchant.token, { name: 'Toko Floor ' + Date.now(), merchant_type: 'FOOD', area_id: areaId, address: 'Jl. Floor No. 1' });
    const otherBranches = await call('GET', '/merchant/branches', otherMerchant.token);
    const otherBranchId = otherBranches.json().data[0].id as string;
    await call('PATCH', '/admin/merchant-branches/' + otherBranchId + '/region', ops.token, { region_name: 'Lamongan Kota', tariff_type: 'LAMKOT' });
    // A cheap item (price well under the Rp500/transaction admin fee) so this single order's netAmount is negative,
    // the pathological case the audit flagged (many near-zero-subtotal orders in one week).
    const otherProduct = await call('POST', '/merchant/products', otherMerchant.token, { branch_id: otherBranchId, name: 'Produk Floor', price: 100 });
    const otherMerchantId = (await call('GET', '/merchant/profile', otherMerchant.token)).json().data.id as string;

    // Already close to the floor (merchants.balance_amount has its own DB check constraint of >= -50000, so the
    // precondition itself must respect it — this is simulating several prior weeks' worth of correction, not one
    // settlement run breaching it directly).
    await resources.db.update(merchants).set({ balanceAmount: -49_800 }).where(eq(merchants.id, otherMerchantId));

    const guest = await guestToken();
    const checkout = await call('POST', '/customer/orders', guest, {
      merchant_branch_id: otherBranchId, items: [{ product_id: otherProduct.json().data.id, quantity: 1 }],
      destination: { address: 'Jl. Floor Selesai No. 1', region_name: 'Lamongan Kota' }, payment_method: 'CASH_COD',
    }, idem());
    const orderId = checkout.json().data.id as string;
    const driver = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID' });
    await call('POST', '/admin/orders/' + orderId + '/assign-driver', ops.token, { driver_id: driver.driverId });
    for (const step of DRIVER_PROGRESS_CHAIN) await call('POST', '/driver/orders/' + orderId + '/progress', driver.token, { progress_type: step });

    // Without the clamp this would try to write -49800 + (100 - 500) = -50200, which the DB constraint rejects —
    // throwing mid-transaction would have rolled back the ENTIRE weekly batch, not just this one merchant.
    await runWeeklyMerchantSettlement(resources.db, { now: nextWeek(), trigger: 'MANUAL', runBy: owner.userId, requestId: 'test-settlement-floor' });

    const [floored] = await resources.db.select({ balance: merchants.balanceAmount }).from(merchants).where(eq(merchants.id, otherMerchantId));
    expect(floored!.balance).toBe(-50000);

    const [row] = await resources.db.select().from(merchantSettlements).where(eq(merchantSettlements.merchantId, otherMerchantId));
    expect(row).toMatchObject({ balanceBefore: -49800, balanceAfter: -50000, netAmount: 100 - 500 });
    expect(row!.note).toContain('Lantai saldo -Rp50.000');
    expect(row!.note).toContain('Rp200'); // the written-off remainder: -50200 raw vs -50000 clamped
  });

  it('menghitung minggu Senin sampai Minggu, sekali saja per order, juga setelah minggu lama yang Selasa sampai Senin', async () => {
    const wib = (value: string): Date => new Date(value + ':00+07:00');
    const shop = await createActor(resources.db, 'MERCHANT', 'Pemilik Minggu Tagihan');
    await call('POST', '/merchant/profile', shop.token, { name: 'Toko Minggu ' + Date.now(), merchant_type: 'FOOD', area_id: areaId, address: 'Jl. Minggu No. 1' });
    const shopId = (await call('GET', '/merchant/profile', shop.token)).json().data.id as string;
    const shopBranch = (await call('GET', '/merchant/branches', shop.token)).json().data[0].id as string;
    await call('PATCH', '/admin/merchant-branches/' + shopBranch + '/region', ops.token, { region_name: 'Lamongan Kota', tariff_type: 'LAMKOT' });
    const shopProduct = (await call('POST', '/merchant/products', shop.token, { branch_id: shopBranch, name: 'Produk Minggu', price: 10_000 })).json().data.id as string;
    // A driver runs a limited number of orders at a time, so these are marked completed directly at the time that matters.
    const completed = async (at: string): Promise<void> => {
      const checkout = await call('POST', '/customer/orders', await guestToken(), {
        merchant_branch_id: shopBranch, items: [{ product_id: shopProduct, quantity: 1 }],
        destination: { address: 'Jl. Minggu Selesai No. 1', region_name: 'Lamongan Kota' }, payment_method: 'CASH_COD',
      }, idem());
      expect(checkout.statusCode).toBe(201);
      await resources.db.update(orders).set({ status: 'COMPLETED', completedAt: wib(at) }).where(eq(orders.id, checkout.json().data.id as string));
    };
    const oldWeek = (start: string, end: string, createdAt: string) => resources.db.insert(merchantSettlements).values({
      merchantId: shopId, kind: 'AUTO', periodStart: wib(start), periodEnd: wib(end), orderCount: 1, grossSales: 10_000, adminFeeTotal: 500, netAmount: 9_500, balanceBefore: 0, balanceAfter: 9_500, createdAt: wib(createdAt),
    });
    const settle = async (now: string) => {
      const result = await runWeeklyMerchantSettlement(resources.db, { now: wib(now), trigger: 'SCHEDULE', runBy: null, requestId: 'test-minggu' });
      const rows = await resources.db.select().from(merchantSettlements).where(eq(merchantSettlements.merchantId, shopId));
      return { week: result.week_start, row: rows.find((row) => row.periodStart?.getTime() === wib(result.week_start + 'T00:00').getTime()) };
    };

    await completed('2026-11-30T10:00'); // Senin, already in the old Selasa-Senin week below
    await completed('2026-12-01T00:30'); // Selasa
    await completed('2026-12-06T23:30'); // Minggu malam
    await completed('2026-12-07T00:30'); // Senin berikutnya
    await oldWeek('2026-11-24T00:00', '2026-12-01T00:00', '2026-12-01T00:01');

    const first = await settle('2026-12-07T00:02');
    expect(first.week).toBe('2026-11-30');
    expect(first.row).toMatchObject({ orderCount: 2, periodEnd: wib('2026-12-07T00:00') });

    // The old button could post a week that was still running; the orders completed after that moment are not lost.
    await oldWeek('2026-12-08T00:00', '2026-12-15T00:00', '2026-12-09T10:00');
    await completed('2026-12-08T09:00');
    await completed('2026-12-10T09:00');
    const second = await settle('2026-12-14T00:02');
    expect(second.week).toBe('2026-12-07');
    expect(second.row).toMatchObject({ orderCount: 2 }); // Senin 7 and Kamis 10; Selasa 8 was paid
    expect((await settle('2026-12-20T23:59')).week).toBe('2026-12-07'); // Minggu malam still belongs to the running week
  });

  it('tombol Finance menagih minggu lalu dan menolak minggu yang belum selesai', async () => {
    const today = businessDate();
    const lastWeek = attendanceWeekStart(attendanceAddDays(attendanceWeekStart(today), -1));
    const run = await call('POST', '/admin/finance/merchant-settlement', finance.token, {});
    expect(run.json().data.week_start).toBe(lastWeek);
    const open = await call('POST', '/admin/finance/merchant-settlement', finance.token, { week_start: today });
    expect(open.statusCode).toBe(422);
    expect(open.json().error.code).toBe('SETTLEMENT_WEEK_OPEN');
  });
});

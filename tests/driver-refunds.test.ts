import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { accountTransactions, driverAttendance, driverBalanceEntries, driverDeposits, drivers, setupCharges } from '../src/db/schema.js';
import { regionKey } from '../src/modules/master/region.js';
import { findActiveSaldoAccount } from '../src/modules/finance/accounts.js';
import { businessDate } from '../src/shared/time.js';
import { authHeader, createActor, createArea, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig, tinyJpeg, withDriverParties } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe.skipIf(!databaseUrl)('Driver refund requests (resign)', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let areaId = '';
  let finance: { userId: string; token: string };
  let ops: { userId: string; token: string };

  const call = (method: 'GET' | 'POST', url: string, token: string, payload?: unknown, headers: Record<string, string> = {}) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...authHeader(token), ...headers, ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
  const setBalance = (driverId: string, amount: number) => resources.db.update(drivers).set({ balanceAmount: amount }).where(eq(drivers.id, driverId));
  const setActiveOrders = (driverId: string, count: number) => resources.db.update(drivers).set({ currentActiveOrderCount: count }).where(eq(drivers.id, driverId));
  const driverRow = async (driverId: string) => (await resources.db.select().from(drivers).where(eq(drivers.id, driverId)))[0]!;

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    areaId = await createArea(resources.db, 'RFN');
    await resources.db.insert(setupCharges).values({ areaId, regionName: 'Lamongan Kota', regionKey: regionKey('Lamongan Kota'), tariffType: 'LAMKOT', amount: 10000 });
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3023));
    finance = await createActor(resources.db, 'FINANCE_ADMIN', 'Finance Refund', { type: 'GLOBAL' }, { elevated: true });
    ops = await createActor(resources.db, 'OPS_ADMIN', 'Ops Refund');
  });
  afterAll(async () => {
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('refuses to submit with no balance or an active order, forces OFF BID on submit, and blocks a second pending request', async () => {
    const driver = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY', balanceAmount: 150000 });

    await setBalance(driver.driverId, 0);
    const noBalance = await call('POST', '/driver/refund-requests', driver.token, {}, idem());
    expect(noBalance.statusCode).toBe(422);
    expect(noBalance.json().error.code).toBe('NO_BALANCE_TO_REFUND');

    await setBalance(driver.driverId, 150000);
    await setActiveOrders(driver.driverId, 1);
    const hasOrder = await call('POST', '/driver/refund-requests', driver.token, {}, idem());
    expect(hasOrder.statusCode).toBe(422);
    expect(hasOrder.json().error.code).toBe('DRIVER_HAS_ACTIVE_ORDERS');

    await setActiveOrders(driver.driverId, 0);
    const submitted = await call('POST', '/driver/refund-requests', driver.token, { reason: 'Pindah kerja' }, idem());
    expect(submitted.statusCode).toBe(201);
    const request = submitted.json().data;
    expect(request).toMatchObject({ status: 'SUBMITTED', amount: 150000, reason: 'Pindah kerja' });
    expect(request.request_number).toMatch(/^RFD-\d{6}-\d{4}$/);
    expect((await driverRow(driver.driverId)).bidStatus).toBe('OFF_BID');

    const again = await call('POST', '/driver/refund-requests', driver.token, {}, idem());
    expect(again.statusCode).toBe(409);
    expect(again.json().error.code).toBe('REFUND_ALREADY_PENDING');

    const own = (await call('GET', '/driver/refund-requests', driver.token)).json().data;
    expect(own).toHaveLength(1);
    expect(own[0].id).toBe(request.id);
  });

  it('lets the driver cancel a pending request, then submit again', async () => {
    const driver = await createDriver(resources.db, areaId, { balanceAmount: 80000 });
    const first = (await call('POST', '/driver/refund-requests', driver.token, {}, idem())).json().data;

    const notOwner = await createDriver(resources.db, areaId);
    expect((await call('POST', '/driver/refund-requests/' + first.id + '/cancel', notOwner.token)).statusCode).toBe(404);

    const cancelled = await call('POST', '/driver/refund-requests/' + first.id + '/cancel', driver.token);
    expect(cancelled.json().data.status).toBe('CANCELLED');
    expect((await call('POST', '/driver/refund-requests/' + first.id + '/cancel', driver.token)).statusCode).toBe(409);

    const second = await call('POST', '/driver/refund-requests', driver.token, {}, idem());
    expect(second.statusCode).toBe(201);
    const own = (await call('GET', '/driver/refund-requests', driver.token)).json().data;
    expect(own.map((row: { status: string }) => row.status).sort()).toEqual(['CANCELLED', 'SUBMITTED']);
  });

  it('keeps a driver OFF BID while the resign request is still waiting, until it is cancelled', async () => {
    const driver = await createDriver(resources.db, areaId, { balanceAmount: 90000 });
    await resources.db.insert(driverAttendance).values({ driverId: driver.driverId, attendanceType: 'CHECK_IN', businessDate: businessDate(), geofenceStatus: 'DISABLED' });
    const request = (await call('POST', '/driver/refund-requests', driver.token, {}, idem())).json().data;

    const blocked = await call('POST', '/driver/status', driver.token, { bid_status: 'ON_BID', latitude: -7.12, longitude: 112.415 });
    expect(blocked.statusCode).toBe(422);
    expect(blocked.json().error.code).toBe('REFUND_PENDING');
    expect((await driverRow(driver.driverId)).bidStatus).toBe('OFF_BID');

    await call('POST', '/driver/refund-requests/' + request.id + '/cancel', driver.token);
    expect((await call('POST', '/driver/status', driver.token, { bid_status: 'ON_BID', latitude: -7.12, longitude: 112.415 })).statusCode).toBe(200);
  });

  it('keeps a blacklisted driver blacklisted when the remaining balance is refunded', async () => {
    const driver = await createDriver(resources.db, areaId, { balanceAmount: 40000 });
    const request = (await call('POST', '/driver/refund-requests', driver.token, {}, idem())).json().data;
    await resources.db.update(drivers).set({ status: 'BLACKLISTED' }).where(eq(drivers.id, driver.driverId));
    const approved = await call('POST', '/admin/finance/refund-requests/' + request.id + '/review', finance.token, { decision: 'APPROVE', proof: tinyJpeg(4) });
    expect(approved.statusCode).toBe(200);
    expect(await driverRow(driver.driverId)).toMatchObject({ status: 'BLACKLISTED', balanceAmount: 0 });
  });

  it('rejects with a reason, leaving the driver active and the balance untouched', async () => {
    const driver = await createDriver(resources.db, areaId, { balanceAmount: 60000 });
    const request = (await call('POST', '/driver/refund-requests', driver.token, {}, idem())).json().data;

    expect((await call('POST', '/admin/finance/refund-requests/' + request.id + '/review', driver.token, { decision: 'REJECT', note: 'Alasan valid' })).statusCode).toBe(403);
    expect((await call('POST', '/admin/finance/refund-requests/' + request.id + '/review', finance.token, { decision: 'REJECT' })).statusCode).toBe(400);

    const rejected = await call('POST', '/admin/finance/refund-requests/' + request.id + '/review', finance.token, { decision: 'REJECT', note: 'Belum lunas utang seragam' });
    expect(rejected.statusCode).toBe(200);
    expect(rejected.json().data).toMatchObject({ status: 'REJECTED', review_note: 'Belum lunas utang seragam' });
    const after = await driverRow(driver.driverId);
    expect(after.status).toBe('ACTIVE');
    expect(after.balanceAmount).toBe(60000);
    expect((await resources.db.select().from(driverBalanceEntries).where(eq(driverBalanceEntries.driverId, driver.driverId)))).toHaveLength(0);
    expect((await call('POST', '/admin/finance/refund-requests/' + request.id + '/review', finance.token, { decision: 'REJECT', note: 'lagi' })).statusCode).toBe(409);
  });

  it('approving pays out the LIVE balance (not the stale snapshot), zeroes it, deactivates the driver, and posts the Saldo account entry', async () => {
    const driver = await createDriver(resources.db, areaId, { balanceAmount: 200000 });
    const request = (await call('POST', '/driver/refund-requests', driver.token, {}, idem())).json().data;
    expect(request.amount).toBe(200000);

    // Balance drifts after submission (e.g. a denda posted) — approval must pay out what the driver actually has now.
    await setBalance(driver.driverId, 170000);

    expect((await call('POST', '/admin/finance/refund-requests/' + request.id + '/review', finance.token, { decision: 'APPROVE' })).statusCode).toBe(400);
    const approved = await call('POST', '/admin/finance/refund-requests/' + request.id + '/review', finance.token, { decision: 'APPROVE', proof: tinyJpeg(3), note: 'Transfer BCA' });
    expect(approved.statusCode).toBe(200);
    expect(approved.json().data).toMatchObject({ status: 'APPROVED', paid_amount: 170000 });
    expect(approved.json().data.pay_proof_file_id).toBeTruthy();

    // DRIVER_REFUND_REQUEST was missing from the shared /files/:id dispatcher entirely (every role 404'd on it,
    // Finance/Owner included) until this was found in a security audit (audit, 12 Okt 2026).
    const proofId = approved.json().data.pay_proof_file_id;
    expect((await call('GET', '/files/' + proofId, finance.token)).statusCode).toBe(200);
    expect((await call('GET', '/files/' + proofId, driver.token)).statusCode).toBe(200);
    const stranger = await createDriver(resources.db, areaId);
    expect((await call('GET', '/files/' + proofId, stranger.token)).statusCode).toBe(404);

    const after = await driverRow(driver.driverId);
    expect(after.balanceAmount).toBe(0);
    expect(after.status).toBe('INACTIVE');
    expect(after.bidStatus).toBe('OFF_BID');

    const ledger = await resources.db.select().from(driverBalanceEntries).where(eq(driverBalanceEntries.driverId, driver.driverId));
    expect(ledger).toHaveLength(1);
    expect(ledger[0]).toMatchObject({ entryType: 'BALANCE_REFUND', amount: -170000, balanceAfter: 0 });

    const saldo = await findActiveSaldoAccount(resources.db);
    const accountTx = await resources.db.select().from(accountTransactions).where(eq(accountTransactions.referenceId, request.id));
    expect(accountTx).toHaveLength(1);
    expect(accountTx[0]).toMatchObject({ accountId: saldo!.id, direction: 'OUT', amount: 170000, source: 'DRIVER_REFUND' });

    expect((await call('POST', '/admin/finance/refund-requests/' + request.id + '/review', finance.token, { decision: 'APPROVE', proof: tinyJpeg(3) })).statusCode).toBe(409);
  });

  it('re-checks for active orders at approval time, even if none existed at submission', async () => {
    const driver = await createDriver(resources.db, areaId, { balanceAmount: 90000 });
    const request = (await call('POST', '/driver/refund-requests', driver.token, {}, idem())).json().data;
    await setActiveOrders(driver.driverId, 1);
    const blocked = await call('POST', '/admin/finance/refund-requests/' + request.id + '/review', finance.token, { decision: 'APPROVE', proof: tinyJpeg(3) });
    expect(blocked.statusCode).toBe(422);
    expect(blocked.json().error.code).toBe('DRIVER_HAS_ACTIVE_ORDERS');
  });

  it('memperingatkan Finance bila masih ada Klaim Transfer atau top-up driver yang belum beres, dan menunggu konfirmasi (Cak Ed, 22 Des 2026)', async () => {
    const driver = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY', balanceAmount: 200_000 });
    const transferOrder = async (n: number) => {
      const created = await call('POST', '/driver/orders', driver.token, withDriverParties({
        service_code: 'ED_SEND', customer_name: 'Bu Transfer', customer_whatsapp: '+62813555500' + n, pickup: { address: 'Jl. Lamongrejo 12' }, destination: { address: 'Jl. Veteran 8', region_name: 'Lamongan Kota' },
        tariff_type: 'LAMKOT', route: 'BEDA_ARAH', order_count: 1, payment_method: 'BANK_TRANSFER', payment_proof: tinyJpeg(10 + n),
      }), idem());
      expect(created.statusCode, created.body).toBe(201);
      const id = created.json().data.id as string;
      for (const step of ['GOING_TO_PICKUP', 'ARRIVED_PICKUP', 'PICKED_UP', 'GOING_TO_CUSTOMER', 'ARRIVED_CUSTOMER', 'COMPLETED']) expect((await call('POST', '/driver/orders/' + id + '/progress', driver.token, { progress_type: step }, idem())).statusCode).toBe(200);
      return { id, amount: created.json().data.total_amount as number };
    };
    const claimedOrder = await transferOrder(1);
    const unclaimedOrder = await transferOrder(2);
    const claim = await call('POST', '/driver/claims', driver.token, { order_ids: [claimedOrder.id] }, idem());
    expect(claim.statusCode, claim.body).toBe(201);
    await resources.db.insert(driverDeposits).values({ depositNumber: 'DEP-UJI-' + driver.driverId.slice(0, 8), driverId: driver.driverId, amount: 50_000, depositDate: businessDate() });

    const request = (await call('POST', '/driver/refund-requests', driver.token, {}, idem())).json().data;
    const expected = { unclaimed: { count: 1, amount: unclaimedOrder.amount }, claims: { count: 1, amount: claimedOrder.amount }, deposits: { count: 1, amount: 50_000 } };
    const row = ((await call('GET', '/admin/finance/refund-requests?status=SUBMITTED', finance.token)).json().data as { id: string; outstanding: unknown }[]).find((item) => item.id === request.id)!;
    expect(row.outstanding).toEqual(expected);

    const review = (body: object) => call('POST', '/admin/finance/refund-requests/' + request.id + '/review', finance.token, body);
    const warned = await review({ decision: 'APPROVE', proof: tinyJpeg(5) });
    expect(warned.statusCode).toBe(409);
    expect(warned.json().error).toMatchObject({ code: 'REFUND_OUTSTANDING', details: { outstanding: expected } });
    expect(await driverRow(driver.driverId)).toMatchObject({ status: 'ACTIVE' });

    const confirmed = await review({ decision: 'APPROVE', proof: tinyJpeg(5), confirm_outstanding: true });
    expect(confirmed.statusCode, confirmed.body).toBe(200);
    expect((await driverRow(driver.driverId)).status).toBe('INACTIVE');
  });

  it('lists pending requests to Finance with driver bank details; Ops lacks settlements.read.all', async () => {
    const driver = await createDriver(resources.db, areaId, { balanceAmount: 50000, bankName: 'BCA', bankAccountNumber: '1234567890' });
    const request = (await call('POST', '/driver/refund-requests', driver.token, {}, idem())).json().data;
    expect((await call('GET', '/admin/finance/refund-requests?status=SUBMITTED', ops.token)).statusCode).toBe(403);
    const listed = (await call('GET', '/admin/finance/refund-requests?status=SUBMITTED', finance.token)).json().data;
    const row = listed.find((item: { id: string }) => item.id === request.id);
    expect(row).toMatchObject({ bank_name: 'BCA', bank_account_number: '1234567890', amount: 50000 });
  });
});

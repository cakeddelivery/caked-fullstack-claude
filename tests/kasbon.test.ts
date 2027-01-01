import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq, inArray } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { accountTransactions, appSettings, companyAccounts, driverBalanceEntries, driverKasbons, drivers, operatingExpenses, staffAttendance, staffKasbonRepayments, staffKasbons } from '../src/db/schema.js';
import { journalEntries } from '../src/modules/accounting/journal.js';
import { findActiveSaldoAccount } from '../src/modules/finance/accounts.js';
import { addDays, installmentFor, runKasbonInstallments } from '../src/modules/finance/driver-kasbon.js';
import { businessDate } from '../src/shared/time.js';
import { authHeader, createActor, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig, tinyJpeg } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe('kasbon installment size', () => {
  it('clears the amount by the due date, rounded up to Rp1.000', () => {
    expect(installmentFor(300_000, 'DAILY', '2027-01-01', '2027-01-31')).toBe(10_000);
    expect(installmentFor(300_000, 'WEEKLY', '2027-01-01', '2027-01-31')).toBe(60_000);
    expect(installmentFor(100_000, 'DAILY', '2027-01-01', '2027-01-04')).toBe(34_000);
    expect(installmentFor(50_000, 'WEEKLY', '2027-01-01', '2027-01-02')).toBe(50_000);
  });
});

describe.skipIf(!databaseUrl)('Kasbon karyawan dan driver (Cak Ed, 23 Des 2026)', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  const db = resources.db;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let areaId = '';
  let owner: { userId: string; token: string };
  let finance: { userId: string; token: string };
  let hrd: { userId: string; token: string };
  const driverIds: string[] = [];
  const staffIds: string[] = [];
  const today = businessDate();
  const period = today.slice(0, 7);
  const dayOfMonth = Number(today.slice(8, 10));

  const call = (method: 'GET' | 'POST' | 'PUT', url: string, token: string, payload?: unknown) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...authHeader(token), ...idem(), ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
  const ok = async (method: 'GET' | 'POST' | 'PUT', url: string, token: string, payload?: unknown) => {
    const response = await call(method, url, token, payload);
    expect(response.statusCode, response.body).toBeLessThan(300);
    return response.json().data;
  };
  const code = async (method: 'GET' | 'POST' | 'PUT', url: string, token: string, payload?: unknown) => (await call(method, url, token, payload)).json().error?.code as string;
  const movements = async (referenceId: string) => (await db.select().from(accountTransactions).where(eq(accountTransactions.referenceId, referenceId))).map((row) => row.direction + ' ' + row.amount);
  const balanced = async () => {
    for (const entry of await journalEntries(db, null, addDays(today, 40))) expect(entry.lines.reduce((sum, line) => sum + line.debit - line.credit, 0)).toBe(0);
  };

  beforeAll(async () => {
    ({ areaId } = await prepareDatabase(db));
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3362));
    owner = await createActor(db, 'OWNER', 'Owner Kasbon', { type: 'GLOBAL' }, { elevated: true });
    finance = await createActor(db, 'FINANCE_ADMIN', 'Finance Kasbon', { type: 'GLOBAL' }, { elevated: true });
    hrd = await createActor(db, 'HRD', 'HRD Kasbon');
    if (!await findActiveSaldoAccount(db)) await db.insert(companyAccounts).values({ name: 'Saldo Uji Kasbon', type: 'SALDO', openingBalance: 50_000_000 });
  });

  afterAll(async () => {
    await db.delete(appSettings).where(eq(appSettings.key, 'kasbon_rules'));
    if (staffIds.length) {
      const rows = await db.select({ id: staffKasbons.id }).from(staffKasbons).where(inArray(staffKasbons.userId, staffIds));
      if (rows.length) await db.delete(staffKasbonRepayments).where(inArray(staffKasbonRepayments.kasbonId, rows.map((row) => row.id)));
      await db.delete(staffKasbons).where(inArray(staffKasbons.userId, staffIds));
    }
    if (driverIds.length) {
      await db.delete(driverKasbons).where(inArray(driverKasbons.driverId, driverIds));
      await db.delete(driverBalanceEntries).where(inArray(driverBalanceEntries.driverId, driverIds));
    }
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('lets Admin OPS borrow half of the base salary earned so far, repaid from the salary slip and restored on void', async () => {
    const ops = await createActor(db, 'OPS_ADMIN', 'Ops Kasbon');
    staffIds.push(ops.userId);
    await ok('PUT', '/admin/staff/' + ops.userId + '/rate', owner.token, { daily_rate: 100_000 });
    await db.insert(staffAttendance).values(Array.from({ length: dayOfMonth }, (_, i) => ({ userId: ops.userId, attendanceType: 'CHECK_IN', businessDate: period + '-' + String(i + 1).padStart(2, '0'), occurredAt: new Date(period + '-' + String(i + 1).padStart(2, '0') + 'T06:00:00+07:00') })));
    const limit = dayOfMonth * 50_000;

    expect(await ok('GET', '/staff/kasbon', ops.token)).toMatchObject({ accrued: dayOfMonth * 100_000, limit, available: limit });
    expect(await code('POST', '/staff/kasbon', ops.token, { amount: limit + 10_000, reason: 'Keperluan' })).toBe('KASBON_OVER_LIMIT');
    expect((await call('GET', '/staff/kasbon', finance.token)).statusCode).toBe(403);
    const asked = await ok('POST', '/staff/kasbon', ops.token, { amount: 50_000, reason: 'Keperluan keluarga' });
    expect(await code('POST', '/staff/kasbon', ops.token, { amount: 10_000, reason: 'Dobel' })).toBe('KASBON_PENDING');
    expect((await call('POST', '/admin/staff-kasbons/' + asked.id + '/review', hrd.token, { decision: 'APPROVE', proof: tinyJpeg(1) })).statusCode).toBe(403);
    await ok('POST', '/admin/staff-kasbons/' + asked.id + '/review', finance.token, { decision: 'APPROVE', proof: tinyJpeg(1) });
    expect(await movements(asked.id)).toEqual(['OUT 50000']);
    expect((await ok('GET', '/staff/kasbon', ops.token)).available).toBe(limit - 50_000);

    const slip = await ok('POST', '/admin/payroll/slips', finance.token, { user_id: ops.userId, period_month: period });
    const gross = dayOfMonth * 100_000 - slip.bpjstk_deduction;
    expect(slip).toMatchObject({ kasbon_deduction: 50_000, total_amount: gross - 50_000 });
    await ok('POST', '/admin/payroll/slips/' + slip.id + '/pay', finance.token, { proof: tinyJpeg(2) });
    const [kasbon] = await db.select().from(staffKasbons).where(eq(staffKasbons.id, asked.id));
    expect(kasbon).toMatchObject({ status: 'PAID', repaidAmount: 50_000 });
    const [repayment] = await db.select().from(staffKasbonRepayments).where(eq(staffKasbonRepayments.kasbonId, asked.id));
    expect(await movements(repayment!.id)).toEqual(['IN 50000']);
    const [expense] = await db.select().from(operatingExpenses).where(eq(operatingExpenses.createdBy, finance.userId));
    expect(expense!.amount).toBe(gross);
    await balanced();

    await ok('POST', '/admin/payroll/slips/' + slip.id + '/void', finance.token, { reason: 'Salah periode' });
    const [restored] = await db.select().from(staffKasbons).where(eq(staffKasbons.id, asked.id));
    expect(restored).toMatchObject({ status: 'ACTIVE', repaidAmount: 0 });
    expect((await movements(repayment!.id)).sort()).toEqual(['IN 50000', 'OUT 50000']);
    await balanced();
  });

  it('runs a driver kasbon from request to payoff: rules, HRD, Finance, installments and extra payment', async () => {
    const driver = await createDriver(db, areaId, { balanceAmount: 200_000, joinedAt: new Date(Date.now() - 200 * 86_400_000) });
    driverIds.push(driver.driverId);
    expect(await ok('GET', '/driver/kasbon', driver.token)).toMatchObject({ visible: false, eligible: false });
    expect(await code('POST', '/driver/kasbon', driver.token, { amount: 100_000, method: 'DAILY', reason: 'Servis motor' })).toBe('KASBON_NOT_ELIGIBLE');

    expect((await call('PUT', '/admin/kasbon-settings', finance.token, {})).statusCode).toBeGreaterThanOrEqual(400);
    const rules = (await ok('GET', '/admin/kasbon-settings', owner.token)).rules;
    await ok('PUT', '/admin/kasbon-settings', owner.token, { ...rules, min_on_bid_days: 0, min_orders: 0 });
    expect(await ok('GET', '/driver/kasbon', driver.token)).toMatchObject({ visible: true, eligible: true, limit: 300_000, tier: 1 });
    expect(await code('POST', '/driver/kasbon', driver.token, { amount: 400_000, method: 'DAILY', reason: 'Servis motor' })).toBe('KASBON_OVER_LIMIT');
    const asked = await ok('POST', '/driver/kasbon', driver.token, { amount: 100_000, method: 'DAILY', reason: 'Servis motor' });

    const approval = { decision: 'APPROVE', amount: 100_000, method: 'DAILY', due_date: addDays(today, 5), proof: tinyJpeg(3) };
    expect(await code('POST', '/admin/driver-kasbons/' + asked.id + '/approve', finance.token, approval)).toBe('KASBON_PROCESSED');
    expect((await call('POST', '/admin/driver-kasbons/' + asked.id + '/verify', finance.token, { decision: 'APPROVE' })).statusCode).toBe(403);
    // The Owner only watches (Cak Ed, 27 Des 2026): HRD verifies first, then Finance decides.
    expect((await call('POST', '/admin/driver-kasbons/' + asked.id + '/verify', owner.token, { decision: 'APPROVE' })).statusCode).toBe(403);
    await ok('POST', '/admin/driver-kasbons/' + asked.id + '/verify', hrd.token, { decision: 'APPROVE' });
    expect((await call('POST', '/admin/driver-kasbons/' + asked.id + '/approve', hrd.token, approval)).statusCode).toBe(403);
    expect((await call('POST', '/admin/driver-kasbons/' + asked.id + '/approve', owner.token, approval)).statusCode).toBe(403);
    expect((await call('POST', '/admin/driver-kasbons/' + asked.id + '/approve', owner.token, { decision: 'REJECT', note: 'Tidak boleh' })).statusCode).toBe(403);
    expect(await ok('GET', '/admin/driver-kasbons', owner.token)).toMatchObject({ can_verify: false, can_approve: false, is_owner: true });
    expect(await ok('POST', '/admin/driver-kasbons/' + asked.id + '/approve', finance.token, approval)).toMatchObject({ status: 'ACTIVE', installment_amount: 20_000, due_date: addDays(today, 5) });
    expect(await movements(asked.id)).toEqual(['OUT 100000']);
    expect((await call('POST', '/admin/driver-kasbons/' + asked.id + '/due-date', owner.token, { due_date: addDays(today, 9) })).statusCode).toBe(403);

    const saldo = async () => (await db.select({ balance: drivers.balanceAmount }).from(drivers).where(eq(drivers.id, driver.driverId)))[0]!.balance;
    await runKasbonInstallments(db, today, null);
    expect(await saldo()).toBe(200_000);
    await runKasbonInstallments(db, addDays(today, 1), null);
    await runKasbonInstallments(db, addDays(today, 1), null);
    expect(await saldo()).toBe(180_000);
    expect(await code('POST', '/driver/kasbon/' + asked.id + '/pay', driver.token, { amount: 90_000 })).toBe('KASBON_OVERPAY');
    await ok('POST', '/driver/kasbon/' + asked.id + '/pay', driver.token, { amount: 30_000 });
    expect(await saldo()).toBe(150_000);
    expect(await code('POST', '/driver/refund-requests', driver.token, {})).toBe('KASBON_UNPAID');

    // On the due date everything left is taken at once.
    await runKasbonInstallments(db, addDays(today, 5), null);
    expect(await saldo()).toBe(100_000);
    const [done] = await db.select().from(driverKasbons).where(eq(driverKasbons.id, asked.id));
    expect(done).toMatchObject({ status: 'PAID', repaidAmount: 100_000, wasLate: false });
    // Paid on time: the next limit is the second tier.
    expect(await ok('GET', '/driver/kasbon', driver.token)).toMatchObject({ limit: 500_000, tier: 2 });
    await balanced();
  });

  /** A paid-out kasbon of Rp100.000 for a new driver with Rp200.000 of saldo. */
  const paidOut = async (method: 'DAILY' | 'WEEKLY', dueDays: number) => {
    const driver = await createDriver(db, areaId, { balanceAmount: 200_000 });
    driverIds.push(driver.driverId);
    await ok('POST', '/admin/drivers/' + driver.driverId + '/kasbon-access', owner.token, { mode: 'ALLOW' });
    const asked = await ok('POST', '/driver/kasbon', driver.token, { amount: 100_000, method, reason: 'Jadwal cicilan' });
    await ok('POST', '/admin/driver-kasbons/' + asked.id + '/verify', hrd.token, { decision: 'APPROVE' });
    await ok('POST', '/admin/driver-kasbons/' + asked.id + '/approve', finance.token, { decision: 'APPROVE', amount: 100_000, method, due_date: addDays(today, dueDays), proof: tinyJpeg(5) });
    const repaid = async () => (await db.select().from(driverKasbons).where(eq(driverKasbons.id, asked.id)))[0]!.repaidAmount;
    const run = async (days: number) => { await runKasbonInstallments(db, addDays(today, days), null); return repaid(); };
    return { run };
  };

  it('takes a daily installment every day, never twice, and catches up a missed night', async () => {
    const { run } = await paidOut('DAILY', 10);
    expect(await run(0)).toBe(0);
    expect(await run(1)).toBe(10_000);
    expect(await run(1)).toBe(10_000);
    expect(await run(2)).toBe(20_000);
    expect(await run(5)).toBe(50_000); // nights 3 and 4 were missed
    expect(await run(4)).toBe(50_000);
    expect(await run(6)).toBe(60_000);
  });

  it('takes a weekly installment every seventh day after the approval only', async () => {
    const { run } = await paidOut('WEEKLY', 28);
    expect(await run(1)).toBe(0);
    expect(await run(6)).toBe(0);
    expect(await run(7)).toBe(25_000);
    expect(await run(7)).toBe(25_000);
    expect(await run(8)).toBe(25_000);
    expect(await run(13)).toBe(25_000);
    expect(await run(14)).toBe(50_000);
    expect(await run(22)).toBe(75_000); // the night of day 21 was missed
    expect(await run(27)).toBe(75_000);
    expect(await run(28)).toBe(100_000);
  });

  it('treats an installment the saldo cannot cover as late, and lets the Owner block or allow a driver', async () => {
    const driver = await createDriver(db, areaId, { balanceAmount: 0 });
    driverIds.push(driver.driverId);
    expect((await ok('GET', '/driver/kasbon', driver.token)).eligible).toBe(false); // too new
    await ok('POST', '/admin/drivers/' + driver.driverId + '/kasbon-access', owner.token, { mode: 'ALLOW' });
    expect((await ok('GET', '/driver/kasbon', driver.token)).eligible).toBe(true);
    const asked = await ok('POST', '/driver/kasbon', driver.token, { amount: 100_000, method: 'WEEKLY', reason: 'Ban motor' });
    await ok('POST', '/admin/driver-kasbons/' + asked.id + '/verify', hrd.token, { decision: 'APPROVE' });
    await ok('POST', '/admin/driver-kasbons/' + asked.id + '/approve', finance.token, { decision: 'APPROVE', amount: 100_000, method: 'WEEKLY', due_date: addDays(today, 14), proof: tinyJpeg(4) });
    await runKasbonInstallments(db, addDays(today, 6), null);
    expect((await db.select().from(driverKasbons).where(eq(driverKasbons.id, asked.id)))[0]!.repaidAmount).toBe(0);
    await runKasbonInstallments(db, addDays(today, 7), null);
    await runKasbonInstallments(db, addDays(today, 14), null);
    expect((await db.select().from(driverKasbons).where(eq(driverKasbons.id, asked.id)))[0]).toMatchObject({ status: 'PAID', wasLate: true });
    await ok('POST', '/admin/drivers/' + driver.driverId + '/kasbon-access', owner.token, { mode: 'BLOCK', note: 'Telat' });
    expect((await ok('GET', '/driver/kasbon', driver.token)).eligible).toBe(false);
    expect((await ok('GET', '/admin/driver-kasbons', hrd.token)).can_verify).toBe(true);
  });

  it('refuses to pay out a kasbon once the Owner has blocked the driver, while Finance can still reject it', async () => {
    const driver = await createDriver(db, areaId, { balanceAmount: 200_000 });
    driverIds.push(driver.driverId);
    await ok('POST', '/admin/drivers/' + driver.driverId + '/kasbon-access', owner.token, { mode: 'ALLOW' });
    const asked = await ok('POST', '/driver/kasbon', driver.token, { amount: 100_000, method: 'DAILY', reason: 'Servis motor' });
    await ok('POST', '/admin/driver-kasbons/' + asked.id + '/verify', hrd.token, { decision: 'APPROVE' });
    await ok('POST', '/admin/drivers/' + driver.driverId + '/kasbon-access', owner.token, { mode: 'BLOCK', note: 'Sering telat' });
    expect(await code('POST', '/admin/driver-kasbons/' + asked.id + '/approve', finance.token, { decision: 'APPROVE', amount: 100_000, method: 'DAILY', due_date: addDays(today, 10), proof: tinyJpeg(6) })).toBe('KASBON_DRIVER_BLOCKED');
    expect(await movements(asked.id)).toEqual([]);
    expect(await ok('POST', '/admin/driver-kasbons/' + asked.id + '/approve', finance.token, { decision: 'REJECT', note: 'Diblokir Owner' })).toMatchObject({ status: 'REJECTED' });
  });
});

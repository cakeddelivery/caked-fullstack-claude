import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { operatingExpenses, payrollSlips, staffAttendance, staffProfiles } from '../src/db/schema.js';
import { monthEndOf } from '../src/modules/hr/payroll-rules.js';
import { netIncomeOf, operatingExpenseOf } from '../src/modules/reports/accounting.js';
import { manualPeriodOf, unpaidSalaryOf } from '../src/modules/reports/salary-accrual.js';
import { businessDate } from '../src/shared/time.js';
import { authHeader, createActor, idem, prepareDatabase, requireTestDatabase, testConfig } from './helpers.js';

describe('manual Gaji expense: which work month it pays', () => {
  it('reads the period from the description, else treats a payday-week payment as last month', () => {
    expect(manualPeriodOf('Gaji Budi periode 2026-11', '2026-12-02')).toBe('2026-11');
    expect(manualPeriodOf('Gaji Budi November 2026', '2026-12-20')).toBe('2026-11');
    expect(manualPeriodOf('Gaji Budi', '2026-12-02')).toBe('2026-11');
    expect(manualPeriodOf('Gaji Budi', '2027-01-03')).toBe('2026-12');
    expect(manualPeriodOf('Gaji Budi', '2026-12-20')).toBe('2026-12');
  });
});

const databaseUrl = requireTestDatabase();

describe('monthEndOf', () => {
  it('returns the last day of the work month', () => {
    expect(monthEndOf('2026-10')).toBe('2026-10-31');
    expect(monthEndOf('2026-11')).toBe('2026-11-30');
    expect(monthEndOf('2028-02')).toBe('2028-02-29');
  });
});

describe.skipIf(!databaseUrl)('Gaji dicatat per bulan kerja (Owner, 11 Nov 2026)', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  const db = resources.db;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let owner: { userId: string; token: string };
  let finance: { userId: string; token: string };
  let opsId = '';
  const financeName = 'Finance Accrual ' + Date.now();
  const today = businessDate();
  const period = today.slice(0, 7);

  const call = (method: 'GET' | 'POST' | 'PUT', url: string, token: string, payload?: unknown) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...authHeader(token), ...idem(), ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });

  beforeAll(async () => {
    await prepareDatabase(db);
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3049));
    owner = await createActor(db, 'OWNER', 'Owner Accrual', { type: 'GLOBAL' }, { elevated: true });
    finance = await createActor(db, 'FINANCE_ADMIN', financeName, { type: 'GLOBAL' }, { elevated: true });
    await call('PUT', '/admin/staff/' + finance.userId + '/compensation', owner.token, { bpjstk_monthly: 0 });
    expect((await call('PUT', '/admin/staff/' + finance.userId + '/quota', owner.token, { monthly_quota: 3_000_000 })).statusCode).toBe(200);
  });
  afterAll(async () => {
    if (opsId) { // other report tests assert exact payroll figures, so remove this file's Admin Ops estimate data
      await db.delete(payrollSlips).where(eq(payrollSlips.userId, opsId));
      await db.delete(staffAttendance).where(eq(staffAttendance.userId, opsId));
    }
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('a quota draw is booked in the work month, and the unclaimed rest shows as Gaji (Belum Dibayar) and Utang Gaji', async () => {
    const before = await operatingExpenseOf(db, period + '-01', monthEndOf(period));
    expect((await call('POST', '/admin/payroll/withdrawals', finance.token, { user_id: finance.userId, amount: 1_000_000 })).statusCode).toBe(201);

    const [expense] = await db.select().from(operatingExpenses).where(and(eq(operatingExpenses.category, 'Gaji'), eq(operatingExpenses.amount, 1_000_000)));
    expect(expense?.accrualDate).toBe(monthEndOf(period));

    const unpaid = (await unpaidSalaryOf(db, today)).filter((item) => item.party === financeName && item.description.includes(period));
    expect(unpaid.reduce((sum, item) => sum + item.amount, 0)).toBe(2_000_000);

    // Laba Rugi from the start of the month counts the draw plus the unclaimed rest: the whole Rp3.000.000 quota.
    const after = await operatingExpenseOf(db, period + '-01', monthEndOf(period));
    const gaji = after.by_category.find((row) => row.category === 'Gaji')?.amount ?? 0;
    const belum = after.by_category.find((row) => row.category === 'Gaji (Belum Dibayar)')?.amount ?? 0;
    expect(gaji + belum).toBeGreaterThanOrEqual(3_000_000);
    expect(after.total - before.total).toBeGreaterThanOrEqual(0);

    const neraca = (await call('GET', '/admin/reports?type=neraca', finance.token)).json().data as { liabilities: { payable_salary: number; total: number } };
    expect(neraca.liabilities.payable_salary).toBeGreaterThanOrEqual(2_000_000);
  });

  it('Admin Ops with attendance but no slip yet is counted as an estimate, and stops once a slip exists (Owner, 13 Nov 2026)', async () => {
    const name = 'Ops Estimasi ' + Date.now();
    const ops = await createActor(db, 'OPS_ADMIN', name, { type: 'GLOBAL' });
    opsId = ops.userId;
    await db.insert(staffProfiles).values({ userId: ops.userId, dailyRate: 100_000, bpjstkMonthly: 0 });
    await db.insert(staffAttendance).values(['01', '02', '03'].map((day) => ({ userId: ops.userId, attendanceType: 'CHECK_IN', businessDate: period + '-' + day, occurredAt: new Date(period + '-' + day + 'T06:00:00+07:00') })));

    const estimate = (await unpaidSalaryOf(db, today)).filter((item) => item.party === name);
    expect(estimate.reduce((sum, item) => sum + item.amount, 0)).toBe(300_000);
    expect(estimate[0]?.description).toContain('Estimasi gaji');
    const pnl = await operatingExpenseOf(db, period + '-01', monthEndOf(period));
    expect(pnl.by_category.find((row) => row.category === 'Gaji (Belum Dibayar)')?.amount ?? 0).toBeGreaterThanOrEqual(300_000);

    // Once the slip exists it is the slip that counts (as a draft, then paid), never both.
    expect((await call('POST', '/admin/payroll/slips', owner.token, { user_id: ops.userId, period_month: period })).statusCode).toBe(201);
    const withSlip = (await unpaidSalaryOf(db, today)).filter((item) => item.party === name);
    expect(withSlip.reduce((sum, item) => sum + item.amount, 0)).toBe(300_000);
    expect(withSlip.every((item) => !item.description.includes('Estimasi'))).toBe(true);
  });

  it('a manual Gaji expense in the person\'s name stops the estimate, so the salary is not counted twice', async () => {
    const name = 'Ops Manual ' + Date.now();
    const ops = await createActor(db, 'OPS_ADMIN', name, { type: 'GLOBAL' });
    await db.insert(staffProfiles).values({ userId: ops.userId, dailyRate: 100_000, bpjstkMonthly: 0 });
    await db.insert(staffAttendance).values(['01', '02'].map((day) => ({ userId: ops.userId, attendanceType: 'CHECK_IN', businessDate: period + '-' + day, occurredAt: new Date(period + '-' + day + 'T06:00:00+07:00') })));
    expect((await unpaidSalaryOf(db, today)).filter((item) => item.party === name).reduce((sum, item) => sum + item.amount, 0)).toBe(200_000);
    await db.insert(operatingExpenses).values({ category: 'Gaji', amount: 200_000, expenseDate: today, accrualDate: monthEndOf(period), description: 'Gaji ' + name + ' periode ' + period });
    expect((await unpaidSalaryOf(db, today)).filter((item) => item.party === name)).toHaveLength(0);
  });

  it('a salary paid later still lands in its work month, not the month the cash left', async () => {
    const workDay = '2026-11-03';
    if (today <= workDay) return; // only meaningful once that work month is in the past
    const probe = 7_654_321;
    const rangeNet = async (from: string, to: string) => (await netIncomeOf(db, from, to)).operating_expense;
    const workMonthBefore = await rangeNet(workDay, workDay);
    const payDayBefore = await rangeNet(today, today);
    await db.insert(operatingExpenses).values({ category: 'Gaji', amount: probe, expenseDate: today, accrualDate: workDay, description: 'Gaji Uji periode 2026-11 (uji akrual)' });
    expect(await rangeNet(workDay, workDay) - workMonthBefore).toBe(probe);
    expect(await rangeNet(today, today) - payDayBefore).toBe(0);
    await db.update(operatingExpenses).set({ voidedAt: new Date(), voidReason: 'uji akrual' }).where(eq(operatingExpenses.amount, probe));
  });

  it('other expenses keep following the payment date', async () => {
    const probe = 4_321_001;
    const payDayBefore = (await netIncomeOf(db, today, today)).operating_expense;
    await db.insert(operatingExpenses).values({ category: 'Listrik', amount: probe, expenseDate: today, description: 'uji tanggal bayar' });
    expect((await netIncomeOf(db, today, today)).operating_expense - payDayBefore).toBe(probe);
    await db.update(operatingExpenses).set({ voidedAt: new Date(), voidReason: 'uji' }).where(eq(operatingExpenses.amount, probe));
  });
});

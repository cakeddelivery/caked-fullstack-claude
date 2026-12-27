import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { appSettings, orders, serviceTypes, staffAttendance } from '../src/db/schema.js';
import { opsDayPay, orderIncentiveShare } from '../src/modules/hr/payroll-rules.js';
import { OPS_PAY_RULES_KEY } from '../src/modules/hr/ops-pay.js';
import { businessDate } from '../src/shared/time.js';
import { authHeader, createActor, createArea, createCustomer, idem, prepareDatabase, requireTestDatabase, testConfig, tinyJpeg } from './helpers.js';

const at = (hour: number, minute = 0) => hour * 60 + minute;

describe('Admin OPS day pay (Cak Ed, 23 Des 2026)', () => {
  it('takes half the day after 10 minutes late and a whole day after 30', () => {
    expect(opsDayPay(60_000, at(7, 10), null)).toMatchObject({ late_deduction: 0, absent: false });
    expect(opsDayPay(60_000, at(7, 11), null)).toMatchObject({ late_deduction: 30_000, absent: false });
    expect(opsDayPay(60_000, at(7, 30), null)).toMatchObject({ late_deduction: 30_000, absent: false });
    expect(opsDayPay(60_000, at(7, 31), at(20))).toMatchObject({ absent: true, late_deduction: 60_000, overtime_amount: 0 });
    expect(opsDayPay(60_000, at(14, 41), null)).toMatchObject({ late_minutes: 11, late_deduction: 30_000 });
  });
  it('pays overtime per full 30 minutes after the shift at daily rate / 7.5 hours', () => {
    expect(opsDayPay(60_000, at(6, 50), at(14, 59))).toMatchObject({ overtime_blocks: 0, overtime_amount: 0 });
    expect(opsDayPay(60_000, at(6, 50), at(15, 0))).toMatchObject({ overtime_blocks: 1, overtime_amount: 4_000 });
    expect(opsDayPay(60_000, at(14, 20), at(23, 45))).toMatchObject({ overtime_blocks: 3, overtime_amount: 12_000 });
  });
  it('shares the orders above the threshold among the admins on duty', () => {
    expect(orderIncentiveShare(370, 370, 1000, 2)).toBe(0);
    expect(orderIncentiveShare(400, 370, 1000, 2)).toBe(15_000);
    expect(orderIncentiveShare(371, 370, 1000, 3)).toBe(333);
    expect(orderIncentiveShare(400, 370, 1000, 0)).toBe(0);
  });
});

const databaseUrl = requireTestDatabase();
// The test database keeps rows between runs, so each run works in a month of its own.
const year = 3000 + Math.floor(Math.random() * 6000);
const month = year + '-05';

describe.skipIf(!databaseUrl)('Admin OPS slip with late cut, overtime and order incentive', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  const db = resources.db;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let owner: { userId: string; token: string };
  let finance: { token: string };

  const call = (method: 'GET' | 'POST' | 'PUT', url: string, token: string, payload?: unknown) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...authHeader(token), ...idem(), ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
  const press = (userId: string, type: 'CHECK_IN' | 'CHECK_OUT', date: string, time: string) =>
    db.insert(staffAttendance).values({ userId, attendanceType: type, businessDate: date, occurredAt: new Date(date + 'T' + time + ':00+07:00') });

  beforeAll(async () => {
    await prepareDatabase(db);
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3069));
    owner = await createActor(db, 'OWNER', 'Owner Ops Pay', { type: 'GLOBAL' }, { elevated: true });
    finance = await createActor(db, 'FINANCE_ADMIN', 'Finance Ops Pay', { type: 'GLOBAL' }, { elevated: true });
  });
  afterAll(async () => {
    // Other test files expect the default rules.
    await db.delete(appSettings).where(eq(appSettings.key, OPS_PAY_RULES_KEY));
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('only the Owner can change the rules; the defaults are 370 orders, Rp1.000, from 1 Jan 2027', async () => {
    expect((await call('GET', '/admin/payroll/ops-rules', finance.token)).json().data).toEqual({ effective_from: '2027-01-01', order_threshold: 370, per_order: 1000 });
    expect((await call('PUT', '/admin/payroll/ops-rules', finance.token, { effective_from: month + '-02', order_threshold: 1, per_order: 1000 })).statusCode).toBe(403);
    expect((await call('PUT', '/admin/payroll/ops-rules', owner.token, { effective_from: month + '-02', order_threshold: 1, per_order: 1000 })).statusCode).toBe(200);
  });

  it('puts every part on the recap and the slip', async () => {
    const [first, second] = [await createActor(db, 'OPS_ADMIN', 'Ops Pay A'), await createActor(db, 'OPS_ADMIN', 'Ops Pay B')];
    for (const actor of [first, second]) {
      await call('PUT', '/admin/staff/' + actor.userId + '/rate', owner.token, { daily_rate: 60_000 });
      await call('PUT', '/admin/staff/' + actor.userId + '/compensation', owner.token, { bpjstk_monthly: 0 });
    }
    // 1 Mei: before the rules start, a very late day is still paid in full.
    await press(first.userId, 'CHECK_IN', month + '-01', '09:00');
    // 2 Mei: A 15 minutes late and 1 hour overtime; B on time. Three orders, two above the threshold.
    await press(first.userId, 'CHECK_IN', month + '-02', '07:15');
    await press(first.userId, 'CHECK_OUT', month + '-02', '15:30');
    await press(second.userId, 'CHECK_IN', month + '-02', '06:55');
    // 3 Mei: A more than 30 minutes late: the day is listed and cut in full.
    await press(first.userId, 'CHECK_IN', month + '-03', '07:45');
    const areaId = await createArea(db, 'OPP');
    const customer = await createCustomer(db);
    const [service] = await db.select({ id: serviceTypes.id }).from(serviceTypes).limit(1);
    for (const n of [1, 2, 3]) {
      await db.insert(orders).values({
        orderCode: 'CED-OPP-' + Date.now() + '-' + n, serviceTypeId: service!.id, customerId: customer.customerId, areaId, source: 'CUSTOMER_PORTAL', status: 'COMPLETED', paymentMethod: 'CASH_COD',
        customerNameSnapshot: 'Pelanggan Uji', customerWhatsappSnapshot: customer.whatsappNumber, pickupSnapshot: {}, destinationSnapshot: {}, deliveryFeeAmount: 10000, totalAmount: 10000,
        commissionPercent: '0', commissionAmount: 0, pricingSnapshot: {}, completedAt: new Date(month + '-02T12:00:00+07:00'),
      });
    }

    const expected = { attendance_days: 3, late_deduction: 90_000, overtime_amount: 8_000, order_incentive_amount: 1_000 };
    const recap = await call('GET', '/admin/payroll/summary?period_month=' + month, finance.token);
    expect(recap.json().data.rows.find((row: { user_id: string }) => row.user_id === first.userId)).toMatchObject({ ...expected, total: 99_000 });

    const slip = await call('POST', '/admin/payroll/slips', finance.token, { user_id: first.userId, period_month: month });
    expect(slip.json().data).toMatchObject({ ...expected, base_amount: 180_000, total_amount: 99_000 });
    expect(slip.json().data.day_details.map((day: { date: string }) => day.date)).toEqual([month + '-02', month + '-03']);

    const corrected = await call('POST', '/admin/payroll/slips', finance.token, { user_id: first.userId, period_month: month, overtime_amount: 0 });
    expect(corrected.json().data).toMatchObject({ overtime_amount: 0, total_amount: 91_000 });
    await db.delete(staffAttendance).where(and(eq(staffAttendance.userId, second.userId)));
  });

  it('counts the kasbon limit from the base salary left after late cuts, and takes the kasbon from what is left', async () => {
    const today = businessDate();
    expect((await call('PUT', '/admin/payroll/ops-rules', owner.token, { effective_from: today, order_threshold: 370, per_order: 1000 })).statusCode).toBe(200);
    const ops = await createActor(db, 'OPS_ADMIN', 'Ops Pay Kasbon');
    await call('PUT', '/admin/staff/' + ops.userId + '/rate', owner.token, { daily_rate: 60_000 });
    await call('PUT', '/admin/staff/' + ops.userId + '/compensation', owner.token, { bpjstk_monthly: 0 });
    await press(ops.userId, 'CHECK_IN', today, '07:15');

    const own = await call('GET', '/staff/kasbon', ops.token);
    expect(own.json().data).toMatchObject({ accrued: 30_000, limit: 15_000, available: 15_000 });

    const requested = await call('POST', '/staff/kasbon', ops.token, { amount: 15_000, reason: 'Uji batas sesudah telat' });
    expect(requested.statusCode, requested.body).toBe(201);
    const approved = await call('POST', '/admin/staff-kasbons/' + requested.json().data.id + '/review', finance.token, { decision: 'APPROVE', proof: tinyJpeg(9) });
    expect(approved.statusCode, approved.body).toBe(200);

    const slip = await call('POST', '/admin/payroll/slips', finance.token, { user_id: ops.userId, period_month: today.slice(0, 7) });
    expect(slip.json().data).toMatchObject({ base_amount: 60_000, late_deduction: 30_000, kasbon_deduction: 15_000, total_amount: 15_000 });
  });
});

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { eq } from 'drizzle-orm';
import { staffWith } from '../src/modules/notifications/triggers.js';
import { driverBalanceEntries, permissions, rolePermissions, roles } from '../src/db/schema.js';
import { authHeader, createActor, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe.skipIf(!databaseUrl)('HRD role: OPS Admin authority, base salary + 3% commission incentive, company-paid BPJSTK (Owner, 2 Nov 2026)', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  const db = resources.db;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let owner: { userId: string; token: string };
  let finance: { userId: string; token: string };
  let areaId: string;

  const call = (method: 'GET' | 'POST' | 'PUT', url: string, token: string, payload?: unknown) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...authHeader(token), ...idem(), ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });

  beforeAll(async () => {
    areaId = (await prepareDatabase(db)).areaId;
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3077));
    owner = await createActor(db, 'OWNER', 'Owner HRD Test', { type: 'GLOBAL' }, { elevated: true });
    finance = await createActor(db, 'FINANCE_ADMIN', 'Finance HRD Test', { type: 'GLOBAL' }, { elevated: true });
  });
  afterAll(async () => {
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('gives HRD the same permissions as OPS Admin (including driver applicant review)', async () => {
    const grantsOf = async (code: string) => (await db.select({ key: permissions.code }).from(rolePermissions).innerJoin(roles, eq(roles.id, rolePermissions.roleId)).innerJoin(permissions, eq(permissions.id, rolePermissions.permissionId)).where(eq(roles.code, code))).map((row) => row.key).sort();
    const hrd = await grantsOf('HRD');
    expect(hrd.length).toBeGreaterThan(5);
    // HRD = OPS Admin plus the right to verify staff registrations (Cak Ed, 14 Des 2026) and to open Tarif Dan Layanan (27 Des 2026).
    expect(hrd).toEqual([...(await grantsOf('OPS_ADMIN')), 'staff.applications.review', 'settings.tariff.read', 'partners.tariff.manage', 'game.config.manage'].sort());
    expect(await grantsOf('OPS_ADMIN')).not.toContain('staff.applications.review');
    expect(hrd).toContain('drivers.applications.review');
    expect(hrd).not.toContain('payroll.manage');
  });

  it('sends new driver applicant notices to HRD, OPS Admin and Owner (not Finance)', async () => {
    const hrd = await createActor(db, 'HRD', 'HRD Notif');
    const ops = await createActor(db, 'OPS_ADMIN', 'Ops Notif');
    const recipients = (await staffWith(db, 'drivers.applications.review')).map((row) => row.id);
    expect(recipients).toEqual(expect.arrayContaining([hrd.userId, ops.userId, owner.userId]));
    expect(recipients).not.toContain(finance.userId);
  });

  it('pays HRD Gaji Pokok + 3% of the month total driver commission, snapshotted on the slip', async () => {
    const hrd = await createActor(db, 'HRD', 'HRD Salary');
    const driver = await createDriver(db, areaId);
    const period = String(2100 + Math.floor(Math.random() * 7000)) + '-05'; // unique per run: the commission sum covers the whole month across all drivers
    await db.insert(driverBalanceEntries).values([
      { driverId: driver.driverId, entryType: 'ORDER_COMMISSION', amount: -400000, balanceAfter: 0, businessDate: period + '-03', description: 'Komisi uji 1' },
      { driverId: driver.driverId, entryType: 'ORDER_COMMISSION', amount: -600000, balanceAfter: 0, businessDate: period + '-20', description: 'Komisi uji 2' },
      { driverId: driver.driverId, entryType: 'DAILY_DUES', amount: -5000, balanceAfter: 0, businessDate: period + '-20', description: 'Iuran (bukan komisi)' },
      // Owner, 2 Nov 2026: rewards paid to drivers that month are subtracted from the commission base.
      { driverId: driver.driverId, entryType: 'DAILY_REWARD', amount: 200000, balanceAfter: 0, businessDate: period + '-21', description: 'Reward uji' },
      // Audit keuangan 14 Des 2026: a commission lowered after the order completed (credit back to the driver) also leaves the base.
      { driverId: driver.driverId, entryType: 'ADJUSTMENT', amount: 100000, balanceAfter: 0, businessDate: period + '-22', description: 'Koreksi komisi uji', metadata: { commission_before: 600000, commission_after: 500000 } },
      // Other adjustments (e.g. a manual top-up correction) do not touch it.
      { driverId: driver.driverId, entryType: 'ADJUSTMENT', amount: 7000, balanceAfter: 0, businessDate: period + '-22', description: 'Koreksi lain', metadata: { kind: 'SALAH_CATAT' } },
    ]);

    expect((await call('PUT', '/admin/staff/' + hrd.userId + '/compensation', finance.token, { base_salary: 2_000_000 })).statusCode).toBe(403);
    const set = await call('PUT', '/admin/staff/' + hrd.userId + '/compensation', owner.token, { base_salary: 2_000_000, bpjstk_monthly: 50_000 });
    expect(set.statusCode).toBe(200);
    expect(set.json().data).toMatchObject({ base_salary: 2_000_000, incentive_bps: 300, bpjstk_monthly: 50_000, bpjstk_company_bps: 6000 });

    const summary = await call('GET', '/admin/payroll/summary?period_month=' + period, finance.token);
    const row = summary.json().data.rows.find((r: { user_id: string }) => r.user_id === hrd.userId);
    expect(row).toMatchObject({ kind: 'FIXED', role: 'HRD', base_salary: 2_000_000, commission_base: 700_000, incentive_amount: 21_000, bpjstk_deduction: 20_000, total: 2_001_000, bpjstk_due: 50_000, bpjstk_company_share: 30_000, bpjstk_employee_share: 20_000 });

    const slip = await call('POST', '/admin/payroll/slips', finance.token, { user_id: hrd.userId, period_month: period, incentive_amount: 999 });
    expect(slip.statusCode).toBe(201);
    expect(slip.json().data).toMatchObject({ base_amount: 2_000_000, incentive_amount: 21_000, commission_base: 700_000, bpjstk_deduction: 20_000, total_amount: 2_001_000 });

    // The HRD's own slip list does not reveal what the incentive was computed from.
    const own = (await call('GET', '/staff/payroll-slips', hrd.token)).json().data as Record<string, unknown>[];
    expect(own[0]).toMatchObject({ incentive_amount: 21_000, total_amount: 2_001_000 });
    expect(own[0]).not.toHaveProperty('commission_base');
    // The slip is left as a DRAFT on purpose: paying it would drain the shared Saldo that other test files read concurrently.
  });

  it('defaults: HRD Gaji Pokok Rp700.000, BPJSTK Rp28.400 of which 60% company; the Owner\'s is fully company-paid', async () => {
    const hrd = await createActor(db, 'HRD', 'HRD Defaults');
    const period = '2026-10';
    const rows = (await call('GET', '/admin/payroll/summary?period_month=' + period, finance.token)).json().data.rows as { user_id: string }[];
    expect(rows.find((r) => r.user_id === hrd.userId)).toMatchObject({ base_salary: 700_000, bpjstk_monthly: 28_400, bpjstk_company_share: 17_040, bpjstk_employee_share: 11_360, bpjstk_deduction: 11_360 });
    expect(rows.find((r) => r.user_id === owner.userId)).toMatchObject({ bpjstk_monthly: 28_400, bpjstk_company_share: 28_400, bpjstk_employee_share: 0, bpjstk_deduction: 0 });
    expect(rows.find((r) => r.user_id === finance.userId)).toMatchObject({ bpjstk_employee_share: 11_360, bpjstk_deduction: 11_360 });

    // Admin Finance: the 40% share is withheld from the monthly quota, so the full quota can no longer be drawn.
    const fin = await createActor(db, 'FINANCE_ADMIN', 'Finance Potong BPJSTK');
    expect((await call('PUT', '/admin/staff/' + fin.userId + '/quota', owner.token, { monthly_quota: 3_000_000 })).statusCode).toBe(200);
    expect((await call('POST', '/admin/payroll/withdrawals', finance.token, { user_id: fin.userId, amount: 3_000_000 })).statusCode).toBe(422);
    const rowsNow = (await call('GET', '/admin/payroll/summary', finance.token)).json().data.rows as { user_id: string }[];
    expect(rowsNow.find((r) => r.user_id === fin.userId)).toMatchObject({ quota: 3_000_000, total: 2_988_640, remaining: 2_988_640, bpjstk_deduction: 11_360 });
  });

  it('sets and pays company BPJSTK for OPS Admin, once per month, and can void it', async () => {
    const ops = await createActor(db, 'OPS_ADMIN', 'Ops Bpjs');
    const hrdOnlyRate = await call('PUT', '/admin/staff/' + ops.userId + '/compensation', owner.token, { base_salary: 1 });
    expect(hrdOnlyRate.statusCode).toBe(422);

    const period = '2026-10';
    expect((await call('PUT', '/admin/staff/' + ops.userId + '/compensation', owner.token, { bpjstk_monthly: 0 })).statusCode).toBe(200);
    expect((await call('POST', '/admin/payroll/bpjstk', finance.token, { user_id: ops.userId, period_month: period })).statusCode).toBe(422);
    expect((await call('PUT', '/admin/staff/' + ops.userId + '/compensation', owner.token, { bpjstk_monthly: 40_000, bpjstk_company_bps: 7000 })).statusCode).toBe(200);

    const pay = await call('POST', '/admin/payroll/bpjstk', finance.token, { user_id: ops.userId, period_month: period });
    expect(pay.statusCode).toBe(201);
    expect(pay.json().data).toMatchObject({ amount: 40_000, company_share: 28_000, employee_share: 12_000 });
    expect((await call('POST', '/admin/payroll/bpjstk', finance.token, { user_id: ops.userId, period_month: period })).statusCode).toBe(409);

    const summary = await call('GET', '/admin/payroll/summary?period_month=' + period, finance.token);
    expect(summary.json().data.rows.find((r: { user_id: string }) => r.user_id === ops.userId)).toMatchObject({ bpjstk_paid: true, bpjstk_due: 0, bpjstk_payment_id: pay.json().data.id });

    expect((await call('POST', '/admin/payroll/bpjstk/' + pay.json().data.id + '/void', finance.token, { reason: 'Salah input' })).statusCode).toBe(200);
    // Voiding restored the Saldo; paying again is allowed (one active payment per month) but is not repeated here to keep the shared Saldo untouched.
  });
});

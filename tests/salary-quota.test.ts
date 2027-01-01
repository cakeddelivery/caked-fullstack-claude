import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { accountTransactions, notificationOutbox, operatingExpenses, staffAttendance } from '../src/db/schema.js';
import { findActiveSaldoAccount } from '../src/modules/finance/accounts.js';
import { payDateOf } from '../src/modules/hr/payroll.js';
import { businessDate } from '../src/shared/time.js';
import { authHeader, createActor, idem, prepareDatabase, requireTestDatabase, testConfig } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe('payDateOf', () => {
  it('pays on the 2nd of the following month (Owner, 25 Okt 2026)', () => {
    expect(payDateOf('2026-10')).toBe('2026-11-02');
    expect(payDateOf('2026-12')).toBe('2027-01-02');
  });
});

describe.skipIf(!databaseUrl)('Salary quota, payroll recap, money map and reward reallocation (Owner, 25 Okt 2026)', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  const db = resources.db;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let owner: { userId: string; token: string };
  let finance: { userId: string; token: string };
  const period = businessDate().slice(0, 7);

  const call = (method: 'GET' | 'POST' | 'PUT', url: string, token: string, payload?: unknown) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...authHeader(token), ...idem(), ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });

  beforeAll(async () => {
    await prepareDatabase(db);
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3047));
    owner = await createActor(db, 'OWNER', 'Owner Quota', { type: 'GLOBAL' }, { elevated: true });
    finance = await createActor(db, 'FINANCE_ADMIN', 'Finance Quota', { type: 'GLOBAL' }, { elevated: true });
    // No BPJSTK withholding in these quota figures (the split is covered in hrd-payroll.test.ts).
    await app.inject({ method: 'PUT', url: '/api/v1/admin/staff/' + finance.userId + '/compensation', headers: { ...authHeader(owner.token), ...idem(), 'content-type': 'application/json' }, payload: JSON.stringify({ bpjstk_monthly: 0 }) });
  });
  afterAll(async () => {
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('only the Owner sets a quota, and only for Admin Finance / Owner accounts', async () => {
    const ops = await createActor(db, 'OPS_ADMIN', 'Ops Quota');
    expect((await call('PUT', '/admin/staff/' + finance.userId + '/quota', finance.token, { monthly_quota: 3_000_000 })).statusCode).toBe(403);
    expect((await call('PUT', '/admin/staff/' + ops.userId + '/quota', owner.token, { monthly_quota: 3_000_000 })).statusCode).toBe(404);
    expect((await call('PUT', '/admin/staff/' + finance.userId + '/quota', owner.token, { monthly_quota: 3_000_000 })).json().data).toMatchObject({ monthly_quota: 3_000_000 });
    expect((await call('PUT', '/admin/staff/' + owner.userId + '/quota', owner.token, { monthly_quota: 3_000_000 })).statusCode).toBe(200);
  });

  it('draws the quota in instalments, refuses to exceed it, books a Gaji expense and Saldo OUT, and void gives the quota back', async () => {
    const saldo = await findActiveSaldoAccount(db);
    const first = await call('POST', '/admin/payroll/withdrawals', finance.token, { user_id: finance.userId, amount: 1_200_000, note: 'Pengambilan pertama' });
    expect(first.statusCode).toBe(201);
    expect(first.json().data).toMatchObject({ amount: 1_200_000, remaining: 1_800_000, period_month: period });
    const { saldo_after: saldoAfter, saldo_warning: saldoWarning } = first.json().data as { saldo_after: number | null; saldo_warning: string | null };
    expect(saldoAfter).not.toBeNull();
    expect(saldoWarning === null).toBe(saldoAfter! >= 0);
    // Audit 31 Okt 2026 (N3): a negative saldo is also sent to everyone who manages payroll, not only shown to the person drawing.
    const notices = await db.select().from(notificationOutbox).where(eq(notificationOutbox.kind, 'PAYROLL_NEGATIVE_SALDO'));
    if (saldoWarning) expect(notices.length).toBeGreaterThan(0);

    const tooMuch = await call('POST', '/admin/payroll/withdrawals', finance.token, { user_id: finance.userId, amount: 1_800_001 });
    expect(tooMuch.statusCode).toBe(422);
    expect(tooMuch.json().error.code).toBe('QUOTA_EXCEEDED');

    const second = await call('POST', '/admin/payroll/withdrawals', finance.token, { user_id: finance.userId, amount: 1_800_000 });
    expect(second.statusCode).toBe(201);
    expect(second.json().data.remaining).toBe(0);
    expect((await call('POST', '/admin/payroll/withdrawals', finance.token, { user_id: finance.userId, amount: 1 })).statusCode).toBe(422);

    const expenses = await db.select().from(operatingExpenses).where(eq(operatingExpenses.category, 'Gaji'));
    expect(expenses.filter((row) => row.amount === 1_200_000 && row.description?.includes('pengambilan kuota')).length).toBeGreaterThan(0);
    const tx = await db.select().from(accountTransactions).where(and(eq(accountTransactions.accountId, saldo!.id), eq(accountTransactions.source, 'OPERATING_EXPENSE'), eq(accountTransactions.direction, 'OUT')));
    expect(tx.some((row) => row.amount === 1_200_000)).toBe(true);

    const voided = await call('POST', '/admin/payroll/withdrawals/' + first.json().data.id + '/void', finance.token, { reason: 'Salah catat' });
    expect(voided.statusCode).toBe(200);
    expect((await call('POST', '/admin/payroll/withdrawals/' + first.json().data.id + '/void', finance.token, { reason: 'Lagi' })).statusCode).toBe(409);
    const again = await call('POST', '/admin/payroll/withdrawals', finance.token, { user_id: finance.userId, amount: 1_200_000 });
    expect(again.statusCode).toBe(201);

    expect((await call('POST', '/admin/payroll/withdrawals', finance.token, { user_id: finance.userId, amount: 1000, period_month: '2999-01' })).statusCode).toBe(422);
    const list = await call('GET', '/admin/payroll/withdrawals?user_id=' + finance.userId + '&period_month=' + period, finance.token);
    expect(list.json().data.filter((row: { voided: boolean }) => !row.voided)).toHaveLength(2);
  });

  it('refuses a withdrawal for someone without a quota', async () => {
    const other = await createActor(db, 'FINANCE_ADMIN', 'Finance Tanpa Kuota', { type: 'GLOBAL' });
    const res = await call('POST', '/admin/payroll/withdrawals', finance.token, { user_id: other.userId, amount: 1000 });
    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe('NO_QUOTA');
  });

  it('recaps everyone for the month: Admin Ops by attendance, Admin Finance and Owner by quota, with the payday', async () => {
    const ops = await createActor(db, 'OPS_ADMIN', 'Ops Rekap');
    await call('PUT', '/admin/staff/' + ops.userId + '/rate', owner.token, { daily_rate: 70000 });
    await call('PUT', '/admin/staff/' + ops.userId + '/compensation', owner.token, { bpjstk_monthly: 0 });
    await call('POST', '/staff/attendance/check-in', ops.token);
    // Datang tepat waktu: sejak 1 Jan 2027 absen lebih dari 30 menit terlambat dipotong penuh, jadi jam tes tidak boleh ikut jam mesin.
    await db.update(staffAttendance).set({ occurredAt: new Date(businessDate() + 'T06:00:00+07:00') }).where(eq(staffAttendance.userId, ops.userId));

    const res = await call('GET', '/admin/payroll/summary?period_month=' + period, finance.token);
    expect(res.statusCode).toBe(200);
    const data = res.json().data;
    expect(data.pay_date).toBe(payDateOf(period));
    const row = (id: string) => data.rows.find((r: { user_id: string }) => r.user_id === id);
    expect(row(ops.userId)).toMatchObject({ kind: 'ATTENDANCE', attendance_days: 1, total: 70000, due: 70000 });
    expect(row(finance.userId)).toMatchObject({ kind: 'QUOTA', quota: 3_000_000, taken: 3_000_000, remaining: 0, due: 0 });
    expect(row(owner.userId)).toMatchObject({ kind: 'QUOTA', quota: 3_000_000, taken: 0, remaining: 3_000_000, due: 3_000_000 });
    expect(data.totals.due).toBeGreaterThanOrEqual(3_070_000);
    expect(data.totals.total).toBe(data.rows.reduce((s: number, r: { total: number }) => s + r.total, 0));
  });

  it('money map splits the Saldo account into parts that belong to others and what is left for the company', async () => {
    const res = await call('GET', '/admin/accounts/money-map', finance.token);
    expect(res.statusCode).toBe(200);
    const data = res.json().data;
    const keys = data.components.map((c: { key: string }) => c.key);
    expect(keys).toEqual(['DRIVER_BALANCE', 'BPJS', 'SALARY_QUOTA', 'TAX', 'DANA_DENDA']);
    expect(data.components.find((c: { key: string }) => c.key === 'SALARY_QUOTA').amount).toBeGreaterThanOrEqual(3_000_000);
    expect(data.plotted_total).toBe(data.components.reduce((s: number, c: { amount: number }) => s + c.amount, 0));
    expect(data.company_free_money).toBe(data.reference_balance - data.plotted_total);
    expect(data.shortfall).toBe(data.company_free_money < 0);

    const check = await call('POST', '/admin/accounts/' + data.account_id + '/reconciliations', finance.token, { actual_balance: Math.max(data.ledger_balance, 0) + 5000, note: 'Uji selisih Peta Uang' });
    expect(check.statusCode).toBe(201);
    const after = (await call('GET', '/admin/accounts/money-map', finance.token)).json().data;
    expect(after.reference_source).toBe('ACTUAL');
    // Uang yang seharusnya ada = saldo bank yang dicek + QRIS yang belum cair (top-up tes lain di basis data bersama).
    const qris = (await call('GET', '/admin/finance/qris-unsettled', finance.token)).json().data.amount;
    expect(after.reference_balance).toBe(Math.max(data.ledger_balance, 0) + 5000 + qris);
    expect(after.last_check).toMatchObject({ difference: Math.max(data.ledger_balance, 0) + 5000 - data.ledger_balance, checked_today: true });
  });

  it('arus kas shows reward as a reallocation to driver saldo, not as cash out', async () => {
    const res = await call('GET', '/admin/reports?type=arus-kas', owner.token);
    expect(res.statusCode).toBe(200);
    const data = res.json().data;
    expect(data.reallocation).toMatchObject({ reward_to_driver_balance: expect.any(Number), collector_fee_to_driver_balance: expect.any(Number) });
    expect(data.net_cash_flow).toBe(data.operating.cash_in.driver_topup - data.operating.cash_out.operating_expense - data.operating.cash_out.driver_refund - data.operating.cash_out.kasbon);
  });

  it('leaves the Saldo account as it found it by voiding the test withdrawals', async () => {
    const list = await call('GET', '/admin/payroll/withdrawals?user_id=' + finance.userId + '&period_month=' + period, finance.token);
    for (const row of list.json().data.filter((item: { voided: boolean }) => !item.voided)) {
      expect((await call('POST', '/admin/payroll/withdrawals/' + row.id + '/void', finance.token, { reason: 'Bersihkan data tes' })).statusCode).toBe(200);
    }
  });
});

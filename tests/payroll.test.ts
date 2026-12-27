import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { accountTransactions, operatingExpenses, staffAttendance } from '../src/db/schema.js';
import { findActiveSaldoAccount } from '../src/modules/finance/accounts.js';
import { businessDate } from '../src/shared/time.js';
import { authHeader, createActor, idem, prepareDatabase, requireTestDatabase, testConfig, tinyJpeg } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe.skipIf(!databaseUrl)('Payroll: attendance-based slip generation, pay, and void (Owner, 12 Okt 2026)', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  const db = resources.db;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let owner: { userId: string; token: string };
  let finance: { token: string };

  const call = (method: 'GET' | 'POST' | 'PUT', url: string, token: string, payload?: unknown) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...authHeader(token), ...idem(), ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });

  /** Moves today's just-created CHECK_IN row into an arbitrary period so a slip can be generated for it
   * deterministically, without needing to fast-forward the clock across real calendar days. Targets only today's
   * row (not the whole user), so repeated calls build up distinct days instead of collapsing onto one. */
  const backdateToday = async (userId: string, targetDate: string) =>
    db.update(staffAttendance).set({ businessDate: targetDate, occurredAt: new Date(targetDate + 'T07:00:00+07:00') }).where(and(eq(staffAttendance.userId, userId), eq(staffAttendance.businessDate, businessDate())));

  beforeAll(async () => {
    await prepareDatabase(db);
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3043));
    owner = await createActor(db, 'OWNER', 'Owner Payroll', { type: 'GLOBAL' }, { elevated: true });
    finance = await createActor(db, 'FINANCE_ADMIN', 'Finance Payroll', { type: 'GLOBAL' }, { elevated: true });
  });
  afterAll(async () => {
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('only the Owner (elevated) can set a daily rate; Finance cannot', async () => {
    const ops = await createActor(db, 'OPS_ADMIN', 'Ops Payroll 1');
    const nonElevatedOwner = await createActor(db, 'OWNER', 'Owner Payroll NonElevated');

    expect((await call('PUT', '/admin/staff/' + ops.userId + '/rate', finance.token, { daily_rate: 50000 })).statusCode).toBe(403);
    expect((await call('PUT', '/admin/staff/' + ops.userId + '/rate', nonElevatedOwner.token, { daily_rate: 50000 })).statusCode).toBe(403);

    const res = await call('PUT', '/admin/staff/' + ops.userId + '/rate', owner.token, { daily_rate: 50000 });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toMatchObject({ user_id: ops.userId, daily_rate: 50000 });

    const list = await call('GET', '/admin/staff', finance.token);
    expect(list.json().data.find((row: { user_id: string }) => row.user_id === ops.userId)).toMatchObject({ daily_rate: 50000 });
  });

  it('generates a slip from attendance days x daily rate plus a manually-entered Insentif, regenerates a DRAFT, blocks regeneration once PAID, and posts cash out + VOID reverses it', async () => {
    const ops = await createActor(db, 'OPS_ADMIN', 'Ops Payroll 2');
    await call('PUT', '/admin/staff/' + ops.userId + '/rate', owner.token, { daily_rate: 60000 });
    // No BPJSTK withholding here, so the figures stay attendance x rate + Insentif (the split is covered in hrd-payroll.test.ts).
    await call('PUT', '/admin/staff/' + ops.userId + '/compensation', owner.token, { bpjstk_monthly: 0 });

    const period = '2031-03';
    for (const day of ['01', '02', '03']) {
      await call('POST', '/staff/attendance/check-in', ops.token);
      await backdateToday(ops.userId, period + '-' + day);
    }

    const generated = await call('POST', '/admin/payroll/slips', finance.token, { user_id: ops.userId, period_month: period, incentive_amount: 25000, note: 'Bonus rajin' });
    expect(generated.statusCode).toBe(201);
    const slip = generated.json().data;
    expect(slip).toMatchObject({ attendance_days: 3, daily_rate: 60000, base_amount: 180000, incentive_amount: 25000, total_amount: 205000, status: 'DRAFT' });
    expect(slip.slip_number).toMatch(/^SLP-\d{6}-\d{4}$/);

    const regenerated = await call('POST', '/admin/payroll/slips', finance.token, { user_id: ops.userId, period_month: period, incentive_amount: 40000 });
    expect(regenerated.statusCode).toBe(201);
    expect(regenerated.json().data).toMatchObject({ id: slip.id, incentive_amount: 40000, total_amount: 220000 });

    const saldoBefore = await findActiveSaldoAccount(db);
    const paid = await call('POST', '/admin/payroll/slips/' + slip.id + '/pay', finance.token, { proof: tinyJpeg(7) });
    expect(paid.statusCode).toBe(200);
    expect(paid.json().data).toMatchObject({ status: 'PAID', total_amount: 220000 });
    expect(paid.json().data.pay_proof_file_id).toBeTruthy();

    // PAYROLL_SLIP was missing from the shared /files/:id dispatcher entirely (every role 404'd on it, Finance
    // Admin/Owner included) until this was found in a security audit (audit, 12 Okt 2026).
    const proofId = paid.json().data.pay_proof_file_id;
    expect((await call('GET', '/files/' + proofId, finance.token)).statusCode).toBe(200);
    expect((await call('GET', '/files/' + proofId, ops.token)).statusCode).toBe(200);
    const strangerStaff = await createActor(db, 'OPS_ADMIN', 'Ops Payroll Stranger');
    expect((await call('GET', '/files/' + proofId, strangerStaff.token)).statusCode).toBe(404);

    const expenseRows = await db.select().from(operatingExpenses).where(eq(operatingExpenses.category, 'Gaji'));
    expect(expenseRows.some((row) => row.amount === 220000)).toBe(true);
    const txRows = await db.select().from(accountTransactions).where(eq(accountTransactions.accountId, saldoBefore!.id));
    expect(txRows.some((row) => row.source === 'OPERATING_EXPENSE' && row.direction === 'OUT' && row.amount === 220000)).toBe(true);

    expect((await call('POST', '/admin/payroll/slips/' + slip.id + '/pay', finance.token, { proof: tinyJpeg(8) })).statusCode).toBe(409);
    const blockedRegenerate = await call('POST', '/admin/payroll/slips', finance.token, { user_id: ops.userId, period_month: period, incentive_amount: 0 });
    expect(blockedRegenerate.statusCode).toBe(409);
    expect(blockedRegenerate.json().error.code).toBe('ALREADY_PAID');

    const voided = await call('POST', '/admin/payroll/slips/' + slip.id + '/void', finance.token, { reason: 'Salah hitung, diulang' });
    expect(voided.statusCode).toBe(200);
    expect(voided.json().data.status).toBe('VOID');
    const reversalRows = await db.select().from(accountTransactions).where(eq(accountTransactions.accountId, saldoBefore!.id));
    expect(reversalRows.some((row) => row.source === 'OPERATING_EXPENSE_REVERSAL' && row.direction === 'IN' && row.amount === 220000)).toBe(true);

    // Now that the old slip is VOID, the period is free again.
    const freshAfterVoid = await call('POST', '/admin/payroll/slips', finance.token, { user_id: ops.userId, period_month: period, incentive_amount: 0 });
    expect(freshAfterVoid.statusCode).toBe(201);
    expect(freshAfterVoid.json().data.id).not.toBe(slip.id);

    const own = await call('GET', '/staff/payroll-slips', ops.token);
    expect(own.json().data.some((row: { status: string }) => row.status === 'DRAFT')).toBe(true);
    expect(own.json().data.some((row: { status: string }) => row.status === 'VOID')).toBe(false);
  });

  it('requires proof to mark a slip paid, and only payroll.manage (Finance/Owner) can generate or pay', async () => {
    const ops = await createActor(db, 'OPS_ADMIN', 'Ops Payroll 3');
    await call('PUT', '/admin/staff/' + ops.userId + '/rate', owner.token, { daily_rate: 70000 });
    const generated = await call('POST', '/admin/payroll/slips', finance.token, { user_id: ops.userId, period_month: '2031-04', incentive_amount: 0 });
    expect(generated.statusCode).toBe(201);

    expect((await call('POST', '/admin/payroll/slips', ops.token, { user_id: ops.userId, period_month: '2031-05', incentive_amount: 0 })).statusCode).toBe(403);
    const missingProof = await call('POST', '/admin/payroll/slips/' + generated.json().data.id + '/pay', finance.token, {});
    expect(missingProof.statusCode).toBe(400);
  });
});

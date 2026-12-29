import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq, isNull } from 'drizzle-orm';
import { accountTransactions, driverBalanceEntries, driverDeposits, drivers, driverTopupCodes } from '../src/db/schema.js';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { TOPUP_CODE_MAX, reserveTopupCode, spendTopupCode } from '../src/modules/finance/topup-code.js';
import { authHeader, createActor, createArea, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig, tinyJpeg } from './helpers.js';

const databaseUrl = requireTestDatabase();

/** Cak Ed, 29 Des 2026: kode unik 1-499 ikut jadi saldo, dan admin boleh memverifikasi sebesar uang yang benar-benar masuk. */
describe.skipIf(!databaseUrl)('Kode unik top-up', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let areaId = '';
  let first: { driverId: string; token: string };
  let second: { driverId: string; token: string };
  let finance: { token: string };
  let photo = 40;

  const call = (method: 'GET' | 'POST', url: string, token: string, payload?: unknown, headers: Record<string, string> = {}) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...authHeader(token), ...headers, ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
  const reserve = async (token: string, amount: number) => (await call('POST', '/driver/deposits/code', token, { amount })).json().data as { amount: number; unique_code: number; total_amount: number };
  const send = (token: string, amount: number, code?: number) => call('POST', '/driver/deposits', token, { amount, ...(code === undefined ? {} : { unique_code: code }), proof: tinyJpeg(photo++) }, idem());
  const review = (id: string, body: Record<string, unknown>) => call('POST', '/admin/finance/deposits/' + id + '/review', finance.token, body);
  const balance = async (driverId: string) => (await resources.db.select({ value: drivers.balanceAmount }).from(drivers).where(eq(drivers.id, driverId)))[0]!.value;

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    areaId = await createArea(resources.db, 'KUN');
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3024));
    first = await createDriver(resources.db, areaId);
    second = await createDriver(resources.db, areaId);
    finance = await createActor(resources.db, 'FINANCE_ADMIN', 'Finance Kode', { type: 'GLOBAL' }, { elevated: true });
  });
  afterAll(async () => {
    await resources.db.update(driverDeposits).set({ settledAt: new Date() }).where(and(eq(driverDeposits.channel, 'QRIS'), isNull(driverDeposits.settledAt)));
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('keeps the same code while the driver pays, and the whole payment becomes saldo', async () => {
    const code = await reserve(first.token, 50_000);
    expect(code.unique_code).toBeGreaterThanOrEqual(1);
    expect(code.unique_code).toBeLessThanOrEqual(TOPUP_CODE_MAX);
    expect(code.total_amount).toBe(50_000 + code.unique_code);
    await reserve(first.token, 75_000);
    expect(await reserve(first.token, 50_000)).toEqual(code);

    const sent = await send(first.token, 50_000, code.unique_code);
    expect(sent.statusCode).toBe(201);
    expect(sent.json().data).toMatchObject({ amount: code.total_amount, requested_amount: code.total_amount, unique_code: code.unique_code });
    expect((await reserve(first.token, 50_000)).total_amount).not.toBe(code.total_amount);

    const before = await balance(first.driverId);
    expect((await review(sent.json().data.id, { decision: 'APPROVE' })).statusCode).toBe(200);
    expect(await balance(first.driverId)).toBe(before + code.total_amount);
  });

  it('never gives two open requests the same total, also when the nominal differs', async () => {
    // Semua total 60.001-60.499 terpakai kecuali satu, lewat nominal 60.000 dan 60.100 dari driver lain.
    const other = await createDriver(resources.db, areaId);
    const later = new Date(Date.now() + 3_600_000);
    const row = (base: number, code: number) => ({ driverId: other.driverId, baseAmount: base, uniqueCode: code, totalAmount: base + code, expiresAt: later });
    const rows = Array.from({ length: TOPUP_CODE_MAX }, (_, index) => index + 1).filter((code) => code !== 321).map((code) => (code > 100 ? row(60_100, code - 100) : row(60_000, code)));
    await resources.db.insert(driverTopupCodes).values(rows);
    expect((await reserve(second.token, 60_000)).unique_code).toBe(321);
    const full = await call('POST', '/driver/deposits/code', first.token, { amount: 60_000 });
    expect(full.statusCode).toBe(409);
    expect(full.json().error.code).toBe('TOPUP_CODE_UNAVAILABLE');
    await resources.db.delete(driverTopupCodes).where(eq(driverTopupCodes.driverId, other.driverId));
  });

  it('gives different totals to drivers asking at the same moment', async () => {
    const people = await Promise.all(Array.from({ length: 8 }, () => createDriver(resources.db, areaId)));
    const codes = await Promise.all(people.map((person) => reserve(person.token, 90_000)));
    expect(new Set(codes.map((code) => code.total_amount)).size).toBe(8);
  });

  it('refuses a code that was not reserved by this driver, or was already used', async () => {
    const code = await reserve(first.token, 110_000);
    expect((await send(second.token, 110_000, code.unique_code)).json().error.code).toBe('TOPUP_CODE_EXPIRED');
    expect((await send(first.token, 120_000, code.unique_code)).json().error.code).toBe('TOPUP_CODE_EXPIRED');
    expect((await call('POST', '/driver/deposits/code', first.token, { amount: 9_999 })).statusCode).toBe(400);
    expect((await send(first.token, 110_000, code.unique_code)).statusCode).toBe(201);
    expect((await send(first.token, 110_000, code.unique_code)).json().error.code).toBe('TOPUP_CODE_EXPIRED');
  });

  it('accepts a late code after 24 hours unless somebody else holds that total now', async () => {
    const past = new Date(Date.now() - 25 * 3_600_000);
    const [third, fourth] = [await createDriver(resources.db, areaId), await createDriver(resources.db, areaId)];
    const late = await resources.db.transaction((tx) => reserveTopupCode(tx, third.driverId, 130_000, past));
    expect(await resources.db.transaction((tx) => spendTopupCode(tx, third.driverId, 130_000, late.unique_code))).toBe(late.total_amount);

    const again = await resources.db.transaction((tx) => reserveTopupCode(tx, third.driverId, 140_000, past));
    await resources.db.insert(driverTopupCodes).values({ driverId: fourth.driverId, baseAmount: 140_000, uniqueCode: again.unique_code, totalAmount: again.total_amount, expiresAt: new Date(Date.now() + 3_600_000) });
    await expect(resources.db.transaction((tx) => spendTopupCode(tx, third.driverId, 140_000, again.unique_code))).rejects.toMatchObject({ code: 'TOPUP_CODE_EXPIRED' });
  });

  it('verifies for the money that really came in and keeps what was asked', async () => {
    const code = await reserve(second.token, 50_000);
    const id = (await send(second.token, 50_000, code.unique_code)).json().data.id as string;
    expect((await review(id, { decision: 'REJECT', note: 'Salah', received_amount: 50_000 })).statusCode).toBe(400);
    expect((await review(id, { decision: 'APPROVE', received_amount: 0 })).statusCode).toBe(400);
    const before = await balance(second.driverId);
    const done = await review(id, { decision: 'APPROVE', received_amount: 50_000 });
    expect(done.json().data).toMatchObject({ status: 'APPROVED', amount: 50_000, requested_amount: code.total_amount, unique_code: code.unique_code });
    expect(await balance(second.driverId)).toBe(before + 50_000);
    const [ledger] = await resources.db.select({ amount: driverBalanceEntries.amount }).from(driverBalanceEntries).where(eq(driverBalanceEntries.depositId, id));
    expect(ledger!.amount).toBe(50_000);
    const bank = await resources.db.select({ amount: accountTransactions.amount }).from(accountTransactions).where(eq(accountTransactions.referenceId, id));
    for (const entry of bank) expect(entry.amount).toBe(50_000);
  });

  it('compares the amount read on the proof on the server and never refuses because of it', async () => {
    const person = await createDriver(resources.db, areaId);
    for (const [base, read, check] of [[30_000, 'same', 'MATCH'], [35_000, 35_000, 'DIFFERENT'], [40_000, null, 'UNREAD']] as const) {
      const code = await reserve(person.token, base);
      const proof_amount = read === 'same' ? code.total_amount : read;
      const sent = await call('POST', '/driver/deposits', person.token, { amount: base, unique_code: code.unique_code, proof_amount, proof: tinyJpeg(photo++) }, idem());
      expect(sent.statusCode).toBe(201);
      expect(sent.json().data).toMatchObject({ proof_amount, proof_check: check, amount: code.total_amount });
    }
  });

  it('still accepts the previous app version, which sends no code', async () => {
    const sent = await send(second.token, 25_000);
    expect(sent.statusCode).toBe(201);
    expect(sent.json().data).toMatchObject({ amount: 25_000, requested_amount: 25_000, unique_code: null, proof_check: null });
  });
});

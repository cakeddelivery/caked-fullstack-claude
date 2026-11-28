import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { driverBalanceEntries, driverFeeRules, driverLeaves, drivers } from '../src/db/schema.js';
import { attendanceAddDays, attendanceWeekStart, leaveOn, postOffFees } from '../src/modules/finance/attendance-fees.js';
import { ensureFinanceDefaults } from '../src/modules/finance/service.js';
import { targetPenaltyDue } from '../src/modules/finance/target-penalty.js';
import { businessDate } from '../src/shared/time.js';
import { authHeader, createActor, createArea, createDriver, prepareDatabase, requireTestDatabase, testConfig, tinyJpeg } from './helpers.js';

const databaseUrl = requireTestDatabase();

/** Revisi Cak Ed 22 Nov 2026, tahap 5: denda target baru, saklar hak khusus, Izin driver. */
describe('Revisi 22 Nov tahap 5: denda target harian', () => {
  it('6+ order free; 4-5 order free from Rp50.000; 1-3 order free from Rp150.000', () => {
    expect(targetPenaltyDue(6, 0)).toBe(false);
    expect(targetPenaltyDue(5, 49_000)).toBe(true);
    expect(targetPenaltyDue(4, 50_000)).toBe(false);
    expect(targetPenaltyDue(3, 149_000)).toBe(true);
    expect(targetPenaltyDue(1, 150_000)).toBe(false);
    expect(targetPenaltyDue(0, 0)).toBe(true);
  });
  it('finds the approved izin that covers a day, with the default checklist when none was set', () => {
    const rows = [{ id: 'l1', driverId: 'd1', startDate: '2026-11-23', days: 2, charges: { '2026-11-24': { dues: false, penalty: false, bpjstk: true, absence: false } } }];
    expect(leaveOn(rows, '2026-11-22').size).toBe(0);
    expect(leaveOn(rows, '2026-11-23').get('d1')!.charges).toEqual({ dues: true, penalty: false, bpjstk: true, absence: false });
    expect(leaveOn(rows, '2026-11-24').get('d1')!.charges.dues).toBe(false);
    expect(leaveOn(rows, '2026-11-25').size).toBe(0);
  });
});

describe.skipIf(!databaseUrl)('Revisi 22 Nov tahap 5: izin dan hak khusus', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let areaId = '';
  let ops: { userId: string; token: string };
  let hrd: { userId: string; token: string };
  let rates: Record<string, number> = {};
  const call = (method: 'GET' | 'POST', url: string, token: string, payload?: unknown) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...authHeader(token), ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
  const today = businessDate();
  const form = (over: Record<string, unknown> = {}) => ({ reason: 'SAKIT', start_date: today, days: 2, note: 'Demam tinggi', photos: [tinyJpeg(51)], ...over });

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    await ensureFinanceDefaults(resources.db);
    rates = Object.fromEntries((await resources.db.select().from(driverFeeRules)).map((rule) => [rule.code, rule.amount]));
    areaId = await createArea(resources.db, 'R22E');
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3315));
    ops = await createActor(resources.db, 'OPS_ADMIN', 'Ops Uji');
    hrd = await createActor(resources.db, 'HRD', 'HRD Uji');
  });
  afterAll(async () => {
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('driver files an izin with camera photos; no backdate, no 1-day izin while the weekly libur is unused', async () => {
    const driver = await createDriver(resources.db, areaId);
    expect((await call('POST', '/driver/leaves', driver.token, form({ start_date: attendanceAddDays(today, -1) }))).json().error.code).toBe('LEAVE_BACKDATE');
    expect((await call('POST', '/driver/leaves', driver.token, form({ photos: [] }))).statusCode).toBe(400);
    const nextMonday = attendanceAddDays(attendanceWeekStart(today), 7);
    expect((await call('POST', '/driver/leaves', driver.token, form({ start_date: nextMonday, days: 1 }))).json().error.code).toBe('LEAVE_NOT_NEEDED');
    const filed = await call('POST', '/driver/leaves', driver.token, form());
    expect(filed.statusCode, filed.body).toBe(201);
    expect(filed.json().data).toMatchObject({ status: 'PENDING', days: 2, submitted_by_type: 'DRIVER' });
    expect(filed.json().data.photo_file_ids).toHaveLength(1);
    expect((await call('POST', '/driver/leaves', driver.token, form({ days: 2 }))).json().error.code).toBe('LEAVE_OVERLAP');
    // The verifier sees the photo; the driver sees their own izin.
    expect((await call('GET', '/files/' + filed.json().data.photo_file_ids[0], hrd.token)).statusCode).toBe(200);
    expect((await call('GET', '/driver/leaves', driver.token)).json().data.items).toHaveLength(1);
  });

  it('Ops Admin files for a driver but only HRD, Admin Finance or Owner verifies; approved stays approved, its checklist can change', async () => {
    const driver = await createDriver(resources.db, areaId);
    const filed = await call('POST', '/admin/drivers/' + driver.driverId + '/leaves', ops.token, form({ reason: 'MUSIBAH' }));
    expect(filed.statusCode, filed.body).toBe(201);
    const id = filed.json().data.id as string;
    expect((await call('POST', '/admin/driver-leaves/' + id + '/review', ops.token, { decision: 'APPROVE' })).statusCode).toBe(403);
    expect((await call('POST', '/admin/driver-leaves/' + id + '/review', hrd.token, { decision: 'REJECT' })).statusCode).toBe(400);
    const approved = await call('POST', '/admin/driver-leaves/' + id + '/review', hrd.token, { decision: 'APPROVE' });
    expect(approved.statusCode, approved.body).toBe(200);
    expect(approved.json().data.charges[today]).toEqual({ dues: true, penalty: false, bpjstk: true, absence: false });
    expect((await call('POST', '/admin/driver-leaves/' + id + '/review', hrd.token, { decision: 'REJECT', note: 'Batal saja' })).json().error.code).toBe('LEAVE_ALREADY_REVIEWED');
    const changed = await call('POST', '/admin/driver-leaves/' + id + '/charges', hrd.token, { charges: { [today]: { dues: false, penalty: false, bpjstk: true, absence: false } } });
    expect(changed.statusCode, changed.body).toBe(200);
    expect(changed.json().data.charges[today].dues).toBe(false);
    const list = (await call('GET', '/admin/driver-leaves?status=APPROVED', ops.token)).json().data;
    expect(list.can_verify).toBe(false);
    expect(list.items.some((row: { id: string }) => row.id === id)).toBe(true);
  });

  it('an izin day charges only what is ticked, and a day already closed is settled to the checklist', async () => {
    const driver = await createDriver(resources.db, areaId);
    const yesterday = attendanceAddDays(today, -1);
    const [row] = await resources.db.select().from(drivers).where(eq(drivers.id, driver.driverId));
    // The daily close already charged yesterday as a whole-day OFF (Denda Bolos + iuran).
    await resources.db.transaction((tx) => postOffFees(tx, row!, yesterday, attendanceWeekStart(yesterday), null, true));
    const before = (await resources.db.select().from(drivers).where(eq(drivers.id, driver.driverId)))[0]!.balanceAmount;
    const [leave] = await resources.db.insert(driverLeaves).values({ driverId: driver.driverId, reason: 'SAKIT', startDate: yesterday, days: 1, note: 'Opname', photoAssetIds: [], submittedBy: ops.userId, submittedByType: 'ADMIN' }).returning();
    // Default checklist: iuran stays, Denda Bolos is given back.
    expect((await call('POST', '/admin/driver-leaves/' + leave!.id + '/review', hrd.token, { decision: 'APPROVE' })).statusCode).toBe(200);
    const balance = async () => (await resources.db.select().from(drivers).where(eq(drivers.id, driver.driverId)))[0]!.balanceAmount;
    expect(await balance()).toBe(before + rates.WEEKLY_ABSENCE_PENALTY!);
    // Ticking Denda Bolos again takes it back; unticking iuran gives the iuran back. Running it twice changes nothing more.
    const all = { [yesterday]: { dues: false, penalty: false, bpjstk: true, absence: true } };
    await call('POST', '/admin/driver-leaves/' + leave!.id + '/charges', hrd.token, { charges: all });
    await call('POST', '/admin/driver-leaves/' + leave!.id + '/charges', hrd.token, { charges: all });
    expect(await balance()).toBe(before + rates.DAILY_DUES!);
    const adjustments = await resources.db.select().from(driverBalanceEntries).where(and(eq(driverBalanceEntries.driverId, driver.driverId), eq(driverBalanceEntries.entryType, 'ADJUSTMENT')));
    expect(adjustments).toHaveLength(3);

    // A later izin day closes with the checklist, not the full OFF fees.
    const other = await createDriver(resources.db, areaId);
    const [otherRow] = await resources.db.select().from(drivers).where(eq(drivers.id, other.driverId));
    const totals = await resources.db.transaction((tx) => postOffFees(tx, otherRow!, yesterday, attendanceWeekStart(yesterday), null, true, { id: leave!.id, charges: { dues: true, penalty: false, bpjstk: true, absence: false } }));
    expect(totals).toMatchObject({ absence: 0, dues: rates.DAILY_DUES, penalties: 0 });
  });

  it('N17: HRD cannot approve an izin they filed themselves', async () => {
    const driver = await createDriver(resources.db, areaId);
    const filed = await call('POST', '/admin/drivers/' + driver.driverId + '/leaves', hrd.token, form({ reason: 'MUSIBAH' }));
    expect(filed.statusCode, filed.body).toBe(201);
    const own = await call('POST', '/admin/driver-leaves/' + filed.json().data.id + '/review', hrd.token, { decision: 'APPROVE' });
    expect(own.statusCode).toBe(403);
  });

  it('privilege switches: bebas iuran and bebas denda waive their charges; only HRD, Admin Finance or Owner may switch them', async () => {
    const driver = await createDriver(resources.db, areaId);
    expect((await call('POST', '/admin/drivers/' + driver.driverId + '/privilege', ops.token, { dues_exempt: true, penalty_exempt: true, reason: 'Uji' })).statusCode).toBe(403);
    const switched = await call('POST', '/admin/drivers/' + driver.driverId + '/privilege', hrd.token, { dues_exempt: true, penalty_exempt: true });
    expect(switched.statusCode).toBe(400); // N18: a reason is required
    const switchedOk = await call('POST', '/admin/drivers/' + driver.driverId + '/privilege', hrd.token, { dues_exempt: true, penalty_exempt: true, reason: 'Keputusan Owner' });
    expect(switchedOk.statusCode, switchedOk.body).toBe(200);
    const [row] = await resources.db.select().from(drivers).where(eq(drivers.id, driver.driverId));
    expect(row).toMatchObject({ duesExempt: true, penaltyExempt: true });
    const day = attendanceAddDays(today, -2);
    const totals = await resources.db.transaction((tx) => postOffFees(tx, row!, day, attendanceWeekStart(day), null, true));
    expect(totals).toMatchObject({ absence: 0, dues: 0, penalties: 0 });
    const wallet = (await call('GET', '/driver/wallet', driver.token)).json().data;
    expect(wallet.close_preview).toMatchObject({ dues: 0, penalty: 0 });
    expect(wallet.privilege).toEqual({ dues_exempt: true, penalty_exempt: true });
  });
});

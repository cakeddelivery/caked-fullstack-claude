import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq, ne } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { appSettings, dailyCloseRuns, driverBalanceEntries, driverFeeRules, driverStatusEvents, driverWeeklyCloseRuns, drivers, orders, serviceTypes } from '../src/db/schema.js';
import { runWeeklyAttendanceClose } from '../src/modules/finance/weekly-attendance.js';
import { runDailyClose } from '../src/modules/finance/daily-close.js';
import { authHeader, createActor, createArea, createCustomer, createDriver, prepareDatabase, requireTestDatabase, testConfig } from './helpers.js';

const databaseUrl = requireTestDatabase();

// A fixed, safely-past Monday (2025-01-06), independent of whenever this suite actually runs.
const WEEK_START = '2025-01-06';
const WEEKDAYS = ['2025-01-06', '2025-01-07', '2025-01-08', '2025-01-09', '2025-01-10', '2025-01-11']; // Senin..Sabtu
const SUNDAY = '2025-01-12';

describe.skipIf(!databaseUrl)('Weekly ON BID attendance close (Denda Bolos)', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let areaId = '';
  let owner: { userId: string; token: string };
  let serviceTypeId = '';
  let orderSeq = 0;

  const call = (method: 'GET' | 'POST', url: string, token: string | null) =>
    app.inject({ method, url: '/api/v1' + url, headers: token ? authHeader(token) : {} });

  /** Marks the driver ON BID for `day` (10:00 WIB) — enough for the close's "went ON BID that day" check. */
  const onBid = (driverId: string, day: string) => resources.db.insert(driverStatusEvents).values({ driverId, fromState: 'OFF_BID', toState: 'ON_BID', source: 'DRIVER', occurredAt: new Date(day + 'T10:00:00+07:00') });

  /** One COMPLETED order for `driverId` on `day`, same minimal shape used elsewhere in the suite for synthetic orders. */
  const completedOrder = async (driverId: string, day: string) => {
    const customer = await createCustomer(resources.db);
    await resources.db.insert(orders).values({
      orderCode: 'CED-WK-' + Date.now() + '-' + (orderSeq += 1), serviceTypeId, customerId: customer.customerId, areaId,
      source: 'DRIVER_SELF_INPUT', status: 'COMPLETED', paymentMethod: 'CASH_COD', assignedDriverId: driverId,
      customerNameSnapshot: 'Pelanggan Uji', customerWhatsappSnapshot: customer.whatsappNumber,
      pickupSnapshot: { address: 'A' }, destinationSnapshot: { address: 'B' }, deliveryFeeAmount: 10000, totalAmount: 10000, commissionPercent: '10.00', commissionAmount: 1000,
      pricingSnapshot: {}, completedAt: new Date(day + 'T15:00:00+07:00'),
    });
  };
  /** ON BID + 1 completed order, for a day that should fully qualify. */
  const workDay = async (driverId: string, day: string) => { await onBid(driverId, day); await completedOrder(driverId, day); };

  /** Fee-related ledger rows only: the top-up that makes a driver chargeable is not one of them. */
  const entriesOf = (driverId: string) => resources.db.select().from(driverBalanceEntries).where(and(eq(driverBalanceEntries.driverId, driverId), ne(driverBalanceEntries.entryType, 'DEPOSIT')));
  const topUp = (driverId: string, date: string) => resources.db.insert(driverBalanceEntries).values({ driverId, entryType: 'DEPOSIT', amount: 1000, balanceAfter: 1_001_000, businessDate: date, description: 'Top-up uji' });
  const balanceOf = async (driverId: string) => (await resources.db.select({ balance: drivers.balanceAmount }).from(drivers).where(eq(drivers.id, driverId)))[0]!.balance;
  /** A driver who topped up long ago, so whole-day OFF fees apply to them. */
  const newDriver = async () => { const driver = await createDriver(resources.db, areaId, { joinedAt: new Date('2024-12-01T00:00:00+07:00') }); await topUp(driver.driverId, '2024-12-01'); return driver; };

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    await resources.db.update(driverFeeRules).set({ amount: 3000 }).where(eq(driverFeeRules.code, 'DAILY_DUES'));
    await resources.db.update(driverFeeRules).set({ amount: 3000 }).where(eq(driverFeeRules.code, 'DAILY_PENALTY'));
    areaId = await createArea(resources.db, 'WKA');
    const [service] = await resources.db.select({ id: serviceTypes.id }).from(serviceTypes).where(eq(serviceTypes.code, 'ED_FOOD'));
    serviceTypeId = service!.id;
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3022));
    owner = await createActor(resources.db, 'OWNER', 'Owner Mingguan', { type: 'GLOBAL' }, { elevated: true });
  });
  afterAll(async () => {
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('gives 1 free OFF BID day per week (Senin-Sabtu unconditional, Minggu only if the other 6 days all qualify), and charges each subsequent OFF BID day', async () => {
    const worksAllWeek = await newDriver(); // 0 OFF BID days at all -> compliant
    const oneWeekdayOff = await newDriver(); // exactly 1 OFF BID day, Rabu -> compliant unconditionally
    const sundayOffQualifies = await newDriver(); // exactly 1 OFF BID day, Minggu, and the other 6 all qualify -> compliant
    const sundayOffShortfall = await newDriver(); // exactly 1 OFF BID day, Minggu, but one Senin-Sabtu day has 0 orders -> fined
    const twoWeekdaysOff = await newDriver(); // 2 OFF BID days, both Senin-Sabtu, Minggu worked -> fined
    const wholeWeekOff = await newDriver(); // OFF BID all 7 days -> fined (still just the one flat amount)
    const midweekJoiner = await createDriver(resources.db, areaId, { joinedAt: new Date(WEEKDAYS[2] + 'T08:00:00+07:00') }); // joined Rabu this same week

    for (const day of [...WEEKDAYS, SUNDAY]) await workDay(worksAllWeek.driverId, day);

    for (const day of WEEKDAYS.filter((d) => d !== WEEKDAYS[2])) await workDay(oneWeekdayOff.driverId, day);
    await workDay(oneWeekdayOff.driverId, SUNDAY); // Minggu worked too, so Rabu is the only OFF BID day

    for (const day of WEEKDAYS) await workDay(sundayOffQualifies.driverId, day); // Minggu left OFF BID entirely

    for (const day of WEEKDAYS.filter((d) => d !== WEEKDAYS[5])) await workDay(sundayOffShortfall.driverId, day);
    await onBid(sundayOffShortfall.driverId, WEEKDAYS[5]!); // ON BID Sabtu but completes 0 orders -> shortfall

    for (const day of WEEKDAYS.filter((d) => d !== WEEKDAYS[1] && d !== WEEKDAYS[4])) await workDay(twoWeekdaysOff.driverId, day);
    await workDay(twoWeekdaysOff.driverId, SUNDAY); // worked Minggu too; still 2 OFF BID weekdays (Selasa, Jumat)

    await onBid(wholeWeekOff.driverId, '2025-01-05'); // last worked the Sunday before, so the 7-day OFF cap has not been reached yet
    // wholeWeekOff: no setup at all — absence of any driverStatusEvents/orders rows is the failing state itself.
    // midweekJoiner: joined mid-week, never ON BID -> excluded entirely by the joinedAt gate, never fined.

    const result = await runWeeklyAttendanceClose(resources.db, { weekStartDate: WEEK_START, trigger: 'MANUAL', runBy: owner.userId, requestId: 'test-weekly-1' });
    expect(result.already_done).toBe(false);
    expect(result.week_start).toBe(WEEK_START);
    // 6 candidates are joined-before-the-week; midweekJoiner is excluded from the count entirely.
    expect(result.drivers_processed).toBe(6);
    expect(result.drivers_fined).toBe(3); // sundayOffShortfall, twoWeekdaysOff, wholeWeekOff
    expect(result.penalty_total).toBe(8 * 6000);

    expect(await entriesOf(worksAllWeek.driverId)).toHaveLength(0);
    expect(await balanceOf(worksAllWeek.driverId)).toBe(1_000_000);

    expect(await entriesOf(oneWeekdayOff.driverId)).toHaveLength(0);
    expect(await balanceOf(oneWeekdayOff.driverId)).toBe(1_000_000);

    expect(await entriesOf(sundayOffQualifies.driverId)).toHaveLength(0);
    expect(await balanceOf(sundayOffQualifies.driverId)).toBe(1_000_000);

    const shortfallEntries = await entriesOf(sundayOffShortfall.driverId);
    expect(shortfallEntries).toHaveLength(1);
    expect(shortfallEntries[0]).toMatchObject({ entryType: 'WEEKLY_ABSENCE_PENALTY', amount: -6000, businessDate: SUNDAY, description: 'Denda Bolos minggu ' + WEEK_START });
    expect(await balanceOf(sundayOffShortfall.driverId)).toBe(1_000_000 - 6000);

    const twoOffEntries = await entriesOf(twoWeekdaysOff.driverId);
    expect(twoOffEntries).toHaveLength(2); // absence and dues on Friday; a whole-day OFF has no Denda Target
    expect(twoOffEntries.find((e) => e.entryType === 'WEEKLY_ABSENCE_PENALTY')).toMatchObject({ amount: -6000, businessDate: WEEKDAYS[4] });
    expect(await balanceOf(twoWeekdaysOff.driverId)).toBe(1_000_000 - 9000);

    const wholeWeekEntries = await entriesOf(wholeWeekOff.driverId);
    expect(wholeWeekEntries).toHaveLength(12); // six charged days, absence and dues each
    expect(await balanceOf(wholeWeekOff.driverId)).toBe(1_000_000 - 54000);

    expect(await entriesOf(midweekJoiner.driverId)).toHaveLength(0);

    // Re-running the same week is a no-op: the run is claimed COMPLETED and never re-enters posting.
    const rerun = await runWeeklyAttendanceClose(resources.db, { weekStartDate: WEEK_START, trigger: 'MANUAL', runBy: owner.userId, requestId: 'test-weekly-2' });
    expect(rerun.already_done).toBe(true);
    expect(await entriesOf(twoWeekdaysOff.driverId)).toHaveLength(2);
    expect(await balanceOf(twoWeekdaysOff.driverId)).toBe(1_000_000 - 9000);
  });

  it('charges Denda Bolos, iuran and BPJSTK (no Denda Target) on second and third OFF, caps BPJS, resets Monday, and dedupes daily/weekly retries', async () => {
    for (const [code, amount] of [['DAILY_DUES', 3000], ['DAILY_PENALTY', 3000], ['BPJSTK_DAILY', 2000]] as const) {
      await resources.db.update(driverFeeRules).set({ amount, status: 'ACTIVE', minOrders: 10, minDeliveryTotal: 150000, monthlyCap: code === 'BPJSTK_DAILY' ? 3000 : null }).where(eq(driverFeeRules.code, code));
    }
    const days = ['2025-02-03', '2025-02-04', '2025-02-05', '2025-02-06', '2025-02-07', '2025-02-08', '2025-02-09'];
    const active = await newDriver();
    const inactive = await newDriver();
    await resources.db.update(drivers).set({ bpjstkActive: true }).where(eq(drivers.id, active.driverId));
    for (const driver of [active, inactive]) for (const day of [days[0]!, days[2]!, days[3]!, days[4]!]) await onBid(driver.driverId, day);
    const daily = (date: string) => runDailyClose(resources.db, { date, trigger: 'MANUAL', runBy: owner.userId, requestId: 'test-off-' + date });
    const weekly = () => runWeeklyAttendanceClose(resources.db, { weekStartDate: days[0]!, trigger: 'MANUAL', runBy: owner.userId, requestId: 'test-off-week' });
    await daily(days[1]!);
    expect(await entriesOf(active.driverId)).toHaveLength(0);
    await daily(days[5]!);
    expect((await entriesOf(active.driverId)).map((e) => [e.entryType, e.amount]).sort()).toEqual([
      ['DAILY_BPJSTK', -2000], ['DAILY_DUES', -3000], ['WEEKLY_ABSENCE_PENALTY', -6000],
    ]);
    await weekly();
    const actual = (await entriesOf(active.driverId)).map((e) => [e.businessDate, e.entryType, e.amount]).sort();
    expect(actual).toEqual([
      [days[5], 'DAILY_BPJSTK', -2000], [days[5], 'DAILY_DUES', -3000], [days[5], 'WEEKLY_ABSENCE_PENALTY', -6000],
      [days[6], 'DAILY_BPJSTK', -1000], [days[6], 'DAILY_DUES', -3000], [days[6], 'WEEKLY_ABSENCE_PENALTY', -6000],
    ]);
    expect(await balanceOf(active.driverId)).toBe(1_000_000 - 21000);
    expect((await entriesOf(inactive.driverId)).filter((e) => e.entryType === 'DAILY_BPJSTK')).toHaveLength(0);
    expect(await balanceOf(inactive.driverId)).toBe(1_000_000 - 18000);
    await daily(days[6]!); await daily(days[5]!); await weekly();
    await resources.db.update(driverWeeklyCloseRuns).set({ status: 'FAILED' }).where(eq(driverWeeklyCloseRuns.weekStart, days[0]!));
    await resources.db.update(dailyCloseRuns).set({ status: 'FAILED' }).where(eq(dailyCloseRuns.businessDate, days[5]!));
    await weekly(); await daily(days[5]!);
    expect((await entriesOf(active.driverId)).map((e) => [e.businessDate, e.entryType, e.amount]).sort()).toEqual(actual);
    await daily('2025-02-10');
    expect(await balanceOf(active.driverId)).toBe(1_000_000 - 21000);
  });

  it('BREAK and forced OFF after ON are not whole-day absences', async () => {
    const driver = await newDriver();
    const days = ['2025-03-03', '2025-03-04', '2025-03-05', '2025-03-06', '2025-03-07', '2025-03-08', '2025-03-09'];
    for (const day of days.slice(0, 6)) await resources.db.insert(driverStatusEvents).values({ driverId: driver.driverId, fromState: 'ON_BID', toState: 'BREAK', source: 'DRIVER', occurredAt: new Date(day + 'T10:00:00+07:00') });
    await onBid(driver.driverId, days[6]!);
    await resources.db.insert(driverStatusEvents).values({ driverId: driver.driverId, fromState: 'ON_BID', toState: 'OFF_BID', source: 'SYSTEM', occurredAt: new Date(days[6] + 'T23:59:00+07:00') });
    await runWeeklyAttendanceClose(resources.db, { weekStartDate: days[0]!, trigger: 'MANUAL', runBy: owner.userId, requestId: 'break-week' });
    expect(await entriesOf(driver.driverId)).toHaveLength(0);
  });

  it('rejects an unfinished current week without charging future days', async () => {
    await expect(runWeeklyAttendanceClose(resources.db, { trigger: 'MANUAL', runBy: owner.userId, requestId: 'unfinished' })).rejects.toMatchObject({ code: 'WEEKLY_CLOSE_INCOMPLETE' });
  });

  it('does not debit unfinished current-day OFF drivers during a manual daytime close', async () => {
    const driver = await newDriver();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-14T12:00:00+07:00'));
    try {
      await runDailyClose(resources.db, { trigger: 'MANUAL', runBy: owner.userId, requestId: 'unfinished-day' });
      expect(await entriesOf(driver.driverId)).toHaveLength(0);
    } finally { vi.useRealTimers(); }
  });

  it('charges nothing for days before the fee start date, for both the daily and the weekly close', async () => {
    const FEE_WEEK = '2025-02-03'; // Monday; Sunday 2025-02-09
    const driver = await newDriver(); // no activity at all, as after the trial reset
    await resources.db.insert(appSettings).values({ key: 'fees_start_date', value: '2025-02-09' });
    try {
      const before = await runDailyClose(resources.db, { date: '2025-02-07', trigger: 'MANUAL', runBy: owner.userId, requestId: 'test-fee-start-daily' });
      expect(before.penalties + before.dues).toBe(0);
      expect(await runWeeklyAttendanceClose(resources.db, { weekStartDate: FEE_WEEK, trigger: 'MANUAL', runBy: owner.userId, requestId: 'test-fee-start-weekly' })).toMatchObject({ drivers_fined: 0, penalty_total: 0 });
      expect(await entriesOf(driver.driverId)).toHaveLength(0);
      expect(await balanceOf(driver.driverId)).toBe(1_000_000);
    } finally { await resources.db.delete(appSettings).where(eq(appSettings.key, 'fees_start_date')); }
  });

  it('charges whole-day OFF only after the first top-up: none before it, and the first OFF after it is free', async () => {
    const FEE_WEEK = '2025-04-07'; // Monday; Sunday 2025-04-13
    const never = await createDriver(resources.db, areaId, { joinedAt: new Date('2024-12-01T00:00:00+07:00') }); // never topped up
    const later = await createDriver(resources.db, areaId, { joinedAt: new Date('2024-12-01T00:00:00+07:00') });
    await topUp(later.driverId, '2025-04-09'); // Wednesday
    const result = await runWeeklyAttendanceClose(resources.db, { weekStartDate: FEE_WEEK, trigger: 'MANUAL', runBy: owner.userId, requestId: 'test-topup-gate' });
    expect(result.already_done).toBe(false);
    expect(await entriesOf(never.driverId)).toHaveLength(0);
    // Eligible days Thu 10 .. Sun 13: Thursday is the free OFF, Friday-Sunday are charged. Never a Denda Target on an OFF day.
    const rows = await entriesOf(later.driverId);
    expect(rows.filter((e) => e.entryType === 'WEEKLY_ABSENCE_PENALTY').map((e) => e.businessDate).sort()).toEqual(['2025-04-11', '2025-04-12', '2025-04-13']);
    expect(rows.some((e) => e.entryType === 'DAILY_PENALTY')).toBe(false);
  });

  it('stops whole-day OFF fees after 7 OFF days in a row and starts counting again after ON BID', async () => {
    const driver = await newDriver();
    await onBid(driver.driverId, '2025-05-04'); // Sunday before: the OFF stretch starts Monday 5 May
    const weekly = (start: string) => runWeeklyAttendanceClose(resources.db, { weekStartDate: start, trigger: 'MANUAL', runBy: owner.userId, requestId: 'test-cap-' + start });
    await weekly('2025-05-05');
    await weekly('2025-05-12');
    const bolos = (await entriesOf(driver.driverId)).filter((e) => e.entryType === 'WEEKLY_ABSENCE_PENALTY').map((e) => e.businessDate).sort();
    // 5 May is the free OFF; 6..11 May are days 2-7 and charged; 12..18 May (day 8 onward) are not.
    expect(bolos).toEqual(['2025-05-06', '2025-05-07', '2025-05-08', '2025-05-09', '2025-05-10', '2025-05-11']);
    // The close on day 7 also runs the daily path (admin notice) without error and without a second charge.
    await runDailyClose(resources.db, { date: '2025-05-11', trigger: 'MANUAL', runBy: owner.userId, requestId: 'test-cap-daily' });
    expect((await entriesOf(driver.driverId)).filter((e) => e.entryType === 'WEEKLY_ABSENCE_PENALTY')).toHaveLength(6);
  });

  it('refuses a future week and exposes the run history to Finance over the API', async () => {
    await expect(runWeeklyAttendanceClose(resources.db, { weekStartDate: '2099-01-05', trigger: 'MANUAL', runBy: owner.userId, requestId: 'test-weekly-future' })).rejects.toMatchObject({ statusCode: 422, code: 'WEEKLY_CLOSE_FUTURE' });

    const finance = await createActor(resources.db, 'FINANCE_ADMIN', 'Finance Mingguan', { type: 'GLOBAL' }, { elevated: true });
    const driver = await createActor(resources.db, 'DRIVER', 'Driver Mingguan');
    const listed = await call('GET', '/admin/finance/weekly-attendance-close', finance.token);
    expect(listed.statusCode).toBe(200);
    expect(listed.json().data.some((row: { week_start: string }) => row.week_start === WEEK_START)).toBe(true);
    expect((await call('GET', '/admin/finance/weekly-attendance-close', driver.token)).statusCode).toBe(403);
  });
});

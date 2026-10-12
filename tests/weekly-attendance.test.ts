import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { driverBalanceEntries, driverStatusEvents, drivers, orders, serviceTypes } from '../src/db/schema.js';
import { runWeeklyAttendanceClose } from '../src/modules/finance/weekly-attendance.js';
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

  const entriesOf = (driverId: string) => resources.db.select().from(driverBalanceEntries).where(eq(driverBalanceEntries.driverId, driverId));
  const balanceOf = async (driverId: string) => (await resources.db.select({ balance: drivers.balanceAmount }).from(drivers).where(eq(drivers.id, driverId)))[0]!.balance;
  const newDriver = () => createDriver(resources.db, areaId, { joinedAt: new Date('2024-12-01T00:00:00+07:00') });

  beforeAll(async () => {
    await prepareDatabase(resources.db);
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

  it('gives 1 free OFF BID day per week (Senin-Sabtu unconditional, Minggu only if the other 6 days all qualify), and fines a flat amount once OFF BID more than once', async () => {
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

    // wholeWeekOff: no setup at all — absence of any driverStatusEvents/orders rows is the failing state itself.
    // midweekJoiner: joined mid-week, never ON BID -> excluded entirely by the joinedAt gate, never fined.

    const result = await runWeeklyAttendanceClose(resources.db, { weekStartDate: WEEK_START, trigger: 'MANUAL', runBy: owner.userId, requestId: 'test-weekly-1' });
    expect(result.already_done).toBe(false);
    expect(result.week_start).toBe(WEEK_START);
    // 6 candidates are joined-before-the-week; midweekJoiner is excluded from the count entirely.
    expect(result.drivers_processed).toBe(6);
    expect(result.drivers_fined).toBe(3); // sundayOffShortfall, twoWeekdaysOff, wholeWeekOff
    expect(result.penalty_total).toBe(3 * 6000);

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
    expect(twoOffEntries).toHaveLength(1); // one flat fine, not one per extra OFF BID day
    expect(twoOffEntries[0]).toMatchObject({ amount: -6000, businessDate: SUNDAY });
    expect(await balanceOf(twoWeekdaysOff.driverId)).toBe(1_000_000 - 6000);

    const wholeWeekEntries = await entriesOf(wholeWeekOff.driverId);
    expect(wholeWeekEntries).toHaveLength(1); // still just one flat fine, even OFF BID the entire week
    expect(await balanceOf(wholeWeekOff.driverId)).toBe(1_000_000 - 6000);

    expect(await entriesOf(midweekJoiner.driverId)).toHaveLength(0);

    // Re-running the same week is a no-op: the run is claimed COMPLETED and never re-enters posting.
    const rerun = await runWeeklyAttendanceClose(resources.db, { weekStartDate: WEEK_START, trigger: 'MANUAL', runBy: owner.userId, requestId: 'test-weekly-2' });
    expect(rerun.already_done).toBe(true);
    expect(await entriesOf(twoWeekdaysOff.driverId)).toHaveLength(1);
    expect(await balanceOf(twoWeekdaysOff.driverId)).toBe(1_000_000 - 6000);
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

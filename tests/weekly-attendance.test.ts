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

  const entriesOf = (driverId: string) => resources.db.select().from(driverBalanceEntries).where(eq(driverBalanceEntries.driverId, driverId));
  const balanceOf = async (driverId: string) => (await resources.db.select({ balance: drivers.balanceAmount }).from(drivers).where(eq(drivers.id, driverId)))[0]!.balance;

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

  it('gives 1 free non-qualifying day per week, fines every Senin-Sabtu day beyond that, and leaves Minggu alone', async () => {
    const allQualify = await createDriver(resources.db, areaId, { joinedAt: new Date('2024-12-01T00:00:00+07:00') });
    const oneOff = await createDriver(resources.db, areaId, { joinedAt: new Date('2024-12-01T00:00:00+07:00') });
    const twoOff = await createDriver(resources.db, areaId, { joinedAt: new Date('2024-12-01T00:00:00+07:00') });
    const allFail = await createDriver(resources.db, areaId, { joinedAt: new Date('2024-12-01T00:00:00+07:00') });
    const sundayOff = await createDriver(resources.db, areaId, { joinedAt: new Date('2024-12-01T00:00:00+07:00') });
    const midweekJoiner = await createDriver(resources.db, areaId, { joinedAt: new Date(WEEKDAYS[2] + 'T08:00:00+07:00') }); // joined Rabu this same week

    // allQualify: ON BID + 1 order selesai every Senin-Sabtu day -> 0 non-qualifying -> no fine.
    for (const day of WEEKDAYS) { await onBid(allQualify.driverId, day); await completedOrder(allQualify.driverId, day); }

    // oneOff: qualifies 5 days, Sabtu is OFF entirely -> exactly 1 non-qualifying day -> within the free quota, no fine.
    for (const day of WEEKDAYS.slice(0, 5)) { await onBid(oneOff.driverId, day); await completedOrder(oneOff.driverId, day); }

    // twoOff: qualifies 4 days; Jumat is OFF (no ON BID at all), Sabtu goes ON BID but completes 0 orders.
    // -> 2 non-qualifying days -> 1 fine, dated to the second one chronologically (Sabtu).
    for (const day of WEEKDAYS.slice(0, 4)) { await onBid(twoOff.driverId, day); await completedOrder(twoOff.driverId, day); }
    await onBid(twoOff.driverId, WEEKDAYS[5]!);

    // allFail: never goes ON BID the whole week -> 6 non-qualifying days -> 5 fines (first day is still the free one).
    // (no setup needed: absence of any driverStatusEvents/orders rows is the failing state itself)

    // sundayOff: qualifies all 6 Senin-Sabtu days, but is OFF on Minggu -> Minggu must never be evaluated -> no fine.
    for (const day of WEEKDAYS) { await onBid(sundayOff.driverId, day); await completedOrder(sundayOff.driverId, day); }

    // midweekJoiner: joined mid-week, never ON BID -> excluded entirely by the joinedAt gate, never fined.

    const result = await runWeeklyAttendanceClose(resources.db, { weekStartDate: WEEK_START, trigger: 'MANUAL', runBy: owner.userId, requestId: 'test-weekly-1' });
    expect(result.already_done).toBe(false);
    expect(result.week_start).toBe(WEEK_START);
    // 5 candidates are joined-before-the-week; midweekJoiner is excluded from the count entirely.
    expect(result.drivers_processed).toBe(5);
    expect(result.drivers_fined).toBe(2); // twoOff and allFail
    expect(result.days_fined).toBe(1 + 5); // twoOff: 1, allFail: 5
    expect(result.penalty_total).toBe(6 * 6000);

    expect(await entriesOf(allQualify.driverId)).toHaveLength(0);
    expect(await balanceOf(allQualify.driverId)).toBe(1_000_000);

    expect(await entriesOf(oneOff.driverId)).toHaveLength(0);
    expect(await balanceOf(oneOff.driverId)).toBe(1_000_000);

    const twoOffEntries = await entriesOf(twoOff.driverId);
    expect(twoOffEntries).toHaveLength(1);
    expect(twoOffEntries[0]).toMatchObject({ entryType: 'WEEKLY_ABSENCE_PENALTY', amount: -6000, businessDate: WEEKDAYS[5], description: 'Denda Bolos ' + WEEKDAYS[5] });
    expect(await balanceOf(twoOff.driverId)).toBe(1_000_000 - 6000);

    const allFailEntries = await entriesOf(allFail.driverId);
    expect(allFailEntries).toHaveLength(5);
    expect(allFailEntries.map((row) => row.businessDate).sort()).toEqual(WEEKDAYS.slice(1)); // Senin (first day) is the free one
    expect(await balanceOf(allFail.driverId)).toBe(1_000_000 - 5 * 6000);

    expect(await entriesOf(sundayOff.driverId)).toHaveLength(0); // Minggu never counted

    expect(await entriesOf(midweekJoiner.driverId)).toHaveLength(0);

    // Re-running the same week is a no-op: the run is claimed COMPLETED and never re-enters posting.
    const rerun = await runWeeklyAttendanceClose(resources.db, { weekStartDate: WEEK_START, trigger: 'MANUAL', runBy: owner.userId, requestId: 'test-weekly-2' });
    expect(rerun.already_done).toBe(true);
    expect(await entriesOf(twoOff.driverId)).toHaveLength(1);
    expect(await balanceOf(twoOff.driverId)).toBe(1_000_000 - 6000);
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

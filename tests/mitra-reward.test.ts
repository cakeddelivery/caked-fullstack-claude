import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq, inArray } from 'drizzle-orm';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDatabase } from '../src/db/client.js';
import type { drivers } from '../src/db/schema.js';
import { appSettings, dailyCloseRuns, driverBalanceEntries, driverRewardLevels, driverStatusEvents, orders, partnerOrders, partners, serviceTypes } from '../src/db/schema.js';
import { runDailyClose } from '../src/modules/finance/daily-close.js';
import { settleMitraDay } from '../src/modules/finance/mitra-settle.js';
import { MITRA_RULE_START_KEY } from '../src/modules/finance/mitra-reward.js';
import { runWeeklyAttendanceClose } from '../src/modules/finance/weekly-attendance.js';
import { ensureFinanceDefaults } from '../src/modules/finance/service.js';
import { buildApp } from '../src/app.js';
import { businessDate } from '../src/shared/time.js';
import { authHeader, createArea, createCustomer, createDriver, prepareDatabase, requireTestDatabase, testConfig } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe.skipIf(!databaseUrl)('Reward dan denda driver order Mitra (Cak Ed, 29 Des 2026)', () => {
  const resources = createDatabase(databaseUrl!);
  const db = resources.db;
  const date = '2026-05-13';
  const at = new Date(date + 'T05:00:00Z');
  let areaId = '';
  let serviceId = '';
  let customer: Awaited<ReturnType<typeof createCustomer>>;
  let ids: Record<string, string> = {};
  let previousLevels: { id: string; status: string }[] = [];
  const mine: string[] = [];
  let seq = 0;

  const close = (day = date) => runDailyClose(db, { date: day, trigger: 'SCHEDULE', runBy: null, requestId: 'mitra-test-' + day });
  const driver = async (onBid: boolean, extra: Partial<typeof drivers.$inferInsert> = {}) => {
    const made = await createDriver(db, areaId, { balanceAmount: 500_000, ...extra });
    mine.push(made.driverId);
    if (onBid) await db.insert(driverStatusEvents).values({ driverId: made.driverId, fromState: 'OFF_BID', toState: 'ON_BID', source: 'DRIVER', occurredAt: at });
    return made;
  };
  const regular = async (driverId: string, count: number, omset: number) => {
    for (let index = 0; index < count; index += 1) {
      const fee = index === 0 ? omset - (count - 1) * 1000 : 1000;
      seq += 1;
      await db.insert(orders).values({
        orderCode: 'MTR-' + Date.now() + '-' + seq, serviceTypeId: serviceId, customerId: customer.customerId, areaId, source: 'CUSTOMER_PORTAL', status: 'COMPLETED', completedAt: at, assignedDriverId: driverId, paymentMethod: 'CASH_COD',
        customerNameSnapshot: 'Uji', customerWhatsappSnapshot: customer.whatsappNumber, pickupSnapshot: { address: 'Jl. A 1' }, destinationSnapshot: { address: 'Jl. B 2' }, deliveryFeeAmount: fee, totalAmount: fee, commissionPercent: '10.00', commissionAmount: 0, pricingSnapshot: {},
      });
    }
  };
  const mitra = async (driverId: string, code: string, status: 'COMPLETED' | 'ON_PROGRESS' = 'COMPLETED', day = date) => {
    seq += 1;
    const [row] = await db.insert(partnerOrders).values({ partnerId: ids[code]!, driverId, sendDetails: { address: 'Jl. A 1', region: 'Lamongan Kota', item_description: 'Sampel' }, invoiceCode: 'MTR-' + Date.now() + '-' + seq, serviceName: 'Uji', stopMode: 'ARRIVAL', patientFee: 1000, driverFee: 1000, status, businessDate: day, completedAt: status === 'COMPLETED' ? at : null }).returning({ id: partnerOrders.id });
    return row!.id;
  };
  const ledger = async (driverId: string, day = date) => Object.fromEntries((await db.select().from(driverBalanceEntries).where(and(eq(driverBalanceEntries.driverId, driverId), eq(driverBalanceEntries.businessDate, day)))).map((row) => [row.entryType, row.amount]));

  beforeAll(async () => {
    await prepareDatabase(db);
    await ensureFinanceDefaults(db);
    areaId = await createArea(db, 'MTR');
    customer = await createCustomer(db);
    serviceId = (await db.select().from(serviceTypes).where(eq(serviceTypes.code, 'ED_SEND')))[0]!.id;
    for (const row of await db.select().from(partners)) ids[row.code] = row.id;
    await db.insert(appSettings).values({ key: MITRA_RULE_START_KEY, value: '2026-05-01' }).onConflictDoUpdate({ target: appSettings.key, set: { value: '2026-05-01' } });
    await db.delete(dailyCloseRuns).where(inArray(dailyCloseRuns.businessDate, [date, '2026-05-14', '2026-04-29']));
    previousLevels = await db.select({ id: driverRewardLevels.id, status: driverRewardLevels.status }).from(driverRewardLevels);
    await db.update(driverRewardLevels).set({ status: 'INACTIVE' });
    await db.insert(driverRewardLevels).values([{ name: 'MT 1', minOrders: 10, minDeliveryTotal: 150_000, rewardPercent: '5' }, { name: 'MT 2', minOrders: 15, minDeliveryTotal: 200_000, rewardPercent: '7' }, { name: 'MT 3', minOrders: 20, minDeliveryTotal: 300_000, rewardPercent: '10' }]);
  });

  afterAll(async () => {
    await db.delete(driverRewardLevels).where(inArray(driverRewardLevels.name, ['MT 1', 'MT 2', 'MT 3']));
    for (const level of previousLevels) await db.update(driverRewardLevels).set({ status: level.status }).where(eq(driverRewardLevels.id, level.id));
    await db.update(appSettings).set({ value: '2099-01-01' }).where(eq(appSettings.key, MITRA_RULE_START_KEY));
    await resources.client.end();
  });

  it('migrasi memberi RSINU dan RSIM reward 5% dan bebas denda, Prodia tidak', async () => {
    const rows = Object.fromEntries((await db.select().from(partners)).map((row) => [row.code, [row.rewardPercent === null ? null : Number(row.rewardPercent), row.penaltyFree, row.rewardMinOrders]]));
    expect(rows).toMatchObject({ RSINU: [5, true, 1], RSIM: [5, true, 1], PRODIA: [null, false, 1] });
  });

  it('tutup hari: reward, denda, hari kerja, Prodia, dan driver tanpa order Mitra', async () => {
    const withOne = await driver(true); await regular(withOne.driverId, 3, 40_000); await mitra(withOne.driverId, 'RSINU');
    const higher = await driver(true); await regular(higher.driverId, 16, 180_000); await mitra(higher.driverId, 'RSIM');
    const onlyMitra = await driver(false, { bpjstkActive: true }); await mitra(onlyMitra.driverId, 'RSIM');
    const prodia = await driver(true); await regular(prodia.driverId, 3, 40_000); await mitra(prodia.driverId, 'PRODIA');
    const prodiaOnly = await driver(false); await mitra(prodiaOnly.driverId, 'PRODIA');
    const plain = await driver(true); await regular(plain.driverId, 3, 40_000);
    const plainLevel = await driver(true); await regular(plainLevel.driverId, 10, 90_000);
    await close();
    const first = await ledger(withOne.driverId);
    expect(first.DAILY_REWARD).toBe(2000);
    expect(first.DAILY_PENALTY).toBeUndefined();
    expect(first.DAILY_DUES).toBeLessThan(0);
    expect((await ledger(higher.driverId)).DAILY_REWARD).toBe(12_600);
    for (const id of [onlyMitra.driverId, prodiaOnly.driverId]) {
      const entries = await ledger(id);
      expect(Object.keys(entries)).toEqual(expect.arrayContaining(['DAILY_DUES', 'DAILY_PENALTY']));
      expect(entries.DAILY_REWARD).toBeUndefined();
      expect(entries.WEEKLY_ABSENCE_PENALTY).toBeUndefined();
    }
    expect((await ledger(onlyMitra.driverId)).DAILY_BPJSTK).toBeLessThan(0);
    for (const id of [prodia.driverId, plain.driverId]) {
      const entries = await ledger(id);
      expect(entries.DAILY_PENALTY).toBeLessThan(0);
      expect(entries.DAILY_REWARD).toBeUndefined();
    }
    expect((await ledger(plainLevel.driverId)).DAILY_REWARD).toBe(4500);
  });

  it('order Mitra selesai lewat 23.59: reward susulan dan denda dikembalikan, sekali saja', async () => {
    const day = '2026-05-14';
    const late = await driver(false);
    await db.insert(driverStatusEvents).values({ driverId: late.driverId, fromState: 'OFF_BID', toState: 'ON_BID', source: 'DRIVER', occurredAt: new Date(day + 'T05:00:00Z') });
    await regular(late.driverId, 3, 40_000);
    await db.update(orders).set({ completedAt: new Date(day + 'T05:00:00Z') }).where(eq(orders.assignedDriverId, late.driverId));
    const open = await mitra(late.driverId, 'RSINU', 'ON_PROGRESS', day);
    await close(day);
    const before = await ledger(late.driverId, day);
    expect(before.DAILY_PENALTY).toBeLessThan(0);
    expect(before.DAILY_REWARD).toBeUndefined();
    await db.update(partnerOrders).set({ status: 'COMPLETED', completedAt: new Date() }).where(eq(partnerOrders.id, open));
    expect(await settleMitraDay(db, day)).toEqual({ rewards: 2000, refunds: -before.DAILY_PENALTY! });
    expect(await settleMitraDay(db, day)).toEqual({ rewards: 0, refunds: 0 });
    await close(day);
    const after = await ledger(late.driverId, day);
    expect(after).toMatchObject({ DAILY_REWARD: 2000, ADJUSTMENT: -before.DAILY_PENALTY!, DAILY_PENALTY: before.DAILY_PENALTY });
  });

  it('Simulasi dompet driver ikut menghitung hak Mitra', async () => {
    const today = businessDate();
    const driverWithMitra = await driver(true); await regular(driverWithMitra.driverId, 3, 40_000);
    await db.update(orders).set({ completedAt: new Date() }).where(eq(orders.assignedDriverId, driverWithMitra.driverId));
    await mitra(driverWithMitra.driverId, 'RSINU', 'COMPLETED', today);
    const app = await buildApp(testConfig(databaseUrl!, await mkdtemp(join(tmpdir(), 'mitra-')), 3019));
    const response = await app.inject({ method: 'GET', url: '/api/v1/driver/wallet', headers: authHeader(driverWithMitra.token) });
    await app.close();
    expect(response.json().data.close_preview).toMatchObject({ reward: 2000, penalty: 0 });
  });

  it('hari sebelum aturan berlaku tidak dihitung', async () => {
    const day = '2026-04-29';
    const old = await driver(false);
    await mitra(old.driverId, 'RSINU', 'COMPLETED', day);
    await close(day);
    expect(await ledger(old.driverId, day)).toEqual({});
    expect(await settleMitraDay(db, day)).toEqual({ rewards: 0, refunds: 0 });
  });

  it('absensi mingguan: hari yang hanya berisi order Mitra bukan OFF', async () => {
    const worker = await driver(false, { joinedAt: new Date('2026-01-01T00:00:00Z') });
    for (const day of ['2026-06-01', '2026-06-02', '2026-06-03', '2026-06-04', '2026-06-05', '2026-06-06', '2026-06-07']) await mitra(worker.driverId, 'PRODIA', 'COMPLETED', day);
    await runWeeklyAttendanceClose(db, { weekStartDate: '2026-06-01', trigger: 'MANUAL', runBy: null, requestId: 'mitra-week' });
    expect((await db.select().from(driverBalanceEntries).where(eq(driverBalanceEntries.driverId, worker.driverId)))).toHaveLength(0);
  });
});

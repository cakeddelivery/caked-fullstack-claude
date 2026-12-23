// Rating Driver (3 Faktor), audit 22 Des 2026: Penilaian Pelanggan 40, Performa 35, Profesionalitas 25. The rules live in modules/insights/rating-score.ts.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { appSettings, auditLogs, driverAttendance, driverBalanceEntries, drivers, driverStatusEvents, orders, ratings, serviceTypes, setupCharges, supportRequests } from '../src/db/schema.js';
import { gacorStats } from '../src/modules/drivers/gacor.js';
import { FEES_START_KEY } from '../src/modules/finance/fee-start.js';
import { RATING_MIN_DAYS, RATING_MIN_ORDERS, scoreDriver, type ScoreFigures } from '../src/modules/insights/rating-score.js';
import { regionKey } from '../src/modules/master/region.js';
import { listRequestableDrivers } from '../src/modules/orders/driver-request.js';
import { refreshDriverQuality } from '../src/modules/ratings/quality.js';
import { authHeader, createActor, createArea, createCustomer, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig, uniquePhone, withDriverParties } from './helpers.js';

const CONFIG = { periodDays: 30, weightCustomer: 40, weightPerformance: 35, weightProfessional: 25, targetOnBidDays: 20, targetOrders: 150 };
/** A driver who did everything right in a full 30-day period. */
const FULL: ScoreFigures = {
  customerAverage: 5, closedDays: 30, onBidDays: 24, rewardBase: 24, rewardDays: 24, orders: 150, cancelled: 0,
  attendanceDays: 24, attendanceComplete: 24, jacketMeasured: 14, jacketDays: 14, lifetimeOrders: 400,
};

describe('Rumus Skor Gabungan', () => {
  it('menimbang Penilaian Pelanggan 40, Performa 35, dan Profesionalitas 25', () => {
    expect(scoreDriver(FULL, CONFIG)).toMatchObject({ status: 'READY', score: 5, customer: 5, performance: 5, professional: 5 });
    expect(scoreDriver({ ...FULL, customerAverage: 4 }, CONFIG).score).toBe(4.6); // 1 point of the customer factor is worth 0.4
    expect(scoreDriver({ ...FULL, onBidDays: 0, rewardBase: 0, rewardDays: 0, orders: 0 }, CONFIG)).toMatchObject({ performance: 0, score: 3.3 }); // 5 - 5 x 0.35 = 3.25
    expect(scoreDriver({ ...FULL, jacketDays: 0, attendanceComplete: 0, orders: 150, cancelled: 0 }, CONFIG)).toMatchObject({ professional: 1.3, score: 4.1 }); // only "order tidak dibatalkan" (25%) is left
  });

  it('membagi Performa 40/35/25 dan Profesionalitas 50/25/25, dan menyebut angka di baliknya', () => {
    const result = scoreDriver({ ...FULL, onBidDays: 10, orders: 75, rewardBase: 10, rewardDays: 5, jacketDays: 7, attendanceComplete: 12, cancelled: 50 }, CONFIG);
    expect(result.parts.performance).toEqual([
      { code: 'ON_BID', share: 40, value: 10, target: 20, score: 2.5 },
      { code: 'ORDERS', share: 35, value: 75, target: 150, score: 2.5 },
      { code: 'REWARD', share: 25, value: 5, target: 10, score: 2.5 },
    ]);
    expect(result.performance).toBe(2.5);
    expect(result.parts.professional).toEqual([
      { code: 'JACKET', share: 50, value: 7, target: 14, score: 2.5 },
      { code: 'ATTENDANCE', share: 25, value: 12, target: 24, score: 2.5 },
      { code: 'COMPLETION', share: 25, value: 75, target: 125, score: 3 },
    ]);
    expect(result.professional).toBe(2.6); // 0.5 x 2.5 + 0.25 x 2.5 + 0.25 x 3
  });

  it('menyesuaikan target dengan jumlah hari yang sudah berjalan, supaya driver baru dinilai adil', () => {
    const week = scoreDriver({ ...FULL, closedDays: 7, onBidDays: 6, orders: 40, rewardBase: 6, rewardDays: 6, jacketMeasured: 7, jacketDays: 7 }, CONFIG);
    expect(week.parts.performance.map((part) => part.target)).toEqual([5, 35, 6]); // 20 x 7/30 and 150 x 7/30
    expect(week.performance).toBe(5);
    expect(scoreDriver({ ...FULL, closedDays: 45 }, CONFIG).parts.performance.map((part) => part.target)).toEqual([20, 150, 24]); // never above the target of the Owner
  });

  it('melewati bagian yang belum ada datanya, bukan memberi nilai tengah yang menurunkan skor', () => {
    const training = scoreDriver({ ...FULL, rewardBase: 0, rewardDays: 0 }, CONFIG);
    expect(training.parts.performance[2]).toMatchObject({ code: 'REWARD', score: null });
    expect(training.performance).toBe(5);
    const noPhotos = scoreDriver({ ...FULL, jacketMeasured: 6, jacketDays: 0 }, CONFIG);
    expect(noPhotos.parts.professional[0]).toMatchObject({ code: 'JACKET', value: 0, target: 6, score: null });
    expect(noPhotos.professional).toBe(5);
    expect(scoreDriver({ ...FULL, jacketMeasured: 7, jacketDays: 0 }, CONFIG).professional).toBe(2.5);
  });

  it('menahan skor sampai 50 order, sampai seminggu berjalan, dan bila tidak ada aktivitas', () => {
    expect(scoreDriver({ ...FULL, lifetimeOrders: RATING_MIN_ORDERS - 1 }, CONFIG)).toMatchObject({ status: 'FEW_ORDERS', score: null, customer: null, performance: null, professional: null });
    expect(scoreDriver({ ...FULL, lifetimeOrders: RATING_MIN_ORDERS }, CONFIG).status).toBe('READY');
    expect(scoreDriver({ ...FULL, closedDays: RATING_MIN_DAYS - 1 }, CONFIG)).toMatchObject({ status: 'STARTING', score: null, performance: null });
    const idle = { onBidDays: 0, rewardBase: 0, rewardDays: 0, orders: 0, cancelled: 0, attendanceDays: 0, attendanceComplete: 0, jacketMeasured: 0, jacketDays: 0 };
    expect(scoreDriver({ ...FULL, ...idle }, CONFIG)).toMatchObject({ status: 'NO_ACTIVITY', score: null });
  });

  it('tetap benar untuk porsi yang diubah Owner', () => {
    expect(scoreDriver({ ...FULL, customerAverage: 4, onBidDays: 0, rewardBase: 0, rewardDays: 0, orders: 0 }, { ...CONFIG, weightCustomer: 60, weightPerformance: 20, weightProfessional: 20 }).score).toBe(3.4); // 0.6 x 4 + 0 + 0.2 x 5
  });
});

const databaseUrl = requireTestDatabase();

describe.skipIf(!databaseUrl)('Rating Driver di aplikasi', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  const db = resources.db;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let areaId = '';
  let serviceTypeId = '';
  let customer: { customerId: string; whatsappNumber: string };
  let ops: { token: string };
  let owner: { token: string };
  let feesStart: unknown;

  const call = (method: 'GET' | 'POST' | 'PUT' | 'PATCH', url: string, token: string, payload?: unknown, headers: Record<string, string> = {}) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...authHeader(token), ...headers, ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
  const DAY = 86_400_000;
  const day = (ago: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date(Date.now() - ago * DAY));
  /** 10.00 WIB of the day `ago` days back, so a test that runs around midnight still lands on the meant day. */
  const at = (ago: number) => (ago === 0 ? new Date() : new Date(day(ago) + 'T10:00:00+07:00'));
  const setFeesStart = async (value: string | null) => {
    await db.delete(appSettings).where(eq(appSettings.key, FEES_START_KEY));
    if (value) await db.insert(appSettings).values({ key: FEES_START_KEY, value });
  };
  let seq = 0;
  const orderRow = (driverId: string, ago: number, extra: Record<string, unknown> = {}) => ({
    orderCode: 'CED-RS-' + Date.now() + '-' + (seq += 1), serviceTypeId, customerId: customer.customerId, areaId, source: 'DRIVER_SELF_INPUT', status: 'COMPLETED', paymentMethod: 'CASH_COD', assignedDriverId: driverId,
    customerNameSnapshot: 'Pelanggan Uji', customerWhatsappSnapshot: customer.whatsappNumber, pickupSnapshot: { address: 'A' }, destinationSnapshot: { address: 'B' }, deliveryFeeAmount: 10000, totalAmount: 10000, commissionPercent: '10.00', commissionAmount: 1000,
    pricingSnapshot: {}, completedAt: at(ago), createdAt: at(ago), ...extra,
  });
  const addOrders = async (rows: ReturnType<typeof orderRow>[]) => { for (let i = 0; i < rows.length; i += 200) await db.insert(orders).values(rows.slice(i, i + 200) as never); };

  type Spec = { days: number[]; orders: number; rewards?: number; jacket?: number; openToday?: boolean; joinedDaysAgo?: number; status?: string; lifetimeBefore?: number };
  /** A driver ON BID on the given days (0 = today, still running when `openToday`), with orders spread over those days. */
  async function work(spec: Spec) {
    const driver = await createDriver(db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY', joinedAt: new Date(Date.now() - (spec.joinedDaysAgo ?? 200) * DAY), ...(spec.status ? { status: spec.status } : {}) });
    if (spec.days.length) {
      await db.insert(driverStatusEvents).values(spec.days.map((ago) => ({ driverId: driver.driverId, fromState: 'OFF_BID', toState: 'ON_BID', source: 'DRIVER', occurredAt: at(ago) })));
      await db.insert(driverAttendance).values(spec.days.flatMap((ago, index) => [
        { driverId: driver.driverId, attendanceType: 'CHECK_IN', businessDate: day(ago), geofenceStatus: 'INSIDE', dresscodeStatus: 'MEASURED', dresscodePurplePercent: index < (spec.jacket ?? spec.days.length) ? 60 : 5 },
        ...(ago === 0 && spec.openToday ? [] : [{ driverId: driver.driverId, attendanceType: 'CHECK_OUT', businessDate: day(ago), geofenceStatus: 'INSIDE' }]),
      ]));
    }
    const closed = spec.days.filter((ago) => ago > 0);
    const rewarded = closed.slice(0, spec.rewards ?? closed.length);
    if (rewarded.length) await db.insert(driverBalanceEntries).values(rewarded.map((ago) => ({ driverId: driver.driverId, entryType: 'DAILY_REWARD', amount: 5000, balanceAfter: 1_005_000, businessDate: day(ago), description: 'Reward harian' })));
    await addOrders([
      ...Array.from({ length: spec.orders }, (_, index) => orderRow(driver.driverId, spec.days[index % spec.days.length] ?? 1)),
      ...Array.from({ length: spec.lifetimeBefore ?? 60 }, () => orderRow(driver.driverId, 90)),
    ]);
    return driver;
  }
  const rate = async (driverId: string, stars: { score: number; reason?: string; rater?: string }[]) => {
    const rows = await db.insert(orders).values(stars.map(() => orderRow(driverId, 60)) as never).returning({ id: orders.id });
    await db.insert(ratings).values(stars.map((star, index) => ({ orderId: rows[index]!.id, subjectType: 'DRIVER', subjectId: driverId, raterType: 'CUSTOMER', raterId: star.rater ?? randomUUID(), score: star.score, reasonCode: star.reason ?? null, createdAt: new Date(Date.now() - 60_000 * (index + 1)) })));
    await refreshDriverQuality(db, [driverId]);
  };
  const own = async (driver: { token: string }) => { const response = await call('GET', '/driver/rating', driver.token); expect(response.statusCode).toBe(200); return response.json().data; };
  const adminRow = async (driverId: string) => {
    const [row] = await db.select({ code: drivers.driverCode }).from(drivers).where(eq(drivers.id, driverId));
    return (await call('GET', '/admin/ratings/drivers?q=' + row!.code, ops.token)).json().data[0];
  };
  const seenByCustomer = async (driverId: string) => (await listRequestableDrivers(db, { areaId, commissionAmount: 0 })).drivers.find((row) => row.id === driverId)!;
  const range = (from: number, count: number) => Array.from({ length: count }, (_, index) => from + index);

  beforeAll(async () => {
    await prepareDatabase(db);
    areaId = await createArea(db, 'RSC');
    await db.insert(setupCharges).values({ areaId, regionName: 'Lamongan Kota', regionKey: regionKey('Lamongan Kota'), tariffType: 'LAMKOT', amount: 10000 });
    serviceTypeId = (await db.select().from(serviceTypes).limit(1))[0]!.id;
    customer = await createCustomer(db);
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3097));
    ops = await createActor(db, 'OPS_ADMIN', 'Ops Skor');
    owner = await createActor(db, 'OWNER', 'Owner Skor', { type: 'GLOBAL' }, { elevated: true });
    // The shared test database survives between runs: remember the fee start date and start from the default configuration.
    feesStart = (await db.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, FEES_START_KEY)))[0]?.value ?? null;
    await setFeesStart(null);
    await call('PUT', '/admin/rating-config', owner.token, { period_days: 30, weight_customer: 40, weight_performance: 35, weight_professional: 25, target_on_bid_days: 20, target_orders: 150, status: 'ACTIVE' });
  });
  afterAll(async () => {
    await setFeesStart(typeof feesStart === 'string' ? feesStart : null);
    // The database outlives this file: drivers with a month of orders would lead the standings and recommendations other tests look at.
    if (areaId) await db.update(drivers).set({ deletedAt: new Date(), bidStatus: 'OFF_BID' }).where(eq(drivers.areaId, areaId));
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('memakai satu angka: Penilaian Pelanggan di skor driver sama dengan rating yang dilihat pelanggan dan Admin', async () => {
    const driver = await work({ days: range(1, 24), orders: 160 });
    const rater = randomUUID();
    await rate(driver.driverId, [{ score: 5 }, { score: 5 }, { score: 4 }, { score: 1, reason: 'MERCHANT_LAMA' }, { score: 1, reason: 'CUACA' }, ...Array.from({ length: 5 }, () => ({ score: 1, rater }))]);
    const mine = await own(driver);
    const customerSees = await seenByCustomer(driver.driverId);
    // Smoothed from 4,5 (weight 30): 5 + 5 + 4 and the latest three of the same angry customer; the two reasons outside the driver's control are left out.
    expect(customerSees.rating).toMatchObject({ average: 4.22, count: 6 });
    expect(mine.customer).toBe(4.22);
    expect(mine.customer_view).toEqual({ is_new: false, average: 4.22, count: 6 });
    expect(mine).toMatchObject({ status: 'READY', performance: 5, professional: 5, score: 4.7, weights: { customer: 40, performance: 35, professional: 25 } });
    expect(await adminRow(driver.driverId)).toMatchObject({ score: 4.7, customer: 4.22, customer_view: { average: 4.22, count: 6 }, quality_score: expect.any(Number) });
  });

  it('driver tanpa penilaian pelanggan mulai dari 4,5 seperti di aplikasi pelanggan, dan bintang 5 pertama tidak menurunkan skor', async () => {
    const driver = await work({ days: range(1, 24), orders: 160 });
    await refreshDriverQuality(db, [driver.driverId]);
    const before = await own(driver);
    expect(before).toMatchObject({ customer: 4.5, score: 4.8, customer_view: { is_new: false, average: null, count: 0 } });
    await rate(driver.driverId, [{ score: 5 }]);
    const after = await own(driver);
    expect(after.customer).toBe(4.52);
    expect(after.score).toBeGreaterThanOrEqual(before.score);
  });

  it('menilai driver yang baru bergabung 10 hari dengan target 10 hari', async () => {
    const driver = await work({ days: [1, 2, 3, 4, 5, 6, 8, 9], orders: 61, rewards: 3, joinedDaysAgo: 10, lifetimeBefore: 0 });
    const mine = await own(driver);
    expect(mine.window).toEqual({ from: day(9), to: day(1), days: 9 }); // counted from the first ON BID day
    expect(mine.parts.performance).toEqual([
      { code: 'ON_BID', share: 40, value: 8, target: 6, score: 5 },
      { code: 'ORDERS', share: 35, value: 61, target: 45, score: 5 },
      { code: 'REWARD', share: 25, value: 3, target: 8, score: 1.9 },
    ]);
    expect(mine.performance).toBe(4.2);
  });

  it('hari yang masih berjalan tidak menurunkan skor', async () => {
    const yesterday = await work({ days: range(1, 24), orders: 160 });
    const running = await work({ days: range(0, 25), orders: 160, openToday: true });
    const [done, midday] = [await own(yesterday), await own(running)];
    expect(midday).toMatchObject({ performance: done.performance, professional: done.professional, score: done.score });
    expect(midday.counts).toMatchObject({ on_bid_days: 25, reward_days: 24, attendance_days: 24, attendance_complete_days: 24 });
  });

  it('setelah reset 1 Januari hanya menghitung hari sejak tanggal mulai, dan menunggu tujuh hari berjalan', async () => {
    try {
      // 8 finished days since the start; the 150 archive orders before it count for the 50-order rule only.
      await setFeesStart(day(8));
      const driver = await work({ days: range(1, 7), orders: 42 });
      await addOrders(Array.from({ length: 150 }, (_, index) => orderRow(driver.driverId, 9 + (index % 15), { pricingSnapshot: { imported: true } })));
      const mine = await own(driver);
      expect(mine).toMatchObject({ status: 'READY', performance: 5, window: { from: day(8), days: 8 }, counts: { completed_orders: 42 } });

      await setFeesStart(day(3));
      const early = await own(driver);
      expect(early).toMatchObject({ status: 'STARTING', score: null, starts_on: day(-4) });
      // The days between the reset and the official start: nothing is counted yet.
      await setFeesStart(day(-5));
      expect(await own(driver)).toMatchObject({ status: 'STARTING', score: null, starts_on: day(-12) });
    } finally { await setFeesStart(null); }
  });

  it('driver Training tidak dirugikan karena tidak bisa mendapat reward, dan setelah aktif reward dihitung sejak hari aktif', async () => {
    const training = await work({ days: range(1, 24), orders: 160, rewards: 0, status: 'TRAINING' });
    expect((await own(training)).performance).toBe(5);

    const promoted = await work({ days: range(1, 24), orders: 160, rewards: 4 });
    await db.insert(auditLogs).values({ actorType: 'USER', source: 'human', action: 'driver.managed', entityType: 'driver', entityId: promoted.driverId, beforeData: { status: 'TRAINING' }, afterData: { status: 'ACTIVE' }, correlationId: 'test-training', occurredAt: at(4) });
    const mine = await own(promoted);
    expect(mine.parts.performance[2]).toEqual({ code: 'REWARD', share: 25, value: 4, target: 4, score: 5 });
  });

  it('order Boncengan dan order toko tutup yang ongkirnya dibayar ikut dihitung sebagai order driver', async () => {
    const driver = await work({ days: range(1, 24), orders: 100 });
    const main = await createDriver(db, areaId);
    await addOrders([
      ...Array.from({ length: 30 }, (_, index) => orderRow(main.driverId, 1 + (index % 20), { boncenganDriverId: driver.driverId, boncenganMainPercent: 60 })),
      ...Array.from({ length: 10 }, (_, index) => orderRow(driver.driverId, 1 + index, { status: 'CANCELLED', completedAt: null, cancelledAt: at(1 + index), cancelledByType: 'DRIVER', cancellationReasonCode: 'MERCHANT_CLOSED', closedShopPlaceCount: 2, cancellationFeeAmount: 10000 })),
    ]);
    const mine = await own(driver);
    expect(mine.counts).toMatchObject({ completed_orders: 140, driver_cancelled: 0 });
  });

  it('menampilkan skor Admin yang sama dengan yang dilihat driver', async () => {
    const driver = await work({ days: range(2, 12), orders: 70, rewards: 6, jacket: 4 });
    await rate(driver.driverId, [{ score: 3 }]);
    const [mine, admin] = [await own(driver), await adminRow(driver.driverId)];
    for (const key of ['score', 'customer', 'performance', 'professional', 'status', 'counts', 'parts', 'customer_view']) expect(admin[key], key).toEqual(mine[key]);
  });

  it('menolak porsi yang jumlahnya bukan 100', async () => {
    const body = { period_days: 30, weight_customer: 40, weight_performance: 35, weight_professional: 25, target_on_bid_days: 20, target_orders: 150, status: 'ACTIVE' };
    const wrong = await call('PUT', '/admin/rating-config', owner.token, { ...body, weight_customer: 50 });
    expect(wrong.statusCode).toBe(400);
    expect(JSON.stringify(wrong.json())).toContain('100');
    expect((await call('PUT', '/admin/rating-config', owner.token, body)).statusCode).toBe(200);
    // Pengaturan Rating shows the shares inside a factor next to the shares the Owner sets.
    expect((await call('GET', '/admin/rating-config', owner.token)).json().data).toMatchObject({ ...body, shares: { performance: { ON_BID: 40, ORDERS: 35, REWARD: 25 }, professional: { JACKET: 50, ATTENDANCE: 25, COMPLETION: 25 } } });
  });

  it('pembatalan yang bukan salah driver tidak menurunkan Skor Gabungan, Skor Mutu, Gacor, maupun Papan Risiko', async () => {
    const driver = await work({ days: range(1, 24), orders: 160 });
    await refreshDriverQuality(db, [driver.driverId]);
    const quality = async () => { await refreshDriverQuality(db, [driver.driverId]); return Number((await db.select({ value: drivers.qualityScore }).from(drivers).where(eq(drivers.id, driver.driverId)))[0]!.value); };
    const risk = async () => ((await call('GET', '/admin/drivers/risk-board', ops.token)).json().data.drivers as { driver_id: string; cancelled_30d: number }[]).find((row) => row.driver_id === driver.driverId)!;
    const before = { mine: await own(driver), quality: await quality() };
    const press = async (reason: string, extra: Record<string, unknown> = {}) => {
      const created = await call('POST', '/driver/orders', driver.token, withDriverParties({ service_code: 'ED_SEND', customer_name: 'Bu Sari', customer_whatsapp: uniquePhone(), pickup: { address: 'Toko Berkah, Jl. Lamongrejo 12' }, destination: { address: 'Perumahan Deltasari Blok C7', region_name: 'Lamongan Kota' }, tariff_type: 'LAMKOT', route: 'BEDA_ARAH', order_count: 1, payment_method: 'CASH_COD' }), idem());
      expect(created.statusCode).toBe(201);
      const cancelled = await call('POST', '/driver/orders/' + created.json().data.id + '/cancel', driver.token, { reason_code: reason, ...extra }, idem());
      expect(cancelled.statusCode, reason + ' ' + cancelled.body).toBe(200);
    };
    for (const reason of ['PRODUCT_EMPTY', 'OUTLET_NOT_FOUND', 'CUSTOMER_CHANGED_MIND', 'CUSTOMER_NOT_RESPONDING', 'MERCHANT_CLOSED']) await press(reason);
    const after = await own(driver);
    expect(after.counts.driver_cancelled).toBe(0);
    expect(after.professional).toBe(before.mine.professional);
    expect(await quality()).toBe(before.quality);
    expect((await gacorStats(db)).get(driver.driverId)!.cancelled).toBe(0);
    expect((await risk()).cancelled_30d).toBe(0);

    await press('VEHICLE_ISSUE');
    await press('OTHER', { note: 'Ada keperluan mendadak.' });
    expect((await own(driver)).counts.driver_cancelled).toBe(2);
    expect(await quality()).toBeLessThan(before.quality);
    expect((await gacorStats(db)).get(driver.driverId)!.cancelled).toBe(2);
    expect((await risk()).cancelled_30d).toBe(2);
  });

  it('label Driver Baru mengikuti 30 order selesai, bukan 30 penilaian', async () => {
    const senior = await work({ days: [1], orders: 0, lifetimeBefore: 30 });
    const fresh = await work({ days: [1], orders: 0, lifetimeBefore: 29 });
    await refreshDriverQuality(db, [senior.driverId, fresh.driverId]);
    expect(await seenByCustomer(senior.driverId)).toMatchObject({ is_new: false, rating: null });
    expect(await seenByCustomer(fresh.driverId)).toMatchObject({ is_new: true, rating: null });
    await rate(senior.driverId, [{ score: 5 }]);
    expect(await seenByCustomer(senior.driverId)).toMatchObject({ is_new: false, rating: { average: 4.52, count: 1 } });
  });

  it('Papan Risiko hanya menghitung penilaian dan komplain yang memang tentang driver', async () => {
    const driver = await work({ days: range(1, 24), orders: 160 });
    await rate(driver.driverId, [{ score: 5 }, { score: 1, reason: 'ONGKIR' }, { score: 1, reason: 'CUACA' }]);
    const [order] = await db.select({ id: orders.id }).from(orders).where(eq(orders.assignedDriverId, driver.driverId)).limit(1);
    const complaint = (extra: Record<string, unknown>) => ({ requestCode: 'KMP-' + randomUUID().slice(0, 8), orderId: order!.id, customerId: customer.customerId, driverId: driver.driverId, category: 'LAINNYA', ...extra });
    await db.insert(supportRequests).values([complaint({ complaintTarget: 'ADMIN' }), complaint({ complaintTarget: 'COMPANY' }), complaint({ complaintTarget: 'DRIVER', status: 'RESOLVED', driverFault: false }), complaint({ complaintTarget: 'DRIVER' })] as never);
    const row = ((await call('GET', '/admin/drivers/risk-board', ops.token)).json().data.drivers as Record<string, unknown>[]).find((item) => item.driver_id === driver.driverId)!;
    expect(row).toMatchObject({ rating_average: 5, rating_count: 1, complaints_30d: 1, open_complaints: 1 });
  });

  it('Laporan Performa memakai penilaian yang sama aturannya', async () => {
    const driver = await work({ days: range(1, 6), orders: 30 });
    await rate(driver.driverId, [{ score: 4 }, { score: 5 }, { score: 1, reason: 'ALAMAT_SALAH' }]);
    const finance = await createActor(db, 'FINANCE_ADMIN', 'Keuangan Skor');
    const report = await call('GET', '/admin/reports?type=performa&days=30', finance.token);
    expect(report.statusCode).toBe(200);
    const row = (report.json().data.drivers as { driver_id: string; rating_average: number; rating_count: number }[]).find((item) => item.driver_id === driver.driverId)!;
    expect(row).toMatchObject({ rating_average: 4.5, rating_count: 2 });
  });
});

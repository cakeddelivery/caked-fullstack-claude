import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq, sql, gt } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { dailyCloseRuns, driverBalanceEntries, driverFeeRules, driverStatusEvents, drivers, notificationOutbox, orders, payments, setupCharges } from '../src/db/schema.js';
import { dayRange, runDailyClose } from '../src/modules/finance/daily-close.js';
import { regionKey } from '../src/modules/master/region.js';
import { authHeader, createActor, createArea, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig, tinyJpeg, uniquePhone, withDriverParties } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe.skipIf(!databaseUrl)('Finance: balance ledger, commission, top-up, nightly close', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let areaId = '';
  let finance: { userId: string; token: string };
  let financeElevated: { userId: string; token: string };
  let ops: { userId: string; token: string };

  const call = (method: 'GET' | 'POST' | 'PUT', url: string, token: string, payload?: unknown, headers: Record<string, string> = {}) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...authHeader(token), ...headers, ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
  const order = (token: string, over: Record<string, unknown> = {}) => call('POST', '/driver/orders', token, withDriverParties({
    service_code: 'ED_SEND', customer_name: 'Bu Sari', customer_whatsapp: uniquePhone(), pickup: { address: 'Toko Berkah, Jl. Lamongrejo 12' },
    destination: { address: 'Perumahan Deltasari Blok C7', region_name: 'Lamongan Kota' }, tariff_type: 'LAMKOT', route: 'BEDA_ARAH', order_count: 1, payment_method: 'CASH_COD', ...over,
  }), idem());
  const finish = async (token: string, orderId: string) => {
    for (const step of ['GOING_TO_PICKUP', 'ARRIVED_PICKUP', 'PICKED_UP', 'GOING_TO_CUSTOMER', 'ARRIVED_CUSTOMER', 'COMPLETED']) {
      const response = await call('POST', '/driver/orders/' + orderId + '/progress', token, { progress_type: step });
      expect(response.statusCode).toBe(200);
    }
  };
  const balanceOf = async (driverId: string) => (await resources.db.select().from(drivers).where(eq(drivers.id, driverId)))[0]!.balanceAmount;
  const entriesOf = (driverId: string) => resources.db.select().from(driverBalanceEntries).where(eq(driverBalanceEntries.driverId, driverId));
  const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date());

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    areaId = await createArea(resources.db, 'FIN');
    await resources.db.insert(setupCharges).values({ areaId, regionName: 'Lamongan Kota', regionKey: regionKey('Lamongan Kota'), tariffType: 'LAMKOT', amount: 10000 });
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3008));
    finance = await createActor(resources.db, 'FINANCE_ADMIN', 'Finance Uji');
    financeElevated = await createActor(resources.db, 'FINANCE_ADMIN', 'Finance Elevated', { type: 'GLOBAL' }, { elevated: true });
    ops = await createActor(resources.db, 'OPS_ADMIN', 'Ops Uji');
    // Deterministic rules regardless of seeded defaults.
    const rules = await call('PUT', '/admin/finance/rules/fees', financeElevated.token, {
      DAILY_DUES: { amount: 5000, status: 'ACTIVE' }, DAILY_PENALTY: { amount: 10000, status: 'ACTIVE', min_orders: 6, min_delivery_total: 60000 }, BPJSTK_DAILY: { amount: 1000, status: 'ACTIVE', monthly_cap: 28400 },
      WEEKLY_ABSENCE_PENALTY: { amount: 6000, status: 'ACTIVE' },
    });
    expect(rules.statusCode).toBe(200);
    const level = await call('POST', '/admin/finance/rules/reward-levels', financeElevated.token, { name: 'Tes', min_orders: 2, min_delivery_total: 0, reward_percent: 10, status: 'ACTIVE' });
    expect(level.statusCode).toBe(201);
    // Only the level created here should pay out, so the seeded ones are switched off.
    const listed = (await call('GET', '/admin/finance/rules', finance.token)).json().data;
    for (const row of listed.reward_levels.filter((item: { name: string }) => item.name !== 'Tes')) {
      await call('PUT', '/admin/finance/rules/reward-levels/' + row.id, financeElevated.token, { name: row.name, min_orders: row.min_orders, min_delivery_total: row.min_delivery_total, reward_percent: row.reward_percent, status: 'INACTIVE' });
    }
  });
  afterAll(async () => {
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('charges the per-service commission when an order completes, exactly once', async () => {
    const driver = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY', balanceAmount: 10000 });
    const created = (await order(driver.token)).json().data;
    expect(await balanceOf(driver.driverId)).toBe(10000);
    await finish(driver.token, created.id);
    const entries = await entriesOf(driver.driverId);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ entryType: 'ORDER_COMMISSION', amount: -created.commission_amount, balanceAfter: 10000 - created.commission_amount, orderId: created.id });
    expect(await balanceOf(driver.driverId)).toBe(10000 - created.commission_amount);
    const replay = await call('POST', '/driver/orders/' + created.id + '/progress', driver.token, { progress_type: 'COMPLETED' });
    expect(replay.statusCode).toBe(422);
    expect(await entriesOf(driver.driverId)).toHaveLength(1);
  });

  it('shows the driver wallet with a live preview of what 23:59 will post', async () => {
    const driver = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY', bpjstkActive: true, balanceAmount: 20000 });
    for (let index = 0; index < 2; index += 1) await finish(driver.token, (await order(driver.token)).json().data.id);
    const wallet = (await call('GET', '/driver/wallet', driver.token)).json().data;
    expect(wallet.today).toMatchObject({ completed_orders: 2, omset: 2 * 14000, commission: 2 * 2100 });
    // 2 orders reach the Tes level (10% of omset) while both fine targets (6 orders, Rp60.000) are still missed.
    expect(wallet.close_preview).toMatchObject({ dues: 5000, bpjstk: 1000, penalty: 10000, reward: 2800, net: 2800 - 5000 - 1000 - 10000 });
    expect((await call('GET', '/driver/wallet', ops.token)).statusCode).toBe(403);
    const ledger = (await call('GET', '/driver/wallet/ledger', driver.token)).json();
    expect(ledger.data).toHaveLength(2);
    expect(ledger.data.every((row: { type: string }) => row.type === 'ORDER_COMMISSION')).toBe(true);
  });

  it('leaves parkir out of the omset (Cak Ed, 22 Nov 2026, poin 19)', async () => {
    const driver = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY', balanceAmount: 20000 });
    const created = (await order(driver.token)).json().data;
    await finish(driver.token, created.id);
    const before = (await call('GET', '/driver/wallet', driver.token)).json().data.today.omset;
    // Rp3.000 parkir billed on the order: the bill grows, the omset does not.
    const [row] = await resources.db.select().from(orders).where(eq(orders.id, created.id));
    const snapshot = row!.pricingSnapshot as { inputs?: Record<string, unknown> };
    await resources.db.update(orders).set({ additionalChargeAmount: row!.additionalChargeAmount + 3000, totalAmount: row!.totalAmount + 3000, pricingSnapshot: { ...snapshot, inputs: { ...(snapshot.inputs ?? {}), parking_amount: 3000 } } }).where(eq(orders.id, created.id));
    expect((await call('GET', '/driver/wallet', driver.token)).json().data.today.omset).toBe(before);
  });

  it('blocks new work when the balance is negative and unblocks after an approved top-up', async () => {
    const driver = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY', balanceAmount: -2000 });
    const blocked = await order(driver.token);
    expect(blocked.statusCode).toBe(422);
    expect(blocked.json().error.code).toBe('INSUFFICIENT_BALANCE');
    expect(blocked.json().error.details).toMatchObject({ balance: -2000, required: 2100 });
    const poor = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY', balanceAmount: 2099 });
    expect((await order(poor.token)).json().error.code).toBe('INSUFFICIENT_BALANCE');
    const exact = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY', balanceAmount: 2100 });
    expect((await order(exact.token)).statusCode).toBe(201);

    const submitted = await call('POST', '/driver/deposits', driver.token, { amount: 50000, proof: tinyJpeg(3), note: 'TF BCA' }, idem());
    expect(submitted.statusCode).toBe(201);
    const deposit = submitted.json().data;
    // Filter periode Top-up Saldo: menurut tanggal pengajuan, hari WIB.
    const inPeriod = (await call('GET', '/admin/finance/deposits?driver_id=' + driver.driverId + '&date_from=' + today() + '&date_to=' + today(), finance.token)).json();
    expect(inPeriod.data.map((row: { id: string }) => row.id)).toEqual([deposit.id]);
    expect((await call('GET', '/admin/finance/deposits?driver_id=' + driver.driverId + '&date_from=2020-01-01&date_to=2020-01-31', finance.token)).json().data).toEqual([]);
    expect(deposit).toMatchObject({ status: 'PENDING_REVIEW', amount: 50000 });
    expect(deposit.deposit_number).toMatch(/^TOP-\d{6}-\d{4}$/);
    expect(await balanceOf(driver.driverId)).toBe(-2000);

    // The finance notice names the driver with the username in brackets and links to a page whose preview carries the proof (only while it waits for review).
    const notice = await resources.db.select().from(notificationOutbox).where(eq(notificationOutbox.entityId, deposit.id));
    expect(notice.length).toBeGreaterThan(0);
    for (const row of notice.filter((item) => item.channel === 'WHATSAPP')) {
      expect(row.body).toMatch(/dari .+ \(.+\) sebesar/);
      expect(row.body).toContain('/keuangan/top-up/' + deposit.id);
    }
    const share = await app.inject({ method: 'GET', url: '/keuangan/top-up/' + deposit.id });
    expect(share.statusCode).toBe(200);
    expect(share.body).toContain('og:image');
    expect(share.body).toContain('/pratinjau/top-up/' + deposit.id);
    expect(share.body).toContain('open=' + deposit.id);
    const preview = await app.inject({ method: 'GET', url: '/pratinjau/top-up/' + deposit.id });
    expect(preview.statusCode).toBe(200);
    expect(preview.headers['content-type']).toBe('image/jpeg');
    // The submission list can be narrowed to one id, for the deep link inside the admin portal.
    expect((await call('GET', '/admin/finance/deposits?id=' + deposit.id + '&limit=5', finance.token)).json().data).toHaveLength(1);

    // The proof is private: its owner and finance can open it, other drivers and ops cannot.
    const stranger = await createDriver(resources.db, areaId);
    expect((await call('GET', '/files/' + deposit.proof_file_id, driver.token)).statusCode).toBe(200);
    expect((await call('GET', '/files/' + deposit.proof_file_id, finance.token)).statusCode).toBe(200);
    expect((await call('GET', '/files/' + deposit.proof_file_id, stranger.token)).statusCode).toBe(404);
    expect((await call('GET', '/files/' + deposit.proof_file_id, ops.token)).statusCode).toBe(404);

    expect((await call('POST', '/admin/finance/deposits/' + deposit.id + '/review', driver.token, { decision: 'APPROVE' })).statusCode).toBe(403);
    expect((await call('POST', '/admin/finance/deposits/' + deposit.id + '/review', ops.token, { decision: 'APPROVE' })).statusCode).toBe(403);
    // Approving moves money into the driver's balance — requires a fresh Google re-login (elevated), same as
    // settlements.adjust (Owner decision, 12 Okt 2026 — previously inconsistent, found in a security audit).
    const notElevated = await call('POST', '/admin/finance/deposits/' + deposit.id + '/review', finance.token, { decision: 'APPROVE' });
    expect(notElevated.statusCode).toBe(403);
    expect(notElevated.json().error.code).toBe('ELEVATION_REQUIRED');
    const approved = await call('POST', '/admin/finance/deposits/' + deposit.id + '/review', financeElevated.token, { decision: 'APPROVE' });
    expect(approved.statusCode).toBe(200);
    expect(approved.json().data.status).toBe('APPROVED');
    expect(await balanceOf(driver.driverId)).toBe(48000);
    // Once processed, the preview image is gone.
    expect((await app.inject({ method: 'GET', url: '/pratinjau/top-up/' + deposit.id })).statusCode).toBe(404);
    const again = await call('POST', '/admin/finance/deposits/' + deposit.id + '/review', financeElevated.token, { decision: 'APPROVE' });
    expect(again.statusCode).toBe(409);
    expect(again.json().error.code).toBe('DEPOSIT_ALREADY_REVIEWED');
    expect(await balanceOf(driver.driverId)).toBe(48000);
    expect((await order(driver.token)).statusCode).toBe(201);
  });

  it('rejects a top-up only with a reason and leaves the balance alone', async () => {
    const driver = await createDriver(resources.db, areaId, { balanceAmount: 1000 });
    const deposit = (await call('POST', '/driver/deposits', driver.token, { amount: 20000, proof: tinyJpeg(4) }, idem())).json().data;
    expect((await call('POST', '/admin/finance/deposits/' + deposit.id + '/review', financeElevated.token, { decision: 'REJECT' })).statusCode).toBe(400);
    const rejected = await call('POST', '/admin/finance/deposits/' + deposit.id + '/review', financeElevated.token, { decision: 'REJECT', note: 'Bukti tidak terbaca' });
    expect(rejected.json().data).toMatchObject({ status: 'REJECTED', review_note: 'Bukti tidak terbaca' });
    expect(await balanceOf(driver.driverId)).toBe(1000);
    const listed = (await call('GET', '/admin/finance/deposits?status=REJECTED&driver_id=' + driver.driverId, finance.token)).json().data;
    expect(listed).toHaveLength(1);
    expect(listed[0].driver_code).toMatch(/^DRE-/);
    expect((await call('POST', '/driver/deposits', driver.token, { amount: 500, proof: tinyJpeg(5) }, idem())).statusCode).toBe(400);
    // Bukti transfer wajib: tanpa bukti (hilang, kosong, atau bukan gambar) top-up ditolak.
    expect((await call('POST', '/driver/deposits', driver.token, { amount: 20000 }, idem())).statusCode).toBe(400);
    expect((await call('POST', '/driver/deposits', driver.token, { amount: 20000, proof: '' }, idem())).statusCode).toBe(400);
    expect((await call('POST', '/driver/deposits', driver.token, { amount: 20000, proof: 'data:image/jpeg;base64,' + 'A'.repeat(80) }, idem())).statusCode).toBe(400);
  });

  it('closes the day: charges only drivers who were ON, credits the reward, ends the shift, and never double-charges', async () => {
    // The shared test database survives between runs, so start from a day that has not been closed yet.
    await resources.db.delete(dailyCloseRuns).where(eq(dailyCloseRuns.businessDate, today()));
    // Berkas tes lain meninggalkan driver dengan hitungan order aktif buatan (tanpa order), yang ikut terhitung "dipaksa OFF".
    await resources.db.update(drivers).set({ currentActiveOrderCount: 0 }).where(gt(drivers.currentActiveOrderCount, 0));
    const worker = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY', bpjstkActive: true, balanceAmount: 100000 });
    const lazy = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY', balanceAmount: 100000 });
    const resting = await createDriver(resources.db, areaId, { balanceAmount: 100000 });
    const busy = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY', balanceAmount: 100000 });
    const trainee = await createDriver(resources.db, areaId, { status: 'TRAINING', bidStatus: 'ON_BID', currentOperationalState: 'STAY', bpjstkActive: true, balanceAmount: 100000 });
    for (let index = 0; index < 2; index += 1) await finish(worker.token, (await order(worker.token)).json().data.id);
    const live = (await order(busy.token)).json().data;
    // Owner, 20 Okt 2026: a driver cannot go OFF BID while an order is still open.
    const blocked = await call('POST', '/driver/status', busy.token, { bid_status: 'OFF_BID' });
    expect(blocked.statusCode).toBe(422);
    expect(blocked.json().error.code).toBe('DRIVER_HAS_ACTIVE_ORDERS');

    expect((await call('POST', '/admin/finance/daily-close', finance.token, {})).statusCode).toBe(403);
    const closed = await call('POST', '/admin/finance/daily-close', financeElevated.token, {});
    expect(closed.statusCode).toBe(200);
    const summary = closed.json().data;
    expect(summary.already_done).toBe(false);
    expect(summary.forced_off_active_orders).toBe(0); // open orders are completed first, so nobody is forced OFF BID mid-order any more

    // worker: 2 commissions at completion, then dues, fine (both targets missed), BPJSTK and the 10% reward on omset 28000.
    const workerEntries = await entriesOf(worker.driverId);
    const kinds = workerEntries.map((row) => row.entryType).sort();
    expect(kinds).toEqual(['DAILY_BPJSTK', 'DAILY_DUES', 'DAILY_PENALTY', 'DAILY_REWARD', 'ORDER_COMMISSION', 'ORDER_COMMISSION']);
    expect(await balanceOf(worker.driverId)).toBe(100000 - 4200 - 5000 - 10000 - 1000 + 2800);
    expect((await resources.db.select().from(drivers).where(eq(drivers.id, worker.driverId)))[0]!.bidStatus).toBe('OFF_BID');

    // lazy: ON but no orders -> dues + the fine (both targets missed), no BPJSTK (not enrolled), no reward.
    expect((await entriesOf(lazy.driverId)).map((row) => row.entryType).sort()).toEqual(['DAILY_DUES', 'DAILY_PENALTY']);
    expect(await balanceOf(lazy.driverId)).toBe(100000 - 5000 - 10000);
    // trainee: works like an Active driver but pays no dues, fine or BPJSTK and earns no reward (Owner, 20 Okt 2026); the shift still ends.
    expect(await entriesOf(trainee.driverId)).toHaveLength(0);
    expect(await balanceOf(trainee.driverId)).toBe(100000);
    expect((await resources.db.select().from(drivers).where(eq(drivers.id, trainee.driverId)))[0]!.bidStatus).toBe('OFF_BID');
    // resting: was never ON today.
    expect(await entriesOf(resting.driverId)).toHaveLength(0);
    // busy: the order still open at 23:59 is completed by the system (commission deducted, payment treated as received, labelled), then OFF BID like everyone else.
    const [busyRow] = await resources.db.select().from(drivers).where(eq(drivers.id, busy.driverId));
    expect(busyRow!.bidStatus).toBe('OFF_BID');
    expect(busyRow!.currentActiveOrderCount).toBe(0);
    expect(live.status).toBe('ASSIGNED');
    expect(summary.auto_completed_orders).toBeGreaterThanOrEqual(1);
    const [autoDone] = await resources.db.select().from(orders).where(eq(orders.id, live.id));
    expect(autoDone).toMatchObject({ status: 'COMPLETED', paymentStatus: 'VERIFIED' });
    expect(autoDone!.autoCompletedAt).not.toBeNull();
    expect((await resources.db.select().from(payments).where(eq(payments.orderId, live.id))).every((row) => row.status === 'VERIFIED')).toBe(true);
    expect((await entriesOf(busy.driverId)).filter((row) => row.entryType === 'ORDER_COMMISSION')).toHaveLength(1);

    const [run] = await resources.db.select().from(dailyCloseRuns).where(eq(dailyCloseRuns.businessDate, today()));
    expect(run).toMatchObject({ status: 'COMPLETED', trigger: 'MANUAL' });

    const replay = await call('POST', '/admin/finance/daily-close', financeElevated.token, {});
    expect(replay.json().data.already_done).toBe(true);
    expect(await balanceOf(worker.driverId)).toBe(100000 - 4200 - 5000 - 10000 - 1000 + 2800);
    expect(await balanceOf(lazy.driverId)).toBe(100000 - 5000 - 10000);
    expect((await call('POST', '/admin/finance/daily-close', financeElevated.token, { business_date: '2999-01-01' })).statusCode).toBe(422);
  }, 180_000);

  it('caps BPJSTK at the monthly target: the last day charges only the remainder, then stops for the rest of the month', async () => {
    const worker = await createDriver(resources.db, areaId, { bpjstkActive: true, balanceAmount: 1_000_000 });
    const days = ['2021-03-01', '2021-03-02', '2021-03-03', '2021-03-04'];
    for (const date of days) await resources.db.delete(dailyCloseRuns).where(eq(dailyCloseRuns.businessDate, date));
    // Target 3500: day 1-2 charge the full 1500, day 3 has only 500 left (partial, not the full 1500), day 4 has nothing left.
    await resources.db.update(driverFeeRules).set({ amount: 0, status: 'INACTIVE' }).where(sql`${driverFeeRules.code} in ('DAILY_DUES', 'DAILY_PENALTY')`);
    await resources.db.update(driverFeeRules).set({ amount: 1500, status: 'ACTIVE', monthlyCap: 3500 }).where(eq(driverFeeRules.code, 'BPJSTK_DAILY'));
    for (const date of days) {
      await resources.db.insert(driverStatusEvents).values({ driverId: worker.driverId, fromState: 'OFF_BID', toState: 'ON_BID', source: 'SYSTEM', occurredAt: dayRange(date).start });
      const closed = await runDailyClose(resources.db, { date, trigger: 'MANUAL', runBy: null, requestId: 'test-bpjstk-' + date });
      expect(closed.already_done).toBe(false);
    }
    const bpjstkEntries = (await entriesOf(worker.driverId)).filter((row) => row.entryType === 'DAILY_BPJSTK').sort((a, b) => a.businessDate.localeCompare(b.businessDate));
    expect(bpjstkEntries).toHaveLength(3);
    expect(bpjstkEntries.map((row) => -row.amount)).toEqual([1500, 1500, 500]);
    // Restore the suite-wide defaults so later tests are unaffected.
    await resources.db.update(driverFeeRules).set({ amount: 5000, status: 'ACTIVE' }).where(eq(driverFeeRules.code, 'DAILY_DUES'));
    await resources.db.update(driverFeeRules).set({ amount: 10000, status: 'ACTIVE', minOrders: 6, minDeliveryTotal: 60000 }).where(eq(driverFeeRules.code, 'DAILY_PENALTY'));
    await resources.db.update(driverFeeRules).set({ amount: 1000, status: 'ACTIVE', monthlyCap: 28400 }).where(eq(driverFeeRules.code, 'BPJSTK_DAILY'));
  });

  it('charges monthly-BPJSTK drivers the full monthly bill once on their chosen day, never daily, and spares Training drivers', async () => {
    const monthly = await createDriver(resources.db, areaId, { bpjstkMonthlyStart: '2021-05-05', balanceAmount: 1_000_000 });
    const onBid = await createDriver(resources.db, areaId, { bpjstkMonthlyStart: '2021-04-30', balanceAmount: 1_000_000 });
    const trainee = await createDriver(resources.db, areaId, { status: 'TRAINING', bpjstkMonthlyStart: '2021-05-05', balanceAmount: 1_000_000 });
    const days = ['2021-05-04', '2021-05-05', '2021-05-06'];
    for (const date of days) await resources.db.delete(dailyCloseRuns).where(eq(dailyCloseRuns.businessDate, date));
    for (const date of days) {
      await resources.db.insert(driverStatusEvents).values({ driverId: onBid.driverId, fromState: 'OFF_BID', toState: 'ON_BID', source: 'SYSTEM', occurredAt: dayRange(date).start });
      await runDailyClose(resources.db, { date, trigger: 'MANUAL', runBy: null, requestId: 'test-bpjstk-monthly-' + date });
    }
    const bpjstk = async (driverId: string) => (await entriesOf(driverId)).filter((row) => row.entryType === 'DAILY_BPJSTK');
    // Monthly bill = BPJSTK target in master (Rp28.400), charged only on the 5th.
    expect((await bpjstk(monthly.driverId)).map((row) => [row.businessDate, -row.amount])).toEqual([['2021-05-05', 28_400]]);
    expect(await balanceOf(monthly.driverId)).toBe(1_000_000 - 28_400);
    // Start day 30 is due on the 30th only, so nothing falls in 4-6 Mei, and ON BID days add no daily BPJSTK.
    expect(await bpjstk(onBid.driverId)).toHaveLength(0);
    expect(await bpjstk(trainee.driverId)).toHaveLength(0);
  }, 60_000);

  it('adjusts balances only with verification and a reason, and keeps rule changes verified', async () => {
    const driver = await createDriver(resources.db, areaId, { balanceAmount: 0 });
    expect((await call('POST', '/admin/finance/drivers/' + driver.driverId + '/adjustments', finance.token, { amount: 5000, kind: 'SALAH_CATAT', reason: 'Koreksi salah hitung' }, idem())).statusCode).toBe(403);
    expect((await call('POST', '/admin/finance/drivers/' + driver.driverId + '/adjustments', financeElevated.token, { amount: 5000, kind: 'SALAH_CATAT', reason: 'x' }, idem())).statusCode).toBe(400);
    const done = await call('POST', '/admin/finance/drivers/' + driver.driverId + '/adjustments', financeElevated.token, { amount: 5000, kind: 'SALAH_CATAT', reason: 'Koreksi salah hitung' }, idem());
    expect(done.statusCode).toBe(201);
    expect(await balanceOf(driver.driverId)).toBe(5000);
    const ledger = (await call('GET', '/admin/finance/drivers/' + driver.driverId + '/ledger', finance.token)).json().data;
    expect(ledger.driver.balance).toBe(5000);
    expect(ledger.entries[0]).toMatchObject({ type: 'ADJUSTMENT', amount: 5000, balance_after: 5000 });
    const unverified = await call('PUT', '/admin/finance/rules/fees', finance.token, {
      DAILY_DUES: { amount: 1, status: 'ACTIVE' }, DAILY_PENALTY: { amount: 1, status: 'ACTIVE', min_orders: 1, min_delivery_total: 1 }, BPJSTK_DAILY: { amount: 1, status: 'ACTIVE', monthly_cap: 0 },
      WEEKLY_ABSENCE_PENALTY: { amount: 1, status: 'ACTIVE' },
    });
    expect(unverified.statusCode).toBe(403);
    expect((await call('GET', '/admin/finance/rules', ops.token)).statusCode).toBe(403);
    const balances = (await call('GET', '/admin/finance/balances?negative_only=true', finance.token)).json().data;
    expect(balances.every((row: { balance: number }) => row.balance < 0)).toBe(true);
  });

  it('closes out a resigned or absconded driver in one action (arrears must be paid for resign, written off for absent)', async () => {
    const url = (id: string) => '/admin/finance/drivers/' + id + '/close-out';
    const owing = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', balanceAmount: -61810 });
    expect((await call('POST', url(owing.driverId), finance.token, { outcome: 'ABSENT', note: 'Tidak bisa dihubungi' }, idem())).statusCode).toBe(403);
    const refused = await call('POST', url(owing.driverId), financeElevated.token, { outcome: 'RESIGN', note: 'Ingin berhenti' }, idem());
    expect(refused.statusCode).toBe(422);
    expect(refused.json().error.code).toBe('DRIVER_HAS_ARREARS');
    expect(await balanceOf(owing.driverId)).toBe(-61810);
    const done = await call('POST', url(owing.driverId), financeElevated.token, { outcome: 'ABSENT', note: 'Tidak bisa dihubungi 7 hari' }, idem());
    expect(done.statusCode).toBe(200);
    expect(done.json().data).toMatchObject({ status: 'BLACKLISTED', outcome: 'ABSENT', written_off: 61810, balance: 0 });
    const [row] = await resources.db.select().from(drivers).where(eq(drivers.id, owing.driverId));
    expect(row).toMatchObject({ status: 'BLACKLISTED', bidStatus: 'OFF_BID', balanceAmount: 0 });
    const entries = await entriesOf(owing.driverId);
    expect(entries.filter((entry) => entry.entryType === 'ADJUSTMENT' && entry.amount === 61810)).toHaveLength(1);
    expect((await call('POST', url(owing.driverId), financeElevated.token, { outcome: 'ABSENT', note: 'Ulangi lagi' }, idem())).statusCode).toBe(409);

    const resigning = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', balanceAmount: 15000 });
    const resigned = await call('POST', url(resigning.driverId), financeElevated.token, { outcome: 'RESIGN', note: 'Pindah kota' }, idem());
    expect(resigned.json().data).toMatchObject({ status: 'INACTIVE', written_off: 0, balance: 15000 });
    expect(await balanceOf(resigning.driverId)).toBe(15000);
  });

  // Item 4 (11 Okt 2026): before this, a transaction could only be seen by opening one driver's own ledger — no
  // combined view across every driver, and no way to filter by date.
  it('shows every driver balance mutation in one feed, with driver identity and a date filter', async () => {
    const driverA = await createDriver(resources.db, areaId, { balanceAmount: 0 });
    const driverB = await createDriver(resources.db, areaId, { balanceAmount: 0 });
    expect((await call('POST', '/admin/finance/drivers/' + driverA.driverId + '/adjustments', financeElevated.token, { amount: 7000, kind: 'SALAH_CATAT', reason: 'Uji riwayat gabungan A' }, idem())).statusCode).toBe(201);
    expect((await call('POST', '/admin/finance/drivers/' + driverB.driverId + '/adjustments', financeElevated.token, { amount: 9000, kind: 'SALAH_CATAT', reason: 'Uji riwayat gabungan B' }, idem())).statusCode).toBe(201);
    // An old entry, well outside any "today" filter, to prove the date range actually excludes it.
    await resources.db.insert(driverBalanceEntries).values({ driverId: driverA.driverId, entryType: 'ADJUSTMENT', amount: 1234, balanceAfter: 8234, businessDate: '2020-01-01', description: 'Entri lama' });

    expect((await call('GET', '/admin/finance/balance-entries', ops.token)).statusCode).toBe(403);
    const all = (await call('GET', '/admin/finance/balance-entries?limit=100', finance.token)).json().data as { driver_id: string; description: string; amount: number }[];
    expect(all.some((row) => row.driver_id === driverA.driverId && row.description.includes('Uji riwayat gabungan A'))).toBe(true);
    expect(all.some((row) => row.driver_id === driverB.driverId && row.description.includes('Uji riwayat gabungan B'))).toBe(true);
    expect(all.some((row) => row.description === 'Entri lama')).toBe(true);

    const todayOnly = (await call('GET', '/admin/finance/balance-entries?limit=100&date_from=' + today() + '&date_to=' + today(), finance.token)).json().data as { description: string }[];
    expect(todayOnly.some((row) => row.description.includes('Uji riwayat gabungan A'))).toBe(true);
    expect(todayOnly.some((row) => row.description === 'Entri lama')).toBe(false);

    const onlyDriverA = (await call('GET', '/admin/finance/balance-entries?limit=100&driver_id=' + driverA.driverId, finance.token)).json().data as { driver_id: string }[];
    expect(onlyDriverA.every((row) => row.driver_id === driverA.driverId)).toBe(true);

    expect((await call('GET', '/admin/finance/balance-entries?date_from=2026-02-01&date_to=2026-01-01', finance.token)).statusCode).toBe(400);
  });
});

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { driverAttendance, driverStatusEvents, setupCharges } from '../src/db/schema.js';
import { regionKey } from '../src/modules/master/region.js';
import { authHeader, createActor, createArea, createCustomer, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig, uniquePhone, withDriverParties } from './helpers.js';

const databaseUrl = requireTestDatabase();

const round1 = (value: number) => Math.round(value * 10) / 10;

describe.skipIf(!databaseUrl)('Insights: composite driver rating, customers and loyalty settings', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let areaId = '';
  let ops: { userId: string; token: string };
  let owner: { userId: string; token: string };
  let ownerPlain: { userId: string; token: string };

  const call = (method: 'GET' | 'POST' | 'PUT', url: string, token: string, payload?: unknown, headers: Record<string, string> = {}) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...authHeader(token), ...headers, ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
  const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date());

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    areaId = await createArea(resources.db, 'INS');
    await resources.db.insert(setupCharges).values({ areaId, regionName: 'Lamongan Kota', regionKey: regionKey('Lamongan Kota'), tariffType: 'LAMKOT', amount: 10000 });
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3012));
    ops = await createActor(resources.db, 'OPS_ADMIN', 'Ops Insight');
    owner = await createActor(resources.db, 'OWNER', 'Owner Insight', { type: 'GLOBAL' }, { elevated: true });
    ownerPlain = await createActor(resources.db, 'OWNER', 'Owner Biasa');
    // The shared test database survives between runs, so start from the default configuration.
    await call('PUT', '/admin/rating-config', owner.token, { period_days: 30, weight_customer: 40, weight_performance: 35, weight_professional: 25, target_on_bid_days: 20, target_orders: 150, status: 'ACTIVE' });
  });
  afterAll(async () => {
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('compares a running today with the same elapsed time of the previous period, and a finished day with the whole previous day', async () => {
    const live = (await call('GET', '/admin/reports/ringkasan?period=harian', owner.token)).json().data;
    expect(live.partial).toBe(true);
    const past = (await call('GET', '/admin/reports/ringkasan?period=harian&date=2020-01-02', owner.token)).json().data;
    expect(past.partial).toBe(false);
    expect(past.previous_from).toBe('2020-01-01');
  });

  it('has no score at all for a driver with no history (Owner decision, 29 Sep 2026), then scores with neutral values once there is some data', async () => {
    const fresh = await createDriver(resources.db, areaId);
    const empty = (await call('GET', '/driver/rating', fresh.token)).json().data;
    expect(empty).toMatchObject({ customer: null, performance: null, professional: null, score: null, active: true });
    expect(empty.counts).toMatchObject({ rating_count: 0, on_bid_days: 0, completed_orders: 0, attendance_days: 0 });

    const driver = await createDriver(resources.db, areaId);
    await resources.db.insert(driverStatusEvents).values({ driverId: driver.driverId, fromState: 'OFF_BID', toState: 'ON_BID', source: 'DRIVER', occurredAt: new Date() });
    await resources.db.insert(driverAttendance).values([
      { driverId: driver.driverId, attendanceType: 'CHECK_IN', businessDate: today(), geofenceStatus: 'DISABLED' },
      { driverId: driver.driverId, attendanceType: 'CHECK_OUT', businessDate: today(), geofenceStatus: 'DISABLED' },
    ]);
    const own = (await call('GET', '/driver/rating', driver.token)).json().data;
    expect(own.counts).toMatchObject({ on_bid_days: 1, attendance_days: 1, attendance_complete_days: 1, completed_orders: 0 });
    // Dresscode is half of Profesionalitas and is neutral (2.5) with no measured photo:
    // 0.5 * 2.5 (dresscode) + 0.25 * 5 (complete attendance) + 0.25 * 2.5 (no orders) = 3.125
    expect(own.professional).toBe(3.1);
    expect(own.counts).toMatchObject({ dresscode_measured_days: 0, dresscode_jacket_days: 0 });
    expect((await call('GET', '/driver/rating', ops.token)).statusCode).toBe(403);
  });

  it('scores the dresscode as jacket yes/no over the last 14 days, neutral until 7 days are measured', async () => {
    const dayAgo = (days: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date(Date.now() - days * 86_400_000));
    const checkIns = async (driverId: string, percents: number[]) => {
      await resources.db.insert(driverAttendance).values(percents.map((percent, index) => ({ driverId, attendanceType: 'CHECK_IN', businessDate: dayAgo(index), geofenceStatus: 'DISABLED', dresscodeStatus: 'MEASURED', dresscodePurplePercent: percent })));
    };
    const few = await createDriver(resources.db, areaId);
    const always = await createDriver(resources.db, areaId);
    const sometimes = await createDriver(resources.db, areaId);
    await checkIns(few.driverId, [60, 60, 60, 60, 60, 60]); // six days: not enough yet
    await checkIns(always.driverId, [40, 55, 60, 40, 90, 41, 70]); // seven jacket days
    await checkIns(sometimes.driverId, [40, 10, 55, 39, 60, 0, 70]); // 4 of 7 reach the 40% threshold
    // attendance_days 7 / complete 0 -> attendanceScore 0; no orders -> completion 2.5
    const rating = async (driver: { token: string }) => (await call('GET', '/driver/rating', driver.token)).json().data;
    const fewRating = await rating(few);
    const alwaysRating = await rating(always);
    const sometimesRating = await rating(sometimes);
    expect(fewRating.counts).toMatchObject({ dresscode_measured_days: 6, dresscode_jacket_days: 6 });
    expect(fewRating.professional).toBe(round1(0.5 * 2.5 + 0.25 * 0 + 0.25 * 2.5));
    expect(alwaysRating.counts).toMatchObject({ dresscode_measured_days: 7, dresscode_jacket_days: 7 });
    expect(alwaysRating.professional).toBe(round1(0.5 * 5 + 0.25 * 0 + 0.25 * 2.5));
    expect(sometimesRating.counts).toMatchObject({ dresscode_measured_days: 7, dresscode_jacket_days: 4 });
    expect(sometimesRating.professional).toBe(round1(0.5 * (4 / 7) * 5 + 0.25 * 0 + 0.25 * 2.5));
  });

  it('lists driver scores and customer reviews for admins only, with no score for a brand-new driver', async () => {
    const stranger = await createDriver(resources.db, areaId);
    const scores = await call('GET', '/admin/ratings/drivers?limit=5', ops.token);
    expect(scores.statusCode).toBe(200);
    // Most recently created, so first in the list — and it has no history yet, so no score either.
    expect(scores.json().data[0]).toMatchObject({ driver_code: expect.stringMatching(/^DRE-/), score: null });
    expect((await call('GET', '/admin/ratings/drivers', stranger.token)).statusCode).toBe(403);
    expect((await call('GET', '/admin/ratings/reviews', ops.token)).statusCode).toBe(200);
  });

  it('changes rating and loyalty settings only with verification and validates them', async () => {
    const body = { period_days: 14, weight_customer: 50, weight_performance: 30, weight_professional: 20, target_on_bid_days: 10, target_orders: 80, status: 'ACTIVE' };
    expect((await call('PUT', '/admin/rating-config', ops.token, body)).statusCode).toBe(403);
    expect((await call('PUT', '/admin/rating-config', ownerPlain.token, body)).statusCode).toBe(403);
    expect((await call('PUT', '/admin/rating-config', owner.token, { ...body, weight_customer: 0, weight_performance: 0, weight_professional: 0 })).statusCode).toBe(400);
    const saved = await call('PUT', '/admin/rating-config', owner.token, body);
    expect(saved.json().data).toMatchObject({ period_days: 14, weight_customer: 50 });
    expect((await call('GET', '/admin/rating-config', ops.token)).json().data.period_days).toBe(14);

    const loyalty = (await call('GET', '/admin/loyalty', ops.token)).json().data;
    expect(loyalty).toMatchObject({ min_orders: 10, window_days: 90, reward_percent: 10 });
    const loyaltyBody = { name: 'Gratis ongkir pelanggan setia', min_orders: 10, window_days: 90, reward_percent: 10, round_to: 1000, validity_days: 30, status: 'ACTIVE' };
    expect((await call('PUT', '/admin/loyalty', ops.token, loyaltyBody)).statusCode).toBe(403);
    const updated = await call('PUT', '/admin/loyalty', owner.token, loyaltyBody);
    expect(updated.json().data).toMatchObject({ min_orders: 10, validity_days: 30 });
    expect((await call('PUT', '/admin/loyalty', owner.token, { ...loyaltyBody, reward_percent: 150 })).statusCode).toBe(400);
    // Put the shared defaults back so other suites in this database are not affected.
    await call('PUT', '/admin/rating-config', owner.token, { period_days: 30, weight_customer: 40, weight_performance: 35, weight_professional: 25, target_on_bid_days: 20, target_orders: 150, status: 'ACTIVE' });
    await call('PUT', '/admin/loyalty', owner.token, { ...loyaltyBody, validity_days: null });
  });

  it('lists customers with their loyalty progress', async () => {
    const driver = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
    const whatsapp = uniquePhone();
    const created = await call('POST', '/driver/orders', driver.token, withDriverParties({
      service_code: 'ED_SEND', customer_name: 'Pak Loyal ' + whatsapp.slice(-4), customer_whatsapp: whatsapp, pickup: { address: 'Toko Berkah, Jl. Lamongrejo 12' },
      destination: { address: 'Perumahan Deltasari Blok C7', region_name: 'Lamongan Kota' }, tariff_type: 'LAMKOT', route: 'BEDA_ARAH', order_count: 1, payment_method: 'CASH_COD',
    }), idem());
    expect(created.statusCode).toBe(201);
    const before = (await call('GET', '/admin/customers?q=' + encodeURIComponent(whatsapp), ops.token)).json().data[0];
    expect(before).toMatchObject({ completed_orders: 0, last_order_at: expect.any(String) });
    for (const step of ['GOING_TO_PICKUP', 'ARRIVED_PICKUP', 'PICKED_UP', 'GOING_TO_CUSTOMER', 'ARRIVED_CUSTOMER', 'COMPLETED']) expect((await call('POST', '/driver/orders/' + created.json().data.id + '/progress', driver.token, { progress_type: step })).statusCode).toBe(200);
    const listed = (await call('GET', '/admin/customers?q=' + encodeURIComponent(whatsapp), ops.token)).json().data;
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ whatsapp_number: whatsapp, completed_orders: 1, reward: { progress: { orders_in_cycle: 1, min_orders: 10 } } });
    expect((await call('GET', '/admin/customers', driver.token)).statusCode).toBe(403);
  });

  it('finds a customer by WhatsApp number typed in local form (0812...), not just the stored +62 form', async () => {
    const whatsapp = uniquePhone();
    const driver = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
    const created = await call('POST', '/driver/orders', driver.token, withDriverParties({
      service_code: 'ED_SEND', customer_name: 'Bu Lokal', customer_whatsapp: whatsapp, pickup: { address: 'Toko Berkah, Jl. Lamongrejo 12' },
      destination: { address: 'Perumahan Deltasari Blok C7', region_name: 'Lamongan Kota' }, tariff_type: 'LAMKOT', route: 'BEDA_ARAH', order_count: 1, payment_method: 'CASH_COD',
    }), idem());
    expect(created.statusCode).toBe(201);
    const local = '0' + whatsapp.slice(3); // +62812... -> 0812...
    const byLocal = (await call('GET', '/admin/customers?q=' + encodeURIComponent(local), ops.token)).json().data;
    expect(byLocal.map((row: { whatsapp_number: string }) => row.whatsapp_number)).toContain(whatsapp);
    const byFull = (await call('GET', '/admin/customers?q=' + encodeURIComponent(whatsapp), ops.token)).json().data;
    expect(byFull.map((row: { whatsapp_number: string }) => row.whatsapp_number)).toContain(whatsapp);
  });

  it('filters the customer list by account type, orders and region, and returns the sign-up address', async () => {
    const registered = await createCustomer(resources.db, { name: 'Pelanggan Filter Akun', address: 'Jl. Contoh No 1', regionName: 'Wilayah Filter Uji' });
    const driver = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
    const guestPhone = uniquePhone();
    await call('POST', '/driver/orders', driver.token, withDriverParties({
      service_code: 'ED_SEND', customer_name: 'Tamu Filter', customer_whatsapp: guestPhone, pickup: { address: 'Toko Berkah, Jl. Lamongrejo 12' },
      destination: { address: 'Perumahan Deltasari Blok C7', region_name: 'Lamongan Kota' }, tariff_type: 'LAMKOT', route: 'BEDA_ARAH', order_count: 1, payment_method: 'CASH_COD',
    }), idem());
    const list = async (query: string) => (await call('GET', '/admin/customers?limit=100&' + query, ops.token)).json().data as { whatsapp_number: string; has_account: boolean; address: string | null; region_name: string | null }[];
    const accounts = await list('account=REGISTERED&region=' + encodeURIComponent('Wilayah Filter Uji'));
    expect(accounts).toHaveLength(1);
    expect(accounts[0]).toMatchObject({ whatsapp_number: registered.whatsappNumber, has_account: true, address: 'Jl. Contoh No 1', region_name: 'Wilayah Filter Uji' });
    expect((await list('account=GUEST&q=' + encodeURIComponent(guestPhone))).map((row) => row.whatsapp_number)).toEqual([guestPhone]);
    expect((await list('account=REGISTERED&q=' + encodeURIComponent(guestPhone)))).toHaveLength(0);
    expect((await list('orders=HAS&q=' + encodeURIComponent(guestPhone)))).toHaveLength(1);
    expect((await list('orders=NONE&q=' + encodeURIComponent(guestPhone)))).toHaveLength(0);
    expect((await list('orders=NONE&q=' + encodeURIComponent(registered.whatsappNumber)))).toHaveLength(1);
    expect((await call('GET', '/admin/customers?reward=NOPE', ops.token)).statusCode).toBe(400);
  });
});

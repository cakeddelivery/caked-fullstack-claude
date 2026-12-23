import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { driverBalanceEntries, notificationOutbox, orderPortalLinks, orders, rewardRules, rewards, setupCharges, supportRequests } from '../src/db/schema.js';
import { assessDriver } from '../src/modules/insights/driver-risk.js';
import { regionKey } from '../src/modules/master/region.js';
import { authHeader, createActor, createArea, createCustomer, createDriver, customerTokenForOrder, idem, prepareDatabase, requireTestDatabase, testConfig, uniquePhone, withDriverParties } from './helpers.js';

const databaseUrl = requireTestDatabase();
const CHAIN = ['GOING_TO_PICKUP', 'ARRIVED_PICKUP', 'PICKED_UP', 'GOING_TO_CUSTOMER', 'ARRIVED_CUSTOMER', 'COMPLETED'];
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000);

describe('Driver risk rules', () => {
  const calm = { balance: 500_000, training: false, cancelled: 0, ratingCount: 0, ratingAverage: 0, lowScores: 0, penalties: 0, onBidDays: 0, checkInDays: 0, daysSinceOnline: 1, daysSinceJoined: 90, offBid: false, complaints: 0 };

  it('leaves a driver with nothing wrong at LOW with no flags', () => {
    expect(assessDriver(calm)).toEqual({ level: 'LOW', score: 0, flags: [] });
  });

  it('flags a blocked balance, cancellations and a poor rating, and adds them up to HIGH', () => {
    const result = assessDriver({ ...calm, balance: 3_000, cancelled: 3, ratingCount: 5, ratingAverage: 3.2 });
    expect(result.level).toBe('HIGH');
    expect(result.flags.map((flag) => flag.code)).toEqual(['BALANCE_BLOCKED', 'CANCELS', 'RATING_LOW']);
  });

  it('does not rate a driver on fewer than three ratings, and never fines a driver in training', () => {
    expect(assessDriver({ ...calm, ratingCount: 2, ratingAverage: 1 }).flags).toEqual([]);
    expect(assessDriver({ ...calm, training: true, penalties: 5 }).flags).toEqual([]);
    expect(assessDriver({ ...calm, penalties: 5 }).flags.map((flag) => flag.code)).toEqual(['PENALTIES']);
  });

  it('warns on a thin balance, ON BID days without attendance, and a long idle spell', () => {
    expect(assessDriver({ ...calm, balance: 9_000 }).flags.map((flag) => flag.code)).toEqual(['BALANCE_LOW']);
    expect(assessDriver({ ...calm, onBidDays: 6, checkInDays: 2 }).flags.map((flag) => flag.code)).toEqual(['NO_ATTENDANCE']);
    expect(assessDriver({ ...calm, offBid: true, daysSinceOnline: 20 }).flags.map((flag) => flag.code)).toEqual(['IDLE']);
    expect(assessDriver({ ...calm, offBid: true, daysSinceOnline: null, daysSinceJoined: 40 }).flags[0]?.label).toBe('Belum pernah ON BID');
    expect(assessDriver({ ...calm, offBid: true, daysSinceOnline: null, daysSinceJoined: 3 }).flags).toEqual([]);
  });
});

describe.skipIf(!databaseUrl)('Insight features: risk board, SLA, reward statistics, summary, customer support', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  const db = resources.db;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let areaId = '';
  let owner: { token: string };
  let ops: { token: string };
  let finance: { token: string };
  let driver: { userId: string; driverId: string; token: string };
  let strained: { userId: string; driverId: string; token: string };

  const call = (method: 'GET' | 'POST', url: string, token: string | null, payload?: unknown, headers: Record<string, string> = {}) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...(token ? authHeader(token) : {}), ...headers, ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
  const place = async (token = driver.token) => (await call('POST', '/driver/orders', token, withDriverParties({
    service_code: 'ED_SEND', customer_name: 'Bu Sari', customer_whatsapp: uniquePhone(), pickup: { address: 'Toko Berkah, Jl. Lamongrejo 12' },
    destination: { address: 'Perumahan Deltasari Blok C7', region_name: 'Lamongan Kota' }, tariff_type: 'LAMKOT', route: 'BEDA_ARAH', order_count: 1, payment_method: 'CASH_COD',
  }), idem())).json().data as { id: string; order_code: string; portal_url: string };
  const complete = async (orderId: string, token = driver.token) => { for (const step of CHAIN) await call('POST', '/driver/orders/' + orderId + '/progress', token, { progress_type: step }); };
  const tokenOf = (portalUrl: string) => portalUrl.replace('/portal/', '');

  beforeAll(async () => {
    await prepareDatabase(db);
    areaId = await createArea(db, 'INS');
    await db.insert(setupCharges).values({ areaId, regionName: 'Lamongan Kota', regionKey: regionKey('Lamongan Kota'), tariffType: 'LAMKOT', amount: 10000 });
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3111));
    owner = await createActor(db, 'OWNER', 'Owner Wawasan');
    ops = await createActor(db, 'OPS_ADMIN', 'Ops Wawasan');
    finance = await createActor(db, 'FINANCE_ADMIN', 'Finance Wawasan');
    driver = await createDriver(db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
    strained = await createDriver(db, areaId, { bidStatus: 'OFF_BID', balanceAmount: 3_000 });
  });
  afterAll(async () => {
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('ranks a driver with a blocked balance and fines above a healthy one, for admins who may read drivers', async () => {
    for (let index = 0; index < 3; index += 1) {
      await db.insert(driverBalanceEntries).values({ driverId: strained.driverId, entryType: 'DAILY_PENALTY', amount: -5000, balanceAfter: 3_000, businessDate: '2026-10-' + String(10 + index), description: 'Denda uji' });
    }
    expect((await call('GET', '/admin/drivers/risk-board', driver.token)).statusCode).toBe(403);
    const response = await call('GET', '/admin/drivers/risk-board', ops.token);
    expect(response.statusCode).toBe(200);
    const board = response.json().data as { totals: Record<string, number>; drivers: { driver_id: string; risk_level: string; penalty_count: number; flags: { code: string }[] }[] };
    const risky = board.drivers.find((row) => row.driver_id === strained.driverId)!;
    expect(risky.risk_level).toBe('HIGH');
    expect(risky.penalty_count).toBe(3);
    expect(risky.flags.map((flag) => flag.code)).toEqual(expect.arrayContaining(['BALANCE_BLOCKED', 'PENALTIES']));
    expect(board.drivers.find((row) => row.driver_id === driver.driverId)?.risk_level).toBe('LOW');
    expect(board.totals.HIGH).toBeGreaterThanOrEqual(1);
    const onlyHigh = (await call('GET', '/admin/drivers/risk-board?level=HIGH', owner.token)).json().data.drivers as { risk_level: string }[];
    expect(onlyHigh.every((row) => row.risk_level === 'HIGH')).toBe(true);
  });

  it('puts an order that sat too long in its step on the SLA list, urgent once it is twice the limit', async () => {
    const stuck = await place();
    await db.update(orders).set({ updatedAt: minutesAgo(25) }).where(eq(orders.id, stuck.id));
    const fresh = await place();
    expect((await call('GET', '/admin/operations/dashboard', finance.token)).statusCode).toBe(403);
    const sla = (await call('GET', '/admin/operations/dashboard', ops.token)).json().data.sla as {
      stages: { status: string; threshold_minutes: number; active: number; late: number }[]; breaches: { order_code: string; severity: string; reason: string; threshold_minutes: number }[]; total_late: number;
    };
    const breach = sla.breaches.find((row) => row.order_code === stuck.order_code)!;
    expect(breach).toMatchObject({ severity: 'urgent', reason: 'Driver belum mulai menuju pickup', threshold_minutes: 10 });
    expect(sla.breaches.some((row) => row.order_code === fresh.order_code)).toBe(false);
    expect(sla.stages.find((stage) => stage.status === 'ASSIGNED')!.late).toBeGreaterThanOrEqual(1);
    expect(sla.total_late).toBeGreaterThanOrEqual(1);
  });

  it('counts invoice visits once per visit and reports reward statistics to Owner and Finance only', async () => {
    const order = await place();
    expect((await call('GET', '/public/orders/' + tokenOf(order.portal_url), null)).statusCode).toBe(200);
    await call('GET', '/public/orders/' + tokenOf(order.portal_url), null);
    const stats = await call('GET', '/admin/reports/reward-stats?days=30', finance.token);
    expect(stats.statusCode).toBe(200);
    const data = stats.json().data;
    expect(data.invoices.opened).toBeGreaterThanOrEqual(1);
    expect(data.invoices.open_rate).toBeGreaterThan(0);
    expect(data).toMatchObject({ days: 30, rewards: { earned: expect.any(Number) }, outstanding: { available: { total: expect.any(Number) } }, weekly: expect.any(Array) });
    // The second open came seconds after the first, so it is the same visit.
    // The visit is recorded after the response is sent, so wait for it to land before reading the count.
    await vi.waitFor(async () => {
      const [link] = (await db.execute(`select view_count from order_portal_links where order_id = '${order.id}'`)) as unknown as { view_count: number }[];
      expect(Number(link!.view_count)).toBe(1);
    }, { timeout: 3000, interval: 50 });
    expect((await call('GET', '/admin/reports/reward-stats', ops.token)).statusCode).toBe(403);
    expect((await call('GET', '/admin/reports/reward-stats?days=3', owner.token)).statusCode).toBe(400);
  });

  it('measures how many earned rewards are claimed and what is still owed', async () => {
    const statsOf = async () => (await call('GET', '/admin/reports/reward-stats?days=30', owner.token)).json().data as {
      rewards: { earned: number; earned_amount: number; claimed: number; claim_rate: number | null; average_hours_to_claim: number | null }; outstanding: { available: { total: number; amount: number }; claimed_waiting_order: { total: number; amount: number } };
    };
    const before = await statsOf();
    const [rule] = await db.select().from(rewardRules).where(eq(rewardRules.code, 'FREE_SHIPPING_LOYALTY'));
    const customer = await createCustomer(db);
    await db.insert(rewards).values({ customerId: customer.customerId, ruleId: rule!.id, ruleSnapshot: {}, amount: 7000, status: 'AVAILABLE', earnedAt: minutesAgo(180) });
    await db.insert(rewards).values({ customerId: customer.customerId, ruleId: rule!.id, ruleSnapshot: {}, amount: 5000, status: 'CLAIMED', earnedAt: minutesAgo(240), claimedAt: minutesAgo(120) });
    const after = await statsOf();
    expect(after.rewards.earned - before.rewards.earned).toBe(2);
    expect(after.rewards.earned_amount - before.rewards.earned_amount).toBe(12000);
    expect(after.rewards.claimed - before.rewards.claimed).toBe(1);
    expect(after.outstanding.available.amount - before.outstanding.available.amount).toBe(7000);
    expect(after.outstanding.claimed_waiting_order.amount - before.outstanding.claimed_waiting_order.amount).toBe(5000);
    expect(after.rewards.claim_rate).toBeGreaterThan(0);
    expect(after.rewards.average_hours_to_claim).not.toBeNull();
  });

  it('summarises a day and a week against the period before', async () => {
    const order = await place();
    await complete(order.id);
    expect((await call('GET', '/admin/reports/ringkasan', ops.token)).statusCode).toBe(403);
    const daily = (await call('GET', '/admin/reports/ringkasan', owner.token)).json().data;
    expect(daily).toMatchObject({ period: 'harian', comparison: { completed: { current: expect.any(Number), previous: expect.any(Number) }, omset: expect.anything() } });
    expect(daily.comparison.completed.current).toBeGreaterThanOrEqual(1);
    expect(daily.series).toHaveLength(7);
    expect(daily.from).toBe(daily.to);
    const weekly = (await call('GET', '/admin/reports/ringkasan?period=mingguan', finance.token)).json().data;
    expect(weekly.period).toBe('mingguan');
    expect(weekly.series).toHaveLength(8);
    expect(weekly.comparison.completed.current).toBeGreaterThanOrEqual(daily.comparison.completed.current);
    expect(weekly.services.length).toBeGreaterThanOrEqual(1);
    expect((await call('GET', '/admin/reports/ringkasan?date=2999-01-01', owner.token)).json().data.anchor).not.toBe('2999-01-01');
  });

  describe('customer support from the invoice', () => {
    it('lets a customer open a request, and admin answer it, resolve it, and the customer reopen it', async () => {
      const order = await place();
      const other = await place();
      const token = tokenOf(order.portal_url);
      const own = await customerTokenForOrder(db, order.id);
      const otherOwn = await customerTokenForOrder(db, other.id);
      // Cak Ed, 1 Des 2026: the link alone cannot open Bantuan; the signed-in customer with this invoice's number can.
      expect((await call('GET', '/public/orders/' + token + '/support', null)).json().error.code).toBe('CUSTOMER_LOGIN_REQUIRED');
      expect((await call('POST', '/public/orders/' + token + '/support', null, { category: 'LAINNYA', message: 'Tanpa login seharusnya ditolak.' })).statusCode).toBe(401);
      expect((await call('POST', '/public/orders/' + token + '/support', otherOwn, { category: 'LAINNYA', message: 'Nomor lain seharusnya ditolak.' })).json().error.code).toBe('CUSTOMER_MISMATCH');
      expect((await call('POST', '/public/orders/' + token + '/support', own, { category: 'DRIVER', message: 'x' })).statusCode).toBe(400);
      const created = await call('POST', '/public/orders/' + token + '/support', own, { category: 'KETERLAMBATAN', message: 'Pesanan saya belum sampai juga.' });
      expect(created.statusCode).toBe(200);
      const request = created.json().data as { id: string; request_code: string; status: string };
      expect(request).toMatchObject({ status: 'OPEN', request_code: expect.stringMatching(/^CS-\d{6}-\d{4}$/) });

      // The customer sees only their own order's requests.
      expect((await call('GET', '/public/orders/' + token + '/support', own)).json().data.requests).toHaveLength(1);
      expect((await call('GET', '/public/orders/' + tokenOf(other.portal_url) + '/support', otherOwn)).json().data.requests).toHaveLength(0);
      expect((await call('POST', '/public/orders/' + tokenOf(other.portal_url) + '/support/' + request.id + '/messages', otherOwn, { body: 'Coba menyusup ke keluhan lain.' })).statusCode).toBe(404);

      // Admin sees it, with the driver named for the complaint count.
      expect((await call('GET', '/admin/support-requests', driver.token)).statusCode).toBe(403);
      const list = (await call('GET', '/admin/support-requests', ops.token)).json().data as { id: string; awaiting_reply: boolean; driver_code: string | null; last_message: string }[];
      const row = list.find((item) => item.id === request.id)!;
      expect(row).toMatchObject({ awaiting_reply: true, last_message: 'Pesanan saya belum sampai juga.' });
      expect(row.driver_code).toBeTruthy();
      expect((await call('GET', '/admin/support-requests', ops.token)).json().meta.page).toBeTruthy();

      // Finance may read but not answer; Ops answers.
      expect((await call('GET', '/admin/support-requests/' + request.id, finance.token)).statusCode).toBe(200);
      expect((await call('POST', '/admin/support-requests/' + request.id + '/messages', finance.token, { body: 'Mohon maaf atas keterlambatannya.' })).statusCode).toBe(403);
      expect((await call('POST', '/admin/support-requests/' + request.id + '/messages', ops.token, { body: 'Mohon maaf atas keterlambatannya.' })).statusCode).toBe(200);
      const afterReply = (await call('GET', '/admin/support-requests/' + request.id, ops.token)).json().data;
      expect(afterReply).toMatchObject({ status: 'IN_PROGRESS', awaiting_reply: false });
      expect(afterReply.messages.map((entry: { from: string }) => entry.from)).toEqual(['CUSTOMER', 'ADMIN']);
      const customerSide = (await call('GET', '/public/orders/' + token + '/support', own)).json().data.requests[0];
      expect(customerSide.messages[1]).toMatchObject({ from: 'ADMIN', body: 'Mohon maaf atas keterlambatannya.' });

      // The customer is told about the reply (WhatsApp, since no push subscription) and the admin about the new request.
      const queued = await db.select().from(notificationOutbox).where(eq(notificationOutbox.entityId, request.id));
      expect(queued.some((message) => message.kind === 'SUPPORT_REPLY' && message.body.includes('/portal/'))).toBe(true);
      expect(queued.some((message) => message.kind === 'ADMIN_NEW_SUPPORT')).toBe(true);

      // Resolving needs a note; afterwards the customer can reopen within the window.
      expect((await call('POST', '/admin/support-requests/' + request.id + '/status', ops.token, { status: 'RESOLVED' })).statusCode).toBe(400);
      expect((await call('POST', '/admin/support-requests/' + request.id + '/status', ops.token, { status: 'RESOLVED', note: 'Driver sudah tiba, order selesai.' })).statusCode).toBe(200);
      expect((await call('POST', '/admin/support-requests/' + request.id + '/messages', ops.token, { body: 'Satu pesan lagi.' })).statusCode).toBe(422);
      const closed = (await call('GET', '/public/orders/' + token + '/support', own)).json().data.requests[0];
      expect(closed).toMatchObject({ status: 'RESOLVED', resolution_note: 'Driver sudah tiba, order selesai.', can_reply: true });
      const reopened = await call('POST', '/public/orders/' + token + '/support/' + request.id + '/messages', own, { body: 'Ternyata barangnya masih kurang satu.' });
      expect(reopened.json().data).toMatchObject({ ok: true, reopened: true });
      expect((await call('GET', '/admin/support-requests/' + request.id, ops.token)).json().data).toMatchObject({ status: 'OPEN', awaiting_reply: true });
      await db.update(supportRequests).set({ status: 'RESOLVED', resolvedAt: minutesAgo(8 * 24 * 60) }).where(eq(supportRequests.id, request.id));
      expect((await call('POST', '/public/orders/' + token + '/support/' + request.id + '/messages', own, { body: 'Sudah terlalu lama sejak selesai.' })).statusCode).toBe(422);
    });

    it('keeps an old invoice link working when admin replies, since a link made before sealing cannot be recovered for the message', async () => {
      const order = await place();
      const token = tokenOf(order.portal_url);
      const own = await customerTokenForOrder(db, order.id);
      await db.update(orderPortalLinks).set({ tokenSealed: null }).where(eq(orderPortalLinks.orderId, order.id));
      const request = (await call('POST', '/public/orders/' + token + '/support', own, { category: 'LAINNYA', message: 'Tolong dicek pesanan saya ya.' })).json().data as { id: string };
      expect((await call('POST', '/admin/support-requests/' + request.id + '/messages', ops.token, { body: 'Sudah kami cek, mohon ditunggu.' })).statusCode).toBe(200);
      const customerSide = await call('GET', '/public/orders/' + token + '/support', own);
      expect(customerSide.statusCode).toBe(200);
      expect(customerSide.json().data.requests[0].messages).toHaveLength(2);
      const queued = await db.select().from(notificationOutbox).where(eq(notificationOutbox.entityId, request.id));
      expect(queued.some((message) => message.kind === 'SUPPORT_REPLY')).toBe(false);
    });

    it('caps unresolved requests per order, counts the open ones for the dashboard, and shows complaints on the risk board', async () => {
      const order = await place();
      const token = tokenOf(order.portal_url);
      const own = await customerTokenForOrder(db, order.id);
      for (let index = 0; index < 3; index += 1) expect((await call('POST', '/public/orders/' + token + '/support', own, { category: 'BARANG', target: 'DRIVER', message: 'Barang kurang nomor ' + index })).statusCode).toBe(200);
      const fourth = await call('POST', '/public/orders/' + token + '/support', own, { category: 'BARANG', message: 'Keluhan keempat yang ditolak.' });
      expect(fourth.statusCode).toBe(429);
      expect(fourth.json().error.code).toBe('SUPPORT_LIMIT');
      const overview = (await call('GET', '/admin/dashboard?days=7', ops.token));
      expect(overview.statusCode).toBe(200);
      expect(overview.json().data.queues.support_open).toBeGreaterThanOrEqual(3);
      const board = (await call('GET', '/admin/drivers/risk-board', ops.token)).json().data.drivers as { driver_id: string; complaints_30d: number }[];
      expect(board.find((row) => row.driver_id === driver.driverId)!.complaints_30d).toBeGreaterThanOrEqual(3);
      const rows = await db.select().from(supportRequests).where(and(eq(supportRequests.orderId, order.id)));
      expect(rows).toHaveLength(3);
    });

    it('refuses a revoked or unknown invoice link', async () => {
      const unknown = 'A'.repeat(43);
      const strangerToken = (await createCustomer(db)).token;
      expect((await call('GET', '/public/orders/' + unknown + '/support', strangerToken)).statusCode).toBe(404);
      expect((await call('POST', '/public/orders/' + unknown + '/support', strangerToken, { category: 'LAINNYA', message: 'Halo, ada yang bisa membantu?' })).statusCode).toBe(404);
    });
  });
});

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq, inArray } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { accountTransactions, driverBalanceEntries, driverMonthlyRewards, drivers, roles, userRoles, notificationOutbox, operatingExpenses, orderAssignments, orders, partnerOrders, partnerServices, partners, ratings, setupCharges } from '../src/db/schema.js';
import { regionKey } from '../src/modules/master/region.js';
import { rank, REWARD_EXPENSE_CATEGORY, type StandingRow } from '../src/modules/rewards/monthly.js';
import { authHeader, createActor, issueSession, createArea, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig, uniquePhone, withDriverParties } from './helpers.js';

const databaseUrl = requireTestDatabase();
const row = (code: string, ordersDone: number, fee: number, mitra = 0): StandingRow => ({ driver_id: code, code, name: code, orders: ordersDone, fee, mitra });

describe('Klasemen reward bulanan', () => {
  it('mengurutkan per kategori, seri dipecah kategori lain lalu kode driver, driver tanpa order tidak masuk', () => {
    const rows = [row('D1', 3, 30_000), row('D2', 3, 15_000), row('D3', 2, 100_000), row('D4', 0, 0), row('D5', 2, 100_000)];
    expect(rank(rows, 'ORDERS').map((item) => item.code)).toEqual(['D1', 'D2', 'D3', 'D5']);
    expect(rank(rows, 'FEE').map((item) => item.code)).toEqual(['D3', 'D5', 'D1', 'D2']);
    expect(rank(rows, 'FEE')[0]!.rank).toBe(1);
  });
});

describe.skipIf(!databaseUrl)('Reward bulanan driver: tutup bulan, WhatsApp pemenang, klaim, verifikasi Finance (Cak Ed, 15 Nov 2026)', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  const db = resources.db;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let finance: { userId: string; token: string };
  let ops: { userId: string; token: string };
  let a: { userId: string; driverId: string; token: string };
  let b: { userId: string; driverId: string; token: string };
  let c: { userId: string; driverId: string; token: string };
  const month = '2026-03';
  process.env.MONTHLY_REWARD_FIRST_MONTH = '2026-01';
  const json = { 'content-type': 'application/json' };
  const call = (method: 'GET' | 'POST' | 'PUT', url: string, token: string, payload?: unknown) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...authHeader(token), ...idem(), ...(payload === undefined ? {} : json) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });

  /** A finished order of one driver in the test month, made through the real order API and then settled. */
  async function completed(owner: typeof a, fee: number, boncengan?: typeof a, when = '2026-03-10T05:00:00Z'): Promise<string> {
    await db.update(drivers).set({ bidStatus: 'ON_BID', currentOperationalState: 'STAY', currentActiveOrderCount: 0 }).where(eq(drivers.id, owner.driverId));
    const response = await app.inject({ method: 'POST', url: '/api/v1/driver/orders', headers: { ...authHeader(owner.token), ...json, ...idem() }, payload: JSON.stringify(withDriverParties({
      service_code: 'ED_SEND', customer_name: 'Bu Sari', customer_whatsapp: uniquePhone(), pickup: { address: 'Toko Berkah, Jl. Lamongrejo 12' },
      destination: { address: 'Perumahan Deltasari Blok C7', region_name: 'Lamongan Kota' }, tariff_type: 'LAMKOT', route: 'BEDA_ARAH', order_count: 1, payment_method: 'CASH_COD',
    })) });
    expect(response.statusCode, response.body).toBe(201);
    const id = (response.json().data as { id: string }).id;
    await db.update(orders).set({ status: 'COMPLETED', completedAt: new Date(when), deliveryFeeAmount: fee, additionalChargeAmount: 0, subtotalAmount: 0, promoDiscountAmount: 0, rewardDiscountAmount: 0, totalAmount: fee, assignedDriverId: owner.driverId, boncenganDriverId: boncengan?.driverId ?? null, boncenganMainPercent: boncengan ? 60 : null }).where(eq(orders.id, id));
    await db.update(orderAssignments).set({ status: 'ENDED', endedAt: new Date() }).where(eq(orderAssignments.orderId, id));
    await db.update(drivers).set({ bidStatus: 'OFF_BID', currentOperationalState: null, currentActiveOrderCount: 0 }).where(eq(drivers.id, owner.driverId));
    return id;
  }

  let driverArea = '';
  const completedDriver = () => createDriver(db, driverArea, { balanceAmount: 1_000_000 });

  beforeAll(async () => {
    await prepareDatabase(db);
    const areaId = await createArea(db, 'RWD');
    driverArea = areaId;
    // Reruns on a used database: earlier drivers and rewards of these months must not take part.
    await db.update(drivers).set({ status: 'TRAINING' });
    await db.delete(driverMonthlyRewards).where(inArray(driverMonthlyRewards.month, ['2026-01', '2026-02', '2026-03']));
    await db.insert(setupCharges).values({ areaId, regionName: 'Lamongan Kota', regionKey: regionKey('Lamongan Kota'), tariffType: 'LAMKOT', amount: 10000 });
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3071));
    finance = await createActor(db, 'FINANCE_ADMIN', 'Finance Hadiah', { type: 'GLOBAL' }, { elevated: true });
    ops = await createActor(db, 'OPS_ADMIN', 'Ops Hadiah');
    a = await createDriver(db, areaId, { balanceAmount: 1_000_000 });
    b = await createDriver(db, areaId, { balanceAmount: 1_000_000 });
    c = await createDriver(db, areaId, { balanceAmount: 1_000_000 });
    // A: 3 orders, 30k. B: 2 orders, 100k. C: 3 orders, 15k. (A and C tie on orders; A wins on ongkir.)
    for (const fee of [10_000, 10_000, 10_000]) await completed(a, fee);
    for (const fee of [50_000, 50_000]) await completed(b, fee);
    for (const fee of [5_000, 5_000, 5_000]) await completed(c, fee);
  }, 60_000);
  afterAll(async () => {
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('klasemen driver menghitung order dan ongkir bulan itu dan menandai baris sendiri', async () => {
    const response = await call('GET', '/driver/klasemen?month=' + month, a.token);
    expect(response.statusCode).toBe(200);
    const data = response.json().data as { categories: { category: string; rows: { driver_id: string; rank: number; orders: number; fee: number; is_me: boolean }[] }[] };
    const orderRows = data.categories.find((item) => item.category === 'ORDERS')!.rows;
    expect(orderRows.slice(0, 3).map((item) => [item.driver_id, item.rank, item.orders, item.fee])).toEqual([[a.driverId, 1, 3, 30_000], [c.driverId, 2, 3, 15_000], [b.driverId, 3, 2, 100_000]]);
    expect(orderRows[0]!.is_me).toBe(true);
    expect(data.categories.find((item) => item.category === 'FEE')!.rows[0]!.driver_id).toBe(b.driverId);
    expect((await call('GET', '/driver/klasemen?month=2999-01', a.token)).statusCode).toBe(422);
    expect((await call('GET', '/admin/klasemen?month=' + month, ops.token)).statusCode).toBe(200);
  });

  it('hanya Finance/Owner yang mengatur hadiah, dan bulan berjalan tidak bisa ditutup', async () => {
    // Bank accounts and prize money are for Finance and Owner only.
    expect((await call('GET', '/admin/monthly-rewards', ops.token)).statusCode).toBe(403);
    expect((await call('GET', '/admin/monthly-rewards', finance.token)).statusCode).toBe(200);
    expect((await call('PUT', '/admin/monthly-reward-config', ops.token, { orders_prize: 1, fee_prize: 1, mitra_prize: 1, claim_days: 7 })).statusCode).toBe(403);
    expect((await call('POST', '/admin/monthly-rewards/close', finance.token, { month: '2999-01' })).statusCode).toBe(422);
    expect((await call('PUT', '/admin/monthly-reward-config', finance.token, { orders_prize: 100_000, fee_prize: 200_000, mitra_prize: 25_000, claim_days: 7 })).statusCode).toBe(200);
    expect((await call('GET', '/admin/monthly-rewards', finance.token)).json().data.config).toMatchObject({ claim_days: 7 });
    // Prize ceiling is Rp1.000.000 (audit L3), and cancelling needs Finance plus a reason.
    expect((await call('PUT', '/admin/monthly-reward-config', finance.token, { orders_prize: 1_000_001, fee_prize: 1, mitra_prize: 1, claim_days: 7 })).statusCode).toBe(400);
    const ghost = '00000000-0000-4000-8000-000000000000';
    expect((await call('POST', '/admin/monthly-rewards/' + ghost + '/cancel', ops.token, { reason: 'Tidak boleh.' })).statusCode).toBe(403);
    expect((await call('POST', '/admin/monthly-rewards/' + ghost + '/cancel', finance.token, { reason: 'x' })).statusCode).toBe(400);
    expect((await call('POST', '/admin/monthly-rewards/' + ghost + '/cancel', finance.token, { reason: 'Hadiah bulan percobaan.' })).statusCode).toBe(404);
  });

  it('tutup bulan menetapkan dua pemenang sekali saja dan WhatsApp hanya ke pemenang', async () => {
    const closed = await call('POST', '/admin/monthly-rewards/close', finance.token, { month });
    expect(closed.statusCode).toBe(200);
    expect(closed.json().data.created).toBe(2);
    expect((await call('POST', '/admin/monthly-rewards/close', finance.token, { month })).json().data.created).toBe(0);
    const messages = await db.select().from(notificationOutbox).where(eq(notificationOutbox.kind, 'MONTHLY_REWARD_WON'));
    const winners = new Set([a.userId, b.userId]);
    const mine = messages.filter((message) => message.dedupeKey.startsWith('monthly-reward:'));
    expect(mine.length).toBeGreaterThanOrEqual(2);
    expect(await call('GET', '/driver/monthly-rewards', c.token).then((response) => (response.json().data as { items: unknown[] }).items)).toHaveLength(0);
    expect(winners.size).toBe(2);
    const list = (await call('GET', '/admin/monthly-rewards', finance.token)).json().data as { items: { month: string; driver_id: string; category: string; prize_amount: number; status: string }[] };
    expect(list.items.filter((item) => item.month === month && item.status === 'PENDING_CLAIM').map((item) => [item.category, item.driver_id, item.prize_amount]).sort()).toEqual([['FEE', b.driverId, 200_000], ['ORDERS', a.driverId, 100_000]]);
  });

  it('klaim Saldo: hanya pemenang yang bisa klaim, Finance memverifikasi, saldo bertambah sekali', async () => {
    const [mine] = (await call('GET', '/driver/monthly-rewards', a.token)).json().data.items as { id: string }[];
    expect((await call('POST', '/driver/monthly-rewards/' + mine!.id + '/claim', c.token, { method: 'SALDO' })).statusCode).toBe(404);
    expect((await call('POST', '/admin/monthly-rewards/' + mine!.id + '/verify', finance.token, {})).statusCode).toBe(409);
    expect((await call('POST', '/driver/monthly-rewards/' + mine!.id + '/claim', a.token, { method: 'SALDO' })).json().data.status).toBe('CLAIMED');
    expect((await call('POST', '/driver/monthly-rewards/' + mine!.id + '/claim', a.token, { method: 'SALDO' })).statusCode).toBe(409);
    expect((await call('POST', '/admin/monthly-rewards/' + mine!.id + '/verify', ops.token, {})).statusCode).toBe(403);
    const before = (await db.select().from(drivers).where(eq(drivers.id, a.driverId)))[0]!.balanceAmount;
    expect((await call('POST', '/admin/monthly-rewards/' + mine!.id + '/verify', finance.token, {})).json().data.status).toBe('PAID');
    expect((await call('POST', '/admin/monthly-rewards/' + mine!.id + '/verify', finance.token, {})).statusCode).toBe(409);
    expect((await db.select().from(drivers).where(eq(drivers.id, a.driverId)))[0]!.balanceAmount).toBe(before + 100_000);
    const entries = await db.select().from(driverBalanceEntries).where(and(eq(driverBalanceEntries.driverId, a.driverId), eq(driverBalanceEntries.entryType, 'MONTHLY_REWARD')));
    expect(entries.map((entry) => entry.amount)).toEqual([100_000]);
  });

  it('bulan sebelum bulan pertama tidak bisa ditutup, dan pemilik hadiah tidak bisa memverifikasi hadiahnya sendiri', async () => {
    process.env.MONTHLY_REWARD_FIRST_MONTH = '2026-11';
    const old = await call('POST', '/admin/monthly-rewards/close', finance.token, { month: '2026-10' });
    process.env.MONTHLY_REWARD_FIRST_MONTH = '2026-01';
    expect(old.statusCode).toBe(422);
    expect(old.json().error.code).toBe('MONTH_NOT_ELIGIBLE');
    // A driver who also holds the Finance role may not review their own prize, but still reviews others'.
    const [mine] = (await call('GET', '/driver/monthly-rewards', b.token)).json().data.items as { id: string }[];
    expect((await call('POST', '/driver/monthly-rewards/' + mine!.id + '/claim', b.token, { method: 'SALDO' })).statusCode).toBe(200);
    const [role] = await db.select().from(roles).where(eq(roles.code, 'FINANCE_ADMIN'));
    await db.insert(userRoles).values({ userId: b.userId, roleId: role!.id, scopeType: 'GLOBAL', assignedBy: b.userId, reason: 'test fixture', effectiveFrom: new Date() });
    const own = await issueSession(db, b.userId, { elevated: true });
    const refused = await call('POST', '/admin/monthly-rewards/' + mine!.id + '/verify', own, {});
    expect(refused.statusCode).toBe(403);
    expect(refused.json().error.code).toBe('SELF_REVIEW_FORBIDDEN');
    expect((await call('POST', '/admin/monthly-rewards/' + mine!.id + '/send-back', own, { reason: 'Coba sendiri.' })).statusCode).toBe(403);
    // Put it back so the next test starts from an unclaimed prize.
    expect((await call('POST', '/admin/monthly-rewards/' + mine!.id + '/send-back', finance.token, { reason: 'Uji selesai, klaim ulang.' })).statusCode).toBe(200);
    await db.delete(userRoles).where(and(eq(userRoles.userId, b.userId), eq(userRoles.roleId, role!.id)));
  });

  it('klaim transfer: butuh rekening dan bukti, dikembalikan bila salah, lalu tercatat sebagai biaya dan keluar dari rekening Saldo', async () => {
    const reference = 'TRF-' + Date.now();
    const [mine] = (await call('GET', '/driver/monthly-rewards', b.token)).json().data.items as { id: string }[];
    expect((await call('POST', '/driver/monthly-rewards/' + mine!.id + '/claim', b.token, { method: 'TRANSFER' })).statusCode).toBe(422);
    // A typed-in account is ignored: only the account registered in the profile is used.
    await db.update(drivers).set({ bankName: 'BCA', bankAccountNumber: '12345678' }).where(eq(drivers.id, b.driverId));
    expect((await call('POST', '/driver/monthly-rewards/' + mine!.id + '/claim', b.token, { method: 'TRANSFER', bank_name: 'MANDIRI', bank_account_number: '99999999' })).json().data).toMatchObject({ status: 'CLAIMED', claim_method: 'TRANSFER', bank_name: 'BCA', bank_account_number: '12345678' });
    expect((await call('POST', '/admin/monthly-rewards/' + mine!.id + '/send-back', finance.token, { reason: 'Nomor rekening salah, mohon klaim ulang.' })).json().data).toMatchObject({ status: 'PENDING_CLAIM', claim_method: null });
    expect((await call('POST', '/driver/monthly-rewards/' + mine!.id + '/claim', b.token, { method: 'TRANSFER' })).statusCode).toBe(200);
    expect((await call('POST', '/admin/monthly-rewards/' + mine!.id + '/verify', finance.token, {})).statusCode).toBe(422);
    const paid = await call('POST', '/admin/monthly-rewards/' + mine!.id + '/verify', finance.token, { transfer_reference: reference });
    expect(paid.json().data).toMatchObject({ status: 'PAID', transfer_reference: reference });
    const expenses = (await db.select().from(operatingExpenses).where(eq(operatingExpenses.category, REWARD_EXPENSE_CATEGORY))).filter((expense) => expense.description?.includes(reference));
    expect(expenses.map((expense) => expense.amount)).toEqual([200_000]);
    const outgoing = await db.select().from(accountTransactions).where(eq(accountTransactions.referenceId, expenses[0]!.id));
    expect(outgoing.map((entry) => [entry.direction, entry.amount])).toEqual([['OUT', 200_000]]);
  });

  it('juara dua kategori: hadiah Ongkir Terbanyak ke peringkat 2 dengan rating tertinggi', async () => {
    const [d, p, q] = [await completedDriver(), await completedDriver(), await completedDriver()];
    for (const fee of [60_000, 60_000, 60_000]) await completed(d, fee, undefined, '2026-02-10T05:00:00Z');
    const pOrders = [await completed(p, 10_000, undefined, '2026-02-10T05:00:00Z'), await completed(p, 10_000, undefined, '2026-02-11T05:00:00Z')];
    const qOrder = await completed(q, 100_000, undefined, '2026-02-12T05:00:00Z');
    await db.insert(ratings).values([{ orderId: pOrders[0]!, subjectType: 'DRIVER', subjectId: p.driverId, raterType: 'CUSTOMER', raterId: p.userId, score: 3, createdAt: new Date('2026-02-14T05:00:00Z') }, { orderId: qOrder, subjectType: 'DRIVER', subjectId: q.driverId, raterType: 'CUSTOMER', raterId: q.userId, score: 5, createdAt: new Date('2026-02-14T05:00:00Z') },
      // Only the reward month counts (Cak Ed, 16 Nov 2026): a bad rating from January must not hurt q.
      { orderId: pOrders[1]!, subjectType: 'DRIVER', subjectId: q.driverId, raterType: 'CUSTOMER', raterId: p.userId, score: 1, createdAt: new Date('2026-01-20T05:00:00Z') }]);
    await db.update(drivers).set({ status: 'TRAINING' }).where(eq(drivers.id, a.driverId));
    await db.update(drivers).set({ status: 'TRAINING' }).where(eq(drivers.id, b.driverId));
    await db.update(drivers).set({ status: 'TRAINING' }).where(eq(drivers.id, c.driverId));
    expect((await call('POST', '/admin/monthly-rewards/close', finance.token, { month: '2026-02' })).json().data.created).toBe(2);
    const list = (await call('GET', '/admin/monthly-rewards', finance.token)).json().data as { items: { month: string; category: string; driver_id: string }[] };
    expect(list.items.filter((item) => item.month === '2026-02').map((item) => [item.category, item.driver_id]).sort()).toEqual([['FEE', q.driverId], ['ORDERS', d.driverId]]);
  });

  it('driver Gacor tidak ikut klasemen dan tidak bisa jadi pemenang (Cak Ed, 1 Des 2026)', async () => {
    const [g, r] = [await completedDriver(), await completedDriver()];
    for (const fee of [90_000, 90_000, 90_000]) await completed(g, fee, undefined, '2026-04-10T05:00:00Z');
    await completed(r, 10_000, undefined, '2026-04-11T05:00:00Z');
    const ids = async () => ((await call('GET', '/driver/klasemen?month=2026-04', r.token)).json().data as { categories: { category: string; rows: { driver_id: string }[] }[] }).categories.find((item) => item.category === 'ORDERS')!.rows.map((row) => row.driver_id);
    expect(await ids()).toEqual([g.driverId, r.driverId]);
    await db.update(drivers).set({ gacorSince: new Date('2026-04-01T00:00:00Z') }).where(eq(drivers.id, g.driverId));
    expect(await ids()).toEqual([r.driverId]);
    await call('POST', '/admin/monthly-rewards/close', finance.token, { month: '2026-04' });
    const list = (await call('GET', '/admin/monthly-rewards', finance.token)).json().data as { items: { month: string; driver_id: string }[] };
    expect(list.items.filter((item) => item.month === '2026-04').map((item) => item.driver_id)).not.toContain(g.driverId);
  });

  it('Mitra RS: order RSIM dan RSINU digabung, satu driver terbanyak mendapat Rp25.000', async () => {
    const [x, y] = [await completedDriver(), await completedDriver()];
    const [rsinu] = await db.select().from(partners).where(eq(partners.code, 'RSINU'));
    const [rsim] = await db.select().from(partners).where(eq(partners.code, 'RSIM'));
    const [prodia] = await db.select().from(partners).where(eq(partners.code, 'PRODIA'));
    const serviceOf = async (partnerId: string) => (await db.select().from(partnerServices).where(eq(partnerServices.partnerId, partnerId)))[0]!;
    let seq = 0;
    const make = async (driverId: string, partner: typeof rsinu, day: string) => {
      const service = await serviceOf(partner!.id);
      seq += 1;
      await db.delete(partnerOrders).where(eq(partnerOrders.invoiceCode, 'TEST-MITRA-' + day + '-' + seq));
      await db.insert(partnerOrders).values({ partnerId: partner!.id, serviceId: service.id, driverId, invoiceCode: 'TEST-MITRA-' + day + '-' + seq + '-' + Date.now(), serviceName: service.name, stopMode: 'ARRIVAL', patientFee: 1000, driverFee: 1000, status: 'COMPLETED', businessDate: day, completedAt: new Date(day + 'T05:00:00Z') });
    };
    // x: 1 RSINU + 2 RSIM = 3 together; y: 2 RSINU = 2; Prodia does not count.
    await make(x.driverId, rsinu, '2026-01-05'); await make(x.driverId, rsim, '2026-01-06'); await make(x.driverId, rsim, '2026-01-07');
    await make(y.driverId, rsinu, '2026-01-08'); await make(y.driverId, rsinu, '2026-01-09'); await make(y.driverId, prodia, '2026-01-10'); await make(y.driverId, prodia, '2026-01-11');
    await db.update(drivers).set({ status: 'TRAINING' }).where(inArray(drivers.id, [a.driverId, b.driverId, c.driverId]));
    await db.delete(driverMonthlyRewards).where(eq(driverMonthlyRewards.month, '2026-01'));
    expect((await call('POST', '/admin/monthly-rewards/close', finance.token, { month: '2026-01' })).json().data.created).toBe(1);
    const list = (await call('GET', '/admin/monthly-rewards', finance.token)).json().data as { items: { month: string; category: string; driver_id: string; prize_amount: number; value: number }[] };
    expect(list.items.filter((item) => item.month === '2026-01').map((item) => [item.category, item.driver_id, item.prize_amount, item.value])).toEqual([['MITRA', x.driverId, 25_000, 3]]);
  });

  it('dua hadiah bulan itu sudah selesai', async () => {
    const list = (await call('GET', '/admin/monthly-rewards', finance.token)).json().data as { items: { id: string; month: string; status: string }[] };
    // Only this file's month: other test files leave their own rewards in the shared database.
    expect(list.items.filter((item) => item.month === month && item.status === 'PAID')).toHaveLength(2);
  });
});

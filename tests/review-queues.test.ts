import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { driverMonthlyRewards, driverRefundRequests, merchantCategories, setupCharges, voucherBatches } from '../src/db/schema.js';
import { regionKey } from '../src/modules/master/region.js';
import { registerClient } from '../src/modules/realtime/hub.js';
import { businessDate } from '../src/shared/time.js';
import { authHeader, createActor, createArea, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig, tinyJpeg, tinyPng, uniqueNik, uniquePhone } from './helpers.js';

const databaseUrl = requireTestDatabase();

type Staff = { userId: string; token: string };
type FeedItem = { id: string; kind: string; body: string; path: string; unread: boolean };

/** What waits for the Owner, Admin OPS, HRD and Finance: the counts, the bell, and the signal that makes both move at once. */
describe.skipIf(!databaseUrl)('Queues that wait for staff (Cak Ed, 22 Des 2026)', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-review-queues-'));
  const resources = createDatabase(databaseUrl!);
  const suffix = randomUUID().slice(0, 6);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let areaId = '';
  let owner: Staff; let ops: Staff; let hrd: Staff; let finance: Staff; let merchant: Staff;
  let driver: { userId: string; driverId: string; token: string };
  let ip = 0;
  let heard: string[] = [];
  let stopListening = () => {};

  const send = (method: 'GET' | 'POST' | 'PUT', url: string, token: string | null, payload?: unknown) => app.inject({
    method, url: '/api/v1' + url, remoteAddress: '10.90.' + Math.floor(++ip / 250) + '.' + (ip % 250),
    headers: { ...(token ? authHeader(token) : {}), ...(method === 'GET' ? {} : idem()), ...(payload === undefined ? {} : { 'content-type': 'application/json' }) },
    ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }),
  });
  /** Sends the command, expects it to succeed, and says whether the connected staff screens were told that a queue moved. */
  const told = async (method: 'POST' | 'PUT', url: string, token: string | null, payload?: unknown) => {
    heard = [];
    const response = await send(method, url, token, payload);
    expect(response.statusCode, method + ' ' + url + ' ' + response.body).toBeLessThan(300);
    return { signalled: heard.includes('review'), data: response.json().data as Record<string, string> };
  };
  const queues = async (staff: Staff) => (await send('GET', '/admin/queues', staff.token)).json().data as Record<string, number>;
  const bell = async (staff: Staff) => (await send('GET', '/admin/feed', staff.token)).json().data.items as FeedItem[];

  const driverApplication = () => ({
    whatsapp_number: uniquePhone(), full_name: 'Pelamar ' + suffix, email: 'pelamar-' + randomUUID() + '@example.com', nik: uniqueNik(), gender: 'L', birth_date: '1995-04-12',
    address_text: 'Jl. Merdeka No. 10, Lamongan', region_name: 'Lamongan Kota', vehicle_brand_model: 'Honda Vario 125', plate_number: 'S 1234 AB', vehicle_year: 2021,
    sim_expires_on: '2031-01-01', stnk_expires_on: '2030-06-30', selfie_photo: tinyJpeg(1), sim_photo: tinyJpeg(2), stnk_photo: tinyJpeg(3), vehicle_photo: tinyPng(), ktp_photo: tinyJpeg(4), platform_experience: 'NO', consent: true,
  });
  const staffApplication = () => ({
    role_code: 'OPS_ADMIN', display_name: 'Calon Staf ' + suffix, nickname: 'Calon', whatsapp_number: uniquePhone(), email: 'staf-' + randomUUID() + '@example.com', consent: true,
    address_text: 'Jl. Sunan Giri No. 3, Lamongan', birth_place: 'Lamongan', birth_date: '1995-05-17', nik: uniqueNik(), sim_photo: tinyJpeg(5), sim_expires_on: '2030-01-31',
  });
  /** Each caller takes its own dates, so an izin left open by one test never overlaps the next. */
  const izin = (inDays: number, over: Record<string, unknown> = {}) => ({ reason: 'SAKIT', start_date: businessDate(new Date(Date.now() + inDays * 86_400_000)), days: 2, note: 'Demam tinggi', photos: [tinyJpeg(6)], ...over });
  const pendingBatch = async () => (await resources.db.insert(voucherBatches).values({ name: 'Voucher Uji ' + suffix, kind: 'PERSONAL', amount: 5_000, validityDays: 30, quota: 200, status: 'PENDING_APPROVAL', totalCapAmount: 1_000_000, createdBy: finance.userId }).returning())[0]!;
  const wonReward = async (status: 'PENDING_CLAIM' | 'CLAIMED', month: string) => (await resources.db.insert(driverMonthlyRewards).values({
    month, category: 'ORDERS', driverId: driver.driverId, value: 40, prizeAmount: 50_000, status, claimExpiresAt: new Date(Date.now() + 5 * 86_400_000), ...(status === 'CLAIMED' ? { claimMethod: 'SALDO', claimedAt: new Date() } : {}),
  }).returning())[0]!;
  const waitingRefund = async () => (await resources.db.insert(driverRefundRequests).values({ requestNumber: 'RFN-UJI-' + randomUUID().slice(0, 8), driverId: driver.driverId, amount: 25_000, reason: 'Resign' }).returning())[0]!;

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    areaId = await createArea(resources.db, 'RQ');
    await resources.db.insert(setupCharges).values({ areaId, regionName: 'Lamongan Kota', regionKey: regionKey('Lamongan Kota'), tariffType: 'LAMKOT', amount: 10_000 });
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3318));
    const staff = (role: string, label: string) => createActor(resources.db, role, label + ' ' + suffix, { type: 'GLOBAL' }, { elevated: true });
    owner = await staff('OWNER', 'Owner Antrean'); ops = await staff('OPS_ADMIN', 'Ops Antrean'); hrd = await staff('HRD', 'HRD Antrean'); finance = await staff('FINANCE_ADMIN', 'Finance Antrean');
    merchant = await staff('MERCHANT', 'Merchant Antrean');
    driver = await createDriver(resources.db, areaId, { dataCollector: true, collectorFeeAmount: 2_000 });
    stopListening = registerClient({ keys: new Set(['staff']), send: (topic) => { heard.push(topic); }, close: () => {} }, null);
  });
  afterAll(async () => {
    stopListening();
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });
  beforeEach(() => { heard = []; });

  describe('every submission and every decision tells the open staff screens at once', () => {
    it('driver application, its interview, and the refusal', async () => {
      const sent = await told('POST', '/public/driver-applications', null, driverApplication());
      expect(sent.signalled).toBe(true);
      const path = '/admin/driver-applications/' + sent.data.id;
      expect((await told('POST', path + '/interview', hrd.token, { scheduled_at: new Date(Date.now() + 2 * 86_400_000).toISOString(), location: 'Kantor Cak Ed Delivery' })).signalled).toBe(true);
      expect((await told('POST', path + '/reject', hrd.token, { note: 'Berkas belum lengkap' })).signalled).toBe(true);
    });

    it('driver data change', async () => {
      const sent = await told('POST', '/driver/profile-changes', driver.token, { email: 'baru-' + suffix + '@example.com' });
      expect(sent.signalled).toBe(true);
      expect((await told('POST', '/admin/driver-changes/' + sent.data.id + '/review', ops.token, { decision: 'APPROVE' })).signalled).toBe(true);
    });

    it('izin driver', async () => {
      const sent = await told('POST', '/driver/leaves', driver.token, izin(1));
      expect(sent.signalled).toBe(true);
      expect((await told('POST', '/admin/driver-leaves/' + sent.data.id + '/review', hrd.token, { decision: 'REJECT', note: 'Bukti kurang jelas' })).signalled).toBe(true);
    });

    it('staff application', async () => {
      const { token } = (await send('GET', '/owner/staff-invite', owner.token)).json().data as { token: string };
      const body = staffApplication();
      expect((await told('POST', '/public/staff-invites/' + token + '/applications', null, body)).signalled).toBe(true);
      const row = ((await send('GET', '/owner/staff-applications', owner.token)).json().data as { id: string; email: string }[]).find((item) => item.email === body.email)!;
      expect((await told('POST', '/owner/staff-applications/' + row.id + '/reject', owner.token, { note: 'Belum sesuai' })).signalled).toBe(true);
    });

    it('merchant application', async () => {
      const [category] = await resources.db.select({ id: merchantCategories.id }).from(merchantCategories).where(eq(merchantCategories.merchantType, 'FOOD')).limit(1);
      const sent = await told('POST', '/public/merchant-applications', null, {
        owner_name: 'Ibu Sari', whatsapp_number: uniquePhone(), email: 'sari-' + randomUUID() + '@example.com', outlet_name: 'Warung Antrean ' + suffix, merchant_type: 'FOOD', address_text: 'Jl. Pahlawan No. 5, Lamongan',
        region_name: 'Lamongan Kota', consent: true, no_markup_pledge: true, category_id: category!.id, logo: tinyJpeg(41), front_photo: tinyJpeg(42),
      });
      expect(sent.signalled).toBe(true);
      expect((await told('POST', '/admin/merchant-applications/' + sent.data.id + '/reject', ops.token, { note: 'Alamat belum jelas' })).signalled).toBe(true);
    });

    it('outlet collected by a driver', async () => {
      const sent = await told('POST', '/driver/collector/outlets', driver.token, {
        name: 'Outlet Antrean ' + suffix, service_family: 'FOOD', address: 'Jl. Sunan Giri 5, Lamongan', region_name: 'Lamongan Kota', latitude: -7.12, longitude: 112.41, open_time: '08:00', close_time: '22:00', front_photo: tinyJpeg(7),
      });
      expect(sent.signalled).toBe(true);
      expect((await told('POST', '/admin/outlet-submissions/' + sent.data.id + '/review', ops.token, { decision: 'REJECT', note: 'Foto buram' })).signalled).toBe(true);
    });

    it('voucher batch and monthly reward claim', async () => {
      expect((await told('POST', '/admin/vouchers/batches', finance.token, { kind: 'PERSONAL', name: 'Batch Antrean ' + suffix, amount: 5_000, validity_days: 30, quota: 1 })).signalled).toBe(true);
      expect((await told('POST', '/admin/vouchers/batches/' + (await pendingBatch()).id + '/decision', owner.token, { decision: 'REJECT', note: 'Terlalu besar' })).signalled).toBe(true);
      const reward = await wonReward('PENDING_CLAIM', '2025-01');
      expect((await told('POST', '/driver/monthly-rewards/' + reward.id + '/claim', driver.token, { method: 'SALDO' })).signalled).toBe(true);
      expect((await told('POST', '/admin/monthly-rewards/' + reward.id + '/verify', finance.token, {})).signalled).toBe(true);
    });

    it('stays silent for a refused command and for a change that is no queue', async () => {
      expect((await send('POST', '/driver/leaves', driver.token, izin(16, { photos: [] }))).statusCode).toBe(400);
      expect((await send('POST', '/admin/driver-leaves/' + randomUUID() + '/review', hrd.token, { decision: 'APPROVE' })).statusCode).toBe(404);
      expect(heard).not.toContain('review');
      expect((await told('PUT', '/admin/drivers/' + driver.driverId + '/collector', ops.token, { enabled: true, fee_amount: 2_500 })).signalled).toBe(false);
    });
  });

  it('counts for each role only what that role may decide, and drops right after the decision', async () => {
    const before = { owner: await queues(owner), ops: await queues(ops), hrd: await queues(hrd), finance: await queues(finance) };
    expect(Object.keys(before.finance).sort()).toEqual(['claims', 'deposits', 'driver_leaves', 'refunds', 'reward_claims']);
    expect(Object.keys(before.ops).sort()).toEqual(['banner_submissions', 'driver_applications', 'driver_changes', 'interviews_today', 'merchant_applications', 'outlet_submissions']);
    expect(Object.keys(before.hrd).sort()).toEqual([...Object.keys(before.ops), 'driver_leaves', 'staff_applications'].sort());
    expect(Object.keys(before.owner).sort()).toEqual([...new Set([...Object.keys(before.hrd), ...Object.keys(before.finance), 'voucher_approvals'])].sort());

    const filed = await told('POST', '/driver/leaves', driver.token, izin(6));
    const refund = await waitingRefund();
    const batch = await pendingBatch();
    const reward = await wonReward('CLAIMED', '2025-02');
    for (const [who, staff] of [['owner', owner], ['hrd', hrd], ['finance', finance]] as const) expect((await queues(staff)).driver_leaves, who).toBe(before[who].driver_leaves! + 1);
    expect(await queues(finance)).toMatchObject({ refunds: before.finance.refunds! + 1, reward_claims: before.finance.reward_claims! + 1 });
    expect(await queues(owner)).toMatchObject({ refunds: before.owner.refunds! + 1, reward_claims: before.owner.reward_claims! + 1, voucher_approvals: before.owner.voucher_approvals! + 1 });

    await told('POST', '/admin/driver-leaves/' + filed.data.id + '/review', finance.token, { decision: 'REJECT', note: 'Bukti kurang jelas' });
    await resources.db.update(driverRefundRequests).set({ status: 'CANCELLED' }).where(eq(driverRefundRequests.id, refund.id));
    await told('POST', '/admin/vouchers/batches/' + batch.id + '/decision', owner.token, { decision: 'REJECT', note: 'Terlalu besar' });
    await told('POST', '/admin/monthly-rewards/' + reward.id + '/verify', finance.token, {});
    expect(await queues(owner)).toEqual(before.owner);
    expect(await queues(finance)).toEqual(before.finance);
    // The Dashboard reads the same numbers, so a card there can never disagree with the menu.
    expect((await send('GET', '/admin/dashboard?days=1', owner.token)).json().data.queues).toMatchObject(before.owner);
  });

  it('keeps the counts away from accounts that review nothing', async () => {
    expect((await send('GET', '/admin/queues', null)).statusCode).toBe(401);
    expect((await send('GET', '/admin/queues', driver.token)).statusCode).toBe(403);
    expect((await send('GET', '/admin/queues', merchant.token)).statusCode).toBe(403);
  });

  it('puts every waiting item in the bell of the people who decide it, with a link that opens it', async () => {
    const leave = await told('POST', '/driver/leaves', driver.token, izin(11));
    const refund = await waitingRefund();
    const batch = await pendingBatch();
    const reward = await wonReward('CLAIMED', '2025-03');
    const { token } = (await send('GET', '/owner/staff-invite', owner.token)).json().data as { token: string };
    const applicant = await told('POST', '/public/driver-applications', null, driverApplication());
    const body = staffApplication();
    await told('POST', '/public/staff-invites/' + token + '/applications', null, body);
    const candidate = ((await send('GET', '/owner/staff-applications', owner.token)).json().data as { id: string; email: string }[]).find((item) => item.email === body.email)!;
    const outlet = await told('POST', '/driver/collector/outlets', driver.token, {
      name: 'Outlet Lonceng ' + suffix, service_family: 'FOOD', address: 'Jl. Sunan Giri 6, Lamongan', region_name: 'Lamongan Kota', latitude: -7.121, longitude: 112.411, open_time: '08:00', close_time: '22:00', front_photo: tinyJpeg(8),
    });

    const expected: Record<string, { path: string; seenBy: Staff[]; hiddenFrom: Staff[] }> = {
      ['leave:' + leave.data.id]: { path: '/driver/izin', seenBy: [owner, hrd, finance], hiddenFrom: [ops] },
      ['refund:' + refund.id]: { path: '/keuangan?tab=refunds&open=' + refund.id, seenBy: [owner, finance], hiddenFrom: [ops, hrd] },
      ['voucher:' + batch.id]: { path: '/voucher', seenBy: [owner], hiddenFrom: [ops, hrd, finance] },
      ['reward:' + reward.id]: { path: '/driver/klasemen?tab=klaim', seenBy: [owner, finance], hiddenFrom: [ops, hrd] },
      ['application:' + applicant.data.id]: { path: '/driver/verifikasi?buka=' + applicant.data.id, seenBy: [owner, ops, hrd], hiddenFrom: [finance] },
      ['staff-application:' + candidate.id]: { path: '/pendaftaran-staf', seenBy: [owner, hrd], hiddenFrom: [ops, finance] },
      ['outlet-submission:' + outlet.data.id]: { path: '/driver/collector', seenBy: [owner, ops, hrd], hiddenFrom: [finance] },
    };
    const bells = new Map<Staff, FeedItem[]>();
    for (const staff of [owner, ops, hrd, finance]) bells.set(staff, await bell(staff));
    for (const [id, rule] of Object.entries(expected)) {
      for (const staff of rule.seenBy) expect(bells.get(staff)!.find((item) => item.id === id), id).toMatchObject({ path: rule.path, unread: true });
      for (const staff of rule.hiddenFrom) expect(bells.get(staff)!.some((item) => item.id === id), id).toBe(false);
    }
    await resources.db.update(driverRefundRequests).set({ status: 'CANCELLED' }).where(eq(driverRefundRequests.id, refund.id));
    await told('POST', '/admin/driver-leaves/' + leave.data.id + '/review', hrd.token, { decision: 'REJECT', note: 'Bukti kurang jelas' });
    expect((await bell(owner)).some((item) => item.id === 'leave:' + leave.data.id || item.id === 'refund:' + refund.id)).toBe(false);
  });
});

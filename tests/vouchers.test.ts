import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { areas, orders, rewards, setupCharges, voucherBatches, vouchers } from '../src/db/schema.js';
import { regionKey } from '../src/modules/master/region.js';
import { customerRewardSummary } from '../src/modules/rewards/service.js';
import { CODE_ALPHABET, expiryOf, generateCode, normalizeCode, serviceAllowed } from '../src/modules/vouchers/codes.js';
import { authHeader, createActor, createCustomer, idem, prepareDatabase, requireTestDatabase, testConfig, uniquePhone } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe('Voucher Potongan Ongkir: aturan kode', () => {
  it('membuat kode 6 karakter tanpa huruf/angka yang mirip', () => {
    for (let index = 0; index < 200; index += 1) {
      const code = generateCode();
      expect(code).toMatch(/^[A-Z0-9]{6}$/);
      for (const char of code) expect(CODE_ALPHABET).toContain(char);
      expect(code).not.toMatch(/[01ILO]/);
    }
  });
  it('merapikan kode yang diketik pelanggan', () => { expect(normalizeCode(' 7k4-m9q ')).toBe('7K4M9Q'); });
  it('masa berlaku memakai yang lebih dulu: N hari sejak disimpan atau tanggal tetap', () => {
    const saved = new Date('2027-01-01T00:00:00Z');
    expect(expiryOf({ validityDays: 30, validUntil: null }, saved).toISOString()).toBe('2027-01-31T00:00:00.000Z');
    expect(expiryOf({ validityDays: 30, validUntil: new Date('2027-01-10T00:00:00Z') }, saved).toISOString()).toBe('2027-01-10T00:00:00.000Z');
    expect(expiryOf({ validityDays: null, validUntil: new Date('2027-03-01T00:00:00Z') }, saved).toISOString()).toBe('2027-03-01T00:00:00.000Z');
  });
  it('layanan kosong = semua layanan', () => {
    expect(serviceAllowed(null, 'ED_BIKE')).toBe(true);
    expect(serviceAllowed(['ED_FOOD'], 'ED_BIKE')).toBe(false);
    expect(serviceAllowed(['ED_FOOD', 'ED_BIKE'], 'ED_BIKE')).toBe(true);
  });
});

describe.skipIf(!databaseUrl)('Voucher Potongan Ongkir: API', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  const db = resources.db;
  const regionName = 'Wilayah Voucher ' + Date.now();
  let app: Awaited<ReturnType<typeof buildApp>>;
  let owner: { token: string }; let finance: { token: string }; let ops: { token: string };
  const json = { 'content-type': 'application/json' };
  const call = (method: 'GET' | 'POST', url: string, token: string | null, payload?: unknown) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...(token ? authHeader(token) : {}), ...idem(), ...(payload === undefined ? {} : json) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
  const personal = (over: Record<string, unknown> = {}) => ({ kind: 'PERSONAL', name: 'Kartu Uji ' + Math.random().toString(36).slice(2, 7), amount: 10000, validity_days: 30, quota: 3, ...over });
  const codesOf = async (batchId: string): Promise<string[]> => (await db.select({ code: vouchers.code }).from(vouchers).where(eq(vouchers.batchId, batchId)).orderBy(asc(vouchers.createdAt))).map((row) => row.code!);
  const bikeOrder = (token: string) => call('POST', '/customer/service-orders', token, { service_code: 'ED_BIKE', pickup: { address: 'Jl. Jemput Voucher No. 1' }, destination: { address: 'Jl. Tujuan Voucher No. 2', region_name: regionName }, payment_method: 'CASH_COD' });

  beforeAll(async () => {
    await prepareDatabase(db);
    const [area] = await db.select({ id: areas.id }).from(areas).where(and(eq(areas.status, 'ACTIVE'), isNull(areas.deletedAt))).orderBy(asc(areas.code)).limit(1);
    await db.insert(setupCharges).values({ areaId: area!.id, regionName, regionKey: regionKey(regionName), tariffType: 'LAMKOT', amount: 12000 });
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3127));
    owner = await createActor(db, 'OWNER', 'Owner Voucher');
    finance = await createActor(db, 'FINANCE_ADMIN', 'Finance Voucher');
    ops = await createActor(db, 'OPS_ADMIN', 'Ops Voucher');
  }, 60_000);
  afterAll(async () => { await app?.close(); await resources.client.end(); rmSync(storageDir, { recursive: true, force: true }); });

  it('Finance membuat batch sampai Rp500.000 langsung aktif; Ops Admin tidak bisa', async () => {
    const created = await call('POST', '/admin/vouchers/batches', finance.token, personal({ quota: 5 }));
    expect(created.statusCode, created.body).toBe(200);
    expect(created.json().data).toMatchObject({ status: 'ACTIVE', needs_owner_approval: false, total_cap_amount: 50000 });
    const codes = await codesOf(created.json().data.id);
    expect(codes).toHaveLength(5);
    expect(new Set(codes).size).toBe(5);
    expect((await call('POST', '/admin/vouchers/batches', ops.token, personal())).statusCode).toBe(403);
    expect((await call('GET', '/admin/vouchers/batches', ops.token)).statusCode).toBe(403);
    const list = (await call('GET', '/admin/vouchers/batches', finance.token)).json().data;
    expect(list.can_approve).toBe(false);
    expect(list.items.find((row: { id: string }) => row.id === created.json().data.id)).toMatchObject({ codes_issued: 5, saved: 0, used: 0 });
  });

  it('di atas Rp500.000 dari Finance menunggu Owner; kodenya belum bisa disimpan sampai disetujui', async () => {
    const created = await call('POST', '/admin/vouchers/batches', finance.token, personal({ quota: 60 }));
    expect(created.json().data).toMatchObject({ status: 'PENDING_APPROVAL', needs_owner_approval: true, total_cap_amount: 600000 });
    const batchId = created.json().data.id as string;
    const [code] = await codesOf(batchId);
    const customer = await createCustomer(db);
    expect((await call('POST', '/customer/vouchers/claim', customer.token, { code })).json().error?.code ?? '').toBe('VOUCHER_PENDING');
    expect((await call('POST', `/admin/vouchers/batches/${batchId}/decision`, finance.token, { decision: 'APPROVE' })).statusCode).toBe(403);
    expect((await call('POST', `/admin/vouchers/batches/${batchId}/decision`, owner.token, { decision: 'APPROVE' })).json().data.status).toBe('ACTIVE');
    expect((await call('POST', '/customer/vouchers/claim', customer.token, { code })).statusCode).toBe(200);
    // The Owner's own big batch needs no approval.
    expect((await call('POST', '/admin/vouchers/batches', owner.token, personal({ quota: 60 }))).json().data.status).toBe('ACTIVE');
  });

  it('kode pribadi: pratinjau tanpa data pribadi, wajib akun terdaftar, sekali pakai', async () => {
    const batchId = (await call('POST', '/admin/vouchers/batches', finance.token, personal({ recipients: [{ name: 'Rafi Rahasia', whatsapp: '' }] }))).json().data.id as string;
    const [code] = await codesOf(batchId);
    const preview = await call('GET', '/public/vouchers/' + code!.toLowerCase(), null);
    expect(preview.statusCode, preview.body).toBe(200);
    expect(preview.json().data).toMatchObject({ amount: 10000, usable: true, code });
    expect(preview.body).not.toContain('Rafi');
    expect((await call('GET', '/public/vouchers/ZZZZZZ', null)).statusCode).toBe(404);

    expect((await call('POST', '/customer/vouchers/claim', null, { code })).statusCode).toBe(401);
    const guest = (await call('POST', '/auth/guest', null, { whatsapp_number: uniquePhone(), name: 'Tamu Voucher' })).json().data.session.access_token as string;
    expect((await call('POST', '/customer/vouchers/claim', guest, { code })).json().error.code).toBe('REGISTRATION_REQUIRED');

    const first = await createCustomer(db);
    const saved = await call('POST', '/customer/vouchers/claim', first.token, { code });
    expect(saved.statusCode, saved.body).toBe(200);
    const [reward] = await db.select().from(rewards).where(eq(rewards.id, saved.json().data.id));
    expect(reward).toMatchObject({ status: 'CLAIMED', amount: 10000, customerId: first.customerId });
    expect((await call('POST', '/customer/vouchers/claim', first.token, { code })).json().error.code).toBe('VOUCHER_ALREADY_SAVED');
    const second = await createCustomer(db);
    expect((await call('POST', '/customer/vouchers/claim', second.token, { code })).json().error.code).toBe('VOUCHER_ALREADY_USED');
    const mine = (await call('GET', '/customer/vouchers', first.token)).json().data;
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ amount: 10000, state: 'READY' });
  });

  it('penerima dengan WhatsApp: hanya nomor itu yang bisa menyimpan', async () => {
    const owner2 = await createCustomer(db);
    const batchId = (await call('POST', '/admin/vouchers/batches', finance.token, personal({ recipients: [{ name: 'Siti', whatsapp: owner2.whatsappNumber.replace('+62', '0') }] }))).json().data.id as string;
    const [code] = await codesOf(batchId);
    const other = await createCustomer(db);
    expect((await call('POST', '/customer/vouchers/claim', other.token, { code })).json().error.code).toBe('VOUCHER_FOR_OTHER_NUMBER');
    expect((await call('POST', '/customer/vouchers/claim', owner2.token, { code })).statusCode).toBe(200);
  });

  it('kode promo umum: sekali per akun, kuota total, khusus pelanggan baru', async () => {
    const publicCode = 'UJI' + Math.random().toString(36).slice(2, 6).toUpperCase().replace(/[^A-Z0-9]/g, 'X');
    const created = await call('POST', '/admin/vouchers/batches', finance.token, { kind: 'PUBLIC', name: 'Promo Uji', amount: 5000, validity_days: 14, public_code: publicCode, quota: 2, audience: 'NEW_CUSTOMER' });
    expect(created.statusCode, created.body).toBe(200);
    expect((await call('POST', '/admin/vouchers/batches', finance.token, { kind: 'PUBLIC', name: 'Promo Dobel', amount: 5000, validity_days: 14, public_code: publicCode.toLowerCase(), quota: 2 })).json().error.code).toBe('VOUCHER_CODE_TAKEN');
    const a = await createCustomer(db); const b = await createCustomer(db); const c = await createCustomer(db);
    expect((await call('POST', '/customer/vouchers/claim', a.token, { code: publicCode.toLowerCase() })).statusCode).toBe(200);
    expect((await call('POST', '/customer/vouchers/claim', a.token, { code: publicCode })).json().error.code).toBe('VOUCHER_ALREADY_SAVED');
    // A customer who already ordered is not new.
    expect((await bikeOrder(b.token)).statusCode).toBe(201);
    expect((await call('POST', '/customer/vouchers/claim', b.token, { code: publicCode })).json().error.code).toBe('VOUCHER_NEW_CUSTOMER_ONLY');
    expect((await call('POST', '/customer/vouchers/claim', c.token, { code: publicCode })).statusCode).toBe(200);
    const d = await createCustomer(db);
    expect((await call('POST', '/customer/vouchers/claim', d.token, { code: publicCode })).json().error.code).toBe('VOUCHER_QUOTA_FULL');
  });

  it('dipakai otomatis di pesanan berikutnya sesuai layanan, sisa hangus, batal mengembalikan', async () => {
    const customer = await createCustomer(db);
    const foodOnly = (await call('POST', '/admin/vouchers/batches', finance.token, personal({ amount: 50000, quota: 1, service_codes: ['ED_FOOD'] }))).json().data.id as string;
    const anyService = (await call('POST', '/admin/vouchers/batches', finance.token, personal({ amount: 50000, quota: 1 }))).json().data.id as string;
    expect((await call('POST', '/customer/vouchers/claim', customer.token, { code: (await codesOf(foodOnly))[0] })).statusCode).toBe(200);

    // Ed Bike order: the Ed Food voucher does not apply.
    const first = await bikeOrder(customer.token);
    expect(first.statusCode, first.body).toBe(201);
    const [plain] = await db.select().from(orders).where(eq(orders.orderCode, first.json().data.order_code));
    expect(plain!.rewardDiscountAmount).toBe(0);

    expect((await call('POST', '/customer/vouchers/claim', customer.token, { code: (await codesOf(anyService))[0] })).statusCode).toBe(200);
    const second = await bikeOrder(customer.token);
    const [cut] = await db.select().from(orders).where(eq(orders.orderCode, second.json().data.order_code));
    // Rp50.000 voucher on a smaller ongkir: only the ongkir is cut, the rest is gone (the voucher is spent).
    expect(cut!.rewardDiscountAmount).toBeGreaterThan(0);
    expect(cut!.rewardDiscountAmount).toBeLessThan(50000);
    const mine = (await call('GET', '/customer/vouchers', customer.token)).json().data as { service_codes: string[] | null; state: string }[];
    expect(mine.find((row) => row.service_codes === null)!.state).toBe('USED');
    expect(mine.find((row) => row.service_codes?.[0] === 'ED_FOOD')!.state).toBe('READY');

    // Vouchers never show up as the loyalty reward on the invoice page.
    const summary = await customerRewardSummary(db, customer.customerId);
    expect(summary.claimed).toBeNull();
  });

  it('batch dimatikan: kode yang belum disimpan ditolak, yang sudah tersimpan tetap ada', async () => {
    const batchId = (await call('POST', '/admin/vouchers/batches', finance.token, personal({ quota: 2 }))).json().data.id as string;
    const [kept, blocked] = await codesOf(batchId);
    const customer = await createCustomer(db);
    expect((await call('POST', '/customer/vouchers/claim', customer.token, { code: kept })).statusCode).toBe(200);
    expect((await call('POST', `/admin/vouchers/batches/${batchId}/enabled`, finance.token, { enabled: false })).json().data.status).toBe('DISABLED');
    expect((await call('POST', '/customer/vouchers/claim', customer.token, { code: blocked })).json().error.code).toBe('VOUCHER_DISABLED');
    expect((await call('GET', '/customer/vouchers', customer.token)).json().data[0].state).toBe('READY');
    const [batch] = await db.select().from(voucherBatches).where(eq(voucherBatches.id, batchId));
    expect(batch!.status).toBe('DISABLED');
  });

  it('batas Rp500.000 Finance dihitung per hari, jadi tidak bisa dilewati dengan memecah batch (Cak Ed, 22 Des 2026)', async () => {
    await db.update(voucherBatches).set({ createdAt: new Date(Date.now() - 3 * 86_400_000) });
    const other = await createActor(db, 'FINANCE_ADMIN', 'Finance Voucher Dua');
    const make = async (token: string, quota: number) => { const res = await call('POST', '/admin/vouchers/batches', token, personal({ quota })); expect(res.statusCode, res.body).toBe(200); return res.json().data as { id: string; status: string }; };
    const usedToday = async () => (await call('GET', '/admin/vouchers/batches', finance.token)).json().data.finance_used_today as number;

    expect(await usedToday()).toBe(0);
    expect((await make(owner.token, 60)).status).toBe('ACTIVE');
    expect(await usedToday()).toBe(0);
    const first = await make(finance.token, 30);
    expect(first.status).toBe('ACTIVE');
    // The rest of the day's limit is Rp200.000, shared by every Finance account.
    const over = await make(other.token, 21);
    expect(over.status).toBe('PENDING_APPROVAL');
    expect(await usedToday()).toBe(300_000);
    expect((await make(other.token, 20)).status).toBe('ACTIVE');
    expect(await usedToday()).toBe(500_000);
    expect((await make(finance.token, 1)).status).toBe('PENDING_APPROVAL');
    // Switching a batch off does not give the limit back: its saved vouchers still work.
    expect((await call('POST', '/admin/vouchers/batches/' + first.id + '/enabled', finance.token, { enabled: false })).statusCode).toBe(200);
    expect(await usedToday()).toBe(500_000);
    // A batch the Owner approved is the Owner's decision, not part of Finance's own limit.
    expect((await call('POST', '/admin/vouchers/batches/' + over.id + '/decision', owner.token, { decision: 'APPROVE' })).statusCode).toBe(200);
    expect(await usedToday()).toBe(500_000);
    await db.update(voucherBatches).set({ createdAt: new Date(Date.now() - 2 * 86_400_000) });
    expect((await make(finance.token, 50)).status).toBe('ACTIVE');
  });
});

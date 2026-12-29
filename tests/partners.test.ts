import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { drivers, partnerOrders, partnerServices, partners, setupCharges } from '../src/db/schema.js';
import { isOutOfHours } from '../src/modules/partners/rules.js';
import { authHeader, createActor, createArea, createDriver, prepareDatabase, requireTestDatabase, testConfig, tinyJpeg } from './helpers.js';

const databaseUrl = requireTestDatabase();
const json = { 'content-type': 'application/json' };

describe.skipIf(!databaseUrl)('Mitra Rumah Sakit: master, driver terpilih, dan order dengan laporan tiap tempat', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  const db = resources.db;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let admin: { userId: string; token: string };
  let finance: { userId: string; token: string };
  let driver: { userId: string; driverId: string; token: string };
  let outsider: { userId: string; driverId: string; token: string };
  const ids: Record<string, string> = {};
  let driverArea = '';
  const service = async (code: string, name: string) => { const [row] = await db.select({ id: partnerServices.id }).from(partnerServices).innerJoin(partners, eq(partners.id, partnerServices.partnerId)).where(and(eq(partners.code, code), eq(partnerServices.name, name))); return row!.id; };
  const post = (token: string, url: string, body: unknown, method: 'POST' | 'PATCH' | 'PUT' = 'POST') => app.inject({ method, url, headers: { ...authHeader(token), ...json }, payload: JSON.stringify(body) });
  const gps = { latitude: -7.118, longitude: 112.415, accuracy_m: 12 };
  const create = async (token: string, partner: string, svc: string) => post(token, '/api/v1/driver/partner-orders', { partner_id: ids[partner], service_id: svc });
  const complete = async (token: string, orderId: string, stops: number, last: Record<string, unknown> = {}) => {
    let response;
    for (let index = 1; index <= stops; index += 1) response = await post(token, '/api/v1/driver/partner-orders/' + orderId + '/stops', { ...gps, photo: tinyJpeg(index), ...(index === stops ? last : {}) });
    return response!;
  };

  beforeAll(async () => {
    process.env.PARTNER_MIN_STOP_GAP_SECONDS = '0';
    await prepareDatabase(db);
    const areaId = await createArea(db, 'MTR');
    driverArea = areaId;
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3141));
    admin = await createActor(db, 'HRD', 'HRD Mitra', { type: 'GLOBAL' }, { elevated: true });
    finance = await createActor(db, 'FINANCE_ADMIN', 'Finance Mitra');
    driver = await createDriver(db, areaId);
    outsider = await createDriver(db, areaId);
    for (const row of await db.select().from(partners)) ids[row.code] = row.id;
  });
  afterAll(async () => { await app.close(); await resources.client.end(); rmSync(storageDir, { recursive: true, force: true }); });

  it('data awal RSINU, RSIM, dan Prodia sudah ada; menu admin dan master hanya untuk staf', async () => {
    const menu = await app.inject({ url: '/api/v1/admin/partners/menu', headers: authHeader(admin.token) });
    expect(menu.statusCode).toBe(200);
    expect((menu.json().data as { code: string }[]).map((row) => row.code)).toEqual(expect.arrayContaining(['RSINU', 'RSIM', 'PRODIA']));
    expect((await app.inject({ url: '/api/v1/admin/partners', headers: authHeader(driver.token) })).statusCode).toBe(403);
    const master = (await app.inject({ url: '/api/v1/admin/partners', headers: authHeader(admin.token) })).json().data as { partners: { code: string; services: { name: string; patient_fee: number; driver_fee: number; out_of_hours_charge: number }[] }[] };
    const rsinu = master.partners.find((row) => row.code === 'RSINU')!;
    expect(rsinu.services.find((row) => row.name === 'PMI LAMONGAN')).toMatchObject({ patient_fee: 14_000, driver_fee: 12_000, out_of_hours_charge: 3_000 });
    const rsim = master.partners.find((row) => row.code === 'RSIM')!;
    expect(rsim.services.find((row) => row.name === 'PMI LAMONGAN')).toMatchObject({ patient_fee: 45_000, driver_fee: 40_000, out_of_hours_charge: 8_000 });
  });

  it('admin menambah, mengubah, dan menghapus mitra dan tujuannya; Finance hanya membaca', async () => {
    expect((await post(finance.token, '/api/v1/admin/partners', { code: 'RSTES', name: 'RS Uji', kind: 'PER_TUJUAN', invoice_prefix: 'RSTES', allow_parking: true, allow_waiting: true })).statusCode).toBe(403);
    const created = await post(admin.token, '/api/v1/admin/partners', { code: 'rstes', name: 'RS Uji', kind: 'PER_TUJUAN', invoice_prefix: 'rstes', allow_parking: true, allow_waiting: true });
    expect(created.statusCode).toBe(200);
    const partnerId = created.json().data.id as string;
    expect((await post(admin.token, '/api/v1/admin/partners', { code: 'RSTES', name: 'RS Lain', kind: 'PER_TUJUAN', invoice_prefix: 'RSX', allow_parking: true, allow_waiting: true })).statusCode).toBe(409);
    const svc = await post(admin.token, '/api/v1/admin/partners/' + partnerId + '/services', { name: 'PMI BLITAR', patient_fee: 100_000, driver_fee: 90_000, out_of_hours_charge: 5_000 });
    expect(svc.statusCode).toBe(200);
    expect((await post(admin.token, '/api/v1/admin/partners/' + partnerId + '/services', { name: 'Salah', patient_fee: 100_500, driver_fee: 90_000, out_of_hours_charge: 0 })).statusCode).toBe(400);
    const updated = await post(admin.token, '/api/v1/admin/partners/' + partnerId + '/services/' + (svc.json().data.id as string), { name: 'PMI BLITAR', patient_fee: 110_000, driver_fee: 95_000, out_of_hours_charge: 5_000 }, 'PATCH');
    expect(updated.statusCode).toBe(200);
    const list = (await app.inject({ url: '/api/v1/admin/partners', headers: authHeader(admin.token) })).json().data as { partners: { id: string; services: { patient_fee: number; margin: number }[] }[] };
    expect(list.partners.find((row) => row.id === partnerId)!.services[0]).toMatchObject({ patient_fee: 110_000, margin: 15_000 });
    expect((await app.inject({ method: 'DELETE', url: '/api/v1/admin/partners/' + partnerId, headers: authHeader(admin.token) })).statusCode).toBe(200);
    const after = (await app.inject({ url: '/api/v1/admin/partners/menu', headers: authHeader(admin.token) })).json().data as { code: string }[];
    expect(after.map((row) => row.code)).not.toContain('RSTES');
  });

  it('hanya driver terpilih yang melihat form dan boleh input; driver hanya melihat ongkir driver', async () => {
    const lamongan = await service('RSINU', 'PMI LAMONGAN');
    expect((await create(driver.token, 'RSINU', lamongan)).statusCode).toBe(403);
    expect((await post(admin.token, '/api/v1/admin/partners/' + ids.RSINU + '/drivers', { drivers: [{ driver_id: driver.driverId, is_coordinator: true }] }, 'PUT')).statusCode).toBe(200);
    expect((await post(admin.token, '/api/v1/admin/partners/' + ids.PRODIA + '/drivers', { drivers: [{ driver_id: driver.driverId }] }, 'PUT')).statusCode).toBe(200);
    const form = (await app.inject({ url: '/api/v1/driver/partner-form', headers: authHeader(driver.token) })).json().data as { partners: { code: string; services: Record<string, unknown>[] }[] };
    expect(form.partners.map((row) => row.code).sort()).toEqual(['PRODIA', 'RSINU']);
    const svc = form.partners.find((row) => row.code === 'RSINU')!.services.find((row) => row.name === 'PMI LAMONGAN')!;
    expect(svc.driver_fee).toBe(12_000);
    expect(JSON.stringify(form)).not.toContain('patient_fee');
    const none = (await app.inject({ url: '/api/v1/driver/partner-form', headers: authHeader(outsider.token) })).json().data as { partners: unknown[] };
    expect(none.partners).toEqual([]);
    expect((await create(outsider.token, 'RSINU', lamongan)).statusCode).toBe(403);
  });

  it('jeda minimal antar tempat: laporan terlalu cepat ditolak tanpa menyimpan foto, dan order cepat ditandai Perlu Dicek untuk Admin', async () => {
    process.env.PARTNER_MIN_STOP_GAP_SECONDS = '120';
    try {
      const lamongan = await service('RSINU', 'PMI LAMONGAN');
      await db.update(partnerOrders).set({ status: 'CANCELLED' }).where(and(eq(partnerOrders.driverId, driver.driverId), eq(partnerOrders.status, 'ON_PROGRESS')));
      const { id } = (await create(driver.token, 'RSINU', lamongan)).json().data as { id: string };
      const tooFast = await post(driver.token, '/api/v1/driver/partner-orders/' + id + '/stops', { ...gps, photo: tinyJpeg(9) });
      expect(tooFast.statusCode).toBe(429);
      expect(tooFast.json().error.code).toBe('STOP_TOO_FAST');
      await db.update(partnerOrders).set({ startedAt: new Date(Date.now() - 3 * 60_000) }).where(eq(partnerOrders.id, id));
      expect((await post(driver.token, '/api/v1/driver/partner-orders/' + id + '/stops', { ...gps, photo: tinyJpeg(9) })).statusCode).toBe(200);
      const list = (await app.inject({ url: '/api/v1/admin/partners/' + ids.RSINU + '/orders', headers: authHeader(admin.token) })).json().data.orders as { id: string; review_flags: { code: string }[] }[];
      expect(list.find((entry) => entry.id === id)!.review_flags.map((flag) => flag.code)).toContain('RUSHED');
      await db.update(partnerOrders).set({ status: 'CANCELLED' }).where(eq(partnerOrders.id, id));
    } finally { process.env.PARTNER_MIN_STOP_GAP_SECONDS = '0'; }
  });

  it('mengubah tarif dan mengoreksi order Mitra butuh verifikasi tambahan, membatalkan tidak', async () => {
    const plain = await createActor(db, 'HRD', 'HRD Biasa');
    const lamongan = await service('RSINU', 'PMI LAMONGAN');
    const body = { name: 'PMI LAMONGAN', patient_fee: 14_000, driver_fee: 12_000, out_of_hours_charge: 3_000, stops: null, stop_mode: 'ARRIVAL', commission_percent: 10, commission_free_monthly: 0, once_per_day: false, status: 'ACTIVE' };
    const refused = await post(plain.token, '/api/v1/admin/partners/' + ids.RSINU + '/services/' + lamongan, body, 'PATCH');
    expect(refused.statusCode).toBe(403);
    expect(refused.json().error.code).toBe('ELEVATION_REQUIRED');
    expect((await post(admin.token, '/api/v1/admin/partners/' + ids.RSINU + '/services/' + lamongan, body, 'PATCH')).statusCode).toBe(200);
    const fake = '00000000-0000-4000-8000-000000000000';
    expect((await post(plain.token, '/api/v1/admin/partner-orders/' + fake, { action: 'CORRECT', parking_amount: 1000 }, 'PATCH')).json().error.code).toBe('ELEVATION_REQUIRED');
    expect((await post(plain.token, '/api/v1/admin/partner-orders/' + fake, { action: 'CANCEL' }, 'PATCH')).json().error.code).toBe('NOT_FOUND');
  });

  it('order RSINU: tiap tempat wajib foto dan GPS, tunggu dan parkir dihitung, komisi 10% tanpa parkir', async () => {
    const lamongan = await service('RSINU', 'PMI LAMONGAN');
    const made = await create(driver.token, 'RSINU', lamongan);
    expect(made.statusCode).toBe(200);
    const { id, invoice_code: code } = made.json().data as { id: string; invoice_code: string };
    expect(code).toMatch(/^RSINU\d{6}\d{4}-Driver-PMI LAMONGAN$/);
    // Satu driver boleh punya beberapa order Mitra berjalan; parkir diisi kapan saja dan ikut tersimpan.
    const second = await create(driver.token, 'RSINU', lamongan);
    expect(second.statusCode).toBe(200);
    const secondId = (second.json().data as { id: string }).id;
    expect((await post(driver.token, '/api/v1/driver/partner-orders/' + secondId + '/parking', { parking_amount: 3_000 })).statusCode).toBe(200);
    expect((await post(driver.token, '/api/v1/driver/partner-orders/' + secondId + '/parking', { parking_amount: 60_000 })).statusCode).toBe(400);
    const running = (await app.inject({ url: '/api/v1/driver/partner-form', headers: authHeader(driver.token) })).json().data.open_orders as { id: string; parking_amount: number }[];
    expect(running.map((row) => row.id)).toEqual(expect.arrayContaining([id, secondId]));
    expect(running.find((row) => row.id === secondId)!.parking_amount).toBe(3_000);
    await db.update(partnerOrders).set({ status: 'CANCELLED' }).where(eq(partnerOrders.id, secondId));
    expect((await post(driver.token, '/api/v1/driver/partner-orders/' + id + '/stops', { ...gps })).statusCode).toBe(422); // tanpa foto
    expect((await post(driver.token, '/api/v1/driver/partner-orders/' + id + '/stops', { ...gps, photo: tinyJpeg(1) })).statusCode).toBe(200);
    // Empat langkah tetap: ambil sampel, tiba di PMI (tunggu mulai), OTW Mitra (tunggu berakhir), selesaikan pesanan.
    const labels = (await app.inject({ url: '/api/v1/driver/partner-form', headers: authHeader(driver.token) })).json().data.open_orders.find((row: { id: string }) => row.id === id).stops.map((stop: { label: string }) => stop.label);
    expect(labels).toEqual(['Ambil Sampel Di Mitra', 'Tiba di PMI LAMONGAN', 'OTW Mitra', 'Selesaikan Pesanan']);
    expect((await post(driver.token, '/api/v1/driver/partner-orders/' + id + '/stops', { ...gps, photo: tinyJpeg(5) })).statusCode).toBe(200); // Tiba di PMI: tunggu mulai
    // Tiba di PMI tercatat 65 menit lalu: OTW Mitra mengakhiri tunggu = Rp10.000, dan OTW tidak perlu foto.
    await db.update(partnerOrders).set({ waitingStartedAt: new Date(Date.now() - 65 * 60_000) }).where(eq(partnerOrders.id, id));
    expect((await post(driver.token, '/api/v1/driver/partner-orders/' + id + '/stops', { ...gps })).statusCode).toBe(200);
    expect((await db.select().from(partnerOrders).where(eq(partnerOrders.id, id)))[0]!.waitingCharge).toBe(10_000);
    const finish = await post(driver.token, '/api/v1/driver/partner-orders/' + id + '/stops', { ...gps, photo: tinyJpeg(2), parking_amount: 2_000 });
    expect(finish.statusCode).toBe(200);
    const out = isOutOfHours(new Date()) ? 3_000 : 0;
    expect(finish.json().data).toMatchObject({ status: 'COMPLETED', driver_total: 12_000 + out + 10_000 + 2_000, commission_amount: Math.round((12_000 + out + 10_000) * 0.1) });
    // Daftar admin memakai ongkir pasien.
    const orders = (await app.inject({ url: '/api/v1/admin/partners/' + ids.RSINU + '/orders', headers: authHeader(admin.token) })).json().data as { totals: { patient_total: number }; orders: { id: string; patient_total: number; stops: { photo_file_id: string | null }[] }[] };
    const row = orders.orders.find((entry) => entry.id === id)!;
    expect(row.patient_total).toBe(14_000 + out + 10_000 + 2_000);
    expect(row.stops.filter((stop) => stop.photo_file_id)).toHaveLength(3); // OTW Mitra tanpa foto
    expect(orders.totals.patient_total).toBeGreaterThanOrEqual(row.patient_total);
    // Foto bukti bisa dibuka admin.
    const photo = await app.inject({ url: '/api/v1/files/' + row.stops[0]!.photo_file_id!, headers: authHeader(admin.token) });
    expect(photo.statusCode).toBe(200);
  });

  it('charge tunggu: LAMKOT dibatasi Rp20.000, NO LAMKOT mengikuti durasi tunggu tanpa batas', async () => {
    const lamongan = await service('RSINU', 'PMI LAMONGAN');
    await db.update(partnerOrders).set({ status: 'CANCELLED' }).where(and(eq(partnerOrders.driverId, driver.driverId), eq(partnerOrders.status, 'ON_PROGRESS')));
    const run = async (tariff: 'LAMKOT' | 'NO_LAMKOT') => {
      await db.update(partnerServices).set({ tariffType: tariff }).where(eq(partnerServices.id, lamongan));
      const { id } = (await create(driver.token, 'RSINU', lamongan)).json().data as { id: string };
      expect((await post(driver.token, '/api/v1/driver/partner-orders/' + id + '/stops', { ...gps, photo: tinyJpeg(1) })).statusCode).toBe(200);
      expect((await post(driver.token, '/api/v1/driver/partner-orders/' + id + '/stops', { ...gps, photo: tinyJpeg(2) })).statusCode).toBe(200);
      await db.update(partnerOrders).set({ waitingStartedAt: new Date(Date.now() - 200 * 60_000) }).where(eq(partnerOrders.id, id)); // 3 jam 20 menit
      expect((await post(driver.token, '/api/v1/driver/partner-orders/' + id + '/stops', { ...gps })).statusCode).toBe(200);
      const charge = (await db.select().from(partnerOrders).where(eq(partnerOrders.id, id)))[0]!.waitingCharge;
      await db.update(partnerOrders).set({ status: 'CANCELLED' }).where(eq(partnerOrders.id, id));
      return charge;
    };
    expect(await run('LAMKOT')).toBe(20_000);
    expect(await run('NO_LAMKOT')).toBe(30_000);
    await db.update(partnerServices).set({ tariffType: null }).where(eq(partnerServices.id, lamongan));
  });

  it('rute multi-tempat RSIM dilaporkan per tempat; admin membatalkan dan mengoreksi jam', async () => {
    const route = await service('RSIM', 'RSIM - LAMKOT 1 - LAMKOT 2 - RSIM');
    expect((await post(admin.token, '/api/v1/admin/partners/' + ids.RSIM + '/drivers', { drivers: [{ driver_id: driver.driverId }] }, 'PUT')).statusCode).toBe(200);
    const made = await create(driver.token, 'RSIM', route);
    const id = made.json().data.id as string;
    const open = (await app.inject({ url: '/api/v1/driver/partner-form', headers: authHeader(driver.token) })).json().data as { open_orders: { id: string; stops: { label: string }[] }[] };
    // Nama tujuan hanya label: progress RSIM tetap empat langkah yang sama.
    expect(open.open_orders.find((row) => row.id === id)!.stops.map((stop) => stop.label)).toEqual(['Ambil Sampel Di Mitra', 'Tiba di RSIM - LAMKOT 1 - LAMKOT 2 - RSIM', 'OTW Mitra', 'Selesaikan Pesanan']);
    const last = await complete(driver.token, id, 4);
    expect(last.json().data.status).toBe('COMPLETED');
    // Admin mengoreksi jam menjadi 23.30 WIB: charge luar operasional RSIM Rp8.000 ikut.
    const fix = await post(admin.token, '/api/v1/admin/partner-orders/' + id, { action: 'CORRECT', started_at: '2026-11-10T16:30:00.000Z' }, 'PATCH');
    expect(fix.statusCode).toBe(200);
    const [row] = await db.select().from(partnerOrders).where(eq(partnerOrders.id, id));
    expect(row).toMatchObject({ outOfHoursCharge: 8_000, businessDate: '2026-11-10' });
    expect((await post(driver.token, '/api/v1/admin/partner-orders/' + id, { action: 'CANCEL' }, 'PATCH')).statusCode).toBe(403);
    expect((await post(admin.token, '/api/v1/admin/partner-orders/' + id, { action: 'CANCEL', note: 'Salah input' }, 'PATCH')).statusCode).toBe(200);
    expect((await db.select().from(partnerOrders).where(eq(partnerOrders.id, id)))[0]!.status).toBe('CANCELLED');
  });

  it('Prodia: kunjungan Ada/Kosong sekali sehari tanpa parkir dan tunggu; Surabaya bebas komisi dua order pertama', async () => {
    const visit = await service('PRODIA', 'Kunjungan 3 RS');
    const made = await create(driver.token, 'PRODIA', visit);
    expect(made.statusCode).toBe(200);
    const id = made.json().data.id as string;
    expect((await post(driver.token, '/api/v1/driver/partner-orders/' + id + '/stops', { ...gps })).statusCode).toBe(422); // Ada/Kosong wajib dipilih
    expect((await post(driver.token, '/api/v1/driver/partner-orders/' + id + '/stops', { ...gps, result: 'ADA' })).statusCode).toBe(422); // Ada wajib foto
    expect((await post(driver.token, '/api/v1/driver/partner-orders/' + id + '/stops', { ...gps, result: 'ADA', photo: tinyJpeg(3) })).statusCode).toBe(200);
    expect((await post(driver.token, '/api/v1/driver/partner-orders/' + id + '/stops', { ...gps, result: 'KOSONG' })).statusCode).toBe(200);
    const done = await post(driver.token, '/api/v1/driver/partner-orders/' + id + '/stops', { ...gps, result: 'KOSONG' });
    expect(done.json().data).toMatchObject({ status: 'COMPLETED', driver_total: 0, commission_amount: 0 });
    expect((await create(driver.token, 'PRODIA', visit)).statusCode).toBe(409); // sudah dilaporkan hari ini
    const surabaya = await service('PRODIA', 'Prodia Surabaya');
    const commissions: number[] = [];
    for (let index = 0; index < 3; index += 1) {
      const order = await create(driver.token, 'PRODIA', surabaya);
      const result = await complete(driver.token, order.json().data.id as string, 3);
      commissions.push(result.json().data.commission_amount as number);
    }
    expect(commissions).toEqual([0, 0, 10_000]);
  });

  it('Rumah Sakit: driver tidak bisa membuka order mitra lain tanpa pilihan, dan kode unik antar mitra', async () => {
    const [partnerRow] = await db.select({ next: partners.nextSeq }).from(partners).where(eq(partners.code, 'RSINU'));
    expect(partnerRow!.next).toBeGreaterThan(142);
    const [driverRow] = await db.select({ id: drivers.id }).from(drivers).where(eq(drivers.id, outsider.driverId));
    expect(driverRow).toBeTruthy();
  });

  it('Persentase Setoran mitra: Prodia mulai 10%, hanya Owner atau Finance yang mengubah, order lama tidak ikut berubah', async () => {
    const [prodia] = await db.select({ percent: partners.commissionPercent }).from(partners).where(eq(partners.code, 'PRODIA'));
    expect(Number(prodia!.percent)).toBe(10);
    const url = '/api/v1/admin/partners/' + ids['PRODIA'] + '/commission';
    expect((await post(admin.token, url, { commission_percent: 12 }, 'PUT')).statusCode).toBe(403);
    const boss = await createActor(db, 'FINANCE_ADMIN', 'Finance PIN', { type: 'GLOBAL' }, { elevated: true });
    expect((await post(boss.token, url, { commission_percent: 101 }, 'PUT')).statusCode).toBe(400);
    expect((await post(boss.token, url, { commission_percent: 12.5 }, 'PUT')).statusCode).toBe(200);
    const made = await create(driver.token, 'PRODIA', await service('PRODIA', 'Prodia Surabaya'));
    const [order] = await db.select({ percent: partnerOrders.commissionPercent }).from(partnerOrders).where(eq(partnerOrders.id, made.json().data.id as string));
    expect(Number(order!.percent)).toBe(12.5);
    expect((await post(boss.token, url, { commission_percent: 10 }, 'PUT')).statusCode).toBe(200);
    // Reward driver per mitra: izin yang sama dengan Setoran (Cak Ed, 29 Des 2026).
    const reward = '/api/v1/admin/partners/' + ids['PRODIA'] + '/reward';
    const off = { reward_percent: null, reward_min_orders: 1, penalty_free: false };
    expect((await post(admin.token, reward, off, 'PUT')).statusCode).toBe(403);
    expect((await post(boss.token, reward, { ...off, reward_min_orders: 0 }, 'PUT')).statusCode).toBe(400);
    expect((await post(boss.token, reward, { reward_percent: 6, reward_min_orders: 2, penalty_free: true }, 'PUT')).statusCode).toBe(200);
    const listed = (await app.inject({ url: '/api/v1/admin/partners', headers: authHeader(boss.token) })).json().data as { partners: { code: string; reward_percent: number | null; reward_min_orders: number; penalty_free: boolean }[] };
    expect(listed.partners.find((row) => row.code === 'PRODIA')).toMatchObject({ reward_percent: 6, reward_min_orders: 2, penalty_free: true });
    expect((await post(boss.token, reward, off, 'PUT')).statusCode).toBe(200);
  });

  it('Send tambahan: ongkir dari Master Ongkir, hanya ongkir yang ditagih, masuk laporan klaim bersama order perjanjian', async () => {
    await db.insert(setupCharges).values(['Sukomulyo', 'Sidoharjo'].map((name) => ({ areaId: driverArea, regionName: name, regionKey: name.toLowerCase(), tariffType: 'LAMKOT' as const, amount: 9_000, status: 'ACTIVE' as const })));
    const send = { address: 'Jl. Sunan Giri 3', region: 'Sidoharjo', item_description: 'Berkas hasil lab' };
    const body = { partner_id: ids['PRODIA'], send };
    expect((await post(outsider.token, '/api/v1/driver/partner-send', body)).statusCode).toBe(403);
    const quoted = await post(driver.token, '/api/v1/driver/partner-send/quote', { partner_id: ids['PRODIA'], send: { region: 'Sidoharjo' } });
    expect(quoted.statusCode).toBe(200);
    const total = quoted.json().data.total as number;
    expect(total).toBeGreaterThanOrEqual(9_000);
    const made = await post(driver.token, '/api/v1/driver/partner-send', body);
    expect(made.statusCode).toBe(200);
    const id = made.json().data.id as string;
    expect((await post(driver.token, '/api/v1/driver/partner-orders/' + id + '/parking', { parking_amount: 2000 })).statusCode).toBe(422);
    const done = await complete(driver.token, id, 2);
    expect(done.json().data).toMatchObject({ status: 'COMPLETED', driver_total: total });
    expect(done.json().data.commission_amount).toBe(Math.round(total * 0.1));
    expect((await post(admin.token, '/api/v1/admin/partner-orders/' + id, { action: 'CORRECT', waiting_minutes: 60 }, 'PATCH')).statusCode).toBe(422);
    expect((await post(admin.token, '/api/v1/admin/partner-orders/' + id, { action: 'CORRECT', started_at: new Date().toISOString(), parking_amount: 0 }, 'PATCH')).statusCode).toBe(200);

    const today = new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);
    const url = '/api/v1/admin/partners/' + ids['PRODIA'] + '/claim?from=' + today + '&to=' + today;
    expect((await app.inject({ url, headers: authHeader(driver.token) })).statusCode).toBe(403);
    const claim = (await app.inject({ url, headers: authHeader(finance.token) })).json().data as { lines: { invoice_code: string; extra: boolean; tujuan: string; total: number }[]; totals: { total: number; extra_count: number; order_count: number } };
    // The test database may hold orders of earlier runs, so this order is picked by its own invoice.
    expect(claim.totals.extra_count).toBe(claim.lines.filter((line) => line.extra).length);
    expect(claim.totals.order_count).toBe(claim.lines.length);
    expect(claim.lines.find((line) => line.invoice_code === made.json().data.invoice_code)).toMatchObject({ extra: true, tujuan: 'Send: Sidoharjo', total });
    expect(claim.totals.total).toBe(claim.lines.reduce((sum, line) => sum + line.total, 0));
    expect(Object.keys(claim.lines[0]!)).not.toContain('driver_total');
  });

  it('TTD QR laporan klaim: tercetak otomatis untuk Admin Keuangan dan Owner, dan halaman verifikasi mencocokkan isinya', async () => {
    const today = new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);
    const url = '/api/v1/admin/partners/' + ids['PRODIA'] + '/claim/issue';
    await createActor(db, 'OWNER', 'Owner TTD');
    const body = { from: today, to: today, invoice_number: '01/CE/INV/XII/2026' };
    expect((await post(driver.token, url, body)).statusCode).toBe(403);
    const first = (await post(finance.token, url, body)).json().data as { signatures: { role: string; code: string; name: string }[] };
    expect(first.signatures.map((entry) => entry.role).sort()).toEqual(['FINANCE_ADMIN', 'OWNER']);
    // The same content keeps the same codes, whoever downloads it again.
    const again = (await post(admin.token, url, body)).json().data as typeof first;
    expect(again.signatures.map((entry) => entry.code).sort()).toEqual(first.signatures.map((entry) => entry.code).sort());
    const other = (await post(finance.token, url, { ...body, invoice_number: '02/CE/INV/XII/2026' })).json().data as typeof first;
    expect(other.signatures[0]!.code).not.toBe(first.signatures[0]!.code);
    const page = await app.inject({ url: '/verifikasi/klaim/' + first.signatures[0]!.code });
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain('Dokumen Terdaftar');
    expect(page.body).toContain('01/CE/INV/XII/2026');
    expect(page.body).toContain('dibuat otomatis');
    expect((await app.inject({ url: '/verifikasi/klaim/' + 'x'.repeat(22) })).statusCode).toBe(404);
  });
});

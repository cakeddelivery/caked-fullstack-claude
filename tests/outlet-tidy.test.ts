import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { orders, outlets, serviceTypes } from '../src/db/schema.js';
import { learnOutletPosition } from '../src/modules/catalog/outlet-tidy.js';
import { authHeader, createActor, createArea, createCustomer, createDriver, prepareDatabase, requireTestDatabase, testConfig } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe.skipIf(!databaseUrl)('Rapikan outlet dobel: nama, cabang, gabung, hapus', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let areaId = '';
  let ops: { token: string };
  let finance: { token: string };
  let driver: { token: string };
  const call = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, token: string, payload?: unknown) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...authHeader(token), ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: payload as object }) });
  const resolve = (name: string, extra: Record<string, unknown> = {}) => call('POST', '/driver/outlets/resolve', driver.token, { name, ...extra });

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    areaId = await createArea(resources.db, 'TDY');
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3047));
    ops = await createActor(resources.db, 'OPS_ADMIN', 'Ops Tidy');
    finance = await createActor(resources.db, 'FINANCE_ADMIN', 'Finance Tidy');
    driver = await createDriver(resources.db, areaId);
  });
  afterAll(async () => { await app?.close(); await resources.client.end(); rmSync(storageDir, { recursive: true, force: true }); });

  it('memotong nomor HP dan perintah pelanggan sebelum membuat outlet', async () => {
    const response = await resolve('Warung Tidy Satu Kirim Ke SMP Sabilillah Edy 08974500707', { address: 'Jl. Raya Made 1', region_name: 'Made' });
    expect(response.statusCode).toBe(200);
    expect(response.json().data.name).toBe('Warung Tidy Satu');
    expect((await resolve('08974500707')).statusCode).toBe(422);
  });

  it('nama yang sama di region lain menjadi cabang dengan tanda Brand - Desa', async () => {
    expect((await resolve('Warung Tidy Satu', { address: 'Jl. Basuki Rahmat 7', region_name: 'Sukomulyo, Lamongan' })).statusCode).toBe(409);
    const response = await resolve('Warung Tidy Satu', { address: 'Jl. Basuki Rahmat 7', region_name: 'Sukomulyo, Lamongan', confirm_new: true });
    expect(response.statusCode).toBe(200);
    expect(response.json().data.name).toBe('Warung Tidy Satu - Sukomulyo');
  });

  it('nama yang kata-katanya termuat di outlet lain minta konfirmasi, lalu wajib bertanda cabang', async () => {
    await resolve('Ayam Tidy Basra Raya', { address: 'Jl. Basuki Rahmat 107', region_name: 'Sukomulyo' });
    const ask = await resolve('Ayam Tidy', { address: 'Jl. Lain 1', region_name: 'Made' });
    expect(ask.statusCode).toBe(409);
    expect(ask.json().error.code).toBe('OUTLET_SIMILAR');
    const created = await resolve('Ayam Tidy', { address: 'Jl. Lain 1', region_name: 'Made', confirm_new: true });
    expect(created.statusCode).toBe(200);
    expect(created.json().data.name).toBe('Ayam Tidy - Made');
  });

  it('outlet yang diketik saat offline tetap dicek: yang jelas sama dipakai ulang, yang beda tetap baru', async () => {
    const first = (await resolve('Bakso Antre Lamongan', { address: 'Jl. Antre 1', region_name: 'Made' })).json().data as { id: string };
    const same = await resolve('Bakso Antre', { address: 'Jl. Antre 1', region_name: 'Made', unattended: true });
    expect(same.json().data.id).toBe(first.id);
    await resolve('Kedai Antre Huruf A', { address: 'Jl. Antre 2', region_name: 'Made' });
    const other = await resolve('Kedai Antre Huruf B', { address: 'Jl. Antre 3', region_name: 'Made', unattended: true });
    expect(other.statusCode).toBe(200);
    expect(other.json().data.name).toContain('Huruf B');
  });

  it('hanya Owner/Admin OPS yang bisa hapus dan gabung; order lama ikut pindah; outlet diklaim tidak bisa dihapus', async () => {
    const a = (await resolve('Toko Gabung Asal Tidy', { address: 'Jl. A 1', region_name: 'Made' })).json().data as { id: string };
    const b = (await resolve('Toko Gabung Tujuan Tidy', { address: 'Jl. B 2', region_name: 'Made' })).json().data as { id: string };
    const customer = await createCustomer(resources.db);
    const [service] = await resources.db.select({ id: serviceTypes.id }).from(serviceTypes).where(eq(serviceTypes.code, 'ED_FOOD'));
    const [order] = await resources.db.insert(orders).values({
      orderCode: 'CED-TDY-' + Date.now(), serviceTypeId: service!.id, customerId: customer.customerId, areaId, source: 'CUSTOMER_PORTAL', status: 'WAITING_ADMIN', paymentMethod: 'CASH_COD',
      customerNameSnapshot: 'Uji', customerWhatsappSnapshot: customer.whatsappNumber, pickupSnapshot: { address: 'Jl. A 1', outlet_id: a.id, additional: [{ outlet_id: a.id, address: 'x' }, { outlet_id: null, address: 'y' }] },
      destinationSnapshot: { address: 'Jl. Melati 1' }, deliveryFeeAmount: 10000, totalAmount: 10000, commissionPercent: '10.00', commissionAmount: 1000, pricingSnapshot: {},
    }).returning();
    expect((await call('POST', '/admin/outlets/' + a.id + '/merge', finance.token, { target_id: b.id })).statusCode).toBe(403);
    expect((await call('POST', '/admin/outlets/' + a.id + '/merge', ops.token, { target_id: a.id })).statusCode).toBe(422);
    const merged = await call('POST', '/admin/outlets/' + a.id + '/merge', ops.token, { target_id: b.id });
    expect(merged.statusCode).toBe(200);
    expect(merged.json().data.orders_moved).toBe(1);
    const [stored] = await resources.db.select({ pickup: orders.pickupSnapshot }).from(orders).where(eq(orders.id, order!.id));
    const pickup = stored!.pickup as { outlet_id: string; additional: { outlet_id: string | null }[] };
    expect(pickup.outlet_id).toBe(b.id);
    expect(pickup.additional.map((item) => item.outlet_id)).toEqual([b.id, null]);
    expect((await resources.db.select({ deletedAt: outlets.deletedAt }).from(outlets).where(eq(outlets.id, a.id)))[0]!.deletedAt).not.toBeNull();
    expect((await call('DELETE', '/admin/outlets/' + b.id, finance.token)).statusCode).toBe(403);
    expect((await call('DELETE', '/admin/outlets/' + b.id, ops.token)).statusCode).toBe(200);
    expect((await call('DELETE', '/admin/outlets/' + b.id, ops.token)).statusCode).toBe(404);
  });

  it('daftar dobel menampilkan kelompok mirip dan nama berisi nomor HP', async () => {
    await resources.db.insert(outlets).values({ areaId, name: 'Geprekin Tidy', nameNormalized: 'geprekin tidy', address: '-' });
    await resources.db.insert(outlets).values({ areaId, name: 'Ayam Geprekin Tidy Basra', nameNormalized: 'ayam geprekin tidy basra', address: '-' });
    await resources.db.insert(outlets).values({ areaId, name: 'Kedai Tidy Kirim Ke Sekolah 08123456789', nameNormalized: 'kedai tidy kirim ke sekolah 08123456789', address: '-' });
    const response = await call('GET', '/admin/outlet-duplicates', ops.token);
    expect(response.statusCode).toBe(200);
    const data = response.json().data as { groups: { name: string }[][]; pasted: { name: string; suggested_name: string }[] };
    expect(data.groups.some((group) => group.some((item) => item.name === 'Geprekin Tidy') && group.some((item) => item.name === 'Ayam Geprekin Tidy Basra'))).toBe(true);
    expect(data.pasted.find((item) => item.name.startsWith('Kedai Tidy'))?.suggested_name).toBe('Kedai Tidy');
  });

  it('titik dan region outlet diisi dari posisi driver di order berjalan, tanpa menimpa yang sudah ada', async () => {
    const [outlet] = await resources.db.insert(outlets).values({ areaId, name: 'Outlet Titik Tidy', nameNormalized: 'outlet titik tidy', address: '-' }).returning();
    const driverRow = { userId: (await createActor(resources.db, 'OPS_ADMIN', 'Pelapor Titik')).userId, driverId: null as unknown as string };
    void driverRow;
    const pickup = { outlet_id: outlet!.id, region_name: 'Made' };
    await learnOutletPosition(resources.db, pickup, { latitude: -7.1, longitude: 112.4, accuracy_m: 120 }, { userId: driverRow.userId, driverId: null as unknown as string });
    let [row] = await resources.db.select().from(outlets).where(eq(outlets.id, outlet!.id));
    expect(row).toMatchObject({ latitude: null, regionName: 'Made' });
    await learnOutletPosition(resources.db, pickup, { latitude: -7.1, longitude: 112.4, accuracy_m: 20 }, { userId: driverRow.userId, driverId: null as unknown as string });
    [row] = await resources.db.select().from(outlets).where(eq(outlets.id, outlet!.id));
    expect(Number(row!.latitude)).toBeCloseTo(-7.1, 3);
    await learnOutletPosition(resources.db, pickup, { latitude: -7.9, longitude: 112.9, accuracy_m: 5 }, { userId: driverRow.userId, driverId: null as unknown as string });
    [row] = await resources.db.select().from(outlets).where(eq(outlets.id, outlet!.id));
    expect(Number(row!.latitude)).toBeCloseTo(-7.1, 3);
  });

  it('lokasi driver saat tiba tersimpan sebagai saran titik (sekali per order) dan tidak muncul di riwayat', async () => {
    const [outlet] = await resources.db.insert(outlets).values({ areaId, name: 'Outlet Saran Tidy', nameNormalized: 'outlet saran tidy', address: '-', latitude: '-7.100000', longitude: '112.400000' }).returning();
    const actor = { userId: (await createActor(resources.db, 'OPS_ADMIN', 'Pelapor Saran')).userId, driverId: null };
    const pickup = { outlet_id: outlet!.id, region_name: 'Made' };
    await learnOutletPosition(resources.db, pickup, { latitude: -7.1002, longitude: 112.4003, accuracy_m: 15 }, actor, 'order-a');
    await learnOutletPosition(resources.db, pickup, { latitude: -7.1002, longitude: 112.4003, accuracy_m: 15 }, actor, 'order-a');
    await learnOutletPosition(resources.db, pickup, { latitude: -7.5, longitude: 112.9, accuracy_m: 90 }, actor, 'order-b');
    const list = await call('GET', '/admin/outlets/' + outlet!.id + '/sightings', ops.token);
    expect(list.statusCode).toBe(200);
    expect(list.json().data).toHaveLength(1);
    expect(list.json().data[0]).toMatchObject({ latitude: -7.1002, accuracy_m: 15 });
    expect((await call('GET', '/admin/outlets/' + outlet!.id + '/sightings', finance.token)).statusCode).toBe(403);
    const history = await call('GET', '/admin/outlets/' + outlet!.id + '/changes', ops.token);
    expect((history.json().data as { after: { source?: string } }[]).some((row) => row.after.source === 'DRIVER_SIGHTING')).toBe(false);
  });
});

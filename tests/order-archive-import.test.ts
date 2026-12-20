import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq, inArray, like, sql } from 'drizzle-orm';
import { createDatabase } from '../src/db/client.js';
import { auditLogs, driverBalanceEntries, drivers, orderEvents, orders, serviceTypes } from '../src/db/schema.js';
import type { FileStorage } from '../src/adapters/storage.js';
import { parseCsv, toCsv } from '../src/modules/import/csv.js';
import { importOrderArchive } from '../src/modules/import/service.js';
import { runTrialReset } from '../src/modules/maintenance/trial-reset.js';
import { createActor, createDriver, prepareDatabase, requireTestDatabase } from './helpers.js';

const databaseUrl = requireTestDatabase();
const noFiles: FileStorage = { put: () => Promise.reject(new Error('no files')), read: () => Promise.reject(new Error('no files')) };
const HEADERS = ['Kode_Order', 'Tanggal_Order', 'Status', 'ID_Driver', 'Nama_Pelanggan', 'WhatsApp', 'Layanan', 'Area', 'Metode_Bayar', 'Ongkir', 'Biaya_Tambahan'];

describe.skipIf(!databaseUrl)('Impor Order Historis lewat skrip server (Cak Ed, 20 Des 2026)', () => {
  const resources = createDatabase(databaseUrl!);
  const { db } = resources;
  const tag = 'ARS' + Date.now().toString(36).toUpperCase();
  let areaId = ''; let driverCode = ''; let driverId = ''; let serviceCode = ''; let ownerId = '';

  beforeAll(async () => {
    ({ areaId } = await prepareDatabase(db));
    const driver = await createDriver(db, areaId);
    driverId = driver.driverId;
    driverCode = (await db.select({ code: drivers.driverCode }).from(drivers).where(eq(drivers.id, driverId)))[0]!.code;
    serviceCode = (await db.select({ code: serviceTypes.code }).from(serviceTypes))[0]!.code;
    ownerId = (await createActor(db, 'OWNER', 'Owner Arsip')).userId;
  });
  afterAll(async () => { await resources.client.end({ timeout: 5 }); });

  const phone = (index: number) => '0812' + String(Date.now() % 10_000_000).padStart(7, '0').slice(0, 5) + String(index).padStart(2, '0');
  const row = (index: number, overrides: Partial<Record<string, string>> = {}) => HEADERS.map((name) => ({
    Kode_Order: tag + '-' + index, Tanggal_Order: '2026-03-0' + ((index % 9) + 1) + ' 12:00', Status: 'Selesai', ID_Driver: driverCode, Nama_Pelanggan: 'Pelanggan ' + index,
    WhatsApp: phone(index % 3), Layanan: serviceCode, Area: 'LMG', Metode_Bayar: 'Tunai', Ongkir: '7000', Biaya_Tambahan: index % 2 ? '4000' : '0', ...overrides,
  })[name]!);

  it('menerima file lebih dari 5.000 baris hanya bila batasnya dinaikkan (unggahan web tetap 5.000)', () => {
    const text = 'a\n' + Array.from({ length: 5001 }, (_, index) => String(index)).join('\n');
    expect(() => parseCsv(text)).toThrow(/5000/);
    expect(parseCsv(text, 200_000).rows).toHaveLength(5001);
  });

  it('pelaku harus Owner aktif', async () => {
    const ops = await createActor(db, 'OPS_ADMIN', 'Ops Arsip');
    await expect(importOrderArchive(db, noFiles, { csv: toCsv(HEADERS, [row(1)]), actorUserId: ops.userId, execute: false })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('satu baris gagal di pratinjau = tidak ada yang ditulis; file lulus ditulis per bagian, saldo tidak berubah, jalankan ulang melewati yang sudah ada', async () => {
    const good = Array.from({ length: 5 }, (_, index) => row(index + 1));
    const bad = await importOrderArchive(db, noFiles, { csv: toCsv(HEADERS, [...good, row(9, { ID_Driver: 'TIDAK-ADA' })]), actorUserId: ownerId, execute: true, chunkSize: 2 });
    expect(bad.report.summary).toMatchObject({ new: 5, error: 1 });
    expect(bad.written).toBe(0);
    expect(await db.select().from(orders).where(like(orders.orderCode, tag + '-%'))).toHaveLength(0);

    const preview = await importOrderArchive(db, noFiles, { csv: toCsv(HEADERS, good), actorUserId: ownerId, execute: false });
    expect(preview).toMatchObject({ written: 0, chunks: 0 });
    expect(await db.select().from(orders).where(like(orders.orderCode, tag + '-%'))).toHaveLength(0);

    const balanceBefore = (await db.select({ balance: drivers.balanceAmount }).from(drivers).where(eq(drivers.id, driverId)))[0]!.balance;
    const progress: number[] = [];
    const done = await importOrderArchive(db, noFiles, { csv: toCsv(HEADERS, good), actorUserId: ownerId, execute: true, chunkSize: 2, requestId: 'arsip-' + tag, onChunk: (count) => progress.push(count) });
    expect(done).toMatchObject({ written: 5, chunks: 3 });
    expect(progress).toEqual([2, 4, 5]);
    const saved = await db.select().from(orders).where(like(orders.orderCode, tag + '-%'));
    expect(saved).toHaveLength(5);
    expect(saved.every((order) => order.status === 'COMPLETED' && order.source === 'ADMIN_INPUT')).toBe(true);
    expect(saved.find((order) => order.orderCode === tag + '-1')).toMatchObject({ deliveryFeeAmount: 7000, additionalChargeAmount: 4000, totalAmount: 11000 });
    expect(new Set(saved.map((order) => order.customerId)).size).toBe(3);
    const events = await db.select().from(orderEvents).where(inArray(orderEvents.orderId, saved.map((order) => order.id)));
    expect(events.every((event) => event.eventType === 'order.imported' && event.actorId === ownerId)).toBe(true);
    expect(await db.select().from(driverBalanceEntries).where(inArray(driverBalanceEntries.orderId, saved.map((order) => order.id)))).toHaveLength(0);
    expect((await db.select({ balance: drivers.balanceAmount }).from(drivers).where(eq(drivers.id, driverId)))[0]!.balance).toBe(balanceBefore);
    expect(await db.select().from(auditLogs).where(and(eq(auditLogs.correlationId, 'arsip-' + tag), eq(auditLogs.action, 'import.applied')))).toHaveLength(3);

    const again = await importOrderArchive(db, noFiles, { csv: toCsv(HEADERS, [...good, row(6)]), actorUserId: ownerId, execute: true });
    expect(again.report.summary).toMatchObject({ skip: 5, new: 1, error: 0 });
    expect(again.written).toBe(1);
  });

  it('reset data uji coba mempertahankan order arsip impor beserta event-nya', async () => {
    const counts = async () => (await db.execute(sql`select
      (select count(*)::int from orders where source = 'ADMIN_INPUT' and coalesce(pricing_snapshot->>'imported', '') = 'true') as archive,
      (select count(*)::int from orders) as total`)) as unknown as { archive: number; total: number }[];
    const [before] = await counts();
    expect(before!.archive).toBeGreaterThanOrEqual(6);
    const report = await runTrialReset(db, { startDate: '2027-01-01', openingBalance: 0, execute: false });
    const rowOf = (prefix: string) => report.rows.find(([label]) => label.startsWith(prefix))?.[1];
    expect(rowOf('orders')).toBe(before!.total - before!.archive);
    expect(rowOf('order arsip impor')).toBe(before!.archive);
    expect(report.rows.some(([label]) => label.startsWith('pemeriksaan akhir'))).toBe(true);
    // Simulasi dibatalkan: tidak ada yang berubah.
    expect((await counts())[0]).toEqual(before);
  });
});

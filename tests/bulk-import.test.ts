import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq, isNull } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { additionalCharges, areas, auditLogs, commissionRules, driverFeeRules, driverBalanceEntries, drivers, orders, geofenceConfigs, operatingHours, outlets, products, ratingConfigs, rewardRules, serviceTypes, setupCharges } from '../src/db/schema.js';
import { parseDateTimeWib } from '../src/modules/import/sheets.js';
import { parseCsv, parseNumber, parseClock, parseStatus, toCsv } from '../src/modules/import/csv.js';
import { authHeader, createActor, createArea, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig } from './helpers.js';

describe('Import date reader', () => {
  it('reads day-first and ISO dates as Jakarta time and rejects impossible dates', () => {
    expect(parseDateTimeWib('2026-10-05 14:30')!.toISOString()).toBe('2026-10-05T07:30:00.000Z');
    expect(parseDateTimeWib('05/10/2026 14:30')!.toISOString()).toBe('2026-10-05T07:30:00.000Z');
    expect(parseDateTimeWib('15-03-2025')!.toISOString()).toBe('2025-03-14T17:00:00.000Z');
    expect(parseDateTimeWib('31/02/2026')).toBeNull();
    expect(parseDateTimeWib('besok')).toBeNull();
  });
});

describe('CSV reader', () => {
  it('reads quotes, CRLF, BOM and the semicolon separator', () => {
    const table = parseCsv('﻿Nama;Harga\r\n"Nasi; goreng ""spesial""";18.000\r\n\r\nEs teh;5000\r\n');
    expect(table.headers).toEqual(['Nama', 'Harga']);
    expect(table.rows.map((row) => row.cells)).toEqual([['Nasi; goreng "spesial"', '18.000'], ['Es teh', '5000']]);
    expect(table.rows[1]!.line).toBe(4);
  });
  it('keeps line breaks inside quoted cells and rejects broken quotes', () => {
    expect(parseCsv('a,b\n"x\ny",z').rows[0]!.cells).toEqual(['x\ny', 'z']);
    expect(() => parseCsv('a,b\n"x,z')).toThrow();
    expect(() => parseCsv('   ')).toThrow();
  });
  it('limits a file to 5000 data rows', () => {
    expect(() => parseCsv('a\n' + Array.from({ length: 5001 }, (_, index) => String(index)).join('\n'))).toThrow(/5000/);
    expect(parseCsv('a\n' + Array.from({ length: 5000 }, (_, index) => String(index)).join('\n')).rows).toHaveLength(5000);
  });
  it('ignores the empty rows spreadsheets append (only separators or spaces)', () => {
    const table = parseCsv('A,B,C\n1,2,3\n' + ',,\n'.repeat(6000) + ' , ,\n4,5,6\n');
    expect(table.rows.map((row) => row.cells)).toEqual([['1', '2', '3'], ['4', '5', '6']]);
    expect(table.rows[1]!.line).toBe(6004);
  });
  it('keeps a row that has data in only one column', () => {
    expect(parseCsv('A,B\n,x\n').rows.map((row) => row.cells)).toEqual([['', 'x']]);
  });
  it('reads Indonesian numbers, statuses and clock times', () => {
    expect(parseNumber('Rp 14.000', 'money')).toBe(14000);
    expect(parseNumber('14,000', 'money')).toBe(14000);
    expect(parseNumber('14000.00', 'money')).toBe(14000);
    expect(parseNumber('1.500.000', 'money')).toBe(1500000);
    expect(parseNumber('0,3', 'decimal')).toBe(0.3);
    expect(parseNumber('-7.123', 'decimal')).toBe(-7.123);
    expect(parseNumber('112,4170', 'decimal')).toBeCloseTo(112.417);
    expect(parseNumber('abc', 'money')).toBeNull();
    expect(parseStatus('Aktif')).toBe('ACTIVE');
    expect(parseStatus('Nonaktif')).toBe('INACTIVE');
    expect(parseStatus('')).toBeUndefined();
    expect(parseStatus('mungkin')).toBeNull();
    expect(parseClock('7:05')).toBe('07:05');
    expect(parseClock('25:00')).toBeNull();
    expect(parseClock('07:05:00')).toBe('07:05');
  });
  it('writes CSV that reads back the same', () => {
    const text = toCsv(['A', 'B'], [['x,y', 'say "hi"']]);
    expect(parseCsv(text).rows[0]!.cells).toEqual(['x,y', 'say "hi"']);
  });
});

const databaseUrl = requireTestDatabase();

describe.skipIf(!databaseUrl)('Bulk import: preview, apply, permissions', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  const db = resources.db;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let owner: { userId: string; token: string };
  let plainOwner: { userId: string; token: string };
  let ops: { token: string };
  let finance: { token: string };
  let driver: { token: string };
  let areaCode = '';
  let areaId = '';
  const tag = Date.now().toString(36);

  const call = (url: string, token: string, payload: unknown, headers: Record<string, string> = {}) =>
    app.inject({ method: 'POST', url: '/api/v1/admin/import/' + url, headers: { ...authHeader(token), 'content-type': 'application/json', ...headers }, payload: JSON.stringify(payload) });
  const preview = async (sheet: string, csv: string, token = owner.token) => call(sheet + '/preview', token, { csv });
  const apply = async (sheet: string, csv: string, token = owner.token) => call(sheet + '/apply', token, { csv }, idem());
  const summaryOf = (response: { json: () => { data: { summary: Record<string, number> } } }) => response.json().data.summary;

  beforeAll(async () => {
    await prepareDatabase(db);
    areaId = await createArea(db, 'IMP');
    areaCode = (await db.select().from(areas).where(eq(areas.id, areaId)))[0]!.code;
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3021));
    owner = await createActor(db, 'OWNER', 'Owner Impor', { type: 'GLOBAL' }, { elevated: true });
    plainOwner = await createActor(db, 'OWNER', 'Owner Biasa Impor');
    ops = await createActor(db, 'OPS_ADMIN', 'Ops Impor');
    finance = await createActor(db, 'FINANCE_ADMIN', 'Finance Impor', { type: 'GLOBAL' }, { elevated: true });
    driver = await createDriver(db, areaId);
  });
  afterAll(async () => {
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('lists the sheets with what each account may use, and refuses drivers', async () => {
    const asOwner = (await app.inject({ method: 'GET', url: '/api/v1/admin/import/sheets', headers: authHeader(owner.token) })).json().data as { key: string; allowed: boolean; columns: { name: string }[]; example: string[][] }[];
    expect(asOwner).toHaveLength(17);
    expect(asOwner.find((sheet) => sheet.key === 'produk')!.allowed).toBe(true);
    expect(asOwner.find((sheet) => sheet.key === 'rates')!.allowed).toBe(true);
    expect(asOwner.find((sheet) => sheet.key === 'rates')!.columns.map((column) => column.name)).toEqual(['Area', 'Region', 'Tipe', 'Ongkir']);
    const asFinance = (await app.inject({ method: 'GET', url: '/api/v1/admin/import/sheets', headers: authHeader(finance.token) })).json().data as { key: string; allowed: boolean }[];
    expect(asFinance.find((sheet) => sheet.key === 'fin-iuran')!.allowed).toBe(true);
    expect(asFinance.find((sheet) => sheet.key === 'produk')!.allowed).toBe(false);
    expect((await app.inject({ method: 'GET', url: '/api/v1/admin/import/sheets', headers: authHeader(ops.token) })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: '/api/v1/admin/import/sheets', headers: authHeader(driver.token) })).statusCode).toBe(403);
    expect((await app.inject('/api/v1/admin/import/sheets')).statusCode).toBe(401);
  });

  it('imports products: preview writes nothing, apply creates, a second run is all "same", edits change', async () => {
    const csv = toCsv(['Nama_Produk', 'Tipe', 'Kategori', 'SKU', 'Satuan', 'Harga', 'Deskripsi', 'Status', 'Urutan'], [
      ['Nasi Goreng ' + tag, 'FOOD', 'Makanan', 'NG-' + tag, 'Porsi', 'Rp 18.000', '', 'Aktif', '1'],
      ['Sabun ' + tag, 'SHOP', '', '', '', '7500', '', 'Nonaktif', ''],
    ]);
    const first = await preview('produk', csv, owner.token);
    expect(first.statusCode).toBe(200);
    expect(summaryOf(first)).toMatchObject({ new: 2, error: 0 });
    expect(await db.select().from(products).where(eq(products.nameNormalized, 'nasi goreng ' + tag))).toHaveLength(0);

    const applied = await apply('produk', csv, owner.token);
    expect(applied.statusCode).toBe(200);
    expect(applied.json().data.applied).toBe(true);
    const [nasi] = await db.select().from(products).where(eq(products.nameNormalized, 'nasi goreng ' + tag));
    expect(nasi).toMatchObject({ price: 18000, productType: 'FOOD', unit: 'Porsi', status: 'ACTIVE' });
    const [sabun] = await db.select().from(products).where(eq(products.nameNormalized, 'sabun ' + tag));
    expect(sabun).toMatchObject({ productType: 'GOODS', status: 'INACTIVE', unit: 'Pcs' });

    expect(summaryOf(await preview('produk', csv, owner.token))).toMatchObject({ same: 2, new: 0, change: 0 });

    const edited = csv.replace('Rp 18.000', '19.500');
    const change = await preview('produk', edited, owner.token);
    expect(summaryOf(change)).toMatchObject({ change: 1, same: 1 });
    expect(change.json().data.rows[0].changes[0]).toContain('Harga');
    await apply('produk', edited, owner.token);
    const [after] = await db.select().from(products).where(eq(products.nameNormalized, 'nasi goreng ' + tag));
    expect(after!.price).toBe(19500);

    const audit = await db.select().from(auditLogs).where(eq(auditLogs.action, 'import.applied'));
    expect(audit.some((entry) => (entry.afterData as { sheet?: string }).sheet === 'produk')).toBe(true);
  });

  it('saves nothing when any row has an error, and reports every problem row', async () => {
    const csv = toCsv(['Nama_Produk', 'Tipe', 'Harga'], [['Produk Baik ' + tag, 'FOOD', '1000'], ['Produk Rusak ' + tag, 'FOOD', 'banyak'], ['Produk Baik ' + tag, 'FOOD', '1000']]);
    const report = await preview('produk', csv, owner.token);
    expect(report.statusCode).toBe(200);
    expect(summaryOf(report)).toMatchObject({ new: 1, error: 2 });
    const rows = report.json().data.rows as { line: number; status: string; message?: string }[];
    expect(rows[1]!.message).toContain('Harga');
    expect(rows[2]!.message).toContain('ganda');
    const refused = await apply('produk', csv, owner.token);
    expect(refused.statusCode).toBe(422);
    expect(refused.json().error.code).toBe('IMPORT_HAS_ERRORS');
    expect(await db.select().from(products).where(eq(products.nameNormalized, 'produk baik ' + tag))).toHaveLength(0);
  });

  it('rejects files with missing columns and unknown sheets', async () => {
    const missing = await preview('produk', 'Nama_Produk,Tipe\nX,FOOD\n', owner.token);
    expect(missing.statusCode).toBe(400);
    expect(missing.json().error.code).toBe('IMPORT_MISSING_COLUMNS');
    expect((await preview('tidak-ada', 'a\n1\n', owner.token)).statusCode).toBe(404);
  });

  it('imports outlets by area code and matches them again by name', async () => {
    const csv = toCsv(['Area', 'Nama', 'Jenis_Layanan', 'Alamat', 'Latitude', 'Longitude', 'Region_Ongkir', 'Status'], [[areaCode, 'Warung ' + tag, 'FOOD', 'Jl. Veteran 12, Lamongan', '-7,1180', '112,4170', 'Lamongan Kota', 'Aktif']]);
    expect(summaryOf(await preview('outlet', csv, owner.token))).toMatchObject({ new: 1 });
    expect((await apply('outlet', csv, owner.token)).statusCode).toBe(200);
    const [row] = await db.select().from(outlets).where(and(eq(outlets.areaId, areaId), isNull(outlets.deletedAt)));
    expect(row).toMatchObject({ name: 'Warung ' + tag, regionName: 'Lamongan Kota' });
    expect(Number(row!.latitude)).toBeCloseTo(-7.118, 3);
    expect(summaryOf(await preview('outlet', csv, owner.token))).toMatchObject({ same: 1 });
    const unknownArea = toCsv(['Area', 'Nama', 'Alamat'], [['ZZZ-9', 'X', 'Jl. Contoh']]);
    expect(summaryOf(await preview('outlet', unknownArea, owner.token))).toMatchObject({ error: 1 });
  });

  it('imports tariffs with the right permissions and elevation', async () => {
    const csv = toCsv(['Area', 'Region', 'Tipe', 'Ongkir'], [[areaCode, 'Kecamatan A ' + tag, 'LAMKOT', '10.000'], [areaCode, 'Kecamatan A ' + tag, 'NO LAMKOT', 'Rp 14.000']]);
    expect((await preview('rates', csv, ops.token)).statusCode).toBe(403);
    expect(summaryOf(await preview('rates', csv, plainOwner.token))).toMatchObject({ new: 2 });
    const refused = await apply('rates', csv, plainOwner.token);
    expect(refused.statusCode).toBe(403);
    expect(refused.json().error.code).toBe('ELEVATION_REQUIRED');
    expect(await db.select().from(setupCharges).where(eq(setupCharges.areaId, areaId))).toHaveLength(0);

    expect((await apply('rates', csv)).statusCode).toBe(200);
    const stored = await db.select().from(setupCharges).where(eq(setupCharges.areaId, areaId));
    expect(stored.map((row) => [row.tariffType, row.amount]).sort()).toEqual([['LAMKOT', 10000], ['NO_LAMKOT', 14000]]);
    expect(summaryOf(await preview('rates', csv))).toMatchObject({ same: 2 });

    const changed = csv.replace('10.000', '11000');
    expect(summaryOf(await preview('rates', changed))).toMatchObject({ change: 1, same: 1 });
    await apply('rates', changed);
    expect((await db.select().from(setupCharges).where(and(eq(setupCharges.areaId, areaId), eq(setupCharges.tariffType, 'LAMKOT'))))[0]!.amount).toBe(11000);
  });

  it('imports a full-size tariff file (thousands of rows, with trailing empty rows) in one go', { timeout: 180_000 }, async () => {
    const count = 3000;
    const rows = Array.from({ length: count }, (_, index) => [areaCode, 'Desa Besar ' + tag + ' ' + index, index % 2 ? 'LAMKOT' : 'NO LAMKOT', String(8000 + (index % 50) * 100)]);
    const csv = toCsv(['Area', 'Region', 'Tipe', 'Ongkir'], rows) + ',,,\r\n'.repeat(4000);
    const started = Date.now();
    const report = await preview('rates', csv);
    expect(report.statusCode).toBe(200);
    expect(summaryOf(report)).toMatchObject({ new: count, error: 0 });
    const applied = await apply('rates', csv);
    expect(applied.statusCode).toBe(200);
    expect(summaryOf(applied)).toMatchObject({ new: count });
    console.info('bulk rates: ' + count + ' rows preview+apply in ' + (Date.now() - started) + ' ms');
    expect(summaryOf(await preview('rates', csv))).toMatchObject({ same: count });
  });

  it('updates hundreds of existing tariffs in one batched apply, not one query per row', async () => {
    const count = 300;
    const rows = Array.from({ length: count }, (_, index) => [areaCode, 'Desa Batch ' + tag + ' ' + index, 'LAMKOT', '9000']);
    const csv = toCsv(['Area', 'Region', 'Tipe', 'Ongkir'], rows);
    expect(summaryOf(await apply('rates', csv))).toMatchObject({ new: count });
    const before = await db.select().from(auditLogs).where(eq(auditLogs.action, 'master.setup_charge.updated'));

    const changed = toCsv(['Area', 'Region', 'Tipe', 'Ongkir'], rows.map((row) => [row[0]!, row[1]!, row[2]!, '9500']));
    const report = await apply('rates', changed);
    expect(report.statusCode).toBe(200);
    expect(summaryOf(report)).toMatchObject({ change: count });
    const stored = await db.select({ amount: setupCharges.amount }).from(setupCharges).where(and(eq(setupCharges.areaId, areaId), eq(setupCharges.regionName, 'Desa Batch ' + tag + ' 0')));
    expect(stored.every((row) => row.amount === 9500)).toBe(true);
    const after = await db.select().from(auditLogs).where(eq(auditLogs.action, 'master.setup_charge.updated'));
    expect(after.length - before.length).toBe(count);
    expect(summaryOf(await preview('rates', changed))).toMatchObject({ same: count });
  });

  it('downloads the current data as an editable template for rates and layanan, not a blank example', async () => {
    const csv = toCsv(['Area', 'Region', 'Tipe', 'Ongkir'], [[areaCode, 'Kecamatan Template ' + tag, 'LAMKOT', '12000']]);
    await apply('rates', csv);
    const ratesCurrent = await app.inject({ method: 'GET', url: '/api/v1/admin/import/rates/current', headers: authHeader(owner.token) });
    expect(ratesCurrent.statusCode).toBe(200);
    const ratesRows = ratesCurrent.json().data.rows as string[][];
    expect(ratesRows.some((row) => row[1] === 'Kecamatan Template ' + tag && row[3] === '12000')).toBe(true);
    // Re-uploading exactly what was downloaded must report every row as unchanged (scoped to this test's own
    // rows -- the sheet also carries thousands of rows from other tests in this file, past the 5000-row import cap).
    const ownRows = ratesRows.filter((row) => row[1]!.includes(tag));
    const reuploaded = toCsv(['Area', 'Region', 'Tipe', 'Ongkir'], ownRows);
    expect(summaryOf(await preview('rates', reuploaded))).toMatchObject({ error: 0 });

    const layananCurrent = await app.inject({ method: 'GET', url: '/api/v1/admin/import/layanan/current', headers: authHeader(owner.token) });
    expect(layananCurrent.statusCode).toBe(200);
    const layananRows = layananCurrent.json().data.rows as string[][];
    expect(layananRows.length).toBeGreaterThan(0);
    const reuploadedLayanan = toCsv(['ID_Layanan', 'Nama_Layanan', 'Ratio', 'Minimal', 'Komisi', 'Status'], layananRows);
    expect(summaryOf(await preview('layanan', reuploadedLayanan))).toMatchObject({ error: 0, change: 0 });

    // A sheet without currentRows still falls back to an empty list, so the frontend keeps using its static example.
    const outletCurrent = await app.inject({ method: 'GET', url: '/api/v1/admin/import/outlet/current', headers: authHeader(owner.token) });
    expect(outletCurrent.json().data.rows).toEqual([]);
  });

  it('replays the same idempotency key and requires one', async () => {
    const csv = toCsv(['Area', 'Region', 'Tipe', 'Ongkir'], [[areaCode, 'Kecamatan B ' + tag, 'LAMKOT', '9000']]);
    const key = { 'idempotency-key': 'import-' + tag + '-replay' };
    const first = await call('rates/apply', owner.token, { csv }, key);
    const second = await call('rates/apply', owner.token, { csv }, key);
    expect(first.statusCode).toBe(200);
    expect(second.headers['idempotent-replayed']).toBe('true');
    expect((await db.select().from(setupCharges).where(and(eq(setupCharges.areaId, areaId), eq(setupCharges.regionName, 'Kecamatan B ' + tag))))).toHaveLength(1);
    expect((await call('rates/apply', owner.token, { csv })).statusCode).toBe(400);
  });

  it('imports operating hours and geofence for an area', async () => {
    const hours = toCsv(['Area', 'Jam_Buka', 'Jam_Tutup', 'Jam_Malam_Mulai', 'Jam_Malam_Selesai'], [[areaCode, '6:30', '21:30', '18:30', '21:30']]);
    expect((await apply('charge-rules', hours)).statusCode).toBe(200);
    const [row] = await db.select().from(operatingHours).where(eq(operatingHours.areaId, areaId));
    expect(row).toMatchObject({ opensAt: '06:30', closesAt: '21:30', nightStartsAt: '18:30' });
    expect(summaryOf(await preview('charge-rules', hours))).toMatchObject({ same: 1 });

    const fence = toCsv(['Area', 'Nama_Pusat', 'Latitude_Pusat', 'Longitude_Pusat', 'Radius_Maksimal_Meter', 'Geofence_Status'], [[areaCode, 'Pusat ' + tag, '-7,1187', '112,4170', '5000', 'Aktif']]);
    expect((await apply('system-config', fence)).statusCode).toBe(200);
    const [stored] = await db.select().from(geofenceConfigs).where(and(eq(geofenceConfigs.areaId, areaId), eq(geofenceConfigs.status, 'ACTIVE')));
    expect(stored).toMatchObject({ radiusM: 5000, enforced: true });
    const tooSmall = fence.replace('5000', '10');
    expect(summaryOf(await preview('system-config', tooSmall))).toMatchObject({ error: 1 });
  });

  it('updates services, extra charges, loyalty, rating and finance rules, then restores them', async () => {
    const [service] = await db.select().from(serviceTypes).where(eq(serviceTypes.code, 'ED_SEND'));
    const commission = Number((await db.select().from(commissionRules).where(and(eq(commissionRules.serviceTypeId, service!.id), eq(commissionRules.status, 'ACTIVE'))))[0]!.percent);
    const [order] = await db.select().from(additionalCharges).where(eq(additionalCharges.code, 'ORDER'));
    const [loyalty] = await db.select().from(rewardRules).where(eq(rewardRules.code, 'FREE_SHIPPING_LOYALTY'));
    const [rating] = await db.select().from(ratingConfigs).limit(1);
    const dues = (await db.select().from(driverFeeRules).where(eq(driverFeeRules.code, 'DAILY_DUES')))[0]!;
    const penalty = (await db.select().from(driverFeeRules).where(eq(driverFeeRules.code, 'DAILY_PENALTY')))[0]!;
    const bpjs = (await db.select().from(driverFeeRules).where(eq(driverFeeRules.code, 'BPJSTK_DAILY')))[0]!;

    const layananCsv = (minimal: number) => toCsv(['ID_Layanan', 'Nama_Layanan', 'Minimal', 'Komisi', 'Form_Order'], [[service!.code, service!.name, String(minimal), '12', 'x']]);
    const biayaCsv = (minimum: number) => toCsv(['ID_Biaya', 'Nama_Biaya', 'Jumlah_Minimal', 'Rasio_Persen'], [['BYT-001', order!.name, String(minimum), String(Number(order!.ratioPercent) / 100)]]);
    const loyaltyCsv = (percent: number) => toCsv(['Nama_Program', 'Min_Transaksi', 'Rentang_Hari', 'Persen_Reward', 'Minimal_Kelipatan', 'Status'], [['Program lama', '99', '99', '1', '1', 'Nonaktif'], [loyalty!.name, String(loyalty!.minOrders), String(loyalty!.windowDays), String(percent), String(loyalty!.roundTo), 'Aktif']]);
    const ratingCsv = (weights: [number, number, number]) => toCsv(['Periode_Hari', 'Bobot_Pelanggan', 'Bobot_Performa', 'Bobot_Profesionalitas', 'Target_Hari_ON_BID', 'Target_Order', 'Status'], [[String(rating!.periodDays), ...weights.map(String), String(rating!.targetOnBidDays), String(rating!.targetOrders), 'Aktif']]);
    const finApply = async (sheet: string, csv: string) => (await apply(sheet, csv, finance.token)).statusCode;

    // Every one of these sheets mutates GLOBAL master/finance data that every other test file also reads (commission,
    // charges, loyalty, rating weights, driver fees) — if an assertion below throws, the `finally` still restores it,
    // so a single failure here can never leave the rest of the suite computing against half-changed defaults.
    try {
      const unknown = await preview('layanan', toCsv(['ID_Layanan'], [['LYN-001']]));
      expect(summaryOf(unknown)).toMatchObject({ error: 1 });
      expect(unknown.json().data.rows[0].message).toContain('ED_SEND');
      expect(summaryOf(await preview('layanan', layananCsv(service!.minimumFare + 500)))).toMatchObject({ change: 1 });
      expect((await apply('layanan', layananCsv(service!.minimumFare + 500))).statusCode).toBe(200);
      expect((await db.select().from(serviceTypes).where(eq(serviceTypes.id, service!.id)))[0]!.minimumFare).toBe(service!.minimumFare + 500);
      expect(Number((await db.select().from(commissionRules).where(and(eq(commissionRules.serviceTypeId, service!.id), eq(commissionRules.status, 'ACTIVE'))))[0]!.percent)).toBe(12);

      expect(summaryOf(await preview('biaya', biayaCsv(order!.minimumAmount)))).toMatchObject({ same: 1 });
      expect((await apply('biaya', biayaCsv(order!.minimumAmount + 100))).statusCode).toBe(200);
      expect((await db.select().from(additionalCharges).where(eq(additionalCharges.code, 'ORDER')))[0]!.minimumAmount).toBe(order!.minimumAmount + 100);

      const loyaltyPreview = await preview('loyalty', loyaltyCsv(Number(loyalty!.rewardPercent) + 1));
      expect(summaryOf(loyaltyPreview)).toMatchObject({ change: 1, skip: 1 });
      expect((await apply('loyalty', loyaltyCsv(Number(loyalty!.rewardPercent) + 1))).statusCode).toBe(200);

      expect(summaryOf(await preview('rating', ratingCsv([50, 50, 50])))).toMatchObject({ error: 1 });
      expect((await apply('rating', ratingCsv([30, 40, 30]))).statusCode).toBe(200);
      expect((await db.select().from(ratingConfigs).limit(1))[0]).toMatchObject({ weightCustomer: 30, weightPerformance: 40, weightProfessional: 30 });

      expect(await finApply('fin-iuran', toCsv(['Nominal_Iuran', 'Status'], [[String(dues.amount + 1000), 'Aktif']]))).toBe(200);
      expect(await finApply('fin-bpjstk', toCsv(['Nominal_Harian', 'Status'], [[String(bpjs.amount + 500), 'Aktif']]))).toBe(200);
      expect(await finApply('fin-denda', toCsv(['Min_Order', 'Min_Ongkir', 'Nominal_Denda', 'Status'], [[String((penalty.minOrders ?? 0) + 1), String(penalty.minDeliveryTotal ?? 0), String(penalty.amount), 'Aktif']]))).toBe(200);
      const fees = new Map((await db.select().from(driverFeeRules)).map((row) => [row.code, row]));
      expect(fees.get('DAILY_DUES')!.amount).toBe(dues.amount + 1000);
      expect(fees.get('BPJSTK_DAILY')!.amount).toBe(bpjs.amount + 500);
      expect(fees.get('DAILY_PENALTY')).toMatchObject({ minOrders: (penalty.minOrders ?? 0) + 1, amount: penalty.amount });
      // Finance may not touch master data sheets; Ops may not touch finance sheets.
      expect((await apply('rating', ratingCsv([40, 35, 25]), finance.token)).statusCode).toBe(403);
      expect((await preview('fin-iuran', toCsv(['Nominal_Iuran'], [['1']]), ops.token)).statusCode).toBe(403);
    } finally {
      // Restore every value so other suites keep their defaults, even if an assertion above just threw.
      await apply('layanan', toCsv(['ID_Layanan', 'Minimal'], [[service!.code, String(service!.minimumFare)]]));
      await apply('layanan', toCsv(['ID_Layanan', 'Komisi'], [[service!.code, String(commission)]]));
      await apply('biaya', biayaCsv(order!.minimumAmount));
      await apply('loyalty', loyaltyCsv(Number(loyalty!.rewardPercent)));
      await apply('rating', ratingCsv([rating!.weightCustomer, rating!.weightPerformance, rating!.weightProfessional]));
      await apply('fin-iuran', toCsv(['Nominal_Iuran', 'Status'], [[String(dues.amount), dues.status === 'ACTIVE' ? 'Aktif' : 'Nonaktif']]), finance.token);
      await apply('fin-bpjstk', toCsv(['Nominal_Harian', 'Status'], [[String(bpjs.amount), bpjs.status === 'ACTIVE' ? 'Aktif' : 'Nonaktif']]), finance.token);
      await apply('fin-denda', toCsv(['Min_Order', 'Min_Ongkir', 'Nominal_Denda', 'Status'], [[String(penalty.minOrders ?? 0), String(penalty.minDeliveryTotal ?? 0), String(penalty.amount), penalty.status === 'ACTIVE' ? 'Aktif' : 'Nonaktif']]), finance.token);
    }
    const restored = new Map((await db.select().from(driverFeeRules)).map((row) => [row.code, row]));
    expect(restored.get('DAILY_DUES')!.amount).toBe(dues.amount);
    expect(restored.get('DAILY_PENALTY')!.minOrders).toBe(penalty.minOrders);
    expect((await db.select().from(ratingConfigs).limit(1))[0]!.weightCustomer).toBe(rating!.weightCustomer);
    expect(Number((await db.select().from(commissionRules).where(and(eq(commissionRules.serviceTypeId, service!.id), eq(commissionRules.status, 'ACTIVE'))))[0]!.percent)).toBe(commission);
  });

  it('reads Charge and Driver_Rewards: Charge is reported as not imported, reward levels are created by name', async () => {
    const charge = toCsv(['ID_Charge', 'Layanan', 'Satuan', 'Qty', 'Rasio', 'Status'], [['CHG-1', 'Cak Kilat', 'Order', '1', '0,3', 'Aktif']]);
    const report = await preview('charge', charge);
    expect(summaryOf(report)).toMatchObject({ skip: 1, error: 0 });
    const refused = await apply('charge', charge);
    expect(refused.statusCode).toBe(422);
    expect(refused.json().error.code).toBe('IMPORT_NOT_SUPPORTED');

    const rewards = toCsv(['Nama_Level', 'Min_Transaksi', 'Min_Total_Ongkir', 'Persen_Reward', 'Status'], [['Level Uji ' + tag, '12', '0', '6,5', 'Aktif'], ['Level Kosong ' + tag, '0', '0', '5', 'Aktif']]);
    const rewardPreview = await preview('driver-rewards', rewards, finance.token);
    expect(summaryOf(rewardPreview)).toMatchObject({ new: 1, error: 1 });
    expect((await apply('driver-rewards', rewards, finance.token)).statusCode).toBe(422);
    const single = toCsv(['Nama_Level', 'Min_Transaksi', 'Min_Total_Ongkir', 'Persen_Reward', 'Status'], [['Level Uji ' + tag, '12', '0', '6,5', 'Aktif']]);
    expect((await apply('driver-rewards', single, finance.token)).statusCode).toBe(200);
    expect(summaryOf(await preview('driver-rewards', single, finance.token))).toMatchObject({ same: 1 });
  });

  it('lets only the Owner change driver IDs and join dates, and reports clashes', async () => {
    const target = await createDriver(db, areaId);
    const other = await createDriver(db, areaId);
    const [before] = await db.select().from(drivers).where(eq(drivers.id, target.driverId));
    const [otherRow] = await db.select().from(drivers).where(eq(drivers.id, other.driverId));
    const headers = ['ID_Driver', 'Nama_Driver', 'Nama_Stay', 'ID_Driver_Baru', 'Tanggal_Bergabung'];
    const newCode = 'IMP-' + tag.toUpperCase();
    const csv = toCsv(headers, [[before!.driverCode, '', 'Stay' + tag, newCode, '15/03/2025']]);
    expect((await preview('driver', csv, ops.token)).statusCode).toBe(403);
    const clash = await preview('driver', toCsv(headers, [[before!.driverCode, '', '', otherRow!.driverCode, '']]));
    expect(summaryOf(clash)).toMatchObject({ error: 1 });
    expect(summaryOf(await preview('driver', toCsv(headers, [['TIDAK-ADA', '', '', 'X-1', '']])))).toMatchObject({ error: 1 });
    expect((await apply('driver', csv)).statusCode).toBe(200);
    const [after] = await db.select().from(drivers).where(eq(drivers.id, target.driverId));
    expect(after!.driverCode).toBe(newCode);
    expect(after!.joinedAt.toISOString()).toBe('2025-03-14T17:00:00.000Z');
    expect(after!.username).toBe('Stay' + tag);
    expect(summaryOf(await preview('driver', toCsv(headers, [[otherRow!.driverCode, '', 'stay' + tag, '', '']])))).toMatchObject({ error: 1 });
    expect(after!.balanceAmount).toBe(before!.balanceAmount);
    expect(summaryOf(await preview('driver', toCsv(headers, [[newCode, '', 'Stay' + tag, '', '2025-03-15']])))).toMatchObject({ same: 1 });
  });

  it('imports historical orders as an archive: reports see them, balances and ledger do not change, rerun skips', async () => {
    const worker = await createDriver(db, areaId);
    const [driverRow] = await db.select().from(drivers).where(eq(drivers.id, worker.driverId));
    const [service] = await db.select().from(serviceTypes);
    const whatsapp = '08' + (Date.now() % 1_000_000_000).toString().padStart(9, '1');
    const headers = ['Kode_Order', 'Tanggal_Order', 'Tanggal_Selesai', 'Status', 'ID_Driver', 'Nama_Pelanggan', 'WhatsApp', 'Layanan', 'Area', 'Subtotal', 'Ongkir', 'Biaya_Tambahan', 'Diskon', 'Total', 'Persen_Komisi'];
    const code = 'LAMA-' + tag;
    const good = ['2026-10-05 14:30', '2026-10-05 15:10', 'Selesai', driverRow!.driverCode, 'Budi Impor', whatsapp, service!.code, areaCode, '36.000', '8.000', '0', '0', '44000', '20'];
    const csv = toCsv(headers, [[code + '-1', ...good], [code + '-2', '05/10/2026 16:00', '', 'Batal', driverRow!.driverCode, 'Budi Impor', '+62' + whatsapp.slice(1), service!.code, areaCode, '0', '8000', '0', '0', '', '']]);
    expect((await preview('order', csv, ops.token)).statusCode).toBe(403);
    const bad = await preview('order', toCsv(headers, [[code + '-x', ...good.slice(0, 12), '99999', '20']]));
    expect(summaryOf(bad)).toMatchObject({ error: 1 });
    expect(summaryOf(await preview('order', csv))).toMatchObject({ new: 2, error: 0 });
    expect(await db.select().from(orders).where(eq(orders.orderCode, code + '-1'))).toHaveLength(0);

    expect((await apply('order', csv)).statusCode).toBe(200);
    const rows = await db.select().from(orders).where(eq(orders.assignedDriverId, worker.driverId));
    expect(rows.map((row) => row.status).sort()).toEqual(['CANCELLED', 'COMPLETED']);
    const done = rows.find((row) => row.status === 'COMPLETED')!;
    expect(done).toMatchObject({ totalAmount: 44000, deliveryFeeAmount: 8000, commissionAmount: 1600, customerWhatsappSnapshot: '+62' + whatsapp.slice(1) });
    expect(done.completedAt!.toISOString()).toBe('2026-10-05T08:10:00.000Z');
    expect(rows.every((row) => row.customerId === done.customerId)).toBe(true);
    const [afterDriver] = await db.select().from(drivers).where(eq(drivers.id, worker.driverId));
    expect(afterDriver!.balanceAmount).toBe(driverRow!.balanceAmount);
    expect(await db.select().from(driverBalanceEntries).where(eq(driverBalanceEntries.orderId, done.id))).toHaveLength(0);
    expect(summaryOf(await preview('order', csv))).toMatchObject({ skip: 2, new: 0 });
  });

  it('adds resigned drivers without a login so their old orders can be imported', async () => {
    const headers = ['ID_Driver', 'Nama_Driver', 'Status', 'WhatsApp', 'Area', 'Nama_Stay', 'ID_Driver_Baru', 'Tanggal_Bergabung'];
    const code = 'RSG-' + tag.toUpperCase();
    const wa = '08' + ((Date.now() + 7) % 1_000_000_000).toString().padStart(9, '2');
    const csv = toCsv(headers, [[code, 'Andi Resign', 'Resign', wa, areaCode, 'Andi' + tag, '', '10/01/2025']]);
    expect(summaryOf(await preview('driver', toCsv(headers, [[code, 'Andi', 'Aktif', wa, areaCode, '', '', '']])))).toMatchObject({ error: 1 });
    expect(summaryOf(await preview('driver', toCsv(headers, [[code, 'Andi', 'Resign', '', areaCode, '', '', '']])))).toMatchObject({ error: 1 });
    expect(summaryOf(await preview('driver', csv))).toMatchObject({ new: 1, error: 0 });
    expect((await apply('driver', csv)).statusCode).toBe(200);
    const [created] = await db.select().from(drivers).where(eq(drivers.driverCode, code));
    expect(created).toMatchObject({ status: 'INACTIVE', balanceAmount: 0, username: 'Andi' + tag });
    expect(created!.joinedAt.toISOString()).toBe('2025-01-09T17:00:00.000Z');
    expect(summaryOf(await preview('driver', csv))).toMatchObject({ same: 1, error: 0 });
    const [service] = await db.select().from(serviceTypes);
    const orderCsv = toCsv(['Kode_Order', 'Tanggal_Order', 'Status', 'ID_Driver', 'Nama_Pelanggan', 'WhatsApp', 'Layanan', 'Area', 'Ongkir'], [['RSGO-' + tag, '2026-09-01 10:00', 'Selesai', code, 'Pelanggan Lama', '0812' + tag.replace(/\D/g, '').padEnd(7, '3').slice(0, 7), service!.code, areaCode, '6000']]);
    expect(summaryOf(await preview('order', orderCsv))).toMatchObject({ new: 1, error: 0 });
    const existing = toCsv(headers, [[code, 'Andi Resign', 'Aktif', '', '', '', '', '']]);
    expect(summaryOf(await preview('driver', existing))).toMatchObject({ error: 1 });
  });

  it('rejects the same new ID or Nama Stay asked by two rows, including a rename and a resigned driver', async () => {
    const a = await createDriver(db, areaId); const b = await createDriver(db, areaId);
    const [rowA] = await db.select().from(drivers).where(eq(drivers.id, a.driverId));
    const [rowB] = await db.select().from(drivers).where(eq(drivers.id, b.driverId));
    const headers = ['ID_Driver', 'Nama_Driver', 'Status', 'WhatsApp', 'Area', 'Nama_Stay', 'ID_Driver_Baru', 'Tanggal_Bergabung'];
    const same = 'DUP-' + tag.toUpperCase();
    const twoRenames = await preview('driver', toCsv(headers, [[rowA!.driverCode, '', '', '', '', '', same, ''], [rowB!.driverCode, '', '', '', '', '', same, '']]));
    expect(summaryOf(twoRenames)).toMatchObject({ change: 1, error: 1 });
    expect(JSON.stringify(twoRenames.json().data.rows)).toContain('sama dengan baris 2');
    const wa = '08' + ((Date.now() + 11) % 1_000_000_000).toString().padStart(9, '4');
    const renameVsResign = await preview('driver', toCsv(headers, [[rowA!.driverCode, '', '', '', '', 'Dup' + tag, same, ''], ['RSG2-' + tag.toUpperCase(), 'Lama', 'Resign', wa, areaCode, 'Dup' + tag, '', '']]));
    expect(summaryOf(renameVsResign)).toMatchObject({ error: 1 });
    expect(summaryOf(await preview('driver', toCsv(headers, [['RSG3-' + tag.toUpperCase(), 'Lama', 'Resign', wa, areaCode, '', '', ''], [rowA!.driverCode, '', '', '', '', '', 'RSG3-' + tag.toUpperCase(), '']])))).toMatchObject({ error: 1 });
  });
});

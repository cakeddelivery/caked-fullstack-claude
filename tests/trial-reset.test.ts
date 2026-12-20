import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { createDatabase } from '../src/db/client.js';
import * as schema from '../src/db/schema.js';
import { appSettings, companyAccounts, customers, driverBalanceEntries, drivers, gamePlayers, gameRuns, otherIncomes } from '../src/db/schema.js';
import { journalEntries } from '../src/modules/accounting/journal.js';
import { BOOKS_START_KEY, firstMonthFor } from '../src/modules/finance/books-start.js';
import { CLEAR_TABLES, KEEP_TABLES, runTrialReset, unclassifiedTables } from '../src/modules/maintenance/trial-reset.js';
import { taxAccrualOf } from '../src/modules/reports/accounting.js';
import { unpaidSalaryOf } from '../src/modules/reports/salary-accrual.js';
import { businessDate } from '../src/shared/time.js';
import { createCustomer, createDriver, prepareDatabase, requireTestDatabase } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe.skipIf(!databaseUrl)('Reset data uji coba untuk rilis resmi 1 Jan 2027', () => {
  const resources = createDatabase(databaseUrl!);
  const { db } = resources;
  let areaId = '';

  beforeAll(async () => { ({ areaId } = await prepareDatabase(db)); });
  afterAll(async () => { await resources.client.end({ timeout: 5 }); });

  it('setiap tabel di database tercatat sebagai dihapus atau dipertahankan (tabel baru tidak boleh terlewat)', async () => {
    expect(await unclassifiedTables(db)).toEqual([]);
    const both = CLEAR_TABLES.filter((table) => (KEEP_TABLES as readonly string[]).includes(table));
    expect(both).toEqual([]);
  });

  it('urutan hapus: tabel anak selalu sebelum induknya, dan tidak ada tabel yang dipertahankan menunjuk ke tabel yang dihapus', async () => {
    const edges = (await db.execute(sql`select conrelid::regclass::text as child, confrelid::regclass::text as parent from pg_constraint where contype = 'f' and conrelid <> confrelid`)) as unknown as { child: string; parent: string }[];
    const position = new Map<string, number>(CLEAR_TABLES.map((table, index) => [table, index]));
    const wrongOrder = edges.filter((edge) => position.has(edge.child) && position.has(edge.parent) && position.get(edge.child)! > position.get(edge.parent)!);
    expect(wrongOrder).toEqual([]);
    expect(edges.filter((edge) => position.has(edge.parent) && !position.has(edge.child))).toEqual([]);
  });

  it('simulasi: semua tabel transaksi kosong, saldo 0, pelanggan dipertahankan, dan tidak ada yang berubah sungguhan', async () => {
    const customer = await createCustomer(db);
    await db.insert(gamePlayers).values({ customerId: customer.customerId });
    await db.insert(gameRuns).values({ customerId: customer.customerId, month: '2026-12' });
    const driver = await createDriver(db, areaId, { balanceAmount: 500_000 });
    await db.insert(driverBalanceEntries).values({ driverId: driver.driverId, entryType: 'DEPOSIT', amount: 500_000, balanceAfter: 500_000, businessDate: businessDate(), description: 'Top-up uji' });
    await db.insert(otherIncomes).values({ kind: 'LAIN', amount: 1_000, incomeDate: businessDate() });
    const customersBefore = (await db.select({ total: sql<number>`count(*)::int` }).from(customers))[0]!.total;

    // Data uji ini dibersihkan lagi di akhir supaya laporan di tes lain tidak ikut berubah.
    try {
    const report = await runTrialReset(db, { startDate: '2027-01-01', openingBalance: 0, execute: false });
    const rowOf = (label: string) => report.rows.find(([name]) => name === label)?.[1] ?? -1;
    expect(rowOf('game_players')).toBeGreaterThanOrEqual(1);
    expect(rowOf('game_runs')).toBeGreaterThanOrEqual(1);
    expect(rowOf('driver_balance_entries')).toBeGreaterThanOrEqual(1);
    expect(rowOf('other_incomes')).toBeGreaterThanOrEqual(1);
    expect(rowOf('pelanggan (dipertahankan)')).toBe(customersBefore);

    // Dibatalkan: data uji tadi masih ada.
    expect((await db.select().from(gamePlayers).where(eq(gamePlayers.customerId, customer.customerId))).length).toBe(1);
    expect((await db.select({ balance: drivers.balanceAmount }).from(drivers).where(eq(drivers.id, driver.driverId)))[0]!.balance).toBe(500_000);
    } finally {
      await db.delete(otherIncomes).where(eq(otherIncomes.amount, 1_000));
      await db.delete(driverBalanceEntries).where(eq(driverBalanceEntries.driverId, driver.driverId));
      await db.update(drivers).set({ balanceAmount: 0 }).where(eq(drivers.id, driver.driverId));
      await db.delete(gameRuns).where(eq(gameRuns.customerId, customer.customerId));
      await db.delete(gamePlayers).where(eq(gamePlayers.customerId, customer.customerId));
    }
  });

  it('tetap selesai walau satu perintah melewati batas waktu koneksi biasa (menghapus file asli lambat karena kunci asing)', async () => {
    // Koneksi khusus dengan batas 300 ms dan pemicu yang menahan penghapusan 1 detik: tanpa pelepasan batas di dalam reset, ini gagal dengan "statement timeout".
    const strict = postgres(databaseUrl!, { max: 1, connection: { statement_timeout: 300 }, onnotice: () => undefined });
    const slowDb = drizzle(strict, { schema });
    await db.execute(sql`create or replace function trial_reset_slow_test() returns trigger language plpgsql as $$ begin perform pg_sleep(1); return null; end $$`);
    await db.execute(sql`create trigger trial_reset_slow_test before delete on other_incomes for each statement execute function trial_reset_slow_test()`);
    try {
      const report = await runTrialReset(slowDb as unknown as typeof db, { startDate: '2027-01-01', openingBalance: 0, execute: false });
      expect(report.rows.some(([label]) => label.startsWith('pemeriksaan akhir'))).toBe(true);
    } finally {
      await db.execute(sql`drop trigger if exists trial_reset_slow_test on other_incomes`);
      await db.execute(sql`drop function if exists trial_reset_slow_test()`);
      await strict.end({ timeout: 5 });
    }
  });

  it('menolak tanggal mulai yang salah dan saldo awal negatif', async () => {
    await expect(runTrialReset(db, { startDate: '1 Januari 2027', openingBalance: 0, execute: false })).rejects.toThrow('startDate');
    await expect(runTrialReset(db, { startDate: '2027-01-01', openingBalance: -5, execute: false })).rejects.toThrow('openingBalance');
  });

  it('tanggal mulai pembukuan menahan gaji, pajak, dan bulan pertama hadiah sebelum tanggal itu', async () => {
    const [before] = await db.select().from(appSettings).where(eq(appSettings.key, BOOKS_START_KEY));
    await db.insert(appSettings).values({ key: BOOKS_START_KEY, value: '2999-01-01' }).onConflictDoUpdate({ target: appSettings.key, set: { value: '2999-01-01' } });
    try {
      expect(await unpaidSalaryOf(db, businessDate())).toEqual([]);
      expect(await taxAccrualOf(db, '2026-11-01', businessDate())).toEqual([]);
      expect(await firstMonthFor(db, '2026-11')).toBe('2999-01');
    } finally {
      if (before) await db.update(appSettings).set({ value: before.value }).where(eq(appSettings.key, BOOKS_START_KEY));
      else await db.delete(appSettings).where(eq(appSettings.key, BOOKS_START_KEY));
    }
    expect(await firstMonthFor(db, '2026-11')).toBe('2026-11');
  });

  it('jurnal Modal memakai tanggal saldo awal rekening, bukan tanggal rekening dibuat', async () => {
    const [account] = await db.insert(companyAccounts).values({ name: 'Rekening Uji Saldo Awal', type: 'PASS_THROUGH', openingBalance: 12_345, openingDate: '2027-01-01' }).returning();
    try {
      const onStart = await journalEntries(db, '2027-01-01', '2027-01-01');
      expect(onStart.some((entry) => entry.source === 'SALDO_AWAL' && entry.description.includes('Rekening Uji Saldo Awal'))).toBe(true);
      const today = businessDate();
      if (today !== '2027-01-01') {
        const onToday = await journalEntries(db, today, today);
        expect(onToday.some((entry) => entry.description.includes('Rekening Uji Saldo Awal'))).toBe(false);
      }
    } finally {
      await db.update(companyAccounts).set({ deletedAt: new Date() }).where(eq(companyAccounts.id, account!.id));
    }
  });
});

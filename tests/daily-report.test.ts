import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase } from '../src/db/client.js';
import { buildDailyReport, formatDailyReport, parseRecipients, type DailyReport } from '../src/modules/reports/daily-report.js';
import { prepareDatabase, requireTestDatabase } from './helpers.js';

const report: DailyReport = {
  date: '2026-10-05', total_orders: 12, completed_orders: 9, cancelled_orders: 1, active_drivers: 4,
  top_services: [{ code: 'ED_FOOD', orders: 6 }, { code: 'ED_SEND', orders: 3 }], top_drivers: [{ driver_code: 'DRE-0926-0002', orders: 4 }],
  omset: 450000, commission: 67500, payments_waiting_verification: 2,
};

describe('Daily report text (Owner, 6 Okt 2026)', () => {
  it('the full report shows omset, commission, and waiting payments', () => {
    const text = formatDailyReport(report, 'FULL', 'Cak Ed');
    expect(text).toContain('Laporan harian Cak Ed — 2026-10-05');
    expect(text).toContain('Total order: 12');
    expect(text).toContain('Layanan terlaris: Ed Food (6), Ed Send (3)');
    expect(text).toContain('Omset (ongkir + charge): Rp450.000');
    expect(text).toContain('Komisi: Rp67.500');
    expect(text).toContain('Pembayaran menunggu verifikasi: 2');
  });

  it('the operational report never mentions money', () => {
    const text = formatDailyReport(report, 'OPERATIONAL', 'Cak Ed');
    expect(text).toContain('Driver paling aktif: DRE-0926-0002 (4)');
    expect(text).not.toMatch(/Omset|Komisi|Rp|menunggu verifikasi/);
  });

  it('parses the recipients list and ignores blanks', () => {
    expect(parseRecipients('+6281, +6282 ,, ')).toEqual(['+6281', '+6282']);
    expect(parseRecipients(undefined)).toEqual([]);
  });
});

const databaseUrl = requireTestDatabase();

describe.skipIf(!databaseUrl)('Daily report numbers come from the database', () => {
  const resources = createDatabase(databaseUrl!);
  beforeAll(async () => { await prepareDatabase(resources.db); });
  afterAll(async () => { await resources.client.end(); });

  it('a day with no orders reports zeros and no ranking', async () => {
    const empty = await buildDailyReport(resources.db, '2001-01-01');
    expect(empty).toMatchObject({ total_orders: 0, completed_orders: 0, cancelled_orders: 0, active_drivers: 0, top_services: [], top_drivers: [], omset: 0, commission: 0 });
  });
});

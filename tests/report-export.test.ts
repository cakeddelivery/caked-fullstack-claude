import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { composeReportDocument } from '../src/modules/reports/document.js';
import { buildXlsx } from '../src/modules/reports/xlsx.js';
import { authHeader, createActor, prepareDatabase, requireTestDatabase, testConfig } from './helpers.js';

const databaseUrl = requireTestDatabase();
const company = { name: 'CAK ED INDONESIA', address: 'Jl. Contoh 1', phone: '0812', logo_url: null };

describe('Report documents: Excel (.xlsx) and the JSON used for JPG', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl ?? 'postgres://unused');
  let app: Awaited<ReturnType<typeof buildApp>>;
  let owner: { token: string };

  beforeAll(async () => {
    if (!databaseUrl) return;
    await prepareDatabase(resources.db);
    app = await buildApp(testConfig(databaseUrl, storageDir, 3099));
    owner = await createActor(resources.db, 'OWNER', 'Owner Export');
  });
  afterAll(async () => {
    if (!databaseUrl) return;
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('composes the letterhead and sections for every report type without touching the database', () => {
    const doc = composeReportDocument('laba-rugi', { 'laba-rugi': { revenue: 100000, reward_expense: 5000, operating_expense: 30000, net: 65000, operating_expense_by_category: [{ category: 'Sewa', amount: 30000 }] } },
      { days: 7, asOf: '2026-10-04', generatedAt: 'x', company });
    expect(doc.company.name).toBe('CAK ED INDONESIA');
    expect(doc.tables[0]!.rows.at(-1)).toMatchObject({ strong: true, cells: ['Laba bersih', 65000] });
    const topup = composeReportDocument('topup-klaim', { 'topup-klaim': { deposits: { APPROVED: { count: 2, amount: 75000 } }, claims: {} } }, { days: 7, asOf: '2026-10-04', generatedAt: 'x', company });
    expect(topup.tables.map((table) => table.title)).toEqual(['Top-up saldo driver', 'Klaim transfer']);
  });

  it('writes a valid .xlsx package that carries the letterhead text', () => {
    const doc = composeReportDocument('neraca', { neraca: { as_of: '2026-10-04', assets: { cash: 1000, receivable_from_drivers: 0, total: 1000 }, liabilities: { payable_to_drivers: 0, payable_transfer_claims: 0, total: 0 }, equity: { retained_earnings: 1000 }, unreconciled_difference: 0, pass_through_accounts: [] } },
      { days: 7, asOf: '2026-10-04', generatedAt: 'x', company });
    const file = buildXlsx(doc);
    expect(file.subarray(0, 4).toString('hex')).toBe('504b0304');
    expect(file.includes(Buffer.from('CAK ED INDONESIA'))).toBe(true);
    expect(file.includes(Buffer.from('[Content_Types].xml'))).toBe(true);
  });

  it.skipIf(!databaseUrl)('serves the document as JSON and the Excel download to an authorized admin only', async () => {
    const json = await app.inject({ method: 'GET', url: '/api/v1/admin/reports/document?type=arus-kas&days=7', headers: authHeader(owner.token) });
    expect(json.statusCode).toBe(200);
    expect(json.json().data).toMatchObject({ type: 'arus-kas', title: 'Laporan Arus Kas' });
    const xlsx = await app.inject({ method: 'GET', url: '/api/v1/admin/reports/export.xlsx?type=laba-rugi&days=7', headers: authHeader(owner.token) });
    expect(xlsx.statusCode).toBe(200);
    expect(xlsx.headers['content-type']).toContain('spreadsheetml');
    expect(xlsx.rawPayload.subarray(0, 2).toString()).toBe('PK');
    // The export follows the same date range as the screen (Owner, 13 Nov 2026), with cash opening and closing in Arus Kas.
    const ranged = await app.inject({ method: 'GET', url: '/api/v1/admin/reports/document?type=arus-kas&date_from=2026-11-01&date_to=2026-11-30', headers: authHeader(owner.token) });
    expect(ranged.statusCode).toBe(200);
    expect(ranged.json().data.period).toBe('2026-11-01 s.d. 2026-11-30');
    const rows = (ranged.json().data.tables[0].rows as { cells: (string | number)[] }[]).map((row) => row.cells[0]);
    expect(rows).toEqual(expect.arrayContaining(['Kas awal periode', 'Kas akhir periode']));
    const pnl = await app.inject({ method: 'GET', url: '/api/v1/admin/reports/document?type=laba-rugi&date_from=2026-11-01&date_to=2026-11-30', headers: authHeader(owner.token) });
    expect(pnl.json().data.period).toBe('2026-11-01 s.d. 2026-11-30');
    expect((await app.inject({ method: 'GET', url: '/api/v1/admin/reports/export.xlsx?type=laba-rugi&date_from=2026-11-30&date_to=2026-11-01', headers: authHeader(owner.token) })).statusCode).toBe(400);
    const rangedXlsx = await app.inject({ method: 'GET', url: '/api/v1/admin/reports/export.xlsx?type=laba-rugi&date_from=2026-11-01&date_to=2026-11-30', headers: authHeader(owner.token) });
    expect(rangedXlsx.statusCode).toBe(200);
    const denied = await app.inject({ method: 'GET', url: '/api/v1/admin/reports/export.xlsx?type=laba-rugi&days=7' });
    expect(denied.statusCode).toBe(401);
  });
});

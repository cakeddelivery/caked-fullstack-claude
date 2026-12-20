import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { createDatabase } from '../src/db/client.js';
import { drivers } from '../src/db/schema.js';
import { postEntry } from '../src/modules/finance/ledger.js';
import { findIntegrityIssues, integrityMessage, unbalancedEntries } from '../src/modules/maintenance/integrity.js';
import { createDriver, prepareDatabase, requireTestDatabase } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe('Pemeriksa integritas: aturan murni', () => {
  const entry = (debit: number, credit: number) => ({ date: '2027-01-02', source: 'TES', description: 'uji', lines: [{ account: '1-1100' as const, debit, credit: 0 }, { account: '3-1000' as const, debit: 0, credit }] });
  it('flags only the entries whose debit and credit differ or that carry a negative line', () => {
    expect(unbalancedEntries([entry(1000, 1000)])).toEqual([]);
    const found = unbalancedEntries([entry(1000, 1000), entry(1000, 900)]);
    expect(found).toHaveLength(1);
    expect(found[0]!.detail).toContain('Rp1.000');
    expect(unbalancedEntries([entry(-5, -5)])).toHaveLength(1);
  });
  it('lists at most ten issues in the WhatsApp message and counts the rest', () => {
    const issues = Array.from({ length: 12 }, (_, i) => ({ kind: 'DRIVER_SUM' as const, label: 'D' + i, detail: 'tersimpan Rp1, seharusnya Rp2' }));
    const text = integrityMessage(issues);
    expect(text).toContain('D9');
    expect(text).not.toContain('D10');
    expect(text).toContain('dan 2 lainnya');
  });
});

describe.skipIf(!databaseUrl)('Pemeriksa integritas: database (PostgreSQL integration)', () => {
  const resources = createDatabase(databaseUrl!);
  const db = resources.db;
  let areaId: string;
  beforeAll(async () => { ({ areaId } = await prepareDatabase(db)); });
  afterAll(async () => { await resources.client.end(); });

  it('keeps the books balanced and catches a driver saldo that drifted from its ledger', async () => {
    const driver = await createDriver(db, areaId, { balanceAmount: 0 });
    await db.transaction((tx) => postEntry(tx, { driverId: driver.driverId, type: 'DEPOSIT', amount: 50_000, businessDate: '2026-11-08', description: 'tes integritas' }));
    const clean = await findIntegrityIssues(db);
    expect(clean.filter((issue) => issue.kind === 'JOURNAL_ENTRY_UNBALANCED' || issue.kind === 'TRIAL_BALANCE_UNBALANCED' || issue.kind === 'BALANCE_SHEET_UNBALANCED')).toEqual([]);

    await db.update(drivers).set({ balanceAmount: 49_000 }).where(eq(drivers.id, driver.driverId));
    const bad = await findIntegrityIssues(db);
    expect(bad.some((issue) => issue.kind === 'DRIVER_SUM' && issue.detail.includes('Rp49.000') && issue.detail.includes('Rp50.000'))).toBe(true);
    await db.update(drivers).set({ balanceAmount: 50_000 }).where(eq(drivers.id, driver.driverId));
    expect((await findIntegrityIssues(db)).some((issue) => issue.kind === 'DRIVER_SUM' && issue.detail.includes('Rp49.000'))).toBe(false);
  });
});

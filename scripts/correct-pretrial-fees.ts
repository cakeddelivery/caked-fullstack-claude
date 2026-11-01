/**
 * One-off correction (Owner, 1 Nov 2026): after the trial reset the close schedulers charged dues, fines and absence
 * fees for days BEFORE the trial. This sets the fee start date and refunds those entries with one ADJUSTMENT credit per
 * driver (the wrong rows stay visible in the ledger, so the history remains auditable). Safe to run twice: a driver
 * that already has the correction entry is skipped.
 *
 * Dry run by default (prints what it would credit, changes nothing):
 *   docker compose --env-file .env.production -f docker-compose.prod.yml exec app node dist/scripts/correct-pretrial-fees.js --start-date 2026-11-01
 * Apply:
 *   ... exec app node dist/scripts/correct-pretrial-fees.js --start-date 2026-11-01 --execute
 */
import { sql } from 'drizzle-orm';
import { loadConfig } from '../src/config/env.js';
import { createDatabase } from '../src/db/client.js';
import { appSettings, auditLogs } from '../src/db/schema.js';
import { FEES_START_KEY } from '../src/modules/finance/fee-start.js';
import { postEntry } from '../src/modules/finance/ledger.js';

const index = process.argv.indexOf('--start-date');
const startDate = index >= 0 ? process.argv[index + 1] : undefined;
if (!startDate || !/^\d{4}-\d{2}-\d{2}$/.test(startDate)) throw new Error('Missing --start-date YYYY-MM-DD (first day fees may be charged).');
const execute = process.argv.includes('--execute');
const MARK = 'pretrial-fees-correction';

const { db, client } = createDatabase(loadConfig().databaseUrl);
class DryRunDone extends Error {}
try {
  await db.transaction(async (tx) => {
    await tx.insert(appSettings).values({ key: FEES_START_KEY, value: startDate }).onConflictDoUpdate({ target: appSettings.key, set: { value: startDate, updatedAt: new Date() } });
    const rows = (await tx.execute(sql`
      select e.driver_id, coalesce(u.display_name, d.driver_code) as name, count(*)::int as entries, sum(-e.amount)::int as total
      from driver_balance_entries e join drivers d on d.id = e.driver_id left join users u on u.id = d.user_id
      where e.entry_type in ('DAILY_DUES', 'DAILY_PENALTY', 'DAILY_BPJSTK', 'WEEKLY_ABSENCE_PENALTY') and e.amount < 0 and e.business_date < ${startDate}
        and not exists (select 1 from driver_balance_entries c where c.driver_id = e.driver_id and c.metadata->>'correction' = ${MARK})
      group by e.driver_id, u.display_name, d.driver_code`)) as unknown as { driver_id: string; name: string; entries: number; total: number }[];
    for (const row of rows) {
      console.info(`  ${row.name}: ${row.entries} potongan sebelum ${startDate}, kredit Rp${row.total.toLocaleString('id-ID')}`);
      await postEntry(tx, { driverId: row.driver_id, type: 'ADJUSTMENT', amount: row.total, businessDate: startDate, description: 'Koreksi potongan iuran/denda sebelum ujicoba', metadata: { correction: MARK, entries: row.entries } });
    }
    if (rows.length === 0) console.info('  Tidak ada potongan yang perlu dikoreksi.');
    if (!execute) throw new DryRunDone();
    await tx.insert(auditLogs).values({ actorType: 'SYSTEM', source: 'system', action: 'finance.pretrial_fees_correction', entityType: 'system', entityId: '00000000-0000-0000-0000-000000000000', correlationId: MARK, afterData: { start_date: startDate, drivers: rows.length, total: rows.reduce((sum, row) => sum + row.total, 0) } });
  });
  console.info(execute ? 'SELESAI: koreksi diterapkan.' : 'SIMULASI: tidak ada yang diubah. Tambahkan --execute untuk menerapkan.');
} catch (error) {
  if (!(error instanceof DryRunDone)) throw error;
  console.info('SIMULASI: tidak ada yang diubah. Tambahkan --execute untuk menerapkan.');
} finally {
  await client.end();
}

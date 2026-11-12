/**
 * One-off correction for the OFF-day fee revision (Owner, 12 Nov 2026). Credits, with one ADJUSTMENT per driver, the whole-day
 * OFF entries that the revised rules would not have charged:
 *   1. Denda Target posted on a whole-day OFF day (Denda Target is only for ON BID days), and
 *   2. any other whole-day OFF fee on or before the driver's first approved top-up (or all of them when the driver never topped up).
 * The charged rows stay in the ledger, so the history remains auditable. Safe to run twice: a driver already corrected is skipped.
 *
 * Dry run by default (prints what it would credit, changes nothing):
 *   docker compose --env-file .env.production -f docker-compose.prod.yml exec app node dist/scripts/correct-off-fee-revision.js
 * Apply:
 *   ... exec app node dist/scripts/correct-off-fee-revision.js --execute
 */
import { sql } from 'drizzle-orm';
import { loadConfig } from '../src/config/env.js';
import { createDatabase } from '../src/db/client.js';
import { auditLogs } from '../src/db/schema.js';
import { postEntry } from '../src/modules/finance/ledger.js';
import { businessDate } from '../src/shared/time.js';

const execute = process.argv.includes('--execute');
const MARK = 'off-fee-revision-20261112';

const { db, client } = createDatabase(loadConfig().databaseUrl);
class DryRunDone extends Error {}
try {
  await db.transaction(async (tx) => {
    const rows = (await tx.execute(sql`
      with first_topup as (select driver_id, min(business_date) as day from driver_balance_entries where entry_type = 'DEPOSIT' group by driver_id)
      select e.driver_id, coalesce(u.display_name, d.driver_code) as name,
        count(*) filter (where e.entry_type = 'DAILY_PENALTY')::int as target_rows,
        coalesce(sum(-e.amount) filter (where e.entry_type = 'DAILY_PENALTY'), 0)::int as target_total,
        count(*) filter (where e.entry_type <> 'DAILY_PENALTY')::int as pretopup_rows,
        coalesce(sum(-e.amount) filter (where e.entry_type <> 'DAILY_PENALTY'), 0)::int as pretopup_total
      from driver_balance_entries e join drivers d on d.id = e.driver_id left join users u on u.id = d.user_id left join first_topup f on f.driver_id = e.driver_id
      where (e.metadata->>'off_day') = 'true' and e.amount < 0
        and (e.entry_type = 'DAILY_PENALTY' or f.day is null or e.business_date <= f.day)
        and not exists (select 1 from driver_balance_entries c where c.driver_id = e.driver_id and c.metadata->>'correction' = ${MARK})
      group by e.driver_id, u.display_name, d.driver_code`)) as unknown as { driver_id: string; name: string; target_rows: number; target_total: number; pretopup_rows: number; pretopup_total: number }[];
    let grand = 0;
    for (const row of rows) {
      const total = row.target_total + row.pretopup_total;
      grand += total;
      console.info(`  ${row.name}: Denda Target hari OFF ${row.target_rows}x Rp${row.target_total.toLocaleString('id-ID')}, potongan OFF sebelum top-up pertama ${row.pretopup_rows}x Rp${row.pretopup_total.toLocaleString('id-ID')}, kredit Rp${total.toLocaleString('id-ID')}`);
      await postEntry(tx, { driverId: row.driver_id, type: 'ADJUSTMENT', amount: total, businessDate: businessDate(), description: 'Koreksi potongan hari OFF (revisi aturan 12 Nov 2026)', metadata: { correction: MARK, target_rows: row.target_rows, pretopup_rows: row.pretopup_rows } });
    }
    if (rows.length === 0) console.info('  Tidak ada potongan yang perlu dikoreksi.');
    else console.info(`  Total kredit Rp${grand.toLocaleString('id-ID')} untuk ${rows.length} driver.`);
    if (!execute) throw new DryRunDone();
    await tx.insert(auditLogs).values({ actorType: 'SYSTEM', source: 'system', action: 'finance.off_fee_revision_correction', entityType: 'system', entityId: '00000000-0000-0000-0000-000000000000', correlationId: MARK, afterData: { drivers: rows.length, total: grand } });
  });
  console.info('SELESAI: koreksi diterapkan.');
} catch (error) {
  if (!(error instanceof DryRunDone)) throw error;
  console.info('SIMULASI: tidak ada yang diubah. Tambahkan --execute untuk menerapkan.');
} finally {
  await client.end();
}

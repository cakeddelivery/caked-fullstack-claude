/**
 * Clears all transactional and customer data so a trial run of the app can start from a clean slate (Owner, 1 Nov 2026).
 *
 * Removes: Ops attendance and shift reports, driver attendance, the stored proof/photo files of the removed records (local
 * storage only), customers (with their login, devices, sessions, loyalty, ratings, support requests), every order with its
 * invoices, payments, chat, items and progress, the whole driver balance ledger (top-ups, commission, dues, rewards),
 * operating expenses, payroll slips and salary withdrawals, daily/weekly close runs, Klaim TF, refunds, Merchant
 * settlements, and every company account movement and bank check.
 * Resets: driver and Merchant saldo to 0, active order counters, rating summaries, and the Saldo account's opening
 * balance to --opening-balance (other company accounts to 0).
 * Keeps: staff, driver and Merchant accounts, master data, pricing, settings, outlets, products, templates, audit logs.
 *
 * It is a dry run unless --execute is given (the dry run does everything inside a transaction, prints the counts and
 * rolls back). Executing also needs --confirm "HAPUS DATA UJICOBA".
 *
 * Usage (on the server, after a fresh backup):
 *   docker compose --env-file .env.production -f docker-compose.prod.yml run --rm app node dist/scripts/reset-trial-data.js --opening-balance 4011060
 *   docker compose --env-file .env.production -f docker-compose.prod.yml run --rm app node dist/scripts/reset-trial-data.js --opening-balance 4011060 --execute --confirm "HAPUS DATA UJICOBA"
 */
import { unlink } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { sql } from 'drizzle-orm';
import { loadConfig } from '../src/config/env.js';
import { createDatabase } from '../src/db/client.js';
import type { Transaction } from '../src/db/client.js';
import { appSettings, auditLogs } from '../src/db/schema.js';
import { FEES_START_KEY } from '../src/modules/finance/fee-start.js';
import { businessDate } from '../src/shared/time.js';

function argument(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  const value = index >= 0 ? process.argv[index + 1] : undefined;
  return value && !value.startsWith('--') ? value : undefined;
}

const CONFIRM_PHRASE = 'HAPUS DATA UJICOBA';
const openingBalance = Number(argument('opening-balance'));
if (!Number.isInteger(openingBalance) || openingBalance < 0) throw new Error('Missing --opening-balance (whole rupiah, e.g. --opening-balance 4011060).');
const execute = process.argv.includes('--execute');
if (execute && argument('confirm') !== CONFIRM_PHRASE) throw new Error(`Executing needs --confirm "${CONFIRM_PHRASE}".`);

/** Deleted in this order so foreign keys never block (children before parents). */
const CLEAR_TABLES = [
  'reward_redemptions', 'rewards', 'ratings',
  'support_status_events', 'support_messages', 'support_requests',
  'staff_shift_complaints', 'staff_shift_reports', 'staff_attendance', 'driver_attendance',
  'order_messages', 'order_portal_links', 'order_item_checks', 'order_items',
  'invoice_items', 'invoices', 'payments',
  'driver_progress_snapshots', 'order_assignments', 'order_events',
  'driver_deposits', 'driver_balance_entries', 'orders',
  'daily_close_runs', 'driver_weekly_close_runs', 'transfer_claims', 'driver_refund_requests',
  'payroll_slips', 'salary_withdrawals', 'operating_expenses',
  'account_reconciliations', 'account_transactions', 'merchant_settlements',
  'notification_outbox', 'idempotency_records', 'ai_parser_logs',
] as const;

/** File records that belong to the money/order data above; the stored files themselves stay on disk. */
const FILE_OWNER_TYPES = ['ORDER', 'DRIVER_DEPOSIT', 'DRIVER_REFUND_REQUEST', 'PAYROLL_SLIP', 'STAFF_SHIFT_COMPLAINT', 'TRANSFER_CLAIM', 'DRIVER_ATTENDANCE'];

async function count(tx: Transaction, table: string): Promise<number> {
  const result = await tx.execute(sql.raw(`select count(*)::int as total from "${table}"`));
  return Number((result as unknown as { total: number }[])[0]?.total ?? 0);
}

const config = loadConfig();
const { db, client } = createDatabase(config.databaseUrl);
const removedKeys: string[] = [];
const report: [string, number][] = [];
class DryRunDone extends Error {}

try {
  await db.transaction(async (tx) => {
    // Customer accounts: the user row of every customer that holds no staff, driver or Merchant role.
    await tx.execute(sql`create temp table reset_customer_users on commit drop as
      select u.id from users u where u.user_type = 'CUSTOMER'
        and not exists (select 1 from user_roles ur join roles r on r.id = ur.role_id where ur.user_id = u.id and r.code <> 'CUSTOMER')
        and not exists (select 1 from drivers d where d.user_id = u.id)`);

    for (const table of CLEAR_TABLES) {
      const before = await count(tx, table);
      await tx.execute(sql.raw(`delete from "${table}"`));
      report.push([table, before]);
    }

    const customerUsers = Number(((await tx.execute(sql`select count(*)::int as total from reset_customer_users`)) as unknown as { total: number }[])[0]?.total ?? 0);
    const customerRows = await count(tx, 'customers');
    await tx.execute(sql`delete from sessions where customer_id is not null or user_id in (select id from reset_customer_users)`);
    await tx.execute(sql`delete from devices where customer_id is not null or user_id in (select id from reset_customer_users)`);
    await tx.execute(sql`delete from step_up_challenges where user_id in (select id from reset_customer_users)`);
    await tx.execute(sql`delete from account_google_identities where user_id in (select id from reset_customer_users)`);
    await tx.execute(sql`delete from user_passwords where user_id in (select id from reset_customer_users)`);
    await tx.execute(sql`delete from push_subscriptions where owner_type = 'CUSTOMER' or owner_id in (select id from reset_customer_users)`);
    await tx.execute(sql`delete from user_roles where user_id in (select id from reset_customer_users)`);
    await tx.execute(sql`delete from customers`);
    await tx.execute(sql`delete from users where id in (select id from reset_customer_users)`);
    report.push(['customers', customerRows], ['users (pelanggan)', customerUsers]);

    // Expired and unused login codes are harmless but pointless to keep.
    await tx.execute(sql`delete from otp_challenges`);
    await tx.execute(sql`delete from email_otp_challenges`);

    const files = await tx.execute(sql`delete from file_assets where owner_type in (${sql.join(FILE_OWNER_TYPES.map((type) => sql`${type}`), sql`, `)}) returning id, object_key`);
    removedKeys.push(...(files as unknown as { object_key: string }[]).map((row) => row.object_key));
    report.push(['file_assets (bukti & foto transaksi)', removedKeys.length]);

    await tx.execute(sql`update drivers set balance_amount = 0, current_active_order_count = 0, rating_summary = null`);
    await tx.execute(sql`update merchants set balance_amount = 0, rating_summary = null`);
    await tx.execute(sql`update company_accounts set opening_balance = 0 where type <> 'SALDO'`);
    const saldo = await tx.execute(sql`update company_accounts set opening_balance = ${openingBalance} where type = 'SALDO' and status = 'ACTIVE' and deleted_at is null returning name`);
    if ((saldo as unknown as unknown[]).length !== 1) throw new Error('Expected exactly one active Saldo account, found ' + (saldo as unknown as unknown[]).length + '. Nothing was changed.');
    report.push(['saldo awal rekening ' + (saldo as unknown as { name: string }[])[0]!.name, openingBalance]);

    // The close schedulers catch up on days with no close record, and the attendance data is gone: without a start date they
    // would charge dues and absence fees for every day before the trial. Nothing is charged for days before today.
    const feesFrom = businessDate();
    await tx.insert(appSettings).values({ key: FEES_START_KEY, value: feesFrom }).onConflictDoUpdate({ target: appSettings.key, set: { value: feesFrom, updatedAt: new Date() } });
    report.push(['tanggal mulai iuran/denda ' + feesFrom, 1]);

    if (!execute) throw new DryRunDone();
    await tx.insert(auditLogs).values({ actorType: 'SYSTEM', source: 'system', action: 'trial.data.reset', entityType: 'system', entityId: '00000000-0000-0000-0000-000000000000', correlationId: 'reset-trial-data', afterData: { opening_balance: openingBalance, cleared: Object.fromEntries(report) } });
  });
  // Only after the commit: the stored files of the removed records. Remote (R2) storage is left alone.
  if (execute && config.storageDir && !config.objectStorage) {
    const root = resolve(config.storageDir);
    let removed = 0;
    for (const key of removedKeys) {
      const target = resolve(join(root, key));
      if (!target.startsWith(root + sep)) continue;
      try { await unlink(target); removed += 1; } catch { /* already gone */ }
    }
    report.push(['file di disk dihapus', removed]);
  } else if (execute && removedKeys.length) report.push(['file di disk (R2 atau tanpa STORAGE_DIR) tidak dihapus', removedKeys.length]);
} catch (error) {
  if (!(error instanceof DryRunDone)) throw error;
} finally {
  console.info((execute ? 'DIHAPUS' : 'SIMULASI (tidak ada yang diubah)') + ' - jumlah baris per tabel:');
  for (const [label, total] of report) console.info('  ' + label.padEnd(44) + String(total));
  if (!execute) console.info('\nJalankan lagi dengan --execute --confirm "' + CONFIRM_PHRASE + '" untuk benar-benar menghapus.');
  await client.end();
}
